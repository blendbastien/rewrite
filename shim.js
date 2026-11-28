/* Atelier Carte Terrestre — enveloppe qui fait tourner le module hors de Foundry.
 * Elle fournit ce que le module attend (réglages, dialogues, choix de fichier, téléchargement) et range les cartes
 * et les images sur le site : réglages dans la base de la page (découpés en morceaux), images dans ses fichiers. */
(() => {
  const MOD = "carte-terrestre-manhwa", NS = MOD + ".";
  const clone = o => o == null || typeof o !== "object" ? o : Array.isArray(o) ? o.map(clone) : Object.fromEntries(Object.entries(o).map(([k, v]) => [k, clone(v)]));
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
  const AT = window.Atelier = { errs: [], db: null, assets: null, downloads: null, names: {}, ready: false };
  window.addEventListener("error", e => AT.errs.push(String(e.message)));
  window.addEventListener("unhandledrejection", e => AT.errs.push("rej " + (e.reason?.message || e.reason)));

  /* ───────── état d'enregistrement ───────── */
  const setStatus = (t, cls = "") => { const s = document.getElementById("at-status"); if (!s) return; s.className = cls; s.innerHTML = t ? `<i></i><span>${esc(t)}</span>` : ""; };
  AT.toast = (t, ms = 3200) => { let b = document.getElementById("at-toast"); if (!b) { b = el("div"); b.id = "at-toast"; document.body.appendChild(b); } b.textContent = t; b.classList.add("on"); clearTimeout(b._t); b._t = setTimeout(() => b.classList.remove("on"), ms); };

  /* ───────── réglages : en mémoire, puis enregistrés par morceaux ─────────
   * ct/<clé> = { k, n, v, t } ; ct/<clé>/<v>/<i> = { s } (morceau de texte). On écrit la nouvelle version entière,
   * puis l'en-tête, puis on efface l'ancienne : une coupure en cours d'écriture laisse l'ancienne version intacte. */
  const store = new Map(), reg = new Map(), heads = new Map(), pend = new Map(); const CH = 60000; let busy = false, failed = false;
  const lsKey = k => "ct-atelier:" + k;
  /* hors de Claude (vrai site) : cartes et images dans le navigateur (IndexedDB) ; les images sont servies par sw.js sous _blob/<id> */
  const IDB = { db: null,
    open: () => new Promise((res, rej) => { const r = indexedDB.open("rewrite-atelier", 1); r.onupgradeneeded = () => { r.result.createObjectStore("kv"); r.result.createObjectStore("img"); }; r.onsuccess = () => res(IDB.db = r.result); r.onerror = () => rej(r.error); }),
    tx: (st, mode, fn) => new Promise((res, rej) => { const t = IDB.db.transaction(st, mode); const q = fn(t.objectStore(st)); t.oncomplete = () => res(q?.result); t.onerror = t.onabort = () => rej(t.error || new Error("stockage")); }) };
  const WHERE = () => IDB.db ? "dans ce navigateur" : "sur le site";
  async function loadAll() { if (IDB.db) { const [ks, vs] = await Promise.all([IDB.tx("kv", "readonly", o => o.getAllKeys()), IDB.tx("kv", "readonly", o => o.getAll())]); ks.forEach((k, i) => { store.set(NS + k, vs[i]); heads.set(k, { k }); }); return; } if (!AT.db) return; const snap = await AT.db.collection("ct").get(); const jobs = [];
    for (const d of snap.docs) { const h = d.data(); if (!h?.k || !h.n) continue; heads.set(h.k, h); jobs.push((async () => { const parts = await Promise.all(Array.from({ length: h.n }, (_, i) => AT.db.doc(`ct/${h.k}/${h.v}/${i}`).get())); if (parts.some(p => !p.exists)) throw new Error("Carte incomplète sur le site : " + h.k); store.set(NS + h.k, JSON.parse(parts.map(p => p.data().s).join(""))); })()); }
    await Promise.all(jobs); }
  async function writeKey(k) { if (IDB.db) { await IDB.tx("kv", "readwrite", o => o.put(clone(store.get(NS + k) ?? null), k)); heads.set(k, { k }); return; } const txt = JSON.stringify(store.get(NS + k) ?? null); const old = heads.get(k); const v = "v" + Date.now().toString(36); const n = Math.max(1, Math.ceil(txt.length / CH));
    for (let i = 0; i < n; i += 4) await Promise.all([0, 1, 2, 3].filter(j => i + j < n).map(j => AT.db.doc(`ct/${k}/${v}/${i + j}`).set({ s: txt.slice((i + j) * CH, (i + j + 1) * CH) })));
    const h = { k, n, v, t: Date.now() }; await AT.db.doc(`ct/${k}`).set(h); heads.set(k, h);
    if (old?.v && old.v !== v) for (let i = 0; i < old.n; i++) AT.db.doc(`ct/${k}/${old.v}/${i}`).delete().catch(() => {}); }
  async function pump() { if (busy || !(AT.db || IDB.db)) return; busy = true;
    while (pend.size) { const k = pend.keys().next().value; pend.delete(k); setStatus("Enregistrement…", "busy"); try { await writeKey(k); failed = false; } catch (e) { failed = true; pend.set(k, 1); AT.errs.push("save " + k + ": " + (e?.code || e?.message || e)); setStatus("Enregistrement impossible, nouvel essai…", "bad"); await new Promise(r => setTimeout(r, 4000)); } }
    busy = false; if (!failed) setStatus("Enregistré " + WHERE(), "ok"); }
  const timers = new Map();
  function schedule(k) { if (AT.viewer) return; /* visiteur : rien n'est écrit */ if (!(AT.db || IDB.db)) { setStatus("Rien n'est gardé : exporte avant de fermer", "bad"); return; } setStatus("Modifications en attente…", "busy"); clearTimeout(timers.get(k)); timers.set(k, setTimeout(() => { timers.delete(k); pend.set(k, 1); pump(); }, 1200)); }
  AT.pending = () => !!(timers.size || pend.size || busy);
  AT.flush = async () => { for (const [k, t] of timers) { clearTimeout(t); pend.set(k, 1); } timers.clear(); await pump(); };

  const settings = {
    register(m, k, o) { reg.set(m + "." + k, o); },
    get(m, k) { const key = m + "." + k; const o = reg.get(key); if (!o) throw new Error("Réglage inconnu : " + key); if (o.scope === "user" || o.scope === "client") { try { const v = localStorage.getItem(lsKey(k)); if (v != null) return JSON.parse(v); } catch (e) { /* stockage du navigateur indisponible */ } return o.default; } return store.has(key) ? store.get(key) : o.default; },
    async set(m, k, v) { const key = m + "." + k; const o = reg.get(key); if (o?.scope === "user" || o?.scope === "client") { try { localStorage.setItem(lsKey(k), JSON.stringify(v)); } catch (e) { /* idem */ } o.onChange?.(v); return v; } store.set(key, clone(v)); if (m === MOD) schedule(k); o?.onChange?.(v); return v; },
  };

  /* ───────── dialogues (confirm, prompt) ───────── */
  function dialog(o, buttons) { return new Promise(res => { const w = o.window || {}; const back = el("div", "at-back"); const box = el("form", "at-dlg application " + (o.classes || []).join(" ")); box.style.width = Math.min(o.position?.width || 420, window.innerWidth - 24) + "px";
    box.innerHTML = `<header><i class="${esc(w.icon || "fa-solid fa-circle-question")}"></i><b>${esc(w.title || "")}</b><a class="x" data-x><i class="fa-solid fa-xmark"></i></a></header><section class="window-content">${o.content || ""}</section><footer>${buttons.map((b, i) => `<button type="button" data-i="${i}" class="${b.default ? "main" : ""}">${b.icon ? `<i class="${esc(b.icon)}"></i>` : ""}${esc(b.label)}</button>`).join("")}</footer>`;
    const done = v => { back.remove(); document.removeEventListener("keydown", onKey, true); res(v); }; const onKey = e => { if (e.key === "Escape") { e.stopPropagation(); done(null); } };
    box.addEventListener("submit", e => e.preventDefault()); box.addEventListener("click", async e => { if (e.target.closest("[data-x]")) return done(null); const b = e.target.closest("footer button"); if (!b) return; const B = buttons[+b.dataset.i]; try { done(B.callback ? await B.callback(e, b, { element: box }) : B.action); } catch (er) { AT.toast(er?.message || String(er)); } });
    back.addEventListener("pointerdown", e => { if (e.target === back) done(null); }); document.addEventListener("keydown", onKey, true); back.appendChild(box); document.body.appendChild(back); box.querySelector("input:not([type=hidden]), select, textarea")?.focus(); }); }
  const DialogV2 = {
    prompt: o => dialog(o, [{ action: "ok", label: o.ok?.label || "Valider", icon: o.ok?.icon, default: true, callback: o.ok?.callback || ((ev, btn) => Object.fromEntries(new FormData(btn.form))) }]),
    confirm: o => dialog(o, [{ action: "yes", label: o.yes?.label || "Oui", icon: o.yes?.icon, default: true, callback: async (...a) => (await o.yes?.callback?.(...a)) ?? true }, { action: "no", label: o.no?.label || "Non", icon: o.no?.icon, callback: async (...a) => (await o.no?.callback?.(...a)) ?? false }]),
    wait: o => dialog(o, (o.buttons || []).map(b => ({ ...b }))),
  };

  /* ───────── images : bibliothèque du site ───────── */
  const IMG_OK = /^image\//; const tmpUrls = new Map();
  AT.upload = async file => { if (IDB.db) { const id = foundry.utils.randomID(20); const name = (file.name || "").replace(/\.[a-z0-9]+$/i, ""); await IDB.tx("img", "readwrite", o => o.put({ blob: file, name, type: file.type, size: file.size, t: Date.now() }, id)); AT.names[id] = name; return "_blob/" + id; } if (AT.assets) { const r = await AT.assets.upload(file); const url = "/_blob/" + r.id; if (file.name) { AT.names[r.id] = file.name.replace(/\.[a-z0-9]+$/i, ""); try { localStorage.setItem(lsKey("names"), JSON.stringify(AT.names)); } catch (e) { /* idem */ } } return url; } const u = URL.createObjectURL(file); tmpUrls.set(u, file.name); return u; };
  AT.images = async () => { if (IDB.db) { const [ks, vs] = await Promise.all([IDB.tx("img", "readonly", o => o.getAllKeys()), IDB.tx("img", "readonly", o => o.getAll())]); const tot = vs.reduce((t, v) => t + (v.size || 0), 0); return ks.map((k, i) => ({ id: k, url: "_blob/" + k, name: vs[i].name || "", size: vs[i].size, t: vs[i].t, usage: { bytes: tot } })).filter(a => !/^Peinture /.test(a.name)).sort((a, b) => b.t - a.t); } if (!AT.assets) return [...tmpUrls.keys()].map(u => ({ url: u, name: tmpUrls.get(u), size: 0 })); const r = await AT.assets.list(); return (r.assets || []).filter(a => IMG_OK.test(a.contentType)).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).map(a => ({ id: a.id, url: "/_blob/" + a.id, name: AT.names[a.id] || "", size: a.sizeBytes, usage: r.usage })); };
  AT.forget = url => { const id = String(url).split("_blob/")[1]; if (id && IDB.db) IDB.tx("img", "readwrite", o => o.delete(id)).catch(() => {}); };
  AT.nameOf = url => AT.names[String(url).split("_blob/")[1]] || tmpUrls.get(url) || "";
  function library(cb, title = "Bibliothèque d'images") { const back = el("div", "at-back"); const box = el("div", "at-dlg at-lib"); box.style.width = Math.min(760, window.innerWidth - 24) + "px";
    box.innerHTML = `<header><i class="fa-solid fa-images"></i><b>${esc(title)}</b><a class="x" data-x><i class="fa-solid fa-xmark"></i></a></header><section class="window-content"><div class="at-libtop"><label class="at-up"><i class="fa-solid fa-upload"></i> Ajouter des images<input type="file" id="at-lib-file" accept="image/*" multiple hidden></label><span class="at-libinfo"></span></div><div class="at-grid"></div></section>`;
    const grid = box.querySelector(".at-grid"), info = box.querySelector(".at-libinfo"); const close = () => back.remove();
    const draw = async () => { let L = []; try { L = await AT.images(); } catch (e) { info.textContent = "Bibliothèque illisible pour l'instant."; } const mb = L[0]?.usage?.bytes ? ` · ${(L[0].usage.bytes / 1048576).toFixed(1)} Mo utilisés` : "";
      info.textContent = L.length ? `${L.length} image${L.length > 1 ? "s" : ""}${mb}${AT.assets || IDB.db ? "" : " · non gardées (stockage indisponible)"}` : "Aucune image pour l'instant : ajoute tes assets, ils serviront pour toutes tes cartes.";
      grid.innerHTML = ""; for (const a of L) { const t = el("a", "at-tile"); const im = el("img"); im.src = a.url; im.loading = "lazy"; im.alt = ""; const s = el("span"); s.textContent = a.name || "Image"; t.append(im, s); t.addEventListener("click", () => { close(); cb(a.url); }); grid.appendChild(t); } };
    box.querySelector("#at-lib-file").addEventListener("change", async e => { const files = [...e.target.files].filter(f => IMG_OK.test(f.type)); if (!files.length) return; let n = 0, last = null; for (const f of files) { info.textContent = `Envoi ${++n} / ${files.length}…`; try { if (f.size > 20 * 1048576) { AT.toast(`« ${f.name} » dépasse 20 Mo : image ignorée.`); continue; } last = await AT.upload(f); } catch (er) { AT.toast(`« ${f.name} » n'a pas pu être envoyée.`); AT.errs.push("upload " + (er?.code || er?.message || er)); } } if (files.length === 1 && last) { close(); return cb(last); } draw(); });
    box.addEventListener("click", e => { if (e.target.closest("[data-x]")) close(); }); back.addEventListener("pointerdown", e => { if (e.target === back) close(); }); back.appendChild(box); document.body.appendChild(back); draw(); }
  class FilePicker { constructor(o = {}) { this.o = o; }
    browse() { if (this.o.type === "folder") return this.o.callback?.("bibliotheque"); library(u => this.o.callback?.(u), this.o.type === "image" ? "Choisir une image" : "Choisir un fichier"); return this; }
    static async browse() { return { files: (await AT.images()).map(a => a.url), dirs: [] }; }
    static async upload(src, dir, file) { return { path: await AT.upload(file) }; }
    static async createDirectory() { return true; } }

  /* ───────── téléchargement ───────── */
  async function saveDataToFile(data, type, filename) { const blob = data instanceof Blob ? data : new Blob([data], { type: type || "application/octet-stream" }); if (AT.standalone) { const u = URL.createObjectURL(blob); const a = el("a"); a.href = u; a.download = filename; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 30000); return; }
    if (!AT.downloads) { AT.toast("Le téléchargement n'est pas disponible dans cette vue : ouvre la page elle-même."); return; } try { await AT.downloads.save({ filename, data: blob }); } catch (e) { if (e?.code !== "declined" && e?.code !== "dismissed") AT.toast("Le fichier n'a pas pu être enregistré."); AT.errs.push("download " + (e?.code || e?.message || e)); } }

  /* ───────── faux Foundry ───────── */
  const Hooks = window.Hooks = { _h: {}, on(n, f) { (this._h[n] ||= []).push(f); }, once(n, f) { this.on(n, f); }, callAll(n, ...a) { for (const f of this._h[n] || []) { try { f(...a); } catch (e) { AT.errs.push(n + ": " + (e?.stack || e)); } } }, call(n, ...a) { this.callAll(n, ...a); } };
  class ApplicationV2 { constructor(o = {}) { this.options = { ...(this.constructor.DEFAULT_OPTIONS || {}), ...o }; this.id = this.options.id; this.rendered = false; }
    async render() { if (!this.element) { const e = el("div", "application " + (this.options.classes || []).join(" ")); e.id = this.id; document.body.appendChild(e); this.element = e; foundry.applications.instances.set(this.id, this); this._replaceHTML(await this._renderHTML(), e); this.rendered = true; await this._onFirstRender?.(); await this._onRender?.(); } return this; }
    async close() { if (AT.onClose) AT.onClose(); else { AT.toast("L'éditeur reste ouvert : ferme l'onglet pour quitter."); this.hubOpen?.(); } return this; } }
  window.foundry = { applications: { api: { ApplicationV2, DialogV2 }, apps: { FilePicker: { implementation: FilePicker } }, ux: { TextEditor: { implementation: { enrichHTML: async s => s, getDragEventData: () => ({}) } } }, instances: new Map() }, utils: { deepClone: clone, randomID: (n = 16) => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join(""), saveDataToFile, mergeObject: Object.assign } };
  const GROUPS = [{ id: "exemple", name: "Groupe d'exemple", color: "#ffd36b", members: [] }];
  window.MANHWA = { apiVersion: 2, gmGroups: { list: () => GROUPS, ofUser: () => [] } };
  const mods = new Map([[MOD, { id: MOD, active: true, version: "atelier" }]]);
  window.game = { user: { isGM: true, id: "atelier", name: "Atelier", getFlag: () => null }, users: { activeGM: { id: "atelier" }, get: () => null, contents: [], filter: () => [], find: () => null, map: () => [] }, socket: { emit() {}, on() {} }, modules: { get: k => mods.get(k) || null }, settings, i18n: { localize: s => s }, world: { id: "atelier" }, ready: true };
  window.ui = { notifications: { info: m => AT.toast(m), warn: m => AT.toast(m), error: m => AT.toast(m) }, controls: { render() {} } }; window.CONFIG = {}; window.canvas = null;

  /* ───────── démarrage ───────── */
  AT.boot = async (opts = {}) => { const load = document.getElementById("at-load"); const say = t => { const p = load?.querySelector("p"); if (p) p.textContent = t; };
    try { AT.names = JSON.parse(localStorage.getItem(lsKey("names")) || "{}"); } catch (e) { AT.names = {}; }
    const use = async n => { try { return window.claude?.use ? await window.claude.use(n) : null; } catch (e) { return null; } };
    AT.standalone = !window.claude?.use; AT.viewer = !!opts.viewer; /* visiteur : les cartes publiées, en mémoire, sans toucher au stockage de ce navigateur */
    if (AT.viewer) { IDB.db = null; AT.db = null; }
    else if (AT.standalone) { say("Ouverture du stockage de ce navigateur…");
      try { await IDB.open(); try { navigator.storage?.persist?.(); } catch (e) { /* facultatif */ }
        if ("serviceWorker" in navigator) { await navigator.serviceWorker.register("sw.js"); await navigator.serviceWorker.ready; if (!navigator.serviceWorker.controller) await Promise.race([new Promise(r => navigator.serviceWorker.addEventListener("controllerchange", r, { once: true })), new Promise(r => setTimeout(r, 3000))]); } else AT.errs.push("images : ce navigateur ne sait pas les servir");
        for (const a of await AT.images()) AT.names[a.id] = a.name; }
      catch (e) { AT.errs.push("idb " + (e?.message || e)); IDB.db = null; } }
    else { say("Connexion au stockage du site…"); [AT.db, AT.assets, AT.downloads] = await Promise.all([use("db"), use("assets"), use("downloads")]); }
    if (AT.viewer) setStatus("");
    else if (AT.db || IDB.db) { say("Chargement de tes cartes…"); try { await Promise.race([loadAll(), new Promise((_, rej) => setTimeout(() => rej(new Error("Le stockage ne répond pas.")), 20000))]); setStatus("Cartes chargées", "ok"); } catch (e) { AT.errs.push("load " + (e?.code || e?.message || e)); AT.db = null; IDB.db = null; store.clear(); setStatus("Cartes illisibles : rien ne sera écrasé, recharge la page", "bad"); } }
    else setStatus("Rien n'est gardé : exporte avant de fermer", "bad");
    say(AT.viewer ? "Ouverture des cartes…" : "Ouverture de l'éditeur…"); const B = opts.bundle ? await import(opts.bundle) : null; /* vrai site : le module est regroupé en un seul fichier */ if (!B) await import("./mod/scripts/main.js"); AT.site = B?.site || null; Hooks.callAll("init"); Hooks.callAll("setup"); Hooks.callAll("ready");
    if (AT.viewer) { await B.site.loadPublished(opts.viewer); game.user.isGM = false; }
    const { TerraApp } = B || await import("./mod/scripts/view.js"); const app = AT.app = TerraApp.instance(); await app.render(true); if (AT.viewer) app.el?.classList.add("viewer");
    if (opts.seedEos && !AT.viewer && !heads.size) { try { const D = B?.data || await import("./mod/scripts/data.js"); if (!Object.keys(D.atlas().maps).length) { say("Préparation de la carte d'Eos…"); const I = B?.importers || await import("./mod/scripts/importers.js"); await I.importEos(D.saveAtlas, D.saveFeats); app.refreshAtlas?.(); } } catch (e) { AT.errs.push("eos " + (e?.message || e)); } }
    load?.remove(); AT.ready = true;
    window.addEventListener("beforeunload", e => { if (AT.viewer) return; if (pend.size || busy || timers.size) { AT.flush(); e.preventDefault(); e.returnValue = ""; } }); };
})();
