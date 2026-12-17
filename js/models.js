/*
 * VFX Studio - the OBJ models and textures that model layers draw.
 *
 * An effect only names its models (effect.models: { name, obj, tex }, where obj / tex are keys of the data here).
 * The data itself - OBJ text and PNG data URLs - lives in this store, kept in the browser (IndexedDB) so it survives
 * reloads, and travels in saved .vfx.json files as "modelData". In game the same files sit in the mod's resources:
 * assets/lotmcraft/vfx_models/<name>.obj and assets/lotmcraft/textures/vfx_models/<name>.png.
 */
(function (root) {
  'use strict';
  const VFX = root.VFX || (root.VFX = {});

  const DB = 'vfx-studio-models', STORE = 'blobs';
  const data = new Map(); // key -> OBJ text or PNG data URL
  const meshes = new Map(); // key -> parsed mesh
  let db = null;

  /** A short content hash (FNV-1a, 2 × 32 bits) - the same file always gets the same key. */
  function keyOf(text) {
    let h1 = 0x811c9dc5, h2 = 0x01000193 ^ text.length;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 0x01000193);
      h2 = Math.imul(h2 ^ c, 0x5bd1e995);
    }
    return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
  }

  function open() {
    return new Promise((resolve) => {
      if (!root.indexedDB) { resolve(null); return; }
      let req;
      try { req = root.indexedDB.open(DB, 1); } catch (e) { resolve(null); return; }
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    });
  }

  /** Loads everything kept in the browser; calls [done] when the data is there (or storage is unavailable). */
  async function init(done) {
    db = await open();
    if (db) {
      await new Promise((resolve) => {
        const tx = db.transaction(STORE, 'readonly');
        const req = tx.objectStore(STORE).openCursor();
        req.onsuccess = () => {
          const cur = req.result;
          if (!cur) { resolve(); return; }
          if (!data.has(cur.key)) data.set(cur.key, cur.value);
          cur.continue();
        };
        req.onerror = () => resolve();
      });
    }
    if (done) done();
  }

  /** Keeps [text] (OBJ text or a PNG data URL) and returns its key. */
  function put(text) {
    const s = String(text);
    const key = keyOf(s);
    if (!data.has(key)) {
      data.set(key, s);
      if (db) {
        try { db.transaction(STORE, 'readwrite').objectStore(STORE).put(s, key); } catch (e) { /* storage full or blocked */ }
      }
    }
    return key;
  }

  const get = (key) => (key ? data.get(key) : undefined);
  const has = (key) => !!key && data.has(key);

  /** The parsed mesh for an OBJ key, or null if that data is not here. */
  function mesh(key) {
    if (!key || !data.has(key)) return null;
    let m = meshes.get(key);
    if (!m) {
      m = VFX.parseObj(data.get(key));
      meshes.set(key, m);
    }
    return m;
  }

  /** The data an effect's models need, to save with it ({ key: data }). */
  function bundle(effect) {
    const out = {};
    (effect.models || []).forEach((m) => {
      [m.obj, m.tex].forEach((k) => { if (has(k)) out[k] = data.get(k); });
    });
    return out;
  }

  /** Takes in the "modelData" of an opened file. */
  function absorb(map) {
    if (!map || typeof map !== 'object') return;
    Object.values(map).forEach((v) => { if (typeof v === 'string') put(v); });
  }

  VFX.modelStore = { init, put, get, has, mesh, bundle, absorb, keyOf };
})(typeof window !== 'undefined' ? window : globalThis);
