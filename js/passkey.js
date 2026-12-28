// 指紋・顔認証。端末のパスキーの仕組み（WebAuthn の PRF 拡張）を使う。
// 端末が本人を確かめたときだけ返してくる32バイトの秘密の値で、記録の鍵を開ける。
// 指紋や顔の情報はアプリには渡らない。見た目だけの確認ではないので、画面を細工しても開かない。
// Android は Chrome と Google パスワードマネージャー、iPhone・iPad は iOS 18 以降が対応している。

const random = (n) => crypto.getRandomValues(new Uint8Array(n));
const prf = (salt) => ({ prf: { eval: { first: salt } } });
const secretOf = (cred) => {
  const v = cred.getClientExtensionResults().prf?.results?.first;
  return v ? new Uint8Array(v) : null;
};

let asking = null;
let endedAt = 0;
/** 端末の確認画面が出ている間と、閉じた直後。このときの「画面が隠れた・戻った」は、離席として扱わない */
export const busy = () => !!asking || Date.now() - endedAt < 1500;

async function ask(run) {
  asking?.abort();
  const stop = (asking = new AbortController());
  try {
    return await run(stop.signal);
  } finally {
    if (asking === stop) asking = null;
    endedAt = Date.now();
  }
}
export const cancel = () => asking?.abort();

export async function available() {
  const P = window.PublicKeyCredential;
  if (!P?.isUserVerifyingPlatformAuthenticatorAvailable || !navigator.credentials) return false;
  const can = await P.getClientCapabilities?.().catch(() => null);
  if (can?.['extension:prf'] === false) return false;
  return P.isUserVerifyingPlatformAuthenticatorAvailable().catch(() => false);
}

/** 新しく登録する。対応していない端末なら null */
export async function register() {
  const salt = random(32);
  const cred = await ask((signal) =>
    navigator.credentials.create({
      signal,
      publicKey: {
        rp: { name: '相談ノート' },
        user: { id: random(16), name: '相談ノート', displayName: '相談ノート（この端末のロック解除）' },
        challenge: random(32),
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 },
          { type: 'public-key', alg: -257 },
        ],
        authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
        timeout: 120000,
        extensions: prf(salt),
      },
    }),
  );
  const got = cred.getClientExtensionResults().prf;
  const key = { id: new Uint8Array(cred.rawId), salt };
  if (got?.enabled || got?.results?.first) return key;
  forget(key);
  return null;
}

/** 指紋・顔を確かめ、秘密の値を受け取る。取りやめたときは例外になる */
export async function verify({ id, salt }) {
  const cred = await ask((signal) =>
    navigator.credentials.get({
      signal,
      publicKey: {
        challenge: random(32),
        allowCredentials: [{ type: 'public-key', id, transports: ['internal'] }],
        userVerification: 'required',
        timeout: 120000,
        extensions: prf(salt),
      },
    }),
  );
  return secretOf(cred);
}

/** 使わなくなったことを、端末のパスワード管理に伝える（対応している端末だけ） */
export function forget({ id }) {
  const credentialId = btoa(String.fromCharCode(...id)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
  window.PublicKeyCredential?.signalUnknownCredential?.({ rpId: location.hostname, credentialId })?.catch(() => {});
}
