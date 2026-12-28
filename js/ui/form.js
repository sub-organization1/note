// 第2層2：新規登録と、基本情報の編集

import { addClient, affiliations, app, client, dropDraft, emit, levelOf, liveClients, loadDraft, on, saveDraft, updateInfo } from '../store.js';
import { AGES, emptyInfo, FIELDS, GENDERS, GRADES, schoolYear, ymd } from '../model.js';
import { fold } from '../search.js';
import { button, confirm, debounce, growing, h, isEnter, plainText, segmented, sheet, toast, toggle } from './kit.js';

const ROUTES = ['本人', '保護者', '担任', '養護教諭', '医療機関'];

let serial = 0;
const field = (key, control, { label = FIELDS[key], note, required, error, id = control.id } = {}) => {
  // ボタンが並ぶ項目は、見出しをまとまりの名前として読み上げる
  const lid = id ? null : `g${++serial}`;
  return h(
    'div',
    { class: 'field', 'data-f': key, role: lid && 'group', 'aria-labelledby': lid },
    h(lid ? 'p' : 'label', { class: 'field-label', for: id || null, id: lid }, label, required && h('em', null, '必須')),
    control,
    error,
    note && h('p', { class: 'field-note' }, note),
  );
};

const textInput = (key, info, props) =>
  h('input', {
    id: `f${++serial}`,
    class: 'input',
    value: info[key],
    enterkeyhint: 'next',
    ...plainText,
    oninput: (e) => (info[key] = e.target.value),
    ...props,
  });
const longInput = (key, info, props) =>
  growing({ id: `f${++serial}`, class: 'input area', value: info[key], ...plainText, oninput: (e) => (info[key] = e.target.value), ...props });

/** 入力欄の下に候補を並べ、押すと入る */
function withSuggestions(input, info, key, list) {
  const box = h('div', { class: 'suggest', role: 'group', 'aria-label': '候補' });
  const draw = () => {
    const typed = fold(input.value.trim()).norm;
    const hit = list.filter((x) => x !== input.value && (!typed || fold(x).norm.includes(typed)));
    // 候補と同じものを選んだあとは、ほかの候補も見せて選び直せるようにする
    const shown = list.includes(input.value) ? list.filter((x) => x !== input.value) : hit;
    box.replaceChildren(
      ...shown.slice(0, 8).map((x) =>
        h(
          'button',
          {
            type: 'button',
            class: 'pick',
            onclick: () => {
              input.value = info[key] = x;
              input.dispatchEvent(new Event('input', { bubbles: true }));
            },
          },
          x,
        ),
      ),
    );
    box.hidden = !shown.length;
  };
  input.addEventListener('input', draw);
  draw();
  return h('div', null, input, box);
}

function levelPicker(info, now) {
  const box = h('div', { class: 'levels' });
  let kind = info.level?.kind ?? 'grade';
  let picked = now;
  const cell = (key, text, label, level) =>
    h(
      'button',
      {
        type: 'button',
        class: 'cell',
        'aria-pressed': String(picked === key),
        'aria-label': label,
        onclick: (e) => {
          const same = picked === key;
          picked = same ? null : key;
          info.level = same ? null : level;
          draw();
          box.querySelector(`[aria-label="${label}"]`)?.focus();
          e.stopPropagation();
          box.dispatchEvent(new Event('input', { bubbles: true }));
        },
      },
      text,
    );
  const draw = () => {
    const year = schoolYear();
    box.replaceChildren(
      ...(kind === 'grade'
        ? [
            ...[['e', '小学'], ['j', '中学'], ['h', '高校'], ['u', '大学']].map(([st, name]) =>
              h(
                'div',
                { class: 'level-row' },
                h('span', null, name),
                GRADES.filter((g) => g.stage === st).map((g) =>
                  cell(g.id, g.label.slice(1), g.long, { kind: 'grade', value: g.id, year }),
                ),
              ),
            ),
            h('div', { class: 'level-row' }, h('span'), cell('other', 'その他', '学年その他', { kind: 'grade', value: 'other', year })),
          ]
        : [h('div', { class: 'level-ages' }, AGES.map((a) => cell(`a${a.id}`, a.label, a.label, { kind: 'age', value: a.id })))]),
    );
  };
  draw();
  return h(
    'div',
    null,
    segmented({
      label: '学年か年代か',
      options: [
        ['grade', '学年'],
        ['age', '年代'],
      ],
      value: kind,
      onchange: (v) => {
        kind = v;
        draw();
      },
    }),
    box,
  );
}

const section = (title, ...kids) => h('section', { class: 'form-section' }, h('h3', null, title), kids);

/** focus に項目名を渡すと、その項目まで送った状態で開く */
export async function openForm({ id = null, onsaved, focus } = {}) {
  const key = id ?? 'new';
  const draft = await loadDraft(key).catch(() => null);
  if (!app.dek) return; // 読み込んでいる間にロックされた
  const orig = id ? structuredClone(client(id).info) : emptyInfo();
  const start = structuredClone(orig);
  // 4月に自動で進んだ学年は、今の学年を選んだ状態で見せる
  const lv = id ? levelOf(client(id)) : null;
  if (lv?.check) start.level = { kind: 'grade', value: lv.key, year: schoolYear() };
  const info = { ...structuredClone(start), ...draft };

  /** from と違う項目だけを取り出す。触っていない項目まで保存すると、別の端末での変更を巻き戻してしまう */
  const diff = (from) => Object.fromEntries(Object.entries(info).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(from[k])));
  const change = { date: ymd(), keepHistory: true };
  let done = false;
  const dirty = () => !done && Object.keys(diff(start)).length > 0;
  const keep = debounce(() => (dirty() ? saveDraft(key, diff(start)) : dropDraft(key)), 500);

  const offLocking = on('locking', () => dirty() && saveDraft(key, diff(start)));

  const nameError = h('p', { class: 'field-error', id: 'name-error', role: 'alert' });
  const name = textInput('name', info, { required: true, 'aria-describedby': 'name-error' });
  name.addEventListener('input', () => {
    nameError.textContent = '';
    name.removeAttribute('aria-invalid');
  });

  // 変更した日と履歴の残し方。直した項目のすぐ下に出す
  const changeBox =
    id &&
    h(
      'div',
      { class: 'change', hidden: true },
      h(
        'label',
        { class: 'change-date' },
        h('span', null, '変更した日'),
        h('input', {
          type: 'date',
          class: 'input',
          value: change.date,
          max: '2999-12-31',
          oninput: (e) => {
            e.stopPropagation();
            if (e.target.value) change.date = e.target.value;
          },
        }),
      ),
      toggle({
        label: '変更前の内容を履歴に残す',
        note: '誤字を直すだけのときはオフに',
        value: true,
        onchange: (v) => (change.keepHistory = v),
      }),
    );
  const touched = (k) => {
    keep();
    if (!changeBox) return;
    const changed = diff(start);
    if (k in changed) form.querySelector(`[data-f=${k}]`).append(changeBox);
    changeBox.hidden = !Object.keys(changed).length;
  };

  const routes = [...new Set([...ROUTES, ...liveClients().map((c) => c.info.route.trim()).filter((x) => x && x.length <= 12)])];
  const affiliation = textInput('affiliation', info, { placeholder: '学校名・施設名' });
  const route = textInput('route', info, { placeholder: '例：担任の先生から' });

  const save = () => {
    info.name = info.name.trim().replace(/\s+/g, ' ');
    info.kana = info.kana.trim().replace(/\s+/g, ' ');
    info.affiliation = info.affiliation.trim();
    if (!info.name) {
      nameError.textContent = '氏名を入力してください（仮の呼び名でもかまいません）';
      name.setAttribute('aria-invalid', 'true');
      name.focus();
      return;
    }
    keep.cancel();
    dropDraft(key);
    let saved = id;
    if (id) {
      const changed = updateInfo(id, diff(orig), change);
      if (changed.length) toast('基本情報を更新しました');
    } else {
      saved = addClient(info);
      toast('登録しました');
    }
    done = true;
    s.close({ value: saved });
  };

  const form = h(
    'form',
    {
      class: 'form',
      novalidate: true,
      autocomplete: 'off',
      oninput: (e) => touched(e.target.closest('[data-f]')?.dataset.f),
      onsubmit: (e) => e.preventDefault(),
      // 改行キー（「次へ」）では登録せず、次の欄へ進む
      onkeydown: (e) => {
        if (!isEnter(e) || !e.target.matches('input.input')) return;
        e.preventDefault();
        const all = [...form.querySelectorAll('input.input, textarea')];
        all[all.indexOf(e.target) + 1]?.focus();
      },
    },
    draft && h('p', { class: 'form-restored', role: 'status' }, '前回の入力途中の内容を復元しました'),
    section(
      '基本',
      h('div', { class: 'field-pair' }, field('name', name, { required: true, error: nameError }), field('kana', textInput('kana', info, { placeholder: '一覧の並び順に使います' }))),
      field('affiliation', withSuggestions(affiliation, info, 'affiliation', affiliations().map((a) => a.name)), { id: affiliation.id }),
      field('level', levelPicker(info, levelOf({ ...client(id), info })?.key ?? null)),
      field(
        'gender',
        segmented({
          label: FIELDS.gender,
          options: [...GENDERS.map((g) => [g, g]), ['', '未入力']],
          value: info.gender,
          onchange: (v) => {
            info.gender = v;
            touched('gender');
          },
        }),
      ),
    ),
    section(
      '相談',
      field('complaint', longInput('complaint', info)),
      field('route', withSuggestions(route, info, 'route', routes), { id: route.id }),
    ),
    section(
      '背景',
      field('clinical', longInput('clinical', info)),
      field('hospital', longInput('hospital', info)),
      field('medication', longInput('medication', info, { placeholder: '薬の名前・量・いつから' }), {
        note: id ? null : 'あとから変えると、変更前の内容も履歴に残ります',
      }),
      field('family', longInput('family', info)),
      field('other', longInput('other', info)),
    ),
    id &&
      section(
        '面談の状態',
        field(
          'status',
          segmented({
            label: FIELDS.status,
            options: [
              ['active', '継続中'],
              ['closed', '終結'],
            ],
            value: info.status,
            onchange: (v) => {
              info.status = v;
              touched('status');
            },
          }),
          { note: '終結にすると、学年は自動で進まなくなります' },
        ),
      ),
    button(id ? '保存' : '登録する', save, { class: 'btn btn-primary wide' }),
  );

  const cancel = async () => {
    if (dirty()) {
      const ok = await confirm({ title: '入力した内容を破棄しますか', yes: '破棄する', no: '入力に戻る', danger: true });
      if (!ok) return;
    }
    keep.cancel();
    await dropDraft(key);
    s.close({ force: true });
  };
  const s = sheet({
    title: id ? '基本情報の編集' : '新規登録',
    size: 'form',
    left: button('キャンセル', cancel, { kind: 'text' }),
    right: button(id ? '保存' : '登録', save, { kind: 'text strong' }),
    body: form,
    canClose: () => {
      if (!dirty()) return true;
      cancel();
      return false;
    },
    onclose: (v) => {
      offLocking();
      if (app.dek) emit('draft', { key });
      if (v) onsaved?.(v);
    },
  });
  if (!focus) return;
  const f = form.querySelector(`[data-f=${focus}]`);
  f.scrollIntoView({ block: 'center' });
  f.querySelector('input, textarea')?.focus({ preventScroll: true });
}
