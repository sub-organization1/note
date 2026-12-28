// 端末とドライブの同期。
//
// ドライブ側には2種類のファイルを置く。
//   _アプリ用データ/<id>.json … 正本。アプリはこれだけを読む
//   <所属>/<氏名>/*.txt       … 人が読むための写し。アプリは書くだけで読まない
//
// 端末側の1人分は {data, sync} の形で持つ。
//   sync.dirty … 正本をまだ送っていない ／ sync.stale … 写しをまだ作り直していない
//   sync.md5 … 最後に合わせた正本の中身の目印
//   sync.mirror … 写しのファイルIDと中身の目印（ドライブから探し直せるので、なくしてもよい）

import { canonical, emptyInfo, FIELDS, hash, isYmd, markSent, mergeClient, mirrorPlan } from './model.js';
import { AuthError, DriveError, FOLDER, OfflineError } from './drive.js';

export const ROOT_NAME = 'カウンセリング記録';
const DATA_NAME = '_アプリ用データ';
const ABOUT_NAME = 'このフォルダについて.txt';
const SHARED_NAME = 'settings.json';

const ABOUT_TEXT = `このフォルダは、記録アプリ「相談ノート」が作っています。

・所属ごと → 対象者ごとのフォルダに、基本情報と1回ごとの記録が入っています。
・アプリが使えなくなっても、ここを開けば記録をそのまま読めます。
・これらは閲覧用の写しです。書き換えてもアプリの記録は変わりません。直すときはアプリで直してください。
・「${DATA_NAME}」はアプリが読み書きする本体です。移動・編集・削除をしないでください。

このフォルダを他の人と共有すると、記録がその人にも見えるようになります。共有はしないでください。
`;

export const blankSync = () => ({ dirty: true, stale: true, md5: null, mirror: null });

const pack = (client) => JSON.stringify({ app: 'soudan-note', schema: 1, client }, null, 1);

const FILE_NAME = /^(c[0-9a-f]{16})\.json$/;

/** 正本のファイルを読む。壊れたデータを取り込むと画面が開かなくなるので、形を1つずつ確かめる */
export function unpack(text) {
  let o = null;
  try {
    o = JSON.parse(text);
  } catch {
    /* 下で「相談ノートのデータではない」として扱う */
  }
  if (o?.app === 'soudan-note' && o.schema > 1) throw new Error('新しい版のアプリで作られたデータです。アプリを更新してください');
  const c = o?.client;
  const str = (v) => typeof v === 'string';
  const num = Number.isFinite;
  const obj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const plan = (v) => (v ?? null) === null || (obj(v) && (v.date === '' || isYmd(v.date)) && /^(\d\d:\d\d)?$/.test(v.time) && str(v.note));
  const vers = (v) => v === undefined || (Array.isArray(v) && v.every((x) => obj(x) && num(x.at) && str(x.body)));
  const fine =
    o?.app === 'soudan-note' &&
    obj(c) &&
    FILE_NAME.test(`${c.id}.json`) &&
    num(c.createdAt) &&
    num(c.updatedAt) &&
    obj(c.info) &&
    Object.keys(emptyInfo()).every((k) => (k === 'level' ? c.info.level === null || obj(c.info.level) : str(c.info[k]))) &&
    obj(c.times) &&
    Object.values(c.times).every(num) &&
    plan(c.next) &&
    Array.isArray(c.history) &&
    c.history.every((x) => obj(x) && str(x.id) && Object.hasOwn(FIELDS, x.field) && isYmd(x.date) && num(x.at)) &&
    Array.isArray(c.records) &&
    c.records.every(
      (r) =>
        obj(r) && /^r[0-9a-f]{16}(~\d+)*$/.test(r.id) && isYmd(r.date) && str(r.body) && num(r.createdAt) && num(r.updatedAt) && plan(r.next) && vers(r.vers),
    );
  if (!fine) throw new Error('相談ノートのデータではないか、壊れています');
  return c;
}

/**
 * store に必要なもの:
 *   entries() → [{data, sync}] ／ entry(id) ／ save(id, entry, {source}) … 端末に保存して画面に知らせる
 *   places / savePlaces(p) … フォルダIDの控え ／ resetMirrors() … 写しの控えを捨てて全員分を作り直す
 *   shared / saveShared(s) … 端末共通の設定
 */
export class SyncEngine {
  constructor({ drive, store, onStatus = () => {} }) {
    this.drive = drive;
    this.store = store;
    this.onStatus = onStatus;
    this.running = null;
    this.again = false;
    this.stopped = false;
    this.bad = new Map(); // 同期できなかった人 → 理由
  }

  stop() {
    this.stopped = true;
  }

  /** 同時に2つは走らせない。実行中に呼ばれたら、終わったあとにもう一度だけ回す */
  run() {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      this.onStatus({ state: 'syncing' });
      try {
        do {
          this.again = false;
          await this.#once();
        } while (this.again && !this.stopped);
        const [first] = this.bad.values();
        if (first) this.onStatus({ state: 'error', message: `${this.bad.size}人分を同期できませんでした（${first}）。ほかの人の分は済んでいます。` });
        else this.onStatus({ state: 'ok', at: Date.now() });
      } catch (e) {
        if (this.stopped) return;
        if (e instanceof AuthError) this.onStatus({ state: 'auth' });
        else if (e instanceof OfflineError) this.onStatus({ state: 'offline' });
        else this.onStatus({ state: 'error', message: e.message });
      } finally {
        this.running = null;
      }
    })();
    return this.running;
  }

  #check() {
    if (this.stopped) throw new OfflineError('同期を中断しました');
  }

  /** 1人分がうまくいかなくても、ほかの人の同期は続ける。ログイン切れと圏外は全体を止める */
  async #each(id, fn) {
    this.#check();
    if (this.bad.has(id)) return;
    try {
      await fn();
    } catch (e) {
      if (e instanceof AuthError || e instanceof OfflineError) throw e;
      this.bad.set(id, e.message);
    }
  }

  async #once() {
    this.bad.clear();
    const places = await this.#places();
    const files = await this.drive.children(places.data);
    const remote = new Map(files.map((f) => [f.name, f]));

    await this.#pullShared(places, remote.get(SHARED_NAME));

    const incoming = files.filter((f) => FILE_NAME.test(f.name) && this.#isNew(f));
    let done = 0;
    await this.#pool(incoming, 6, async (f) => {
      await this.#each(f.name.slice(0, -5), () => this.#pull(f));
      if (incoming.length > 3) this.onStatus({ state: 'syncing', done: ++done, total: incoming.length });
    });

    for (const { data } of this.store.entries()) {
      const e = this.store.entry(data.id);
      // 削除は「消した印」で伝えるので、正本がドライブにないのは失われたとき。端末の分から作り直す
      const known = remote.get(`${data.id}.json`);
      if (e && (e.sync.dirty || !known)) await this.#each(data.id, () => this.#push(places, data.id, known));
    }
    for (const { data } of this.store.entries()) {
      const e = this.store.entry(data.id);
      if (e?.sync.stale) await this.#each(data.id, () => this.#mirror(data.id));
    }
  }

  async #pool(items, size, fn) {
    const queue = [...items];
    await Promise.all(
      Array.from({ length: Math.min(size, queue.length) }, async () => {
        while (queue.length) {
          this.#check();
          await fn(queue.shift());
        }
      }),
    );
  }

  #isNew(f) {
    const e = this.store.entry(f.name.slice(0, -5));
    return !e || e.sync.md5 !== f.md5Checksum;
  }

  /* ── 置き場所 ── */

  async #places() {
    if (this.verified) return this.store.places;
    const find = async (role) => (await this.drive.tagged({ role }))[0];
    let root = await find('root');
    if (!root) {
      root = await this.drive.createFolder(ROOT_NAME, 'root', { role: 'root' });
      await this.drive.createText(ABOUT_NAME, root.id, ABOUT_TEXT, { role: 'about' });
    }
    const data = (await find('data')) ?? (await this.drive.createFolder(DATA_NAME, root.id, { role: 'data' }));
    const places = { root: root.id, data: data.id, groups: await this.#groups() };
    if (this.store.places?.root !== root.id) await this.store.resetMirrors();
    await this.store.savePlaces(places);
    this.verified = true;
    return places;
  }

  async #groups() {
    const found = (await this.drive.tagged({ role: 'group' })).sort((a, b) => (a.id < b.id ? 1 : -1));
    return Object.fromEntries(found.map((f) => [f.name, f.id])); // 同じ名前が2つあれば、どの端末でも同じ方を使う
  }

  async #group(places, name) {
    // 別の端末が同じ所属を先に作っているかもしれないので、作る前に見直す
    if (!places.groups[name]) places.groups = { ...(await this.#groups()), ...places.groups };
    if (!places.groups[name]) {
      const f = await this.drive.createFolder(name, places.root, { role: 'group' });
      places.groups[name] = f.id;
      await this.store.savePlaces(places);
    }
    return places.groups[name];
  }

  /* ── 正本 ── */

  async #pull(f) {
    const id = f.name.slice(0, -5);
    const remote = unpack(await this.drive.readText(f.id));
    if (remote.id !== id) throw new Error('ファイルの名前と中身が合っていません');
    const e = this.store.entry(id);
    if (!e) {
      const sync = { ...blankSync(), dirty: false, stale: false, md5: f.md5Checksum };
      await this.store.save(id, { data: remote, sync }, { source: 'sync' });
      return;
    }
    const { merged, conflicts, revived, needsPush } = mergeClient(e.data, remote);
    const changed = canonical(merged) !== canonical(e.data);
    const sync = {
      ...e.sync,
      md5: f.md5Checksum,
      dirty: needsPush,
      stale: e.sync.stale || needsPush,
      // 別の端末が写しを作り替えているかもしれないので、控えは捨てて次に探し直す
      mirror: changed ? null : e.sync.mirror,
    };
    await this.store.save(id, { data: merged, sync }, { source: changed ? 'sync' : 'quiet', conflicts, revived });
  }

  async #push(places, id, known) {
    if (known) {
      // 一覧を見てから今までの間に、別の端末が送っていないかを直前にもう一度確かめる
      const head = await this.drive.head(known.id);
      if (head.md5Checksum !== this.store.entry(id).sync.md5) await this.#pull({ ...head, name: `${id}.json` });
    }
    const e = this.store.entry(id);
    // 返事を受け取れなくても「送ったかもしれない版」が分かるように、送る前に端末へ書いておく
    if (markSent(e.data)) await this.store.save(id, e, { source: 'quiet' });
    const sent = structuredClone(e.data);
    const text = pack(sent);
    const f = known
      ? await this.drive.updateJson(known.id, text)
      : await this.drive.createJson(`${id}.json`, places.data, text, { role: 'client' });
    if (f.trashed) return this.#lost();

    // 送っている間に書き足された分は、まだ送っていないものとして残す
    const now = this.store.entry(id);
    if (!now) return;
    const clean = canonical(now.data) === canonical(sent);
    await this.store.save(
      id,
      { data: now.data, sync: { ...now.sync, md5: f.md5Checksum, dirty: !clean } },
      { source: 'quiet' },
    );
  }

  /** 置き場所ごとゴミ箱に入れられていた。もう一度回して、置き場所から作り直す */
  #lost() {
    this.verified = false;
    this.again = true;
  }

  /* ── 読める写し ── */

  async #mirror(id) {
    const client = structuredClone(this.store.entry(id).data);
    const plan = mirrorPlan(client);
    const keep = async (mirror, stale) => {
      const now = this.store.entry(id);
      if (now) await this.store.save(id, { data: now.data, sync: { ...now.sync, mirror, stale } }, { source: 'quiet' });
    };
    let m;
    try {
      const known = this.store.entry(id).sync.mirror ?? (await this.#findMirror(id));
      m = await this.#applyMirror(await this.#places(), id, plan, known);
    } catch (e) {
      await keep(null, true); // どこまで作れたか分からないので、控えは捨てる
      if (!(e instanceof DriveError && e.status === 404)) throw e;
      // 控えていたファイルや置き場所がなくなっていた。探し直して作り直す
      this.verified = false;
      m = await this.#applyMirror(await this.#places(), id, plan, await this.#findMirror(id));
    }
    await keep(m, canonical(this.store.entry(id)?.data ?? client) !== canonical(client));
  }

  /** ドライブにある写しを目印で探す。通信の行き違いで重複していたら、1つだけ残す */
  async #findMirror(id) {
    const m = { folder: null, files: {} };
    const found = (await this.drive.tagged({ cid: id })).sort((a, b) => (a.id < b.id ? -1 : 1));
    const [folder, ...extra] = found.filter((f) => f.appProperties.key === 'folder');
    if (folder) m.folder = { id: folder.id, name: folder.name, parent: folder.parents?.[0] };
    for (const f of extra) await this.drive.trash(f.id);
    for (const f of found) {
      const { key, h } = f.appProperties;
      if (key === 'folder' || extra.some((x) => x.id === f.parents?.[0])) continue;
      if (m.files[key]) await this.drive.trash(f.id);
      else m.files[key] = { id: f.id, name: f.name, hash: h ?? null };
    }
    return m;
  }

  async #applyMirror(places, id, plan, prev) {
    const m = structuredClone(prev);
    if (!plan) {
      if (m.folder) await this.drive.trash(m.folder.id);
      return { folder: null, files: {} };
    }

    const parent = await this.#group(places, plan.affiliation);
    if (!m.folder) {
      const f = this.#alive(await this.drive.createFolder(plan.folder, parent, { cid: id, key: 'folder' }));
      m.folder = { id: f.id, name: plan.folder, parent };
      m.files = {};
    } else if (m.folder.name !== plan.folder || m.folder.parent !== parent) {
      const move = m.folder.parent !== parent ? { addParents: parent, removeParents: m.folder.parent } : {};
      this.#alive(await this.drive.patch(m.folder.id, { name: plan.folder }, move));
      m.folder = { ...m.folder, name: plan.folder, parent };
    }

    const wanted = new Set(plan.files.map((f) => f.key));
    const gone = Object.keys(m.files).filter((k) => !wanted.has(k));
    await this.#pool(gone, 4, async (k) => {
      await this.drive.trash(m.files[k].id);
      delete m.files[k];
    });
    await this.#pool(plan.files, 4, async ({ key, name, text }) => {
      const cur = m.files[key];
      const h = hash(text);
      if (cur?.hash === h && cur.name === name) return;
      const tags = { cid: id, key, h };
      const f = this.#alive(
        cur ? await this.drive.updateText(cur.id, name, text, tags) : await this.drive.createText(name, m.folder.id, text, tags),
      );
      m.files[key] = { id: f.id, name, hash: h };
    });
    return m;
  }

  /** 書き込めても、ゴミ箱の中のファイルだったら「なくなっていた」のと同じに扱う */
  #alive(f) {
    if (f.trashed) throw new DriveError(404, 'trashed');
    return f;
  }

  /* ── 端末共通の設定（記録のひな形など） ── */

  async #pullShared(places, f) {
    const mine = this.store.shared;
    if (f && f.md5Checksum !== mine.md5) {
      const remote = JSON.parse(await this.drive.readText(f.id));
      if (remote.updatedAt >= mine.updatedAt) {
        await this.store.saveShared({ ...remote, md5: f.md5Checksum, dirty: false });
        return;
      }
    }
    if (!mine.dirty) return;
    const { md5, dirty, ...body } = mine;
    const text = JSON.stringify(body);
    const sent = f
      ? await this.drive.updateJson(f.id, text)
      : await this.drive.createJson(SHARED_NAME, places.data, text, { role: 'shared' });
    if (this.store.shared.updatedAt === mine.updatedAt) {
      await this.store.saveShared({ ...mine, md5: sent.md5Checksum, dirty: false });
    }
  }
}
