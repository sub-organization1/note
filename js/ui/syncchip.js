// 画面下の「保存・同期の状態」。端末への保存と、ドライブへの同期を分けて伝える。

import { app, emit, pendingCount, prefs, setPref } from '../store.js';
import { clock } from '../model.js';
import { button, h, icon, sheet } from './kit.js';

export function describeSync() {
  const { state, done, total, at } = app.sync;
  const left = app.dek ? pendingCount() : 0;
  if (app.demo) return { tone: 'calm', ic: 'cloudOff', text: 'デモ', long: 'お試しモードです。書いた内容はこの端末の中だけに保存され、ドライブには送られません。' };
  switch (state) {
    case 'syncing':
      return { tone: 'busy', ic: 'sync', text: total ? `読み込み中 ${done}/${total}` : '同期中', long: 'ドライブと同期しています。' };
    case 'offline':
      return { tone: 'calm', ic: 'cloudOff', text: 'オフライン', long: '通信できませんが、記録はこの端末に保存されています。つながると自動で同期します。' };
    case 'auth':
      return { tone: 'act', ic: 'sync', text: app.account ? '再接続' : '接続する', long: app.account
          ? 'ドライブとの接続が切れました（安全のため約1時間で切れます）。記録はこの端末に保存されていて、再接続すると同期します。'
          : 'ドライブに接続すると、記録があなたのGoogleドライブに保存されます。' };
    case 'account':
      return { tone: 'bad', ic: 'alert', text: 'アカウント違い', long: `この端末の記録は ${app.account?.email} のものですが、${app.sync.email} でログインしています。混ざらないように同期を止めています。` };
    case 'error':
      return { tone: 'bad', ic: 'alert', text: '同期できません', long: `${app.sync.message ?? ''}\n記録はこの端末に保存されています。` };
    case 'setup':
      return { tone: 'bad', ic: 'alert', text: '未設定', long: 'config.js にクライアントIDが設定されていないため、ドライブに接続できません。セットアップ手順をご覧ください。' };
    default:
      return left
        ? { tone: 'calm', ic: 'cloud', text: '端末に保存済み', long: 'この端末に保存しました。まもなくドライブにも送ります。' }
        : { tone: 'calm', ic: 'check', text: '同期済み', long: at ? `すべての記録がドライブに保存されています（${clock(at)}）。` : 'ドライブと同期しています。' };
  }
}

export function syncChip(sc) {
  const el = h('button', { type: 'button', class: 'chip-sync', onclick: openSync });
  let last = '';
  const draw = () => {
    const d = describeSync();
    if (d.text === last) return;
    last = d.text;
    el.dataset.tone = d.tone;
    el.setAttribute('aria-label', `保存の状態：${d.text}`);
    el.replaceChildren(icon(d.ic), h('span', null, d.text));
  };
  draw();
  sc.on('sync', draw);
  sc.on('data', draw);
  sc.on('stored', draw);
  return el;
}

function openSync() {
  const { state } = app.sync;
  if (state === 'auth') return emit('login', {});
  const d = describeSync();
  const act = (label, type, detail) =>
    button(
      label,
      () => {
        s.close();
        emit(type, detail);
      },
      { kind: 'primary' },
    );
  const s = sheet({
    title: '保存と同期',
    body: h(
      'div',
      { class: 'stack' },
      h('p', { class: 'status-line', 'data-tone': d.tone }, icon(d.ic), h('b', null, d.text)),
      h('p', { class: 'note pre' }, d.long),
      state === 'account' && act('正しいアカウントでログインし直す', 'login', { choose: true }),
      ['ok', 'idle', 'offline', 'error'].includes(state) && !app.demo && act('今すぐ同期', 'syncNow', {}),
    ),
  });
}

/** 氏名を伏せるボタン。人目のある場所で一覧を開くとき用 */
export function maskButton(sc) {
  const el = h('button', { type: 'button', class: 'ib', onclick: () => setPref('mask', !prefs.mask) });
  const draw = () => {
    const label = prefs.mask ? '氏名を表示する' : '氏名を伏せる';
    el.setAttribute('aria-label', label);
    el.setAttribute('aria-pressed', String(prefs.mask));
    el.title = label;
    el.replaceChildren(icon(prefs.mask ? 'eyeOff' : 'eye'));
  };
  draw();
  sc.on('prefs', draw);
  return el;
}
