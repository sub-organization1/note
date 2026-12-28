// 第0層：パスコード入力と、はじめて使うときの案内

import { app, bioInfo, lockedPendingCount, lockInfo, setupPasscode, unlock, unlockByBio, wipeDevice } from '../store.js';
import * as passkey from '../passkey.js';
import { button, confirm, h, icon, iconButton, segmented, sheet } from './kit.js';

export const DEMO_PASS = '123456';
const PIN = 6;

/* ───────── 続けて間違えたときの待ち時間 ───────── */

const missKey = () => (app.demo ? 'sn.demo.miss' : 'sn.miss');
const misses = () => JSON.parse(localStorage.getItem(missKey()) ?? '{"n":0,"until":0}');
function addMiss() {
  const n = misses().n + 1;
  const wait = n < 5 ? 0 : [30, 60, 300][n - 5] ?? 900;
  localStorage.setItem(missKey(), JSON.stringify({ n, until: Date.now() + wait * 1000 }));
}
const clearMiss = () => localStorage.removeItem(missKey());

/* ───────── 入力部品 ───────── */

/** 数字キーパッド。6桁そろうと done を呼ぶ。corner は左下の空きに置くボタン */
function pinPad(done, corner) {
  let value = '';
  let off = false;
  const dots = h('div', { class: 'dots', role: 'img' }, Array.from({ length: PIN }, () => h('i')));
  const draw = () => {
    [...dots.children].forEach((d, i) => d.classList.toggle('on', i < value.length));
    dots.setAttribute('aria-label', `${PIN}桁のうち${value.length}桁入力済み`);
  };
  const press = (k) => {
    if (off) return;
    if (k === 'del') value = value.slice(0, -1);
    else if (value.length < PIN) value += k;
    draw();
    if (value.length === PIN) {
      off = true;
      done(value);
    }
  };
  const key = (k) =>
    k === ''
      ? (corner ?? h('span'))
      : k === 'del'
        ? h('button', { type: 'button', class: 'key key-del', 'aria-label': '1文字消す', onclick: () => press(k) }, icon('del'))
        : h('button', { type: 'button', class: 'key', onclick: () => press(k) }, k);
  const onkey = (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    // 手前に別のシートが出ている間は受け取らない（自分がシートの中にいるときは受け取る）
    const front = [...document.querySelectorAll('dialog[open]')].at(-1);
    if (front && !front.contains(dots)) return;
    if (/^\d$/.test(e.key)) press(e.key);
    else if (e.key === 'Backspace') press('del');
  };
  document.addEventListener('keydown', onkey);
  draw();
  return {
    el: h('div', { class: 'pin' }, dots, h('div', { class: 'keys' }, ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del'].map(key))),
    reset() {
      value = '';
      off = false;
      draw();
    },
    freeze: (v) => (off = v),
    end: () => document.removeEventListener('keydown', onkey),
    get started() {
      return value.length > 0;
    },
  };
}

function wordForm(done, { label = '開く', fresh = false, corner } = {}) {
  const input = h('input', {
    type: 'password',
    class: 'input',
    'aria-label': 'パスワード',
    placeholder: 'パスワード',
    autocomplete: fresh ? 'new-password' : 'current-password',
    enterkeyhint: 'go',
  });
  const go = h('button', { type: 'submit', class: 'btn btn-primary wide' }, label);
  return {
    el: h(
      'form',
      {
        class: 'word',
        onsubmit: (e) => {
          e.preventDefault();
          if (input.value) done(input.value);
        },
      },
      input,
      go,
      corner,
    ),
    reset: () => {
      input.value = '';
      input.focus();
    },
    freeze: (v) => (input.disabled = go.disabled = v),
    end() {},
    get started() {
      return input.value.length > 0;
    },
  };
}

/* ───────── ロック画面 ───────── */

export async function lockScreen({ onopen, onlogin }) {
  const info = await lockInfo();
  const bio = await bioInfo();
  const title = h('h1', null, info.kind === 'pin' ? 'パスコードを入力' : 'パスワードを入力');
  const note = h('p', { class: 'lock-note', role: 'status' }, app.demo ? `お試し用のパスコードは ${DEMO_PASS} です` : '');
  let timer;

  const watch = () => {
    const left = Math.ceil((misses().until - Date.now()) / 1000);
    pad.freeze(left > 0);
    if (left > 0) {
      note.textContent = `続けて間違えたため、あと${left >= 60 ? `${Math.ceil(left / 60)}分` : `${left}秒`}お待ちください`;
      timer = setTimeout(watch, 1000);
    } else if (timer) {
      timer = null;
      note.textContent = '';
      pad.reset();
    }
  };

  const tryOpen = async (pass) => {
    note.textContent = '';
    el.classList.add('checking');
    const ok = await unlock(pass).catch((e) => {
      note.textContent = `開けませんでした（${e.message}）`;
      return null;
    });
    el.classList.remove('checking');
    if (ok) {
      clearMiss();
      end();
      onopen();
      return;
    }
    if (ok === false) {
      addMiss();
      note.textContent = `${info.kind === 'pin' ? 'パスコード' : 'パスワード'}が違います`;
      el.classList.remove('wrong');
      void el.offsetWidth; // 続けて間違えても毎回揺らす
      el.classList.add('wrong');
    }
    pad.reset();
    if (misses().until > Date.now()) watch();
  };

  /** auto は、押されていないのに出すとき。取りやめても何も言わず、パスコードを待つ */
  const byBio = async ({ auto = false } = {}) => {
    if (passkey.busy() && auto) return;
    note.textContent = '';
    let secret;
    try {
      secret = await passkey.verify(bio);
    } catch (e) {
      if (!auto && !ended) note.textContent = e.name === 'NotAllowedError' ? '指紋で開けないときは、パスコードを入力してください' : `指紋の確認を使えませんでした（${e.message}）`;
      return;
    }
    if (ended) return;
    if (secret && (await unlockByBio(secret))) {
      clearMiss();
      end();
      onopen();
    } else note.textContent = '登録した指紋では開けなくなっています。パスコードで開いて、設定から登録し直してください';
  };
  const corner =
    bio &&
    (info.kind === 'pin'
      ? h('button', { type: 'button', class: 'key key-bio', 'aria-label': '指紋・顔で開く', onclick: () => byBio() }, icon('finger'))
      : button('指紋・顔で開く', () => byBio(), { kind: 'soft', ic: 'finger', class: 'btn btn-soft wide' }));
  let ended = false;
  const pad = info.kind === 'pin' ? pinPad(tryOpen, corner) : wordForm(tryOpen, { corner });
  const end = () => {
    ended = true;
    passkey.cancel();
    clearTimeout(timer);
    pad.end();
  };
  const el = h(
    'main',
    { class: 'lock' },
    h('div', { class: 'lock-head' }, h('div', { class: 'lock-mark' }, icon('lock')), title, note),
    pad.el,
    h(
      'div',
      { class: 'lock-foot' },
      onlogin && button('ドライブに接続してから開く', onlogin, { kind: 'text' }),
      button(info.kind === 'pin' ? 'パスコードを忘れたとき' : 'パスワードを忘れたとき', forgot, { kind: 'text' }),
    ),
  );
  if (misses().until > Date.now()) watch();
  return {
    el,
    end,
    /** 開いた直後や戻ってきたときに、押さなくても指紋の確認を出す */
    greet: () => bio && !pad.started && byBio({ auto: true }),
    get started() {
      return pad.started || passkey.busy();
    },
  };
}

async function forgot() {
  const n = await lockedPendingCount();
  const lost = n ? `まだドライブに送っていない変更が ${n}人分 あり、それは失われます。` : '記録はすべてドライブにあるので、失われるものはありません。';
  const ok = await confirm({
    title: 'この端末をはじめの状態に戻しますか',
    message: app.demo
      ? 'お試し用のデータを作り直します。'
      : `パスコードを調べる方法はありません。この端末の中のデータを消して、パスコードを決め直します。ドライブの記録は消えず、接続し直すと元どおり読み込まれます。\n${lost}`,
    yes: 'この端末のデータを消す',
    danger: true,
  });
  if (!ok) return;
  await wipeDevice();
  location.replace(location.href.split('#')[0]);
}

/* ───────── パスコードを決める（初回と、設定からの変更） ───────── */

export function passcodeMaker({ ondone, heading }) {
  let kind = 'pin';
  let first = null;
  let pad;
  const title = h('h1', null);
  const note = h('p', { class: 'lock-note', role: 'status' });
  const slot = h('div', { class: 'maker-slot' });
  const tip = h('p', { class: 'note maker-tip' }, '数字6桁は手早く開けます。より安全にするなら、英数字10文字以上がおすすめです。');

  const draw = (message = '') => {
    pad?.end();
    const word = kind === 'pin' ? '6桁のパスコード' : 'パスワード（8文字以上）';
    title.textContent = first ? 'もう一度入力してください' : (heading ?? `${word}を決める`);
    note.textContent = message || (first ? '' : heading ? word : 'この端末を開くときに使います');
    tip.hidden = !!first;
    pad = kind === 'pin' ? pinPad(take) : wordForm(take, { label: '次へ', fresh: true });
    slot.replaceChildren(pad.el);
    choice.hidden = !!first;
    if (kind === 'text') slot.querySelector('input').focus();
  };
  const take = async (v) => {
    if (!first) {
      if (kind === 'text' && [...v].length < 8) return draw('8文字以上にしてください');
      if (kind === 'pin' && (/^(\d)\1+$/.test(v) || '0123456789'.includes(v) || '9876543210'.includes(v))) {
        return draw('推測されやすい番号です。別の番号にしてください');
      }
      first = v;
      return draw();
    }
    if (v !== first) {
      first = null;
      return draw('一致しませんでした。はじめから入力してください');
    }
    pad.freeze(true);
    note.textContent = '準備しています…';
    pad.end();
    await ondone(v, kind);
  };
  const choice = segmented({
    label: 'パスコードの種類',
    options: [
      ['pin', '数字6桁'],
      ['text', '英数字'],
    ],
    value: kind,
    onchange: (v) => {
      kind = v;
      draw();
    },
  });
  draw();
  return {
    el: h('div', { class: 'maker' }, h('div', { class: 'lock-head' }, title, note), slot, choice, tip),
    end: () => pad.end(),
  };
}

/* ───────── はじめて使うとき ───────── */

// Android の Chrome が用意してくれる「ホーム画面に追加」の窓。押されるまで取っておく
let installer = null;
addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installer = e;
});

const isAndroid = () => /Android/.test(navigator.userAgent);
const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isInstalled = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;

export function welcome({ onready }) {
  const el = h('main', { class: 'welcome' });
  let maker;

  const point = (ic, title, text) => h('li', null, icon(ic), h('div', null, h('b', null, title), h('p', null, text)));
  const intro = () =>
    el.replaceChildren(
      h(
        'div',
        { class: 'welcome-in' },
        h('h1', null, '相談ノート'),
        h('p', { class: 'lead' }, '面談の記録を、書く・探す・読み返す。'),
        h(
          'ul',
          { class: 'points' },
          point('cloud', '保存先はあなたのGoogleドライブだけ', 'アプリがなくても、ドライブを開けばそのまま読めます。'),
          point('lock', 'パスコードで、のぞき見を防ぎます', '端末の中の記録は暗号化して保存します。端末本体の画面ロックも必ず使ってください。'),
          point('eyeOff', 'ほかの人には送りません', 'アプリを作った人やAIに記録を送る仕組みは入っていません。'),
        ),
        button('はじめる', () => ((isIos() || isAndroid()) && !isInstalled() ? install() : pass()), { kind: 'primary', class: 'btn btn-primary wide' }),
        h('a', { class: 'btn btn-text', href: '?demo' }, 'お試しモードで触ってみる'),
      ),
    );
  const install = () => (isIos() ? installIos() : installAndroid());
  const installAndroid = () => {
    const ask = async () => {
      const e = installer;
      installer = null;
      e.prompt();
      const { outcome } = await e.userChoice;
      if (outcome === 'accepted') wait();
      else installAndroid();
    };
    const wait = () =>
      el.replaceChildren(
        h(
          'div',
          { class: 'welcome-in' },
          h('h1', null, 'ホーム画面から開いてください'),
          h('p', { class: 'lead' }, '数秒でホーム画面かアプリの一覧に「相談ノート」ができます。この画面は閉じて、そちらから開いてください。'),
          button('このまま Chrome で使う', pass, { kind: 'text' }),
        ),
      );
    el.replaceChildren(
      h(
        'div',
        { class: 'welcome-in' },
        iconButton('back', '戻る', intro),
        h('h1', null, 'ホーム画面に追加'),
        h('p', { class: 'lead' }, 'アプリとして開くと、画面を広く使えて、すぐに開けます。'),
        installer
          ? button('ホーム画面に追加する', ask, { kind: 'primary', class: 'btn btn-primary wide' })
          : h(
              'ol',
              { class: 'steps' },
              h('li', null, 'Chrome の右上の「⋮」を押す'),
              h('li', null, '「ホーム画面に追加」→「インストール」を選ぶ'),
              h('li', null, 'ホーム画面にできた「相談ノート」を開く'),
            ),
        button('追加せずに Chrome で使う', pass, { kind: 'text' }),
      ),
    );
  };
  const installIos = () =>
    el.replaceChildren(
      h(
        'div',
        { class: 'welcome-in' },
        iconButton('back', '戻る', intro),
        h('h1', null, 'ホーム画面に追加'),
        h('p', { class: 'lead' }, 'アプリとして開くと、画面を広く使え、記録も安定して保存されます。Safari とは別の保存場所になるので、はじめに追加しておくのがおすすめです。'),
        h(
          'ol',
          { class: 'steps' },
          h('li', null, 'Safari の共有ボタン ', icon('share'), ' を押す'),
          h('li', null, '「ホーム画面に追加」を選ぶ'),
          h('li', null, 'ホーム画面にできた「相談ノート」を開く'),
        ),
        button('追加せずに Safari で使う', pass, { kind: 'text' }),
      ),
    );
  const pass = () => {
    maker = passcodeMaker({
      ondone: async (v, kind) => {
        await setupPasscode(v, kind);
        onready();
      },
    });
    el.replaceChildren(maker.el);
  };
  intro();
  return { el, end: () => maker?.end(), started: true };
}
