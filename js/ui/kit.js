// 画面の部品。文字は必ずテキストとして入れる（innerHTML は使わない）ので、記録の中身がコードとして動くことはない。

import { on } from '../store.js';

const PROPS = new Set(['value', 'checked', 'disabled', 'hidden']);

export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (PROPS.has(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(3).filter((x) => x !== null && x !== undefined && x !== false));
  return el;
}

const ICONS = {
  back: 'M15 5l-7 7 7 7',
  next: 'M9 5l7 7-7 7',
  up: 'M5 15l7-7 7 7',
  down: 'M5 9l7 7 7-7',
  close: 'M6 6l12 12M18 6L6 18',
  plus: 'M12 5v14M5 12h14',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM16.2 16.2L20.5 20.5',
  lock: 'M7 11V8a5 5 0 0 1 10 0v3M6 11h12a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1z',
  gear: 'M12 8.8a3.2 3.2 0 1 0 0 6.4 3.2 3.2 0 0 0 0-6.4zM19.2 13.6l1.6 1.2-1.9 3.3-1.9-.8a7.4 7.4 0 0 1-2 1.2l-.3 2h-3.8l-.3-2a7.4 7.4 0 0 1-2-1.2l-1.9.8-1.9-3.3 1.6-1.2a7.6 7.6 0 0 1 0-2.4L4.8 10l1.9-3.3 1.9.8a7.4 7.4 0 0 1 2-1.2l.3-2h3.8l.3 2a7.4 7.4 0 0 1 2 1.2l1.9-.8 1.9 3.3-1.6 1.2a7.6 7.6 0 0 1 0 2.4z',
  eye: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 9.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6z',
  eyeOff: 'M4 4l16 16M9.9 5.8A9 9 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a16 16 0 0 1-3 3.7M6.3 7.4A15.600 15.600 0 0 0 2.500 12S6 18.500 12 18.500a9 9 0 0 0 4.300-1.100M10 10.100a2.800 2.800 0 0 0 3.900 3.900',
  expand: 'M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7',
  more: 'M5.500 12h.01M12 12h.01M18.500 12h.01',
  trash: 'M4.500 7h15M9.500 7V4.500h5V7M6.500 7l.8 12.500h9.400L17.500 7M10 10.500v5.500M14 10.500v5.500',
  pen: 'M4.500 19.500l1-4.200L16.300 4.500l3.200 3.200L8.700 18.500zM14 6.800l3.200 3.200',
  cloud: 'M7 18.500a4.500 4.500 0 0 1-.6-8.960A6 6 0 0 1 18 10.500a4 4 0 0 1-.5 8z',
  cloudOff: 'M4 4l16 16M9.300 6A6 6 0 0 1 18 10.500a4 4 0 0 1 2.500 6.300M17 18.500H7a4.500 4.500 0 0 1-.6-8.960',
  sync: 'M19.500 12a7.500 7.500 0 0 1-13.400 4.600M4.500 12a7.500 7.500 0 0 1 13.400-4.600M18.500 3.500v4.200h-4.200M5.500 20.500v-4.200h4.200',
  alert: 'M12 8v5M12 16.500h.01M12 3.500a8.500 8.500 0 1 0 0 17 8.500 8.500 0 0 0 0-17z',
  history: 'M4.500 12a7.500 7.500 0 1 0 2.300-5.400M4.500 4.500v4h4M12 8v4.500l3 1.800',
  side: 'M4 5.500h16v13H4zM12 5.500v13',
  finger: 'M6.200 17.500c-.8-1.700-1.200-3.500-1.200-5.500a7 7 0 0 1 14 0v1.500M8.800 19.800C7.900 17.500 7.500 15 7.500 12a4.500 4.500 0 0 1 9 0c0 2.300-.1 4-.6 5.900M10 12a2 2 0 0 1 4 0c0 3.200-.4 5.700-1.400 8.300M12 12c0 2.600-.2 4.600-.8 6.700M6.500 5.300A9.500 9.500 0 0 1 17.500 5.300',
  calendar: 'M5 6h14v13.500H5zM5 10.500h14M9 3.800V7.500M15 3.800V7.500',
  person: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4.500 20c.6-3.700 3.600-5.500 7.500-5.500s6.900 1.800 7.500 5.500',
  del: 'M9 5.500h11v13H9L3.500 12zM12 9.500l5 5M17 9.500l-5 5',
  share: 'M12 14.500V3.500M8 7l4-3.500L16 7M7 10.500H5.500v9.500h13v-9.500H17',
};
export function icon(name) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', name === 'more' ? 'icon icon-dots' : 'icon');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(NS, 'path');
  p.setAttribute('d', ICONS[name]);
  svg.append(p);
  return svg;
}

export const iconButton = (name, label, onclick, props) =>
  h('button', { type: 'button', class: 'ib', 'aria-label': label, title: label, onclick, ...props }, icon(name));

/** 記録や基本情報の入力欄につける。綴りの検査や文章の提案に、書いた内容が渡らないようにする */
export const plainText = { autocomplete: 'off', autocorrect: 'off', autocapitalize: 'off', spellcheck: 'false', writingsuggestions: 'false' };

/** 日本語の変換を確定するための Enter ではない、ふつうの Enter か */
export const isEnter = (e) => e.key === 'Enter' && !e.isComposing && e.keyCode !== 229;

export const button = (label, onclick, { kind = 'plain', ic, ...props } = {}) =>
  h('button', { type: 'button', class: `btn btn-${kind}`, onclick, ...props }, ic && icon(ic), h('span', null, label));

/** 画面が生きている間だけの購読をまとめる */
export function scope() {
  const offs = [];
  return {
    on: (type, fn) => offs.push(on(type, fn)),
    add: (fn) => offs.push(fn),
    end: () => offs.splice(0).forEach((f) => f()),
  };
}

export const marked = (segs) => segs.map((s) => (s.hit ? h('mark', null, s.t) : s.t));

export function debounce(fn, ms) {
  let t;
  const run = (...a) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
  run.cancel = () => clearTimeout(t);
  return run;
}

/** 日本語の変換が確定してから呼ばれる検索欄 */
export function searchField({ label, value = '', oninput }) {
  let composing = false;
  const fire = debounce(() => oninput(input.value), 160);
  const sync = () => (clear.hidden = !input.value);
  const input = h('input', {
    type: 'search',
    class: 'search-input',
    placeholder: label,
    'aria-label': label,
    value,
    autocomplete: 'off',
    autocorrect: 'off',
    autocapitalize: 'off',
    spellcheck: 'false',
    enterkeyhint: 'search',
    oncompositionstart: () => ((composing = true), fire.cancel()),
    oncompositionend: () => {
      composing = false;
      fire();
    },
    oninput: (e) => {
      sync();
      if (!composing && !e.isComposing) fire();
    },
    onkeydown: (e) => {
      if (isEnter(e)) input.blur();
    },
  });
  const set = (v) => {
    input.value = v;
    sync();
    fire.cancel();
    oninput(v);
  };
  const clear = iconButton('close', '検索語を消す', () => {
    set('');
    input.focus();
  });
  clear.classList.add('search-clear');
  sync();
  return { el: h('div', { class: 'search', role: 'search' }, icon('search'), input, clear), input, set };
}

/* ───────── 重なる画面（シート・確認・メニュー） ───────── */

const openLayers = new Set();
export function closeAllLayers() {
  for (const close of [...openLayers]) close({ force: true });
}
export const anyLayer = () => openLayers.size > 0;
/** いちばん手前のシートを閉じる。1つもなければ false */
export function closeTopLayer() {
  const close = [...openLayers].at(-1);
  close?.();
  return !!close;
}

const quiet = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * 下から出るシート（広い画面では中央の窓）。
 * canClose が false を返すと、外側を押しても閉じない。
 */
export function sheet({ title, body, size = 'fit', left, right, onclose, canClose = () => true, label }) {
  const from = document.activeElement;
  const dlg = h('dialog', { class: 'layer', 'aria-label': label ?? title });
  let closed = false;
  const close = ({ force = false, value } = {}) => {
    if (closed || (!force && canClose() === false)) return;
    closed = true;
    openLayers.delete(close);
    const finish = () => {
      dlg.close();
      dlg.remove();
      if (force || !from?.isConnected) return;
      // 入力欄に戻すと、閉じただけでキーボードが出てしまう
      if (from.matches('input, textarea')) from.blur();
      else from.focus({ preventScroll: true });
    };
    if (force || quiet()) finish();
    else {
      dlg.classList.add('leaving');
      setTimeout(finish, 180);
    }
    onclose?.(value);
  };
  const head =
    title &&
    h(
      'header',
      { class: 'sheet-head' },
      h('div', { class: 'sheet-side' }, left),
      h('h2', null, title),
      h('div', { class: 'sheet-side end' }, right ?? iconButton('close', '閉じる', () => close())),
    );
  // 開いた直後は、特定のボタンではなくシート自体に焦点を置く
  dlg.append(h('div', { class: `sheet sheet-${size}`, tabindex: '-1', autofocus: true }, head, h('div', { class: 'sheet-body scroll' }, body)));
  dlg.addEventListener('cancel', (e) => {
    e.preventDefault();
    close();
  });
  // Android の「戻る」は、続けて押すと cancel を通さずに直接閉じる。取り残されないように片付ける
  dlg.addEventListener('close', () => close({ force: true }));
  dlg.addEventListener('pointerdown', (e) => {
    if (e.target === dlg) close();
  });
  document.body.append(dlg);
  openLayers.add(close);
  dlg.showModal();
  return { close, el: dlg };
}

/** はい／いいえ。押したら true、やめたら false */
export function confirm({ title, message, yes, danger = false, no = 'キャンセル' }) {
  return new Promise((resolve) => {
    let answer = false;
    const pick = (v) => () => {
      answer = v;
      s.close();
    };
    const s = sheet({
      label: title,
      size: 'alert',
      onclose: () => resolve(answer),
      body: h(
        'div',
        { class: 'alert' },
        h('h2', null, title),
        message && h('p', null, message),
        h(
          'div',
          { class: 'alert-buttons' },
          button(no, pick(false), { kind: 'quiet' }),
          button(yes, pick(true), { kind: danger ? 'danger' : 'primary' }),
        ),
      ),
    });
    s.el.querySelector('button').focus();
  });
}

/** 「…」から出るメニュー */
export function menu(title, items) {
  const s = sheet({
    label: title,
    size: 'menu',
    body: h(
      'div',
      { class: 'menu' },
      items.filter(Boolean).map(({ label, ic, run, danger }) =>
        h(
          'button',
          {
            type: 'button',
            class: danger ? 'menu-item danger' : 'menu-item',
            onclick: () => {
              s.close();
              run();
            },
          },
          icon(ic),
          h('span', null, label),
        ),
      ),
      h('button', { type: 'button', class: 'menu-item cancel', onclick: () => s.close() }, 'キャンセル'),
    ),
  });
}

/* ───────── 下に出る短い知らせ ───────── */

let toastTimer;
export function toast(message, { action, run, keep = action ? 9000 : 3200 } = {}) {
  document.querySelector('.toast')?.remove();
  clearTimeout(toastTimer);
  const el = h(
    'div',
    { class: 'toast', role: 'status', popover: 'manual' },
    h('span', null, message),
    action &&
      h(
        'button',
        {
          type: 'button',
          onclick: () => {
            el.remove();
            run();
          },
        },
        action,
      ),
  );
  document.body.append(el);
  el.showPopover?.(); // シートの上にも出す
  toastTimer = setTimeout(() => el.remove(), keep);
}

/* ───────── 選ぶ部品 ───────── */

export function segmented({ label, options, value, onchange }) {
  const buttons = options.map(([v, text]) =>
    h('button', { type: 'button', role: 'radio', 'aria-checked': String(v === value), onclick: () => pick(v) }, text),
  );
  const pick = (v) => {
    options.forEach(([o], i) => buttons[i].setAttribute('aria-checked', String(o === v)));
    onchange(v);
  };
  return h('div', { class: 'seg', role: 'radiogroup', 'aria-label': label, onkeydown: arrowPick(buttons) }, buttons);
}

const arrowPick = (buttons) => (e) => {
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
  if (!step) return;
  e.preventDefault();
  const i = buttons.indexOf(document.activeElement);
  const b = buttons[(i + step + buttons.length) % buttons.length];
  b.focus();
  b.click();
};

export function toggle({ label, note, value, onchange }) {
  const input = h('input', { type: 'checkbox', role: 'switch', checked: value, onchange: () => onchange(input.checked) });
  return h('label', { class: 'toggle' }, h('span', { class: 'toggle-text' }, label, note && h('small', null, note)), input);
}

/** 書いた量に合わせて伸びる入力欄 */
export function growing(props) {
  const el = h('textarea', { rows: 1, ...props });
  if (!CSS.supports('field-sizing', 'content')) {
    const fit = () => {
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight + 2}px`;
    };
    el.addEventListener('input', fit);
    new ResizeObserver(([e]) => {
      if (e.contentRect.width !== el._w) {
        el._w = e.contentRect.width;
        fit();
      }
    }).observe(el);
  }
  return el;
}
