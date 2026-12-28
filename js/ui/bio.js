// 指紋・顔認証の登録と取りやめ

import { app, bioInfo, checkPasscode, disableBio, enableBio } from '../store.js';
import { available, forget, register, verify } from '../passkey.js';
import { button, confirm, h, icon, sheet, toast } from './kit.js';

export async function bioState() {
  const info = await bioInfo();
  return { on: !!info, can: !!info || (await available()) };
}

const said = (e) =>
  ({
    NotAllowedError: '取りやめたか、時間切れになりました。もう一度お試しください。',
    AbortError: '取りやめました。もう一度お試しください。',
  })[e.name] ?? `登録できませんでした（${e.message}）`;

/** 登録の案内。終わったら（やめたときも）onend を呼ぶ */
export function openBio({ onend = () => {} } = {}) {
  const box = h('div', { class: 'stack' });
  const error = h('p', { class: 'field-error', role: 'alert' });
  const s = sheet({ title: '指紋・顔で開く', body: box, onclose: onend });

  /** ボタンを1つ置いて、押されたら run。押した直後に端末の確認画面を出す決まりなので、段ごとに分ける */
  const step = (kids, label, run) => {
    error.textContent = '';
    const go = button(
      label,
      async () => {
        error.textContent = '';
        go.disabled = true;
        try {
          await run();
        } catch (e) {
          error.textContent = said(e);
        }
        go.disabled = false;
      },
      { kind: 'primary', class: 'btn btn-primary wide' },
    );
    box.replaceChildren(...kids, error, go);
    go.focus();
  };
  const mark = () => h('div', { class: 'bio-mark' }, icon('finger'));
  const point = (...text) => h('li', null, ...text);

  const pass = () => {
    const input = h('input', { type: 'password', class: 'input', 'aria-label': '今のパスコード', autocomplete: 'current-password', placeholder: '今のパスコード' });
    box.replaceChildren(
      h(
        'form',
        {
          class: 'stack',
          onsubmit: async (e) => {
            e.preventDefault();
            if (await checkPasscode(input.value)) return intro();
            error.textContent = 'パスコードが違います';
            input.select();
          },
        },
        h('p', { class: 'note' }, 'まず、今のパスコードを確認します。'),
        input,
        error,
        h('button', { type: 'submit', class: 'btn btn-primary wide' }, '次へ'),
      ),
    );
    input.focus();
  };

  const intro = () =>
    step(
      [
        mark(),
        h('p', null, '次から、パスコードの代わりに指紋（または顔）で開けます。パスコードも、これまでどおり使えます。'),
        h(
          'ul',
          { class: 'dots-list note' },
          point('この端末に登録してある指紋・顔なら、だれのものでも開きます。家族の指紋などが登録されていないか、確かめてください。'),
          point('端末の画面ロックの番号でも開けるようになります。'),
          point('指紋や顔の情報は端末の外へ出ません。アプリにも渡りません。開けるための鍵は、端末のパスワード管理（Google パスワードマネージャーや iCloud キーチェーン）に「相談ノート」の名前で保存されます。'),
        ),
      ],
      '登録する',
      async () => {
        const key = await register();
        if (key) check(key);
        else error.textContent = 'この端末は、指紋で安全に開ける仕組みに対応していません。パスコードで使ってください。';
      },
    );

  const check = (key) =>
    step([mark(), h('p', null, '登録できました。最後に、同じ指紋（または顔）で開けるかを確かめます。')], '確かめる', async () => {
      const secret = await verify(key);
      if (!app.dek) return; // 確かめている間にロックされた
      if (!secret) {
        forget(key);
        error.textContent = 'この端末は、指紋で安全に開ける仕組みに対応していません。パスコードで使ってください。';
        return;
      }
      const old = await bioInfo();
      await enableBio(key, secret);
      if (old) forget(old);
      s.close();
      toast('次から、指紋・顔で開けます');
    });

  pass();
}

export async function closeBio() {
  const ok = await confirm({ title: '指紋・顔で開くのをやめますか', message: '次からは、パスコードだけで開きます。', yes: 'やめる' });
  if (!ok) return;
  const old = await bioInfo();
  await disableBio();
  if (old) forget(old);
  toast('パスコードだけで開くようにしました');
}
