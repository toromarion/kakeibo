// toromarion.github.io は他のアプリと同じオリジンを共有する。
// 保存領域の名前と Service Worker の担当範囲が、他のアプリとぶつからないことを確かめる。
// node tests/storage-names.mjs  （依存パッケージ不要）
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// IndexedDB 名は利用者のデータの置き場所。変えると端末のデータが見えなくなる。
const dbSource = readFileSync(new URL('../dist/db.js', import.meta.url), 'utf8');
assert.match(dbSource, /^const DB_NAME = "kakeibo\/data";$/m);

const ORIGIN = 'https://toromarion.github.io';
const store = new Map();
const keyOf = request => new URL(typeof request === 'string' ? request : request.url, `${ORIGIN}/kakeibo/sw.js`).href;
const openCache = name => {
  if (!store.has(name)) store.set(name, new Map());
  const entries = store.get(name);
  return {
    async addAll(list) { for (const item of list) entries.set(keyOf(item), { ok: true, body: keyOf(item) }); },
    async match(request) { return entries.get(keyOf(request)); },
    async put(request, response) { entries.set(keyOf(request), response); }
  };
};
const caches = {
  async keys() { return [...store.keys()]; },
  async open(name) { return openCache(name); },
  async delete(name) { return store.delete(name); },
  async match() { throw new Error('他のアプリのキャッシュまで探す caches.match は使わない'); }
};
const listeners = {};
const self = {
  location: { href: `${ORIGIN}/kakeibo/sw.js`, origin: ORIGIN },
  addEventListener: (type, fn) => { listeners[type] = fn; },
  skipWaiting: async () => {},
  clients: { claim: async () => {} }
};
let networkResponse = { ok: true, body: 'network', clone() { return { ...this }; } };
const fetch = async () => networkResponse;
vm.runInNewContext(readFileSync(new URL('../dist/sw.js', import.meta.url), 'utf8'), { self, caches, fetch, URL });

async function lifecycle(type) {
  let pending;
  listeners[type]({ waitUntil: promise => { pending = promise; } });
  await pending;
}

// インストール後、自分のキャッシュは "kakeibo/sw-" で始まる。
await lifecycle('install');
const ownCaches = [...store.keys()];
assert.equal(ownCaches.length, 1);
const CACHE = ownCaches[0];
assert.ok(CACHE.startsWith('kakeibo/sw-'));
assert.ok(store.get(CACHE).has(`${ORIGIN}/kakeibo/index.html`));

// 切り替え時に消すのは自分の古いキャッシュだけ。
for (const name of ['practice-app/sw-0123456789abcd', 'another-app-cache', 'kakeibo/sw-v1']) store.set(name, new Map());
await lifecycle('activate');
assert.deepEqual([...store.keys()].sort(), [CACHE, 'another-app-cache', 'practice-app/sw-0123456789abcd'].sort());

function request(url, method = 'GET') {
  let handled;
  listeners.fetch({ request: { url, method }, respondWith: promise => { handled = promise; } });
  return handled;
}

// 担当範囲（/kakeibo/）の外や、別のオリジン、GET以外は横取りしない。
assert.equal(request(`${ORIGIN}/practice-app/`), undefined);
assert.equal(request(`${ORIGIN}/practice-app/sw.js`), undefined);
assert.equal(request(`${ORIGIN}/kakeibo-other/index.html`), undefined);
assert.equal(request(`${ORIGIN}/`), undefined);
assert.equal(request('https://example.com/kakeibo/app.js'), undefined);
assert.equal(request(`${ORIGIN}/kakeibo/app.js`, 'POST'), undefined);

// 範囲内は自分のキャッシュから返す。
assert.equal((await request(`${ORIGIN}/kakeibo/app.js`)).body, `${ORIGIN}/kakeibo/app.js`);

// 失敗した応答はキャッシュに残さない。
networkResponse = { ok: false, status: 404, body: 'missing', clone() { return { ...this }; } };
assert.equal((await request(`${ORIGIN}/kakeibo/missing.png`)).status, 404);
assert.equal(store.get(CACHE).has(`${ORIGIN}/kakeibo/missing.png`), false);

// 成功した応答は自分のキャッシュに保存する（今までどおり）。
networkResponse = { ok: true, body: 'fresh', clone() { return { ...this }; } };
await request(`${ORIGIN}/kakeibo/extra.txt`);
assert.equal(store.get(CACHE).get(`${ORIGIN}/kakeibo/extra.txt`).body, 'fresh');

// オフライン時は自分のキャッシュの index.html を返す（今までどおり）。
const offline = { ...self };
vm.runInNewContext(readFileSync(new URL('../dist/sw.js', import.meta.url), 'utf8'), { self: offline, caches, fetch: async () => { throw new TypeError('offline'); }, URL });
assert.equal((await request(`${ORIGIN}/kakeibo/not-cached.html`)).body, `${ORIGIN}/kakeibo/index.html`);

console.log(`PASS: IndexedDB name, own cache prefix (${CACHE}), keeps other apps' caches, stays inside /kakeibo/, skips failed responses, offline fallback.`);
