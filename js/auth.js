// Google へのログイン。サーバーを持たないので、画面を Google に移して、トークンを受け取って戻る方式。
// トークンは約1時間で切れる。切れても書くことはでき、同期だけが止まる。
// 方式を変えるとき（Google 公式スクリプトへの切り替えなど）は、このファイルと oauth-return.js だけを直せばよい。

import { keyFromText, keyToText } from './crypto.js';

const config = window.SN_CONFIG ?? {};
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const AUTH_URL = config.authUrl ?? 'https://accounts.google.com/o/oauth2/v2/auth';
export const API_BASE = config.apiBase ?? 'https://www.googleapis.com';
export const configured = !!config.clientId;

let token = null; // {token, until}。端末には保存しない
export const getToken = () => (token && token.until - Date.now() > 30000 ? token.token : null);
export const dropToken = () => (token = null);

const take = (key) => {
  const s = sessionStorage.getItem(key);
  sessionStorage.removeItem(key);
  return s ? JSON.parse(s) : null;
};

/** 起動時に1度だけ呼ぶ。ログインから戻ってきたところなら、その結果と、解錠状態の引き継ぎを受け取る */
export async function resume() {
  const result = take('sn.result');
  const kept = take('sn.key');
  if (result?.token) token = result;
  return {
    returned: !!result,
    error: result?.error ?? null,
    silent: result?.silent ?? false,
    // 鍵を使うのは、本当にログインから戻ってきたときだけ
    dek: result && kept && kept.until > Date.now() ? await keyFromText(kept.key) : null,
  };
}

/**
 * Google の画面へ移る。
 * dek を渡すと、戻ってきたときにパスコードを入れ直さずに済む（2分だけ有効・1回限り）。
 */
export async function login({ silent = false, choose = false, dek = null } = {}) {
  const state = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
  if (dek) sessionStorage.setItem('sn.key', JSON.stringify({ key: await keyToText(dek), until: Date.now() + 120000 }));
  localStorage.setItem('sn.oauth', JSON.stringify({ state, silent, until: Date.now() + 600000, back: location.href }));

  const query = {
    client_id: config.clientId,
    redirect_uri: new URL('oauth.html', location.href.split(/[?#]/)[0]).href,
    response_type: 'token',
    scope: SCOPE,
    state,
  };
  const hint = localStorage.getItem('sn.hint');
  if (hint && !choose) query.login_hint = hint;
  if (silent) query.prompt = 'none';
  else if (choose) query.prompt = 'select_account';
  location.assign(`${AUTH_URL}?${new URLSearchParams(query)}`);
}

/** ログインできたアカウントを覚えておき、次から無言で取り直せるようにする */
export const remember = (email) => localStorage.setItem('sn.hint', email);

/** 無言での取り直しを試してよいか。圏外で Google の画面に取り残されないよう、先に通信を確かめる */
export async function canRenewSilently() {
  if (!configured || getToken() || !navigator.onLine || !localStorage.getItem('sn.hint')) return false;
  const last = Number(sessionStorage.getItem('sn.silentAt') || 0);
  if (Date.now() - last < 300000) return false;
  // 前回の取り直しから戻れていない（＝結果を受け取れていない）なら、勝手には繰り返さない
  const stuck = JSON.parse(localStorage.getItem('sn.oauth') ?? 'null');
  if (stuck?.silent) {
    localStorage.removeItem('sn.oauth');
    sessionStorage.setItem('sn.silentAt', String(Date.now()));
    return false;
  }
  try {
    await fetch(`${API_BASE}/discovery/v1/apis?name=drive`, {
      mode: 'no-cors',
      cache: 'no-store',
      signal: AbortSignal.timeout(2500),
    });
  } catch {
    return false;
  }
  sessionStorage.setItem('sn.silentAt', String(Date.now()));
  return true;
}
