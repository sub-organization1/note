// 検索。全角/半角、ひらがな/カタカナ、大文字/小文字の違いを吸収する。

import { textOf } from './model.js';

const toHira = (s) => s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
const foldChar = (c) => toHira(c.normalize('NFKC').toLowerCase());

/** 正規化した文字列と、その各文字が元の何文字目から来たかの対応表 */
export function fold(text) {
  let norm = '';
  const from = [];
  const to = [];
  for (let i = 0; i < text.length; ) {
    let size = text.codePointAt(i) > 0xffff ? 2 : 1;
    // 半角カナの濁点・半濁点は前の文字とまとめて1文字にする
    if (/[\uff9e\uff9f\u3099\u309a]/.test(text[i + size] ?? '')) size += 1;
    const f = foldChar(text.slice(i, i + size));
    for (let k = 0; k < f.length; k++) {
      from.push(i);
      to.push(i + size);
    }
    norm += f;
    i += size;
  }
  return { norm, from, to };
}

/** スペース区切りの検索語。すべて含むものを探す */
export const parseQuery = (q) => [
  ...new Set(
    q
      .split(/[\s\u3000]+/)
      .map((w) => fold(w).norm)
      .filter(Boolean),
  ),
];

const cache = new Map();
function folded(text) {
  let f = cache.get(text);
  if (!f) {
    if (cache.size > 4000) cache.clear();
    f = fold(text);
    cache.set(text, f);
  }
  return f;
}
/** ロック時に、検索用に持っていた本文を捨てる */
export const forgetSearchCache = () => cache.clear();

function countIn(norm, term) {
  let n = 0;
  for (let i = norm.indexOf(term); i >= 0; i = norm.indexOf(term, i + term.length)) n++;
  return n;
}

export const count = (text, terms) => terms.reduce((sum, t) => sum + countIn(folded(text).norm, t), 0);
export const hasAll = (text, terms) => terms.every((t) => folded(text).norm.includes(t));

/** 一致した範囲（元の文字位置）を、重なりをまとめて返す */
export function ranges(text, terms) {
  const { norm, from, to } = folded(text);
  const found = [];
  for (const t of terms) {
    for (let i = norm.indexOf(t); i >= 0; i = norm.indexOf(t, i + t.length)) {
      found.push([from[i], to[i + t.length - 1]]);
    }
  }
  found.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out = [];
  for (const r of found) {
    const last = out.at(-1);
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else out.push([...r]);
  }
  return out;
}

/** 本文を [{t, hit}] に分ける（ハイライト表示用） */
export function segments(text, terms) {
  const out = [];
  let p = 0;
  for (const [a, b] of ranges(text, terms)) {
    if (a > p) out.push({ t: text.slice(p, a), hit: false });
    out.push({ t: text.slice(a, b), hit: true });
    p = b;
  }
  if (p < text.length) out.push({ t: text.slice(p), hit: false });
  return out;
}

/** 最初の一致箇所の前後を抜き出す */
export function snippet(text, terms, around = 20) {
  const flat = text.replace(/\s+/g, ' ').trim();
  const [first] = ranges(flat, terms);
  if (!first) return segments(flat.slice(0, around * 3), []);
  const a = Math.max(0, first[0] - around);
  const b = Math.min(flat.length, first[1] + around * 2);
  const segs = segments(flat.slice(a, b), terms);
  if (a > 0) segs.unshift({ t: '…', hit: false });
  if (b < flat.length) segs.push({ t: '…', hit: false });
  return segs;
}

/**
 * 対象者1人を検索語で調べる。
 * records: 記録のうち検索語をすべて含むもの、hits: その中での出現回数の合計。
 * nameHit: 氏名・ふりがなに一致。infoHits: 基本情報での出現回数。
 */
export function searchClient(client, list, terms) {
  const records = [];
  let hits = 0;
  for (const s of list) {
    if (!hasAll(textOf(s.rec), terms)) continue;
    const c = count(textOf(s.rec), terms);
    hits += c;
    records.push({ ...s, count: c });
  }
  const i = client.info;
  const names = `${i.name}\n${i.name.replace(/\s/g, '')}\n${i.kana}\n${i.kana.replace(/\s/g, '')}`;
  const info = [i.complaint, i.route, i.clinical, i.hospital, i.medication, i.family, i.other].join('\n');
  return { records, hits, nameHit: hasAll(names, terms), infoHits: hasAll(info, terms) ? count(info, terms) : 0 };
}
