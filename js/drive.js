// Google ドライブとのやり取り。通信はすべてここを通る。
// 使う権限は drive.file だけなので、アプリが作ったファイル以外には触れない。

export class AuthError extends Error {}
export class OfflineError extends Error {}
export class DriveError extends Error {
  constructor(status, reason) {
    super(`ドライブの応答エラー（${status}${reason ? ` ${reason}` : ''}）`);
    this.status = status;
    this.reason = reason;
  }
}

export const FOLDER = 'application/vnd.google-apps.folder';
const TEXT = 'text/plain; charset=UTF-8';
const JSON_TYPE = 'application/json; charset=UTF-8';
const FILE_FIELDS = 'id,name,md5Checksum,parents,appProperties,trashed';

const quote = (s) => `'${String(s).replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export class Drive {
  /** getToken は今使えるトークンを返す関数。なければ null */
  constructor({ getToken, base = 'https://www.googleapis.com', fetch: f = (...a) => fetch(...a), retryDelay = 800 }) {
    this.getToken = getToken;
    this.base = base;
    this.fetch = f;
    this.retryDelay = retryDelay;
  }

  async request(path, { method = 'GET', query = {}, headers = {}, body } = {}) {
    const url = `${this.base}${path}?${new URLSearchParams(query)}`;
    for (let attempt = 0; ; attempt++) {
      const token = this.getToken();
      if (!token) throw new AuthError('ログインが必要です');
      let res;
      try {
        res = await this.fetch(url, {
          method,
          headers: { Authorization: `Bearer ${token}`, ...headers },
          body,
          cache: 'no-store',
          referrerPolicy: 'no-referrer',
          signal: AbortSignal.timeout(45000),
        });
      } catch {
        throw new OfflineError('通信できません');
      }
      if (res.ok) return res;
      if (res.status === 401) throw new AuthError('ログインの有効期限が切れました');
      const reason = (await res.json().catch(() => null))?.error?.errors?.[0]?.reason ?? '';
      const busy = res.status === 429 || res.status >= 500 || /rateLimit/i.test(reason);
      if (!busy || attempt >= 3) throw new DriveError(res.status, reason);
      await wait(this.retryDelay * 2 ** attempt * (0.75 + Math.random() / 2));
    }
  }

  async list(q) {
    const files = [];
    let pageToken;
    do {
      const query = {
        q: `${q} and trashed=false`,
        fields: `nextPageToken,files(${FILE_FIELDS})`,
        pageSize: '1000',
        spaces: 'drive',
      };
      if (pageToken) query.pageToken = pageToken;
      const page = await (await this.request('/drive/v3/files', { query })).json();
      files.push(...page.files);
      pageToken = page.nextPageToken;
    } while (pageToken);
    return files;
  }

  children(folderId) {
    return this.list(`${quote(folderId)} in parents`);
  }

  /** アプリ専用の目印（appProperties）で探す。名前や置き場所を変えられていても見つかる */
  tagged(tags) {
    return this.list(
      Object.entries(tags)
        .map(([k, v]) => `appProperties has { key=${quote(k)} and value=${quote(v)} }`)
        .join(' and '),
    );
  }

  async createFolder(name, parent, tags) {
    const res = await this.request('/drive/v3/files', {
      method: 'POST',
      query: { fields: FILE_FIELDS },
      headers: { 'Content-Type': JSON_TYPE },
      body: JSON.stringify({ name, mimeType: FOLDER, parents: [parent], appProperties: tags }),
    });
    return res.json();
  }

  async #upload(method, path, meta, content, type, query = {}) {
    const boundary = `sn${crypto.getRandomValues(new Uint32Array(3)).join('')}`;
    const body =
      `--${boundary}\r\nContent-Type: ${JSON_TYPE}\r\n\r\n${JSON.stringify(meta)}\r\n` +
      `--${boundary}\r\nContent-Type: ${type}\r\n\r\n${content}\r\n--${boundary}--`;
    const res = await this.request(path, {
      method,
      query: { uploadType: 'multipart', fields: FILE_FIELDS, ...query },
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body,
    });
    return res.json();
  }

  createText(name, parent, text, tags) {
    // 先頭の BOM は、Windows のメモ帳などでも文字化けさせないため
    const meta = { name, parents: [parent], mimeType: 'text/plain', appProperties: tags };
    return this.#upload('POST', '/upload/drive/v3/files', meta, `\ufeff${text}`, TEXT);
  }
  updateText(id, name, text, tags) {
    return this.#upload('PATCH', `/upload/drive/v3/files/${id}`, { name, appProperties: tags }, `\ufeff${text}`, TEXT);
  }
  createJson(name, parent, text, tags) {
    const meta = { name, parents: [parent], mimeType: 'application/json', appProperties: tags };
    return this.#upload('POST', '/upload/drive/v3/files', meta, text, JSON_TYPE);
  }
  updateJson(id, text) {
    return this.#upload('PATCH', `/upload/drive/v3/files/${id}`, {}, text, JSON_TYPE);
  }

  async patch(id, meta, { addParents, removeParents } = {}) {
    const query = { fields: FILE_FIELDS };
    if (addParents) query.addParents = addParents;
    if (removeParents) query.removeParents = removeParents;
    const res = await this.request(`/drive/v3/files/${id}`, {
      method: 'PATCH',
      query,
      headers: { 'Content-Type': JSON_TYPE },
      body: JSON.stringify(meta),
    });
    return res.json();
  }

  /** 完全には消さず、ドライブのゴミ箱へ移す（30日間は本人が元に戻せる） */
  async trash(id) {
    try {
      await this.patch(id, { trashed: true });
    } catch (e) {
      if (!(e instanceof DriveError && e.status === 404)) throw e;
    }
  }

  async head(id) {
    return (await this.request(`/drive/v3/files/${id}`, { query: { fields: FILE_FIELDS } })).json();
  }

  async readText(id) {
    return (await this.request(`/drive/v3/files/${id}`, { query: { alt: 'media' } })).text();
  }

  async whoami() {
    const res = await this.request('/drive/v3/about', { query: { fields: 'user(permissionId,emailAddress)' } });
    const { user } = await res.json();
    return { id: user.permissionId, email: user.emailAddress ?? '' };
  }
}
