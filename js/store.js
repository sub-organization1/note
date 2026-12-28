// アプリ全体の状態と、その書き換え。画面はここの関数を通してだけデータを変える。

import * as db from './db.js';
import * as cryp from './crypto.js';
import * as M from './model.js';
import { forgetSearchCache } from './search.js';
import { blankSync } from './sync.js';
import { beforeWrite, dropVersions, forgetVersions, keepVersion } from './versions.js';

/* ───────── 知らせ ───────── */

const hub = new EventTarget();
export const emit = (type, detail = {}) => hub.dispatchEvent(new CustomEvent(type, { detail }));
/** 購読する。戻り値を呼ぶと解除 */
export function on(type, fn) {
  const f = (e) => fn(e.detail);
  hub.addEventListener(type, f);
  return () => hub.removeEventListener(type, f);
}

/* ───────── 状態 ───────── */

export const app = {
  demo: false,
  dek: null, // 解錠中だけ持つ
  clients: new Map(), // id → {data, sync}
  places: null,
  account: null, // {id, email}
  shared: null,
  sync: { state: 'idle' },
};

const blankShared = () => ({ template: '', autoGrade: true, updatedAt: 0, md5: null, dirty: false });

/* ───────── この端末だけの設定 ───────── */

export const PREF_DEFAULTS = {
  accent: 'seiji',
  appearance: 'auto',
  font: 'gothic',
  size: 3,
  leading: 'normal',
  idleLock: 5, // 分
  awayLock: 1, // 分。0 はすぐ
  mask: false,
  beside: false, // 書くときに前回の記録を並べるか
  sort: 'recent',
  readerSize: 3,
  readerFont: 'same',
};
const prefKey = () => (app.demo ? 'sn.demo.prefs' : 'sn.prefs');
export const prefs = { ...PREF_DEFAULTS };
export function loadPrefs() {
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(prefKey())) ?? {};
  } catch {
    /* 壊れていたら初期値で始める */
  }
  for (const k of Object.keys(PREF_DEFAULTS)) prefs[k] = saved[k] ?? PREF_DEFAULTS[k];
  emit('prefs');
}
export function setPref(k, v) {
  prefs[k] = v;
  localStorage.setItem(prefKey(), JSON.stringify(prefs));
  emit('prefs', { key: k });
}

/* ───────── 解錠と施錠 ───────── */

export const lockInfo = () => db.get('kv', 'lock');

export async function setupPasscode(pass, kind) {
  const { dek, lock } = await cryp.createKey(pass, kind);
  await db.put('kv', lock, 'lock');
  await openWith(dek);
}

export async function unlock(pass) {
  const dek = await cryp.openKey(pass, await lockInfo());
  if (!dek) return false;
  await openWith(dek);
  return true;
}

export const checkPasscode = async (pass) => !!(await cryp.openKey(pass, await lockInfo()));

export async function changePasscode(pass, kind) {
  await db.put('kv', await cryp.rewrapKey(app.dek, pass, kind), 'lock');
}

/* 指紋・顔認証。パスコードの代わりに使える、もう1つの開け方（パスコードは残る） */
export const bioInfo = () => db.get('kv', 'bio');
export const enableBio = async ({ id, salt }, secret) => db.put('kv', { id, salt, box: await cryp.wrapWithSecret(app.dek, secret) }, 'bio');
export const disableBio = () => db.del('kv', 'bio');
export async function unlockByBio(secret) {
  const dek = await cryp.openWithSecret(secret, (await bioInfo()).box);
  if (!dek) return false;
  await openWith(dek);
  return true;
}

export async function openWith(dek) {
  const read = async (key) => {
    const box = await db.get('kv', key);
    return box ? cryp.unseal(dek, box) : null;
  };
  await guard.take(); // 別のタブで開いていたら、そちらの保存が済むのを待って引き継ぐ
  await putParked().catch(() => {});
  const rows = new Map([...(await db.all('clients')), ...parked.values()].map((r) => [r.id, r]));
  // 1人分が読めなくても、ほかの人は開けるようにする。読めない人は、次の同期でドライブから取り直す
  const opened = await Promise.allSettled([...rows.values()].map((r) => cryp.unseal(dek, r.box)));
  const broken = opened.filter((x) => x.status === 'rejected').length;
  app.clients = new Map(opened.filter((x) => x.value).map(({ value: e }) => [e.data.id, e]));
  app.places = await read('places');
  app.account = await read('account');
  app.shared = { ...blankShared(), ...(await read('shared')) };
  app.dek = dek;
  for (const [id, e] of app.clients) if (M.purgeTrash(e.data)) touch(id);
  emit('unlocked', { broken });
}

/** 同じ端末の別のタブと、同時に開かないための仕組み（main.js で本物を差し込む） */
let guard = { take: async () => {}, free() {} };
export const useGuard = (g) => (guard = g);

/** 書きかけを保存しきってから、読める状態のデータを手放す */
export async function lock() {
  if (!app.dek) return;
  emit('locking');
  const done = flush(); // 書き出しに必要なものはこの時点で掴んでいるので、待たずに手放してよい
  app.dek = null;
  app.clients = new Map();
  app.places = app.account = app.shared = null;
  forgetSearchCache();
  forgetVersions();
  emit('locked');
  await done.catch(() => {});
  guard.free();
}

/** この端末のデータを消す。ドライブの記録には触らない */
export async function wipeDevice() {
  app.dek = null;
  app.clients = new Map();
  forgetSearchCache();
  forgetVersions();
  await Promise.allSettled(writing.values());
  parked.clear();
  await db.wipe();
  for (const k of Object.keys(localStorage)) if (k.startsWith(app.demo ? 'sn.demo.' : 'sn.')) localStorage.removeItem(k);
}

/* ───────── 端末への保存 ───────── */

const putSealed = async (key, value) => db.put('kv', await cryp.seal(app.dek, value), key);

const waiting = new Map(); // id → {timer, since}
const parked = new Map(); // 書けなかった分（暗号化済み）。ロックしても捨てず、次の機会に書き直す
export const parkedCount = () => parked.size;
const writing = new Map(); // id → 進行中の保存。同じ人の保存は順番に行う

async function putParked() {
  for (const row of [...parked.values()]) {
    await db.put('clients', row);
    if (parked.get(row.id) === row) parked.delete(row.id);
  }
}

function write(id) {
  clearTimeout(waiting.get(id)?.timer);
  waiting.delete(id);
  const e = app.clients.get(id);
  const dek = app.dek;
  if (!e || !dek) return Promise.resolve();
  const before = writing.get(id) ?? Promise.resolve();
  const p = (async () => {
    await before.catch(() => {});
    // 中身は暗号化する。dirty は、ロック中でも「未送信の件数」を数えるために外に出す
    const box = await cryp.seal(dek, e);
    const row = { id, dirty: e.sync.dirty, box };
    parked.set(id, row);
    await db.put('clients', row);
    if (parked.get(id) === row) parked.delete(id);
  })();
  writing.set(id, p);
  p.then(
    () => emit('stored', { id }),
    (err) => emit('storeError', { id, message: err?.message ?? '' }),
  ).finally(() => writing.get(id) === p && writing.delete(id));
  return p;
}

/** 溜まっている分をすぐ書き出す。前に書けなかった分があれば、それも書き直す */
export async function flush() {
  for (const id of waiting.keys()) write(id);
  await Promise.all(writing.values());
  await putParked();
}

function touch(id, { source = 'local', soon = 300 } = {}) {
  const e = app.clients.get(id);
  e.sync.dirty = true;
  e.sync.stale = true;
  // 書く手が止まるのを待って保存する。ただし、休まず書き続けていても2秒に1回は保存する
  const since = waiting.get(id)?.since ?? Date.now();
  clearTimeout(waiting.get(id)?.timer);
  const ms = Math.min(soon, Math.max(0, since + 2000 - Date.now()));
  waiting.set(id, { since, timer: setTimeout(() => write(id), ms) });
  emit('data', { id, source });
  emit('changed', { id });
}

export const pendingCount = () => [...app.clients.values()].filter((e) => e.sync.dirty || e.sync.stale).length;
export const lockedPendingCount = async () => (await db.all('clients')).filter((r) => r.dirty).length;

/* ───────── 読む ───────── */

export const client = (id) => app.clients.get(id)?.data ?? null;
export const liveClients = () => [...app.clients.values()].map((e) => e.data).filter((c) => !c.deletedAt && !c.purged);
export const findRecord = (id, rid) => client(id)?.records.find((r) => r.id === rid) ?? null;
export function affiliations() {
  const n = new Map();
  for (const c of liveClients()) if (c.info.affiliation) n.set(c.info.affiliation, (n.get(c.info.affiliation) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ja')).map(([name, count]) => ({ name, count }));
}
/** 今の学年・年代。終結した人は、終結したときの学年のまま進めない */
export function levelOf(c) {
  const ended = c.info.status === 'closed' && (M.fieldSince(c, 'status') ?? M.ymd(new Date(c.times.status)));
  return M.resolveLevel(c.info.level, { auto: app.shared?.autoGrade ?? true, on: ended ? M.parseYmd(ended) : undefined });
}

/* ───────── 書き換える ───────── */

export function addClient(info) {
  const c = M.newClient(info);
  app.clients.set(c.id, { data: c, sync: blankSync() });
  touch(c.id, { soon: 0 });
  return c.id;
}

export function updateInfo(id, patch, opts) {
  const changed = M.applyInfo(client(id), patch, opts);
  if (changed.length) touch(id, { soon: 0 });
  return changed;
}

export function addRecord(id, fields) {
  const r = M.newRecord(fields);
  const c = client(id);
  c.records.push(r);
  c.updatedAt = r.updatedAt;
  touch(id);
  return r.id;
}

/** mid は、日本語の変換の途中で呼ぶとき */
export function updateRecord(id, rid, patch, { mid = false } = {}) {
  const r = findRecord(id, rid);
  if (!r) return;
  if (Object.entries(patch).every(([k, v]) => r[k] === v)) return;
  if ('body' in patch) beforeWrite(r, patch.body, { mid });
  const at = M.after(r.updatedAt);
  Object.assign(r, patch, { updatedAt: at }, 'date' in patch ? { dateAt: at } : null);
  client(id).updatedAt = at;
  touch(id);
}

/** 変換中に別の端末の版が届いたとき用。届いた版を控えに残してから、書いている方を保存する */
export function keepBoth(id, rid, body) {
  const r = findRecord(id, rid);
  const copy = M.copyOf(r);
  const needed = r.body.trim() && !body.includes(r.body.trim());
  if (needed) client(id).records.push(copy);
  updateRecord(id, rid, { body });
  if (needed) emit('data', { id, source: 'local', conflicts: [copy.id] });
}

/** 前の版に戻す。今の本文も版として残すので、戻したあとでやり直せる */
export function restoreVersion(id, rid, body) {
  const r = findRecord(id, rid);
  if (!r || r.body === body) return;
  keepVersion(r, r.body, r.updatedAt);
  r.updatedAt = client(id).updatedAt = M.after(r.updatedAt);
  r.body = body;
  touch(id, { source: 'version', soon: 0 });
}
export function clearVersions(id, rid) {
  dropVersions(findRecord(id, rid));
  touch(id, { soon: 0 });
}

/** 次回の予定と申し送り。いちばん新しい記録に付ける。空にするときは、今の予定を持っている所から消す */
export function setPlan(id, plan) {
  const c = client(id);
  const cur = M.planOf(c);
  const blank = !M.hasPlan(plan);
  if (blank ? !cur : cur && ['date', 'time', 'note'].every((k) => cur[k] === plan[k])) return;
  const rid = blank ? cur.rid : M.lastSession(c)?.id;
  const next = blank ? null : { ...M.blankPlan(), ...plan };
  if (rid) {
    const r = findRecord(id, rid);
    Object.assign(r, { next, nextAt: M.after(r.nextAt) });
  } else {
    c.next = next;
    c.times.next = M.after(c.times.next);
  }
  c.updatedAt = Date.now();
  touch(id);
}

export const trashRecord = (id, rid) => updateRecord(id, rid, { deletedAt: Date.now() });
export const restoreRecord = (id, rid) => updateRecord(id, rid, { deletedAt: null });

function setClientDeleted(id, at) {
  const c = client(id);
  c.deletedAt = at;
  c.updatedAt = c.times.deletedAt = Math.max(M.after(c.times.deletedAt), ...c.records.map((r) => r.updatedAt));
  touch(id, { soon: 0 });
}
export const trashClient = (id) => setClientDeleted(id, Date.now());
export const restoreClient = (id) => setClientDeleted(id, null);

export function eraseRecord(id, rid) {
  M.purgeRecord(findRecord(id, rid));
  client(id).updatedAt = Date.now();
  touch(id, { soon: 0 });
}
export function eraseClient(id) {
  M.purgeClient(client(id));
  touch(id, { soon: 0 });
}

/** ゴミ箱の中身（新しく捨てた順） */
export function trashItems() {
  const out = [];
  for (const { data: c } of app.clients.values()) {
    if (c.purged) continue;
    if (c.deletedAt) out.push({ kind: 'client', id: c.id, at: c.deletedAt, client: c });
    else
      for (const r of c.records)
        if (r.deletedAt && !r.purged) out.push({ kind: 'record', id: c.id, rid: r.id, at: r.deletedAt, client: c, rec: r });
  }
  return out.sort((a, b) => b.at - a.at);
}

/** ドライブからダウンロードした正本（JSON）を読み込む。すでにあるものとは合わせる */
export function importClients(list) {
  for (const c of list) {
    const e = app.clients.get(c.id);
    if (e) {
      const mine = e.data;
      if (mine.purged) {
        // 完全に消したあとでも、控えから戻すと決めたなら戻す
        e.data = c;
        c.deletedAt = null;
        c.times.deletedAt = M.after(mine.times.deletedAt);
      } else {
        const kept = new Map(c.records.filter((r) => !r.purged).map((r) => [r.id, r]));
        mine.records = mine.records.map((r) =>
          r.purged && kept.has(r.id) ? { ...kept.get(r.id), deletedAt: null, updatedAt: M.after(r.updatedAt) } : r,
        );
        e.data = M.mergeClient(mine, c).merged;
      }
    } else app.clients.set(c.id, { data: c, sync: blankSync() });
    touch(c.id, { soon: 0 });
  }
}

export async function setShared(patch) {
  app.shared = { ...app.shared, ...patch, updatedAt: Date.now(), dirty: true };
  await putSealed('shared', app.shared);
  emit('data', { source: 'shared' });
  emit('changed', {});
}

export async function setAccount(a) {
  app.account = a;
  await putSealed('account', a);
}

/* ───────── 書きかけのフォーム（ロックされても消えないように） ───────── */

export const saveDraft = (key, value) => (app.dek ? putSealed(`draft:${key}`, value) : null);
export const dropDraft = (key) => db.del('kv', `draft:${key}`);
export async function loadDraft(key) {
  const box = await db.get('kv', `draft:${key}`);
  return box ? cryp.unseal(app.dek, box) : null;
}

/* ───────── 同期エンジンから見える窓口 ───────── */

export const syncStore = {
  entries: () => [...app.clients.values()],
  entry: (id) => app.clients.get(id),
  get places() {
    return app.places;
  },
  get shared() {
    return app.shared;
  },
  // 端末に書けないとき（空き容量不足など）も、ドライブへの送信は続ける。書けなかったことは write が知らせる
  async save(id, entry, { source, conflicts = [], revived = false }) {
    if (!app.dek) return;
    app.clients.set(id, entry);
    if (source !== 'quiet') emit('data', { id, source, conflicts, revived });
    await write(id).catch(() => {});
  },
  async savePlaces(p) {
    if (!app.dek) return;
    app.places = p;
    await putSealed('places', p).catch(() => {});
  },
  async saveShared(s) {
    if (!app.dek) return;
    app.shared = s;
    await putSealed('shared', s).catch(() => {});
    emit('data', { source: 'shared' });
  },
  async resetMirrors() {
    for (const [id, e] of app.clients) {
      e.sync.mirror = null;
      e.sync.stale = true;
      await write(id).catch(() => {});
    }
  },
};
