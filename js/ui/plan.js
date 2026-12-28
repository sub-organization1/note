// 次回の予定と申し送り。書く窓と、ホームに出す予定の一覧

import { client, liveClients, on, prefs, setPlan } from '../store.js';
import { blankPlan, hasPlan, lastSession, parseYmd, planOf, schedule, sessions, weekday, ymd } from '../model.js';
import { button, debounce, growing, h, icon, plainText, sheet, toast } from './kit.js';
import { metaText, shownName, whenText } from './bits.js';
import { go } from './nav.js';

const plus = (date, n) => {
  const d = parseYmd(date);
  return ymd(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n));
};
const md = (s) => `${Number(s.slice(5, 7))}/${Number(s.slice(8))}（${weekday(s)}）`;

/** 日付・時刻の欄。端末の入力部品を透明にして重ね、見た目だけをそろえる */
function pickField({ type, label, empty, value, show, onchange }) {
  const text = h('span');
  const input = h('input', {
    type,
    'aria-label': label,
    max: type === 'date' ? '2999-12-31' : null,
    onclick: () => {
      try {
        input.showPicker?.();
      } catch {
        /* 端末側の既定の動きに任せる */
      }
    },
    onchange: () => onchange(input.value),
  });
  const set = (v) => {
    input.value = v;
    text.textContent = v ? show(v) : empty;
    el.classList.toggle('blank', !v);
  };
  const el = h('label', { class: 'input pick-field' }, text, icon('down'), input);
  set(value);
  return { el, set };
}

/** 次回の予定を書く窓。書いたそばから保存する */
export function openPlan(id) {
  const c = client(id);
  const { date, time, note } = { ...blankPlan(), ...planOf(c) };
  const plan = { date, time, note };
  const start = { ...plan };
  const list = sessions(c);
  // 前回から日がたっていれば、今日から数える
  const last = lastSession(c)?.date;
  const from = last && plus(last, 6) >= ymd() ? last : ymd();
  const usual = list.map((s) => s.rec.next?.time).filter(Boolean).at(-1) || c.next?.time;

  const save = () => client(id) && setPlan(id, { ...plan, note: plan.note.trim() ? plan.note : '' });
  const later = debounce(save, 400);
  const put = (patch) => {
    Object.assign(plan, patch);
    dateField.set(plan.date);
    timeField.set(plan.time);
    drawPicks();
    save();
  };

  const dateField = pickField({ type: 'date', label: '次回の日付', empty: '日付を選ぶ', value: date, show: md, onchange: (v) => put({ date: v }) });
  const timeField = pickField({ type: 'time', label: '次回の時刻', empty: '時刻を選ぶ', value: time, show: (v) => v, onchange: (v) => put({ time: v }) });
  const picks = h('div', { class: 'suggest', role: 'group', 'aria-label': '日付と時刻の候補' });
  const pick = (label, patch) => h('button', { type: 'button', class: 'pick', onclick: () => put(patch) }, label);
  const drawPicks = () => {
    picks.replaceChildren(
      ...(plan.date ? [] : [1, 2, 3, 4].map((n) => pick(`${n}週間後 ${md(plus(from, n * 7))}`, { date: plus(from, n * 7) }))),
      ...(plan.date && !plan.time && usual ? [pick(`前と同じ ${usual}`, { time: usual })] : []),
    );
    picks.hidden = !picks.children.length;
    clear.hidden = !hasPlan(plan);
  };
  const area = growing({
    class: 'input area',
    'aria-label': '申し送り',
    placeholder: '次回に確かめること、伝えることなど',
    ...plainText,
    value: note,
    oninput: () => {
      plan.note = area.value;
      clear.hidden = !hasPlan(plan);
      later();
    },
  });
  const clear = button(
    '予定と申し送りを消す',
    () => {
      const before = { ...plan };
      later.cancel();
      Object.assign(plan, blankPlan());
      save();
      s.close();
      toast('次回の予定を消しました', { action: '元に戻す', run: () => client(id) && setPlan(id, before) });
    },
    { kind: 'text danger' },
  );
  const offs = [on('locking', save)];
  const s = sheet({
    title: '次回',
    body: h(
      'div',
      { class: 'stack' },
      h('div', { class: 'pick-pair' }, dateField.el, timeField.el),
      picks,
      h('div', null, h('p', { class: 'field-label' }, '申し送り'), area, h('p', { class: 'field-note' }, '次の記録を書くときに、画面の上に出ます。')),
      button('完了', () => s.close(), { kind: 'primary', class: 'btn btn-primary wide' }),
      clear,
    ),
    onclose: () => {
      offs.forEach((f) => f());
      later.cancel();
      if (JSON.stringify(plan) !== JSON.stringify(start)) save();
    },
  });
  drawPicks();
}

/* ───────── ホームに出す予定 ───────── */

const split = () => {
  const today = ymd();
  const all = schedule(liveClients());
  return {
    past: all.filter((x) => x.plan.date < today),
    today: all.filter((x) => x.plan.date === today),
    next: all.filter((x) => x.plan.date > today),
    all,
  };
};

const row = ({ c, plan }, { onpick, day = false }) =>
  h(
    'a',
    {
      class: 'plan',
      href: `#/c/${c.id}`,
      onclick: (e) => {
        if (e.metaKey || e.ctrlKey) return;
        e.preventDefault();
        onpick?.();
        go(`#/c/${c.id}`);
      },
    },
    h('span', { class: day ? 'plan-time plan-day' : 'plan-time' }, day ? whenText({ date: plan.date }) : plan.time || '時刻未定', day && plan.time ? h('small', null, plan.time) : ''),
    h(
      'span',
      { class: 'plan-main' },
      h('span', { class: 'plan-name' }, h('b', null, shownName(c)), h('small', null, metaText(c))),
      // 人目を気にして氏名を伏せているときは、申し送りも出さない
      plan.note && !prefs.mask ? h('span', { class: 'plan-note' }, plan.note) : '',
    ),
  );

function openSchedule() {
  const { past, today, next } = split();
  const pickup = { onpick: () => s.close({ force: true }) };
  const part = (title, list, opts) => (list.length ? h('section', null, h('h3', { class: 'month' }, title), h('div', { class: 'plans' }, list.map((x) => row(x, { ...pickup, ...opts })))) : '');
  const s = sheet({
    title: '次回の予定',
    size: 'form',
    body: h(
      'div',
      { class: 'stack' },
      part('今日', today),
      part('これから', next, { day: true }),
      past.length ? part('日が過ぎていて、記録がまだのもの', past, { day: true }) : '',
      h('p', { class: 'note' }, '予定の日になっても通知は出ません。予定は、対象者の画面の「次回」から変えられます。'),
    ),
  });
}

/** ホームの上に出す予定。今日の分だけを並べ、ほかは1行にまとめる */
export function scheduleBox() {
  const { past, today, next, all } = split();
  if (!all.length) return '';
  const rest = [next.length && !today.length ? `次は ${whenText(next[0].plan)}　${shownName(next[0].c)}さん` : next.length ? `これから ${next.length}件` : '', past.length ? `記録がまだ ${past.length}件` : '']
    .filter(Boolean)
    .join('　・　');
  return h(
    'section',
    { class: 'schedule', 'aria-label': '次回の予定' },
    today.length ? [h('h2', null, `今日の予定`, h('small', null, `${today.length}件`)), h('div', { class: 'plans' }, today.map((x) => row(x, {})))] : '',
    rest || !today.length
      ? h('button', { type: 'button', class: 'plan-more', onclick: openSchedule }, icon('calendar'), h('span', null, rest || 'すべての予定'), icon('next'))
      : '',
  );
}
