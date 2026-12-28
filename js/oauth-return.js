// Google のログイン画面から戻ってくる場所。受け取ったトークンをアプリ本体へ渡して、すぐ戻る。
(() => {
  const params = new URLSearchParams(location.hash.slice(1) || location.search.slice(1));
  history.replaceState(null, '', location.pathname); // トークンを履歴に残さない

  let asked = null;
  try {
    asked = JSON.parse(localStorage.getItem('sn.oauth'));
  } catch {
    /* 下で「渡せなかった」として扱う */
  }
  localStorage.removeItem('sn.oauth');

  if (!asked || asked.until < Date.now() || params.get('state') !== asked.state) {
    document.getElementById('message').hidden = false;
    return;
  }
  const token = params.get('access_token');
  const scopes = (params.get('scope') ?? '').split(' ');
  const result =
    token && scopes.includes('https://www.googleapis.com/auth/drive.file')
      ? { token, until: Date.now() + Number(params.get('expires_in') || 3600) * 1000 }
      : { error: token ? 'scope' : params.get('error') || 'unknown', silent: asked.silent };
  sessionStorage.setItem('sn.result', JSON.stringify(result));
  location.replace(asked.back);
})();
