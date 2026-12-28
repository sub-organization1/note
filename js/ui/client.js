// 第2層1：対象者の画面。左に記録の一覧、右に本文か基本情報（狭い画面ではどちらか一方）

import { client, lock, prefs, trashClient, restoreClient } from '../store.js';
import { FIELDS, fieldHistory, fieldSince, fieldText, firstLine, LONG_FIELDS, planOf, sessionLabel, sessions, slashDate, textOf, ymd } from '../model.js';
import { parseQuery, searchClient, snippet } from '../search.js';
import { button, confirm, h, icon, iconButton, marked, menu, scope, searchField, toast } from './kit.js';
import { byMonth, dayMark, draftNotice, metaText, monthTitle, shownName, tags, whenText } from './bits.js';
import { syncChip } from './syncchip.js';
import { openForm } from './form.js';
import { editor } from './editor.js';
import { openPlan } from './plan.js';
import { setReaderTerms } from './reader.js';
import { back, go, parse, takeEdit } from './nav.js';

export const WIDE = matchMedia('(min-width: 840px)');

// ホームで探した言葉を、対象者を開いたあともそのまま使う
let carried = '';
export const carryQuery = (q) => (carried = q);

export function clientScreen(sc, id, firstRoute) {
  let route = firstRoute;
  let query = carried;
  carried = '';
  let detailScope = scope();
  let detailKey = null;
  let detail = null;
  sc.add(() => detailScope.end());

  const url = (tail = '') => `#/c/${id}${tail}`;
  const c = () => client(id);

  /* ── 左：一覧 ── */

  const head = h('div', { class: 'who' });
  const card = h('div');
  const unsaved = draftNotice(sc, id, '基本情報に、保存していない変更があります', () => openForm({ id }));
  const list = h('div', { class: 'list records' });
  const found = h('div', { class: 'list-meta' });
  const search = searchField({
    label: 'この人の記録を検索',
    value: query,
    oninput: (v) => {
      query = v;
      drawList();
    },
  });

  function drawHead() {
    const p = c();
    head.replaceChildren(
      h('h1', null, shownName(p)),
      !prefs.mask && p.info.kana ? h('p', { class: 'kana' }, p.info.kana) : '',
      h('p', { class: 'who-meta' }, metaText(p) || '所属・学年は未入力', tags(p)),
    );
    const line = (k) =>
      h('div', null, h('dt', null, FIELDS[k]), h('dd', { class: p.info[k] ? '' : 'blank' }, firstLine(p.info[k]) || '未記入'));
    card.replaceChildren(
      h(
        'a',
        {
          class: 'info-card',
          href: url('/info'),
          'aria-current': current().pane === 'info' ? 'true' : null,
          onclick: (e) => {
            e.preventDefault();
            open('/info');
          },
        },
        h('div', { class: 'info-card-head' }, h('b', null, '基本情報'), icon('next')),
        h('dl', null, line('complaint'), line('medication')),
      ),
      nextCard(p),
    );
  }

  /** 次回の予定と申し送り。終結した人で何もなければ出さない */
  function nextCard(p) {
    const plan = planOf(p);
    if (!plan && p.info.status === 'closed') return '';
    const late = plan?.date && plan.date < ymd();
    return h(
      'button',
      { type: 'button', class: 'info-card next-card', onclick: () => openPlan(id) },
      h(
        'span',
        { class: 'info-card-head' },
        h('b', null, '次回'),
        h('span', { class: plan?.date ? '' : 'blank' }, plan?.date ? whenText(plan) : plan ? '日付は未定' : '予定・申し送りを書く', late && h('small', null, '記録がまだです')),
        icon('next'),
      ),
      plan?.note ? h('span', { class: 'next-note' }, plan.note) : '',
    );
  }

  function drawList() {
    const terms = parseQuery(query);
    const ss = sessions(c());
    const res = terms.length ? searchClient(c(), ss, terms) : null;
    const items = (res ? res.records : ss).toReversed();
    const now = current();

    search.el.hidden = !ss.length;
    found.hidden = !res;
    if (res) {
      found.replaceChildren(
        h('p', { role: 'status' }, res.records.length ? [h('b', null, `${res.records.length}件`), `の記録に ${res.hits}回`] : '見つかりませんでした'),
        res.infoHits > 0 ? button(`基本情報に${res.infoHits}回`, () => open('/info'), { kind: 'text' }) : '',
      );
    }
    list.replaceChildren(
      ...byMonth(items, (x) => x.rec.date).map(({ ym, items: xs }) =>
        h(
          'section',
          null,
          h('h2', { class: 'month' }, monthTitle(ym)),
          xs.map(({ rec, n, count }) =>
            h(
              'a',
              {
                class: 'rec',
                href: url(`/r/${rec.id}`),
                'aria-current': now.pane === 'record' && now.rid === rec.id ? 'true' : null,
                onclick: (e) => {
                  e.preventDefault();
                  if (res) {
                    setReaderTerms(query);
                    go(url(`/read/${rec.id}`));
                  } else open(`/r/${rec.id}`);
                },
              },
              dayMark(rec.date),
              h(
                'span',
                { class: 'rec-main' },
                h('span', { class: n === null ? 'rec-n warn' : 'rec-n' }, sessionLabel(n), count ? h('b', { class: 'hits' }, `${count}回`) : ''),
                h('span', { class: 'rec-text' }, res ? marked(snippet(textOf(rec), terms, 16)) : firstLine(rec.body)),
              ),
            ),
          ),
        ),
      ),
      ss.length ? '' : h('div', { class: 'empty' }, h('h2', null, 'まだ記録がありません'), h('p', null, '「記録を書く」から、1回目の面談を残せます。')),
    );
  }

  const open = (tail) => go(url(tail), { replace: WIDE.matches && route.pane !== null });
  const write = () => open('/r/new');

  const more = () =>
    menu('この対象者', [
      { label: '基本情報を編集', ic: 'pen', run: () => openForm({ id }) },
      { label: 'この対象者を削除', ic: 'trash', danger: true, run: remove },
    ]);

  async function remove() {
    const p = c();
    const n = sessions(p).length;
    const ok = await confirm({
      title: `${shownName(p)}さんを削除しますか`,
      message: `${n ? `${n}件の記録も一緒に` : ''}ゴミ箱へ移します。30日以内なら、設定の「ゴミ箱」から元に戻せます。`,
      yes: 'ゴミ箱へ移す',
      danger: true,
    });
    if (!ok) return;
    trashClient(id);
    back('#/');
    toast('ゴミ箱へ移しました', { action: '元に戻す', run: () => restoreClient(id) });
  }

  /* ── 右：本文か基本情報 ── */

  /** 広い画面で何も選んでいなければ、いちばん新しい記録を見せる */
  function current() {
    if (route.pane && route.pane !== 'read') return route;
    if (route.rid) return { pane: 'record', rid: route.rid };
    if (!WIDE.matches) return { pane: null };
    // すでに見せている記録があればそのまま。同期で新しい記録が届いても、読んでいる途中で入れ替えない
    const ss = sessions(c());
    const last = ss.find((s) => s.rec.id === detail?.rid) ?? ss.at(-1);
    return last ? { pane: 'record', rid: last.rec.id } : { pane: 'info' };
  }

  const right = h('div', { class: 'pane pane-detail' });
  function drawDetail() {
    const now = current();
    const key = `${now.pane}/${now.rid ?? ''}`;
    // 新しい記録に1文字目を書いた時点で ID が決まる。同じ編集画面をそのまま使い続ける
    if (key === detailKey || (now.pane === 'record' && detail?.rid === now.rid && now.rid !== 'new')) {
      detailKey = key;
      if (detail && takeEdit()) detail.edit();
      return;
    }
    detailScope.end();
    detailScope = scope();
    detailKey = key;
    detail = null;
    if (now.pane === 'record') {
      detail = editor(detailScope, id, now.rid, { list: () => (WIDE.matches ? go(url(), { replace: true }) : back(url())) });
      right.replaceChildren(detail.el);
      if (now.rid === 'new') detail.focus();
    } else if (now.pane === 'info') right.replaceChildren(infoPane(detailScope, id, () => back(url())));
    else right.replaceChildren();
  }

  const el = h(
    'div',
    { class: 'client' },
    h(
      'div',
      { class: 'pane pane-list' },
      h(
        'header',
        { class: 'bar' },
        h('button', { type: 'button', class: 'back', onclick: () => back('#/') }, icon('back'), h('span', null, '対象者')),
        h(
          'div',
          { class: 'bar-end' },
          iconButton('expand', '全画面で通して読む', () => {
            setReaderTerms('');
            go(url('/read'));
          }),
          iconButton('lock', '画面を隠す（ロック）', () => lock()),
          iconButton('more', 'その他の操作', more),
        ),
      ),
      h('div', { class: 'scroll' }, head, unsaved, card, search.el, found, list),
      h('footer', { class: 'dock' }, syncChip(sc), button('記録を書く', write, { kind: 'primary', ic: 'pen' })),
    ),
    right,
  );

  function draw() {
    if (!c() || c().deletedAt || c().purged) {
      go('#/', { replace: true });
      return;
    }
    el.dataset.pane = current().pane && route.pane ? 'detail' : 'list';
    drawHead();
    drawList();
    drawDetail();
  }
  sc.on('data', (d) => (!d.id || d.id === id) && draw());
  sc.on('moved', () => {
    route = parse();
    draw();
  });
  sc.on('prefs', ({ key } = {}) => key === 'mask' && draw());
  const onWide = () => draw();
  WIDE.addEventListener('change', onWide);
  sc.add(() => WIDE.removeEventListener('change', onWide));
  draw();

  return {
    el,
    id,
    update(r) {
      route = r;
      draw();
    },
    add: write,
    focusSearch: () => search.input.focus(),
  };
}

/* ───────── 基本情報 ───────── */

function infoPane(sc, id, toList) {
  const opened = new Set();
  const unsaved = draftNotice(sc, id, '保存していない変更があります', () => openForm({ id }), 'only-narrow');
  const body = h('div', { class: 'info scroll' });

  const past = (c, k) => {
    const list = fieldHistory(c, k);
    if (!list.length) return null;
    const on = opened.has(k);
    return h(
      'div',
      { class: 'past' },
      h(
        'button',
        {
          type: 'button',
          class: 'past-toggle',
          'aria-expanded': String(on),
          onclick: () => {
            if (on) opened.delete(k);
            else opened.add(k);
            draw();
          },
        },
        icon('history'),
        `以前の内容 ${list.length}件`,
        icon(on ? 'up' : 'down'),
      ),
      on &&
        h(
          'ol',
          null,
          list.map((x) =>
            h('li', null, h('span', null, `${x.from ? slashDate(x.from) : 'はじめ'} 〜 ${slashDate(x.to)}`), h('p', { class: x.value ? '' : 'blank' }, x.value || '未記入')),
          ),
        ),
    );
  };

  function item(c, k, value) {
    const since = fieldSince(c, k);
    return h(
      'div',
      {
        class: 'info-item',
        // 項目を押すと、編集画面のその項目が開く。文字を選んでいるときと「以前の内容」は除く
        onclick: (e) => !e.target.closest('.past') && getSelection()?.isCollapsed !== false && openForm({ id, focus: k }),
      },
      h('dt', null, FIELDS[k], since && h('small', null, `${slashDate(since)} から`)),
      h('dd', null, h('p', { class: value ? 'pre' : 'blank' }, value || '未記入'), past(c, k)),
    );
  }

  function draw() {
    const c = client(id);
    if (!c) return;
    const top = body.scrollTop;
    const check = tags(c)[1];
    body.replaceChildren(
      unsaved,
      check
        ? h(
            'section',
            { class: 'notice' },
            h('h2', null, '学年が自動で進みました'),
            h('p', null, `今は「${metaText(c)}」として表示しています。進学や卒業で所属が変わっていれば直してください。`),
            button('確認して保存する', () => openForm({ id }), { kind: 'primary' }),
          )
        : '',
      h(
        'dl',
        { class: 'info-list' },
        item(c, 'name', prefs.mask ? shownName(c) : c.info.name),
        !prefs.mask && c.info.kana ? item(c, 'kana', c.info.kana) : '',
        item(c, 'affiliation', c.info.affiliation),
        item(c, 'level', fieldText('level', c.info.level)),
        item(c, 'gender', c.info.gender),
        item(c, 'status', fieldText('status', c.info.status)),
      ),
      h('dl', { class: 'info-list long' }, LONG_FIELDS.map((k) => item(c, k, c.info[k].trim()))),
    );
    body.scrollTop = top;
  }
  sc.on('data', (d) => (!d.id || d.id === id) && draw());
  sc.on('prefs', draw);
  draw();
  return h(
    'div',
    { class: 'fill' },
    h(
      'header',
      { class: 'bar' },
      h('button', { type: 'button', class: 'back only-narrow', onclick: toList, 'aria-label': `${shownName(client(id))}さんの記録一覧へ戻る` }, icon('back'), h('span', null, shownName(client(id)))),
      h('h2', { class: 'bar-title' }, '基本情報'),
      h(
        'div',
        { class: 'bar-end' },
        iconButton('lock', '画面を隠す（ロック）', () => lock(), { class: 'ib only-narrow' }),
        button('編集', () => openForm({ id }), { kind: 'soft', ic: 'pen' }),
      ),
    ),
    body,
  );
}
