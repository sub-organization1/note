// 全画面の読み返しモード。文字を読むための画面で、入力欄を一切置かないのでキーボードは出ない。

import { app, client, lock, prefs, setPref } from '../store.js';
import { hasPlan, longDate, sessionLabel, sessions } from '../model.js';
import { parseQuery, segments } from '../search.js';
import { button, h, icon, iconButton, segmented, sheet } from './kit.js';
import { byMonth, dayMark, monthTitle, shownName } from './bits.js';
import { back, go } from './nav.js';

let query = '';
export const setReaderTerms = (q) => (query = q);

const SIZES = [16, 18, 20, 22, 25, 28];

// 通し読みを途中でやめた場所。次はそこから読めるようにする（控えるのは無作為な ID だけ）
const markKey = () => (app.demo ? 'sn.demo.read' : 'sn.read');
const marksRead = () => JSON.parse(localStorage.getItem(markKey()) ?? '{}');

export function readerScreen(sc, id, rid) {
  const terms = parseQuery(query);
  const c = client(id);
  const ss = sessions(c);
  const url = (tail = '') => `#/c/${id}${tail}`;
  const through = !rid; // 一覧から始めた通し読み。前にやめた場所か、第1回から始める
  let now = Math.max(0, ss.findIndex((s) => s.rec.id === (rid ?? marksRead()[id])));
  let held = null; // ボタンで選んだ記録。指で動かすまでは、位置から数え直さない

  const articles = ss.map(({ rec, n }) =>
    h(
      'article',
      { class: 'page', 'data-rid': rec.id },
      h('header', null, h('h2', null, longDate(rec.date)), h('p', null, sessionLabel(n))),
      h('div', { class: 'page-text' }, rec.body.trim() ? marks(rec.body.trim()) : h('span', { class: 'blank' }, '本文なし')),
      hasPlan(rec.next) &&
        h('div', { class: 'page-next' }, h('b', null, '次回'), rec.next.date ? ` ${longDate(rec.next.date)} ${rec.next.time}` : '', rec.next.note ? h('p', null, marks(rec.next.note.trim())) : ''),
    ),
  );
  function marks(text) {
    return terms.length ? segments(text, terms).map((s) => (s.hit ? h('mark', null, s.t) : s.t)) : text;
  }

  let y0 = 0; // 直前の位置。読み進めている間は操作部を隠し、戻るか、画面に触れると出す

  const title = h('span');
  const flow = h('div', { class: 'flow scroll', tabindex: '0', 'aria-label': '記録の本文' }, h('div', { class: 'flow-in' }, articles, ss.length ? h('p', { class: 'fin' }, '最新の記録まで読みました') : h('p', { class: 'fin' }, 'まだ記録がありません')));

  const close = () => {
    if (through && ss[now]) localStorage.setItem(markKey(), JSON.stringify({ ...marksRead(), [id]: ss[now].rec.id }));
    // 通し読みや検索結果から来たなら一覧へ、1件の記録から来たなら、今読んでいた記録へ戻る
    back(!through && !terms.length && ss[now] ? url(`/r/${ss[now].rec.id}`) : url());
  };

  /* ── 前後の記録へ ── */

  const jump = (i, smooth = true) => {
    const a = articles[i];
    if (!a) return;
    now = held = i;
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    // 見出しが上のバーに隠れない位置まで
    flow.scrollTo({ top: a.querySelector('header').offsetTop - 76, behavior: smooth && !calm ? 'smooth' : 'instant' });
    track();
  };
  const older = h('button', { type: 'button', class: 'turn', onclick: () => jump(now - 1) }, icon('up'), h('span', null, '前の回'));
  const newer = h('button', { type: 'button', class: 'turn', onclick: () => jump(now + 1) }, h('span', null, '次の回'), icon('down'));

  /* ── 検索語のある場所を順に見る ── */

  const hits = articles.flatMap((a) => [...a.querySelectorAll('mark')]);
  let hit = -1;
  const hitText = h('span', { class: 'hit-count', role: 'status' });
  const hitRid = () => hits[hit].closest('.page').dataset.rid;
  const toHit = (i, smooth = true) => {
    if (!hits.length) return;
    hits[hit]?.classList.remove('now');
    hit = (i + hits.length) % hits.length;
    const m = hits[hit];
    m.classList.add('now');
    const top = flow.scrollTop + m.getBoundingClientRect().top - flow.getBoundingClientRect().top - flow.clientHeight * 0.35;
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    flow.scrollTo({ top, behavior: smooth && !calm ? 'smooth' : 'instant' });
    hitText.replaceChildren(h('span', null, `「${query.trim()}」`), h('b', null, `${hit + 1} / ${hits.length}`));
    now = held = ss.findIndex((s) => s.rec.id === hitRid());
    track();
  };

  /* ── 日付で飛ぶ ── */

  const dates = () => {
    const leap = (i) => () => {
      s.close();
      jump(i, false);
    };
    const s = sheet({
      title: '日付から選ぶ',
      body: h(
        'div',
        { class: 'list records' },
        h('div', { class: 'ends' }, button('はじめから', leap(0), { kind: 'quiet' }), button('最新へ', leap(ss.length - 1), { kind: 'quiet' })),
        byMonth(ss.map((x, i) => ({ ...x, i })).toReversed(), (x) => x.rec.date).map(({ ym, items }) =>
          h(
            'section',
            null,
            h('h3', { class: 'month' }, monthTitle(ym)),
            items.map(({ rec, n, i }) =>
              h(
                'button',
                {
                  type: 'button',
                  class: 'rec',
                  'aria-current': i === now ? 'true' : null,
                  onclick: leap(i),
                },
                dayMark(rec.date),
                h('span', { class: 'rec-main' }, h('span', { class: 'rec-n' }, sessionLabel(n)), h('span', { class: 'rec-text' }, rec.body.slice(0, 80))),
              ),
            ),
          ),
        ),
      ),
    });
  };

  /* ── 文字の見え方 ── */

  const applyLook = () => {
    el.style.setProperty('--read-size', `${SIZES[prefs.readerSize - 1]}px`);
    el.dataset.face = prefs.readerFont;
  };
  const look = () => {
    const resize = (d) => {
      const at = keepPlace();
      setPref('readerSize', Math.min(SIZES.length, Math.max(1, prefs.readerSize + d)));
      applyLook();
      at();
      small.disabled = prefs.readerSize === 1;
      large.disabled = prefs.readerSize === SIZES.length;
    };
    const small = h('button', { type: 'button', class: 'size', 'aria-label': '文字を小さく', onclick: () => resize(-1), disabled: prefs.readerSize === 1 }, h('span', { class: 'aa-s' }, 'あ'));
    const large = h('button', { type: 'button', class: 'size', 'aria-label': '文字を大きく', onclick: () => resize(1), disabled: prefs.readerSize === SIZES.length }, h('span', { class: 'aa-l' }, 'あ'));
    sheet({
      title: '文字の見え方',
      body: h(
        'div',
        { class: 'stack' },
        h('div', { class: 'sizes' }, small, large),
        segmented({
          label: '読み返すときの書体',
          options: [
            ['same', '普段と同じ'],
            ['mincho', '明朝'],
          ],
          value: prefs.readerFont,
          onchange: (v) => {
            const at = keepPlace();
            setPref('readerFont', v);
            applyLook();
            at();
          },
        }),
      ),
    }).el.classList.add('clear');
  };
  /** 文字の大きさを変えても、読んでいた場所がずれないようにする */
  const keepPlace = () => {
    const a = articles[now];
    if (!a) return () => {};
    const ratio = (flow.scrollTop - a.offsetTop) / a.offsetHeight;
    return () => {
      flow.scrollTop = a.offsetTop + ratio * a.offsetHeight;
      y0 = flow.scrollTop;
    };
  };

  /* ── 画面 ── */

  const picker = h('button', { type: 'button', class: 'reader-title', onclick: dates, disabled: !ss.length }, title, icon('down'));
  const el = h(
    'main',
    { class: 'reader', 'aria-label': `${shownName(c)}さんの記録を読む` },
    flow,
    h(
      'header',
      { class: 'reader-bar' },
      iconButton('close', '全画面を閉じる', close),
      picker,
      h('div', { class: 'bar-end' }, h('button', { type: 'button', class: 'ib aa', 'aria-label': '文字の見え方', onclick: look }, 'あ'), iconButton('lock', '画面を隠す（ロック）', () => lock())),
    ),
    h(
      'footer',
      { class: 'reader-foot' },
      hits.length
        ? [iconButton('up', '前の一致', () => toHit(hit - 1)), hitText, iconButton('down', '次の一致', () => toHit(hit + 1)), button('編集', () => go(url(`/r/${hitRid()}`), { replace: true, toEdit: true }), { kind: 'soft', ic: 'pen' })]
        : [older, newer],
    ),
  );

  const track = () => {
    now = held ?? Math.max(0, articles.findLastIndex((a) => a.offsetTop <= flow.scrollTop + 80));
    const s = ss[now];
    title.textContent = s ? `${longDate(s.rec.date).replace(/^\d+年/, '')} ${sessionLabel(s.n)}` : '記録';
    picker.setAttribute('aria-label', `${title.textContent}、日付から選ぶ`);
    older.disabled = now <= 0;
    newer.disabled = now >= ss.length - 1;
  };

  const onScroll = () => {
    const y = flow.scrollTop;
    if (Math.abs(y - y0) > 12) {
      const end = y + flow.clientHeight >= flow.scrollHeight - 40;
      el.classList.toggle('bare', y > y0 && y > 60 && !end && !hits.length);
      y0 = y;
    }
    track();
  };
  flow.addEventListener('scroll', onScroll, { passive: true });
  const letGo = () => (held = null);
  for (const type of ['touchmove', 'wheel']) flow.addEventListener(type, letGo, { passive: true });
  flow.addEventListener('pointerdown', (e) => e.target === flow && letGo()); // スクロールバー
  flow.addEventListener('click', () => {
    if (getSelection()?.isCollapsed !== false) el.classList.toggle('bare');
  });
  const onkey = (e) => {
    if (document.querySelector('dialog[open]')) return;
    if (e.key === 'Escape') close();
    else if (e.key === 'ArrowLeft') jump(now - 1);
    else if (e.key === 'ArrowRight') jump(now + 1);
    else if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(e.key)) letGo();
    else if (e.key.toLowerCase() === 'g' && (e.metaKey || e.ctrlKey) && hits.length) {
      e.preventDefault();
      toHit(hit + (e.shiftKey ? -1 : 1));
    }
  };
  document.addEventListener('keydown', onkey);
  sc.add(() => document.removeEventListener('keydown', onkey));

  applyLook();
  return {
    el,
    ready() {
      jump(now, false);
      if (hits.length) {
        const first = articles[now]?.querySelector('mark');
        toHit(Math.max(0, hits.indexOf(first)), false);
      }
      y0 = flow.scrollTop;
      track();
      flow.focus({ preventScroll: true });
    },
  };
}
