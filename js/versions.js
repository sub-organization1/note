// 記録の「前の版」。自動保存で上書きされた文章を、あとから取り戻せるようにする。
// 残すのは、次の2つのときの直前の内容だけ：
//   ・前に書いてから10分以上たって、また書き始めたとき
//   ・30文字以上の文章が消えたとき（まとめて消しても、少しずつ消しても）

export const KEEP_DAYS = 365;
export const KEEP_MAX = 20;
const GAP = 10 * 60000;
const CUT = 30;

/** 前の版をまとめる。新しい順に KEEP_MAX 件。どの端末でどの順に合わせても、同じ結果になる */
export function joinVersions({ cut = 0, now = Date.now() }, ...lists) {
  const seen = new Map(lists.flatMap((x) => x ?? []).map((v) => [`${v.at}/${v.body}`, v]));
  return [...seen.values()]
    .filter((v) => v.at > cut && now - v.at < KEEP_DAYS * 86400000)
    .sort((a, b) => b.at - a.at || (a.body < b.body ? 1 : -1))
    .slice(0, KEEP_MAX);
}

export function keepVersion(rec, body, at) {
  if (!body.trim() || rec.vers?.some((v) => v.body === body)) return;
  const cut = rec.versCut ?? 0;
  const vers = joinVersions({ cut }, rec.vers, [{ at: Math.max(at, cut + 1), body }]);
  if (vers.length) rec.vers = vers;
}

/** 前の版をすべて消す。別の端末に残っている分も、同期のときに消える */
export function dropVersions(rec, now = Date.now()) {
  delete rec.vers;
  rec.versCut = Math.max(now, (rec.versCut ?? 0) + 1);
}

/** 書き換えで消えた文字数と、入った文字数 */
function change(prev, next) {
  const max = Math.min(prev.length, next.length);
  let a = 0;
  while (a < max && prev[a] === next[a]) a++;
  let b = 0;
  while (b < max - a && prev.at(-1 - b) === next.at(-1 - b)) b++;
  return { removed: prev.length - a - b, inserted: next.length - a - b };
}

// 記録ID → いま書いている分の様子。peak は、まだ残していない中でいちばん長かったときの本文
const live = new Map();
/** ロックのときに、覚えている本文を捨てる */
export const forgetVersions = () => live.clear();

/** 本文を next に書き換える直前に呼び、必要なら今の本文を版として残す。mid は日本語の変換の途中 */
export function beforeWrite(rec, next, { now = Date.now(), mid = false } = {}) {
  const s = live.get(rec.id) ?? { grown: true, peak: null };
  live.set(rec.id, s);
  const { removed, inserted } = change(rec.body, next);
  if (!mid) {
    const old = { body: rec.body, at: rec.updatedAt };
    let lost = [];
    if (now - rec.updatedAt > GAP) lost = [old];
    else if (s.grown) {
      if (!s.peak || old.body.length >= s.peak.body.length) s.peak = old;
      if (removed >= CUT) lost = [s.peak, old];
      else if (s.peak.body.length - next.length >= CUT) lost = [s.peak];
    }
    if (lost.length) {
      for (const v of lost) keepVersion(rec, v.body, v.at);
      Object.assign(s, { grown: false, peak: null }); // 続けて消している間は、同じ文章を何度も残さない
    }
  }
  if (inserted > 0) s.grown = true;
}

const sentences = (s) => s.match(/[^。！？!?\n]*[。！？!?\n]+|[^。！？!?\n]+$/g) ?? [];

/** 前の版を文ごとに分け、今の本文にない文に印（hit）を付ける */
export function missing(old, now) {
  const a = sentences(old);
  const b = sentences(now).map((x) => x.trim());
  const key = a.map((x) => x.trim());
  let kept;
  if (a.length * b.length > 4e6) {
    const set = new Set(b);
    kept = key.map((x) => set.has(x));
  } else {
    // 並び順も含めて、共通する文をいちばん長くとる
    const t = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
    for (let i = a.length - 1; i >= 0; i--)
      for (let j = b.length - 1; j >= 0; j--) t[i][j] = key[i] === b[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
    kept = key.map(() => false);
    for (let i = 0, j = 0; i < a.length && j < b.length; ) {
      if (key[i] === b[j]) (kept[i++] = true), j++;
      else if (t[i + 1][j] >= t[i][j + 1]) i++;
      else j++;
    }
  }
  const out = [];
  a.forEach((x, i) => {
    const hit = !kept[i] && !!key[i];
    if (out.length && (out.at(-1).hit === hit || !key[i])) out.at(-1).t += x;
    else out.push({ t: x, hit });
  });
  return out;
}
