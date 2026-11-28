/* RE:WRITE — sert les images de l'éditeur de cartes, gardées dans le navigateur, sous l'adresse _blob/<identifiant>. */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
const open = () => new Promise((res, rej) => { const r = indexedDB.open("rewrite-atelier", 1); r.onupgradeneeded = () => { r.result.createObjectStore("kv"); r.result.createObjectStore("img"); }; r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const get = async id => { const db = await open(); return new Promise((res, rej) => { const q = db.transaction("img", "readonly").objectStore("img").get(id); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); };
self.addEventListener("fetch", e => { const u = new URL(e.request.url); if (u.origin !== location.origin) return; const i = u.pathname.indexOf("/_blob/"); if (i < 0) return;
  e.respondWith(get(decodeURIComponent(u.pathname.slice(i + 7))).then(r => r ? new Response(r.blob, { headers: { "Content-Type": r.type || "application/octet-stream", "Cache-Control": "no-store" } }) : new Response("", { status: 404 })).catch(() => new Response("", { status: 500 }))); });
