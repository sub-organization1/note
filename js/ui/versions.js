// 前の版を見て、戻す

import { app, clearVersions, findRecord, on, restoreVersion } from '../store.js';
import { firstLine, stamp } from '../model.js';
import { KEEP_DAYS, KEEP_MAX, missing } from '../versions.js';
import { button, confirm, h, icon, marked, sheet, toast } from './kit.js';

export function openVersions(id, rid) {
  const box = h('div', { class: 'stack' });
  const now = () => (app.dek ? findRecord(id, rid) : null);

  const draw = () => {
    const r = now();
    if (!r) return;
    const list = (r.vers ?? []).filter((v) => v.body !== r.body);
    box.replaceChildren(
      h('p', { class: 'note' }, `日を改めて書き直したときや、まとまった文章が消えたときに、その直前の内容を自動で残しています（${KEEP_DAYS / 365}年間・新しい順に${KEEP_MAX}件まで）。`),
      list.length
        ? h('div', { class: 'vers' }, list.map((v) => row(r, v)))
        : h('div', { class: 'empty' }, h('h2', null, 'まだ前の版はありません')),
      list.length ? button('前の版をすべて消す', clear, { kind: 'text danger' }) : '',
    );
  };

  function row(r, v) {
    const lost = missing(v.body, r.body).filter((x) => x.hit).map((x) => x.t).join('');
    const n = lost.replace(/\s/g, '').length;
    return h(
      'button',
      { type: 'button', class: 'ver', onclick: () => show(v) },
      h('span', { class: 'ver-main' }, h('b', null, stamp(v.at)), h('span', { class: 'ver-text' }, n ? firstLine(lost) : firstLine(v.body))),
      h('small', null, n ? `今はない文\n${n}文字` : '今の記録に\nすべてあります'),
      icon('next'),
    );
  }

  function show(v) {
    const r = now();
    if (!r) return;
    const segs = missing(v.body, r.body);
    const one = sheet({
      title: `${stamp(v.at)} の版`,
      size: 'form',
      body: h(
        'div',
        { class: 'stack' },
        segs.some((x) => x.hit) ? h('p', { class: 'note' }, '色の付いた文は、今の記録にはありません。必要な所だけを選んでコピーすることもできます。') : '',
        h('div', { class: 'ver-body' }, marked(segs)),
        button(
          'この版に戻す',
          () => {
            const before = now()?.body;
            if (before === undefined) return;
            restoreVersion(id, rid, v.body);
            one.close();
            s.close();
            toast('前の版に戻しました', { action: '取り消す', run: () => app.dek && restoreVersion(id, rid, before) });
          },
          { kind: 'primary', class: 'btn btn-primary wide' },
        ),
      ),
    });
  }

  async function clear() {
    const ok = await confirm({
      title: '前の版をすべて消しますか',
      message: '今の記録は変わりません。ほかの人のことを書いてしまったときなど、残しておきたくない内容があるときに使います。消した版は元に戻せません。',
      yes: 'すべて消す',
      danger: true,
    });
    if (ok && now()) clearVersions(id, rid);
  }

  draw();
  const off = on('data', draw);
  const s = sheet({ title: '前の版', size: 'form', body: box, onclose: off });
}
