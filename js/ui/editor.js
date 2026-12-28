// 1回分の記録を書く画面。書いたそばから端末に保存する。
// 今日より前の記録は「読む」状態で開き、「編集」を押してから書く（前回の記録に書き込んでしまうのを防ぐ）。

import { addRecord, app, client, emit, findRecord, flush, keepBoth, lock, prefs, restoreRecord, setPref, trashRecord, updateRecord } from '../store.js';
import { clock, handover, hasPlan, isYmd, lastSession, longDate, planOf, sessionLabel, sessions, shortDate, ymd } from '../model.js';
import { button, h, icon, iconButton, menu, plainText, toast } from './kit.js';
import { shownName, whenText } from './bits.js';
import { openPlan } from './plan.js';
import { openVersions } from './versions.js';
import { describeSync } from './syncchip.js';
import { setReaderTerms } from './reader.js';
import { back, go, takeEdit } from './nav.js';

// 押しても本文からカーソルを奪わない（キーボードが閉じない）
const keepFocus = { onmousedown: (e) => e.preventDefault() };

const TROUBLE = { auth: '未接続', error: '送信失敗', account: 'アカウント違い', setup: '未設定' };

const wide = () => matchMedia('(min-width: 840px)').matches;
/** 今年の日付は年を省く。狭い画面で1行に収めるため */
const headDate = (d) => (d.slice(0, 4) === ymd().slice(0, 4) ? longDate(d).replace(/^\d+年/, '') : longDate(d));

export function editor(sc, id, firstRid, { list }) {
  let rid = firstRid === 'new' ? null : firstRid;
  let date = rid ? findRecord(id, rid)?.date : ymd();
  const wanted = takeEdit();
  let viewing = !!rid && date !== ymd() && !wanted;
  let failed = '';
  let slow = false; // 保存に時間がかかっているときだけ「保存中」と出す
  let slowTimer = 0;
  let composing = false;
  let missed = false; // 変換中に、別の端末の版が届いた
  let midway = false; // 1つの変換の、2文字目以降
  const template = app.shared.template;
  const rec = () => (rid ? findRecord(id, rid) : null);
  const url = (tail) => `#/c/${id}${tail}`;
  const place = () => {
    const ss = sessions(client(id));
    const i = rid ? ss.findIndex((s) => s.rec.id === rid) : ss.length;
    return { ss, i, n: rid ? ss[i]?.n : ss.filter((s) => s.n !== null).length + 1 };
  };

  /* ── 本文 ── */

  const page = h('div', { class: 'paper paper-read', tabindex: '0', role: 'document', 'aria-label': '記録の本文' });
  const area = h('textarea', {
    class: 'paper',
    'aria-label': '記録の本文',
    placeholder: 'ここに記録を書きます',
    ...plainText,
    value: rec()?.body ?? (rid ? '' : template),
    oncompositionstart: () => {
      composing = true;
      midway = false;
    },
    oncompositionend: () => {
      composing = midway = false;
      if (missed) area.value = rec()?.body ?? area.value;
      missed = false;
    },
    oninput: () => {
      const mid = midway;
      midway = composing;
      if (!slowTimer) slowTimer = setTimeout(() => ((slow = true), drawState()), 3000);
      if (!rid) create();
      else if (missed) {
        // 届いた版を消さないよう、控えに残してから保存する
        missed = false;
        keepBoth(id, rid, area.value);
      } else updateRecord(id, rid, { body: area.value }, { mid });
      drawState();
    },
  });
  const settled = () => {
    clearTimeout(slowTimer);
    slowTimer = 0;
    slow = false;
  };

  /** 何か書かれて、はじめて1件の記録にする（空の記録を残さない） */
  function create() {
    if (!area.value.trim() || area.value === template) return settled();
    const newId = addRecord(id, { date, body: area.value });
    rid = self.rid = newId;
    history.replaceState(null, '', url(`/r/${rid}`));
    emit('moved', {});
    drawTop();
  }

  const edit = () => {
    const at = page.scrollTop;
    viewing = false;
    drawTop();
    self.focus();
    area.scrollTop = at;
  };

  /* ── 日付と前後の移動 ── */

  const dateText = h('span');
  const dateInput = h('input', {
    type: 'date',
    'aria-label': '面談の日付',
    max: '2999-12-31',
    onclick: () => {
      try {
        dateInput.showPicker?.();
      } catch {
        /* 端末側の既定の動きに任せる */
      }
    },
    onchange: () => {
      if (!isYmd(dateInput.value)) {
        dateInput.value = date;
        return;
      }
      date = dateInput.value;
      if (rid) updateRecord(id, rid, { date });
      drawTop();
    },
  });
  const dateMark = icon('down');
  const nth = h('span', { class: 'nth' });
  const step = (d) => {
    const { ss, i } = place();
    const to = ss[i + d];
    if (to) go(url(`/r/${to.rec.id}`), { replace: true });
  };
  const older = iconButton('back', '1つ前の記録', () => step(-1));
  const newer = iconButton('next', '1つ後の記録', () => step(1));
  const steps = h('div', { class: 'steps-nav' }, older, newer);

  /* ── 過去の記録を見ながら書く ── */

  let look = 0; // いくつ前を見ているか
  const sideBody = h('div', { class: 'side-text scroll', tabindex: '0' });
  const sideTitle = h('p', { class: 'side-title' });
  const sideOlder = iconButton('back', 'さらに前の記録', () => ((look += 1), drawSide()), keepFocus);
  const sideNewer = iconButton('next', '後の記録', () => ((look -= 1), drawSide()), keepFocus);
  const side = h('aside', { class: 'side', 'aria-label': '前回までの記録' }, h('div', { class: 'side-head' }, sideOlder, sideTitle, sideNewer), sideBody);
  const flip = () => {
    setPref('beside', !prefs.beside);
    look = 0;
    drawTop();
  };
  const sideButton = iconButton('side', '前回の記録を見ながら書く', flip, keepFocus);

  function drawSide() {
    const { ss, i } = place();
    const past = ss.slice(0, Math.max(i, 0)).toReversed();
    look = Math.min(Math.max(look, 0), Math.max(past.length - 1, 0));
    sideButton.hidden = viewing || !past.length;
    sideButton.setAttribute('aria-pressed', String(prefs.beside));
    side.hidden = viewing || !prefs.beside || !past.length;
    el.classList.toggle('with-side', !side.hidden);
    // 前回を並べている間は、似た矢印が上下に2組並ばないようにする
    steps.hidden = !rid || !side.hidden;
    if (side.hidden) return;
    const { rec: r, n } = past[look];
    sideTitle.replaceChildren(h('b', null, look ? sessionLabel(n) : `前回（${sessionLabel(n)}）`), h('small', null, longDate(r.date)));
    sideBody.textContent = r.body;
    sideBody.scrollTop = 0;
    sideOlder.disabled = look >= past.length - 1;
    sideNewer.disabled = look <= 0;
  }

  /* ── 前回からの申し送りと、次回の予定 ── */

  const handText = h('span');
  const hand = h(
    'button',
    { type: 'button', class: 'hand', 'aria-expanded': 'false', ...keepFocus, onclick: () => hand.setAttribute('aria-expanded', String(hand.getAttribute('aria-expanded') !== 'true')) },
    h('b', null, '申し送り'),
    handText,
    icon('down'),
  );
  const nextText = h('span');
  const nextLine = h('button', { type: 'button', class: 'next-line', onclick: () => openPlan(id) }, icon('calendar'), h('b', null, '次回'), nextText);
  function drawPlans() {
    const c = client(id);
    const note = viewing ? '' : (handover(c, rid)?.note.trim() ?? '');
    hand.hidden = !note;
    handText.textContent = note;
    // 書き換えられるのは、いちばん新しい記録から。昔の記録では、そのとき決めた「次回」を見せるだけ
    const last = !!rid && lastSession(c)?.id === rid;
    const own = hasPlan(rec()?.next) ? rec().next : null;
    const plan = last ? planOf(c) : own;
    nextLine.hidden = !plan && (!last || c.info.status === 'closed');
    nextLine.disabled = !last;
    nextLine.classList.toggle('blank', !plan);
    nextText.textContent = plan ? [whenText(plan), plan.note?.trim()].filter(Boolean).join('　') : '予定・申し送りを書く';
  }

  /* ── 上のバー ── */

  const state = h('p', { class: 'save' });
  function drawState() {
    const r = rec();
    let text = '';
    let tone = 'calm';
    if (failed) [text, tone] = [`端末に保存できません：${failed}`, 'bad'];
    else if (slow) text = '保存中…';
    else if (r) {
      const sent = !app.demo && app.sync.state === 'ok' && !app.clients.get(id)?.sync.dirty;
      const trouble = TROUBLE[app.sync.state];
      if (trouble) tone = describeSync().tone;
      const day = ymd(new Date(r.updatedAt));
      const at = day === ymd() ? clock(r.updatedAt) : shortDate(day);
      text = sent ? `保存済み ${at}` : trouble ? `${trouble}・端末に保存` : `端末に保存 ${at}`;
    }
    // 読み上げるのは、保存できなかったときだけ
    if (failed) state.setAttribute('role', 'alert');
    else state.removeAttribute('role');
    if (state.textContent !== text) state.textContent = state.title = text;
    state.dataset.tone = tone;
  }

  const remove = () => {
    const r = rid;
    trashRecord(id, r);
    toast('記録をゴミ箱へ移しました', { action: '元に戻す', run: () => restoreRecord(id, r) });
  };
  const toRead = () => {
    setReaderTerms('');
    go(url(`/read/${rid}`));
  };
  const read = iconButton('expand', '全画面で読む', toRead, { class: 'ib only-wide' });
  const more = iconButton('more', 'その他の操作', () =>
    menu('この記録', [
      { label: '全画面で読む', ic: 'expand', run: toRead },
      { label: '前の版を見る', ic: 'history', run: () => openVersions(id, rid) },
      { label: 'この記録を削除', ic: 'trash', danger: true, run: remove },
    ]),
  );
  const dock = h('footer', { class: 'dock' }, button('全画面で読む', toRead, { kind: 'text', ic: 'expand' }), button('編集', edit, { kind: 'soft', ic: 'pen' }));

  function drawTop() {
    const { ss, i, n } = place();
    dateText.textContent = headDate(date);
    dateInput.value = date;
    dateInput.hidden = viewing;
    dateMark.toggleAttribute('hidden', viewing);
    nth.textContent = n === undefined ? '' : sessionLabel(n);
    nth.classList.toggle('warn', n === null);
    older.disabled = i <= 0;
    newer.disabled = !rid || i >= ss.length - 1;
    read.hidden = !rid || viewing;
    more.hidden = !rid;
    page.hidden = dock.hidden = !viewing;
    area.hidden = viewing;
    if (viewing) page.textContent = rec()?.body.trim() ? rec().body : '本文なし';
    drawSide();
    drawPlans();
    drawState();
  }

  const el = h(
    'div',
    { class: 'fill editor' },
    h(
      'header',
      { class: 'bar' },
      h('button', { type: 'button', class: 'back only-narrow', onclick: list, 'aria-label': `${shownName(client(id))}さんの記録一覧へ戻る` }, icon('back'), h('span', null, shownName(client(id)))),
      state,
      h('div', { class: 'bar-end' }, sideButton, read, iconButton('lock', '画面を隠す（ロック）', () => lock(), { class: 'ib only-narrow' }), more),
    ),
    h('div', { class: 'when' }, h('label', { class: 'date' }, dateText, dateMark, dateInput), nth, steps),
    hand,
    h('div', { class: 'desk' }, side, area, page),
    nextLine,
    dock,
  );

  sc.on('stored', (d) => {
    if (d.id !== id) return;
    settled();
    failed = '';
    drawState();
  });
  sc.on('storeError', (d) => {
    if (d.id !== id) return;
    settled();
    failed = d.message || '空き容量を確認してください';
    drawState();
  });
  sc.on('sync', drawState);
  sc.on('data', (d) => {
    if (d.id !== id || !rid) return;
    const r = rec();
    if (!r || r.deletedAt) {
      if (wide()) go(url(''), { replace: true });
      else back(url(''));
      return;
    }
    // 別の端末で書き足された分を取り込む。変換中の文字は壊さない
    if (['sync', 'version'].includes(d.source) && area.value !== r.body) {
      if (composing) missed = true;
      else {
        const at = area.selectionStart;
        area.value = r.body;
        if (document.activeElement === area) area.setSelectionRange(at, at);
      }
    }
    date = r.date;
    drawTop();
  });
  sc.add(() => {
    clearTimeout(slowTimer);
    flush().catch(() => {});
    emit('leftEditor', {});
  });

  const self = {
    el,
    rid,
    edit: () => viewing && edit(),
    focus: () => {
      area.focus({ preventScroll: true });
      // ひな形のときは最初の見出しの下から、書きかけのときは最後から書けるようにする
      const at = rid ? area.value.length : area.value.indexOf('\n') + 1 || area.value.length;
      area.setSelectionRange(at, at);
    },
  };
  drawTop();
  return self;
}
