// 端末内データの暗号化。
// 本体の鍵（DEK）はランダムに1つ作り、パスコードから導いた鍵で包んで保存する。
// パスコードを変えても、包み直すだけで済む。

const ITERATIONS = 600000;
const te = new TextEncoder();
const td = new TextDecoder();

const random = (n) => crypto.getRandomValues(new Uint8Array(n));

async function kekFrom(pass, salt, iterations) {
  const material = await crypto.subtle.importKey('raw', te.encode(pass.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

const importDek = (raw) => crypto.subtle.importKey('raw', raw, 'AES-GCM', true, ['encrypt', 'decrypt']);

async function wrap(dek, pass, kind) {
  const salt = random(16);
  const iv = random(12);
  const kek = await kekFrom(pass, salt, ITERATIONS);
  const raw = await crypto.subtle.exportKey('raw', dek);
  const wrapped = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, kek, raw));
  return { salt, iv, wrapped, iterations: ITERATIONS, kind };
}

export async function createKey(pass, kind) {
  const dek = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  return { dek, lock: await wrap(dek, pass, kind) };
}

/** パスコードが違えば null */
export async function openKey(pass, lock) {
  const kek = await kekFrom(pass, lock.salt, lock.iterations);
  try {
    return await importDek(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: lock.iv }, kek, lock.wrapped));
  } catch {
    return null;
  }
}

export const rewrapKey = wrap;

/* 指紋・顔認証が返す32バイトの秘密の値で、同じ鍵をもう1つ別に包む。値そのものは保存しない */
async function kekFromSecret(secret, salt) {
  const material = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info: te.encode('soudan-note bio') },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}
export async function wrapWithSecret(dek, secret) {
  const salt = random(16);
  const iv = random(12);
  const raw = await crypto.subtle.exportKey('raw', dek);
  return { salt, iv, wrapped: new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await kekFromSecret(secret, salt), raw)) };
}
/** 値が違えば null */
export async function openWithSecret(secret, box) {
  try {
    return await importDek(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: box.iv }, await kekFromSecret(secret, box.salt), box.wrapped));
  } catch {
    return null;
  }
}

export async function seal(dek, value) {
  const iv = random(12);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, dek, te.encode(JSON.stringify(value)));
  return { iv, data };
}

export async function unseal(dek, box) {
  return JSON.parse(td.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: box.iv }, dek, box.data)));
}

/* Google の画面へ行って戻る間だけ使う、鍵の受け渡し */
export async function keyToText(dek) {
  return btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.exportKey('raw', dek))));
}
export const keyFromText = (s) => importDek(Uint8Array.from(atob(s), (c) => c.charCodeAt(0)));
