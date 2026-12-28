// オフラインでもアプリを開けるようにする。自分のサイトのファイルだけを扱い、ドライブとの通信には関わらない。

// 版の番号。version.js と必ず同じにする（このファイルの中身が変わることで、端末が新しい版に気づく）
const VERSION = '1.1.1';
const CACHE = `soudan-note-${VERSION}`;
const FILES = [
  './', 'index.html', 'oauth.html', 'config.js', 'version.js', 'manifest.webmanifest',
  'css/theme.css', 'css/app.css', 'css/oauth.css',
  'js/main.js', 'js/auth.js', 'js/crypto.js', 'js/db.js', 'js/demo.js', 'js/drive.js', 'js/model.js',
  'js/oauth-return.js', 'js/passkey.js', 'js/search.js', 'js/store.js', 'js/sync.js', 'js/versions.js',
  'js/ui/bio.js', 'js/ui/bits.js', 'js/ui/client.js', 'js/ui/editor.js', 'js/ui/form.js', 'js/ui/home.js', 'js/ui/kit.js',
  'js/ui/lock.js', 'js/ui/nav.js', 'js/ui/plan.js', 'js/ui/reader.js', 'js/ui/settings.js', 'js/ui/syncchip.js',
  'js/ui/versions.js',
  'icons/icon.svg', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(
    (async () => {
      for (const k of await caches.keys()) if (k.startsWith('soudan-note-') && k !== CACHE) await caches.delete(k);
      await self.clients.claim();
    })(),
  );
});
self.addEventListener('message', (e) => {
  if (e.data === 'update') self.skipWaiting();
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(async (c) => (await c.match(url.origin + url.pathname)) ?? fetch(e.request)));
});
