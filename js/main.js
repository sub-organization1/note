// 起動、画面の切り替え、自動ロック、自動同期をつなぐところ

import * as db from './db.js';
import * as auth from './auth.js';
import { API_BASE } from './auth.js';
import { Drive, OfflineError } from './drive.js';
import { SyncEngine } from './sync.js';
import {
  app, emit, flush, loadPrefs, lock, lockInfo, on, openWith, pendingCount, prefs, setAccount, setupPasscode, syncStore, useGuard,
} from './store.js';
import { DEMO_PASS, lockScreen, welcome } from './ui/lock.js';
import { busy as passkeyBusy } from './passkey.js';
import { anyLayer, closeAllLayers, closeTopLayer, confirm, h, scope, toast } from './ui/kit.js';
import { homeScreen, resetFilters } from './ui/home.js';
import { carryQuery, clientScreen, WIDE } from './ui/client.js';
import { readerScreen, setReaderTerms } from './ui/reader.js';
import { openSettings } from './ui/settings.js';
import { beforeBrowserBack, parse, takeDirection } from './ui/nav.js';

const root = document.getElementById('app');
const html = document.documentElement;

/* ───────── 見た目 ───────── */

const SIZES = [15, 16, 17, 19, 21];
const darkQuery = matchMedia('(prefers-color-scheme: dark)');
function applyLook() {
  const dark = prefs.appearance === 'dark' || (prefs.appearance === 'auto' && darkQuery.matches);
  Object.assign(html.dataset, { mode: dark ? 'dark' : 'light', accent: prefs.accent, font: prefs.font, leading: prefs.leading });
  html.style.fontSize = `${SIZES[prefs.size - 1]}px`;
  tint();
}
/** 時計や電池の並ぶ帯の色を、いま見せている画面の地の色にそろえる */
function tint() {
  const paper = reader || (person?.view.el.dataset.pane === 'detail' && !WIDE.matches);
  html.dataset.front = paper ? 'surface' : 'bg';
  document.querySelector('meta[name=theme-color]').content = getComputedStyle(html).getPropertyValue(paper ? '--surface' : '--bg').trim();
}
on('prefs', applyLook);
WIDE.addEventListener('change', () => tint());
darkQuery.addEventListener('change', applyLook);

/** キーボードが出ている間は、見えている範囲に画面全体を合わせる */
const vv = window.visualViewport;
function fit() {
  if (!vv || Math.abs(vv.scale - 1) > 0.01) return; // 指で拡大しているときは触らない
  html.style.setProperty('--vh', `${vv.height}px`);
  html.style.setProperty('--vt', `${vv.offsetTop}px`);
  html.classList.toggle('typing', innerHeight - vv.height > 140);
}
vv?.addEventListener('resize', fit);
vv?.addEventListener('scroll', fit);

/* ───────── 画面の切り替え ───────── */

let home = null;
let person = null;
let reader = null;
let gate = null;

const kill = (x) => {
  x?.sc.end();
  x?.view.el.remove();
  return null;
};
const make = (build) => {
  const sc = scope();
  return { sc, view: build(sc) };
};

function render() {
  if (!app.dek) return;
  const r = parse();
  const dir = takeDirection();
  localStorage.setItem(app.demo ? 'sn.demo.last' : 'sn.last', JSON.stringify({ hash: location.hash, at: Date.now() }));
  if (r.name === 'client') {
    const e = app.clients.get(r.id)?.data;
    if (!e || e.deletedAt || e.purged) {
      history.replaceState(null, '', '#/');
      return render();
    }
    // 消された記録の場所が残っていたら、その人の一覧へ
    if (r.rid && r.rid !== 'new' && !(e.records.find((x) => x.id === r.rid)?.deletedAt === null)) {
      history.replaceState(null, '', `#/c/${r.id}`);
      return render();
    }
  }

  home ??= make((sc) => homeScreen(sc));
  if (!home.view.el.isConnected) root.append(home.view.el);

  const before = person && `${person.view.id}/${person.view.el.dataset.pane}`;
  if (r.name === 'client') {
    if (person?.view.id !== r.id) {
      person = kill(person);
      person = make((sc) => clientScreen(sc, r.id, r));
      root.append(person.view.el);
    } else person.view.update(r);
  } else person = kill(person);

  reader = kill(reader);
  if (r.pane === 'read') {
    reader = make((sc) => readerScreen(sc, r.id, r.rid));
    root.append(reader.view.el);
    reader.view.ready();
  }

  const front = reader ?? person ?? home;
  for (const x of [home, person, reader]) if (x) x.view.el.inert = x !== front;
  home.view.el.hidden = front !== home;
  if (front === home) home.view.shown();
  if (person) person.view.el.hidden = front === reader;
  tint();

  const after = person && `${person.view.id}/${person.view.el.dataset.pane}`;
  if (dir !== 'none' && (front !== person || before !== after)) {
    const el = front.view.el;
    el.classList.remove('in-push', 'in-pop');
    void el.offsetWidth;
    el.classList.add(dir === 'push' ? 'in-push' : 'in-pop');
  }
}
addEventListener('hashchange', render);
beforeBrowserBack(closeTopLayer);

function clearScreens() {
  closeAllLayers();
  document.querySelector('.toast')?.remove();
  reader = kill(reader);
  person = kill(person);
  home = kill(home);
}

let gateReady = null;
const showLock = () =>
  (gateReady = (async () => {
    gate?.end();
    gate = await lockScreen({ onopen: () => {}, onlogin: canOfferLogin() ? () => auth.login() : null });
    root.replaceChildren(gate.el);
  })());
/** 開いた直後と、離れていて戻ってきたとき。先に接続を取り直し、それが済んでから指紋の確認を出す */
async function greet() {
  await gateReady;
  if (!(await renew()) && !app.dek && !document.hidden) gate?.greet?.();
}
const canOfferLogin = () => auth.configured && !app.demo && !auth.getToken() && !!localStorage.getItem('sn.hint') && navigator.onLine;

/* ───────── 解錠・施錠 ───────── */

on('unlocked', ({ broken = 0 } = {}) => {
  gate?.end();
  gate = null;
  root.replaceChildren();
  curtain(false);
  touchTime();
  startSync();
  render();
  if (broken) toast(`端末の中の${broken}人分が読めませんでした。ドライブから読み込み直します`, { keep: 9000 });
  else tellVersion();
});
on('locked', () => {
  stopSync();
  clearScreens();
  tint();
  // 画面だけでなく、探していた言葉やログインの引き継ぎも残さない
  resetFilters();
  carryQuery('');
  setReaderTerms('');
  sessionStorage.removeItem('sn.key');
  app.sync = { state: 'idle' };
  showLock();
});
addEventListener('pageshow', (e) => e.persisted && sessionStorage.removeItem('sn.key'));

/** プログラムが新しくなったことを、黙って済ませずに知らせる */
function tellVersion() {
  if (app.demo) return;
  const before = localStorage.getItem('sn.version');
  localStorage.setItem('sn.version', window.SN_VERSION);
  if (before && before !== window.SN_VERSION) toast(`アプリが新しくなりました（版 ${window.SN_VERSION}）`, { keep: 6000 });
}

on('data', ({ conflicts, revived }) => {
  if (conflicts?.length) toast('別の端末でも同じ記録が書き換えられていました。両方とも残してあります', { keep: 9000 });
  if (revived) toast('削除した対象者に、別の端末で新しい記録が書かれていたため、一覧に戻しました', { keep: 9000 });
});
let warnedAt = 0;
on('storeError', () => {
  if (Date.now() - warnedAt < 30000) return;
  warnedAt = Date.now();
  toast('この端末に保存できませんでした。端末の空き容量を確認してください', { keep: 9000 });
});

/* ───────── 同じ端末の2つのタブ ───────── */

// 2つのタブで同時に開くと、古い内容で上書きしてしまう。開けるのは1つだけにして、あとから開いた方へ譲る
const tabs = 'BroadcastChannel' in window ? new BroadcastChannel('sn') : null;
const slot = () => (app.demo ? 'sn.demo.open' : 'sn.open');
let release = null;
async function yieldTab() {
  if (!app.dek) return;
  await lock();
  toast('別のタブで開いたので、こちらはロックしました', { keep: 9000 });
}
tabs?.addEventListener('message', (e) => e.data === slot() && yieldTab());
useGuard({
  take: () =>
    new Promise((resolve) => {
      if (!navigator.locks || release) return resolve();
      const hold = () =>
        new Promise((free) => {
          release = free;
          resolve();
        });
      const taken = () => {
        release = null; // 相手のタブに取られた
        yieldTab();
      };
      tabs?.postMessage(slot());
      const stop = new AbortController();
      const timer = setTimeout(() => stop.abort(), 3000); // 眠っているタブは応答しないので、待ちすぎない
      navigator.locks
        .request(slot(), { signal: stop.signal }, () => (clearTimeout(timer), hold()))
        .catch(() => (release ? taken() : navigator.locks.request(slot(), { steal: true }, hold).catch(taken)));
    }),
  free: () => {
    release?.();
    release = null;
  },
});

let active = Date.now();
let leftAt = 0;
const touchTime = () => (active = Date.now());
for (const type of ['pointerdown', 'keydown', 'input', 'wheel', 'touchmove']) addEventListener(type, touchTime, { passive: true, capture: true });
setInterval(() => {
  if (app.dek && Date.now() - active > prefs.idleLock * 60000) lock();
}, 5000);

/** アプリの切り替え画面に中身が写りにくいように、裏へ回るときに覆いをかける */
const cover = h('div', { class: 'curtain', 'aria-hidden': 'true', hidden: true, popover: 'manual' });
document.body.append(cover);
function curtain(v) {
  cover.hidden = !v;
  if (!cover.showPopover) return;
  // シートは最前面に出る仕組みなので、覆いも同じ仕組みでその上に出す
  if (cover.matches(':popover-open')) cover.hidePopover();
  if (v) cover.showPopover();
}

document.addEventListener('visibilitychange', async () => {
  // 指紋の確認画面が手前に出ただけなら、離れたことにしない
  if (passkeyBusy()) return document.hidden || curtain(false);
  if (document.hidden) {
    leftAt = Date.now();
    if (!app.dek) return;
    curtain(true);
    if (prefs.awayLock === 0) lock();
    else {
      flush().catch(() => {});
      syncSoon(0);
    }
    return;
  }
  if (app.dek && Date.now() - leftAt > prefs.awayLock * 60000) await lock();
  curtain(false);
  if (app.dek) syncSoon(0);
  else greet();
});
addEventListener('pagehide', () => flush().catch(() => {}));

/** ロック中に限り、切れた接続を無言で取り直す。書いている途中に画面を移すことはしない。画面が移るなら true */
async function renew() {
  if (app.demo || app.dek || !(await lockInfo())) return false;
  if (!(await auth.canRenewSilently())) return false;
  if (app.dek || gate?.started) return false;
  auth.login({ silent: true });
  return true;
}

/* ───────── 同期 ───────── */

let engine = null;
let drive = null;
let checked = null;
let asking = false;
let syncTimer;
let syncDue = Infinity;

const setSync = (s) => {
  app.sync = s;
  emit('sync', s);
};

function startSync() {
  if (app.demo) return setSync({ state: 'demo' });
  if (!auth.configured) return setSync({ state: 'setup' });
  drive = new Drive({ getToken: auth.getToken, base: API_BASE });
  engine = new SyncEngine({
    drive,
    store: syncStore,
    onStatus: (s) => {
      if (s.state === 'auth') auth.dropToken();
      setSync(s);
    },
  });
  checked = null;
  setSync({ state: auth.getToken() ? 'syncing' : 'auth' });
  syncNow();
}
function stopSync() {
  engine?.stop();
  engine = null;
  clearTimeout(syncTimer);
  syncDue = Infinity;
}

/** はじめて接続したときだけ、保存先のアカウントが合っているかを確かめる */
function confirmAccount(email) {
  const personal = /@(gmail|googlemail)\.com$/i.test(email);
  return confirm({
    title: `${email} のドライブに保存しますか`,
    message: personal
      ? '面談の記録は、このアカウントのGoogleドライブに保存されます。'
      : '学校や職場のアカウントのようです。管理者が中身を見られることがあるため、個人のアカウントを使うことをおすすめします。',
    yes: personal ? 'ここに保存する' : 'それでも使う',
    no: 'やめる',
    danger: !personal,
  });
}

async function syncNow() {
  clearTimeout(syncTimer);
  syncDue = Infinity;
  const mine = engine;
  if (!mine || asking) return;
  const token = auth.getToken();
  if (!token) return setSync({ state: 'auth' });
  if (checked !== token) {
    // この端末の記録と、ログインしたアカウントの持ち主が同じかを確かめる
    try {
      const me = await drive.whoami();
      if (engine !== mine) return;
      if (app.account && app.account.id !== me.id) return setSync({ state: 'account', email: me.email });
      if (!app.account) {
        asking = true;
        const ok = await confirmAccount(me.email).finally(() => (asking = false));
        if (engine !== mine) return;
        if (!ok) {
          auth.dropToken();
          setSync({ state: 'auth' });
          toast('接続をやめました。「接続する」から、別のアカウントを選べます', { keep: 6000 });
          return;
        }
        await setAccount(me);
      }
      auth.remember(me.email);
      checked = token;
    } catch (e) {
      if (engine === mine) setSync({ state: e instanceof OfflineError ? 'offline' : auth.getToken() ? 'error' : 'auth', message: e.message });
      return;
    }
  }
  await mine.run();
}

/** 予約が重なったら、早い方で1回だけ同期する。入力中は止まるまで待つ */
function syncSoon(ms) {
  if (!engine) return;
  const due = Date.now() + ms;
  if (due >= syncDue) return;
  clearTimeout(syncTimer);
  syncDue = due;
  syncTimer = setTimeout(syncNow, ms);
}
on('changed', () => {
  if (!engine) return;
  clearTimeout(syncTimer);
  syncDue = Infinity;
  syncSoon(10000);
});
on('leftEditor', () => app.dek && pendingCount() && syncSoon(800));
on('syncNow', () => syncNow());
on('login', async ({ choose } = {}) => {
  // 画面が Google に移ると、端末に書けていない分は消えてしまう。書けないうちは移らない
  try {
    await flush();
  } catch {
    toast('まだ端末に保存できていない内容があるので、接続の画面へ移れません。空き容量を確認してください', { keep: 9000 });
    return;
  }
  auth.login({ choose: choose || !app.account, dek: prefs.awayLock === 0 ? null : app.dek });
});
addEventListener('online', () => syncSoon(500));
addEventListener('offline', () => engine && setSync({ state: 'offline' }));
setInterval(() => {
  if (!document.hidden && engine && !['auth', 'account'].includes(app.sync.state)) syncSoon(0);
}, 60000);

/* ───────── キーボードのショートカット（iPad の外付けキーボード） ───────── */

addEventListener('keydown', (e) => {
  if (!app.dek || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return;
  const key = e.key.toLowerCase();
  const front = (person ?? home)?.view;
  // 画面を隠す操作だけは、シートや全画面を開いていても効くようにする
  const run =
    key === 'l' ? () => lock() : anyLayer() || reader ? null : { n: () => front.add(), f: () => front.focusSearch(), ',': () => openSettings() }[key];
  if (!run) return;
  e.preventDefault();
  run();
});

/* ───────── アプリの更新 ───────── */

function watchUpdates() {
  if (!('serviceWorker' in navigator) || ['localhost', '127.0.0.1'].includes(location.hostname)) return;
  let asked = false;
  // 文字列をコードとして扱うことを CSP で全面的に禁じているので、ここだけ名指しで許可を得る
  const policy = window.trustedTypes?.createPolicy('sn-worker', { createScriptURL: () => 'sw.js' });
  navigator.serviceWorker.register(policy ? policy.createScriptURL('') : 'sw.js', { updateViaCache: 'none' }).then((reg) => {
    const offer = () => {
      const w = reg.waiting;
      if (!w || !navigator.serviceWorker.controller) return;
      const apply = async () => {
        try {
          await flush();
        } catch {
          return toast('まだ端末に保存できていない内容があるので、更新を見送りました', { keep: 9000 });
        }
        asked = true;
        w.postMessage('update');
      };
      if (app.dek) toast('アプリの新しい版があります', { action: '更新する', run: apply, keep: 60000 });
      else apply();
    };
    offer();
    reg.addEventListener('updatefound', () => {
      reg.installing?.addEventListener('statechange', (e) => e.target.state === 'installed' && offer());
    });
    document.addEventListener('visibilitychange', () => !document.hidden && reg.update().catch(() => {}));
  });
  navigator.serviceWorker.addEventListener('controllerchange', () => asked && location.reload());
}

/* ───────── 起動 ───────── */

async function boot() {
  app.demo = new URLSearchParams(location.search).has('demo');
  if (app.demo) db.useDatabase('soudan-note-demo');
  loadPrefs();
  fit();
  navigator.storage?.persist?.().catch(() => {});

  const back = app.demo ? { returned: false, dek: null } : await auth.resume();
  const known = await lockInfo();

  if (!known && app.demo) {
    const { demoClients } = await import('./demo.js');
    await setupPasscode(DEMO_PASS, 'pin');
    for (const e of demoClients()) await syncStore.save(e.data.id, e, { source: 'quiet' });
    await lock();
  } else if (!known) {
    const w = welcome({ onready: () => {} });
    gate = w;
    root.replaceChildren(w.el);
  } else if (back.dek) {
    await openWith(back.dek);
  } else {
    // 少し前まで見ていた画面から続けられるようにする
    const last = JSON.parse(localStorage.getItem(app.demo ? 'sn.demo.last' : 'sn.last') ?? 'null');
    if (!location.hash && last && Date.now() - last.at < 30 * 60000) history.replaceState(null, '', last.hash || '#/');
    await showLock();
    if (back.returned) gate.greet();
    else greet();
  }

  if (back.error && !back.silent) {
    const why = {
      access_denied: '接続を取りやめました。いつでもやり直せます',
      scope: 'ドライブへの保存が許可されませんでした。もう一度接続し、チェックを入れて進んでください',
    }[back.error];
    toast(why ?? `Googleに接続できませんでした（${back.error}）`, { keep: 9000 });
  }
  watchUpdates();
}
boot().catch((e) => {
  root.replaceChildren(h('main', { class: 'welcome' }, h('div', { class: 'welcome-in' }, h('h1', null, '起動できませんでした'), h('p', { class: 'lead' }, `アプリを開き直してください。記録はドライブに残っています。（${e.message}）`))));
});
