/*
 * VFX Studio - compiles an effect model into
 *   - a JavaScript draw function (the preview runs this), and
 *   - the Java source of a VfxEffect subclass (what you paste into the mod).
 * Both are generated from the same plan, statement for statement, so the preview is the game.
 */
(function (root) {
  'use strict';
  const VFX = root.VFX || (root.VFX = {});
  const X = VFX.expr, MODEL = VFX.model;

  const MATH_NAMES = Object.keys(X.FUNCTIONS).filter((n) => n !== 'fade')
    .concat(['argb', 'argbMix', 'lerpArgb', 'fadeArgb', 'shadeArgb', 'lightenArgb', 'rgb', 'PI', 'TAU']);
  const BUILTIN_VARS = ['t', 'T', 'life', 'seed', 'height', 'width', 'eye', 'yaw', 'endX', 'endY', 'endZ'];

  const PLACEMENT = ['x', 'y', 'z', 'turn', 'tilt', 'roll', 'spin', 'scale', 'orbitR', 'orbitA'];
  const TIMING = ['tStart', 'tIn', 'tOut', 'tSpeed'];
  const STYLE = ['opacity', 'haloW', 'haloA', 'wobAmp', 'wobScale', 'wobSpeed', 'dashOn', 'dashOff', 'dashShift'];
  const SOUND_ID = /^([a-z0-9_.-]+:)?[a-z0-9_.\/-]+$/;
  const CUTSCENE_ID = /^[a-z0-9_.\/-]+$/;
  const CUTSCENE_NS = 'lotmcraft';

  const isConst = (ast, v) => !!ast && X.constant(ast) === v;

  function colorConst(value) {
    const v = String(value || '').trim();
    if (/^#?[0-9a-fA-F]{6}$/.test(v)) return 'C_' + v.replace('#', '').toUpperCase();
    return 'C_' + v.replace(/[^A-Za-z0-9_]/g, '_').toUpperCase();
  }

  function hexOf(value, palette) {
    const v = String(value || '').trim();
    if (/^#?[0-9a-fA-F]{6}$/.test(v)) return v.replace('#', '').toLowerCase();
    const p = palette.find((c) => c.name === v);
    return p ? p.hex.replace('#', '').toLowerCase() : null;
  }

  /** Base64 of a UTF-8 string, in the browser or node. */
  function b64(text) {
    if (typeof Buffer !== 'undefined') return Buffer.from(text, 'utf8').toString('base64');
    return btoa(unescape(encodeURIComponent(text)));
  }
  function unb64(text) {
    if (typeof Buffer !== 'undefined') return Buffer.from(text, 'base64').toString('utf8');
    return decodeURIComponent(escape(atob(text)));
  }

  /**
   * Compiles [effect]. Returns { errors, draw (JS function or null), java (string), usedColors }.
   * errors: [{ where: 'effect'|'param'|'var'|'layer', id, key, msg }]. Layers with errors are left out of the
   * preview; Java is only meant to be exported when errors is empty.
   */
  function compile(effect) {
    const e = MODEL.normalize(JSON.parse(JSON.stringify(effect)));
    const errors = [];
    const err = (where, id, key, msg) => errors.push({ where, id, key, msg });

    // ---- names ----
    const names = new Set();
    const paletteNames = new Set();
    e.palette.forEach((c, idx) => {
      if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(c.name)) err('palette', idx, 'name', `colour name "${c.name}": letters, digits and _ only`);
      else if (paletteNames.has(c.name)) err('palette', idx, 'name', `colour "${c.name}" is defined twice`);
      paletteNames.add(c.name);
      if (!/^#?[0-9a-fA-F]{6}$/.test(c.hex)) err('palette', idx, 'hex', `colour "${c.name}": ${c.hex} is not #rrggbb`);
    });
    const firstParam = e.directional ? 6 : 0;
    if (e.params.length > 9 - firstParam) {
      err('effect', null, 'params', e.directional ? 'directional effects have room for 3 params (6, 7, 8)' : 'at most 9 params');
    }
    e.params.forEach((p, idx) => {
      const bad = X.validName(p.name);
      if (bad) err('param', idx, 'name', `param "${p.name}": ${bad}`);
      else if (names.has(p.name)) err('param', idx, 'name', `"${p.name}" is used twice`);
      names.add(p.name);
      if (!Number.isFinite(parseFloat(p.def))) err('param', idx, 'def', `param "${p.name}": default must be a number`);
      if (parseFloat(p.def) === -1) err('param', idx, 'def', `param "${p.name}": -1 means "not set" to the game, pick another default`);
    });

    const globalScope = new Set([...Object.keys(X.BUILTINS), ...e.params.map((p) => p.name)]);
    const used = new Set();

    function compileExpr(src, scope, where, id, key, sink) {
      try {
        const ast = X.parse(src);
        X.check(ast, scope).forEach((n) => { used.add(n); if (sink) sink.add(n); });
        return ast;
      } catch (ex) {
        err(where, id, key, ex.message);
        return null;
      }
    }

    // ---- variables ----
    const varPlan = [];
    e.vars.forEach((v, idx) => {
      const bad = X.validName(v.name);
      if (bad) { err('var', idx, 'name', `variable "${v.name}": ${bad}`); return; }
      if (names.has(v.name)) { err('var', idx, 'name', `"${v.name}" is used twice`); return; }
      const ast = compileExpr(v.expr, globalScope, 'var', idx, 'expr');
      names.add(v.name);
      globalScope.add(v.name);
      varPlan.push({ name: v.name, ast });
    });

    // ---- effect-level: size, opacity, sounds, shake, flash ----
    const colorsUsed = new Map(); // const name -> hex
    const fx = {};
    ['gSize', 'gOpacity', 'shakeAmt', 'shakeRadius', 'flashAlpha', 'flashRadius'].forEach((k) => {
      fx[k] = compileExpr(e[k], globalScope, 'effect', null, k);
    });
    fx.sounds = e.sounds.map((snd, idx) => {
      if (!SOUND_ID.test(snd.id)) err('sound', idx, 'id', `sound "${snd.id}": use a sound id like minecraft:block.beacon.activate`);
      const one = { id: snd.id };
      ['tick', 'volume', 'pitch', 'every'].forEach((k) => { one[k] = compileExpr(snd[k], globalScope, 'sound', idx, k); });
      return one;
    });
    if (!isConst(fx.flashAlpha, 0)) {
      const hex = hexOf(e.flashColor, e.palette);
      if (hex === null) err('effect', null, 'flashColor', `screen tint: unknown colour "${e.flashColor}"`);
      else colorsUsed.set(colorConst(e.flashColor), hex);
    }
    ['vigAlpha', 'vigRadius'].forEach((k) => { fx[k] = compileExpr(e[k], globalScope, 'effect', null, k); });
    MODEL.POST_KEYS.concat(['postRadius']).forEach((k) => { fx[k] = compileExpr(e[k], globalScope, 'effect', null, k); });
    if (!isConst(fx.vigAlpha, 0)) {
      const hex = hexOf(e.vigColor, e.palette);
      if (hex === null) err('effect', null, 'vigColor', `vignette: unknown colour "${e.vigColor}"`);
      else colorsUsed.set(colorConst(e.vigColor), hex);
    }
    fx.texts = e.texts.map((tx, idx) => {
      const one = { title: String(tx.title), sub: String(tx.sub), pos: Math.max(0, MODEL.TEXT_POS.findIndex((p) => p[0] === tx.pos)) };
      if (!one.title.trim() && !one.sub.trim()) err('text', idx, 'title', `screen text ${idx + 1} has no text`);
      ['tick', 'len', 'alpha', 'size', 'radius'].forEach((k) => { one[k] = compileExpr(tx[k], globalScope, 'text', idx, k); });
      const hex = hexOf(tx.color, e.palette);
      if (hex === null) err('text', idx, 'color', `screen text ${idx + 1}: unknown colour "${tx.color}"`);
      else { colorsUsed.set(colorConst(tx.color), hex); one.konst = colorConst(tx.color); }
      return one;
    });
    fx.spawns = e.spawns.map((sp, idx) => {
      const id = String(sp.id).trim();
      const one = { id: /^\d+$/.test(id) ? Number(id) : null, follow: !!sp.follow };
      if (one.id === null) err('spawn', idx, 'id', `played effect ${idx + 1}: the id must be a whole number (its number in EffectIds)`);
      else if (one.id === e.idNumber) err('spawn', idx, 'id', `played effect ${idx + 1}: an effect cannot play itself`);
      ['tick', 'every', 'x', 'y', 'z', 'duration'].forEach((k) => { one[k] = compileExpr(sp[k], globalScope, 'spawn', idx, k); });
      return one;
    });

    // ---- layers ----
    const layerPlans = [];
    e.layers.forEach((layer) => {
      if (!layer.enabled) return;
      const def = MODEL.TYPES[layer.type];
      const before = errors.length;
      const outer = new Set([...globalScope, 'lt', 'lp']);
      const scope = new Set([...outer, 'i', 'n']);
      const pathScope = new Set([...scope, 's']);
      const layerUsed = new Set();
      const L = { layer, def, exprs: {}, colors: [] };
      if (!MODEL.ANCHORS.some((a) => a[0] === layer.anchor)) err('layer', layer.id, 'anchor', `unknown anchor "${layer.anchor}"`);
      if (!MODEL.ORIENTS.some((o) => o[0] === layer.orient)) err('layer', layer.id, 'orient', `unknown orientation "${layer.orient}"`);

      TIMING.forEach((k) => { L.exprs[k] = compileExpr(layer[k], globalScope, 'layer', layer.id, k, layerUsed); });
      L.exprs.tLength = String(layer.tLength || '').trim() ? compileExpr(layer.tLength, globalScope, 'layer', layer.id, 'tLength', layerUsed) : null;
      STYLE.forEach((k) => { L.exprs[k] = compileExpr(layer[k], scope, 'layer', layer.id, k, layerUsed); });
      L.repeat = compileExpr(layer.repeat, outer, 'layer', layer.id, 'repeat', layerUsed);
      L.visible = compileExpr(layer.visible, scope, 'layer', layer.id, 'visible', layerUsed);
      PLACEMENT.forEach((k) => { L.exprs[k] = compileExpr(layer[k], scope, 'layer', layer.id, k, layerUsed); });
      def.props.forEach((p) => {
        if (p.kind === 'bool' || p.kind === 'choice') return;
        if (p.kind === 'model') {
          const name = String(layer[p.key] || '');
          if (!name) err('layer', layer.id, p.key, 'choose a model (load an OBJ in the Effect tab → Models)');
          else if (!e.models.some((m) => m.name === name)) err('layer', layer.id, p.key, `unknown model "${name}" (Effect tab → Models)`);
          return;
        }
        L.exprs[p.key] = compileExpr(layer[p.key], p.kind === 'path' ? pathScope : scope, 'layer', layer.id, p.key, layerUsed);
      });
      (def.colors || []).forEach((slot, si) => {
        const ck = si === 0 ? 'color' : 'color' + (si + 1), ak = si === 0 ? 'alpha' : 'alpha' + (si + 1);
        let colorName = layer[ck];
        if (si > 0 && !String(colorName || '').trim()) colorName = layer.color;
        let alphaSrc = layer[ak];
        if (si > 0 && !String(alphaSrc || '').trim()) alphaSrc = layer.alpha;
        const hex = hexOf(colorName, e.palette);
        if (hex === null) err('layer', layer.id, ck, `unknown colour "${colorName}"`);
        else colorsUsed.set(colorConst(colorName), hex);
        const ast = compileExpr(alphaSrc, def.pathAlpha ? pathScope : scope, 'layer', layer.id, ak, layerUsed);
        const same = si > 0 && !String(layer[ck] || '').trim() && !String(layer[ak] || '').trim();
        const cs = { konst: colorConst(colorName), ast, same };
        const toName = String(layer[ck + 'To'] || '').trim();
        if (toName) {
          const toHex = hexOf(toName, e.palette);
          if (toHex === null) err('layer', layer.id, ck + 'To', `unknown colour "${toName}"`);
          else colorsUsed.set(colorConst(toName), toHex);
          cs.to = colorConst(toName);
          cs.k = compileExpr(layer[ck + 'K'], def.pathAlpha ? pathScope : scope, 'layer', layer.id, ck + 'K', layerUsed);
          cs.same = false;
        }
        L.colors.push(cs);
      });
      L.solid = layer.type === 'modelSolid';
      if (L.solid) {
        // its textured pass ("name" / "name+") if it draws its texture
        const m = e.models.find((x) => x.name === layer.model);
        L.texPass = layer.useTexture && m && m.tex ? m.name + (layer.blend === 'blend' ? '' : '+') : null;
      }
      if (errors.length > before) { L.broken = true; }
      L.needLoop = !(L.repeat && X.constant(L.repeat) === 1) || layerUsed.has('i') || layerUsed.has('n');
      L.alwaysVisible = L.visible && X.constant(L.visible) !== null && X.constant(L.visible) !== 0;
      L.window = !isConst(L.exprs.tStart, 0) || !!L.exprs.tLength;
      L.fades = !isConst(L.exprs.tIn, 0) || !isConst(L.exprs.tOut, 0);
      L.halo = !isConst(L.exprs.haloW, 0);
      L.wobble = !isConst(L.exprs.wobAmp, 0);
      L.dash = !isConst(L.exprs.dashOn, 0);
      L.opacity = !isConst(L.exprs.opacity, 1) || L.fades;
      L.orbit = !isConst(L.exprs.orbitR, 0);
      L.needLt = layerUsed.has('lt');
      L.needLp = layerUsed.has('lp');
      L.styled = L.opacity || L.halo || L.wobble || L.dash;
      if (L.window || L.fades || L.needLt || L.needLp) used.add('t');
      if (L.needLp || L.fades) used.add('T');
      layerPlans.push(L);
    });

    // ---- cutscene ----
    const cs = e.cutscene;
    if (cs && cs.enabled) {
      const cerr = (key, msg) => err('cutscene', null, key, msg);
      if (!CUTSCENE_ID.test(MODEL.cutsceneId(e))) cerr('id', `cutscene id "${MODEL.cutsceneId(e)}": lower-case letters, digits, _ - . / only`);
      if (e.infinite) cerr('infinite', 'a cutscene has a fixed length: turn off "Loops forever" in the Effect tab');
      if (e.directional) cerr('directional', 'a cutscene plays at one place: turn off "Start → end" in the Effect tab');
      if (!cs.keys.length) cerr('keys', 'add at least one camera key (Cutscene tab: + Key from view)');
      if (!(cs.radius >= 1 && cs.radius <= 512)) cerr('radius', 'radius must be 1 - 512 blocks');
      cs.keys.forEach((k, idx) => {
        if (!VFX.camera.EASES.some((x) => x[0] === k.ease)) err('key', idx, 'ease', `camera key ${idx + 1}: unknown ease "${k.ease}"`);
        if (k.t < 0 || k.t > e.duration) err('key', idx, 't', `camera key ${idx + 1}: tick ${k.t} is outside 0 - ${e.duration}`);
      });
      cs.captions.forEach((c, idx) => {
        if (!String(c.text).trim()) err('caption', idx, 'text', `caption ${idx + 1} has no text`);
      });
      cs.commands.forEach((c, idx) => {
        const cmd = String(c.cmd).trim();
        if (!cmd) err('command', idx, 'cmd', `command ${idx + 1} is empty`);
        else if (/[\r\n]/.test(c.cmd)) err('command', idx, 'cmd', `command ${idx + 1}: one command per line`);
        if (c.t < 0 || c.t > e.duration) err('command', idx, 't', `command ${idx + 1}: tick ${c.t} is outside 0 - ${e.duration}`);
      });
    }

    const plan = { e, firstParam, varPlan, layerPlans, colorsUsed, used, fx };
    let draw = null;
    try {
      draw = buildJS(plan);
    } catch (ex) {
      err('effect', null, 'js', 'internal: ' + ex.message);
    }
    // like usesXray() in the exported class: only then are the two x-ray passes drawn
    const xray = layerPlans.some((L) => L.layer.xray && !L.solid);
    return { errors, draw, xray, texPasses: texPasses(layerPlans), java: buildJava(plan, errors), effect: e };
  }

  /** The textured passes the effect needs (VfxEffect#texturePasses), in layer order, each once. */
  function texPasses(layerPlans) {
    return [...new Set(layerPlans.filter((L) => L.texPass).map((L) => L.texPass))];
  }

  // ---------------------------------------------------------------------------------------------------------------
  // shared emitter

  function emitBody(plan, B) {
    const { e, firstParam, varPlan, layerPlans, fx } = plan;
    const lines = [];
    const out = (depth, s) => lines.push(B.indent(depth) + s);
    const fxe = (ast, def) => (ast ? B.expr(ast) : B.num(def));

    const builtins = BUILTIN_VARS.filter((n) => plan.used.has(n));
    if (builtins.length) out(0, B.decl(builtins.map((n) => `${n} = c.${n}`).join(', ')));
    e.params.forEach((p, idx) => out(0, B.decl(`${p.name} = ${B.param(firstParam + idx, parseFloat(p.def), p)}`)));
    varPlan.forEach((v) => out(0, B.decl(`${v.name} = ${v.ast ? B.expr(v.ast) : B.num(0)}`)));

    // whole-effect settings and events (the canvas fires events once per frame)
    if (!isConst(fx.gSize, 1) || !isConst(fx.gOpacity, 1)) out(0, `c.global(${fxe(fx.gSize, 1)}, ${fxe(fx.gOpacity, 1)});`);
    fx.sounds.forEach((snd) => {
      if (!SOUND_ID.test(snd.id)) return;
      out(0, `c.sound(${JSON.stringify(snd.id)}, ${fxe(snd.tick, 0)}, ${fxe(snd.volume, 1)}, ${fxe(snd.pitch, 1)}, ${fxe(snd.every, 0)});`);
    });
    if (!isConst(fx.shakeAmt, 0)) out(0, `c.shake(${fxe(fx.shakeAmt, 0)}, ${fxe(fx.shakeRadius, 24)});`);
    if (!isConst(fx.flashAlpha, 0) && plan.colorsUsed.has(colorConst(e.flashColor))) {
      out(0, `c.flash(argb(${colorConst(e.flashColor)}, ${fxe(fx.flashAlpha, 0)}), ${fxe(fx.flashRadius, 24)});`);
    }
    if (!isConst(fx.vigAlpha, 0) && plan.colorsUsed.has(colorConst(e.vigColor))) {
      out(0, `c.vignette(argb(${colorConst(e.vigColor)}, ${fxe(fx.vigAlpha, 0)}), ${fxe(fx.vigRadius, 24)});`);
    }
    if (MODEL.POST_KEYS.some((k) => k !== 'postShock' && !isConst(fx[k], 0))) {
      out(0, `c.post(${MODEL.POST_KEYS.map((k) => fxe(fx[k], 0)).join(', ')}, ${e.postCenter === 'screen' ? 'false' : 'true'}, ${fxe(fx.postRadius, 24)});`);
    }
    fx.texts.forEach((tx) => {
      if (!tx.konst || (!tx.title.trim() && !tx.sub.trim())) return;
      out(0, `c.text(${JSON.stringify(tx.title)}, ${JSON.stringify(tx.sub)}, ${fxe(tx.tick, 0)}, ${fxe(tx.len, 60)}, ` +
        `argb(${tx.konst}, ${fxe(tx.alpha, 1)}), ${tx.pos}, ${fxe(tx.size, 2)}, ${fxe(tx.radius, 0)});`);
    });
    fx.spawns.forEach((sp) => {
      if (sp.id === null || sp.id === e.idNumber) return;
      out(0, `c.spawn(${sp.id}, ${fxe(sp.tick, 0)}, ${fxe(sp.every, 0)}, ${fxe(sp.x, 0)}, ${fxe(sp.y, 0)}, ${fxe(sp.z, 0)}, ` +
        `${fxe(sp.duration, 0)}, ${sp.follow ? 'true' : 'false'});`);
    });

    const live = layerPlans.filter((L) => !(B.skipBroken && L.broken));
    out(0, B.frameDecl());

    const emitLayer = (L, d) => {
      const { layer, def } = L;
      const title = String(layer.name).replace(/[\r\n]/g, ' ');
      const note = layer.note ? ' - ' + String(layer.note).replace(/[\r\n]/g, ' ') : '';
      out(d, `// ${title}${title === def.label ? '' : ` (${def.label})`}${note}`);
      const ex = (k) => (L.exprs[k] ? B.expr(L.exprs[k]) : B.num(0));
      const S = ex('tStart');
      const len = L.exprs.tLength ? `(${B.expr(L.exprs.tLength)})` : null;

      // the layer's block: its time window, or a plain block
      let depth = d;
      if (L.window) {
        const conds = [];
        if (!isConst(L.exprs.tStart, 0)) conds.push(`t >= ${S}`);
        if (len) conds.push(`t < ${S} + ${len}`);
        out(depth, `if (${conds.join(' && ')}) {`);
      } else {
        out(depth, '{');
      }
      depth++;
      if (L.needLt) out(depth, B.decl(`lt = ${B.f32(`(t - ${S}) * ${ex('tSpeed')}`)}`));
      if (L.needLp) out(depth, B.decl(`lp = ${B.f32(`saturate((t - ${S}) / max(${len || `T - ${S}`}, ${B.num(0.001)}))`)}`));

      const inner = depth;
      if (L.needLoop) {
        out(depth, B.loop(L.repeat ? B.expr(L.repeat) : B.num(1)));
        depth++;
        if (!L.alwaysVisible && L.visible) out(depth, `if (!(${B.cond(L.visible)})) continue;`);
      } else if (!L.alwaysVisible && L.visible) {
        out(depth, `if (${B.cond(L.visible)}) {`);
        depth++;
      }

      // style for the shapes below
      if (L.opacity) {
        const parts = [];
        if (!isConst(L.exprs.opacity, 1)) parts.push(`(${ex('opacity')})`);
        if (L.fades) parts.push(`fadeIO(t - ${S}, ${len || (e.infinite ? B.num(0) : `T - ${S}`)}, ${ex('tIn')}, ${ex('tOut')})`);
        out(depth, `c.opacity(${parts.join(' * ')});`);
      }
      if (L.wobble) out(depth, `c.wobble(${ex('wobAmp')}, ${ex('wobScale')}, ${ex('wobSpeed')});`);
      if (L.dash) out(depth, `c.dash(${ex('dashOn')}, ${ex('dashOff')}, ${ex('dashShift')});`);

      const anchorIdx = Math.max(0, MODEL.ANCHORS.findIndex((a) => a[0] === layer.anchor));
      const orientIdx = Math.max(0, MODEL.ORIENTS.findIndex((o) => o[0] === layer.orient));
      let px = ex('x'), pz = ex('z');
      if (L.orbit) {
        const zero = B.num(0);
        const ox = `cos(rad(${ex('orbitA')})) * (${ex('orbitR')})`, oz = `sin(rad(${ex('orbitA')})) * (${ex('orbitR')})`;
        px = px === zero ? ox : `${px} + ${ox}`;
        pz = pz === zero ? oz : `${pz} + ${oz}`;
      }
      out(depth, `f = c.frame(${B.anchor(anchorIdx)}, ${layer.facing ? 'true' : 'false'}, ${px}, ${ex('y')}, ${pz}, ` +
        `${B.orient(orientIdx)}, ${ex('turn')}, ${ex('tilt')}, ${ex('roll')}, ${ex('spin')}, ${ex('scale')});`);
      const a = {};
      def.props.forEach((p) => {
        if (p.kind === 'bool') a[p.key] = B.num(layer[p.key] ? 1 : 0);
        else if (p.kind === 'choice') a[p.key] = B.num(Math.max(0, (p.options || []).findIndex((o) => o[0] === layer[p.key])));
        else if (p.kind === 'model') a[p.key] = JSON.stringify(String(layer[p.key] || ''));
        else a[p.key] = ex(p.key);
      });
      a.light = B.num(layer.blend === 'blend' ? 0 : 1);
      L.colors.forEach((cslot, si) => {
        const alpha = cslot.ast ? B.expr(cslot.ast) : B.num(1);
        a['c' + (si + 1)] = cslot.to
          ? `argbMix(${cslot.konst}, ${cslot.to}, ${cslot.k ? B.expr(cslot.k) : B.num(0)}, ${alpha})`
          : `argb(${cslot.konst}, ${alpha})`;
      });
      const drawOnce = (dd) => {
        if (layer.type === 'path') {
          out(dd, 'c.pathBegin();');
          out(dd, B.pathLoop(ex('samples')));
          const col = L.colors.length > 1 && !L.colors[1].same ? `lerpArgb(${a.c1}, ${a.c2}, s)` : a.c1;
          out(dd + 1, `c.pathTo(f, ${a.px}, ${a.py}, ${a.pz}, ${a.width}, ${col});`);
          out(dd, '}');
        } else {
          const call = (B.js && def.jsCall) ? def.jsCall(a) : def.call(a);
          out(dd, call + ';');
        }
      };
      const drawStyled = (dd) => {
        if (L.halo) {
          out(dd, `c.halo(${ex('haloW')}, ${ex('haloA')});`);
          drawOnce(dd);
          out(dd, `c.halo(${B.num(0)}, ${B.num(1)});`);
        }
        drawOnce(dd);
      };
      drawStyled(depth);
      if (layer.mirror) {
        out(depth, 'f.mirror();');
        drawStyled(depth);
      }
      while (depth > inner) {
        depth--;
        out(depth, '}');
      }
      if (L.styled) out(depth, 'c.plain();');
      out(d, '}');
    };

    // solid models pick their own passes: the body in its textured pass (or blend / light), rim and edge in light
    const solids = live.filter((L) => L.solid);
    if (solids.length) {
      out(0, 'if (c.textured() || !c.xray()) {');
      solids.forEach((L) => emitLayer(L, 1));
      out(0, '}');
    }
    if (texPasses(live).length) out(0, 'if (c.textured()) return;');

    // group the layers by pass: blend / light, each normal or x-ray
    const rest = live.filter((L) => !L.solid);
    const groups = [[true, false], [false, false], [true, true], [false, true]]
      .map(([bl, xr]) => ({ bl, xr, layers: rest.filter((L) => (L.layer.blend === 'blend') === bl && !!L.layer.xray === xr) }))
      .filter((g) => g.layers.length);
    const anyXray = rest.some((L) => L.layer.xray);
    if (!anyXray && groups.length === 2) {
      out(0, 'if (c.blend()) {');
      groups[0].layers.forEach((L) => emitLayer(L, 1));
      out(0, '} else {');
      groups[1].layers.forEach((L) => emitLayer(L, 1));
      out(0, '}');
    } else if (!anyXray && groups.length === 1) {
      out(0, groups[0].bl ? 'if (!c.blend()) return;' : 'if (c.blend()) return;');
      groups[0].layers.forEach((L) => emitLayer(L, 0));
    } else {
      groups.forEach((g, gi) => {
        out(0, `${gi ? '} else ' : ''}if (c.is(${g.bl}, ${g.xr})) {`);
        g.layers.forEach((L) => emitLayer(L, 1));
      });
      if (groups.length) out(0, '}');
    }
    return lines;
  }

  // ---------------------------------------------------------------------------------------------------------------
  // JavaScript backend

  function buildJS(plan) {
    const B = {
      js: true,
      skipBroken: true,
      f32: (s) => `F(${s})`,
      indent: (d) => '  '.repeat(d + 1),
      decl: (s) => `const ${s};`,
      num: (v) => String(v),
      expr: (ast) => X.toJS(ast),
      cond: (ast) => `(${X.toJS(ast)}) !== 0`,
      param: (idx, def) => `c.param(${idx}, ${def})`,
      frameDecl: () => 'let f;',
      loop: (count) => `for (let _i = 0, _n = c.count(${count}); _i < _n; _i++) { const i = _i, n = _n;`,
      pathLoop: (samples) => `for (let _k = 0, _m = Math.max(1, c.count(${samples})); _k <= _m; _k++) { const s = F(_k / _m);`,
      anchor: (i) => String(i),
      orient: (i) => String(i),
    };
    // the loop line opens a brace that emitLayer closes; the visible check lives inside it
    const body = emitBody(plan, B);
    const consts = [...plan.colorsUsed].map(([k, hex]) => `const ${k} = rgb(0x${hex});`);
    const src = `"use strict";\nconst F = Math.fround;\nconst {${MATH_NAMES.join(', ')}} = M;\n${consts.join('\n')}\n` +
      `return function draw(c) {\n${body.join('\n')}\n};`;
    // eslint-disable-next-line no-new-func
    return new Function('M', src)(VFX.math);
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Java backend

  function buildJava(plan, errors) {
    const { e, firstParam, colorsUsed } = plan;
    const cls = MODEL.className(e);
    const B = {
      js: false,
      skipBroken: false,
      f32: (s) => s,
      indent: (d) => '    '.repeat(d + 2),
      decl: (s) => `float ${s};`,
      num: (v) => X.numJava(v),
      expr: (ast) => X.toJava(ast),
      cond: (ast) => X.toJavaBool(ast),
      param: (idx, def) => `param(${idx}, ${X.numJava(def)})`,
      frameDecl: () => 'VfxFrame f;',
      anchor: (i) => `VfxCanvas.${MODEL.ANCHOR_JAVA[i]}`,
      orient: (i) => `VfxCanvas.${MODEL.ORIENT_JAVA[i]}`,
    };
    // Java loops put the float declarations on their own line (split at \u0000 below)
    B.loop = (count) => `for (int _i = 0, _n = c.count(${count}); _i < _n; _i++) {\u0000float i = _i, n = _n;`;
    B.pathLoop = (samples) => `for (int _k = 0, _m = Math.max(1, c.count(${samples})); _k <= _m; _k++) {\u0000float s = _k / (float) _m;`;
    const raw = emitBody(plan, B);
    const body = [];
    raw.forEach((line) => {
      const k = line.indexOf('\u0000');
      if (k < 0) { body.push(line); return; }
      const head = line.slice(0, k), tail = line.slice(k + 1);
      const ind = /^\s*/.exec(head)[0];
      body.push(head);
      body.push(ind + '    ' + tail);
    });

    const doc = [];
    doc.push('/**');
    if (e.description) String(e.description).split(/\r?\n/).forEach((l) => doc.push(` * ${l.replace(/\*\//g, '* /')}`));
    if (e.description) doc.push(' * <p>');
    doc.push(` * Made with VFX Studio (vfx-studio/index.html). Default duration ${e.duration} ticks${e.infinite ? ', loops until cancelled' : ''}.`);
    if (e.directional) doc.push(' * Directional: play it with start/end points (params 0-5); it draws from the start toward the end.');
    if (e.params.length) {
      doc.push(' * Params:');
      e.params.forEach((p, idx) => doc.push(` * <br>${firstParam + idx} - ${p.name} (default ${p.def})${p.note ? ': ' + p.note.replace(/\*\//g, '* /') : ''}`));
    }
    doc.push(' * <p>');
    doc.push(' * To change it, open this file in VFX Studio (Import) rather than editing by hand - the next export replaces it.');
    doc.push(' */');

    const consts = [...colorsUsed].map(([k, hex]) => `    private static final float[] ${k} = rgb(0x${hex.toUpperCase()});`);
    const lines = [];
    lines.push(`package ${e.pkg};`);
    lines.push('');
    lines.push('import de.jakob.lotm.rendering.vfxkit.VfxCanvas;');
    lines.push('import de.jakob.lotm.rendering.vfxkit.VfxEffect;');
    lines.push('import de.jakob.lotm.rendering.vfxkit.VfxFrame;');
    lines.push('import de.jakob.lotm.util.data.Location;');
    lines.push('');
    lines.push('import static de.jakob.lotm.rendering.vfxkit.VfxMath.*;');
    lines.push('');
    doc.forEach((l) => lines.push(l));
    lines.push(`public class ${cls} extends VfxEffect {`);
    lines.push('');
    if (consts.length) {
      consts.forEach((l) => lines.push(l));
      lines.push('');
    }
    lines.push(`    public ${cls}(Location location, int duration, boolean infinite) {`);
    lines.push('        super(location, duration, infinite);');
    lines.push('    }');
    lines.push('');
    if (e.hideFirstPerson) {
      lines.push('    @Override');
      lines.push('    protected boolean hideInFirstPerson() {');
      lines.push('        return true;');
      lines.push('    }');
      lines.push('');
    }
    const tex = texPasses(plan.layerPlans);
    if (tex.length) {
      lines.push('    @Override');
      lines.push('    protected String[] texturePasses() {');
      lines.push(`        return new String[]{${tex.map((x) => JSON.stringify(x)).join(', ')}};`);
      lines.push('    }');
      lines.push('');
    }
    if (plan.layerPlans.some((L) => L.layer.xray && !L.solid)) {
      lines.push('    @Override');
      lines.push('    protected boolean usesXray() {');
      lines.push('        return true;');
      lines.push('    }');
      lines.push('');
    }
    lines.push('    @Override');
    lines.push('    protected void draw(VfxCanvas c) {');
    body.forEach((l) => lines.push(l));
    lines.push('    }');
    lines.push('}');
    lines.push('');
    const json = JSON.stringify(e);
    const enc = b64(json);
    for (let k = 0; k < enc.length; k += 100) lines.push(`// vfx-studio:${enc.slice(k, k + 100)}`);
    if (errors.length) {
      lines.unshift(`// NOT READY: ${errors.length} problem(s) - fix them in the studio first.`);
    }
    return lines.join('\n') + '\n';
  }

  /** True if the effect draws or fires anything (else a cutscene needs no Java class). */
  function hasVisuals(e) {
    const zero = (v) => { const n = Number(String(v).trim()); return Number.isFinite(n) && n === 0; };
    return e.layers.some((l) => l.enabled) || e.sounds.length > 0 || e.texts.length > 0 || e.spawns.length > 0 ||
      !zero(e.shakeAmt) || !zero(e.flashAlpha) || !zero(e.vigAlpha) ||
      MODEL.POST_KEYS.some((k) => k !== 'postShock' && !zero(e[k]));
  }

  /**
   * The cutscene file the mod loads from data/lotmcraft/cutscenes/<id>.json (see CutsceneDefinition.fromJson).
   * It carries the whole design in "studio", so Open… on it brings the cutscene back.
   */
  function cutsceneJson(effect) {
    const e = MODEL.normalize(JSON.parse(JSON.stringify(effect)));
    const cs = e.cutscene;
    const r3 = (v) => Math.round(Number(v) * 1000) / 1000;
    const keys = cs.keys.slice().sort((a, b) => a.t - b.t).map((k) => {
      const o = { t: r3(k.t), x: r3(k.x), y: r3(k.y), z: r3(k.z) };
      if (cs.lookAt) Object.assign(o, { tx: r3(k.tx), ty: r3(k.ty), tz: r3(k.tz) });
      else Object.assign(o, { yaw: r3(k.yaw), pitch: r3(k.pitch) });
      Object.assign(o, { roll: r3(k.roll), fov: r3(k.fov), ease: k.ease });
      return o;
    });
    const out = {
      duration: e.duration,
      effect: hasVisuals(e) ? e.idNumber : -1,
      follow: !!e.follow,
      audience: cs.audience,
      radius: cs.radius,
      skippable: cs.skippable,
      invulnerable: cs.invulnerable,
      hide_hud: cs.hideHud,
      letterbox: cs.bars,
      fade_in: Math.max(0, Math.round(cs.fadeIn)),
      fade_out: Math.max(0, Math.round(cs.fadeOut)),
      turn_with_yaw: cs.turnWithYaw,
      look_at: cs.lookAt,
      smooth: cs.smooth,
      keys,
      captions: cs.captions.slice().sort((a, b) => a.t - b.t).map((c) => ({ t: Math.round(c.t), length: Math.round(c.len), text: c.text })),
      commands: cs.commands.slice().sort((a, b) => a.t - b.t).map((c) => ({ t: Math.round(c.t), command: String(c.cmd).trim(), as: c.as })),
      studio: b64(JSON.stringify(e)),
    };
    // one key / caption per line keeps the file readable and diffable
    const list = (arr) => (arr.length ? `[\n${arr.map((x) => '    ' + JSON.stringify(x)).join(',\n')}\n  ]` : '[]');
    return JSON.stringify(Object.assign({}, out, { keys: '__K__', captions: '__C__', commands: '__M__' }), null, 2)
      .replace('"__K__"', () => list(keys)).replace('"__C__"', () => list(out.captions))
      .replace('"__M__"', () => list(out.commands)) + '\n';
  }

  /** Pulls the effect back out of an exported Java file, a cutscene .json or .vfx.json text. */
  function importText(text) {
    const s = String(text || '').trim();
    if (s.startsWith('{')) {
      const j = JSON.parse(s);
      if (j && typeof j.studio === 'string' && !j.layers) return MODEL.normalize(JSON.parse(unb64(j.studio)));
      return MODEL.normalize(j);
    }
    const chunks = [];
    s.split(/\r?\n/).forEach((line) => {
      const m = /^\s*\/\/\s*vfx-studio:(\S+)/.exec(line);
      if (m) chunks.push(m[1]);
    });
    if (!chunks.length) throw new Error('no VFX Studio data found - only files exported by the studio can be imported');
    return MODEL.normalize(JSON.parse(unb64(chunks.join(''))));
  }

  /** Copy-paste snippets for wiring the effect into the mod. */
  function snippets(effect) {
    const e = MODEL.normalize(effect);
    const cls = MODEL.className(e), konst = MODEL.constName(e);
    const firstParam = e.directional ? 6 : 0;
    const paramList = e.params.map((p) => X.numJava(parseFloat(p.def) || 0));
    const paramNote = e.params.length ? ` // ${e.params.map((p, i) => `${firstParam + i}: ${p.name}`).join(', ')}` : '';
    const ids = `// EffectIds.java - pick a free number\npublic static final int ${konst} = ${e.idNumber};`;
    const reg = `// EffectRegistry.java, in the static block\nregister(EffectIds.${konst}, ${e.pkg}.${cls}::new, ${e.duration}${e.infinite ? ', true' : ''});`;
    const dur = e.infinite ? '' : `${e.duration}`;
    let params;
    if (e.directional) {
      params = `EffectParams.directionWithParams(${dur || 'null'}, from.x, from.y, from.z, to.x, to.y, to.z${paramList.length ? ', ' + paramList.join(', ') : ''})`;
    } else if (paramList.length) {
      params = e.infinite ? `EffectParams.ofParams(${paramList.join(', ')})` : `EffectParams.of(${dur}, ${paramList.join(', ')})`;
    } else {
      params = e.infinite ? 'EffectParams.asInfinite()' : `EffectParams.ofDuration(${dur})`;
    }
    const lines = ['// server side (ability code). Everyone in the level sees it; pass a ServerPlayer instead of the level to show it to one player.'];
    if (e.directional) {
      lines.push(`UUID id = EffectManager.playEffect(EffectIds.${konst}, from.x, from.y, from.z, serverLevel,`);
      lines.push(`        ${params});${paramNote}`);
    } else if (e.follow) {
      lines.push(`UUID id = EffectManager.playMovableEffect(EffectIds.${konst}, serverLevel, entity,`);
      lines.push(`        ${params});${paramNote}`);
    } else {
      lines.push(`UUID id = EffectManager.playEffect(EffectIds.${konst}, pos.x, pos.y, pos.z, serverLevel,`);
      lines.push(`        ${params});${paramNote}`);
    }
    if (e.infinite) lines.push('// it loops until you stop it:', 'EffectManager.cancelEffect(id, serverLevel);');
    const values = e.params.map((p) => p.def).join(' ');
    const test = e.directional
      ? `/vfx path ${e.idNumber} ~ ~1 ~ ~ ~1 ~10 ${e.duration}${values ? ' ' + values : ''}`
      : e.follow ? `/vfx play ${e.idNumber} ${e.duration}${values ? ' ' + values : ''}`
        : `/vfx at ${e.idNumber} ~ ~ ~ ${e.duration}${values ? ' ' + values : ''}`;
    const out = { ids, reg, trigger: lines.join('\n'), test, cls, konst, file: `${cls}.java`, path: `src/main/java/${e.pkg.replace(/\./g, '/')}/${cls}.java` };
    if (e.cutscene && e.cutscene.enabled) {
      const id = MODEL.cutsceneId(e), cs = e.cutscene;
      out.cutscene = {
        id: `${CUTSCENE_NS}:${id}`,
        visuals: hasVisuals(e),
        file: `${id.split('/').pop()}.json`,
        path: `src/main/resources/data/${CUTSCENE_NS}/cutscenes/${id}.json`,
        test: `/cutscene play ${CUTSCENE_NS}:${id}`,
        trigger: [
          '// server side. Plays it on the player (at their feet, turned to their facing); who sees it is the cutscene\'s',
          `// own setting (${cs.audience}${cs.audience === 'radius' ? ' ' + cs.radius : ''}). Returns the players who were shown it.`,
          `ResourceLocation ${konst}_CUTSCENE = ResourceLocation.fromNamespaceAndPath(LOTMCraft.MOD_ID, "${id}");`,
          `CutsceneManager.play(${konst}_CUTSCENE, serverPlayer);`,
          '// or at a place, with an optional subject player, and optionally overriding who sees it:',
          `CutsceneManager.play(${konst}_CUTSCENE, serverLevel, pos, yaw, subjectOrNull);`,
          `CutsceneManager.play(${konst}_CUTSCENE, serverLevel, pos, yaw, subjectOrNull, CutsceneDefinition.Audience.RADIUS, 128);`,
          '// end it early (also works for forced cutscenes):',
          'CutsceneManager.stop(serverPlayer);',
        ].join('\n'),
      };
    }
    return out;
  }

  VFX.compiler = { compile, importText, snippets, b64, unb64, hasVisuals, cutsceneJson };
})(typeof window !== 'undefined' ? window : globalThis);
