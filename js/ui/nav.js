// 画面の移動。URL に入れるのは無作為な ID だけで、氏名などは入れない。

const stack = [];
let direction = 'none';
let here = ''; // 今見せている画面の場所
let edit = false;

export function parse(hash) {
  if (hash === undefined) hash = here = location.hash;
  const [, a, id, b, rid] = hash.split('/');
  if (a !== 'c' || !id) return { name: 'home' };
  if (b === 'info') return { name: 'client', id, pane: 'info' };
  if (b === 'r' && rid) return { name: 'client', id, pane: 'record', rid };
  if (b === 'read') return { name: 'client', id, pane: 'read', rid };
  return { name: 'client', id, pane: null };
}

/** toEdit は、記録を「読む」状態ではなく「書く」状態で開くとき */
export function go(hash, { replace = false, toEdit = false } = {}) {
  direction = replace ? 'none' : 'push';
  edit = toEdit;
  if (replace) history.replaceState(null, '', hash);
  else {
    stack.push(location.hash || '#/');
    history.pushState(null, '', hash);
  }
  // その場で画面を切り替える。タップの処理の中で済ませないと、iOS では入力欄にフォーカスできない
  dispatchEvent(new HashChangeEvent('hashchange'));
}

/** 1つ前が戻り先と同じなら履歴を戻り、違えば置き換える（どこから開いても戻るボタンが正しく働く） */
export function back(hash) {
  direction = 'pop';
  if (stack.at(-1) === hash) {
    stack.pop();
    ours = true;
    history.back();
  } else {
    history.replaceState(null, '', hash);
    dispatchEvent(new HashChangeEvent('hashchange'));
  }
}

/* 画面の端からのスワイプや、ブラウザの「戻る」。手前にシートが開いていれば、画面は動かさずにシートを閉じる */
let ours = false; // back() が自分で戻ったとき
let hold = () => false;
export const beforeBrowserBack = (fn) => (hold = fn);
addEventListener('popstate', () => {
  if (ours) {
    ours = false;
    return;
  }
  if (hold()) history.pushState(null, '', here || '#/');
  else if (stack.at(-1) === (location.hash || '#/')) stack.pop();
});

export function takeDirection() {
  const d = direction;
  direction = 'none';
  return d;
}
export function takeEdit() {
  const e = edit;
  edit = false;
  return e;
}
