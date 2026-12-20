/*
 * VFX Studio - the editor: layer list, inspector, preview settings, timeline, dialogs, undo, autosave.
 */
(function () {
  'use strict';
  const M = VFX.model, C = VFX.compiler, X = VFX.expr, TEMPLATES = VFX.templates, CAM = VFX.camera;
  const DEG = Math.PI / 180;
  const STORE = 'vfx-studio.autosave.v1', PREFS = 'vfx-studio.prefs.v1', LIBRARY = 'vfx-studio.library.v1';
  const $ = (id) => document.getElementById(id);

  /** Element builder: el('div', { class, text, onclick, ... }, ...children). */
  function el(tag, props, ...kids) {
    const n = document.createElement(tag);
    let value;
    if (props) {
      for (const [k, v] of Object.entries(props)) {
        if (v === undefined || v === null || v === false) continue;
        if (k === 'value') value = v;
        else if (k === 'class') n.className = v;
        else if (k === 'text') n.textContent = v;
        else if (k === 'html') n.innerHTML = v;
        else if (k === 'style') n.style.cssText = v;
        else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
        else if (k in n && typeof v !== 'string') n[k] = v;
        else n.setAttribute(k, v === true ? '' : v);
      }
    }
    for (const kid of kids.flat(3)) {
      if (kid === null || kid === undefined || kid === false) continue;
      n.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    if (value !== undefined) n.value = value;
    return n;
  }

  // ------------------------------------------------------------------------------------------------------------
  // state

  const S = {
    effect: null, sel: null, tab: 'layer', solo: null,
    comp: null, prev: null,
    t: 0, playing: true, speed: 1, loop: true, last: 0, scrubbing: false,
    seed: 137,
    scene: {
      entity: true, yaw: 0, pitch: 0, height: 1.8, bg: 'night', grid: true, ground: true, sky: '#203048', end: [0, 1.5, 8],
      motion: 'still', motionSpeed: 1, blips: false,
    },
    previewOpen: true, tracksOpen: true, folds: {},
    dragging: false, clip: null, prevT: -1, events: [], lastPos: [0, 0, 0],
    fps: 0, frames: 0, fpsTime: 0, runtimeError: null,
    // cutscene: looking through its camera, and the selected camera key (index in cutscene.keys)
    cineView: false, selKey: -1,
  };
  const H = { undo: [], redo: [], last: null, timer: 0 };
  let vp = null, T = null;
  const cv = new VFX.Canvas();

  const errKey = (where, id, key) => `${where}|${id}|${key}`;
  const cur = () => (S.effect.layers.find((l) => l.id === S.sel) || null);
  const followsEntity = (e) => e.follow && !e.directional;
  const isCut = () => !!(S.effect && S.effect.cutscene && S.effect.cutscene.enabled);
  /** The yaw the cutscene is played with in the preview (the stand-in's facing), if its path turns with it. */
  const playYaw = () => (isCut() && S.effect.cutscene.turnWithYaw ? S.scene.yaw : 0);
  /** The cutscene camera at tick t (world space of the preview), or null. */
  function cineShot(t) {
    if (!isCut()) return null;
    const cs = S.effect.cutscene;
    return CAM.turn(CAM.sample(CAM.prepare(cs.keys), Math.max(0, Math.min(S.effect.duration, t)), cs.lookAt, cs.smooth), playYaw());
  }

  function recompile() {
    S.comp = C.compile(S.effect);
    if (S.solo && S.effect.layers.some((l) => l.id === S.solo)) {
      const copy = JSON.parse(JSON.stringify(S.effect));
      copy.layers.forEach((l) => { l.enabled = l.id === S.solo; });
      S.prev = C.compile(copy);
    } else {
      S.solo = null;
      S.prev = S.comp;
    }
  }

  function errorMap() {
    const m = new Map();
    (S.comp ? S.comp.errors : []).forEach((e) => {
      const k = errKey(e.where, e.id, e.key);
      if (!m.has(k)) m.set(k, e.msg);
    });
    return m;
  }

  // ------------------------------------------------------------------------------------------------------------
  // history + storage

  const snapshot = () => JSON.stringify(S.effect);

  function commitNow() {
    clearTimeout(H.timer);
    H.timer = 0;
    const now = snapshot();
    if (now === H.last) return;
    if (H.last !== null) {
      H.undo.push(H.last);
      if (H.undo.length > 200) H.undo.shift();
    }
    H.redo = [];
    H.last = now;
    autosave();
    refreshLight();
  }
  function commitSoon() {
    clearTimeout(H.timer);
    H.timer = setTimeout(commitNow, 450);
  }
  function undo() {
    commitNow();
    if (!H.undo.length) return;
    H.redo.push(H.last);
    H.last = H.undo.pop();
    restore(H.last);
  }
  function redo() {
    commitNow();
    if (!H.redo.length) return;
    H.undo.push(H.last);
    H.last = H.redo.pop();
    restore(H.last);
  }
  function restore(json) {
    S.effect = M.normalize(JSON.parse(json));
    if (!S.effect.layers.some((l) => l.id === S.sel)) S.sel = S.effect.layers[0] ? S.effect.layers[0].id : null;
    recompile();
    renderAll();
    autosave();
  }
  function autosave() {
    try { localStorage.setItem(STORE, snapshot()); } catch (e) { /* storage full or blocked */ }
  }
  function savePrefs() {
    try {
      localStorage.setItem(PREFS, JSON.stringify({ scene: S.scene, speed: S.speed, loop: S.loop, previewOpen: S.previewOpen, seed: S.seed, tracksOpen: S.tracksOpen, folds: S.folds }));
    } catch (e) { /* ignore */ }
  }
  function loadPrefs() {
    try {
      const p = JSON.parse(localStorage.getItem(PREFS) || 'null');
      if (!p) return;
      Object.assign(S.scene, p.scene || {});
      if (p.speed) S.speed = p.speed;
      if (typeof p.loop === 'boolean') S.loop = p.loop;
      if (typeof p.previewOpen === 'boolean') S.previewOpen = p.previewOpen;
      if (Number.isFinite(p.seed)) S.seed = p.seed;
      if (typeof p.tracksOpen === 'boolean') S.tracksOpen = p.tracksOpen;
      if (p.folds && typeof p.folds === 'object') S.folds = p.folds;
    } catch (e) { /* ignore */ }
  }

  /** Replaces the whole effect (template, open, import). Undo brings the old one back. */
  function loadEffect(e, msg) {
    commitNow();
    S.effect = M.normalize(e);
    S.sel = S.effect.layers[0] ? S.effect.layers[0].id : null;
    S.solo = null;
    S.t = 0;
    S.playing = true;
    S.cineView = false;
    S.selKey = -1;
    recompile();
    renderAll();
    commitNow();
    fitView();
    if (msg) toast(msg);
  }

  /** After typing in a field: keep the inspector (and focus) as it is. */
  function edited() {
    recompile();
    markErrors();
    renderLayers();
    renderProblems();
    refreshLight();
    if (T) T.renderTracks();
    commitSoon();
  }
  /** After a structural change: rebuild everything. */
  function changed() {
    recompile();
    renderAll();
    commitNow();
  }

  // ------------------------------------------------------------------------------------------------------------
  // rendering the panels

  function renderAll() {
    $('effectName').value = S.effect.name;
    renderLayers();
    renderInspector();
    renderPreview();
    renderProblems();
    refreshLight();
    if (T) T.renderTracks();
  }

  function refreshLight() {
    const cls = M.className(S.effect);
    const cp = $('classPreview');
    if (cp) cp.textContent = `${cls} · ${M.constName(S.effect)} = ${S.effect.idNumber}`;
    $('btnUndo').disabled = !H.undo.length && !H.timer;
    $('btnRedo').disabled = !H.redo.length;
    document.title = `${S.effect.name} - VFX Studio`;
    $('scrub').max = String(timeEnd());
  }

  const timedLayer = (l) => String(l.tStart).trim() !== '0' || String(l.tLength || '').trim() !== '';
  function shortRepeat(r) {
    const v = Number(String(r).trim());
    return Number.isFinite(v) ? String(v) : 'n';
  }

  function renderLayers() {
    const ul = $('layerList');
    ul.textContent = '';
    const errLayers = new Set((S.comp ? S.comp.errors : []).filter((e) => e.where === 'layer').map((e) => e.id));
    if (!S.effect.layers.length) {
      ul.append(el('li', { class: 'empty', text: 'No layers yet. Click "+ Add" to add a shape, or start from a template with New….' }));
    }
    S.effect.layers.forEach((l) => {
      const def = M.TYPES[l.type];
      const ink = l.blend === 'blend';
      const li = el('li', {
        class: [l.id === S.sel ? 'selected' : '', l.enabled ? '' : 'disabled', S.solo === l.id ? 'soloed' : ''].join(' '),
        draggable: 'true', title: def.label + (l.note ? ' - ' + l.note : ''),
      },
      el('button', {
        class: 'lbtn', title: l.enabled ? 'Turn off' : 'Turn on', text: l.enabled ? '◉' : '○',
        onclick: (ev) => { ev.stopPropagation(); l.enabled = !l.enabled; changed(); },
      }),
      el('span', { class: 'licon', text: def.icon }),
      el('span', { class: 'lname', text: l.name || def.label }),
      String(l.repeat).trim() !== '1' ? el('span', { class: 'badge rep', text: '×' + shortRepeat(l.repeat), title: 'Repeat: ' + l.repeat }) : null,
      timedLayer(l) ? el('span', { class: 'badge tiny', text: '⏱', title: `Timed: from t ${l.tStart}${String(l.tLength).trim() ? ' for ' + l.tLength : ''}` }) : null,
      l.mirror ? el('span', { class: 'badge tiny', text: '⇋', title: 'Mirrored' }) : null,
      l.xray ? el('span', { class: 'badge tiny xr', text: '◎', title: 'Shows through blocks' }) : null,
      errLayers.has(l.id) ? el('span', { class: 'errdot', title: 'This layer has problems' }) : null,
      el('span', {
        class: 'badge ' + (ink ? 'blend' : 'add'), text: ink ? 'INK' : 'LIGHT',
        title: (ink ? 'Ink: normal blending, can darken' : 'Light: additive, glows') + ' - click to switch',
        onclick: (ev) => { ev.stopPropagation(); l.blend = ink ? 'add' : 'blend'; changed(); },
      }),
      el('button', {
        class: 'lbtn' + (S.solo === l.id ? ' on' : ''), text: 'S', title: 'Solo: preview only this layer',
        onclick: (ev) => { ev.stopPropagation(); toggleSolo(l.id); },
      }));
      li.addEventListener('click', () => select(l.id));
      li.addEventListener('contextmenu', (ev) => { ev.preventDefault(); select(l.id); layerMenu(ev, l); });
      li.addEventListener('dragstart', (ev) => { ev.dataTransfer.setData('text/plain', l.id); ev.dataTransfer.effectAllowed = 'move'; });
      li.addEventListener('dragover', (ev) => {
        ev.preventDefault();
        const r = li.getBoundingClientRect();
        const below = ev.clientY > r.top + r.height / 2;
        li.classList.toggle('drop-above', !below);
        li.classList.toggle('drop-below', below);
      });
      li.addEventListener('dragleave', () => li.classList.remove('drop-above', 'drop-below'));
      li.addEventListener('drop', (ev) => {
        ev.preventDefault();
        const below = li.classList.contains('drop-below');
        li.classList.remove('drop-above', 'drop-below');
        moveLayer(ev.dataTransfer.getData('text/plain'), l.id, below);
      });
      ul.append(li);
    });
  }

  function select(id) {
    S.sel = id;
    S.tab = 'layer';
    renderLayers();
    renderInspector();
    if (T) T.renderTracks();
  }
  function toggleSolo(id) {
    S.solo = S.solo === id ? null : id;
    recompile();
    renderLayers();
    if (S.tab === 'layer') renderInspector();
  }
  function moveLayer(id, targetId, below) {
    if (!id || id === targetId) return;
    const ls = S.effect.layers;
    const from = ls.findIndex((l) => l.id === id);
    if (from < 0) return;
    const [l] = ls.splice(from, 1);
    let to = ls.findIndex((x) => x.id === targetId);
    if (to < 0) to = ls.length; else if (below) to++;
    ls.splice(to, 0, l);
    changed();
  }
  function moveBy(l, d) {
    const ls = S.effect.layers, i = ls.indexOf(l), j = i + d;
    if (i < 0 || j < 0 || j >= ls.length) return;
    ls.splice(i, 1);
    ls.splice(j, 0, l);
    changed();
  }
  function uniqueName(base) {
    const names = new Set(S.effect.layers.map((l) => l.name));
    if (!names.has(base)) return base;
    for (let k = 2; ; k++) if (!names.has(`${base} ${k}`)) return `${base} ${k}`;
  }
  function addLayer(type, overrides) {
    const l = M.newLayer(type, overrides);
    // a model layer starts on the newest model
    M.TYPES[type].props.forEach((p) => {
      if (p.kind === 'model' && !l[p.key] && S.effect.models.length) l[p.key] = S.effect.models[S.effect.models.length - 1].name;
    });
    const pal = S.effect.palette;
    if (!pal.some((p) => p.name === l.color)) l.color = pal[0] ? pal[0].name : '#ffffff';
    ['color2', 'color3', 'colorTo', 'color2To', 'color3To'].forEach((k) => { if (l[k] && !pal.some((p) => p.name === l[k])) l[k] = ''; });
    l.name = uniqueName(l.name);
    const idx = S.effect.layers.findIndex((x) => x.id === S.sel);
    S.effect.layers.splice(idx < 0 ? S.effect.layers.length : idx + 1, 0, l);
    S.sel = l.id;
    S.tab = 'layer';
    changed();
  }
  function duplicateLayer(l) {
    if (!l) return;
    const copy = Object.assign(JSON.parse(JSON.stringify(l)), { id: M.uid(), name: uniqueName(l.name + ' copy') });
    S.effect.layers.splice(S.effect.layers.indexOf(l) + 1, 0, copy);
    S.sel = copy.id;
    changed();
  }
  function deleteLayer(l) {
    if (!l) return;
    const ls = S.effect.layers, i = ls.indexOf(l);
    ls.splice(i, 1);
    if (S.solo === l.id) S.solo = null;
    S.sel = ls.length ? ls[Math.min(i, ls.length - 1)].id : null;
    changed();
    toast(`Deleted "${l.name}" - Ctrl+Z brings it back`);
  }
  /** Layer clipboard: kept here and put on the system clipboard as JSON, so layers move between effects and tabs. */
  function copyLayer(l, data) {
    if (!l) return;
    S.clip = JSON.parse(JSON.stringify(l));
    const text = JSON.stringify({ vfxLayer: S.clip });
    const msg = `Copied "${l.name}" - Ctrl+V pastes it here or in another effect`;
    if (data) { data.setData('text/plain', text); toast(msg); } else copyText(text, msg);
  }
  function pasteLayer(layer) {
    if (!layer || !M.TYPES[layer.type]) return false;
    const copy = Object.assign(M.newLayer(layer.type), JSON.parse(JSON.stringify(layer)), { id: M.uid() });
    copy.name = uniqueName(copy.name || M.TYPES[copy.type].label);
    const idx = S.effect.layers.findIndex((x) => x.id === S.sel);
    S.effect.layers.splice(idx < 0 ? S.effect.layers.length : idx + 1, 0, copy);
    S.sel = copy.id;
    S.tab = 'layer';
    changed();
    toast(`Pasted "${copy.name}"`);
    return true;
  }
  function pasteText(text) {
    const t = String(text || '').trim();
    if (!t) return false;
    try {
      const j = JSON.parse(t);
      if (j && j.vfxLayer) return pasteLayer(j.vfxLayer);
      if (j && j.type && M.TYPES[j.type]) return pasteLayer(j);
    } catch (e) { /* not JSON */ }
    if (/vfx-studio:/.test(t) || /^\s*\{[\s\S]*"layers"/.test(t)) {
      try { loadEffect(C.importText(t), 'Pasted an effect - Ctrl+Z goes back'); return true; } catch (e) { /* not an effect */ }
    }
    return false;
  }

  function layerMenu(ev, l) {
    const item = (label, fn) => el('div', { class: 'mitem', onclick: () => { hidePopup(); fn(); } }, el('div', { class: 'mt', text: label }));
    showPopup({ x: ev.clientX, y: ev.clientY }, [
      item('Duplicate  (Ctrl+D)', () => duplicateLayer(l)),
      item('Copy  (Ctrl+C)', () => copyLayer(l)),
      S.clip ? item('Paste after this  (Ctrl+V)', () => pasteLayer(S.clip)) : null,
      item(S.solo === l.id ? 'Stop solo' : 'Solo (preview only this)', () => toggleSolo(l.id)),
      item(l.enabled ? 'Turn off' : 'Turn on', () => { l.enabled = !l.enabled; changed(); }),
      item(l.blend === 'blend' ? 'Make it light (additive)' : 'Make it ink (normal blend)', () => { l.blend = l.blend === 'blend' ? 'add' : 'blend'; changed(); }),
      item('Move up', () => moveBy(l, -1)),
      item('Move down', () => moveBy(l, 1)),
      item('Delete  (Del)', () => deleteLayer(l)),
    ].filter(Boolean));
  }

  function buildAddMenu() {
    const menu = $('addMenu');
    menu.textContent = '';
    const search = el('input', { class: 'msearch', placeholder: 'Search layers…  (Enter adds the first)', spellcheck: 'false' });
    const none = el('div', { class: 'mnone', text: 'No layer matches', hidden: true });
    const list = el('div', { class: 'mlist' });
    const items = [];
    M.GROUPS.forEach((g) => {
      const head = el('div', { class: 'mgroup', text: g });
      list.append(head);
      Object.entries(M.TYPES).filter(([, d]) => d.group === g).forEach(([type, d]) => {
        const item = el('div', { class: 'mitem', onclick: () => { menu.hidden = true; addLayer(type); } },
          el('span', { class: 'mi', text: d.icon }),
          el('div', null, el('div', { class: 'mt', text: d.label }), el('div', { class: 'md', text: d.desc })));
        // the label counts most: a match there lists first
        item.dataset.title = `${d.label} ${type}`.toLowerCase();
        item.dataset.text = `${d.label} ${type} ${g} ${d.desc}`.toLowerCase();
        items.push({ item, head, type });
        list.append(item);
      });
    });
    const filter = () => {
      const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
      const heads = new Set();
      let first = null, firstTitle = null;
      items.forEach((x) => {
        const show = words.every((w) => x.item.dataset.text.includes(w));
        x.item.hidden = !show;
        x.item.classList.remove('first');
        if (!show) return;
        heads.add(x.head);
        if (!first) first = x;
        if (!firstTitle && words.length && words.every((w) => x.item.dataset.title.includes(w))) firstTitle = x;
      });
      items.forEach((x) => { x.head.hidden = !heads.has(x.head); });
      const pick = firstTitle || first;
      if (pick && words.length) pick.item.classList.add('first');
      none.hidden = !!first;
      return pick;
    };
    search.addEventListener('input', filter);
    search.addEventListener('keydown', (ev) => {
      ev.stopPropagation();
      if (ev.key === 'Enter') {
        const pick = filter();
        if (pick) { menu.hidden = true; addLayer(pick.type); }
      } else if (ev.key === 'Escape') {
        if (search.value) { search.value = ''; filter(); } else menu.hidden = true;
      }
    });
    menu.append(search, none, list);
    menu.openSearch = () => { search.value = ''; filter(); setTimeout(() => search.focus(), 0); };
  }

  function describeErr(e) {
    if (e.where === 'layer') {
      const l = S.effect.layers.find((x) => x.id === e.id);
      return `${l ? l.name : 'Layer'} › ${l ? fieldLabel(l, e.key) : e.key}: ${e.msg}`;
    }
    if (e.where === 'param') return `Params: ${e.msg}`;
    if (e.where === 'sound') return `Sounds: ${e.msg}`;
    if (e.where === 'text') return `Screen text: ${e.msg}`;
    if (e.where === 'spawn') return `Play effects: ${e.msg}`;
    if (e.where === 'effect' && EFFECT_LABELS[e.key]) return `${EFFECT_LABELS[e.key]}: ${e.msg}`;
    if (e.where === 'var') return `Variables: ${e.msg}`;
    if (['cutscene', 'key', 'caption', 'command'].includes(e.where)) return `Cutscene: ${e.msg}`;
    if (e.where === 'palette') return `Palette: ${e.msg}`;
    return e.msg;
  }
  const PLACE_LABELS = {
    x: 'X', y: 'Y', z: 'Z', turn: 'Turn', tilt: 'Tilt', roll: 'Roll', spin: 'Spin', scale: 'Scale', repeat: 'Repeat',
    visible: 'Visible when', color: 'Colour', alpha: 'Alpha', color2: 'Colour 2', alpha2: 'Alpha 2', color3: 'Colour 3', alpha3: 'Alpha 3',
    colorTo: 'Colour blend', colorK: 'Colour blend amount', color2To: 'Colour 2 blend', color2K: 'Colour 2 blend amount',
    color3To: 'Colour 3 blend', color3K: 'Colour 3 blend amount',
    tStart: 'Start', tLength: 'Length', tIn: 'Fade in', tOut: 'Fade out', tSpeed: 'Speed',
    opacity: 'Opacity', haloW: 'Glow width', haloA: 'Glow strength', wobAmp: 'Wobble', wobScale: 'Wobble size', wobSpeed: 'Wobble speed',
    dashOn: 'Dash length', dashOff: 'Dash gap', dashShift: 'Dash offset', orbitR: 'Orbit radius', orbitA: 'Orbit angle',
    anchor: 'Anchor', orient: 'Orientation',
  };
  const EFFECT_LABELS = {
    gSize: 'Size', gOpacity: 'Opacity', shakeAmt: 'Camera shake', shakeRadius: 'Shake radius',
    flashColor: 'Screen tint colour', flashAlpha: 'Screen tint', flashRadius: 'Tint radius',
    vigColor: 'Vignette colour', vigAlpha: 'Vignette', vigRadius: 'Vignette radius',
    postImpact: 'Impact frame', postLines: 'Speed lines', postGrey: 'Desaturate', postInvert: 'Invert',
    postShockAmt: 'Shockwave', postShock: 'Shockwave radius', postZoom: 'Zoom blur', postWarp: 'Distortion',
    postChroma: 'Colour split', postCracks: 'Cracks', postCenter: 'Shader centre', postRadius: 'Shader radius',
  };
  function fieldLabel(l, key) {
    const p = M.TYPES[l.type].props.find((x) => x.key === key);
    return p ? p.label : (PLACE_LABELS[key] || key);
  }

  function renderProblems() {
    const box = $('problems');
    box.textContent = '';
    const errs = S.comp ? S.comp.errors : [];
    if (!errs.length) return;
    box.append(el('div', { class: 'ptitle', text: `${errs.length} problem${errs.length === 1 ? '' : 's'} - click to go there` }));
    errs.slice(0, 30).forEach((e) => {
      box.append(el('div', { class: 'prob', text: describeErr(e), onclick: () => goToError(e) }));
    });
  }
  function goToError(e) {
    if (e.where === 'layer') { S.sel = e.id; S.tab = 'layer'; } else if (['cutscene', 'key', 'caption', 'command'].includes(e.where)) {
      S.tab = 'cutscene';
      if (e.where === 'key') S.selKey = e.id;
    } else {
      S.tab = 'effect';
      if (e.where === 'text') S.folds.texts = true;
      if (e.where === 'spawn') S.folds.spawns = true;
      if (e.where === 'sound') S.folds.sounds = true;
      if (e.where === 'effect' && /^(shake|flash|vig)/.test(e.key)) S.folds.screen = true;
      if (e.where === 'effect' && /^post/.test(e.key)) S.folds.post = true;
    }
    renderLayers();
    renderInspector();
    const input = document.querySelector(`[data-ek="${CSS.escape(errKey(e.where, e.id, e.key))}"]`);
    if (input) { input.scrollIntoView({ block: 'center' }); input.focus(); }
  }

  function markErrors() {
    const m = errorMap();
    document.querySelectorAll('#inspector [data-ek]').forEach((inp) => {
      const msg = m.get(inp.dataset.ek);
      inp.classList.toggle('bad', !!msg);
      const box = inp.closest('.field, .item');
      const err = box && box.querySelector(`.err[data-for="${CSS.escape(inp.dataset.ek)}"]`);
      if (err) { err.textContent = msg || ''; err.hidden = !msg; }
    });
  }

  // ------------------------------------------------------------------------------------------------------------
  // inspector fields

  function section(title, ...kids) {
    return el('div', { class: 'section' }, el('h3', null, title), ...kids);
  }
  /** A section that folds away; opens by itself when [active] (it has settings) unless the user folded it. */
  function foldSection(id, title, active, ...kids) {
    const open = S.folds[id] !== undefined ? S.folds[id] : active;
    const [first, ...rest] = Array.isArray(title) ? title : [title];
    const head = el('h3', {
      class: 'foldhead', title: 'Show / hide',
      onclick: () => { const o = !sec.classList.contains('open'); sec.classList.toggle('open', o); S.folds[id] = o; savePrefs(); },
    }, el('span', { class: 'ft' }, first, active ? el('span', { class: 'fdot', title: 'Has settings' }) : null), ...rest);
    const sec = el('div', { class: 'section fold' + (open ? ' open' : '') }, head, ...kids);
    return sec;
  }
  const isDefault = (obj, key, def) => String(obj[key] == null ? '' : obj[key]).trim() === def;
  function fmt(v) {
    return String(Math.round(v * 1000) / 1000);
  }

  function presetsFor(kind) {
    const P = M.PRESETS;
    if (kind === 'seed') return P.seed;
    if (kind === 'path') return P.path.concat(P.any);
    if (kind === 'visible') return VISIBLE_PRESETS;
    if (P[kind]) return P[kind].concat(P.any);
    return P.any;
  }
  const VISIBLE_PRESETS = [
    ['Always', '1'],
    ['Only after 10 ticks', 't > 10'],
    ['Only in the first 20 ticks', 't < 20'],
    ['Every other copy', 'i % 2 == 0'],
    ['Blink', 'fract(t * 0.1) < 0.5'],
    ['Copies appear one by one', 'i < n * linear(0, 20, t)'],
  ];

  function scrubber(lab, input, kind) {
    lab.addEventListener('pointerdown', (ev) => {
      const raw = input.value.trim();
      const v0 = Number(raw);
      if (raw === '' || !Number.isFinite(v0) || ev.button !== 0) return;
      ev.preventDefault();
      lab.setPointerCapture(ev.pointerId);
      const x0 = ev.clientX;
      let moved = false;
      const move = (e) => {
        const dx = e.clientX - x0;
        if (Math.abs(dx) > 2) moved = true;
        if (!moved) return;
        let step = kind === 'deg' ? 1 : kind === 'int' ? 0.2 : Math.max(0.005, Math.abs(v0) * 0.006);
        if (e.shiftKey) step *= 0.1;
        if (e.ctrlKey || e.altKey) step *= 10;
        let v = v0 + dx * step;
        if (kind === 'int') v = Math.round(v);
        input.value = fmt(v);
        input.dispatchEvent(new Event('input'));
      };
      const up = () => {
        lab.removeEventListener('pointermove', move);
        lab.removeEventListener('pointerup', up);
        if (!moved) input.focus();
      };
      lab.addEventListener('pointermove', move);
      lab.addEventListener('pointerup', up);
    });
  }

  function exprField({ label, obj, key, ek, kind = 'expr', help = '', placeholder }) {
    const input = el('input', { class: 'expr', spellcheck: 'false', value: String(obj[key] == null ? '' : obj[key]), 'data-ek': ek, placeholder });
    input.addEventListener('input', () => { obj[key] = input.value; input.classList.toggle('keyed', !!(T && T.parseKeys(input.value))); edited(); });
    const lab = el('label', { text: label, class: 'scrub', title: `${help ? help + '\n' : ''}Drag sideways to change a number (Shift: fine, Ctrl: coarse)` });
    scrubber(lab, input, kind);
    const preset = el('button', {
      class: 'presetBtn', text: '▾', title: 'Common expressions, or edit it as a keyframe curve',
      onclick: (ev) => presetMenu(ev.currentTarget, kind, (v) => { input.value = v; obj[key] = v; edited(); },
        kind === 'path' ? null : () => T.openKeyframes({ obj, key, label: label.trim() })),
    });
    if (T && T.parseKeys(obj[key])) input.classList.add('keyed');
    return el('div', { class: 'field' }, lab, el('div', { class: 'ctl' }, input, preset),
      el('div', { class: 'err', 'data-for': ek, hidden: true }),
      help ? el('div', { class: 'help', text: help }) : null);
  }
  function textField(label, obj, key, { help, placeholder, onInput, ek } = {}) {
    const input = el('input', { value: String(obj[key] == null ? '' : obj[key]), spellcheck: 'false', placeholder, 'data-ek': ek });
    input.addEventListener('input', () => { obj[key] = input.value; if (onInput) onInput(input.value); edited(); });
    return el('div', { class: 'field' }, el('label', { text: label, title: help || '' }), el('div', { class: 'ctl' }, input),
      ek ? el('div', { class: 'err', 'data-for': ek, hidden: true }) : null,
      help ? el('div', { class: 'help', text: help }) : null);
  }
  function numberField(label, obj, key, { min, max, step = 1, help } = {}) {
    const input = el('input', { type: 'number', value: String(obj[key]), min, max, step });
    input.addEventListener('input', () => {
      const v = Number(input.value);
      if (!Number.isFinite(v)) return;
      obj[key] = Math.max(min == null ? -Infinity : min, Math.min(max == null ? Infinity : max, v));
      edited();
    });
    return el('div', { class: 'field' }, el('label', { text: label, title: help || '' }), el('div', { class: 'ctl' }, input),
      help ? el('div', { class: 'help', text: help }) : null);
  }
  function boolField(label, obj, key, help) {
    const input = el('input', { type: 'checkbox', checked: !!obj[key] });
    input.addEventListener('change', () => { obj[key] = input.checked; changed(); });
    return el('div', { class: 'field' }, el('label', { text: label, title: help || '' }),
      el('div', { class: 'ctl' }, input), help ? el('div', { class: 'help', text: help }) : null);
  }
  function selectField(label, obj, key, options, help) {
    const sel = el('select', null, options.map(([v, t]) => el('option', { value: v, text: t })));
    sel.value = obj[key];
    sel.addEventListener('change', () => { obj[key] = sel.value; changed(); });
    return el('div', { class: 'field' }, el('label', { text: label, title: help || '' }), el('div', { class: 'ctl' }, sel),
      help ? el('div', { class: 'help', text: help }) : null);
  }

  /** Picks one of the effect's models (Effect tab → Models). */
  function modelField(label, obj, key, ek) {
    const names = S.effect.models.map((m) => m.name);
    const opts = [['', names.length ? '- choose -' : '- load an OBJ in the Effect tab -']].concat(names.map((n) => [n, n]));
    if (obj[key] && !names.includes(obj[key])) opts.push([obj[key], obj[key] + ' (missing)']);
    const sel = el('select', { 'data-ek': ek }, opts.map(([v, t]) => el('option', { value: v, text: t })));
    sel.value = obj[key] || '';
    sel.addEventListener('change', () => { obj[key] = sel.value; changed(); });
    const go = el('button', { class: 'small', text: 'Models…', title: 'Load OBJ files and textures (Effect tab)', onclick: () => { S.tab = 'effect'; S.folds.models = true; renderAll(); } });
    return el('div', { class: 'field' }, el('label', { text: label }), el('div', { class: 'ctl' }, sel, go),
      el('div', { class: 'err', 'data-for': ek, hidden: true }));
  }

  // ---- OBJ models: the effect names them, VFX.modelStore keeps their data ----
  const MS = VFX.modelStore;
  function pickFile(accept, cb) {
    const inp = el('input', { type: 'file', accept });
    inp.addEventListener('change', () => { if (inp.files && inp.files[0]) cb(inp.files[0]); });
    inp.click();
  }
  function readFile(file, asUrl, cb) {
    const r = new FileReader();
    r.onload = () => cb(String(r.result));
    r.onerror = () => toast(`Could not read ${file.name}`);
    if (asUrl) r.readAsDataURL(file); else r.readAsText(file);
  }
  /** Reads an OBJ into the effect's models: as a new model, or as the data of [into]. */
  function loadObj(file, into) {
    readFile(file, false, (text) => {
      const mesh = VFX.parseObj(text);
      if (!mesh.tris) { toast(`${file.name}: no faces found - is it an OBJ file?`); return; }
      const e = S.effect;
      if (into) {
        into.obj = MS.put(text);
      } else {
        const base = M.modelName(file.name);
        let name = base;
        for (let k = 2; e.models.some((m) => m.name === name); k++) name = `${base}_${k}`;
        e.models.push({ name, obj: MS.put(text), tex: '' });
      }
      S.folds.models = true;
      changed();
      toast(`${into ? into.name : e.models[e.models.length - 1].name}: ${mesh.tris} triangles, ${mesh.edges} edges`);
    });
  }
  /** Reads an image as [m]'s texture (PNG; other formats are converted, since the mod loads PNG). */
  function loadTexture(file, m) {
    readFile(file, true, (url) => {
      const done = (png) => { m.tex = MS.put(png); changed(); toast(`${m.name}: texture loaded`); };
      if (url.startsWith('data:image/png')) { done(url); return; }
      const img = new Image();
      img.onload = () => {
        const cv = document.createElement('canvas');
        cv.width = img.width; cv.height = img.height;
        cv.getContext('2d').drawImage(img, 0, 0);
        done(cv.toDataURL('image/png'));
      };
      img.onerror = () => toast(`${file.name} is not an image`);
      img.src = url;
    });
  }
  function renameModel(m, raw) {
    const name = M.modelName(raw);
    if (name === m.name) return;
    if (S.effect.models.some((x) => x !== m && x.name === name)) { toast(`There is already a model called ${name}`); renderAll(); return; }
    S.effect.layers.forEach((l) => {
      M.TYPES[l.type].props.forEach((p) => { if (p.kind === 'model' && l[p.key] === m.name) l[p.key] = name; });
    });
    m.name = name;
    changed();
  }
  function modelsSection(e) {
    const list = el('div', { class: 'rowlist' });
    e.models.forEach((m, idx) => {
      const mesh = MS.mesh(m.obj), texUrl = MS.get(m.tex);
      const name = el('input', { value: m.name, spellcheck: 'false', class: 'mono', title: 'Its file name in the mod: vfx_models/<name>.obj' });
      name.addEventListener('change', () => renameModel(m, name.value));
      const info = mesh
        ? el('span', { class: 'dim', text: `${mesh.tris} tris · ${mesh.edges} edges` })
        : el('span', { class: 'warn', text: 'OBJ data missing' });
      const thumb = texUrl
        ? el('img', { src: texUrl, class: 'mthumb', title: 'Its texture' })
        : el('span', { class: 'dim', text: m.tex ? 'texture missing' : 'no texture' });
      list.append(el('div', { class: 'item mdl', 'data-model': idx },
        el('div', { class: 'mdl-row' }, name,
          el('button', { class: 'lbtn', text: '✕', title: 'Remove model (layers that use it then show an error)', onclick: () => { e.models.splice(idx, 1); changed(); } })),
        el('div', { class: 'mdl-row' }, info, thumb),
        el('div', { class: 'mdl-row' },
          el('button', { class: 'small', text: mesh ? 'Replace OBJ…' : 'Load OBJ…', onclick: () => pickFile('.obj', (f) => loadObj(f, m)) }),
          el('button', { class: 'small', text: 'Texture…', title: 'A PNG; UVs come from the OBJ', onclick: () => pickFile('image/*', (f) => loadTexture(f, m)) }),
          m.tex ? el('button', { class: 'small', text: 'No texture', onclick: () => { m.tex = ''; changed(); } }) : null,
          el('button', { class: 'small', text: '+ Wireframe', title: 'Add a wireframe layer of it', onclick: () => addLayer('modelWire', { model: m.name }) }),
          el('button', { class: 'small', text: '+ Solid', title: 'Add a solid layer of it', onclick: () => addLayer('modelSolid', { model: m.name }) }))));
    });
    return foldSection('models', [el('span', { text: 'Models' }), el('button', {
      class: 'small', text: '+ OBJ', title: 'Load a Wavefront .obj model',
      onclick: (ev) => { ev.stopPropagation(); pickFile('.obj', (f) => loadObj(f, null)); },
    })], e.models.length > 0, el('div', { class: 'desc', text: 'OBJ models for the Model layers (wireframe or solid). Only the geometry is read; give it a PNG texture here. ' +
      'The model is fitted to 1 block on its largest side, standing on the ground - the layer\'s Size scales it. Export adds the files to copy into the mod.' }), list);
  }

  function resolveHex(value) {
    const v = String(value || '').trim();
    if (/^#?[0-9a-fA-F]{6}$/.test(v)) return v.replace('#', '').toLowerCase();
    const p = S.effect.palette.find((c) => c.name === v);
    return p && /^#?[0-9a-fA-F]{6}$/.test(p.hex) ? p.hex.replace('#', '').toLowerCase() : null;
  }

  function colorField(layer, si, slot) {
    const ck = si === 0 ? 'color' : 'color' + (si + 1), ak = si === 0 ? 'alpha' : 'alpha' + (si + 1);
    const label = slot[0];
    const sel = el('select', { 'data-ek': errKey('layer', layer.id, ck) });
    if (si > 0) sel.append(el('option', { value: '', text: '= first colour' }));
    S.effect.palette.forEach((p) => sel.append(el('option', { value: p.name, text: p.name })));
    sel.append(el('option', { value: '#custom', text: 'Custom…' }));
    const value = String(layer[ck] || '');
    const isHex = /^#[0-9a-fA-F]{6}$/.test(value);
    sel.value = isHex ? '#custom' : value;
    if (!isHex && sel.value !== value) {
      sel.append(el('option', { value, text: `${value} (missing)` }));
      sel.value = value;
    }
    const shown = resolveHex(value || layer.color) || 'ffffff';
    const sw = el('span', { class: 'swatch', style: `background:#${shown}` });
    const picker = el('input', { type: 'color', value: '#' + shown, title: 'Pick a custom colour' });
    picker.hidden = !isHex;
    sel.addEventListener('change', () => {
      layer[ck] = sel.value === '#custom' ? picker.value : sel.value;
      changed();
    });
    picker.addEventListener('input', () => { layer[ck] = picker.value; sw.style.background = picker.value; edited(); });
    const colorRow = el('div', { class: 'field' }, el('label', { text: label }), el('div', { class: 'ctl' }, sw, sel, picker),
      el('div', { class: 'err', 'data-for': errKey('layer', layer.id, ck), hidden: true }));
    const alphaRow = exprField({
      label: '   alpha', obj: layer, key: ak, ek: errKey('layer', layer.id, ak), kind: 'alpha',
      placeholder: si > 0 ? '= first alpha' : '1',
    });
    // blend toward a second colour by an amount (fades, heat, charge-up colour shifts)
    const tk = ck + 'To', kk = ck + 'K';
    const mix = el('select', { 'data-ek': errKey('layer', layer.id, tk), title: 'Shift this colour toward another one by an amount (0 = this colour, 1 = the other)' });
    mix.append(el('option', { value: '', text: 'no blend' }));
    S.effect.palette.forEach((p) => mix.append(el('option', { value: p.name, text: '→ ' + p.name })));
    mix.value = String(layer[tk] || '');
    if (mix.value !== String(layer[tk] || '')) { mix.append(el('option', { value: layer[tk], text: `→ ${layer[tk]} (missing)` })); mix.value = layer[tk]; }
    mix.addEventListener('change', () => { layer[tk] = mix.value; changed(); });
    const mixRow = el('div', { class: 'field' }, el('label', { text: '   blend toward' }), el('div', { class: 'ctl' }, mix),
      el('div', { class: 'err', 'data-for': errKey('layer', layer.id, tk), hidden: true }));
    const rows = [colorRow, alphaRow, mixRow];
    if (layer[tk]) {
      rows.push(exprField({ label: '   blend amount', obj: layer, key: kk, ek: errKey('layer', layer.id, kk), kind: 'alpha', help: '0 = this colour, 1 = the blend colour. Try life, lp or 1 - fade(0, 10).' }));
    }
    return rows;
  }

  function blendField(l) {
    const seg = el('div', { class: 'seg' },
      el('button', { class: 'add' + (l.blend !== 'blend' ? ' on' : ''), text: '✦ Light', title: 'Additive: adds light. Glows, beams, runes.', onclick: () => { l.blend = 'add'; changed(); } }),
      el('button', { class: l.blend === 'blend' ? 'on' : '', text: '◐ Ink', title: 'Normal blending: covers what is behind. Shadows, smoke, dark shapes.', onclick: () => { l.blend = 'blend'; changed(); } }));
    return el('div', { class: 'field' }, el('label', { text: 'Blend' }), el('div', { class: 'ctl' }, seg),
      el('div', { class: 'help', text: l.blend === 'blend' ? 'Ink covers what is behind it - use it for shadows and dark shapes.' : 'Light adds brightness - it glows but can never darken.' }));
  }

  // ------------------------------------------------------------------------------------------------------------
  // inspector tabs

  function renderInspector() {
    document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === S.tab));
    const box = $('inspector');
    const keep = box.dataset.view === S.tab + ':' + (S.tab === 'layer' ? S.sel : '');
    const scroll = box.scrollTop;
    box.textContent = '';
    if (S.tab === 'layer') layerInspector(box);
    else if (S.tab === 'effect') effectInspector(box);
    else if (S.tab === 'cutscene') cutsceneInspector(box);
    else referencePanel(box);
    box.dataset.view = S.tab + ':' + (S.tab === 'layer' ? S.sel : '');
    box.scrollTop = keep ? scroll : 0;
    markErrors();
  }

  function layerInspector(box) {
    const l = cur();
    if (!l) {
      box.append(el('div', { class: 'empty-inspector', html: 'No layer selected.<br><br>Add one with <b>+ Add</b>, or start from a template with <b>New…</b>.' }));
      return;
    }
    const def = M.TYPES[l.type];
    const ek = (k) => errKey('layer', l.id, k);
    box.append(el('div', { class: 'section' },
      el('h3', null, el('span', { text: `${def.icon}  ${def.label}` }), el('span', null,
        el('button', { class: 'small' + (S.solo === l.id ? ' primary' : ''), text: 'Solo', title: 'Preview only this layer', onclick: () => toggleSolo(l.id) }), ' ',
        el('button', { class: 'small', text: 'Duplicate', onclick: () => duplicateLayer(l) }), ' ',
        el('button', { class: 'small danger', text: 'Delete', onclick: () => deleteLayer(l) }))),
      el('div', { class: 'desc', text: def.desc })));

    box.append(section('Layer',
      textField('Name', l, 'name'),
      blendField(l),
      exprField({ label: 'Repeat', obj: l, key: 'repeat', ek: ek('repeat'), kind: 'int', help: 'How many copies. Each copy gets i (0, 1, 2…) and n (the count) to use in its fields.' }),
      exprField({ label: 'Visible when', obj: l, key: 'visible', ek: ek('visible'), kind: 'visible', help: 'Drawn while this is not 0, e.g. t > 10.' }),
      textField('Note', l, 'note', { help: 'Optional. Goes into the Java as a comment.' })));

    box.append(section('Shape', ...def.props.map((p) => {
      if (p.kind === 'bool') return boolField(p.label, l, p.key, p.help);
      if (p.kind === 'choice') return selectField(p.label, l, p.key, p.options, p.help);
      if (p.kind === 'model') return modelField(p.label, l, p.key, ek(p.key));
      return exprField({ label: p.label, obj: l, key: p.key, ek: ek(p.key), kind: p.kind, help: p.help });
    })));

    box.append(section('Colour', ...(def.colors || []).map((slot, si) => colorField(l, si, slot))));

    box.append(section('Placement',
      selectField('Anchor', l, 'anchor', M.ANCHORS, 'Where the layer\'s centre starts.'),
      boolField('Turn with entity', l, 'facing', 'Measure x to the entity\'s right and z ahead of it, instead of world x / z.'),
      exprField({ label: 'X', obj: l, key: 'x', ek: ek('x') }),
      exprField({ label: 'Y', obj: l, key: 'y', ek: ek('y'), help: 'Offsets from the anchor, in blocks.' }),
      exprField({ label: 'Z', obj: l, key: 'z', ek: ek('z') }),
      exprField({ label: 'Orbit radius', obj: l, key: 'orbitR', ek: ek('orbitR'), help: 'Moves the layer round the anchor on a flat circle of this radius (0 = off).' }),
      String(l.orbitR).trim() !== '0' ? exprField({ label: 'Orbit angle °', obj: l, key: 'orbitA', ek: ek('orbitA'), kind: 'deg', help: 'Where on the circle: t * 4 circles it, i * 360 / n spreads copies round it.' }) : null,
      selectField('Orientation', l, 'orient', M.ORIENTS, 'Which way the layer\'s plane faces. Flat shapes lie in it; 3D shapes stand up from it.'),
      exprField({ label: 'Turn °', obj: l, key: 'turn', ek: ek('turn'), kind: 'deg', help: 'Round the world\'s up axis.' }),
      exprField({ label: 'Tilt °', obj: l, key: 'tilt', ek: ek('tilt'), kind: 'deg', help: 'Tips the plane over. 90 stands a ground layer upright.' }),
      exprField({ label: 'Roll °', obj: l, key: 'roll', ek: ek('roll'), kind: 'deg' }),
      exprField({ label: 'Spin °', obj: l, key: 'spin', ek: ek('spin'), kind: 'deg', help: 'Turns the layer inside its own plane.' }),
      exprField({ label: 'Scale', obj: l, key: 'scale', ek: ek('scale') })));

    const timed = !isDefault(l, 'tStart', '0') || !isDefault(l, 'tLength', '') || !isDefault(l, 'tIn', '0') || !isDefault(l, 'tOut', '0') || !isDefault(l, 'tSpeed', '1');
    box.append(foldSection('timing', 'Timing', timed,
      el('div', { class: 'desc', text: 'When this layer shows, in effect ticks - or drag its bar in the Tracks under the preview. Inside the layer, lt is its own time and lp its progress 0 → 1.' }),
      exprField({ label: 'Start', obj: l, key: 'tStart', ek: ek('tStart'), kind: 'int', help: 'Tick the layer appears.' }),
      exprField({ label: 'Length', obj: l, key: 'tLength', ek: ek('tLength'), kind: 'int', placeholder: 'to the end', help: 'Ticks it lasts. Empty: until the effect ends.' }),
      exprField({ label: 'Fade in', obj: l, key: 'tIn', ek: ek('tIn'), kind: 'int', help: 'Ticks to fade in from its start.' }),
      exprField({ label: 'Fade out', obj: l, key: 'tOut', ek: ek('tOut'), kind: 'int', help: 'Ticks to fade out before its end.' }),
      exprField({ label: 'Speed', obj: l, key: 'tSpeed', ek: ek('tSpeed'), help: 'How fast lt runs: 2 = twice as fast, 0.5 = half.' })));

    const styled = !isDefault(l, 'opacity', '1') || !isDefault(l, 'haloW', '0') || !isDefault(l, 'wobAmp', '0') || !isDefault(l, 'dashOn', '0') || l.mirror || l.xray;
    const glowOn = !isDefault(l, 'haloW', '0'), wobOn = !isDefault(l, 'wobAmp', '0'), dashOn = !isDefault(l, 'dashOn', '0');
    box.append(foldSection('style', 'Style', styled,
      exprField({ label: 'Opacity', obj: l, key: 'opacity', ek: ek('opacity'), kind: 'alpha', help: 'Multiplies every colour\'s alpha.' }),
      exprField({ label: 'Glow width', obj: l, key: 'haloW', ek: ek('haloW'), help: 'A soft glow round the lines, this many times as wide (try 3-6). Lines, rings, curves and crescents only. 0 = off.' }),
      glowOn ? exprField({ label: 'Glow strength', obj: l, key: 'haloA', ek: ek('haloA'), kind: 'alpha' }) : null,
      exprField({ label: 'Wobble', obj: l, key: 'wobAmp', ek: ek('wobAmp'), help: 'Blocks every point is pushed about by a flowing distortion: heat haze, unstable magic, water. 0 = off.' }),
      wobOn ? exprField({ label: 'Wobble size', obj: l, key: 'wobScale', ek: ek('wobScale'), help: 'Higher = tighter ripples.' }) : null,
      wobOn ? exprField({ label: 'Wobble speed', obj: l, key: 'wobSpeed', ek: ek('wobSpeed') }) : null,
      exprField({ label: 'Dash length', obj: l, key: 'dashOn', ek: ek('dashOn'), help: 'Breaks lines and rings into dashes this long (blocks). 0 = solid.' }),
      dashOn ? exprField({ label: 'Dash gap', obj: l, key: 'dashOff', ek: ek('dashOff') }) : null,
      dashOn ? exprField({ label: 'Dash offset', obj: l, key: 'dashShift', ek: ek('dashShift'), help: 'Slides the dashes along: t * 0.05 makes them march.' }) : null,
      boolField('Mirror', l, 'mirror', 'Draws it twice, the second flipped left-right: symmetric wings, horns, slashes.'),
      boolField('Show through blocks', l, 'xray', 'Drawn over everything, even through walls. Use sparingly: markers, targets.')));
  }

  const THEMES = [
    ['Arcane blue', '#8cadff', '#ffffff', '#0b0d1a'],
    ['Holy gold', '#ffcf6b', '#fff6da', '#2a1c08'],
    ['Sunfire', '#ff9a3c', '#fff1c9', '#1f0b02'],
    ['Abyss red', '#ff4a3d', '#ffd0b8', '#1a0406'],
    ['Blood moon', '#d9334f', '#ffb3a8', '#140306'],
    ['Storm violet', '#9b7bff', '#e8e0ff', '#0e0a1f'],
    ['Frost', '#8fe3ff', '#f2fdff', '#0a1a24'],
    ['Verdant', '#7df08a', '#eaffd9', '#07180b'],
    ['Toxic', '#b6ff3c', '#f4ffd6', '#0c1402'],
    ['Shadow', '#6a6f8c', '#c9cde6', '#050509'],
    ['Silver', '#c8d0e0', '#ffffff', '#141821'],
    ['Rose', '#ff8fc8', '#ffe6f3', '#1c0612'],
  ];
  function applyTheme(main, core, ink) {
    const pal = S.effect.palette;
    [['main', main], ['core', core], ['ink', ink]].forEach(([n, h]) => {
      const p = pal.find((x) => x.name === n);
      if (p) p.hex = h; else pal.push({ name: n, hex: h });
    });
    changed();
  }

  /** Renames a name used in expressions (params, vars, palette colours in layers). */
  function renameRefs(oldName, newName) {
    if (!oldName || oldName === newName) return;
    const re = new RegExp(`(?<![A-Za-z0-9_.])${oldName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9_(])`, 'g');
    const fix = (o) => {
      Object.keys(o).forEach((k) => {
        if (['id', 'name', 'type', 'note', 'blend', 'anchor', 'orient', 'color', 'color2', 'color3', 'colorTo', 'color2To', 'color3To'].includes(k)) return;
        if (typeof o[k] === 'string') o[k] = o[k].replace(re, newName);
      });
    };
    S.effect.layers.forEach(fix);
    S.effect.vars.forEach((v) => { v.expr = v.expr.replace(re, newName); });
    S.effect.sounds.forEach((x) => ['tick', 'volume', 'pitch', 'every'].forEach((k) => { x[k] = String(x[k]).replace(re, newName); }));
    ['gSize', 'gOpacity', 'shakeAmt', 'shakeRadius', 'flashAlpha', 'flashRadius', 'vigAlpha', 'vigRadius'].concat(M.POST_KEYS, ['postRadius'])
      .forEach((k) => { S.effect[k] = String(S.effect[k]).replace(re, newName); });
  }

  /** A select of the palette's colours (keeps an unknown name so the error shows). */
  function paletteSelect(value, ek, set) {
    const names = S.effect.palette.map((p) => p.name);
    if (value && !names.includes(value)) names.push(value);
    const sel = el('select', { 'data-ek': ek }, names.map((n) => el('option', { value: n, text: n })));
    sel.value = value;
    sel.addEventListener('change', () => set(sel.value));
    return sel;
  }

  function effectInspector(box) {
    const e = S.effect;
    box.append(section('Effect',
      el('div', { class: 'desc' }, 'Exports as ', el('code', { id: 'classPreview', class: 'mono' })),
      textField('Name', e, 'name', { onInput: (v) => { $('effectName').value = v; } }),
      (() => {
        const ta = el('textarea', { rows: 2, value: e.description, placeholder: 'What it is for (goes into the Java docs)' });
        ta.addEventListener('input', () => { e.description = ta.value; edited(); });
        return el('div', { class: 'field' }, el('label', { text: 'Description' }), el('div', { class: 'ctl' }, ta));
      })(),
      numberField('Duration (ticks)', e, 'duration', { min: 1, max: 12000, help: '20 ticks = 1 second. The registry default; the ability code can pass another.' }),
      boolField('Loops forever', e, 'infinite', 'Plays until cancelled (EffectManager.cancelEffect). fade() then only fades in; life repeats every Duration ticks.'),
      boolField('Follows entity', e, 'follow', 'Moves with the entity that plays it (playMovableEffect) and can use its size, eyes and facing. Off: stays where it was played.'),
      boolField('Start → end', e, 'directional', 'Played with a start and an end point (chains, beams, strikes between targets). Use endX/endY/endZ, the End anchor and the Path orientation.'),
      boolField('Hide in first person', e, 'hideFirstPerson', 'The player it follows does not see it in first person (for effects round the head).'),
      textField('Package', e, 'pkg'),
      textField('ID constant', e, 'idConst', { placeholder: M.constName(Object.assign({}, e, { idConst: '' })), help: 'Name in EffectIds. Leave empty to derive it from the name.' }),
      numberField('ID number', e, 'idNumber', { min: 0, max: 100000, help: 'Its number in EffectIds; /vfx play takes this number. Must not clash with an existing id.' })));

    const eek = (k) => errKey('effect', null, k);
    box.append(foldSection('whole', 'Whole effect', !isDefault(e, 'gSize', '1') || !isDefault(e, 'gOpacity', '1'),
      el('div', { class: 'desc', text: 'Scale and fade everything at once - handy with a param: size = radius / 3.' }),
      exprField({ label: 'Size', obj: e, key: 'gSize', ek: eek('gSize'), help: 'Multiplies every layer\'s offsets and size.' }),
      exprField({ label: 'Opacity', obj: e, key: 'gOpacity', ek: eek('gOpacity'), kind: 'alpha', help: 'Multiplies every layer\'s alpha.' })));

    box.append(modelsSection(e));

    // sounds
    const sounds = el('div', { class: 'rowlist' });
    if (e.sounds.length) sounds.append(el('div', { class: 'item snd head' }, ['Sound id', 'At tick', 'Vol', 'Pitch', 'Every', ''].map((x) => el('span', { text: x }))));
    e.sounds.forEach((snd, idx) => {
      const sek = (k) => errKey('sound', idx, k);
      const id = el('input', { value: snd.id, list: 'soundIds', spellcheck: 'false', 'data-ek': sek('id'), class: 'mono', title: 'Any sound id: minecraft:… or lotmcraft:…' });
      id.addEventListener('input', () => { snd.id = id.value.trim(); edited(); });
      const ex = (k, title) => {
        const i = el('input', { value: snd[k], class: 'expr', spellcheck: 'false', 'data-ek': sek(k), title });
        i.addEventListener('input', () => { snd[k] = i.value; edited(); });
        return i;
      };
      sounds.append(el('div', { class: 'item snd', 'data-sound': idx }, id, ex('tick', 'Tick it plays at'), ex('volume', 'Volume (1 = normal; it also sets how far it carries)'),
        ex('pitch', 'Pitch 0.5 - 2'), ex('every', 'Repeat every this many ticks (0 = once)'),
        el('button', { class: 'lbtn', text: '✕', title: 'Remove sound', onclick: () => { e.sounds.splice(idx, 1); changed(); } }),
        ['id', 'tick', 'volume', 'pitch', 'every'].map((k) => el('div', { class: 'err', 'data-for': sek(k), hidden: true }))));
    });
    box.append(foldSection('sounds', [el('span', { text: 'Sounds' }), el('button', {
      class: 'small', text: '+ Sound',
      onclick: (ev) => { ev.stopPropagation(); e.sounds.push(M.newSound()); S.folds.sounds = true; changed(); },
    })], e.sounds.length > 0, el('div', { class: 'desc', text: 'Played at the effect when its time passes the tick, for everyone who sees it. Tick ♪ marks show in the Tracks; turn on Blips in the preview to hear the timing.' }), sounds));

    // screen text
    const texts = el('div', { class: 'rowlist' });
    e.texts.forEach((tx, idx) => {
      const tek = (k) => errKey('text', idx, k);
      const inp = (k, title, cls, ph) => {
        const i = el('input', { value: tx[k], class: cls || 'expr', spellcheck: 'false', 'data-ek': tek(k), title, placeholder: ph || '' });
        i.addEventListener('input', () => { tx[k] = i.value; edited(); });
        return i;
      };
      const colSel = paletteSelect(tx.color, tek('color'), (v) => { tx.color = v; changed(); });
      const posSel = el('select', { title: 'Where on the screen' }, M.TEXT_POS.map(([v, t]) => el('option', { value: v, text: t })));
      posSel.value = tx.pos;
      posSel.addEventListener('change', () => { tx.pos = posSel.value; changed(); });
      texts.append(el('div', { class: 'item stx', 'data-text': idx },
        el('div', { class: 'stx-row' }, inp('title', 'Big text (a lang key works too)', 'txt', 'Title'),
          el('button', { class: 'lbtn', text: '✕', title: 'Remove text', onclick: () => { e.texts.splice(idx, 1); changed(); } })),
        el('div', { class: 'stx-row' }, inp('sub', 'Smaller line under it (optional)', 'txt', 'Subtitle (optional)')),
        el('div', { class: 'stx-grid' },
          el('label', null, 'At tick', inp('tick', 'Tick it appears')), el('label', null, 'Ticks', inp('len', 'How long it stays (fades in and out over up to 6 ticks)')),
          el('label', null, 'Size', inp('size', '1 = chat size, 2 = title size')), el('label', null, 'Place', posSel),
          el('label', null, 'Colour', colSel), el('label', null, 'Alpha', inp('alpha', 'Opacity, an expression')),
          el('label', null, 'Radius', inp('radius', 'Blocks: fades out toward this distance (0 = everyone who sees the effect)'))),
        ['title', 'tick', 'len', 'size', 'alpha', 'radius', 'color'].map((k) => el('div', { class: 'err', 'data-for': tek(k), hidden: true }))));
    });
    box.append(foldSection('texts', [el('span', { text: 'Screen text' }), el('button', {
      class: 'small', text: '+ Text', title: 'A title at the current tick',
      onclick: (ev) => { ev.stopPropagation(); e.texts.push(M.newText(Math.min(S.t, e.infinite ? S.t : e.duration - 1))); S.folds.texts = true; changed(); },
    })], e.texts.length > 0, el('div', { class: 'desc', text: 'Big words on the screens of players who see the effect: a name, a warning, a spell. They fade in and out. Lang keys work, so they can be translated.' }), texts));

    // other effects played from this one
    const spawns = el('div', { class: 'rowlist' });
    if (e.spawns.length) spawns.append(el('div', { class: 'item spw head' }, ['Effect id', 'At tick', 'Every', 'Ticks', 'Follow', ''].map((x) => el('span', { text: x }))));
    e.spawns.forEach((sp, idx) => {
      const pek = (k) => errKey('spawn', idx, k);
      const inp = (k, title) => {
        const i = el('input', { value: sp[k], class: 'expr', spellcheck: 'false', 'data-ek': pek(k), title });
        i.addEventListener('input', () => { sp[k] = i.value; edited(); });
        return i;
      };
      const fol = el('input', { type: 'checkbox', checked: sp.follow, title: 'Follows the entity this effect follows (the offset is then ignored)' });
      fol.addEventListener('change', () => { sp.follow = fol.checked; changed(); });
      spawns.append(el('div', { class: 'item spw', 'data-spawn': idx },
        inp('id', 'Its number in EffectIds (what /vfx play takes)'), inp('tick', 'Tick it starts at'), inp('every', 'Start it again every this many ticks (0 = once)'),
        inp('duration', 'How long it plays (0 = its own default)'), fol,
        el('button', { class: 'lbtn', text: '✕', title: 'Remove', onclick: () => { e.spawns.splice(idx, 1); changed(); } }),
        el('div', { class: 'spw-off' }, el('span', { class: 'dim', text: 'Offset' }), inp('x', 'x blocks from this effect'), inp('y', 'y'), inp('z', 'z')),
        ['id', 'tick', 'every', 'duration', 'x', 'y', 'z'].map((k) => el('div', { class: 'err', 'data-for': pek(k), hidden: true }))));
    });
    box.append(foldSection('spawns', [el('span', { text: 'Play effects' }), el('button', {
      class: 'small', text: '+ Effect', title: 'Start another effect at the current tick',
      onclick: (ev) => { ev.stopPropagation(); e.spawns.push(M.newSpawn(Math.min(S.t, e.infinite ? S.t : e.duration - 1))); S.folds.spawns = true; changed(); },
    })], e.spawns.length > 0, el('div', { class: 'desc', text: 'Starts other registered effects (by their EffectIds number) at ticks: combine this one with the mod\'s own effects. The preview only lists them as they start (▶ in the corner).' }), spawns));

    const shakeOn = !isDefault(e, 'shakeAmt', '0'), flashOn = !isDefault(e, 'flashAlpha', '0'), vigOn = !isDefault(e, 'vigAlpha', '0');
    const flashSel = el('select', { 'data-ek': eek('flashColor') }, e.palette.map((p) => el('option', { value: p.name, text: p.name })));
    flashSel.value = e.flashColor;
    flashSel.addEventListener('change', () => { e.flashColor = flashSel.value; changed(); });
    const vigSel = paletteSelect(e.vigColor, eek('vigColor'), (v) => { e.vigColor = v; changed(); });
    box.append(foldSection('screen', 'Screen', shakeOn || flashOn || vigOn,
      el('div', { class: 'desc', text: 'Felt by players near the effect. Both are expressions worked out every frame, so they can rise and fall.' }),
      exprField({ label: 'Camera shake °', obj: e, key: 'shakeAmt', ek: eek('shakeAmt'), help: 'Shake strength in degrees, e.g. 3 * (1 - linear(0, 15, t)) for a hit that settles. 0 = none.' }),
      shakeOn ? exprField({ label: 'Shake radius', obj: e, key: 'shakeRadius', ek: eek('shakeRadius'), help: 'Blocks: fades out toward this distance (0 = everyone in range).' }) : null,
      el('div', { class: 'field' }, el('label', { text: 'Screen tint' }), el('div', { class: 'ctl' }, flashSel),
        el('div', { class: 'err', 'data-for': eek('flashColor'), hidden: true })),
      exprField({ label: 'Tint alpha', obj: e, key: 'flashAlpha', ek: eek('flashAlpha'), kind: 'alpha', help: 'How strongly the screen is tinted: 0.4 * (1 - linear(0, 6, t)) is a flash. 0 = none.' }),
      flashOn ? exprField({ label: 'Tint radius', obj: e, key: 'flashRadius', ek: eek('flashRadius') }) : null,
      el('div', { class: 'field' }, el('label', { text: 'Vignette' }), el('div', { class: 'ctl' }, vigSel),
        el('div', { class: 'err', 'data-for': eek('vigColor'), hidden: true })),
      exprField({ label: 'Vignette alpha', obj: e, key: 'vigAlpha', ek: eek('vigAlpha'), kind: 'alpha', help: 'Darkens (ink) or tints the edges of the screen: fade(10, 20) * 0.6 for dread, a pulse for a heartbeat. 0 = none.' }),
      vigOn ? exprField({ label: 'Vignette radius', obj: e, key: 'vigRadius', ek: eek('vigRadius') }) : null));

    const postOn = M.POST_KEYS.some((k) => k !== 'postShock' && !isDefault(e, k, '0'));
    const centerSel = el('select', { 'data-ek': eek('postCenter') }, [['effect', 'On the effect'], ['screen', 'Screen centre']]
      .map(([v, t]) => el('option', { value: v, text: t })));
    centerSel.value = e.postCenter;
    centerSel.addEventListener('change', () => { e.postCenter = centerSel.value; changed(); });
    const postField = (key, label, help) => exprField({ label, obj: e, key, ek: eek(key), help });
    box.append(foldSection('post', 'Screen shaders', postOn,
      el('div', { class: 'desc', text: 'Post-processing of the whole picture for players near the effect, like an impact frame on a big hit. Every field is an amount from 0 (off) to about 1, worked out every frame; the strongest effect nearby wins.' }),
      postField('postImpact', 'Impact frame', 'Black-and-white silhouette of the scene: t < 3 ? 1 : 0 for a 3-tick hit frame. Add Invert for the negative version.'),
      postField('postLines', 'Speed lines', 'Flickering lines rushing toward the centre, drawn in the opposite tone of what is under them.'),
      postField('postGrey', 'Desaturate', 'Drains the colour: 1 is grey. fade(10, 20) for a world losing its colour.'),
      postField('postInvert', 'Invert', 'Turns the picture into its negative.'),
      postField('postShockAmt', 'Shockwave', 'Strength of a ring that bends the picture as it passes.'),
      postOn || !isDefault(e, 'postShock', '0') ? postField('postShock', 'Shockwave radius', 'Ring radius in screen heights from the centre: linear(0, 12, t) * 1.5 for a ring that sweeps out.') : null,
      postField('postZoom', 'Zoom blur', 'Smears the picture toward the centre, as if rushing forward.'),
      postField('postWarp', 'Distortion', 'Wavy heat-haze bending of the whole screen.'),
      postField('postChroma', 'Colour split', 'Pulls red and blue apart from the centre outward.'),
      postField('postCracks', 'Cracks', 'Shattered-glass cracks spreading out from the centre as it grows; shards shift a little.'),
      el('div', { class: 'field' }, el('label', { text: 'Centre' }), el('div', { class: 'ctl' }, centerSel),
        el('div', { class: 'err', 'data-for': eek('postCenter'), hidden: true })),
      postOn ? exprField({ label: 'Shader radius', obj: e, key: 'postRadius', ek: eek('postRadius'), help: 'Blocks: fades out toward this distance (0 = everyone in range).' }) : null));

    // palette
    const pal = el('div', { class: 'rowlist' });
    e.palette.forEach((p, idx) => {
      const ekN = errKey('palette', idx, 'name'), ekH = errKey('palette', idx, 'hex');
      const valid = /^#?[0-9a-fA-F]{6}$/.test(p.hex);
      const picker = el('input', { type: 'color', value: valid ? '#' + p.hex.replace('#', '').toLowerCase() : '#ffffff' });
      const name = el('input', { value: p.name, 'data-ek': ekN, spellcheck: 'false', title: 'Name layers use to pick this colour' });
      const hex = el('input', { value: p.hex, 'data-ek': ekH, class: 'mono' });
      picker.addEventListener('input', () => { p.hex = picker.value; hex.value = picker.value; edited(); });
      hex.addEventListener('input', () => {
        p.hex = hex.value.trim();
        if (/^#?[0-9a-fA-F]{6}$/.test(p.hex)) picker.value = '#' + p.hex.replace('#', '').toLowerCase();
        edited();
      });
      name.addEventListener('change', () => {
        const old = p.name, nw = name.value.trim();
        p.name = nw;
        S.effect.layers.forEach((l) => ['color', 'color2', 'color3', 'colorTo', 'color2To', 'color3To'].forEach((k) => { if (l[k] === old) l[k] = nw; }));
        if (S.effect.flashColor === old) S.effect.flashColor = nw;
        if (S.effect.vigColor === old) S.effect.vigColor = nw;
        S.effect.texts.forEach((tx) => { if (tx.color === old) tx.color = nw; });
        changed();
      });
      const del = el('button', {
        class: 'lbtn', text: '✕', title: 'Remove colour',
        onclick: () => { e.palette.splice(idx, 1); changed(); },
      });
      pal.append(el('div', { class: 'item pal' }, picker, name, hex, del,
        el('div', { class: 'err', 'data-for': ekN, hidden: true }), el('div', { class: 'err', 'data-for': ekH, hidden: true })));
    });
    box.append(section([el('span', { text: 'Palette' }), el('span', null, el('button', {
      class: 'small', text: 'Theme ▾', title: 'Recolour main / core / ink in one go',
      onclick: (ev) => showPopup(ev.currentTarget, THEMES.map(([label, main, core, ink]) => el('div', {
        class: 'mitem', onclick: () => { hidePopup(); applyTheme(main, core, ink); },
      }, el('span', { class: 'theme-sw' }, [main, core, ink].map((h) => el('i', { style: `background:${h}` }))), el('div', { class: 'mt', text: label })))),
    }), ' ', el('button', {
      class: 'small', text: '+ Colour',
      onclick: () => {
        let k = e.palette.length + 1;
        while (e.palette.some((p) => p.name === 'color' + k)) k++;
        e.palette.push({ name: 'color' + k, hex: '#ffffff' });
        changed();
      },
    }))], el('div', { class: 'desc', text: 'Named colours. Layers pick from these, so changing one here recolours every layer that uses it.' }), pal));

    // params
    const first = e.directional ? 6 : 0, max = 9 - first;
    const params = el('div', { class: 'rowlist' });
    if (e.params.length) params.append(el('div', { class: 'item par head' }, el('span', { text: 'Name' }), el('span', { text: 'Default' }), el('span', { text: 'Preview' }), el('span')));
    e.params.forEach((p, idx) => {
      const ekN = errKey('param', idx, 'name'), ekD = errKey('param', idx, 'def');
      const name = el('input', { value: p.name, 'data-ek': ekN, spellcheck: 'false', title: `Index ${first + idx} in EffectParams` });
      const def = el('input', { value: p.def, 'data-ek': ekD, class: 'mono', title: 'Used when the ability code does not pass a value' });
      const prev = el('input', { type: 'number', step: 'any', value: p.preview, title: 'Value used in this preview' });
      name.addEventListener('change', () => { const old = p.name; p.name = name.value.trim(); renameRefs(old, p.name); changed(); });
      def.addEventListener('input', () => { p.def = def.value.trim(); edited(); });
      prev.addEventListener('input', () => { p.preview = prev.value; renderPreview(); commitSoon(); });
      const note = el('input', { value: p.note, placeholder: `param ${first + idx}: what it is for`, class: 'note' });
      note.addEventListener('input', () => { p.note = note.value; commitSoon(); });
      params.append(el('div', { class: 'item par' }, name, def, prev,
        el('button', { class: 'lbtn', text: '✕', title: 'Remove param', onclick: () => { e.params.splice(idx, 1); changed(); } }),
        note, el('div', { class: 'err', 'data-for': ekN, hidden: true }), el('div', { class: 'err', 'data-for': ekD, hidden: true })));
    });
    box.append(section([el('span', { text: 'Params' }), el('button', {
      class: 'small', text: '+ Param', disabled: e.params.length >= max,
      onclick: () => {
        let k = e.params.length + 1;
        while (e.params.some((p) => p.name === 'p' + k)) k++;
        e.params.push({ name: 'p' + k, def: '1', preview: '1', note: '' });
        changed();
      },
    })], el('div', { class: 'desc', text: `Numbers the ability passes when it plays the effect (a radius, a strength…). Use them like any name. ${e.directional ? 'Start → end effects keep 0-5 for the points, so params are 6-8.' : 'Up to 9.'}` }), params));

    // vars
    const vars = el('div', { class: 'rowlist' });
    e.vars.forEach((v, idx) => {
      const ekN = errKey('var', idx, 'name'), ekE = errKey('var', idx, 'expr');
      const name = el('input', { value: v.name, 'data-ek': ekN, spellcheck: 'false' });
      const ex = el('input', { value: v.expr, 'data-ek': ekE, class: 'expr', spellcheck: 'false' });
      name.addEventListener('change', () => { const old = v.name; v.name = name.value.trim(); renameRefs(old, v.name); changed(); });
      ex.addEventListener('input', () => { v.expr = ex.value; edited(); });
      vars.append(el('div', { class: 'item var' }, name, ex,
        el('button', { class: 'lbtn', text: '✕', title: 'Remove variable', onclick: () => { e.vars.splice(idx, 1); changed(); } }),
        el('div', { class: 'err', 'data-for': ekN, hidden: true }), el('div', { class: 'err', 'data-for': ekE, hidden: true })));
    });
    box.append(section([el('span', { text: 'Variables' }), el('button', {
      class: 'small', text: '+ Variable',
      onclick: () => {
        let k = e.vars.length + 1;
        while (e.vars.some((x) => x.name === 'v' + k)) k++;
        e.vars.push({ name: 'v' + k, expr: 'easeOut(linear(0, 20, t))' });
        changed();
      },
    })], el('div', { class: 'desc', text: 'Named values worked out once per frame and usable in every layer (and in later variables). Good for a shared grow-in or fade: a = fade(5, 10).' }), vars));
    refreshLight();
  }

  // ------------------------------------------------------------------------------------------------------------
  // cutscene tab

  function cutsceneInspector(box) {
    const e = S.effect, cs = e.cutscene;
    const cek = (k) => errKey('cutscene', null, k);
    const errRow = (k) => el('div', { class: 'err', 'data-for': cek(k), hidden: true });
    const toggle = el('input', { type: 'checkbox', checked: cs.enabled, 'data-ek': cek('enabled') });
    toggle.addEventListener('change', () => {
      cs.enabled = toggle.checked;
      if (cs.enabled && !cs.keys.length) {
        // start with a slow swing round the stand-in
        const a = CAM.newKey(0), b = CAM.newKey(e.duration);
        Object.assign(b, { x: -4, z: 5, yaw: -141 });
        cs.keys.push(a, b);
        S.selKey = 0;
      }
      if (cs.enabled) { e.infinite = false; e.directional = false; }
      if (!cs.enabled) S.cineView = false;
      changed();
      renderPreview();
    });
    box.append(section('Cutscene',
      el('div', { class: 'field' }, el('label', { text: 'This is a cutscene' }), el('div', { class: 'ctl' }, toggle),
        el('div', { class: 'help', text: 'A cutscene flies the viewers\' camera along a path while everything in the Layer and Effect tabs plays at the place it is played (or on the player it is played on). The player stands still while watching.' })),
      cs.enabled ? textField('Id', cs, 'id', {
        ek: cek('id'), placeholder: M.cutsceneId(Object.assign({}, e, { cutscene: Object.assign({}, cs, { id: '' }) })),
        help: `Saved as data/lotmcraft/cutscenes/${M.cutsceneId(e)}.json; played as lotmcraft:${M.cutsceneId(e)}. Empty: from the effect name.`,
      }) : null,
      cs.enabled ? el('div', { class: 'desc' }, `Length: ${e.duration} ticks (${(e.duration / 20).toFixed(1)} s) - set it as the Duration in the Effect tab.`) : null,
      errRow('infinite'), errRow('directional')));
    if (!cs.enabled) return;

    const who = selectField('Shown to', cs, 'audience', M.AUDIENCES, 'Who gets the cutscene. Code and /cutscene play can override it per play.');
    box.append(section('Who sees it', who,
      cs.audience === 'radius' ? numberField('Radius (blocks)', cs, 'radius', { min: 1, max: 512, help: 'Players in the same dimension within this distance of where it is played. At most 512.' }) : null,
      cs.audience === 'subject' ? el('div', { class: 'desc', text: 'Played at a place without a player (/cutscene at, or code with a null subject), it shows to nobody.' }) : null,
      errRow('radius')));

    box.append(section('While watching',
      boolField('Can skip', cs, 'skippable', 'On: viewers can leave it early by holding Sneak (a hint shows in the corner). Off: they are kept in it until it ends.'),
      boolField('No damage', cs, 'invulnerable', 'Viewers take no damage while they watch, and mobs stop targeting them. Off: they can be hurt (and dying ends the cutscene).'),
      boolField('Hide the HUD', cs, 'hideHud', 'Hotbar, crosshair, chat and the rest are hidden; titles and captions still show.'),
      boolField('Letterbox', cs, 'bars', 'Black bars slide in at the top and bottom.'),
      numberField('Fade in (ticks)', cs, 'fadeIn', { min: 0, max: 200, help: 'Starts black and fades in. 0 = no fade.' }),
      numberField('Fade out (ticks)', cs, 'fadeOut', { min: 0, max: 200, help: 'Fades to black at the end; the game view then fades back in.' })));

    // camera
    const keys = el('div', { class: 'keylist' });
    const order = cs.keys.map((k, i) => i).sort((a, b) => cs.keys[a].t - cs.keys[b].t || a - b);
    order.forEach((idx, pos) => {
      const k = cs.keys[idx];
      const kek = (f) => errKey('key', idx, f);
      const num = (f, label, step = 0.1) => {
        const i = el('input', { type: 'number', step, value: String(k[f]), 'data-ek': kek(f), title: label });
        i.addEventListener('input', () => { const v = Number(i.value); if (Number.isFinite(v)) { k[f] = v; edited(); } });
        i.addEventListener('change', () => { if (f === 't') changed(); });
        return el('label', null, label, i);
      };
      const ease = el('select', { title: 'How the camera arrives at this key from the one before' }, CAM.EASES.map(([v, t]) => el('option', { value: v, text: t })));
      ease.value = k.ease;
      ease.addEventListener('change', () => { k.ease = ease.value; changed(); });
      const tIn = el('input', { type: 'number', step: 1, min: 0, max: e.duration, value: String(k.t), 'data-ek': kek('t'), title: 'Tick' });
      tIn.addEventListener('input', () => { const v = Number(tIn.value); if (Number.isFinite(v)) { k.t = v; S.t = v; edited(); } });
      tIn.addEventListener('change', () => changed());
      const grid = cs.lookAt
        ? [num('x', 'x'), num('y', 'y'), num('z', 'z'), num('fov', 'fov', 1), num('tx', 'look x'), num('ty', 'look y'), num('tz', 'look z'), num('roll', 'roll', 1)]
        : [num('x', 'x'), num('y', 'y'), num('z', 'z'), num('fov', 'fov', 1), num('yaw', 'yaw', 1), num('pitch', 'pitch', 1), num('roll', 'roll', 1)];
      keys.append(el('div', { class: 'key' + (idx === S.selKey ? ' sel' : ''), 'data-key': idx },
        el('div', { class: 'khead' },
          el('span', { class: 'kn', text: String(pos + 1) }),
          el('span', { class: 'dim', text: 't' }), tIn, ease,
          el('button', { class: 'lbtn', text: '◎', title: 'Go to this key and look through the camera', onclick: () => { selectKey(idx); if (!S.cineView) camPreset('cine'); } }),
          el('button', { class: 'lbtn', text: '⤓', title: 'Set this key from the current view (orbit the preview to frame the shot first)', onclick: () => { keyFromView(k); S.selKey = idx; changed(); toast(`Key ${pos + 1} set from the view`); } }),
          el('button', { class: 'lbtn', text: '✕', title: 'Remove key', onclick: () => { cs.keys.splice(idx, 1); S.selKey = -1; changed(); } })),
        el('div', { class: 'kgrid' }, grid),
        el('div', { class: 'err', 'data-for': kek('t'), hidden: true }), el('div', { class: 'err', 'data-for': kek('ease'), hidden: true })));
      keys.lastChild.querySelector('.khead').addEventListener('click', (ev) => { if (ev.target.closest('input, select, button')) return; selectKey(idx); });
    });
    box.append(section([el('span', { text: 'Camera path' }), el('span', null,
      el('button', { class: 'small' + (S.cineView ? ' primary' : ''), text: '🎥 Look through', title: 'Look through the cutscene camera (6)', onclick: () => camPreset('cine') }), ' ',
      el('button', { class: 'small primary', text: '+ Key from view', title: 'A key at the current tick from what the preview shows now', onclick: addKeyFromView }))],
      el('div', { class: 'desc', text: 'Frame a shot in the preview (orbit, pan, zoom), scrub to a tick and press "+ Key from view". Keys are relative to where the cutscene is played: the stand-in\'s feet. Drag the ◆ marks in the Tracks to retime them.' }),
      boolField('Smooth path', cs, 'smooth', 'Curves through the keys (on) or flies straight from key to key (off).'),
      boolField('Look at a point', cs, 'lookAt', 'Each key aims at a point (look x / y / z) instead of having its own yaw and pitch: easy orbits round a subject.'),
      boolField('Turn with the player', cs, 'turnWithYaw', 'The whole path (and the effect) turns with the facing it is played with, so "in front of the player" stays in front. Try it with the Facing slider in the preview.'),
      el('div', { class: 'desc', text: 'Ease: how the camera arrives at a key. Cut jumps to it. Yaw takes the short way round, so a full circle needs a key at least every 180°.' }),
      errRow('keys'), keys));

    // captions
    const caps = el('div', { class: 'rowlist caplist' });
    if (cs.captions.length) caps.append(el('div', { class: 'item cap head' }, ['At tick', 'Ticks', 'Text', ''].map((x) => el('span', { text: x }))));
    cs.captions.forEach((c, idx) => {
      const ek2 = (f) => errKey('caption', idx, f);
      const n = (f, title) => {
        const i = el('input', { type: 'number', step: 1, min: 0, value: String(c[f]), title });
        i.addEventListener('input', () => { const v = Number(i.value); if (Number.isFinite(v)) { c[f] = v; edited(); } });
        return i;
      };
      const tx = el('input', { value: c.text, 'data-ek': ek2('text'), title: 'Shown centred above the bottom bar. A lang key works too.' });
      tx.addEventListener('input', () => { c.text = tx.value; edited(); });
      caps.append(el('div', { class: 'item cap', 'data-caption': idx }, n('t', 'Tick it appears'), n('len', 'How many ticks it stays'), tx,
        el('button', { class: 'lbtn', text: '✕', title: 'Remove caption', onclick: () => { cs.captions.splice(idx, 1); changed(); } }),
        el('div', { class: 'err', 'data-for': ek2('text'), hidden: true })));
    });
    box.append(section([el('span', { text: 'Captions' }), el('button', {
      class: 'small', text: '+ Caption', title: 'A caption at the current tick',
      onclick: () => { cs.captions.push(M.newCaption(Math.min(S.t, e.duration - 1))); changed(); },
    })], el('div', { class: 'desc', text: 'Subtitle lines at ticks. They fade in and out over 5 ticks.' }), caps));

    // server commands
    const cmds = el('div', { class: 'rowlist cmdlist' });
    if (cs.commands.length) cmds.append(el('div', { class: 'item cmd head' }, ['At tick', 'Runs as', '', ''].map((x) => el('span', { text: x }))));
    cs.commands.forEach((c, idx) => {
      const mek = (f) => errKey('command', idx, f);
      const tIn = el('input', { type: 'number', step: 1, min: 0, max: e.duration, value: String(c.t), 'data-ek': mek('t'), title: 'Tick it runs at' });
      tIn.addEventListener('input', () => { const v = Number(tIn.value); if (Number.isFinite(v)) { c.t = v; edited(); } });
      const as = el('select', { title: 'Who runs it: @s, ~ ~ ~ and the permission come from this' }, M.COMMAND_AS.map(([v, t]) => el('option', { value: v, text: t })));
      as.value = c.as;
      as.addEventListener('change', () => { c.as = as.value; changed(); });
      const cmd = el('input', { value: c.cmd, class: 'mono', spellcheck: 'false', 'data-ek': mek('cmd'), placeholder: 'summon minecraft:zombie ~ ~ ~5', title: 'One command, with or without the /' });
      cmd.addEventListener('input', () => { c.cmd = cmd.value; edited(); });
      cmds.append(el('div', { class: 'item cmd', 'data-command': idx }, tIn, as,
        el('button', { class: 'lbtn', text: '✕', title: 'Remove command', onclick: () => { cs.commands.splice(idx, 1); changed(); } }),
        cmd, el('div', { class: 'err', 'data-for': mek('t'), hidden: true }), el('div', { class: 'err', 'data-for': mek('cmd'), hidden: true })));
    });
    box.append(section([el('span', { text: 'Commands' }), el('button', {
      class: 'small', text: '+ Command', title: 'A server command at the current tick',
      onclick: () => { cs.commands.push(M.newCommand(Math.min(S.t, e.duration))); changed(); },
    })], el('div', { class: 'desc', text: 'Server commands at ticks: summon the monster, light the fire, give the item, move the player. They run once per showing with op level 2, even if viewers skip. "The server" runs at the cutscene\'s place; "each player watching" runs once per viewer with @s = that player. The preview lists them (⌘) as they would run.' }), cmds));
  }

  function referencePanel(box) {
    const e = S.effect;
    const table = (rows) => el('table', null, rows.map(([a, b]) => el('tr', null, el('td', { text: a }), el('td', { text: b }))));
    const sec = el('div', { class: 'section ref' });
    sec.append(el('p', { text: 'Every number field is an expression. Type a number, or a formula using the names below. Click a name to copy it.' }));
    sec.append(el('h4', { text: 'Time and the entity' }));
    sec.append(table(Object.entries(X.BUILTINS)));
    sec.append(el('h4', { text: 'In layers' }));
    sec.append(table([['i', 'copy number 0, 1, 2… (Repeat)'], ['n', 'how many copies (Repeat)'], ['lt', 'layer time: ticks since the layer starts × its speed (Timing)'], ['lp', 'layer progress 0 → 1 over its length (Timing)'], ['s', '0 → 1 along a Curve (curve fields only)']]));
    if (e.params.length || e.vars.length) {
      sec.append(el('h4', { text: 'This effect' }));
      sec.append(table([...e.params.map((p) => [p.name, `param (default ${p.def})${p.note ? ' - ' + p.note : ''}`]), ...e.vars.map((v) => [v.name, `= ${v.expr}`])]));
    }
    sec.append(el('h4', { text: 'Functions' }));
    sec.append(table(Object.entries(X.FUNCTIONS).map(([n, [lo, hi, d]]) => {
      const special = { keys: 'x, x0,v0, …', lkeys: 'x, x0,v0, …', fade: 'in, out', remap: 'x, a, b, c, d', fadeIO: 'x, len, in, out' };
      const args = special[n] || ['x', 'a, b', 'a, b, x'][Math.max(0, Math.min(2, lo - 1))];
      return [`${n}(${hi === 1 ? 'x' : args})`, d];
    })));
    sec.append(el('h4', { text: 'Operators' }));
    sec.append(table([['+ - * / %', 'arithmetic (% is remainder)'], ['< > <= >= == !=', 'comparisons give 1 or 0'], ['&& || !', 'and, or, not'], ['a ? b : c', 'b if a is not 0, else c'], ['pow(x, p)', 'powers (there is no ^)']]));
    sec.append(el('h4', { text: 'Anchors' }));
    sec.append(table(M.ANCHORS));
    sec.append(el('h4', { text: 'Orientations' }));
    sec.append(table(M.ORIENTS));
    sec.append(el('h4', { text: 'Angles and axes' }));
    sec.append(el('p', { text: 'Angles are in degrees in fields, radians inside sin/cos (use rad()). Minecraft axes: y is up, +z is south, yaw 0 faces +z. 1 unit = 1 block.' }));
    sec.querySelectorAll('td:first-child').forEach((td) => {
      td.style.cursor = 'copy';
      td.title = 'Copy';
      td.addEventListener('click', () => copyText(td.textContent.replace(/\(.*$/, '(')));
    });
    box.append(sec);
  }

  /** Shows sound [idx] in the Effect tab. */
  function focusSound(idx) {
    focusRow('effect', 'sounds', `[data-sound="${idx}"]`);
  }
  /** Opens [tab] (and fold [fold]) and flashes the inspector row matching [selector]. */
  function focusRow(tab, fold, selector) {
    S.tab = tab;
    if (fold) S.folds[fold] = true;
    renderInspector();
    const row = document.querySelector(`#inspector ${selector}`);
    if (row) {
      row.scrollIntoView({ block: 'center' });
      row.classList.add('flash-row');
      setTimeout(() => row.classList.remove('flash-row'), 900);
      const i = row.querySelector('input');
      if (i) i.focus();
    }
  }

  // ------------------------------------------------------------------------------------------------------------
  // preview settings

  function renderPreview() {
    const body = $('previewBody');
    body.textContent = '';
    body.classList.toggle('collapsed', !S.previewOpen);
    $('previewToggle').textContent = S.previewOpen ? 'Preview ▾' : 'Preview ▸';
    const sc = S.scene, e = S.effect;
    const changedPrefs = () => savePrefs();
    /**
     * A slider with a number box beside it. Typed values may go past the slider's ends up to [lo]..[hi];
     * [wrap] wraps angles into min..max instead (e.g. 270° facing becomes -90°).
     */
    const range = (label, min, max, step, get, set, unit = '', { lo = min, hi = max, wrap = false } = {}) => {
      const r = el('input', { type: 'range', min, max, step, value: String(get()) });
      const num = el('input', { type: 'number', class: 'num', step, value: fmt(get()), title: `Type a value (${fmt(lo)} to ${fmt(hi)}${unit})` });
      const show = (fromBox) => {
        r.value = String(Math.max(min, Math.min(max, get())));
        if (!fromBox) num.value = fmt(get());
      };
      const apply = (v, fromBox) => {
        if (!Number.isFinite(v)) return;
        if (wrap && (v < min || v > max)) v = ((v - min) % (max - min) + (max - min)) % (max - min) + min;
        else v = Math.max(lo, Math.min(hi, v));
        set(v);
        show(fromBox);
        changedPrefs();
      };
      r.addEventListener('input', () => apply(Number(r.value), false));
      r.addEventListener('dblclick', () => apply(0, false));
      num.addEventListener('input', () => { if (num.value.trim() !== '') apply(Number(num.value), true); });
      num.addEventListener('change', () => show(false));
      num.addEventListener('keydown', (ev) => { ev.stopPropagation(); if (ev.key === 'Enter') num.blur(); });
      return el('div', { class: 'row' }, el('label', { text: label }), r, el('span', { class: 'numwrap' }, num, unit ? el('span', { class: 'unit', text: unit }) : null));
    };
    if (isCut()) {
      body.append(el('div', { class: 'note', text: 'Cutscene: the stand-in is the player it is played on. They stand still while they watch.' }));
      body.append(range('Facing', -180, 180, 1, () => sc.yaw, (v) => { sc.yaw = v; }, '°', { wrap: true }));
      if (followsEntity(e)) body.append(range('Height', 0.4, 6, 0.1, () => sc.height, (v) => { sc.height = v || 1.8; }, '', { lo: 0.1, hi: 64 }));
    } else if (!e.directional) {
      const mo = el('select', { title: 'Move the entity to test how the effect follows it (or stays behind)' },
        Object.entries(MOTIONS).map(([k, m]) => el('option', { value: k, text: m.label })));
      mo.value = sc.motion in MOTIONS ? sc.motion : 'still';
      mo.addEventListener('change', () => { sc.motion = mo.value; changedPrefs(); renderPreview(); });
      body.append(el('div', { class: 'row wide' }, el('label', { text: 'Entity moves' }), mo));
      if (sc.motion !== 'still') body.append(range('Move speed', 0.25, 3, 0.05, () => sc.motionSpeed, (v) => { sc.motionSpeed = v || 1; }, '×', { lo: 0.05, hi: 10 }));
    }
    if (isCut()) {
      // set above
    } else if (followsEntity(e)) {
      body.append(range('Facing', -180, 180, 1, () => sc.yaw, (v) => { sc.yaw = v; }, '°', { wrap: true }));
      body.append(range('Look up/down', -90, 90, 1, () => sc.pitch, (v) => { sc.pitch = v; }, '°'));
      body.append(range('Height', 0.4, 6, 0.1, () => sc.height, (v) => { sc.height = v || 1.8; }, '', { lo: 0.1, hi: 64 }));
    } else {
      body.append(el('div', { class: 'note', text: e.directional ? 'Start → end effect: played at the start point; set the end point below.' : 'Not following an entity: it stays where it was played and sees yaw 0 and player sizes.' }));
    }
    const cb = (label, key) => {
      const i = el('input', { type: 'checkbox', checked: !!sc[key] });
      i.addEventListener('change', () => { sc[key] = i.checked; changedPrefs(); });
      return el('label', { class: 'check' }, i, label);
    };
    body.append(el('div', { class: 'row wide' }, el('label', { text: 'Show' }), el('div', { class: 'checks' }, cb('Entity', 'entity'), cb('Ground', 'ground'), cb('Grid', 'grid'))));
    const bg = el('select', null, Object.entries(VFX.BACKGROUNDS).map(([k, b]) => el('option', { value: k, text: b.label })));
    bg.value = sc.bg;
    bg.addEventListener('change', () => { sc.bg = bg.value; changedPrefs(); renderPreview(); });
    const skyCol = sc.bg === 'custom' ? el('input', { type: 'color', value: sc.sky || '#203048', title: 'Sky colour' }) : null;
    if (skyCol) skyCol.addEventListener('input', () => { sc.sky = skyCol.value; changedPrefs(); });
    body.append(el('div', { class: 'row wide' }, el('label', { text: 'Sky' }), el('div', { class: 'checks' }, bg, skyCol)));
    const blips = cb('Blips', 'blips');
    blips.title = 'Beep when a sound fires (the real sounds only play in game)';
    body.append(el('div', { class: 'row wide' }, el('label', { text: 'Sounds' }), el('div', { class: 'checks' }, blips)));
    const seed = el('input', { type: 'number', value: String(S.seed), min: 0, max: 1023, step: 1 });
    seed.addEventListener('input', () => { S.seed = Math.max(0, Math.min(1023, Math.round(Number(seed.value) || 0))); changedPrefs(); });
    body.append(el('div', { class: 'row' }, el('label', { text: 'Seed', title: 'In game every play gets a random seed (0-1023)' }), seed,
      el('button', { class: 'small', text: '🎲', title: 'Random seed', onclick: () => { S.seed = Math.floor(Math.random() * 1024); seed.value = String(S.seed); changedPrefs(); } })));
    if (e.directional) {
      const xyz = el('div', { class: 'xyz' }, [0, 1, 2].map((k) => {
        const i = el('input', { type: 'number', step: 0.5, value: String(sc.end[k]), title: 'xyz'[k] });
        i.addEventListener('input', () => { sc.end[k] = Number(i.value) || 0; changedPrefs(); });
        return i;
      }));
      body.append(el('div', { class: 'row wide' }, el('label', { text: 'End point' }), xyz));
    }
    if (e.params.length) {
      const first = e.directional ? 6 : 0;
      e.params.forEach((p, idx) => {
        const i = el('input', { type: 'number', step: 'any', value: p.preview, title: `param ${first + idx}` });
        i.addEventListener('input', () => { p.preview = i.value; commitSoon(); });
        body.append(el('div', { class: 'row wide' }, el('label', { text: p.name, title: p.note || '' }), i));
      });
    }
    body.append(el('div', { class: 'row wide' }, el('label', { text: 'Camera' }), el('div', { class: 'checks wrap' },
      el('button', { class: 'small', text: 'Fit (F)', onclick: fitView }),
      el('button', { class: 'small', text: 'Front', title: 'Look at the entity from the front (1)', onclick: () => camPreset('front') }),
      el('button', { class: 'small', text: 'Side', title: '(2)', onclick: () => camPreset('side') }),
      el('button', { class: 'small', text: 'Back', title: '(3)', onclick: () => camPreset('back') }),
      el('button', { class: 'small', text: 'Top', title: '(4)', onclick: () => camPreset('top') }),
      el('button', { class: 'small', text: 'Eyes', title: 'First person: what the player sees (5). Drag to leave it.', onclick: () => camPreset('eyes') }),
      isCut() ? el('button', {
        class: 'small' + (S.cineView ? ' primary' : ''), text: '🎥 Cutscene', title: 'Look through the cutscene camera (6). Drag to leave it.',
        onclick: () => camPreset('cine'),
      }) : null,
      el('button', { class: 'small', text: 'Reset', onclick: () => vp && vp.resetCamera() }),
      el('button', { class: 'small', text: 'PNG', title: 'Save a picture of the preview', onclick: saveSnapshot }))));
  }

  /** Entity motion for testing (positions in blocks, t in ticks; ~0.22 blocks a tick is walking speed). */
  const MOTIONS = {
    still: { label: 'Stands still' },
    circle: { label: 'Walks in a circle' },
    line: { label: 'Walks back and forth' },
    strafe: { label: 'Steps side to side' },
    jump: { label: 'Jumps' },
    look: { label: 'Looks around' },
  };
  /** Where the entity is at tick t: { pos, yaw, pitch }. */
  function pose(t) {
    const sc = S.scene, e = S.effect;
    const out = { pos: [0, 0, 0], yaw: sc.yaw, pitch: sc.pitch };
    if (e.directional || isCut() || !(sc.motion in MOTIONS)) return out;
    const v = 0.216 * (sc.motionSpeed || 1), y0 = sc.yaw * DEG;
    const fwd = [-Math.sin(y0), Math.cos(y0)], right = [-Math.cos(y0), -Math.sin(y0)];
    const pingpong = (d, len) => { const m = d % (2 * len); return m < len ? [m, 1] : [2 * len - m, -1]; };
    if (sc.motion === 'circle') {
      const r = 3, a = (v * t) / r;
      // starts at the origin heading where the entity faces, curving left
      const lx = r - r * Math.cos(a), lz = r * Math.sin(a);
      out.pos = [fwd[0] * lz - right[0] * lx, 0, fwd[1] * lz - right[1] * lx];
      out.yaw = sc.yaw - a / DEG;
    } else if (sc.motion === 'line') {
      const [d, dir] = pingpong(v * t, 6);
      out.pos = [fwd[0] * d, 0, fwd[1] * d];
      if (dir < 0) out.yaw = sc.yaw + 180;
    } else if (sc.motion === 'strafe') {
      const [d] = pingpong(v * 0.8 * t + 2, 4);
      out.pos = [right[0] * (d - 2), 0, right[1] * (d - 2)];
    } else if (sc.motion === 'jump') {
      const k = (v / 0.216) * 0.12, ph = (t * k) % (Math.PI * 1.6);
      out.pos = [0, ph < Math.PI ? Math.sin(ph) * 1.25 : 0, 0];
    } else if (sc.motion === 'look') {
      const k = v / 0.216;
      out.yaw = sc.yaw + Math.sin(t * 0.05 * k) * 70;
      out.pitch = Math.max(-89, Math.min(89, sc.pitch + Math.sin(t * 0.083 * k + 1) * 35));
    }
    while (out.yaw > 180) out.yaw -= 360;
    while (out.yaw < -180) out.yaw += 360;
    return out;
  }
  /** Where the effect is drawn: on the entity when it follows it, else where it was played. */
  const effectOrigin = (p) => (followsEntity(S.effect) ? p.pos : [0, 0, 0]);

  function camPreset(name) {
    if (!vp) return;
    if (name === 'cine') {
      if (!isCut()) { toast('Turn the effect into a cutscene first (Cutscene tab)'); return; }
      if (!S.effect.cutscene.keys.length) { toast('Add a camera key first (Cutscene tab: + Key from view)'); return; }
      S.cineView = !S.cineView;
      renderPreview();
      return;
    }
    if (S.cineView) { S.cineView = false; vp.cine = null; renderPreview(); }
    const p = pose(S.t), o = effectOrigin(p);
    if (name === 'eyes') {
      if (!followsEntity(S.effect) && S.effect.directional) { toast('Start → end effects have no entity to look from'); return; }
      vp.fp = true;
      return;
    }
    vp.preset(name, followsEntity(S.effect) ? p.yaw : S.scene.yaw, [o[0], (followsEntity(S.effect) ? S.scene.height : 1.8) * 0.6 + o[1], o[2]]);
    if (name === 'top') vp.dist = Math.max(vp.dist, 8);
  }

  // ------------------------------------------------------------------------------------------------------------
  // timeline + drawing

  function timeEnd() {
    const e = S.effect;
    return e.infinite ? Math.max(e.duration * 4, 200) : Math.max(1, e.duration);
  }

  function setupCanvas(c, t) {
    const e = S.effect, sc = S.scene, T = Math.max(1, e.duration), F = Math.fround;
    // floats, as in game
    t = F(t);
    c.t = t;
    c.T = T;
    c.infinite = !!e.infinite;
    c.life = e.infinite ? F(F(t % T) / T) : Math.min(1, F(t / T));
    c.seed = S.seed;
    const p = pose(t), o = effectOrigin(p);
    if (followsEntity(e)) {
      c.height = sc.height;
      c.width = sc.height / 3;
      c.eye = sc.height * 0.9;
      c.yaw = p.yaw;
      const yr = p.yaw * DEG, pr = p.pitch * DEG;
      c.lookX = -Math.sin(yr) * Math.cos(pr);
      c.lookY = -Math.sin(pr);
      c.lookZ = Math.cos(yr) * Math.cos(pr);
    } else {
      // like VfxEffect.setBaseYaw: a cutscene turns its effect to the play yaw
      const by = F(playYaw()), yr = F(by * F(Math.PI / 180));
      c.height = 1.8; c.width = 0.6; c.eye = 1.62; c.yaw = by;
      c.lookX = F(-Math.sin(yr)); c.lookY = 0; c.lookZ = F(Math.cos(yr));
    }
    if (e.directional) { c.endX = sc.end[0]; c.endY = sc.end[1]; c.endZ = sc.end[2]; } else { c.endX = 0; c.endY = 0; c.endZ = 0; }
    const params = new Array(9).fill(-1);
    const first = e.directional ? 6 : 0;
    e.params.forEach((p, i) => {
      const v = parseFloat(p.preview);
      params[first + i] = Number.isFinite(v) ? v : parseFloat(p.def);
    });
    c.params = params;
    // where the entity was [age] ticks ago, relative to now (VfxEffect records this in game); clamped to the start
    c.pastFn = followsEntity(e) ? (age) => {
      const q = pose(Math.max(0, t - age)).pos;
      return [q[0] - p.pos[0], q[1] - p.pos[1], q[2] - p.pos[2]];
    } : null;
    // model layers' meshes, by name (the texture only counts if its data is here)
    c.models = {};
    e.models.forEach((m) => {
      const mesh = MS.mesh(m.obj);
      if (mesh) c.models[m.name] = Object.assign({}, mesh, { textured: MS.has(m.tex) });
    });
    const eye = vp ? vp.eye() : [0, 2, 8];
    c.camera(F(eye[0] - o[0]), F(eye[1] - o[1]), F(eye[2] - o[2]));
    return o;
  }

  const PASSES = [[false, false], [true, false], [false, true], [true, true]];
  /**
   * Draws the effect at tick t as VfxEffect does: blend, then additive, then the two x-ray passes only if a layer
   * shows through blocks (without x-ray layers the generated code doesn't check for them, so it would draw again).
   * [prevT] is the tick drawn before, for sounds.
   */
  function drawInto(c, t, prevT) {
    c.resetBuffers();
    if (!S.prev || !S.prev.draw) return null;
    setupCanvas(c, t);
    c.prevT = prevT === undefined ? c.t : prevT;
    try {
      PASSES.slice(0, S.prev.xray ? 4 : 2).forEach(([add, xray], k) => {
        c.firstPass = k === 0;
        c.pass(add, xray);
        S.prev.draw(c);
      });
      c.firstPass = false;
      (S.prev.texPasses || []).forEach((tp) => {
        const add = tp.endsWith('+');
        c.texPass(add ? tp.slice(0, -1) : tp, add);
        S.prev.draw(c);
      });
      return null;
    } catch (ex) {
      c.resetBuffers();
      return ex;
    }
  }

  // ---- event feedback: blips for sounds, a list of what fired ----
  let audio = null;
  function blip(snd) {
    if (!S.scene.blips) return;
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      const now = audio.currentTime, o = audio.createOscillator(), g = audio.createGain();
      o.type = 'triangle';
      o.frequency.value = 520 * Math.max(0.5, Math.min(2, snd.pitch || 1));
      const vol = 0.12 * Math.max(0, Math.min(1.5, snd.volume || 1));
      g.gain.setValueAtTime(0, now);
      g.gain.linearRampToValueAtTime(vol, now + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
      o.connect(g).connect(audio.destination);
      o.start(now);
      o.stop(now + 0.25);
    } catch (e) { /* no audio */ }
  }
  function showFired(list) {
    list.forEach((ev) => {
      if (ev.kind === 'spawn') {
        showEvent(`▶ effect ${ev.id}${ev.duration > 0 ? ` for ${fmt(ev.duration)} ticks` : ''}${ev.follow ? ' · on the entity' : ''}`);
        return;
      }
      showEvent(`♪ ${ev.id}  vol ${fmt(ev.volume)} · pitch ${fmt(ev.pitch)}`);
      blip(ev);
    });
  }
  function showEvent(text) {
    const box = $('viewEvents');
    if (!box) return;
    const row = el('div', { class: 'vev', text });
    box.append(row);
    setTimeout(() => row.classList.add('out'), 1400);
    setTimeout(() => row.remove(), 2000);
    while (box.children.length > 6) box.firstChild.remove();
  }
  /** The vignette and screen text the effect asked for this frame, drawn as the game does. */
  function screenOverlay(alive) {
    const vig = $('vignette'), box = $('screenText');
    if (vig) {
      const c = alive ? cv.vignetteCol : 0, a = (c >>> 24) / 255;
      if (a <= 0.002) { if (vig.style.opacity !== '0') vig.style.opacity = '0'; } else {
        const rgb = `${(c >> 16) & 255},${(c >> 8) & 255},${c & 255}`;
        vig.style.background = `radial-gradient(ellipse 75% 75% at 50% 50%, rgba(${rgb},0) 33.33%, rgba(${rgb},${a.toFixed(3)}) 100%)`;
        vig.style.opacity = '1';
      }
    }
    if (!box) return;
    const list = alive ? cv.texts : [];
    const key = JSON.stringify(list);
    if (key === box.dataset.key && box.clientHeight === Number(box.dataset.h)) return;
    box.dataset.key = key;
    box.dataset.h = String(box.clientHeight);
    box.textContent = '';
    const H = box.clientHeight || 400, unit = H / 260;
    const slots = [0.16, 0.40, 0.70].map((y) => { const d = el('div', { class: 'slot', style: `top:${y * 100}%` }); box.append(d); return d; });
    list.forEach((tx) => {
      const c = tx.argb, a = ((c >>> 24) / 255);
      if ((c >>> 24) < 8) return;
      const col = `rgba(${(c >> 16) & 255},${(c >> 8) & 255},${c & 255},${a.toFixed(3)})`;
      const size = Math.max(0.5, Math.min(6, tx.size)) * 9 * unit;
      slots[Math.max(0, Math.min(2, tx.pos))].append(el('div', { class: 'stx-out', style: `color:${col}` },
        tx.title ? el('div', { class: 't', style: `font-size:${size.toFixed(1)}px`, text: tx.title }) : null,
        tx.sub ? el('div', { class: 's', style: `font-size:${(size * 0.6).toFixed(1)}px`, text: tx.sub }) : null));
    });
  }
  function setFlash(argb) {
    const f = $('flash');
    if (!f) return;
    const a = (argb >>> 24) / 255;
    if (a <= 0.002) { if (f.style.opacity !== '0') f.style.opacity = '0'; return; }
    f.style.background = `rgb(${(argb >> 16) & 255},${(argb >> 8) & 255},${argb & 255})`;
    f.style.opacity = String(a);
  }

  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - (S.last || now)) / 1000);
    S.last = now;
    const e = S.effect;
    const end = timeEnd(), gap = e.infinite ? 0 : 12;
    if (S.playing && !S.scrubbing) {
      S.t += dt * 20 * S.speed;
      if (S.t > end + gap) {
        if (S.loop) S.t = 0;
        else { S.t = end; S.playing = false; updatePlay(); }
      }
    }
    const alive = e.infinite || S.t <= e.duration;
    let err = null;
    const shot = cineShot(S.t);
    if (vp) {
      vp.cine = S.cineView && shot ? { eye: [shot.x, shot.y, shot.z], dir: CAM.dir(shot.yaw, shot.pitch), yaw: shot.yaw, roll: shot.roll, fov: shot.fov } : null;
      vp.pathLines = isCut() && !vp.cine ? pathLines(shot) : null;
    }
    cineOverlay();
    // sounds fire when time passes their tick while playing; a jump back (loop, restart) starts over
    const tf = Math.fround(S.t);
    if (!S.playing || tf < S.prevT) S.prevT = S.playing ? -1 : tf;
    if (alive) err = drawInto(cv, S.t, S.prevT); else cv.resetBuffers();
    // cutscene commands run on the server: the preview lists them as their tick passes
    if (S.playing && isCut()) {
      e.cutscene.commands.forEach((c) => {
        if (tf >= c.t && S.prevT < c.t && String(c.cmd).trim()) showEvent(`⌘ ${String(c.cmd).trim().replace(/^\/?/, '/')}${c.as === 'server' ? '' : ` (as ${c.as})`}`);
      });
    }
    S.prevT = tf;
    if (S.playing && cv.fired.length) showFired(cv.fired);
    setFlash(alive ? cv.flashCol : 0);
    screenOverlay(alive);
    const p = pose(S.t), o = effectOrigin(p);
    if (vp) {
      Object.assign(vp.scene, S.scene);
      vp.scene.end = e.directional ? S.scene.end : null;
      const showPose = !e.directional;
      vp.scene.yaw = showPose ? p.yaw : 0;
      vp.scene.pitch = showPose ? p.pitch : 0;
      vp.scene.offset = showPose ? p.pos : [0, 0, 0];
      vp.scene.height = followsEntity(e) ? S.scene.height : 1.8;
      const eyeH = vp.scene.height * 0.9, yr = vp.scene.yaw * DEG, pr = vp.scene.pitch * DEG;
      vp.fpEye = [p.pos[0], p.pos[1] + eyeH, p.pos[2]];
      vp.fpDir = [-Math.sin(yr) * Math.cos(pr), -Math.sin(pr), Math.cos(yr) * Math.cos(pr)];
      vp.shake = alive ? cv.shakeAmt : 0;
      vp.post = alive && cv.postFx ? { v: cv.postFx.v, at: cv.postFx.at, time: S.t } : null;
      vp.render(cv.buffers, o);
    }
    if (T) T.updatePlayhead();
    // runtime error banner
    const msg = err ? `Preview error: ${err.message}` : null;
    if (msg !== S.runtimeError) {
      S.runtimeError = msg;
      $('viewError').hidden = !msg;
      $('viewError').textContent = msg || '';
    }
    // stats
    S.frames++;
    if (now - S.fpsTime > 500) { S.fps = Math.round(S.frames * 1000 / (now - S.fpsTime)); S.frames = 0; S.fpsTime = now; }
    const quads = cv.quads;
    $('viewInfo').innerHTML = `${quads.toLocaleString()} quads${quads > 30000 ? ' <span style="color:#ff6b6b">(heavy)</span>' : ''} · ${S.fps} fps` +
      (S.solo ? ' · <span style="color:#ffd27a">solo</span>' : '') + (alive ? '' : ' · ended') +
      (cv.shakeAmt > 0.01 && alive ? ` · shake ${cv.shakeAmt.toFixed(1)}°` : '') + (vp && vp.fp ? ' · eyes' : '') + (vp && vp.cine ? ' · <span style="color:#57c7ff">cutscene camera</span>' : '') +
      (T && T.recording() ? ' · <span style="color:#ff6b6b">● rec</span>' : '');
    if (!S.scrubbing) $('scrub').value = String(Math.min(S.t, end));
    const secs = (S.t / 20).toFixed(2);
    $('timeLabel').textContent = e.infinite
      ? `t ${S.t.toFixed(1)} · ${secs}s · loops`
      : `t ${Math.min(S.t, e.duration).toFixed(1)} / ${e.duration} · ${secs}s`;
  }

  function updatePlay() {
    $('btnPlay').textContent = S.playing ? '⏸' : '▶';
  }

  // ---- cutscene preview: the path in the scene, and the overlay the game draws ----

  /** Lines for the camera path: the flown curve, each key (and where it looks), and the camera now. */
  function pathLines(now) {
    const cs = S.effect.cutscene, out = [];
    const ks = CAM.prepare(cs.keys);
    if (!ks.length) return null;
    const Y = playYaw();
    const line = (a, b, col) => out.push(a[0], a[1], a[2], col[0], col[1], col[2], col[3], b[0], b[1], b[2], col[0], col[1], col[2], col[3]);
    const P = (sh) => [sh.x, sh.y, sh.z];
    const t0 = ks[0].t, t1 = ks[ks.length - 1].t;
    const steps = Math.max(1, Math.min(400, Math.ceil((t1 - t0) * 2)));
    let prev = null;
    for (let k = 0; k <= steps; k++) {
      const sh = CAM.turn(CAM.sample(ks, t0 + ((t1 - t0) * k) / steps, cs.lookAt, cs.smooth), Y);
      const p = P(sh);
      if (prev && Math.hypot(p[0] - prev[0], p[1] - prev[1], p[2] - prev[2]) < 6) line(prev, p, [0.35, 0.78, 1, 0.75]);
      else if (prev) line(prev, p, [1, 0.55, 0.35, 0.35]); // a cut
      prev = p;
    }
    ks.forEach((k) => {
      const sh = CAM.turn(CAM.sample(ks, k.t, cs.lookAt, cs.smooth), Y);
      const p = P(sh), d = CAM.dir(sh.yaw, sh.pitch), s = 0.15;
      const sel = cs.keys[S.selKey] && cs.keys[S.selKey].t === k.t;
      const col = sel ? [1, 1, 1, 1] : k.ease === 'cut' ? [1, 0.55, 0.35, 0.9] : [0.55, 0.85, 1, 0.9];
      line([p[0] - s, p[1], p[2]], [p[0] + s, p[1], p[2]], col);
      line([p[0], p[1] - s, p[2]], [p[0], p[1] + s, p[2]], col);
      line([p[0], p[1], p[2] - s], [p[0], p[1], p[2] + s], col);
      line(p, [p[0] + d[0] * 0.8, p[1] + d[1] * 0.8, p[2] + d[2] * 0.8], [col[0], col[1], col[2], 0.5]);
    });
    if (now) {
      // the camera now: a small frustum (16:9) with a tick on its top edge
      const e = P(now), d = CAM.dir(now.yaw, now.pitch), yr = now.yaw * DEG, rr = now.roll * DEG;
      const R0 = [-Math.cos(yr), 0, -Math.sin(yr)];
      const U0 = [R0[1] * d[2] - R0[2] * d[1], R0[2] * d[0] - R0[0] * d[2], R0[0] * d[1] - R0[1] * d[0]];
      const c = Math.cos(rr), sn = Math.sin(rr);
      const U = U0.map((v, i) => v * c + R0[i] * sn), R = R0.map((v, i) => v * c - U0[i] * sn);
      const dist = 0.9, h = Math.tan((now.fov * DEG) / 2) * dist, w = h * 16 / 9;
      const corner = (a, b) => [0, 1, 2].map((i) => e[i] + d[i] * dist + R[i] * w * a + U[i] * h * b);
      const cs4 = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)], col = [1, 0.85, 0.35, 0.95];
      cs4.forEach((q, i) => { line(e, q, col); line(q, cs4[(i + 1) % 4], col); });
      line(corner(-0.3, 1), [0, 1, 2].map((i) => e[i] + d[i] * dist + U[i] * h * 1.4), col);
      line(corner(0.3, 1), [0, 1, 2].map((i) => e[i] + d[i] * dist + U[i] * h * 1.4), col);
    }
    return new Float32Array(out);
  }

  /** The letterbox, captions, skip hint and fades over the preview, while looking through the cutscene camera. */
  function cineOverlay() {
    const box = $('cine');
    if (!box) return;
    const on = isCut() && S.cineView;
    box.hidden = !on;
    if (!on) return;
    const cs = S.effect.cutscene, D = S.effect.duration, t = S.t;
    const H = box.clientHeight;
    const smooth = (k) => k * k * (3 - 2 * k);
    const inside = t <= D;
    const kb = inside && cs.bars ? Math.max(0, Math.min(1, Math.min(t, D - t) / 10)) : 0;
    const bh = Math.round(H * 0.11 * smooth(kb));
    box.querySelector('.bar.top').style.height = bh + 'px';
    box.querySelector('.bar.bottom').style.height = bh + 'px';
    const cap = box.querySelector('.caption');
    const live = inside ? cs.captions.filter((c) => t >= c.t && t < c.t + c.len) : [];
    if (live.length) {
      const c = live[live.length - 1];
      cap.textContent = c.text;
      cap.style.opacity = String(Math.max(0, Math.min(1, (t - c.t) / 5, (c.t + c.len - t) / 5)));
      cap.style.bottom = (Math.max(bh, H * 0.06) + 8) + 'px';
    } else cap.style.opacity = '0';
    const skip = box.querySelector('.skip');
    skip.hidden = !(cs.skippable && inside);
    skip.style.bottom = (bh + 8) + 'px';
    let fade = 0;
    if (inside) {
      if (cs.fadeIn > 0 && t < cs.fadeIn) fade = 1 - t / cs.fadeIn;
      if (cs.fadeOut > 0 && t > D - cs.fadeOut) fade = Math.max(fade, (t - (D - cs.fadeOut)) / cs.fadeOut);
    } else if (cs.fadeOut > 0) {
      const len = Math.min(cs.fadeOut, 20);
      fade = Math.max(0, 1 - (t - D) / len);
    }
    box.querySelector('.fade').style.opacity = String(Math.max(0, Math.min(1, fade)));
  }

  /** What the preview camera sees now: eye, a point it looks at, yaw / pitch / roll / fov. */
  function viewNow() {
    const eye = vp.eye();
    let dir, target;
    if (vp.cine) { dir = vp.cine.dir; target = eye.map((v, i) => v + dir[i] * 4); } else if (vp.fp) {
      dir = vp.fpDir; target = eye.map((v, i) => v + dir[i] * 4);
    } else {
      target = vp.target.slice();
      const d = target.map((v, i) => v - eye[i]), l = Math.hypot(d[0], d[1], d[2]) || 1;
      dir = d.map((v) => v / l);
    }
    return {
      eye, target, yaw: Math.atan2(-dir[0], dir[2]) / DEG, pitch: -Math.asin(Math.max(-1, Math.min(1, dir[1]))) / DEG,
      roll: vp.cine ? vp.cine.roll : 0, fov: vp.cine ? vp.cine.fov : vp.fov,
    };
  }
  /** Writes the current view into camera key k (relative to the play position, undoing the play yaw). */
  function keyFromView(k) {
    if (!vp) return;
    const v = viewNow(), Y = playYaw() * DEG, c = Math.cos(-Y), sn = Math.sin(-Y);
    const un = (p) => [p[0] * c - p[2] * sn, p[1], p[0] * sn + p[2] * c];
    const r = (x) => Math.round(x * 100) / 100;
    const e = un(v.eye), tg = un(v.target);
    let yaw = v.yaw - playYaw();
    while (yaw > 180) yaw -= 360;
    while (yaw <= -180) yaw += 360;
    Object.assign(k, { x: r(e[0]), y: r(e[1]), z: r(e[2]), tx: r(tg[0]), ty: r(tg[1]), tz: r(tg[2]), yaw: r(yaw), pitch: r(v.pitch), fov: r(v.fov) });
    if (vp.cine) k.roll = r(v.roll);
  }
  function addKeyFromView() {
    const cs = S.effect.cutscene;
    const t = Math.round(Math.max(0, Math.min(S.effect.duration, S.t)) * 10) / 10;
    const same = cs.keys.find((k) => Math.abs(k.t - t) < 0.05);
    const k = same || CAM.newKey(t);
    keyFromView(k);
    if (!same) cs.keys.push(k);
    S.selKey = cs.keys.indexOf(k);
    changed();
    toast(same ? `Updated the key at t ${t}` : `Added a camera key at t ${t}`);
  }
  function selectKey(idx) {
    const cs = S.effect.cutscene, k = cs.keys[idx];
    if (!k) return;
    S.selKey = idx;
    S.t = k.t;
    S.playing = false;
    updatePlay();
    S.tab = 'cutscene';
    renderInspector();
    if (T) T.renderTracks();
    const row = document.querySelector(`#inspector [data-key="${idx}"]`);
    if (row) row.scrollIntoView({ block: 'nearest' });
  }

  /** Points the camera at the effect. */
  function fitView() {
    if (!vp) return;
    const e = S.effect, c = new VFX.Canvas();
    let R = 0, Y = 0;
    const T = e.infinite ? Math.max(e.duration, 40) : e.duration;
    [T * 0.3, T * 0.55, Math.min(T * 0.8, 60)].forEach((t) => {
      if (drawInto(c, t)) return;
      [c.buffers.blend, c.buffers.add, c.buffers.blendX, c.buffers.addX].forEach((b) => {
        for (let i = 0; i < b.length; i += 7) {
          R = Math.max(R, Math.hypot(b.data[i], b.data[i + 2]));
          Y = Math.max(Y, b.data[i + 1]);
        }
      });
    });
    if (e.directional) R = Math.max(R, Math.hypot(S.scene.end[0], S.scene.end[2]) * 0.6);
    R = Math.min(R, 80);
    Y = Math.min(Y, 80);
    vp.fp = false;
    const o = effectOrigin(pose(S.t));
    vp.target = e.directional ? [S.scene.end[0] / 2, Math.max(1, S.scene.end[1] / 2), S.scene.end[2] / 2] : [o[0], o[1] + Math.max(1, Math.min(Y * 0.4, R + 1)), o[2]];
    vp.dist = Math.max(5, Math.max(R, Y * 0.7) * 2.2);
  }

  // ------------------------------------------------------------------------------------------------------------
  // dialogs, popups, files

  let modalClose = null;
  function openModal(title, body, onClose) {
    if (!$('modal').hidden) closeModal();
    modalClose = onClose || null;
    $('modalTitle').textContent = title;
    const box = $('modalBody');
    box.textContent = '';
    box.append(body);
    $('modal').hidden = false;
  }
  function closeModal() {
    if ($('modal').hidden) return;
    $('modal').hidden = true;
    const f = modalClose;
    modalClose = null;
    if (f) f();
  }
  function showPopup(anchor, items) {
    const p = $('popup');
    p.textContent = '';
    items.forEach((i) => p.append(i));
    p.hidden = false;
    let x, y;
    if (anchor.getBoundingClientRect) {
      const r = anchor.getBoundingClientRect();
      x = r.right - 260; y = r.bottom + 4;
    } else { x = anchor.x; y = anchor.y; }
    const w = p.offsetWidth, h = p.offsetHeight;
    p.style.left = Math.max(6, Math.min(x, window.innerWidth - w - 6)) + 'px';
    p.style.top = Math.max(6, Math.min(y, window.innerHeight - h - 6)) + 'px';
  }
  function hidePopup() {
    $('popup').hidden = true;
  }
  function presetMenu(anchor, kind, pick, keyframes) {
    const items = presetsFor(kind).map(([label, val]) => el('div', { class: 'mitem', onclick: () => { hidePopup(); pick(val); } },
      el('div', null, el('div', { class: 'mt', text: label }), el('code', { text: val }))));
    if (keyframes) {
      items.unshift(el('div', { class: 'mitem kf-item', onclick: () => { hidePopup(); keyframes(); } },
        el('span', { class: 'mi', text: '⌇' }), el('div', null, el('div', { class: 'mt', text: 'Edit as keyframes…' }),
          el('div', { class: 'md', text: 'Draw the value over time as a curve' }))));
    }
    showPopup(anchor, items);
  }

  let toastTimer = 0;
  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 2800);
  }

  function copyText(text, msg) {
    const done = () => toast(msg || 'Copied');
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(done, () => fallbackCopy(text, done));
    } else fallbackCopy(text, done);
  }
  function fallbackCopy(text, done) {
    const ta = el('textarea', { style: 'position:fixed;left:-9999px;top:0' });
    ta.value = text;
    document.body.append(ta);
    ta.select();
    try { document.execCommand('copy'); done(); } catch (e) { toast('Copy failed - select the text and press Ctrl+C'); }
    ta.remove();
  }
  function downloadUrl(name, url) {
    const a = el('a', { href: url, download: name });
    document.body.append(a);
    a.click();
    setTimeout(() => a.remove(), 1000);
  }
  /** The effect as a .vfx.json file, with its models' data. */
  function fileJson(effect) {
    const data = MS.bundle(effect);
    const out = Object.keys(data).length ? Object.assign({}, effect, { modelData: data }) : effect;
    return JSON.stringify(out, null, 2) + '\n';
  }
  function download(name, text, type) {
    const a = el('a', { href: URL.createObjectURL(new Blob([text], { type: type || 'text/plain' })), download: name });
    document.body.append(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  function saveSnapshot() {
    if (!vp) return;
    const a = el('a', { href: vp.snapshot(), download: `${M.className(S.effect)}.png` });
    document.body.append(a);
    a.click();
    a.remove();
  }

  // ---- library: designs kept in this browser ----

  function libLoad() {
    try {
      const list = JSON.parse(localStorage.getItem(LIBRARY) || '[]');
      return Array.isArray(list) ? list.filter((x) => x && typeof x.json === 'string') : [];
    } catch (e) { return []; }
  }
  function libStore(list) {
    try {
      localStorage.setItem(LIBRARY, JSON.stringify(list));
      return true;
    } catch (e) {
      toast('The browser\'s storage is full: delete or download some designs first');
      return false;
    }
  }
  /** A small JPEG of the preview as it is now. */
  function thumbnail(done) {
    if (!vp) { done(''); return; }
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = 192; c.height = 108;
      const g = c.getContext('2d');
      const k = Math.max(c.width / img.width, c.height / img.height);
      const w = img.width * k, h = img.height * k;
      g.drawImage(img, (c.width - w) / 2, (c.height - h) / 2, w, h);
      done(c.toDataURL('image/jpeg', 0.72));
    };
    img.onerror = () => done('');
    img.src = vp.snapshot();
  }
  function libSave(name, then) {
    commitNow();
    const nm = String(name || S.effect.name).trim() || 'Untitled';
    thumbnail((thumb) => {
      const list = libLoad();
      const old = list.findIndex((x) => x.name === nm);
      const entry = { id: old >= 0 ? list[old].id : M.uid(), name: nm, saved: Date.now(), thumb, json: snapshot() };
      if (old >= 0) list.splice(old, 1);
      list.unshift(entry);
      if (libStore(list)) toast(old >= 0 ? `Updated "${nm}" in the library` : `Saved "${nm}" to the library`);
      if (then) then();
    });
  }
  function openLibrary() {
    const body = el('div', { class: 'library' });
    const render = () => {
      body.textContent = '';
      const list = libLoad();
      const name = el('input', { value: S.effect.name, spellcheck: 'false', title: 'Saved under this name; the same name replaces the older copy' });
      body.append(el('div', { class: 'lib-save' }, name,
        el('button', { class: 'primary', text: 'Save current', onclick: () => libSave(name.value, render) })),
      el('p', { class: 'hint', text: 'Designs kept in this browser (they stay until you delete them or clear the site\'s data). Download the ones you want to keep for good.' }));
      if (!list.length) { body.append(el('div', { class: 'dim', text: 'Nothing saved yet.' })); return; }
      const grid = el('div', { class: 'lib-grid' });
      list.forEach((item, idx) => {
        let info = '';
        try {
          const ef = JSON.parse(item.json);
          info = `${(ef.layers || []).length} layer${(ef.layers || []).length === 1 ? '' : 's'}${ef.cutscene && ef.cutscene.enabled ? ' · cutscene' : ''}`;
        } catch (e) { info = 'unreadable'; }
        const open = () => {
          try {
            const ef = JSON.parse(item.json);
            closeModal();
            loadEffect(ef, `Opened "${item.name}" - Ctrl+Z goes back`);
          } catch (ex) { toast(`Could not open "${item.name}": ${ex.message}`); }
        };
        grid.append(el('div', { class: 'lib-card' },
          el('div', { class: 'lib-thumb', onclick: open, title: 'Open' }, item.thumb ? el('img', { src: item.thumb, alt: '' }) : el('span', { text: '✦' })),
          el('div', { class: 'lib-name', text: item.name }),
          el('div', { class: 'lib-info dim', text: `${new Date(item.saved).toLocaleString()} · ${info}` }),
          el('div', { class: 'lib-actions' },
            el('button', { class: 'small primary', text: 'Open', onclick: open }),
            el('button', { class: 'small', text: 'Copy', title: 'Duplicate', onclick: () => {
              const l2 = libLoad();
              let nm = item.name + ' copy', k = 2;
              while (l2.some((x) => x.name === nm)) nm = `${item.name} copy ${k++}`;
              l2.splice(idx + 1, 0, Object.assign({}, item, { id: M.uid(), name: nm, saved: Date.now() }));
              if (libStore(l2)) render();
            } }),
            el('button', { class: 'small', text: '⤓', title: 'Download as .vfx.json', onclick: () => {
              try { download(`${item.name.replace(/[^A-Za-z0-9_-]+/g, '_') || 'effect'}.vfx.json`, fileJson(JSON.parse(item.json)), 'application/json'); } catch (e) { toast('Unreadable entry'); }
            } }),
            el('button', { class: 'small', text: '✕', title: 'Delete from the library', onclick: () => {
              if (!window.confirm(`Delete "${item.name}" from the library? This cannot be undone.`)) return;
              const l2 = libLoad().filter((x) => x.id !== item.id);
              if (libStore(l2)) render();
            } }))));
      });
      body.append(grid);
    };
    render();
    openModal('Library', body);
  }

  function save() {
    commitNow();
    const name = (M.className(S.effect).replace(/Effect$/, '') || 'effect') + '.vfx.json';
    download(name, fileJson(S.effect), 'application/json');
    toast(`Saved ${name}`);
  }

  function openFile(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const effect = C.importText(String(reader.result));
        loadEffect(effect, `Opened ${file.name}`);
      } catch (ex) {
        toast(`Could not open ${file.name}: ${ex.message}`);
      }
    };
    reader.readAsText(file);
  }

  function openImport() {
    const ta = el('textarea', { class: 'code', spellcheck: 'false', placeholder: 'Paste an exported Java class (it carries // vfx-studio: lines) or .vfx.json text here' });
    const msg = el('div', { class: 'warnbox', hidden: true });
    const go = el('button', {
      class: 'primary', text: 'Import',
      onclick: () => {
        try {
          const effect = C.importText(ta.value);
          closeModal();
          loadEffect(effect, `Imported ${effect.name} - Ctrl+Z goes back`);
        } catch (ex) {
          msg.hidden = false;
          msg.textContent = ex.message;
        }
      },
    });
    openModal('Import', el('div', null, msg, ta, el('div', { style: 'margin-top:8px;display:flex;justify-content:flex-end' }, go)));
    setTimeout(() => ta.focus(), 0);
  }

  function openTemplates() {
    const grid = el('div', { class: 'grid-templates' }, TEMPLATES.map((tp) => el('button', {
      class: 'tcard',
      onclick: () => { closeModal(); loadEffect(tp.make(), `Loaded "${tp.title}" - Ctrl+Z goes back`); },
    }, el('div', { class: 'tt', text: tp.title }), el('div', { class: 'tb', text: tp.blurb }))));
    openModal('New effect', el('div', null,
      el('p', { class: 'hint', text: 'Pick a starting point. It replaces the current effect (Undo brings it back).' }), grid));
  }

  function openExport() {
    commitNow();
    const comp = C.compile(S.effect);
    const sn = C.snippets(S.effect);
    const body = el('div');
    if (comp.errors.length) {
      body.append(el('div', { class: 'warnbox' },
        el('b', { text: `${comp.errors.length} problem${comp.errors.length === 1 ? '' : 's'} to fix first - this Java will not compile yet:` }),
        el('ul', null, comp.errors.slice(0, 10).map((e) => el('li', { text: describeErr(e) })))));
    }
    const step = (num, what, code, buttons) => el('div', { class: 'step' },
      el('div', { class: 'step-head' }, el('span', { class: 'num', text: String(num) }), el('span', { class: 'what' }, what), buttons),
      code ? el('pre', { text: code }) : null);
    const copyBtn = (text) => el('button', { class: 'small', text: 'Copy', onclick: () => copyText(text) });
    if (sn.cutscene) {
      exportCutscene(body, step, copyBtn, comp, sn);
      openModal(`Export cutscene ${sn.cutscene.id}`, body);
      return;
    }
    body.append(step(1, ['Save the class as ', el('code', { text: sn.path })], comp.java,
      [copyBtn(comp.java), ' ', el('button', { class: 'small primary', text: `Download ${sn.file}`, onclick: () => download(sn.file, comp.java, 'text/x-java') })]));
    body.append(step(2, ['Give it an id in ', el('code', { text: 'EffectIds.java' }), ' (any unused number - set it in the Effect tab)'], sn.ids, [copyBtn(sn.ids)]));
    body.append(step(3, ['Register it in ', el('code', { text: 'EffectRegistry.java' })], sn.reg, [copyBtn(sn.reg)]));
    let n = 4;
    modelSteps(step).forEach((s) => { s.querySelector('.num').textContent = String(n++); body.append(s); });
    body.append(step(n++, ['Try it in game (needs op; restart the client first so it has the new class)'], sn.test, [copyBtn(sn.test)]));
    body.append(step(n++, ['Play it from the ability (server side)'], sn.trigger, [copyBtn(sn.trigger)]));
    body.append(el('p', { class: 'hint', html: 'The design travels inside the Java file (the <code>// vfx-studio:</code> lines at the end). To change the effect later, <b>Open…</b> that .java file here, edit, and export again over it.' }));
    openModal(`Export ${sn.cls}`, body);
  }

  /** Export steps for the model files the enabled layers use (the mod loads them from its resources). */
  function modelSteps(step) {
    const e = S.effect, used = new Set();
    e.layers.forEach((l) => {
      if (!l.enabled) return;
      M.TYPES[l.type].props.forEach((p) => { if (p.kind === 'model' && l[p.key]) used.add(l[p.key]); });
    });
    const out = [];
    e.models.filter((m) => used.has(m.name)).forEach((m) => {
      const obj = MS.get(m.obj), png = MS.get(m.tex);
      const solidTex = e.layers.some((l) => l.enabled && l.type === 'modelSolid' && l.model === m.name && l.useTexture);
      out.push(step(0, ['Save the model as ', el('code', { text: `src/main/resources/assets/lotmcraft/vfx_models/${m.name}.obj` })], null,
        obj ? [el('button', { class: 'small primary', text: `Download ${m.name}.obj`, onclick: () => download(`${m.name}.obj`, obj, 'text/plain') })]
          : [el('span', { class: 'warn', text: 'OBJ data missing - load it in the Effect tab' })]));
      if (m.tex && solidTex) {
        out.push(step(0, ['Save its texture as ', el('code', { text: `src/main/resources/assets/lotmcraft/textures/vfx_models/${m.name}.png` })], null,
          png ? [el('button', { class: 'small primary', text: `Download ${m.name}.png`, onclick: () => downloadUrl(`${m.name}.png`, png) })]
            : [el('span', { class: 'warn', text: 'texture data missing - load it in the Effect tab' })]));
      }
    });
    return out;
  }

  /** Export steps for a cutscene: the effect class (if it draws anything) and the cutscene file. */
  function exportCutscene(body, step, copyBtn, comp, sn) {
    const cut = sn.cutscene, json = C.cutsceneJson(S.effect);
    let n = 1;
    if (cut.visuals) {
      body.append(el('p', { class: 'hint', text: 'The layers, sounds and screen effects play as an effect class during the cutscene, so it needs registering like any effect:' }));
      body.append(step(n++, ['Save the effect class as ', el('code', { text: sn.path })], comp.java,
        [copyBtn(comp.java), ' ', el('button', { class: 'small primary', text: `Download ${sn.file}`, onclick: () => download(sn.file, comp.java, 'text/x-java') })]));
      body.append(step(n++, ['Give it an id in ', el('code', { text: 'EffectIds.java' }), ` (the cutscene file refers to ${S.effect.idNumber} - set it in the Effect tab)`], sn.ids, [copyBtn(sn.ids)]));
      body.append(step(n++, ['Register it in ', el('code', { text: 'EffectRegistry.java' })], sn.reg, [copyBtn(sn.reg)]));
      modelSteps(step).forEach((s) => { s.querySelector('.num').textContent = String(n++); body.append(s); });
    } else {
      body.append(el('p', { class: 'hint', text: 'Nothing is drawn or played besides the camera, so no Java class is needed - just the cutscene file.' }));
    }
    body.append(step(n++, ['Save the cutscene as ', el('code', { text: cut.path })], json,
      [copyBtn(json), ' ', el('button', { class: 'small primary', text: `Download ${cut.file}`, onclick: () => download(cut.file, json, 'application/json') })]));
    body.append(step(n++, [`Try it in game (needs op). ${cut.visuals ? 'Restart the client if the effect class is new; ' : ''}/reload picks up changes to the file.`], cut.test, [copyBtn(cut.test)]));
    body.append(step(n++, ['Play it from code (server side)'], cut.trigger, [copyBtn(cut.trigger)]));
    body.append(el('p', { class: 'hint', html: 'More: <code>/cutscene play &lt;id&gt; &lt;players&gt; [subject|radius|dimension] [radius]</code>, <code>/cutscene at &lt;id&gt; &lt;pos&gt; [yaw]</code>, <code>/cutscene stop</code>, <code>/cutscene list</code>. The cutscene file carries the whole design (<code>"studio"</code>), so <b>Open…</b> on it brings it back here; so does the effect class.' }));
  }

  function openHelp() {
    const html = `
      <div class="help">
      <p>VFX Studio builds code-drawn effects for LOTMCraft (like the White Tower ones): rings, magic circles, runes, lightning,
      domes, curves… You design them here with a live preview, then export a Java class that draws exactly the same thing in game.</p>
      <h3>Quick start</h3>
      <ol>
        <li><b>New…</b> - pick a template, or add shapes with <b>+ Add</b> (type to search the layer types; Enter adds the first match). Each layer is one shape.</li>
        <li>Select a layer and change it on the right. Every number is an expression: <code>2</code>, <code>t * 3</code>,
          <code>easeOut(linear(0, 20, t)) * 4</code>. <code>t</code> is the time in ticks (20 per second).</li>
        <li>Drag a field's label sideways to nudge a number. <b>▾</b> next to a field lists common expressions.</li>
        <li><b>Repeat</b> makes copies. Each copy has its number <code>i</code> (0…n-1): <code>i * 360 / n</code> spreads them round a circle.</li>
        <li><b>Export Java</b> gives you the class plus the lines that register and play it.</li>
      </ol>
      <h3>Ideas that make effects look good</h3>
      <ul>
        <li>Fade everything in and out: alpha <code>fade(5, 10)</code> (5 ticks in, 10 out).</li>
        <li>Grow things in with an ease: <code>radius * easeOut(linear(0, 15, t))</code>; draw circles in with <i>Draw</i> = <code>smooth(0, 30, t)</code>.</li>
        <li>Light layers add brightness and vanish in daylight. Put a faint <b>Ink</b> disc under them (try the Day sky).</li>
        <li>Movement: rotation <code>t * 0.5</code>, a wobble <code>sin(t * 0.2) * 0.1</code>, flicker <code>0.7 + 0.3 * noise(t * 0.5)</code>.</li>
        <li>Use <code>hash(seed + i)</code> for variety between copies. It is stable: the same in every frame and the same in game.</li>
        <li>Keep it subtle and readable - a few clean shapes beat a hundred particles. Keep the quad count (top left) well under 30k.</li>
      </ul>
      <h3>Timing and the Tracks</h3>
      <p>Each layer's <b>Timing</b> section sets when it shows: <b>Start</b>, <b>Length</b> (empty = to the end), <b>Fade in/out</b> and
      <b>Speed</b>. Or drag its bar in the <b>Tracks</b> under the preview: the middle moves it, the edges trim it (Shift for tenths).
      Inside the layer, <code>lt</code> counts its own ticks and <code>lp</code> runs 0 → 1 over its length, so a layer can be written
      as if it started at 0. Click any lane to jump there.</p>
      <h3>Keyframes</h3>
      <p>In any field's <b>▾</b> menu, <b>Edit as keyframes…</b> opens a curve: click to add a key, drag to move it, double-click to
      delete. It writes a <code>keys(t, …)</code> expression (eased) or <code>lkeys</code> (straight lines), so the curve stays editable.
      It can follow <code>t</code>, <code>lt</code>, <code>life</code>, <code>lp</code>, <code>i</code>, <code>s</code> or anything else.</p>
      <h3>Style</h3>
      <p><b>Opacity</b> fades a whole layer. <b>Glow</b> adds a wide soft copy behind lines, rings, curves and crescents.
      <b>Wobble</b> pushes every point about (heat haze, unstable magic). <b>Dashes</b> break lines and rings up; a moving dash offset
      makes them march. <b>Mirror</b> draws a flipped second copy. <b>Show through blocks</b> draws over everything (keep it for markers).
      Each colour can also <b>blend toward</b> another palette colour by an amount, e.g. white-hot to red as it cools.</p>
      <h3>Sounds and the screen</h3>
      <p>The Effect tab plays <b>Sounds</b> at chosen ticks (they show as ♪ in the Tracks; turn on <b>Blips</b> in the preview to hear
      the timing), and can <b>shake the camera</b>, <b>tint the screen</b> and draw a <b>vignette</b> (dark or coloured screen edges)
      for nearby players. <b>Screen shaders</b> post-process their whole picture: impact frames, speed lines, a shockwave ring,
      cracks, colour split and more. <b>Screen text</b> puts big titles with an optional subtitle on their screens at chosen ticks (top, middle or
      bottom; lang keys work). <b>Play effects</b> starts other registered effects (by their EffectIds number) at ticks, at an offset
      or on the same entity, so you can combine studio effects with the mod's own. <b>Whole effect</b> scales and fades everything at
      once. The <b>Theme</b> button recolours the palette in one go.</p>
      <h3>Motion trails</h3>
      <p>The <b>Motion trail</b> layer draws a ribbon through where its point was over the last ticks. It needs movement: the game
      records where the entity went, and the preview uses <b>Entity moves</b> (Walk a circle, Run back and forth…) in the Preview panel.</p>
      <h3>OBJ models</h3>
      <p>Load a Wavefront <b>.obj</b> in the Effect tab → <b>Models</b> (and a PNG texture for it), then add a <b>Model (wireframe)</b>
      or <b>Model (solid)</b> layer. The model is fitted to 1 block on its largest side, standing on the ground; the layer's <b>Size</b>
      scales it. <b>Wireframe</b> draws its edges as glowing lines that build in as <b>Build</b> goes 0 → 1 (bottom up, top down, from
      the centre or scattered), with a bright front and optional vertex dots. <b>Solid</b> draws it with its texture and shading, a
      rim of light round its silhouette and a <b>Dissolve</b> with a glowing edge; as <b>Light</b> it turns into a ghostly, additive
      copy. The models' data is kept in this browser and saved inside the .vfx.json; <b>Export</b> lists the .obj / .png files to copy
      into the mod (<code>assets/lotmcraft/vfx_models/</code> and <code>textures/vfx_models/</code>). Keep models small: every
      triangle is drawn every frame.</p>
      <h3>Testing</h3>
      <p><b>Entity moves</b> walks, jumps or turns the stand-in so you can check effects that follow it (and ones that stay behind).
      Camera views: <kbd>1</kbd> front · <kbd>2</kbd> side · <kbd>3</kbd> back · <kbd>4</kbd> top · <kbd>5</kbd> through the eyes.
      <b>●</b> records one play-through as a WebM video for sharing. The preview runs in 32-bit floats like the game, so what you see
      is what the exported class draws.</p>
      <h3>Placement</h3>
      <p><b>Anchor</b> picks the starting point (feet, chest, eyes, top of head, hand, or the end point). <b>X/Y/Z</b> move from there
      (with <b>Turn with entity</b>, x is to the right and z ahead). <b>Orientation</b> picks the plane flat shapes lie in:
      Ground, Billboard (faces the camera), Upright (turns to the camera), Facing (the entity's front), Look (perpendicular to where it looks),
      Path (perpendicular to start → end). Then <b>Tilt/Roll/Spin/Turn/Scale</b> adjust it.</p>
      <h3>Params, variables, start → end</h3>
      <p><b>Params</b> (Effect tab) are numbers the ability passes in, e.g. a radius. <b>Variables</b> are shared formulas.
      <b>Start → end</b> effects are played between two points; use <code>endX/endY/endZ</code>, the End anchor and the Path orientation.</p>
      <h3>Cutscenes</h3>
      <p>The <b>Cutscene</b> tab turns the effect into a cutscene: everything you build in the other tabs plays at the place it is
      played (or on the player it is played on), while the viewers' camera flies a path. Frame a shot in the preview, scrub to a tick
      and press <b>+ Key from view</b>; <b>🎥 Look through</b> (<kbd>6</kbd>) shows what the viewers will see, with the letterbox, fades,
      captions and skip hint. Keys show as ◆ in the Tracks (drag to retime) and the path is drawn in the scene.
      Choose who sees it (only the player it is played on, everyone within a radius up to 512 blocks, or the whole dimension), whether
      they can skip it (hold Sneak) or are kept in it, and whether they can take damage while watching. Export gives you the cutscene
      file (and the effect class if it draws anything); play it with <code>/cutscene play</code> or <code>CutsceneManager.play</code>.
      The camera can only show chunks the player has loaded, so keep paths within their view distance.
      <b>Commands</b> run server commands at ticks (summon, setblock, give, tp…) as the server at the cutscene's place, as the player
      it is played on, or once per viewer; they show as ⌘ in the Tracks and in the preview's corner as their tick passes.</p>
      <h3>Saving</h3>
      <p>Your work autosaves in this browser. <b>Library</b> keeps as many designs as you like in this browser, with a picture of
      each: save, open, copy, download or delete them. <b>Save</b> writes a .vfx.json file; the exported Java (and a cutscene's
      .json) also contains the design, so <b>Open…</b> on it brings it back.</p>
      <h3>Keys</h3>
      <p><kbd>Space</kbd> play/pause · <kbd>Home</kbd> restart · <kbd>←</kbd>/<kbd>→</kbd> step a tick · <kbd>F</kbd> fit view ·
      <kbd>Ctrl+Z</kbd>/<kbd>Ctrl+Y</kbd> undo/redo · <kbd>Ctrl+D</kbd> duplicate layer · <kbd>Ctrl+C</kbd>/<kbd>Ctrl+X</kbd>/<kbd>Ctrl+V</kbd>
      copy/cut/paste layers (also between effects) · <kbd>Del</kbd> delete layer · <kbd>1</kbd>-<kbd>5</kbd> camera views ·
      <kbd>R</kbd> record · <kbd>Ctrl+S</kbd> save · <kbd>Ctrl+E</kbd> export · <kbd>F1</kbd> help.
      In expression fields, suggestions pop up as you type: <kbd>↑</kbd>/<kbd>↓</kbd> pick, <kbd>Tab</kbd>/<kbd>Enter</kbd> take.</p>
      </div>`;
    openModal('VFX Studio', el('div', { html }));
  }

  // ------------------------------------------------------------------------------------------------------------
  // wiring

  function wire() {
    $('effectName').addEventListener('input', (ev) => {
      S.effect.name = ev.target.value;
      if (S.tab === 'effect') {
        const f = document.querySelector('#inspector .section .field input');
        if (f) f.value = ev.target.value;
      }
      edited();
    });
    $('btnNew').addEventListener('click', openTemplates);
    $('btnOpen').addEventListener('click', () => $('fileInput').click());
    $('fileInput').addEventListener('change', (ev) => {
      const f = ev.target.files[0];
      if (f) openFile(f);
      ev.target.value = '';
    });
    $('btnSave').addEventListener('click', save);
    $('btnImport').addEventListener('click', openImport);
    $('btnLibrary').addEventListener('click', openLibrary);
    $('btnUndo').addEventListener('click', undo);
    $('btnRedo').addEventListener('click', redo);
    $('btnHelp').addEventListener('click', openHelp);
    $('btnExport').addEventListener('click', openExport);
    $('modalClose').addEventListener('click', closeModal);
    $('modal').addEventListener('pointerdown', (ev) => { if (ev.target === $('modal')) closeModal(); });

    $('btnAddLayer').addEventListener('click', (ev) => {
      ev.stopPropagation();
      $('addMenu').hidden = !$('addMenu').hidden;
      if (!$('addMenu').hidden && $('addMenu').openSearch) $('addMenu').openSearch();
    });
    document.addEventListener('pointerdown', (ev) => {
      if (!ev.target.closest('#addMenu, #btnAddLayer')) $('addMenu').hidden = true;
      if (!ev.target.closest('#popup, .presetBtn')) hidePopup();
    });

    document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => {
      S.tab = b.dataset.tab;
      renderInspector();
    }));

    $('previewToggle').addEventListener('click', () => {
      S.previewOpen = !S.previewOpen;
      savePrefs();
      renderPreview();
    });

    $('btnPlay').addEventListener('click', () => {
      if (!S.playing && !S.effect.infinite && S.t >= S.effect.duration) S.t = 0;
      S.playing = !S.playing;
      updatePlay();
    });
    $('btnRestart').addEventListener('click', () => { S.t = 0; });
    const scrub = $('scrub');
    scrub.addEventListener('pointerdown', () => { S.scrubbing = true; });
    scrub.addEventListener('pointerup', () => { S.scrubbing = false; });
    scrub.addEventListener('input', () => { S.t = Number(scrub.value); S.playing = false; updatePlay(); });
    $('speed').value = String(S.speed);
    $('speed').addEventListener('change', (ev) => { S.speed = Number(ev.target.value); savePrefs(); });
    $('loop').checked = S.loop;
    $('loop').addEventListener('change', (ev) => { S.loop = ev.target.checked; savePrefs(); });

    document.addEventListener('keydown', (ev) => {
      const typing = ev.target.closest && ev.target.closest('input, textarea, select');
      const mod = ev.ctrlKey || ev.metaKey;
      if (ev.key === 'Escape') { closeModal(); hidePopup(); $('addMenu').hidden = true; return; }
      if (ev.key === 'F1') { ev.preventDefault(); openHelp(); return; }
      if (mod && !ev.shiftKey && ev.key.toLowerCase() === 'z') { ev.preventDefault(); undo(); return; }
      if (mod && (ev.key.toLowerCase() === 'y' || (ev.shiftKey && ev.key.toLowerCase() === 'z'))) { ev.preventDefault(); redo(); return; }
      if (mod && ev.key.toLowerCase() === 's') { ev.preventDefault(); save(); return; }
      if (mod && ev.key.toLowerCase() === 'e') { ev.preventDefault(); openExport(); return; }
      if (mod && ev.key.toLowerCase() === 'd') { ev.preventDefault(); duplicateLayer(cur()); return; }
      if (typing || !$('modal').hidden) return;
      if (ev.key === ' ') { ev.preventDefault(); $('btnPlay').click(); } else if (ev.key === 'Home') { S.t = 0; } else if (ev.key === 'ArrowRight') {
        S.playing = false; updatePlay(); S.t = Math.min(timeEnd(), Math.floor(S.t) + 1);
      } else if (ev.key === 'ArrowLeft') {
        S.playing = false; updatePlay(); S.t = Math.max(0, Math.ceil(S.t) - 1);
      } else if (ev.key === 'Delete') deleteLayer(cur());
      else if (ev.key.toLowerCase() === 'f') fitView();
      else if (!mod && ['1', '2', '3', '4', '5', '6'].includes(ev.key)) camPreset(['front', 'side', 'back', 'top', 'eyes', 'cine'][Number(ev.key) - 1]);
      else if (!mod && ev.key.toLowerCase() === 'r') T.record();
    });
    // layer copy / paste through the system clipboard (so layers move between effects and browser tabs)
    const busy = (ev) => (ev.target.closest && ev.target.closest('input, textarea, select')) || !$('modal').hidden
      || (window.getSelection && String(window.getSelection()).length > 0);
    // the keys start a fallback in case the browser sends no clipboard event (some embedded / automated browsers)
    const timers = {};
    const fallback = (k, fn) => { clearTimeout(timers[k]); timers[k] = setTimeout(fn, 60); };
    document.addEventListener('keydown', (ev) => {
      if (!(ev.ctrlKey || ev.metaKey) || ev.shiftKey || ev.altKey || busy(ev)) return;
      const k = ev.key.toLowerCase();
      if (k === 'c' && cur()) fallback('c', () => copyLayer(cur()));
      else if (k === 'x' && cur()) fallback('x', () => { const l = cur(); copyLayer(l); deleteLayer(l); });
      else if (k === 'v') fallback('v', () => { if (S.clip) pasteLayer(S.clip); });
    });
    document.addEventListener('copy', (ev) => {
      if (busy(ev) || !cur()) return;
      clearTimeout(timers.c);
      ev.preventDefault();
      copyLayer(cur(), ev.clipboardData);
    });
    document.addEventListener('cut', (ev) => {
      if (busy(ev) || !cur()) return;
      clearTimeout(timers.x);
      ev.preventDefault();
      const l = cur();
      copyLayer(l, ev.clipboardData);
      deleteLayer(l);
    });
    document.addEventListener('paste', (ev) => {
      if (busy(ev)) return;
      clearTimeout(timers.v);
      const text = ev.clipboardData ? ev.clipboardData.getData('text/plain') : '';
      if (pasteText(text)) { ev.preventDefault(); return; }
      if (S.clip) { ev.preventDefault(); pasteLayer(S.clip); }
    });
    $('btnRecord').addEventListener('click', () => T.record());
  }

  function boot() {
    try {
      vp = new VFX.Viewport($('view'));
      vp.texSource = (name) => {
        const m = S.effect.models.find((x) => x.name === name);
        return m ? MS.get(m.tex) || null : null;
      };
    } catch (ex) {
      $('viewError').hidden = false;
      $('viewError').textContent = 'The 3D preview is not available: ' + ex.message;
    }
    loadPrefs();
    if (vp) vp.onLeaveCine = () => { S.cineView = false; renderPreview(); };
    T = VFX.tools({
      S, el, $, M, X, timeEnd, savePrefs, select, updatePlay, edited, changed, focusSound, focusRow, openModal, closeModal, toast, isCut, selectKey,
      onRecord: (on) => { $('btnRecord').classList.toggle('on', on); $('btnRecord').title = on ? 'Stop recording (R)' : 'Record a WebM video of one play-through (R)'; },
    });
    T.attachAutocomplete();
    let effect = null;
    try {
      const saved = localStorage.getItem(STORE);
      if (saved) effect = M.normalize(JSON.parse(saved));
    } catch (e) { effect = null; }
    if (!effect) effect = TEMPLATES.find((t) => t.id === 'magic_circle').make();
    S.effect = effect;
    S.sel = effect.layers[0] ? effect.layers[0].id : null;
    recompile();
    H.last = snapshot();
    buildAddMenu();
    wire();
    renderAll();
    updatePlay();
    fitView();
    requestAnimationFrame(frame);
    // model data kept in the browser arrives a moment later
    MS.init(() => { if (S.effect.models.length) renderAll(); });
  }

  // for debugging from the console
  VFX.studio = { state: S, compile: () => C.compile(S.effect), loadEffect, fitView, pose, cineShot, get viewport() { return vp; }, get tools() { return T; } };
  boot();
})();
