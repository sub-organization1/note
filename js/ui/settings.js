// 第2層3：設定

import {
  app, changePasscode, checkPasscode, client, emit, eraseClient, eraseRecord, importClients, on, pendingCount, PREF_DEFAULTS,
  prefs, restoreClient, restoreRecord, setPref, setShared, syncStore, trashItems, wipeDevice,
} from '../store.js';
import { DAY, firstLine, sessions, slashDate, TRASH_DAYS } from '../model.js';
import { unpack } from '../sync.js';
import { button, confirm, debounce, growing, h, icon, plainText, segmented, sheet, toast, toggle } from './kit.js';
import { shownName } from './bits.js';
import { describeSync } from './syncchip.js';
import { passcodeMaker } from './lock.js';
import { bioState, closeBio, openBio } from './bio.js';

const COLORS = { seiji: '青磁', ai: '藍', wakatake: '若竹', fuji: '藤', sakura: '桜', kaki: '柿', yamabuki: '山吹', sumi: '墨' };
const LOOK_KEYS = ['accent', 'appearance', 'font', 'size', 'leading'];

const TEMPLATES = {
  '様子・見立て': '【様子】\n\n【話したこと】\n\n【見立て】\n\n【次回まで】\n',
  SOAP: '【S：本人の言葉】\n\n【O：観察したこと】\n\n【A：見立て】\n\n【P：方針】\n',
};

const group = (title, ...kids) => h('section', { class: 'set' }, h('h3', null, title), h('div', { class: 'set-box' }, kids));
const line = (label, control, note) =>
  h('div', { class: 'set-line' }, h('div', { class: 'set-label' }, label, note && h('small', null, note)), control);
const act = (label, run, { danger, note, ic = 'next' } = {}) =>
  h(
    'button',
    { type: 'button', class: danger ? 'set-line set-act danger' : 'set-line set-act', onclick: run },
    h('span', { class: 'set-label' }, label, note && h('small', null, note)),
    icon(ic),
  );
const choose = (label, key, options) =>
  line(
    label,
    h(
      'span',
      { class: 'select' },
      h(
        'select',
        { 'aria-label': label, onchange: (e) => setPref(key, Number(e.target.value)) },
        options.map(([v, text]) => h('option', { value: v, selected: prefs[key] === v }, text)),
      ),
      icon('down'),
    ),
  );

export function openSettings() {
  const offs = [];
  const box = h('div', { class: 'settings' });

  const look = () => {
    const pickColor = h(
      'div',
      { class: 'colors', role: 'radiogroup', 'aria-label': 'テーマカラー' },
      Object.entries(COLORS).map(([k, name]) =>
        h(
          'button',
          {
            type: 'button',
            role: 'radio',
            class: 'color',
            'aria-checked': String(prefs.accent === k),
            onclick: (e) => {
              setPref('accent', k);
              for (const b of pickColor.children) b.setAttribute('aria-checked', String(b === e.currentTarget));
            },
          },
          h('i', { 'data-accent': k, 'data-mode': document.documentElement.dataset.mode }, icon('check')),
          h('span', null, name),
        ),
      ),
    );
    const size = h('input', {
      type: 'range',
      min: 1,
      max: 5,
      step: 1,
      value: prefs.size,
      'aria-label': '文字の大きさ',
      oninput: (e) => setPref('size', Number(e.target.value)),
    });
    return h(
      'div',
      null,
      h(
        'div',
        { class: 'sample', 'aria-hidden': 'true' },
        h('p', { class: 'sample-date' }, '12月21日（月）', h('span', null, '第12回')),
        h('p', null, '来室時から表情がやわらかい。先週の行事のことを自分から話しはじめ、「思ったより楽しかった」と笑顔を見せた。'),
        h('span', { class: 'btn btn-primary' }, '記録を書く'),
      ),
      group(
        '見た目',
        line('テーマカラー', pickColor),
        line(
          '明るさ',
          segmented({
            label: '明るさ',
            options: [
              ['auto', '端末に合わせる'],
              ['light', '明るい'],
              ['dark', '暗い'],
            ],
            value: prefs.appearance,
            onchange: (v) => setPref('appearance', v),
          }),
        ),
        line(
          '書体',
          segmented({
            label: '書体',
            options: [
              ['gothic', 'ゴシック'],
              ['mincho', '明朝'],
              // Android には丸ゴシックの書体が入っていないので、選んでも変わらない
              !/Android/.test(navigator.userAgent) && ['maru', '丸ゴシック'],
            ].filter(Boolean),
            value: prefs.font,
            onchange: (v) => setPref('font', v),
          }),
        ),
        line('文字の大きさ', h('div', { class: 'range' }, h('span', { class: 'aa-s' }, 'あ'), size, h('span', { class: 'aa-l' }, 'あ'))),
        line(
          '行の間隔',
          segmented({
            label: '行の間隔',
            options: [
              ['normal', '標準'],
              ['wide', 'ゆったり'],
            ],
            value: prefs.leading,
            onchange: (v) => setPref('leading', v),
          }),
        ),
        LOOK_KEYS.some((k) => prefs[k] !== PREF_DEFAULTS[k]) &&
          act('見た目を初期設定に戻す', () => {
            for (const k of LOOK_KEYS) setPref(k, PREF_DEFAULTS[k]);
            draw();
          }, { ic: 'history' }),
      ),
    );
  };

  const writing = () => {
    const save = debounce(() => setShared({ template: area.value }), 600);
    const area = growing({
      class: 'input area',
      value: app.shared.template,
      placeholder: 'ここに書いた文が、新しい記録にはじめから入ります',
      ...plainText,
      'aria-label': '記録のひな形',
      oninput: save,
    });
    offs.push(() => {
      if (app.dek && app.shared.template !== area.value) setShared({ template: area.value });
      save.cancel();
    });
    return group(
      '記録',
      h(
        'div',
        { class: 'set-line col' },
        h('div', { class: 'set-label' }, '記録のひな形', h('small', null, '新しい記録を書くときに、はじめから入る見出しなど')),
        area,
        h(
          'div',
          { class: 'suggest' },
          Object.entries(TEMPLATES).map(([name, text]) =>
            h(
              'button',
              {
                type: 'button',
                class: 'pick',
                onclick: async () => {
                  if (area.value.trim() && !Object.values(TEMPLATES).includes(area.value)) {
                    if (!(await confirm({ title: '今のひな形と入れ替えますか', yes: '入れ替える' }))) return;
                  }
                  area.value = text;
                  area.dispatchEvent(new Event('input', { bubbles: true }));
                },
              },
              name,
            ),
          ),
        ),
      ),
      toggle({
        label: '4月に学年を自動で進める',
        note: '小6→中1のように学校が変わるときは、確認の印が付きます',
        value: app.shared.autoGrade,
        onchange: (v) => setShared({ autoGrade: v }),
      }),
    );
  };

  let bio = null;
  const readBio = async () => {
    bio = await bioState();
    if (app.dek) draw(['locking']);
  };
  const bioLine = () =>
    bio?.can
      ? toggle({
          label: '指紋・顔で開く',
          note: 'パスコードも、これまでどおり使えます',
          value: bio.on,
          onchange: (v) => (v ? openBio({ onend: readBio }) : closeBio().then(readBio)),
        })
      : line('指紋・顔で開く', h('span', { class: 'value' }, bio ? '使えません' : ''), bio && 'Android は Chrome、iPad・iPhone は iOS 18 以降で使えます');

  const locking = () =>
    group(
      'ロック',
      choose('操作しないとき', 'idleLock', [
        [1, '1分でロック'],
        [3, '3分でロック'],
        [5, '5分でロック'],
        [15, '15分でロック'],
        [30, '30分でロック'],
      ]),
      choose('アプリを離れたとき', 'awayLock', [
        [0, 'すぐロック'],
        [1, '1分でロック'],
        [5, '5分でロック'],
      ]),
      bioLine(),
      act('パスコードを変える', openPasscode),
      h('p', { class: 'set-line note' }, 'パスコードは、のぞき見を防ぐためのものです。端末本体を開けられる人は、Googleドライブから記録を読めます。本体の画面ロックも必ず使ってください。'),
    );

  const drive = () => {
    const d = describeSync();
    if (app.demo) return group('Googleドライブ', h('p', { class: 'set-line note' }, d.long));
    const root = app.places?.root;
    return group(
      'Googleドライブ',
      line('保存先', h('span', { class: 'value' }, app.account?.email ?? '未接続')),
      h('div', { class: 'set-line col' }, h('p', { class: 'status-line', 'data-tone': d.tone }, icon(d.ic), h('b', null, d.text)), h('p', { class: 'note pre' }, d.long)),
      app.sync.state === 'auth'
        ? act(app.account ? 'ドライブに再接続する' : 'ドライブに接続する', () => emit('login', {}), { ic: 'sync' })
        : app.sync.state === 'account'
          ? act('正しいアカウントでログインし直す', () => emit('login', { choose: true }), { ic: 'sync' })
          : act('今すぐ同期', () => emit('syncNow', {}), { ic: 'sync' }),
      root &&
        h(
          'a',
          { class: 'set-line set-act', href: `https://drive.google.com/drive/folders/${root}`, target: '_blank', rel: 'noopener noreferrer' },
          h('span', { class: 'set-label' }, 'ドライブで記録を開く'),
          icon('next'),
        ),
      root &&
        act(
          '読むためのファイルを作り直す',
          async () => {
            await syncStore.resetMirrors();
            emit('syncNow', {});
            toast('作り直しています。人数が多いと数分かかります');
          },
          { note: 'ドライブ側のファイルを消したり動かしたりしてしまったとき', ic: 'history' },
        ),
    );
  };

  const data = () => {
    const n = trashItems().length;
    const file = h('input', { type: 'file', accept: '.json,application/json', multiple: true, class: 'file', tabindex: '-1', 'aria-hidden': 'true', onchange: () => restore(file) });
    return group(
      'データ',
      act('ゴミ箱', openTrash, { note: n ? `${n}件` : '空です' }),
      act('ドライブの控えから復元', () => file.click(), {
        note: '「_アプリ用データ」からダウンロードした .json を読み込みます。ログイン設定を作り直したときなどに',
      }),
      file,
      act('この端末のデータを消す', wipe, { danger: true, ic: 'trash', note: 'ドライブの記録は消えません' }),
    );
  };

  const about = () =>
    group(
      'このアプリについて',
      h(
        'div',
        { class: 'set-line col note' },
        h('p', null, '記録は、この端末とあなたのGoogleドライブの間だけでやり取りします。アプリを作った人やAIに記録を送る仕組みは入っていません。'),
        h('p', null, 'アプリのプログラムは、作った人が配信しています。書き換えれば理屈の上では記録を読めてしまうため、更新のたびに内容をお知らせし、変更の履歴を公開しています。'),
        h('p', null, 'このアプリが触れるのは、ドライブの中でこのアプリが作ったファイルだけです。'),
        h('p', null, 'ドライブのファイルは、アプリがなくても読めるように暗号化していません。Googleアカウントの2段階認証を必ず有効にし、フォルダを共有しないでください。'),
      ),
      line('版', h('span', { class: 'value' }, window.SN_VERSION)),
    );

  const parts = { look, writing, locking, drive, data, about };
  const slots = Object.fromEntries(Object.keys(parts).map((k) => [k, h('div')]));
  const draw = (only = Object.keys(parts)) => {
    for (const k of only) slots[k].replaceChildren(parts[k]());
  };
  draw();
  readBio();
  box.append(...Object.values(slots));
  // 色見本も、明るい・暗いの切り替えについてくるようにする
  offs.push(
    on('prefs', () => {
      for (const i of box.querySelectorAll('.color i')) i.dataset.mode = document.documentElement.dataset.mode;
    }),
  );
  offs.push(on('sync', () => app.dek && draw(['drive'])));
  offs.push(on('data', () => app.dek && draw(['data'])));
  offs.push(on('locking', () => offs.splice(0).forEach((f) => f())));

  sheet({ title: '設定', size: 'form', body: box, onclose: () => offs.splice(0).forEach((f) => f()) });
}

/* ───────── パスコードの変更 ───────── */

function openPasscode() {
  const box = h('div', { class: 'stack' });
  let maker;
  const s = sheet({ title: 'パスコードを変える', body: box, onclose: () => maker?.end() });
  const error = h('p', { class: 'field-error', role: 'alert' });
  const input = h('input', { type: 'password', class: 'input', 'aria-label': '今のパスコード', autocomplete: 'current-password', placeholder: '今のパスコード' });
  box.append(
    h(
      'form',
      {
        class: 'stack',
        onsubmit: async (e) => {
          e.preventDefault();
          if (!(await checkPasscode(input.value))) {
            error.textContent = 'パスコードが違います';
            input.select();
            return;
          }
          maker = passcodeMaker({
            heading: '新しいパスコード',
            ondone: async (v, kind) => {
              await changePasscode(v, kind);
              s.close();
              toast('パスコードを変えました');
            },
          });
          box.replaceChildren(maker.el);
        },
      },
      h('p', { class: 'note' }, 'まず、今のパスコードを確認します。パスコードは端末ごとに別々です。'),
      input,
      error,
      h('button', { type: 'submit', class: 'btn btn-primary wide' }, '次へ'),
    ),
  );
  input.focus();
}

/* ───────── ゴミ箱 ───────── */

function openTrash() {
  const box = h('div', { class: 'stack' });
  const draw = () => {
    if (!app.dek) return;
    const items = trashItems();
    box.replaceChildren(
      h('p', { class: 'note' }, `捨ててから${TRASH_DAYS}日で、中身が自動的に消えます。`),
      items.length
        ? h(
            'ul',
            { class: 'trash' },
            items.map((x) => {
              const left = Math.max(1, TRASH_DAYS - Math.floor((Date.now() - x.at) / DAY));
              const n = x.kind === 'client' ? sessions(x.client).length : 0;
              const what = x.kind === 'client' ? `${shownName(x.client)}さん` : `${shownName(x.client)}さんの記録　${slashDate(x.rec.date)}`;
              return h(
                'li',
                null,
                h('div', null, h('b', null, what), h('p', null, x.kind === 'client' ? `記録${n}件` : firstLine(x.rec.body).slice(0, 40) || '本文なし'), h('small', null, `あと${left}日`)),
                button('元に戻す', () => {
                  if (x.kind === 'client') restoreClient(x.id);
                  else restoreRecord(x.id, x.rid);
                  toast('元に戻しました');
                }),
                button(
                  '完全に削除',
                  async () => {
                    const ok = await confirm({
                      title: `${what}を完全に削除しますか`,
                      message: `アプリからは元に戻せなくなります。${n ? `記録${n}件も消えます。` : ''}ドライブに置いた読むためのファイルは、ドライブのゴミ箱に最長30日残ります。`,
                      yes: '完全に削除',
                      danger: true,
                    });
                    if (!ok || !client(x.id)) return;
                    if (x.kind === 'client') eraseClient(x.id);
                    else eraseRecord(x.id, x.rid);
                  },
                  { kind: 'text danger' },
                ),
              );
            }),
          )
        : h('div', { class: 'empty' }, h('h2', null, 'ゴミ箱は空です')),
    );
  };
  draw();
  const off = on('data', draw);
  sheet({ title: 'ゴミ箱', size: 'form', body: box, onclose: off });
}

/* ───────── 復元と消去 ───────── */

async function restore(input) {
  const files = [...input.files];
  input.value = '';
  const good = [];
  const bad = [];
  for (const f of files) {
    try {
      good.push(unpack(await f.text()));
    } catch {
      bad.push(f.name);
    }
  }
  if (!good.length) {
    toast('読み込める控えがありませんでした。「_アプリ用データ」の中の .json を選んでください');
    return;
  }
  const ok = await confirm({
    title: `${good.length}人分を読み込みますか`,
    message: `すでに同じ対象者がいるときは、新しい方の内容に合わせます。${bad.length ? `\n${bad.length}個のファイルは対象外なので飛ばします。` : ''}`,
    yes: '読み込む',
  });
  if (!ok) return;
  importClients(good);
  toast(`${good.length}人分を読み込みました。ダウンロードした .json は、端末のダウンロードフォルダから削除してください`, { keep: 9000 });
}

async function wipe() {
  const n = app.demo ? 0 : pendingCount();
  const ok = await confirm({
    title: 'この端末のデータを消しますか',
    message: n
      ? `まだドライブに送っていない変更が ${n}人分 あり、それは失われます。先に同期することをおすすめします。`
      : 'ドライブの記録は残ります。もう一度使うときは、接続し直すと読み込まれます。',
    yes: 'この端末から消す',
    danger: true,
  });
  if (!ok) return;
  await wipeDevice();
  location.replace(location.href.split('#')[0]);
}
