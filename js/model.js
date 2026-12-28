// データの形と、画面にもドライブにも依存しない計算。Node のテストからも読み込む。

import { joinVersions } from './versions.js';

export const DAY = 86400000;
export const TRASH_DAYS = 30;

export const uid = (prefix) =>
  prefix + Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');

/* ───────── 日付 ───────── */

const pad = (n) => String(n).padStart(2, '0');
const WEEK = '日月火水木金土';

export const ymd = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export function parseYmd(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export const isYmd = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '') && ymd(parseYmd(s)) === s;
export const weekday = (s) => WEEK[parseYmd(s).getDay()];
export const slashDate = (s) => s.replaceAll('-', '/');
export function longDate(s) {
  const d = parseYmd(s);
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日（${weekday(s)}）`;
}
export function shortDate(s, today = ymd()) {
  const d = parseYmd(s);
  const md = `${d.getMonth() + 1}/${d.getDate()}`;
  return s.slice(0, 4) === today.slice(0, 4) ? md : `${d.getFullYear()}/${md}`;
}
export const clock = (ms) => {
  const d = new Date(ms);
  return `${d.getHours()}:${pad(d.getMinutes())}`;
};
export const stamp = (ms) => `${slashDate(ymd(new Date(ms)))} ${clock(ms)}`;

/** 日本の年度（4月はじまり） */
export const schoolYear = (d = new Date()) => (d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1);

/* ───────── 学年・年代 ───────── */

const stages = [
  ['e', '小', '小学', 6],
  ['j', '中', '中学', 3],
  ['h', '高', '高校', 3],
  ['u', '大', '大学', 4],
];
export const GRADES = stages.flatMap(([id, short, long, n]) =>
  Array.from({ length: n }, (_, i) => ({
    id: `${id}${i + 1}`,
    stage: id,
    label: `${short}${i + 1}`,
    long: `${long}${i + 1}年生`,
  })),
);
export const GRADE_OTHER = { id: 'other', stage: 'other', label: 'その他', long: 'その他' };
export const AGES = [10, 20, 30, 40, 50, 60, 70, 80, 90].map((n) => ({
  id: String(n),
  label: n === 90 ? '90代以上' : `${n}代`,
}));

/**
 * level は {kind:'grade', value:'e3', year:2026} か {kind:'age', value:'30'} か null。
 * 学年は「どの年度の学年か」を持っているので、年度が進めば自動で進級できる。
 */
export function resolveLevel(level, { auto = true, on = new Date() } = {}) {
  if (!level) return null;
  if (level.kind === 'age') {
    const a = AGES.find((x) => x.id === level.value);
    return a ? { key: `a${a.id}`, label: a.label, long: a.label, check: false } : null;
  }
  if (level.value === 'other') return { key: 'other', label: 'その他', long: 'その他', check: false };
  const base = GRADES.findIndex((g) => g.id === level.value);
  if (base < 0) return null;
  const years = auto ? Math.max(0, schoolYear(on) - (level.year ?? schoolYear(on))) : 0;
  const g = GRADES[Math.min(base + years, GRADES.length - 1)];
  // 学校段階をまたいだ（小→中など）か、大4を過ぎたら、所属も変わっているはずなので確認を促す
  const check = g.stage !== GRADES[base].stage || base + years > GRADES.length - 1;
  return { key: g.id, label: g.label, long: g.long, check };
}

/** 絞り込みの並び順に使う全選択肢 */
export const LEVEL_ORDER = [...GRADES.map((g) => g.id), 'other', ...AGES.map((a) => `a${a.id}`)];
export const levelLabel = (key) =>
  key === 'other'
    ? 'その他'
    : key[0] === 'a'
      ? AGES.find((a) => `a${a.id}` === key)?.label
      : GRADES.find((g) => g.id === key)?.label;

/* ───────── 基本情報の項目 ───────── */

export const GENDERS = ['男性', '女性'];
export const FIELDS = {
  name: '氏名',
  kana: 'ふりがな',
  affiliation: '所属',
  level: '学年・年代',
  gender: '性別',
  status: '状態',
  complaint: '主訴',
  route: '相談経路',
  clinical: '臨床像',
  hospital: '通院歴',
  medication: '投薬',
  family: '家族構成',
  other: 'その他',
};
export const LONG_FIELDS = ['complaint', 'route', 'clinical', 'hospital', 'medication', 'family', 'other'];

export const emptyInfo = () => ({
  name: '',
  kana: '',
  affiliation: '',
  level: null,
  gender: '',
  status: 'active',
  complaint: '',
  route: '',
  clinical: '',
  hospital: '',
  medication: '',
  family: '',
  other: '',
});

const same = (a, b) => JSON.stringify(a ?? '') === JSON.stringify(b ?? '');

export function fieldText(field, value) {
  if (field === 'level') {
    if (!value) return '';
    const r = resolveLevel(value, { auto: false });
    if (!r) return '';
    return value.kind === 'grade' && value.value !== 'other' ? `${r.long}（${value.year}年度）` : r.long;
  }
  if (field === 'status') return value === 'closed' ? '終結' : '継続中';
  return String(value ?? '');
}

/* ───────── 対象者 ───────── */

export function newClient(info, now = Date.now()) {
  const full = { ...emptyInfo(), ...info };
  return {
    id: uid('c'),
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    info: full,
    times: Object.fromEntries([...Object.keys(full), 'deletedAt'].map((k) => [k, now])),
    history: [],
    records: [],
  };
}

/** 更新時刻。時計が遅れている端末で直しても、必ず元の版より新しくなるようにする */
export const after = (prev, now = Date.now()) => Math.max(now, (prev ?? 0) + 1);

/** 変わった項目だけを書き換え、必要なら変更履歴を足す。変わった項目名の配列を返す */
export function applyInfo(client, patch, { date = ymd(), keepHistory = true, now = Date.now() } = {}) {
  const changed = [];
  for (const [k, v] of Object.entries(patch)) {
    if (!(k in FIELDS) || same(client.info[k], v)) continue;
    if (keepHistory) {
      // 前の変更より前の日付にはしない（いつからの値かが、入り組んで読めなくなるため）
      const last = fieldSince(client, k);
      const on = last && last > date ? last : date;
      client.history.push({ id: uid('h'), field: k, before: client.info[k] ?? '', after: v, date: on, at: now });
    }
    client.info[k] = v;
    client.times[k] = after(client.times[k], now);
    changed.push(k);
  }
  if (changed.length) client.updatedAt = now;
  return changed;
}

const changesOf = (client, field) =>
  client.history.filter((x) => x.field === field).sort((a, b) => a.date.localeCompare(b.date) || a.at - b.at);

/** 1項目の過去の値を新しい順に。それぞれ、その値だった期間をつける */
export function fieldHistory(client, field) {
  const list = changesOf(client, field);
  const out = [];
  list.forEach((x, i) => {
    out.push({ id: x.id, value: fieldText(field, x.before), from: i ? list[i - 1].date : null, to: x.date });
    // 2台で同じ項目を直したとき、採られなかった方の内容もここに残す
    const next = i + 1 < list.length ? list[i + 1].before : client.info[field];
    if (!same(x.after, next)) out.push({ id: `${x.id}+`, value: fieldText(field, x.after), from: x.date, to: list[i + 1]?.date ?? x.date });
  });
  return out.reverse();
}
/** その日の時点での値。昔の記録の写しに、今の所属や学年を書かないために使う */
export const valueOn = (client, field, date) => {
  const next = changesOf(client, field).find((x) => x.date > date);
  return next ? next.before : client.info[field];
};
export const fieldSince = (client, field) => {
  const list = client.history.filter((x) => x.field === field);
  return list.length ? list.reduce((a, b) => (a.date > b.date || (a.date === b.date && a.at > b.at) ? a : b)).date : null;
};

/* ───────── 記録 ───────── */

export function newRecord({ date = ymd(), body = '' } = {}, now = Date.now()) {
  return { id: uid('r'), date, body, createdAt: now, updatedAt: now, deletedAt: null };
}

/** 生きている記録を古い順に。n は第何回か（別端末の版は回数に数えない） */
export function sessions(client) {
  let n = 0;
  return client.records
    .filter((r) => !r.deletedAt)
    .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1))
    .map((r) => ({ rec: r, n: r.conflictOf ? null : ++n }));
}
/** 検索の対象にする文章（本文と申し送り） */
export const textOf = (rec) => (rec.next?.note ? `${rec.body}\n${rec.next.note}` : rec.body);
export const sessionLabel = (n) => (n === null ? '別の端末の版' : `第${n}回`);
export const firstLine = (body) => body.replace(/\s+/g, ' ').trim();

/* ───────── 次回の予定と申し送り ───────── */

// 「次回」は、それを決めた回の記録に付ける（rec.next）。次の記録を書けば自然に役目を終え、あとから読み返せる。
// まだ1件も記録がない人の分（初回の予約）だけは、対象者に付ける（client.next）。

export const blankPlan = () => ({ date: '', time: '', note: '' });
export const hasPlan = (p) => !!p && !!(p.date || p.note?.trim());

/** 最後に決めた「次回」。その日以降の記録がもう書かれていたら、済んだものとして null */
function livePlan(client, list) {
  const all = [{ next: client.next, rid: null, date: '' }, ...list.map(({ rec }) => ({ next: rec.next, rid: rec.id, date: rec.date }))];
  const i = all.findLastIndex((x) => hasPlan(x.next));
  if (i < 0) return null;
  const { next, rid } = all[i];
  const met = all.slice(i + 1).some((x) => !next.date || x.date >= next.date);
  return met ? null : { ...blankPlan(), ...next, rid };
}
const counted = (client) => sessions(client).filter((s) => s.n !== null);
export const lastSession = (client) => counted(client).at(-1)?.rec ?? null;
export const planOf = (client) => livePlan(client, counted(client));
/** その記録（rid がなければ、これから書く記録）を書くときに見る、前の回までの「次回」 */
export function handover(client, rid) {
  const list = counted(client);
  const i = rid ? list.findIndex((s) => s.rec.id === rid) : list.length;
  return i < 0 ? null : livePlan(client, list.slice(0, i));
}
/** 予定のある人を、日付と時刻の早い順に */
export const schedule = (clients) =>
  clients
    .filter((c) => c.info.status !== 'closed')
    .map((c) => ({ c, plan: planOf(c) }))
    .filter((x) => x.plan?.date)
    .sort((a, b) => `${a.plan.date} ${a.plan.time || '99'}`.localeCompare(`${b.plan.date} ${b.plan.time || '99'}`) || a.c.createdAt - b.c.createdAt);

/* ───────── ゴミ箱 ───────── */

/** 30日を過ぎたゴミ箱の中身を空にする。消した印だけは、ほかの端末に伝えるために残す */
export function purgeTrash(client, now = Date.now()) {
  let hit = false;
  for (const r of client.records) {
    if (r.deletedAt && !r.purged && now - r.deletedAt > TRASH_DAYS * DAY) {
      purgeRecord(r);
      hit = true;
    }
  }
  if (client.deletedAt && !client.purged && now - client.deletedAt > TRASH_DAYS * DAY) {
    purgeClient(client, now);
    hit = true;
  }
  if (hit) client.updatedAt = now;
  return hit;
}
export function purgeRecord(r) {
  // 時刻は1だけ進める。別の端末で復元されていたら、そちらが必ず勝つようにするため
  r.past = lineage(r.past, [r.updatedAt]);
  r.body = '';
  r.purged = true;
  for (const k of ['next', 'nextAt', 'vers', 'versCut']) delete r[k];
  r.updatedAt += 1;
}
export function purgeClient(client, now = Date.now()) {
  client.purged = true;
  client.info = emptyInfo();
  client.history = [];
  client.records = [];
  delete client.next;
  client.updatedAt = now;
}

/* ───────── 端末間のマージ ───────── */

const canon = (v) =>
  Array.isArray(v)
    ? v.map(canon)
    : v && typeof v === 'object'
      ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])]))
      : v;
export const canonical = (client) =>
  JSON.stringify(
    canon({
      ...client,
      records: [...client.records].sort((a, b) => (a.id < b.id ? -1 : 1)),
      history: [...client.history].sort((a, b) => (a.id < b.id ? -1 : 1)),
    }),
  );

/** その記録が「どの版を踏まえて書かれたか」の一覧。更新時刻を版の番号として使う */
export const lineage = (...lists) => [...new Set(lists.flatMap((x) => x ?? []))].sort((a, b) => a - b).slice(-100);

/** 送る直前に、今の版を一覧へ足す。足したものがあれば true */
export function markSent(client) {
  let hit = false;
  for (const r of client.records) {
    if (r.past?.includes(r.updatedAt)) continue;
    r.past = lineage(r.past, [r.updatedAt]);
    hit = true;
  }
  return hit;
}

/** 1件の記録を合わせる。相手の版を踏まえずに書かれていたら、負けた方を控えとして返す */
function mergeRecord(l, r) {
  const content = (x) => JSON.stringify([x.body, x.deletedAt ?? null, !!x.purged]);
  const tie = l.updatedAt === r.updatedAt;
  const [win, lose] = (tie ? content(r) > content(l) : r.updatedAt > l.updatedAt) ? [r, l] : [l, r];
  const rec = structuredClone(win);
  rec.past = lineage(l.past, r.past, [lose.updatedAt]);
  // 日付は本文とは別に、あとから直した方を採る
  const d = (x) => `${String(x.dateAt ?? 0).padStart(16, '0')}${x.date}`;
  if (d(lose) > d(win)) Object.assign(rec, { date: lose.date, dateAt: lose.dateAt });
  // 「次回」と前の版も、本文とは別に合わせる
  for (const k of ['next', 'nextAt', 'vers', 'versCut']) delete rec[k];
  if (!rec.purged) {
    const p = (x) => `${String(x.nextAt ?? 0).padStart(16, '0')}${JSON.stringify(x.next ?? null)}`;
    const { next, nextAt } = p(l) > p(r) ? l : r;
    if (nextAt) Object.assign(rec, { next: structuredClone(next), nextAt });
    const cut = Math.max(l.versCut ?? 0, r.versCut ?? 0);
    const vers = joinVersions({ cut }, l.vers, r.vers);
    if (cut) rec.versCut = cut;
    if (vers.length) rec.vers = vers;
  }

  const apart = tie ? content(l) !== content(r) : !win.past?.includes(lose.updatedAt);
  const lost = apart && lose.body.trim() && !win.body.includes(lose.body.trim());
  // id を決め打ちにして、どちらの端末で合わせても同じ1件になるようにする
  return { rec, copy: lost ? copyOf(lose) : null };
}

/** 「別の端末の版」として残す控え。次回と前の版は元の記録に残るので、控えには持たせない */
export function copyOf(rec) {
  const { next, nextAt, vers, versCut, ...rest } = structuredClone(rec);
  return { ...rest, id: `${rec.id}~${rec.updatedAt}`, conflictOf: rec.id };
}

/** いちばん最近に書かれた記録の時刻。消したあとに書かれたものがあるかを見るのに使う */
const lastWritten = (client) => Math.max(0, ...client.records.filter((r) => !r.deletedAt).map((r) => r.updatedAt));

/**
 * 端末側 local とドライブ側 remote を合わせる。
 * - 基本情報は項目ごと、記録は1件ごとに新しい方を採る
 * - 同じ記録を両方の端末で書き換えていたら、古い方を「別の端末の版」として残す（黙って消さない）
 * - 消した対象者に、別の端末でそのあと記録が書かれていたら、消さずに元へ戻す
 */
export function mergeClient(local, remote) {
  const out = structuredClone(local);
  const conflicts = [];

  if (remote.purged || local.purged) {
    // 別の端末で「元に戻す」が押されていたり、消したあとに記録が書かれていたりしたら、そちらを採る
    const [gone, other] = remote.purged ? [remote, local] : [local, remote];
    const alive = other.purged || other.deletedAt ? 0 : Math.max(other.times.deletedAt ?? 0, lastWritten(other));
    const back = alive > (gone.times.deletedAt ?? 0);
    const p = structuredClone(back ? other : gone);
    if (back) p.times.deletedAt = alive;
    return { merged: p, conflicts, revived: back && gone === local, needsPush: canonical(p) !== canonical(remote) };
  }

  for (const k of new Set([...Object.keys(local.times), ...Object.keys(remote.times)])) {
    const [l, r] = [local.times[k] ?? 0, remote.times[k] ?? 0];
    const own = k === 'deletedAt' || k === 'next'; // 基本情報の項目ではないもの
    const value = (c) => JSON.stringify((own ? c[k] : c.info[k]) ?? null);
    if (r > l || (r === l && value(remote) > value(local))) {
      out.times[k] = remote.times[k];
      if (own) out[k] = structuredClone(remote[k] ?? null);
      else out.info[k] = structuredClone(remote.info[k]);
    }
  }

  const byId = new Map(local.records.map((r) => [r.id, structuredClone(r)]));
  for (const r of remote.records) {
    const l = byId.get(r.id);
    if (!l) {
      byId.set(r.id, structuredClone(r));
      continue;
    }
    const { rec, copy } = mergeRecord(l, r);
    byId.set(r.id, rec);
    if (copy && !byId.has(copy.id) && !remote.records.some((x) => x.id === copy.id)) {
      byId.set(copy.id, copy);
      if (!copy.deletedAt) conflicts.push(copy.id);
    }
  }
  out.records = [...byId.values()];

  const written = lastWritten(out);
  const revived = !!out.deletedAt && written > (out.times.deletedAt ?? 0);
  if (revived) {
    out.deletedAt = null;
    out.times.deletedAt = written;
  }

  const hist = new Map([...local.history, ...remote.history].map((x) => [x.id, x]));
  out.history = [...hist.values()].sort((a, b) => a.at - b.at);
  out.createdAt = Math.min(local.createdAt, remote.createdAt);
  out.updatedAt = Math.max(local.updatedAt, remote.updatedAt);
  return { merged: out, conflicts, revived, needsPush: canonical(out) !== canonical(remote) };
}

/* ───────── ドライブに置く「読める写し」 ───────── */

/** フォルダ名・ファイル名に使えない文字を全角に置き換える */
export const safeName = (s) =>
  String(s)
    .replace(/[\\/:*?"<>|]/g, (c) => '＼／：＊？”＜＞｜'['\\/:*?"<>|'.indexOf(c)])
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);

const planText = (p) =>
  '■ 次回\n' +
  (p.date ? `予定：${longDate(p.date)}${p.time ? ` ${p.time}` : ''}\n` : '') +
  (p.note.trim() ? `申し送り：${p.note.trim().replace(/\n/g, '\n　　　　　')}\n` : '');

const block = (title, text) => `■ ${title}\n${text?.trim() ? text.trim() : '（記載なし）'}\n`;

export function infoText(client) {
  const i = client.info;
  const list = sessions(client).filter((s) => s.n !== null);
  const line = (k, v) => `${k}：${v || '（記載なし）'}\n`;
  let t = `基本情報　${i.name}\n\n`;
  t += line('氏名', i.kana ? `${i.name}（${i.kana}）` : i.name);
  t += line('所属', i.affiliation);
  t += line(i.level?.kind === 'age' ? '年代' : '学年', fieldText('level', i.level));
  t += line('性別', i.gender);
  t += line('状態', fieldText('status', i.status));
  t += list.length
    ? `面談記録：${list.length}回（初回 ${slashDate(list[0].rec.date)} ／ 直近 ${slashDate(list.at(-1).rec.date)}）\n\n`
    : '面談記録：まだありません\n\n';
  const plan = planOf(client);
  if (plan) t += `${planText(plan)}\n`;
  t += LONG_FIELDS.map((k) => block(FIELDS[k], i[k])).join('\n');
  if (client.history.length) {
    t += '\n■ 変更履歴\n';
    for (const x of [...client.history].sort((a, b) => b.date.localeCompare(a.date) || b.at - a.at)) {
      const v = (s) => (fieldText(x.field, s) || '（記載なし）').replace(/\n/g, '\n　　　　　');
      t += `・${slashDate(x.date)}　${FIELDS[x.field]}\n　　変更前：${v(x.before)}\n　　変更後：${v(x.after)}\n`;
    }
  }
  t += `\n――――――――――\n最終更新：${stamp(client.updatedAt)}\n`;
  return t + 'アプリが自動で作っている閲覧用の写しです。ここを書き換えても、アプリの記録は変わりません。\n';
}

export function recordText(client, rec, n) {
  const i = client.info;
  const lv = resolveLevel(valueOn(client, 'level', rec.date), { on: parseYmd(rec.date) });
  const meta = [valueOn(client, 'affiliation', rec.date), lv?.long].filter(Boolean).join('　');
  return (
    `${i.name}　${sessionLabel(n)}\n${longDate(rec.date)}\n${meta ? `${meta}\n` : ''}\n` +
    `${rec.body.trimEnd()}\n${hasPlan(rec.next) ? `\n${planText({ ...blankPlan(), ...rec.next })}` : ''}\n――――――――――\n最終更新：${stamp(rec.updatedAt)}\n`
  );
}

/** ドライブ上にあるべきフォルダとファイルの一覧。削除済みなら null */
export function mirrorPlan(client) {
  if (client.deletedAt || client.purged) return null;
  return {
    affiliation: safeName(client.info.affiliation) || '所属なし',
    folder: safeName(client.info.name) || '名前未入力',
    files: [
      { key: 'info', name: '00_基本情報.txt', text: infoText(client) },
      ...sessions(client).map(({ rec, n }) => ({
        key: rec.id,
        name: `${rec.date} ${n === null ? '（別の端末の版）' : `第${n}回`}.txt`,
        text: recordText(client, rec, n),
      })),
    ],
  };
}

export const hash = (s) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return `${(h >>> 0).toString(36)}.${s.length}`;
};

/* ───────── 氏名を伏せる表示 ───────── */

const ROMAJI = [
  ['あ', 'A'], ['いゐ', 'I'], ['う', 'U'], ['えゑ', 'E'], ['おを', 'O'],
  ['かきくけこ', 'K'], ['がぎぐげご', 'G'], ['さしすせそ', 'S'], ['ざずぜぞ', 'Z'], ['じ', 'J'],
  ['たてと', 'T'], ['ち', 'C'], ['つ', 'T'], ['だぢづでど', 'D'], ['なにぬねの', 'N'],
  ['はひへほ', 'H'], ['ふ', 'F'], ['ばびぶべぼ', 'B'], ['ぱぴぷぺぽ', 'P'], ['まみむめも', 'M'],
  ['やゆよ', 'Y'], ['らりるれろ', 'R'], ['わ', 'W'],
];
export function maskName({ name, kana }) {
  const parts = (kana || '').trim().split(/\s+/).filter(Boolean);
  const initials = parts.map((p) => {
    const c = p[0].replace(/[ァ-ヶ]/, (x) => String.fromCharCode(x.charCodeAt(0) - 0x60));
    return ROMAJI.find(([set]) => set.includes(c))?.[1];
  });
  if (initials.length && initials.every(Boolean)) return initials.map((x) => `${x}.`).join('');
  return name ? `${[...name][0]}＊＊` : '＊＊';
}
