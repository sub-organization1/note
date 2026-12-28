// 対象者の見せ方に関する小さな共通部品

import { dropDraft, levelOf, loadDraft, prefs } from '../store.js';
import { longDate, maskName, parseYmd, shortDate, weekday, ymd } from '../model.js';
import { button, h } from './kit.js';

export const shownName = (c) => (prefs.mask ? maskName(c.info) : c.info.name);

export const metaText = (c) => [c.info.affiliation, levelOf(c)?.label, c.info.gender].filter(Boolean).join('・');

export function tags(c) {
  return [
    c.info.status === 'closed' && h('span', { class: 'tag' }, '終結'),
    levelOf(c)?.check && c.info.status !== 'closed' && h('span', { class: 'tag tag-act' }, '学年を確認'),
  ];
}

export function dayWord(date) {
  const today = parseYmd(ymd());
  const diff = Math.round((today - parseYmd(date)) / 86400000);
  return diff === 0 ? '今日' : diff === 1 ? '昨日' : shortDate(date);
}

/** 次回の日時。近い日は「今日」「明日」と書く */
export function whenText({ date, time }) {
  if (!date) return '';
  const diff = Math.round((parseYmd(date) - parseYmd(ymd())) / 86400000);
  // 年をまたいでも、近い日なら年は書かない
  const md = Math.abs(diff) < 180 ? `${Number(date.slice(5, 7))}/${Number(date.slice(8))}` : shortDate(date);
  const day = diff === 0 ? '今日' : diff === 1 ? '明日' : `${md}（${weekday(date)}）`;
  return time ? `${day} ${time}` : day;
}

/** 日めくりのように、日にちを大きく見せる */
export const dayMark = (date) => [
  h('span', { class: 'day', 'aria-hidden': 'true' }, h('b', null, String(Number(date.slice(8)))), h('i', null, weekday(date))),
  h('span', { class: 'unseen' }, longDate(date)),
];

/** 保存しないまま閉じた（ロックされた）基本情報があることを知らせる */
export function draftNotice(sc, key, text, resume, cls = '') {
  const box = h('div', { class: cls });
  const draw = async () => {
    const d = await loadDraft(key).catch(() => null);
    box.replaceChildren(
      d
        ? h(
            'section',
            { class: 'notice notice-slim' },
            h('p', null, text),
            h('div', null, button('破棄', () => dropDraft(key).then(draw), { kind: 'text' }), button('続ける', resume)),
          )
        : '',
    );
  };
  sc.on('draft', (d) => d.key === key && draw());
  draw();
  return box;
}

export const monthTitle = (ym) => `${Number(ym.slice(0, 4))}年${Number(ym.slice(5))}月`;

/** 同じ月ごとにまとめる */
export function byMonth(list, dateOf) {
  const out = [];
  for (const x of list) {
    const ym = dateOf(x).slice(0, 7);
    if (out.at(-1)?.ym !== ym) out.push({ ym, items: [] });
    out.at(-1).items.push(x);
  }
  return out;
}
