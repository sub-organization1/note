// IndexedDB の薄い包み。iOS ではアプリが裏に回ると接続が切れることがあるので、切れていたら開き直す。

let name = 'soudan-note';
let conn = null;

export function useDatabase(n) {
  name = n;
  conn = null;
}

function open() {
  conn ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(name, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('kv');
      req.result.createObjectStore('clients', { keyPath: 'id' });
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        conn = null;
      };
      db.onclose = () => (conn = null);
      resolve(db);
    };
    req.onerror = () => {
      conn = null;
      reject(req.error);
    };
  });
  return conn;
}

async function run(store, mode, fn) {
  const attempt = async () => {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const req = fn(tx.objectStore(store));
      tx.oncomplete = () => resolve(req?.result);
      tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('保存領域の処理が中断されました'));
    });
  };
  try {
    return await attempt();
  } catch (e) {
    if (e?.name === 'QuotaExceededError') throw e;
    conn = null;
    return attempt();
  }
}

export const get = (store, key) => run(store, 'readonly', (s) => s.get(key));
export const all = (store) => run(store, 'readonly', (s) => s.getAll());
export const put = (store, value, key) => run(store, 'readwrite', (s) => s.put(value, key));
export const del = (store, key) => run(store, 'readwrite', (s) => s.delete(key));

export async function wipe() {
  await run('kv', 'readwrite', (s) => s.clear());
  await run('clients', 'readwrite', (s) => s.clear());
}
