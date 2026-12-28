// 第1層：ホーム（検索）画面

import { affiliations, app, emit, levelOf, liveClients, lock, prefs, setPref } from '../store.js';
import { GENDERS, LEVEL_ORDER, levelLabel, sessions, textOf } from '../model.js';
import { parseQuery, searchClient, segments, snippet } from '../search.js';
import { button, h, icon, iconButton, marked, searchField, sheet } from './kit.js';
import { dayWord, draftNotice, metaText, shownName, tags } from './bits.js';
import { maskButton, syncChip } from './syncchip.js';
import { openForm } from './form.js';
import { openSettings } from './settings.js';
import { carryQuery } from './client.js';
import { bioState, openBio } from './bio.js';
import { scheduleBox } from './plan.js';
import { go } from './nav.js';

const GROUPS = {
  affiliation: '所属',
  level: '学年・年代',
  gender: '性別',
  status: '状態',
};
const STATUS = { active: '継続中', closed: '終結' };
const SORTS = { recent: '最近の面談順', kana: 'ふりがな順', added: '登録の新しい順' };

const filter = { q: '' };
export function resetFilters() {
  filter.q = '';
  for (const k of Object.keys(GROUPS)) filter[k] = new Set();
}
resetFilters();

const valueOf = {
  affiliation: (c) => c.info.affiliation || '（未入力）',
  level: (c) => levelOf(c)?.key ?? '（未入力）',
  gender: (c) => c.info.gender || '（未入力）',
  status: (c) => c.info.status,
};
const passes = (c, except) =>
  Object.keys(GROUPS).every((k) => k === except || !filter[k].size || filter[k].has(valueOf[k](c)));

/** 絞り込みの選択肢と、それを選んだときの人数 */
function options(group) {
  const n = new Map();
  for (const c of liveClients()) {
    const v = valueOf[group](c);
    n.set(v, (n.get(v) ?? 0) + (passes(c, group) ? 1 : 0));
  }
  const order = {
    affiliation: [...affiliations().map((a) => a.name), '（未入力）'],
    level: [...LEVEL_ORDER, '（未入力）'],
    gender: [...GENDERS, '（未入力）'],
    status: ['active', 'closed'],
  }[group];
  const text = (v) => (v === '（未入力）' ? v : group === 'level' ? levelLabel(v) : group === 'status' ? STATUS[v] : v);
  return order.filter((v) => n.has(v)).map((v) => ({ v, text: text(v), n: n.get(v) }));
}

function optionList(group, onchange) {
  return h(
    'div',
    { class: 'opts', role: 'group', 'aria-label': GROUPS[group] },
    options(group).map(({ v, text, n }) => {
      const active = filter[group].has(v);
      return h(
        'button',
        {
          type: 'button',
          class: 'opt',
          'aria-pressed': String(active),
          'data-key': `${group}:${v}`,
          onclick: () => {
            if (active) filter[group].delete(v);
            else filter[group].add(v);
            onchange();
          },
        },
        text,
        h('small', null, `${n}`),
      );
    }),
  );
}

export function homeScreen(sc) {
  const search = searchField({
    label: 'キーワード・氏名で探す',
    value: filter.q,
    oninput: (v) => {
      if (v === filter.q) return;
      filter.q = v;
      drawList();
    },
  });
  const chips = h('div', { class: 'chips' });
  const panel = h('div', { class: 'panel' });
  const meta = h('div', { class: 'list-meta' });
  const list = h('div', { class: 'list' });
  const notice = h('div');
  const plans = h('div');

  const refresh = () => {
    drawFilters();
    drawList();
  };

  function drawFilters() {
    // 作り直しても、押したボタンにフォーカスを残す
    const key = document.activeElement?.dataset?.key;
    const any = Object.keys(GROUPS).some((k) => filter[k].size);
    const clearAll = () => {
      for (const k of Object.keys(GROUPS)) filter[k].clear();
      refresh();
    };
    chips.replaceChildren(
      ...(any ? [h('button', { type: 'button', class: 'chip chip-clear', 'aria-label': '絞り込みをすべて解除', onclick: clearAll }, icon('close'))] : []),
      ...Object.entries(GROUPS).map(([k, label]) => {
        const chosen = options(k).filter((o) => filter[k].has(o.v));
        const text = chosen.length ? (chosen.length > 1 ? `${chosen[0].text} ほか${chosen.length - 1}` : chosen[0].text) : label;
        return h(
          'button',
          { type: 'button', class: 'chip', 'aria-pressed': String(chosen.length > 0), 'aria-haspopup': 'dialog', onclick: () => openGroup(k) },
          h('span', null, text),
          icon('down'),
        );
      }),
    );
    panel.replaceChildren(
      ...Object.entries(GROUPS).map(([k, label]) => h('section', null, h('h2', null, label), optionList(k, refresh))),
      any ? button('絞り込みをすべて解除', clearAll, { kind: 'text' }) : '',
    );
    const none = !liveClients().length; // 1人もいないうちは、探す道具を出さない
    search.el.hidden = chips.hidden = panel.hidden = none;
    if (key) panel.querySelector(`[data-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
  }

  function openGroup(k) {
    const box = h('div');
    const draw = () => {
      const hits = liveClients().filter((c) => passes(c)).length;
      box.replaceChildren(
        optionList(k, () => {
          draw();
          refresh();
        }),
        button(`${hits}人を表示`, () => s.close(), { kind: 'primary', class: 'btn btn-primary wide' }),
      );
    };
    draw();
    const s = sheet({ title: GROUPS[k], body: box });
  }

  function drawList() {
    const terms = parseQuery(filter.q);
    const all = liveClients();
    let rows = all
      .filter((c) => passes(c))
      .map((c) => {
        const ss = sessions(c);
        return { c, ss, last: ss.at(-1)?.rec.date ?? '', found: terms.length ? searchClient(c, ss, terms) : null };
      });
    if (terms.length) rows = rows.filter(({ found: f }) => f.records.length || f.nameHit || f.infoHits);

    const byKana = (a, b) => (a.c.info.kana || a.c.info.name).localeCompare(b.c.info.kana || b.c.info.name, 'ja');
    const by = {
      recent: (a, b) => (b.last || '0').localeCompare(a.last || '0') || b.c.createdAt - a.c.createdAt,
      kana: byKana,
      added: (a, b) => b.c.createdAt - a.c.createdAt,
    }[prefs.sort];
    rows.sort((a, b) => (terms.length ? b.found.nameHit - a.found.nameHit || b.found.hits - a.found.hits : 0) || by(a, b));

    const hits = rows.reduce((n, r) => n + (r.found?.hits ?? 0), 0);
    const recs = rows.reduce((n, r) => n + (r.found?.records.length ?? 0), 0);
    meta.replaceChildren(
      h('p', { role: 'status' }, h('b', null, `${rows.length}人`), recs ? `　記録 ${recs}件に ${hits}回出てきます` : ''),
      terms.length ? '' : sortButton(),
    );
    meta.hidden = !all.length;
    // 探している間は、予定を引っ込めて結果をすぐ下に出す
    plans.replaceChildren(terms.length || Object.keys(GROUPS).some((k) => filter[k].size) ? '' : scheduleBox());
    list.replaceChildren(...(rows.length ? rows.map((r) => row(r, terms)) : [empty(all.length, terms)]));
  }

  function sortButton() {
    return h(
      'button',
      {
        type: 'button',
        class: 'sort',
        onclick: () => {
          const s = sheet({
            title: '並び順',
            body: h(
              'div',
              { class: 'menu flat' },
              Object.entries(SORTS).map(([k, label]) =>
                h(
                  'button',
                  {
                    type: 'button',
                    class: 'menu-item',
                    'aria-pressed': String(prefs.sort === k),
                    onclick: () => {
                      setPref('sort', k);
                      s.close();
                    },
                  },
                  h('span', null, label),
                  prefs.sort === k && icon('check'),
                ),
              ),
            ),
          });
        },
      },
      SORTS[prefs.sort],
      icon('down'),
    );
  }

  function row({ c, ss, last, found }, terms) {
    const n = ss.filter((s) => s.n !== null).length;
    const best = found?.records.at(-1);
    return h(
      'a',
      {
        class: c.info.status === 'closed' ? 'row closed' : 'row',
        href: `#/c/${c.id}`,
        onclick: (e) => {
          carryQuery(best ? filter.q : '');
          if (e.metaKey || e.ctrlKey) return;
          e.preventDefault();
          go(`#/c/${c.id}`);
        },
      },
      h(
        'div',
        { class: 'row-main' },
        h(
          'p',
          { class: 'row-name' },
          h('b', null, found?.nameHit && !prefs.mask ? marked(segments(c.info.name, terms)) : shownName(c)),
          !prefs.mask && c.info.kana && h('small', null, c.info.kana),
          tags(c),
        ),
        h('p', { class: 'row-meta' }, metaText(c) || '所属・学年は未入力'),
        best && h('p', { class: 'row-snip' }, marked(snippet(textOf(best.rec), terms, 14))),
        found && !best && found.infoHits > 0 && h('p', { class: 'row-snip' }, '基本情報に含まれています'),
      ),
      h(
        'div',
        { class: 'row-side' },
        found
          ? best && [h('b', { class: 'hits' }, `${found.hits}回`), h('small', null, `${found.records.length}件の記録`)]
          : last
            ? [h('span', null, dayWord(last)), h('small', null, `${n}回`)]
            : h('small', null, '記録なし'),
      ),
    );
  }

  function empty(total, terms) {
    if (!total) {
      return h(
        'div',
        { class: 'empty' },
        h('h2', null, 'まだ対象者がいません'),
        h('p', null, app.sync.state === 'syncing' ? 'ドライブから読み込んでいます…' : '右下の「新規登録」から始めます。氏名だけでも登録できます。'),
      );
    }
    const narrowed = Object.keys(GROUPS).some((k) => filter[k].size);
    return h(
      'div',
      { class: 'empty' },
      h('h2', null, terms.length ? `「${filter.q.trim()}」は見つかりませんでした` : '当てはまる人がいません'),
      h('p', null, terms.length ? 'ひらがな・カタカナ、全角・半角の違いは気にせず探せます。漢字とかなは別の言葉として扱います。' : '条件を減らしてみてください。'),
      terms.length > 1 && h('p', null, '言葉を2つ以上入れたときは、1つの記録の中に全部あるものだけを探します。'),
      narrowed &&
        button('絞り込みを解除', () => {
          for (const k of Object.keys(GROUPS)) filter[k].clear();
          refresh();
        }),
      terms.length > 0 && button('検索語を消す', () => search.set('')),
    );
  }

  function drawNotice() {
    const first = !app.demo && !app.account && ['auth', 'idle'].includes(app.sync.state);
    notice.replaceChildren(
      first
        ? h(
            'section',
            { class: 'notice' },
            h('h2', null, 'Googleドライブに接続しましょう'),
            h('p', null, '記録の保存先です。接続するまでは、この端末の中だけに保存されます。'),
            button('接続する', () => emit('login', {}), { kind: 'primary' }),
          )
        : '',
    );
  }

  /** 指紋で開けることの案内。1度だけ出す */
  const tip = h('div');
  const tipKey = app.demo ? 'sn.demo.bioTip' : 'sn.bioTip';
  async function drawTip() {
    const { on, can } = localStorage.getItem(tipKey) ? { on: true } : await bioState();
    const done = () => {
      localStorage.setItem(tipKey, '1');
      drawTip();
    };
    tip.replaceChildren(
      // 接続の案内が出ている間は、重ねて出さない
      !on && can && liveClients().length && (app.demo || app.account)
        ? h(
            'section',
            { class: 'notice notice-slim' },
            h('p', null, 'パスコードの代わりに、指紋や顔でも開けます'),
            h('div', null, button('今はしない', done, { kind: 'text' }), button('設定する', () => openBio({ onend: done }))),
          )
        : '',
    );
  }

  const add = () => openForm({ onsaved: (id) => go(`#/c/${id}`) });
  const draft = draftNotice(sc, 'new', '入力途中の新規登録があります', add);

  // 記録を書いている間（ホームは裏に隠れている）は描き直さず、戻ってきたときにまとめて直す
  let stale = false;
  const lazyRefresh = () => {
    if (el.hidden) stale = true;
    else refresh();
  };
  sc.on('data', lazyRefresh);
  sc.on('prefs', ({ key } = {}) => ['mask', 'sort'].includes(key) && lazyRefresh());
  sc.on('sync', () => {
    drawNotice();
    if (!tip.children.length) drawTip();
    if (!app.clients.size) drawList();
  });
  refresh();
  drawNotice();
  drawTip();

  const el = h(
    'div',
    { class: 'home' },
    h(
      'header',
      { class: 'bar home-bar' },
      h('h1', null, '対象者'),
      h('div', { class: 'bar-end' }, maskButton(sc), iconButton('lock', '画面を隠す（ロック）', () => lock()), iconButton('gear', '設定', () => openSettings())),
    ),
    h('aside', { class: 'home-side' }, search.el, chips, panel),
    h('main', { class: 'home-main scroll' }, notice, draft, tip, plans, meta, list),
    h('footer', { class: 'dock' }, syncChip(sc), button('新規登録', add, { kind: 'primary', ic: 'plus' })),
  );
  return {
    el,
    add,
    focusSearch: () => search.input.focus(),
    shown() {
      if (stale) refresh();
      stale = false;
    },
  };
}
