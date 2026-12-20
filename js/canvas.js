/*
 * VFX Studio - drawing primitives for the preview.
 * Twin of src/main/java/de/jakob/lotm/rendering/vfxkit/VfxCanvas.java (and VfxFrame.java): same methods, same
 * geometry, so the preview is what the game draws. Change one, change the other.
 */
(function (root) {
  'use strict';
  const VFX = root.VFX || (root.VFX = {});
  const M = VFX.math;
  const { DEG, TAU, PI, saturate, smooth, lerp, ihash, hash, noise2, fract, sqrt, mod, lerpArgb, fadeArgb, lightenArgb, shadeArgb } = M;

  // Java does this maths in 32-bit floats; values that feed hash() or floor() are rounded the same way here
  const F = Math.fround;

  const ORIGIN = 0, CHEST = 1, EYE = 2, TOP = 3, HAND = 4, END = 5;
  const GROUND = 0, BILLBOARD = 1, AXIS_BILLBOARD = 2, FACING = 3, LOOK = 4, PATH = 5;

  class Frame {
    constructor() {
      this.ox = 0; this.oy = 0; this.oz = 0;
      this.ux = 1; this.uy = 0; this.uz = 0;
      this.vx = 0; this.vy = 0; this.vz = 1;
      this.wx = 0; this.wy = 1; this.wz = 0;
      this.scale = 1;
    }
    p(x, y, out) {
      out[0] = this.ox + this.ux * x + this.vx * y;
      out[1] = this.oy + this.uy * x + this.vy * y;
      out[2] = this.oz + this.uz * x + this.vz * y;
    }
    p3(x, y, z, out) {
      out[0] = this.ox + this.ux * x + this.wx * y + this.vx * z;
      out[1] = this.oy + this.uy * x + this.wy * y + this.vy * z;
      out[2] = this.oz + this.uz * x + this.wz * y + this.vz * z;
    }
    copy() {
      const f = new Frame();
      Object.assign(f, this);
      return f;
    }
    setU(x, y, z) { this.ux = x; this.uy = y; this.uz = z; }
    setV(x, y, z) { this.vx = x; this.vy = y; this.vz = z; }
    updateW() {
      let wx = this.vy * this.uz - this.vz * this.uy;
      let wy = this.vz * this.ux - this.vx * this.uz;
      let wz = this.vx * this.uy - this.vy * this.ux;
      const l = Math.sqrt(wx * wx + wy * wy + wz * wz);
      if (l > 1e-6) { wx /= l; wy /= l; wz /= l; }
      this.wx = wx; this.wy = wy; this.wz = wz;
    }
    rotate(ax, ay, az, degrees) {
      if (degrees === 0) return;
      const a = degrees * DEG, c = Math.cos(a), s = Math.sin(a);
      const t = [0, 0, 0];
      rot(this.ux, this.uy, this.uz, ax, ay, az, c, s, t); this.ux = t[0]; this.uy = t[1]; this.uz = t[2];
      rot(this.vx, this.vy, this.vz, ax, ay, az, c, s, t); this.vx = t[0]; this.vy = t[1]; this.vz = t[2];
      rot(this.wx, this.wy, this.wz, ax, ay, az, c, s, t); this.wx = t[0]; this.wy = t[1]; this.wz = t[2];
    }
    mirror() { this.ux = -this.ux; this.uy = -this.uy; this.uz = -this.uz; }

    mulAxes(k) {
      this.ux *= k; this.uy *= k; this.uz *= k;
      this.vx *= k; this.vy *= k; this.vz *= k;
      this.wx *= k; this.wy *= k; this.wz *= k;
      this.scale = k;
    }
  }

  function rot(x, y, z, ax, ay, az, c, s, out) {
    const dot = ax * x + ay * y + az * z;
    const cx = ay * z - az * y, cy = az * x - ax * z, cz = ax * y - ay * x;
    out[0] = x * c + cx * s + ax * dot * (1 - c);
    out[1] = y * c + cy * s + ay * dot * (1 - c);
    out[2] = z * c + cz * s + az * dot * (1 - c);
  }

  /** A growable float buffer of triangles: x, y, z, r, g, b, a per vertex. */
  class TriBuffer {
    constructor() { this.data = new Float32Array(7 * 6 * 4096); this.length = 0; }
    reset() { this.length = 0; }
    ensure(n) {
      if (this.length + n <= this.data.length) return;
      let size = this.data.length * 2;
      while (size < this.length + n) size *= 2;
      const next = new Float32Array(size);
      next.set(this.data.subarray(0, this.length));
      this.data = next;
    }
    vert(p, c) {
      const d = this.data, i = this.length;
      d[i] = p[0]; d[i + 1] = p[1]; d[i + 2] = p[2];
      d[i + 3] = ((c >>> 16) & 255) / 255; d[i + 4] = ((c >>> 8) & 255) / 255; d[i + 5] = (c & 255) / 255; d[i + 6] = (c >>> 24) / 255;
      this.length = i + 7;
    }
    get vertices() { return this.length / 7; }
  }

  /** Textured triangles for a model's textured pass: x, y, z, r, g, b, a, u, v per vertex. */
  class TexBuffer {
    constructor() { this.data = new Float32Array(9 * 3 * 1024); this.length = 0; }
    reset() { this.length = 0; }
    ensure(n) {
      if (this.length + n <= this.data.length) return;
      let size = this.data.length * 2;
      while (size < this.length + n) size *= 2;
      const next = new Float32Array(size);
      next.set(this.data.subarray(0, this.length));
      this.data = next;
    }
    vert(p, c, u, v) {
      const d = this.data, i = this.length;
      d[i] = p[0]; d[i + 1] = p[1]; d[i + 2] = p[2];
      d[i + 3] = ((c >>> 16) & 255) / 255; d[i + 4] = ((c >>> 8) & 255) / 255; d[i + 5] = (c & 255) / 255; d[i + 6] = (c >>> 24) / 255;
      d[i + 7] = u; d[i + 8] = v;
      this.length = i + 9;
    }
  }

  // ---- OBJ models: twin of VfxModel.java ----

  const MAX_TRIS = 65536, MAX_EDGES = 65536, MAX_VERTS = 65536;
  const EMPTY_MODEL = Object.freeze({ tp: new Float32Array(0), tuv: new Float32Array(0), tn: new Float32Array(0),
    ep: new Float32Array(0), vp: new Float32Array(0), tris: 0, edges: 0, verts: 0, top: 0, radius: 0, textured: false });

  const objNum = (s) => { const f = F(parseFloat(s)); return Number.isFinite(f) ? f : 0; };
  /** A 1-based (or negative, counted back) OBJ index as 0-based, or -1 if missing / out of range. */
  function objIndex(s, count) {
    if (!/^[+-]?\d+$/.test(s)) return -1;
    const i = parseInt(s, 10);
    const r = i < 0 ? count + i : i - 1;
    return r >= 0 && r < count ? r : -1;
  }

  /**
   * Parses OBJ text into a mesh like VfxModel.parse: centred on x / z, standing on y = 0, largest extent 1; polygons
   * fanned into triangles, their outline edges kept once each, texture v flipped.
   */
  function parseObj(text) {
    const v = [], vt = [], vn = [], tp = [], tuv = [], tn = [], edgeList = [];
    const seen = new Set();
    const cv = new Array(64), ct = new Array(64), cn = new Array(64);
    const corner3 = (i) => { tp.push(v[i * 3], v[i * 3 + 1], v[i * 3 + 2]); };
    const cornerUv = (i) => { if (i < 0) tuv.push(0, 0); else tuv.push(vt[i * 2], F(1 - vt[i * 2 + 1])); };
    const faceNormal = (a, b, c) => {
      const ax = v[a * 3], ay = v[a * 3 + 1], az = v[a * 3 + 2];
      const e1x = F(v[b * 3] - ax), e1y = F(v[b * 3 + 1] - ay), e1z = F(v[b * 3 + 2] - az);
      const e2x = F(v[c * 3] - ax), e2y = F(v[c * 3 + 1] - ay), e2z = F(v[c * 3 + 2] - az);
      const nx = F(F(e1y * e2z) - F(e1z * e2y)), ny = F(F(e1z * e2x) - F(e1x * e2z)), nz = F(F(e1x * e2y) - F(e1y * e2x));
      const l = F(Math.sqrt(F(F(F(nx * nx) + F(ny * ny)) + F(nz * nz))));
      return l > 1.0e-12 ? [F(nx / l), F(ny / l), F(nz / l)] : [0, 1, 0];
    };
    const cornerNormal = (i, face) => {
      let x = face[0], y = face[1], z = face[2];
      if (i >= 0) {
        const nx = vn[i * 3], ny = vn[i * 3 + 1], nz = vn[i * 3 + 2];
        const l = F(Math.sqrt(F(F(F(nx * nx) + F(ny * ny)) + F(nz * nz))));
        if (l > 1.0e-6) { x = F(nx / l); y = F(ny / l); z = F(nz / l); }
      }
      tn.push(x, y, z);
    };
    String(text).split('\n').forEach((raw) => {
      const line = raw.trim();
      if (line.length < 2 || line[0] === '#') return;
      const tok = line.split(/\s+/);
      switch (tok[0]) {
        case 'v':
          if (tok.length >= 4 && v.length / 3 < MAX_VERTS) v.push(objNum(tok[1]), objNum(tok[2]), objNum(tok[3]));
          break;
        case 'vt':
          if (tok.length >= 3) vt.push(objNum(tok[1]), objNum(tok[2]));
          break;
        case 'vn':
          if (tok.length >= 4) vn.push(objNum(tok[1]), objNum(tok[2]), objNum(tok[3]));
          break;
        case 'f': {
          let k = 0;
          const nv = v.length / 3, nt = vt.length / 2, nn = vn.length / 3;
          for (let i = 1; i < tok.length && k < 64; i++) {
            const parts = tok[i].split('/');
            const pi = objIndex(parts[0], nv);
            if (pi < 0) return;
            cv[k] = pi;
            ct[k] = parts.length > 1 ? objIndex(parts[1], nt) : -1;
            cn[k] = parts.length > 2 ? objIndex(parts[2], nn) : -1;
            k++;
          }
          if (k < 3) return;
          for (let i = 0; i < k; i++) {
            const a = cv[i], b = cv[(i + 1) % k];
            if (a === b || edgeList.length >= MAX_EDGES) continue;
            const key = Math.min(a, b) * MAX_VERTS + Math.max(a, b);
            if (!seen.has(key)) { seen.add(key); edgeList.push([a, b]); }
          }
          for (let i = 1; i + 1 < k && tp.length / 9 < MAX_TRIS; i++) {
            corner3(cv[0]); corner3(cv[i]); corner3(cv[i + 1]);
            cornerUv(ct[0]); cornerUv(ct[i]); cornerUv(ct[i + 1]);
            const fn = faceNormal(cv[0], cv[i], cv[i + 1]);
            cornerNormal(cn[0], fn); cornerNormal(cn[i], fn); cornerNormal(cn[i + 1], fn);
          }
          break;
        }
        default:
      }
    });
    if (!tp.length) return EMPTY_MODEL;

    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < v.length; i += 3) {
      minX = Math.min(minX, v[i]); maxX = Math.max(maxX, v[i]);
      minY = Math.min(minY, v[i + 1]); maxY = Math.max(maxY, v[i + 1]);
      minZ = Math.min(minZ, v[i + 2]); maxZ = Math.max(maxZ, v[i + 2]);
    }
    const cx = F(F(minX + maxX) * 0.5), cz = F(F(minZ + maxZ) * 0.5);
    const ext = Math.max(F(maxX - minX), Math.max(F(maxY - minY), F(maxZ - minZ)));
    const sc = ext > 0 ? F(1 / ext) : 1;
    const norm = (arr) => {
      const out = new Float32Array(arr.length);
      for (let i = 0; i < arr.length; i += 3) {
        out[i] = F(arr[i] - cx) * sc;
        out[i + 1] = F(arr[i + 1] - minY) * sc;
        out[i + 2] = F(arr[i + 2] - cz) * sc;
      }
      return out;
    };
    const p = norm(tp), vpos = norm(v);
    const ep = new Float32Array(edgeList.length * 6);
    edgeList.forEach(([a, b], i) => {
      ep.set(vpos.subarray(a * 3, a * 3 + 3), i * 6);
      ep.set(vpos.subarray(b * 3, b * 3 + 3), i * 6 + 3);
    });
    const top = F(F(maxY - minY) * sc), half = F(top * 0.5);
    let r = 0;
    for (let i = 0; i < vpos.length; i += 3) {
      const dx = vpos[i], dy = F(vpos[i + 1] - half), dz = vpos[i + 2];
      r = Math.max(r, F(Math.sqrt(F(F(F(dx * dx) + F(dy * dy)) + F(dz * dz)))));
    }
    return { tp: p, tuv: new Float32Array(tuv), tn: new Float32Array(tn), ep, vp: vpos,
      tris: p.length / 9, edges: ep.length / 6, verts: vpos.length / 3, top, radius: r, textured: false };
  }

  // sigil points: 0 = centre, 1..8 round the circle, 9..16 round a half-size circle between them
  function sigilNodeX(node, r) {
    if (node === 0) return 0;
    const rr = node <= 8 ? r : F(r * 0.5);
    return rr * Math.cos((node - 1) * TAU / 8 + (node > 8 ? TAU / 16 : 0));
  }
  function sigilNodeY(node, r) {
    if (node === 0) return 0;
    const rr = node <= 8 ? r : F(r * 0.5);
    return rr * Math.sin((node - 1) * TAU / 8 + (node > 8 ? TAU / 16 : 0));
  }

  const MODEL_UP = 0, MODEL_DOWN = 1, MODEL_OUT = 2, MODEL_RANDOM = 3;
  const LIGHT = (() => {
    const lx = F(0.33), ly = F(0.88), lz = F(0.34), l = F(Math.sqrt(F(F(F(lx * lx) + F(ly * ly)) + F(lz * lz))));
    return [F(lx / l), F(ly / l), F(lz / l)];
  })();
  function modelKey(md, dir, x, y, z, rnd) {
    switch (dir) {
      case MODEL_UP: return md.top > 0 ? y / md.top : 0;
      case MODEL_DOWN: return md.top > 0 ? 1 - y / md.top : 0;
      case MODEL_OUT: {
        const dy = y - md.top * 0.5;
        const d = Math.sqrt(x * x + dy * dy + z * z);
        return md.radius > 0 ? d / md.radius : 0;
      }
      default: return rnd;
    }
  }
  const frontCol = (colLine, colFront, past, g) => (g <= 0 ? colLine : lerpArgb(colFront, colLine, Math.min(1, past / g)));

  const clear = (c) => (c >>> 24) === 0;
  const count = (n) => { const c = Math.floor(n + 0.5); return c < 0 ? 0 : Math.min(c, 4096); };

  class Canvas {
    constructor() {
      this.t = 0; this.T = 40; this.life = 0; this.seed = 0;
      this.height = 1.8; this.width = 0.6; this.eye = 1.62; this.yaw = 0;
      this.lookX = 0; this.lookY = 0; this.lookZ = 1;
      this.endX = 0; this.endY = 0; this.endZ = 0;
      this.infinite = false;
      this.params = [];
      this.buffers = { blend: new TriBuffer(), add: new TriBuffer(), blendX: new TriBuffer(), addX: new TriBuffer(), tex: {} };
      // meshes by name for model layers (set by the studio; VfxModels in game) and the textured pass state
      this.models = {};
      this.texturedPass = false; this.texModel = ''; this.texAdd = false;
      this.out = this.buffers.blend;
      this.additive = false; this.xrayPass = false;
      this.cx = 0; this.cy = 0; this.cz = 5;
      this.pa = [0, 0, 0]; this.pb = [0, 0, 0]; this.pc = [0, 0, 0]; this.pd = [0, 0, 0];
      this.qa = [0, 0, 0]; this.qb = [0, 0, 0]; this.qc = [0, 0, 0]; this.qd = [0, 0, 0];
      this.hasPrev = false; this.prevX = 0; this.prevY = 0; this.prevZ = 0; this.prevW = 0; this.prevC = 0;
      this.quads = 0;
      // modifiers
      this.gSize = 1; this.gOpacity = 1;
      this.fRx = 0; this.fRz = 0; this.fUx = 0; this.fUy = 0; this.fUz = 0;
      this.ck = [[], [], []]; this.cb = [[], [], []];
      this.plain();
      // events: the studio reads these after the first pass
      this.firstPass = false; this.prevT = -1;
      this.fired = []; this.shakeAmt = 0; this.flashCol = 0; this.vignetteCol = 0; this.texts = [];
      this.postFx = null;
      // where the origin was [age] ticks ago, relative to now (set by the studio; VfxEffect records it in game)
      this.pastFn = null;
      this.tp = [0, 0, 0];
    }

    // ---- set up by the studio (VfxEffect in the game) ----
    camera(x, y, z) { this.cx = x; this.cy = y; this.cz = z; }
    pass(add, xray) {
      this.additive = !!add;
      this.xrayPass = !!xray;
      this.texturedPass = false;
      this.out = this.buffers[(add ? 'add' : 'blend') + (xray ? 'X' : '')];
      this.plain();
    }
    /** The textured pass of one model ("name" blended, add = additive): buffers.tex[name or name+]. */
    texPass(model, add) {
      this.additive = false;
      this.xrayPass = false;
      this.texturedPass = true;
      this.texModel = model;
      this.texAdd = !!add;
      const key = model + (add ? '+' : '');
      this.out = this.buffers.tex[key] || (this.buffers.tex[key] = new TexBuffer());
      this.plain();
    }
    model(name) { return this.models[name] || EMPTY_MODEL; }
    resetBuffers() {
      ['blend', 'add', 'blendX', 'addX'].forEach((k) => this.buffers[k].reset());
      Object.values(this.buffers.tex).forEach((b) => b.reset());
      this.quads = 0;
      this.fired = []; this.shakeAmt = 0; this.flashCol = 0; this.vignetteCol = 0; this.texts = [];
      this.postFx = null;
    }
    param(i, def) {
      const v = this.params[i];
      return F(v === undefined || v === null || Number.isNaN(v) || v === -1 ? def : v);
    }

    blend() { return !this.additive; }
    is(blend, xray) { return !this.texturedPass && blend === !this.additive && xray === this.xrayPass; }
    textured() { return this.texturedPass; }
    xray() { return this.xrayPass; }

    // ---- modifiers ----
    global(size, opacity) { this.gSize = size; this.gOpacity = Math.max(0, opacity); }
    opacity(k) { this.lOpacity = Math.max(0, k); }
    wobble(amount, scale, speed) { this.wobAmp = amount; this.wobScale = scale; this.wobSpeed = speed; }
    dash(on, off, shift) { this.dashOn = Math.max(0, on); this.dashOff = Math.max(0, off); this.dashShift = shift; this.dashPos = 0; }
    halo(width, alpha) { this.haloW = Math.max(0, width); this.haloA = Math.max(0, alpha); this.dashPos = 0; }
    plain() {
      this.lOpacity = 1;
      this.wobAmp = 0; this.wobScale = 1; this.wobSpeed = 0;
      this.dashOn = 0; this.dashOff = 0; this.dashShift = 0; this.dashPos = 0;
      this.haloW = 0; this.haloA = 1;
      this.stroking = false;
    }

    // ---- events ----
    sound(id, tick, volume, pitch, every) {
      if (this.firstPass && this.crossed(tick, every)) this.fired.push({ id, volume, pitch });
    }
    shake(degrees, radius) {
      if (this.firstPass && degrees > 0) this.shakeAmt = Math.max(this.shakeAmt, degrees * this.reach(radius));
    }
    flash(argb, radius) {
      if (!this.firstPass || clear(argb)) return;
      const c = fadeArgb(argb, this.reach(radius));
      if ((c >>> 24) > (this.flashCol >>> 24)) this.flashCol = c;
    }
    text(title, sub, tick, length, argb, pos, size, radius) {
      const t = this.t;
      if (!this.firstPass || length <= 0 || t < tick || t >= tick + length) return;
      const fadeT = Math.min(6, length / 3);
      const k = fadeT <= 0 ? 1 : Math.min(1, Math.min((t - tick) / fadeT, (tick + length - t) / fadeT));
      const c = fadeArgb(argb, k * this.reach(radius));
      if (!clear(c) && this.texts.length < 12 && (title || sub)) this.texts.push({ title, sub, argb: c, pos, size });
    }
    vignette(argb, radius) {
      if (!this.firstPass || clear(argb)) return;
      const c = fadeArgb(argb, this.reach(radius));
      if ((c >>> 24) > (this.vignetteCol >>> 24)) this.vignetteCol = c;
    }
    post(grey, invert, impact, lines, zoom, warp, shock, shockAmt, chroma, cracks, atEffect, radius) {
      if (!this.firstPass) return;
      const k = this.reach(radius);
      if (k <= 0) return;
      const v = [grey * k, invert * k, impact * k, lines * k, zoom * k, warp * k, shock, shockAmt * k, chroma * k, cracks * k];
      let weight = 0;
      for (let i = 0; i < v.length; i++) {
        if (i === 6) continue;
        if (!(v[i] > 0)) v[i] = 0;
        weight += v[i];
      }
      if (weight <= 0.001) return;
      const p = this.postFx;
      if (!p) { this.postFx = { v, at: !!atEffect, weight }; return; }
      for (let i = 0; i < v.length; i++) {
        if (i === 6) continue;
        if (i === 7) { if (v[7] > p.v[7]) { p.v[7] = v[7]; p.v[6] = v[6]; } } else if (v[i] > p.v[i]) p.v[i] = v[i];
      }
      if (weight > p.weight) { p.weight = weight; p.at = !!atEffect; }
    }
    spawn(id, tick, every, x, y, z, duration, follow) {
      if (this.firstPass && id >= 0 && this.crossed(tick, every)) this.fired.push({ kind: 'spawn', id, duration, follow });
    }
    past(age, out) {
      out[0] = 0; out[1] = 0; out[2] = 0;
      if (!this.pastFn || age <= 0) return;
      const p = this.pastFn(age);
      out[0] = F(p[0]); out[1] = F(p[1]); out[2] = F(p[2]);
    }
    crossed(tick, every) {
      const t = this.t;
      if (t < tick) return false;
      if (every <= 0) return this.prevT < tick;
      const k1 = Math.floor((t - tick) / every);
      const k0 = this.prevT < tick ? -1 : Math.floor((this.prevT - tick) / every);
      return k1 > k0;
    }
    reach(radius) {
      if (radius <= 0) return 1;
      const d = Math.sqrt(this.cx * this.cx + this.cy * this.cy + this.cz * this.cz);
      return 1 - smooth(radius * 0.5, radius, d);
    }

    count(n) { return count(n); }
    fade(inT, outT) {
      const a = inT <= 0 ? 1 : smooth(0, inT, this.t);
      if (this.infinite || outT <= 0) return a;
      return Math.min(a, 1 - smooth(this.T - outT, this.T, this.t));
    }

    frame(anchor, facing, x, y, z, orient, turn, tilt, roll, spin, scale) {
      const f = new Frame();
      if (this.gSize !== 1) {
        x *= this.gSize; y *= this.gSize; z *= this.gSize; scale *= this.gSize;
      }
      const yr = this.yaw * DEG;
      const fx = -Math.sin(yr), fz = Math.cos(yr);
      const rx = -fz, rz = fx;
      switch (anchor) {
        case CHEST: f.oy = this.height * 0.6; break;
        case EYE: f.oy = this.eye; break;
        case TOP: f.oy = this.height; break;
        case HAND:
          f.ox = this.lookX * 0.75; f.oy = this.eye + this.lookY * 0.75 - 0.38; f.oz = this.lookZ * 0.75; break;
        case END: f.ox = this.endX; f.oy = this.endY; f.oz = this.endZ; break;
        default: break;
      }
      if (facing) {
        f.ox += rx * x + fx * z; f.oy += y; f.oz += rz * x + fz * z;
      } else {
        f.ox += x; f.oy += y; f.oz += z;
      }
      switch (orient) {
        case BILLBOARD: {
          let tx = this.cx - f.ox, ty = this.cy - f.oy, tz = this.cz - f.oz;
          const l = Math.sqrt(tx * tx + ty * ty + tz * tz);
          if (l < 1e-5) { tx = 0; ty = 0; tz = 1; } else { tx /= l; ty /= l; tz /= l; }
          let ux = tz, uy = 0, uz = -tx;
          const ul = Math.sqrt(ux * ux + uz * uz);
          if (ul < 1e-5) { ux = 1; uz = 0; } else { ux /= ul; uz /= ul; }
          f.setU(ux, uy, uz);
          f.setV(ty * uz - tz * uy, tz * ux - tx * uz, tx * uy - ty * ux);
          break;
        }
        case AXIS_BILLBOARD: {
          let hx = this.cx - f.ox, hz = this.cz - f.oz;
          const l = Math.sqrt(hx * hx + hz * hz);
          if (l < 1e-5) { hx = 0; hz = 1; } else { hx /= l; hz /= l; }
          f.setU(hz, 0, -hx);
          f.setV(0, 1, 0);
          break;
        }
        case FACING: f.setU(rx, 0, rz); f.setV(0, 1, 0); break;
        case LOOK: axesAlong(f, this.lookX, this.lookY, this.lookZ); break;
        case PATH: axesAlong(f, this.endX, this.endY, this.endZ); break;
        default: f.setU(1, 0, 0); f.setV(0, 0, 1); break;
      }
      f.updateW();
      if (tilt !== 0) f.rotate(f.ux, f.uy, f.uz, tilt);
      if (roll !== 0) f.rotate(f.vx, f.vy, f.vz, roll);
      if (spin !== 0) f.rotate(f.wx, f.wy, f.wz, -spin);
      if (turn !== 0) f.rotate(0, 1, 0, turn);
      if (scale !== 1) f.mulAxes(scale);
      return f;
    }

    // ---- low level ----
    quad(a, ca, b, cb, c, cc, d, cd) {
      if (this.texturedPass) return; // its buffer takes texTri only
      const halo = this.haloW > 0;
      if (halo && !this.stroking) return;
      const k = this.gOpacity * this.lOpacity * (halo ? this.haloA : 1);
      if (k <= 0) return;
      if (k < 1) { ca = fadeArgb(ca, k); cb = fadeArgb(cb, k); cc = fadeArgb(cc, k); cd = fadeArgb(cd, k); }
      if (this.wobAmp !== 0) {
        this.wob(a, this.qa); this.wob(b, this.qb); this.wob(c, this.qc); this.wob(d, this.qd);
        a = this.qa; b = this.qb; c = this.qc; d = this.qd;
      }
      const o = this.out;
      o.ensure(42);
      o.vert(a, ca); o.vert(b, cb); o.vert(c, cc);
      o.vert(a, ca); o.vert(c, cc); o.vert(d, cd);
      this.quads++;
    }

    texTri(a, au, av, ca, b, bu, bv, cb, c, cu, cv, cc) {
      if (this.haloW > 0) return;
      const k = this.gOpacity * this.lOpacity;
      if (k <= 0) return;
      if (k < 1) { ca = fadeArgb(ca, k); cb = fadeArgb(cb, k); cc = fadeArgb(cc, k); }
      if (this.wobAmp !== 0) {
        this.wob(a, this.qa); this.wob(b, this.qb); this.wob(c, this.qc);
        a = this.qa; b = this.qb; c = this.qc;
      }
      const o = this.out;
      o.ensure(27);
      o.vert(a, ca, au, av); o.vert(b, cb, bu, bv); o.vert(c, cc, cu, cv);
      this.quads++;
    }

    strokeQuad(a, ca, b, cb, c, cc, d, cd) {
      this.stroking = true;
      this.quad(a, ca, b, cb, c, cc, d, cd);
      this.stroking = false;
    }

    wob(p, out) {
      const k = this.wobScale, ph = this.t * this.wobSpeed, h = this.wobAmp * 0.5;
      const x = p[0], y = p[1], z = p[2];
      out[0] = x + h * (Math.sin(y * k * 1.31 + ph * 1.7 + 0.5) + Math.sin(z * k * 0.83 - ph * 1.1 + 2.1));
      out[1] = y + h * (Math.sin(z * k * 1.13 + ph * 1.3 + 1.7) + Math.sin(x * k * 0.91 - ph * 0.9 + 0.3));
      out[2] = z + h * (Math.sin(x * k * 1.27 + ph * 1.5 + 2.9) + Math.sin(y * k * 0.77 - ph * 1.2 + 1.1));
    }

    flat(f, x0, y0, x1, y1, w0, w1, c0, c1) {
      if (this.dashOn <= 0 || this.dashOff <= 0) { this.flatPiece(f, x0, y0, x1, y1, w0, w1, c0, c1); return; }
      const dx = x1 - x0, dy = y1 - y0;
      const len = Math.sqrt(dx * dx + dy * dy) * f.scale;
      if (len < 1e-6) return;
      const period = this.dashOn + this.dashOff;
      let s = 0;
      for (let guard = 0; s < len && guard < 512; guard++) {
        const ph = mod(this.dashPos + s - this.dashShift, period);
        if (ph < this.dashOn) {
          const e = Math.min(len, s + this.dashOn - ph), k0 = s / len, k1 = e / len;
          if (e - s > 1e-4) this.flatPiece(f, lerp(x0, x1, k0), lerp(y0, y1, k0), lerp(x0, x1, k1), lerp(y0, y1, k1),
            lerp(w0, w1, k0), lerp(w0, w1, k1), lerpArgb(c0, c1, k0), lerpArgb(c0, c1, k1));
          s = Math.max(e, s + 1e-4);
        } else {
          s = Math.max(s + period - ph, s + 1e-4);
        }
      }
      this.dashPos += len;
    }

    flatPiece(f, x0, y0, x1, y1, w0, w1, c0, c1) {
      const dx = x1 - x0, dy = y1 - y0;
      const l = Math.sqrt(dx * dx + dy * dy);
      if (l < 1e-6) return;
      const nx = -dy / l, ny = dx / l;
      const { pa, pb, pc, pd } = this;
      if (this.haloW > 0) {
        const h0 = w0 * this.haloW * 0.5, h1 = w1 * this.haloW * 0.5;
        const e0 = fadeArgb(c0, 0), e1 = fadeArgb(c1, 0);
        f.p(x0 - nx * h0, y0 - ny * h0, pa); f.p(x1 - nx * h1, y1 - ny * h1, pb); f.p(x1, y1, pc); f.p(x0, y0, pd);
        this.strokeQuad(pa, e0, pb, e1, pc, c1, pd, c0);
        f.p(x0, y0, pa); f.p(x1, y1, pb); f.p(x1 + nx * h1, y1 + ny * h1, pc); f.p(x0 + nx * h0, y0 + ny * h0, pd);
        this.strokeQuad(pa, c0, pb, c1, pc, e1, pd, e0);
        return;
      }
      const h0 = w0 * 0.5, h1 = w1 * 0.5;
      f.p(x0 - nx * h0, y0 - ny * h0, pa);
      f.p(x1 - nx * h1, y1 - ny * h1, pb);
      f.p(x1 + nx * h1, y1 + ny * h1, pc);
      f.p(x0 + nx * h0, y0 + ny * h0, pd);
      this.strokeQuad(pa, c0, pb, c1, pc, c1, pd, c0);
    }

    ribbon(ax, ay, az, bx, by, bz, wa, wb, ca, cb) {
      if (this.dashOn <= 0 || this.dashOff <= 0) { this.ribbonPiece(ax, ay, az, bx, by, bz, wa, wb, ca, cb); return; }
      const dx = bx - ax, dy = by - ay, dz = bz - az;
      const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (len < 1e-6) return;
      const period = this.dashOn + this.dashOff;
      let s = 0;
      for (let guard = 0; s < len && guard < 512; guard++) {
        const ph = mod(this.dashPos + s - this.dashShift, period);
        if (ph < this.dashOn) {
          const e = Math.min(len, s + this.dashOn - ph), k0 = s / len, k1 = e / len;
          if (e - s > 1e-4) this.ribbonPiece(ax + dx * k0, ay + dy * k0, az + dz * k0, ax + dx * k1, ay + dy * k1, az + dz * k1,
            lerp(wa, wb, k0), lerp(wa, wb, k1), lerpArgb(ca, cb, k0), lerpArgb(ca, cb, k1));
          s = Math.max(e, s + 1e-4);
        } else {
          s = Math.max(s + period - ph, s + 1e-4);
        }
      }
      this.dashPos += len;
    }

    ribbonPiece(ax, ay, az, bx, by, bz, wa, wb, ca, cb) {
      const dx = bx - ax, dy = by - ay, dz = bz - az;
      const mx = (ax + bx) * 0.5, my = (ay + by) * 0.5, mz = (az + bz) * 0.5;
      const tx = this.cx - mx, ty = this.cy - my, tz = this.cz - mz;
      let sx = dy * tz - dz * ty, sy = dz * tx - dx * tz, sz = dx * ty - dy * tx;
      const l = Math.sqrt(sx * sx + sy * sy + sz * sz);
      if (l < 1e-7) return;
      sx /= l; sy /= l; sz /= l;
      const { pa, pb, pc, pd } = this;
      if (this.haloW > 0) {
        const ha = wa * this.haloW * 0.5, hb = wb * this.haloW * 0.5;
        const ea = fadeArgb(ca, 0), eb = fadeArgb(cb, 0);
        pa[0] = ax - sx * ha; pa[1] = ay - sy * ha; pa[2] = az - sz * ha;
        pb[0] = bx - sx * hb; pb[1] = by - sy * hb; pb[2] = bz - sz * hb;
        pc[0] = bx; pc[1] = by; pc[2] = bz;
        pd[0] = ax; pd[1] = ay; pd[2] = az;
        this.strokeQuad(pa, ea, pb, eb, pc, cb, pd, ca);
        pa[0] = ax; pa[1] = ay; pa[2] = az;
        pb[0] = bx; pb[1] = by; pb[2] = bz;
        pc[0] = bx + sx * hb; pc[1] = by + sy * hb; pc[2] = bz + sz * hb;
        pd[0] = ax + sx * ha; pd[1] = ay + sy * ha; pd[2] = az + sz * ha;
        this.strokeQuad(pa, ca, pb, cb, pc, eb, pd, ea);
        return;
      }
      const ha = wa * 0.5, hb = wb * 0.5;
      pa[0] = ax - sx * ha; pa[1] = ay - sy * ha; pa[2] = az - sz * ha;
      pb[0] = bx - sx * hb; pb[1] = by - sy * hb; pb[2] = bz - sz * hb;
      pc[0] = bx + sx * hb; pc[1] = by + sy * hb; pc[2] = bz + sz * hb;
      pd[0] = ax + sx * ha; pd[1] = ay + sy * ha; pd[2] = az + sz * ha;
      this.strokeQuad(pa, ca, pb, cb, pc, cb, pd, ca);
    }

    facing(x, y, z) {
      let vx = this.cx - x, vy = this.cy - y, vz = this.cz - z;
      const l = Math.sqrt(vx * vx + vy * vy + vz * vz);
      if (l < 1e-5) return false;
      vx /= l; vy /= l; vz /= l;
      let rx = -vz, rz = vx;
      const rl = Math.sqrt(rx * rx + rz * rz);
      if (rl < 1e-5) { rx = 1; rz = 0; } else { rx /= rl; rz /= rl; }
      this.fRx = rx; this.fRz = rz;
      this.fUx = -rz * vy; this.fUy = rz * vx - rx * vz; this.fUz = rx * vy;
      return true;
    }

    facingPoint(x, y, z, a, b, out) {
      out[0] = x + this.fRx * a + this.fUx * b;
      out[1] = y + this.fUy * b;
      out[2] = z + this.fRz * a + this.fUz * b;
    }

    sprite(x, y, z, r, col) {
      if (r <= 0 || clear(col)) return;
      if (!this.facing(x, y, z)) return;
      const rim = fadeArgb(col, 0);
      const { pa, pc, pd } = this;
      pa[0] = x; pa[1] = y; pa[2] = z;
      const seg = 16;
      for (let i = 0; i < seg; i++) {
        const a0 = TAU * i / seg, a1 = TAU * (i + 1) / seg;
        this.facingPoint(x, y, z, Math.cos(a1) * r, Math.sin(a1) * r, pc);
        this.facingPoint(x, y, z, Math.cos(a0) * r, Math.sin(a0) * r, pd);
        this.quad(pa, col, pa, col, pc, rim, pd, rim);
      }
    }

    facingBand(x, y, z, r0, r1, c0, c1) {
      if (r1 <= r0 || (clear(c0) && clear(c1))) return;
      const { pa, pb, pc, pd } = this;
      const seg = 24;
      for (let i = 0; i < seg; i++) {
        const a0 = TAU * i / seg, a1 = TAU * (i + 1) / seg;
        const co0 = Math.cos(a0), si0 = Math.sin(a0), co1 = Math.cos(a1), si1 = Math.sin(a1);
        this.facingPoint(x, y, z, co0 * r0, si0 * r0, pa);
        this.facingPoint(x, y, z, co1 * r0, si1 * r0, pb);
        this.facingPoint(x, y, z, co1 * r1, si1 * r1, pc);
        this.facingPoint(x, y, z, co0 * r1, si0 * r1, pd);
        this.quad(pa, c0, pb, c0, pc, c1, pd, c1);
      }
    }

    // ---- 2D shapes ----
    ring(f, r, w, start, sweep, segments, soft, colA, colB) {
      if (r <= 0 || w <= 0 || (clear(colA) && clear(colB))) return;
      if (this.haloW > 0) { w *= this.haloW; soft = 1; }
      const seg = Math.max(1, Math.min(512, count(segments)));
      const rin = Math.max(0, r - w * 0.5), rout = r + w * 0.5;
      const edge = 1 - saturate(soft);
      const { pa, pb, pc, pd } = this;
      const dashed = this.dashOn > 0 && this.dashOff > 0;
      const arc = Math.abs(sweep) * DEG * r * f.scale, period = this.dashOn + this.dashOff;
      this.stroking = true;
      for (let i = 0; i < seg; i++) {
        if (dashed && mod(this.dashPos + arc * (i + 0.5) / seg - this.dashShift, period) >= this.dashOn) continue;
        const k0 = i / seg, k1 = (i + 1) / seg;
        const a0 = (start + sweep * k0) * DEG, a1 = (start + sweep * k1) * DEG;
        const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
        const col0 = lerpArgb(colA, colB, k0), col1 = lerpArgb(colA, colB, k1);
        if (soft <= 0) {
          f.p(c0 * rin, s0 * rin, pa); f.p(c1 * rin, s1 * rin, pb); f.p(c1 * rout, s1 * rout, pc); f.p(c0 * rout, s0 * rout, pd);
          this.quad(pa, col0, pb, col1, pc, col1, pd, col0);
        } else {
          const e0 = fadeArgb(col0, edge), e1 = fadeArgb(col1, edge);
          f.p(c0 * rin, s0 * rin, pa); f.p(c1 * rin, s1 * rin, pb); f.p(c1 * r, s1 * r, pc); f.p(c0 * r, s0 * r, pd);
          this.quad(pa, e0, pb, e1, pc, col1, pd, col0);
          f.p(c0 * r, s0 * r, pa); f.p(c1 * r, s1 * r, pb); f.p(c1 * rout, s1 * rout, pc); f.p(c0 * rout, s0 * rout, pd);
          this.quad(pa, col0, pb, col1, pc, e1, pd, e0);
        }
      }
      this.stroking = false;
      if (dashed) this.dashPos += arc;
    }

    disc(f, r, segments, colCenter, colEdge) {
      if (r <= 0 || (clear(colCenter) && clear(colEdge))) return;
      const seg = Math.max(3, Math.min(512, count(segments)));
      const { pa, pc, pd } = this;
      f.p(0, 0, pa);
      for (let i = 0; i < seg; i++) {
        const a0 = TAU * i / seg, a1 = TAU * (i + 1) / seg;
        f.p(Math.cos(a1) * r, Math.sin(a1) * r, pc);
        f.p(Math.cos(a0) * r, Math.sin(a0) * r, pd);
        this.quad(pa, colCenter, pa, colCenter, pc, colEdge, pd, colEdge);
      }
    }

    polygon(f, r, sides, step, rotation, w, col) {
      if (r <= 0 || clear(col)) return;
      const n = Math.max(2, Math.min(256, count(sides)));
      const s = Math.max(1, count(step));
      for (let i = 0; i < n; i++) {
        const a0 = (rotation + 360 * i / n) * DEG, a1 = (rotation + 360 * ((i + s) % n) / n) * DEG;
        this.flat(f, Math.cos(a0) * r, Math.sin(a0) * r, Math.cos(a1) * r, Math.sin(a1) * r, w, w, col, col);
      }
    }

    rect(f, w, h, colBottom, colTop) {
      if (w <= 0 || h <= 0 || (clear(colBottom) && clear(colTop))) return;
      const x = w * 0.5, y = h * 0.5;
      const { pa, pb, pc, pd } = this;
      f.p(-x, -y, pa); f.p(x, -y, pb); f.p(x, y, pc); f.p(-x, y, pd);
      this.quad(pa, colBottom, pb, colBottom, pc, colTop, pd, colTop);
    }

    stroke(f, x0, y0, x1, y1, w, col0, col1) {
      if (w <= 0 || (clear(col0) && clear(col1))) return;
      this.flat(f, x0, y0, x1, y1, w, w, col0, col1);
    }

    rune(f, x, y, size, rotation, seed, w, col) {
      if (size <= 0 || clear(col)) return;
      const s = Math.floor(seed) | 0;
      const strokes = 3 + Math.trunc(ihash((Math.imul(s, 7) + 1) | 0) * 2);
      let prev = Math.trunc(ihash((Math.imul(s, 7) + 2) | 0) * 9) % 9;
      const sx = size * 0.31, sy = size * 0.5;
      const a = rotation * DEG, ca = Math.cos(a), sa = Math.sin(a);
      for (let k = 0; k < strokes; k++) {
        const base = (Math.imul(s, 31) + k * 7) | 0;
        let next = Math.trunc(ihash((base + 3) | 0) * 9) % 9;
        if (next === prev) next = (next + 4) % 9;
        let from = ihash((base + 4) | 0) > 0.35 ? prev : Math.trunc(ihash((base + 5) | 0) * 9) % 9;
        if (from === next) from = (from + 2) % 9;
        const gx0 = GX[from] * sx, gy0 = -GY[from] * sy, gx1 = GX[next] * sx, gy1 = -GY[next] * sy;
        this.flat(f, x + gx0 * ca - gy0 * sa, y + gx0 * sa + gy0 * ca, x + gx1 * ca - gy1 * sa, y + gx1 * sa + gy1 * ca, w, w, col, col);
        prev = next;
      }
    }

    runeCircle(f, r, n0, size, rotation, seed, w, fill, col) {
      if (r <= 0 || clear(col)) return;
      const n = Math.min(512, count(n0));
      const shown = n * saturate(fill);
      for (let i = 0; i < n; i++) {
        if (i >= shown) break;
        const a = rotation + 360 * i / n;
        const ar = a * DEG;
        this.rune(f, Math.cos(ar) * r, Math.sin(ar) * r, size, a - 90, F(seed + i * 7), w, col);
      }
    }

    diagram(f, r, points, rotation, seed, draw, w, col) {
      if (r <= 0 || clear(col)) return;
      const seg = Math.max(24, Math.min(160, Math.trunc(r * 16)));
      const lw = Math.max(0.02, r * 0.012) * (w <= 0 ? 1 : w);
      const sweep = 360 * smooth(0, 0.6, draw);
      const core = fadeArgb(lightenArgb(col, 0.6), 0.8), dim = fadeArgb(col, 0.55);
      this.ring(f, r, lw * 1.6, rotation, sweep, seg, 0, core, core);
      this.ring(f, r * 0.94, lw, rotation, sweep, seg, 0, col, col);
      this.ring(f, r * 0.78, lw, -rotation, sweep, seg, 0, dim, dim);
      const haze = fadeArgb(col, 0.18);
      this.ring(f, r * 0.94, lw * 7, rotation, sweep, seg, 1, haze, haze);
      const runes = Math.max(8, Math.trunc(r * 5.5));
      this.runeCircle(f, r * 0.86, runes, r * 0.09, rotation * 1.3, seed, lw * 0.9, smooth(0.15, 0.85, draw), col);
      const ticks = runes * 2;
      const shown = ticks * smooth(0.1, 0.7, draw);
      for (let i = 0; i < ticks; i++) {
        if (i > shown) break;
        const a = (rotation + 360 * i / ticks) * DEG;
        const len = i % 4 === 0 ? 0.07 : 0.035;
        const c = Math.cos(a), s = Math.sin(a);
        this.flat(f, c * r, s * r, c * r * (1 + len), s * r * (1 + len), lw, lw, dim, dim);
      }
      const star = smooth(0.4, 1, draw);
      const np = count(points);
      if (star > 0 && np >= 3) {
        const step = np >= 5 ? 2 : 1;
        const r2 = r * 0.78;
        for (let i = 0; i < np; i++) {
          const a0 = (-rotation * 0.7 + 360 * i / np) * DEG, a1 = (-rotation * 0.7 + 360 * ((i + step) % np) / np) * DEG;
          const x0 = Math.cos(a0) * r2, y0 = Math.sin(a0) * r2;
          const x1 = lerp(x0, Math.cos(a1) * r2, star), y1 = lerp(y0, Math.sin(a1) * r2, star);
          this.flat(f, x0, y0, x1, y1, lw, lw, col, col);
        }
        const inner = fadeArgb(col, 0.8 * star);
        this.ring(f, r * 0.32, lw, rotation * 2, 360, seg / 2, 0, inner, inner);
      }
    }

    eyeMark(f, w, h, open, look, col, colIris) {
      if (w <= 0 || clear(col)) return;
      const seg = 20;
      const hw = w * 0.5, oh = h * 0.5 * Math.max(0.04, open);
      const lw = Math.max(0.02, w * 0.0175);
      for (let s = -1; s <= 1; s += 2) {
        for (let i = 0; i < seg; i++) {
          const t0 = i / seg, t1 = (i + 1) / seg;
          this.flat(f, (t0 * 2 - 1) * hw, s * Math.sin(t0 * PI) * oh, (t1 * 2 - 1) * hw, s * Math.sin(t1 * PI) * oh, lw, lw, col, col);
        }
      }
      if (open < 0.15) return;
      const ir = Math.min(oh * 0.85, h * 0.35);
      const iris = f.copy();
      f.p(look * hw * 0.35, 0, this.pa);
      iris.ox = this.pa[0]; iris.oy = this.pa[1]; iris.oz = this.pa[2];
      this.disc(iris, ir, 20, fadeArgb(colIris, 0.55), fadeArgb(colIris, 0.15));
      const core = lightenArgb(col, 0.6);
      this.ring(iris, ir, lw, 0, 360, 20, 0, core, core);
      this.disc(iris, ir * 0.38, 12, core, fadeArgb(core, 0.6));
    }

    brackets(f, w, h, len, lineW, col) {
      if (clear(col)) return;
      const hw = w * 0.5, hh = h * 0.5;
      for (let sx = -1; sx <= 1; sx += 2) {
        for (let sy = -1; sy <= 1; sy += 2) {
          const x = sx * hw, y = sy * hh;
          this.flat(f, x, y, x - sx * len, y, lineW, lineW, col, col);
          this.flat(f, x, y, x, y - sy * len, lineW, lineW, col, col);
        }
      }
    }

    sparkle(f, size, rotation, col) {
      if (size <= 0 || clear(col)) return;
      const tip = fadeArgb(col, 0);
      const { pa, pb, pc, pd } = this;
      f.p(0, 0, pa);
      for (let k = 0; k < 4; k++) {
        const a = (rotation + k * 90) * DEG;
        f.p(Math.cos(a + 0.5) * size * 0.16, Math.sin(a + 0.5) * size * 0.16, pb);
        f.p(Math.cos(a) * size, Math.sin(a) * size, pc);
        f.p(Math.cos(a - 0.5) * size * 0.16, Math.sin(a - 0.5) * size * 0.16, pd);
        this.quad(pa, col, pb, col, pc, tip, pd, col);
      }
    }

    // ---- 3D shapes ----
    glow(f, x, y, z, size, col) {
      f.p3(x, y, z, this.pb);
      const p = this.pb;
      this.sprite(p[0], p[1], p[2], size * f.scale, col);
    }

    line(f, x0, y0, z0, x1, y1, z1, w, col0, col1) {
      if (w <= 0 || (clear(col0) && clear(col1))) return;
      const a = [0, 0, 0], b = [0, 0, 0];
      f.p3(x0, y0, z0, a);
      f.p3(x1, y1, z1, b);
      this.ribbon(a[0], a[1], a[2], b[0], b[1], b[2], w * f.scale, w * f.scale, col0, col1);
    }

    pathBegin() { this.hasPrev = false; }

    pathTo(f, x, y, z, w, col) {
      const p = [0, 0, 0];
      f.p3(x, y, z, p);
      const ws = w * f.scale;
      if (this.hasPrev && !(clear(this.prevC) && clear(col))) {
        this.ribbon(this.prevX, this.prevY, this.prevZ, p[0], p[1], p[2], this.prevW, ws, this.prevC, col);
      }
      this.hasPrev = true;
      this.prevX = p[0]; this.prevY = p[1]; this.prevZ = p[2]; this.prevW = ws; this.prevC = col;
    }

    trail(f, length, samples, w, taper, colHead, colTail) {
      const m = Math.max(1, Math.min(256, count(samples)));
      const o = this.tp;
      let has = false, lx = 0, ly = 0, lz = 0, lw = 0, lc = 0;
      for (let k = 0; k <= m; k++) {
        const s = F(k / m);
        this.past(F(length * s), o);
        const x = F(f.ox + o[0]), y = F(f.oy + o[1]), z = F(f.oz + o[2]);
        const ws = F(w * f.scale * Math.max(0, 1 - taper * s));
        const col = lerpArgb(colHead, colTail, s);
        if (has) {
          const dx = x - lx, dy = y - ly, dz = z - lz;
          if (dx * dx + dy * dy + dz * dz < 1e-6) continue;
          if (!(clear(lc) && clear(col))) this.ribbon(lx, ly, lz, x, y, z, lw, ws, lc, col);
        }
        has = true;
        lx = x; ly = y; lz = z; lw = ws; lc = col;
      }
    }

    bolt(f, x0, y0, z0, x1, y1, z1, segments, jag, w, seed, colCore, colGlow) {
      const n = Math.max(1, Math.min(128, count(segments)));
      const a = [0, 0, 0], b = [0, 0, 0];
      f.p3(x0, y0, z0, a);
      f.p3(x1, y1, z1, b);
      const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
      const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (len < 1e-5) return;
      let ux, uy, uz;
      if (Math.abs(dy) > 0.9 * len) { ux = 0; uy = dz; uz = -dy; } else { ux = -dz; uy = 0; uz = dx; }
      const ul = Math.sqrt(ux * ux + uy * uy + uz * uz);
      ux /= ul; uy /= ul; uz /= ul;
      const vx = (dy * uz - dz * uy) / len, vy = (dz * ux - dx * uz) / len, vz = (dx * uy - dy * ux) / len;
      const amp = jag * f.scale;
      const px = new Float64Array(n + 1), py = new Float64Array(n + 1), pz = new Float64Array(n + 1);
      for (let i = 0; i <= n; i++) {
        const k = i / n;
        const env = Math.sin(k * PI);
        const ou = (hash(F(seed) + F(i * F(3.17))) - 0.5) * 2 * amp * env;
        const ov = (hash(F(F(seed) + F(i * F(5.71))) + F(1.3)) - 0.5) * 2 * amp * env;
        px[i] = a[0] + dx * k + ux * ou + vx * ov;
        py[i] = a[1] + dy * k + uy * ou + vy * ov;
        pz[i] = a[2] + dz * k + uz * ou + vz * ov;
      }
      const ws = w * f.scale;
      for (let pass = 0; pass < 2; pass++) {
        const col = pass === 0 ? colGlow : colCore;
        if (clear(col)) continue;
        const wide = pass === 0 ? ws * 5 : ws;
        for (let i = 0; i < n; i++) {
          const t0 = 1 - 0.6 * i / n, t1 = 1 - 0.6 * (i + 1) / n;
          this.ribbon(px[i], py[i], pz[i], px[i + 1], py[i + 1], pz[i + 1], wide * t0, wide * t1, col, col);
        }
      }
    }

    curtain(f, r, h, segments, noise, flow, colBottom, colTop) {
      if (r <= 0 || h === 0 || (clear(colBottom) && clear(colTop))) return;
      const seg = Math.max(3, Math.min(512, count(segments)));
      const nz = saturate(noise);
      const k = new Float64Array(seg + 1);
      for (let i = 0; i <= seg; i++) {
        const a = TAU * i / seg;
        k[i] = nz <= 0 ? 1 : 1 - nz + nz * noise2(Math.cos(a) * 3 + flow, Math.sin(a) * 3 + flow * 0.7);
      }
      const { pa, pb, pc, pd } = this;
      for (let i = 0; i < seg; i++) {
        const a0 = TAU * i / seg, a1 = TAU * (i + 1) / seg;
        const c0 = Math.cos(a0) * r, s0 = Math.sin(a0) * r, c1 = Math.cos(a1) * r, s1 = Math.sin(a1) * r;
        f.p3(c0, 0, s0, pa); f.p3(c1, 0, s1, pb); f.p3(c1, h, s1, pc); f.p3(c0, h, s0, pd);
        this.quad(pa, fadeArgb(colBottom, k[i]), pb, fadeArgb(colBottom, k[i + 1]), pc, fadeArgb(colTop, k[i + 1]), pd, fadeArgb(colTop, k[i]));
      }
    }

    runeBand(f, r, y, n0, size, rotation, seed, w, fill, col) {
      if (r <= 0 || clear(col)) return;
      const n = Math.min(512, count(n0));
      const shown = n * saturate(fill);
      const c = [0, 0, 0];
      for (let i = 0; i < n; i++) {
        if (i >= shown) break;
        const a = (rotation + 360 * i / n) * DEG;
        const ca = Math.cos(a), sa = Math.sin(a);
        f.p3(ca * r, y, sa * r, c);
        const g = new Frame();
        g.ox = c[0]; g.oy = c[1]; g.oz = c[2];
        g.setU(f.ux * -sa + f.vx * ca, f.uy * -sa + f.vy * ca, f.uz * -sa + f.vz * ca);
        g.setV(f.wx, f.wy, f.wz);
        g.updateW();
        this.rune(g, 0, 0, size, 0, F(seed + i * 7), w * f.scale, col);
      }
    }

    dome(f, r, meridians, parallels, draw, w, rotation, sphere, col) {
      if (r <= 0 || clear(col) || draw <= 0) return;
      const mer = Math.min(256, count(meridians)), par = Math.min(128, count(parallels));
      const full = sphere > 0.5;
      const lat0 = full ? -90 : 0;
      const steps = full ? 32 : 16;
      const d = saturate(draw);
      const ws = w * f.scale;
      const a = [0, 0, 0], b = [0, 0, 0];
      for (let i = 0; i < mer; i++) {
        const az = (rotation + 360 * i / mer) * DEG;
        const ca = Math.cos(az), sa = Math.sin(az);
        const reach = steps * d;
        for (let s = 0; s < steps; s++) {
          if (s >= reach) break;
          const k0 = s / steps, k1 = Math.min(reach, s + 1) / steps;
          const l0 = (lat0 + (90 - lat0) * k0) * DEG, l1 = (lat0 + (90 - lat0) * k1) * DEG;
          f.p3(ca * Math.cos(l0) * r, Math.sin(l0) * r, sa * Math.cos(l0) * r, a);
          f.p3(ca * Math.cos(l1) * r, Math.sin(l1) * r, sa * Math.cos(l1) * r, b);
          this.ribbon(a[0], a[1], a[2], b[0], b[1], b[2], ws, ws, col, col);
        }
      }
      for (let k = 1; k <= par; k++) {
        const frac = k / (par + 1);
        if (frac > d) break;
        const lat = (lat0 + (90 - lat0) * frac) * DEG;
        const rr = Math.cos(lat) * r, y = Math.sin(lat) * r;
        const seg = 48;
        for (let s = 0; s < seg; s++) {
          const a0 = (rotation * DEG) + TAU * s / seg, a1 = (rotation * DEG) + TAU * (s + 1) / seg;
          f.p3(Math.cos(a0) * rr, y, Math.sin(a0) * rr, a);
          f.p3(Math.cos(a1) * rr, y, Math.sin(a1) * rr, b);
          this.ribbon(a[0], a[1], a[2], b[0], b[1], b[2], ws, ws, col, col);
        }
      }
    }

    prism(f, sides, r0, r1, h, rotation, colBottom, colTop, edgeW, colEdge) {
      const n = Math.max(3, Math.min(128, count(sides)));
      const a = [0, 0, 0], b = [0, 0, 0];
      const faces = !(clear(colBottom) && clear(colTop));
      const edges = edgeW > 0 && !clear(colEdge);
      const ws = edgeW * f.scale;
      const { pa, pb, pc, pd } = this;
      for (let i = 0; i < n; i++) {
        const a0 = (rotation + 360 * i / n) * DEG, a1 = (rotation + 360 * (i + 1) / n) * DEG;
        const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
        if (faces) {
          f.p3(c0 * r0, 0, s0 * r0, pa); f.p3(c1 * r0, 0, s1 * r0, pb); f.p3(c1 * r1, h, s1 * r1, pc); f.p3(c0 * r1, h, s0 * r1, pd);
          this.quad(pa, colBottom, pb, colBottom, pc, colTop, pd, colTop);
        }
        if (edges) {
          f.p3(c0 * r0, 0, s0 * r0, a); f.p3(c0 * r1, h, s0 * r1, b);
          this.ribbon(a[0], a[1], a[2], b[0], b[1], b[2], ws, ws, colEdge, colEdge);
          f.p3(c1 * r0, 0, s1 * r0, b);
          this.ribbon(a[0], a[1], a[2], b[0], b[1], b[2], ws, ws, colEdge, colEdge);
          f.p3(c0 * r1, h, s0 * r1, a); f.p3(c1 * r1, h, s1 * r1, b);
          this.ribbon(a[0], a[1], a[2], b[0], b[1], b[2], ws, ws, colEdge, colEdge);
        }
      }
    }

    motes(f, n0, radius, h, speed, size, seed, col) {
      if (clear(col) || size <= 0) return;
      const n = Math.min(2048, count(n0));
      const p = [0, 0, 0];
      const sp = Math.abs(speed);
      for (let i = 0; i < n; i++) {
        const s = F(F(seed) + F(i * F(3.71)));
        const lifeK = fract(this.t * sp * (0.6 + 0.8 * hash(s + 1)) + hash(s + 2));
        const y = speed >= 0 ? lifeK * h : (1 - lifeK) * h;
        const a = hash(s) * TAU + lifeK * 1.4;
        const rr = radius * sqrt(hash(s + 3));
        f.p3(Math.cos(a) * rr, y, Math.sin(a) * rr, p);
        this.sprite(p[0], p[1], p[2], size * f.scale * (0.6 + 0.6 * hash(s + 4)), fadeArgb(col, Math.sin(lifeK * PI)));
      }
    }

    // ---- more 2D shapes ----
    rays(f, n0, r0, r1, w, taper, jitter, rotation, seed, colIn, colOut) {
      const n = Math.min(512, count(n0));
      if (n === 0 || w <= 0 || (clear(colIn) && clear(colOut))) return;
      const jit = saturate(jitter), tp = saturate(taper);
      for (let i = 0; i < n; i++) {
        const s = F(F(seed) + F(i * F(1.93)));
        const a = (rotation + (i + (hash(s) - 0.5) * jit) * 360 / n) * DEG;
        const len = r1 - (r1 - r0) * jit * hash(s + F(0.71));
        const c = Math.cos(a), sn = Math.sin(a);
        this.flat(f, c * r0, sn * r0, c * len, sn * len, w, w * (1 - tp), colIn, colOut);
      }
    }

    spiral(f, turns, r0, r1, w, segments, rotation, colIn, colOut) {
      if (w <= 0 || (clear(colIn) && clear(colOut))) return;
      const n = Math.max(2, Math.min(1024, count(segments)));
      let px = 0, py = 0, pcol = 0;
      for (let i = 0; i <= n; i++) {
        const k = i / n;
        const a = (rotation + 360 * turns * k) * DEG, r = lerp(r0, r1, k);
        const x = Math.cos(a) * r, y = Math.sin(a) * r;
        const col = lerpArgb(colIn, colOut, k);
        if (i > 0) this.flat(f, px, py, x, y, w, w, pcol, col);
        px = x; py = y; pcol = col;
      }
    }

    waveRing(f, r, amp, waves, phase, w, segments, colLow, colHigh) {
      if (r <= 0 || w <= 0 || (clear(colLow) && clear(colHigh))) return;
      const n = Math.max(3, Math.min(1024, count(segments)));
      let px = 0, py = 0, pcol = 0;
      for (let i = 0; i <= n; i++) {
        const a = TAU * i / n;
        const wv = Math.sin(a * waves + phase * DEG);
        const rr = r + amp * wv;
        const x = Math.cos(a) * rr, y = Math.sin(a) * rr;
        const col = lerpArgb(colLow, colHigh, 0.5 + 0.5 * wv);
        if (i > 0) this.flat(f, px, py, x, y, w, w, pcol, col);
        px = x; py = y; pcol = col;
      }
    }

    grid(f, w, h, cellsX, cellsY, lineW, fadeEdge, col) {
      const nx = Math.max(1, Math.min(64, count(cellsX))), ny = Math.max(1, Math.min(64, count(cellsY)));
      if (lineW <= 0 || clear(col)) return;
      const hw = w * 0.5, hh = h * 0.5, fe = saturate(fadeEdge);
      for (let i = 0; i <= nx; i++) {
        const x = -hw + w * i / nx;
        for (let j = 0; j < ny; j++) {
          const y0 = -hh + h * j / ny, y1 = -hh + h * (j + 1) / ny;
          this.flat(f, x, y0, x, y1, lineW, lineW, gridCol(col, x, y0, hw, hh, fe), gridCol(col, x, y1, hw, hh, fe));
        }
      }
      for (let j = 0; j <= ny; j++) {
        const y = -hh + h * j / ny;
        for (let i = 0; i < nx; i++) {
          const x0 = -hw + w * i / nx, x1 = -hw + w * (i + 1) / nx;
          this.flat(f, x0, y, x1, y, lineW, lineW, gridCol(col, x0, y, hw, hh, fe), gridCol(col, x1, y, hw, hh, fe));
        }
      }
    }

    crescent(f, r, thick, start, sweep, segments, soft, colA, colB) {
      if (r <= 0 || thick <= 0 || (clear(colA) && clear(colB))) return;
      const n = Math.max(2, Math.min(512, count(segments)));
      const sf = saturate(soft), halo = this.haloW > 0;
      const { pa, pb, pc, pd } = this;
      this.stroking = true;
      for (let i = 0; i < n; i++) {
        const k0 = i / n, k1 = (i + 1) / n;
        const a0 = (start + sweep * k0) * DEG, a1 = (start + sweep * k1) * DEG;
        const e0 = Math.sin(k0 * PI) * thick, e1 = Math.sin(k1 * PI) * thick;
        const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
        const col0 = lerpArgb(colA, colB, k0), col1 = lerpArgb(colA, colB, k1);
        if (halo) {
          const m0 = r - e0 * 0.5, m1 = r - e1 * 0.5, g0 = e0 * this.haloW * 0.5, g1 = e1 * this.haloW * 0.5;
          const z0 = fadeArgb(col0, 0), z1 = fadeArgb(col1, 0);
          f.p(c0 * m0, s0 * m0, pa); f.p(c1 * m1, s1 * m1, pb);
          f.p(c1 * (m1 + g1), s1 * (m1 + g1), pc); f.p(c0 * (m0 + g0), s0 * (m0 + g0), pd);
          this.quad(pa, col0, pb, col1, pc, z1, pd, z0);
          const i0 = Math.max(0, m0 - g0), i1 = Math.max(0, m1 - g1);
          f.p(c0 * i0, s0 * i0, pa); f.p(c1 * i1, s1 * i1, pb); f.p(c1 * m1, s1 * m1, pc); f.p(c0 * m0, s0 * m0, pd);
          this.quad(pa, z0, pb, z1, pc, col1, pd, col0);
          continue;
        }
        const i0 = r - e0, i1 = r - e1;
        f.p(c0 * r, s0 * r, pa); f.p(c1 * r, s1 * r, pb); f.p(c1 * i1, s1 * i1, pc); f.p(c0 * i0, s0 * i0, pd);
        this.quad(pa, col0, pb, col1, pc, fadeArgb(col1, 1 - sf), pd, fadeArgb(col0, 1 - sf));
      }
      this.stroking = false;
    }

    star(f, points, r0, r1, rotation, colCenter, colEdge) {
      const n = Math.max(2, Math.min(64, count(points)));
      if (r1 <= 0 || (clear(colCenter) && clear(colEdge))) return;
      const notch = lerpArgb(colCenter, colEdge, r1 > 0 ? saturate(r0 / r1) : 0);
      const { pa, pc, pd } = this;
      f.p(0, 0, pa);
      for (let i = 0; i < n * 2; i++) {
        const a0 = (rotation + 180 * i / n) * DEG, a1 = (rotation + 180 * (i + 1) / n) * DEG;
        const ra = i % 2 === 0 ? r1 : r0, rb = i % 2 === 0 ? r0 : r1;
        f.p(Math.cos(a0) * ra, Math.sin(a0) * ra, pc);
        f.p(Math.cos(a1) * rb, Math.sin(a1) * rb, pd);
        this.quad(pa, colCenter, pa, colCenter, pc, i % 2 === 0 ? colEdge : notch, pd, i % 2 === 0 ? notch : colEdge);
      }
    }

    cracks(f, n0, len, branches, jag, seed, w, grow, col) {
      const n = Math.min(64, count(n0)), nb = Math.min(8, count(branches));
      if (n === 0 || w <= 0 || grow <= 0 || clear(col)) return;
      const g = saturate(grow);
      const [kx, ky, ka] = this.ck, [bx, by, ba] = this.cb;
      for (let i = 0; i < n; i++) {
        const s = F(F(seed) + F(i * F(7.31)));
        const a = (i + hash(s) * 0.8) * TAU / n;
        const l = len * (0.6 + 0.4 * hash(s + F(1.1)));
        crackArm(0, 0, a, l, jag, s, kx, ky, ka);
        this.crackDraw(f, kx, ky, w, g, col);
        for (let b = 0; b < nb; b++) {
          const sb = F(F(s + F(31.7)) + F(b * F(5.3)));
          const j = 1 + Math.floor(hash(sb) * (CRACK_SEGS - 2));
          const k0 = j / CRACK_SEGS;
          if (g <= k0) continue;
          const side = hash(sb + 0.5) < 0.5 ? -1 : 1;
          const ab = ka[j] + side * (0.5 + 0.5 * hash(sb + F(1.3)));
          const lb = l * 0.45 * (0.5 + 0.5 * hash(sb + F(2.1)));
          crackArm(kx[j], ky[j], ab, lb, jag, sb, bx, by, ba);
          this.crackDraw(f, bx, by, w * 0.6 * (1 - 0.8 * k0), (g - k0) / (1 - k0), col);
        }
      }
    }

    crackDraw(f, xs, ys, w, g, col) {
      const reach = g * CRACK_SEGS;
      for (let j = 0; j < CRACK_SEGS && j < reach; j++) {
        const part = Math.min(1, reach - j);
        const x1 = xs[j] + (xs[j + 1] - xs[j]) * part, y1 = ys[j] + (ys[j + 1] - ys[j]) * part;
        const k0 = j / CRACK_SEGS, k1 = (j + part) / CRACK_SEGS;
        this.flat(f, xs[j], ys[j], x1, y1, w * (1 - 0.8 * k0), w * (1 - 0.8 * k1), col, col);
      }
    }

    // ---- more 3D shapes ----
    orb(f, x, y, z, r, colCore, colRim) {
      if (r <= 0 || (clear(colCore) && clear(colRim))) return;
      const o = [0, 0, 0];
      f.p3(x, y, z, o);
      if (!this.facing(o[0], o[1], o[2])) return;
      const rs = r * f.scale;
      this.facingBand(o[0], o[1], o[2], 0, rs * 0.6, colCore, colCore);
      this.facingBand(o[0], o[1], o[2], rs * 0.6, rs * 0.92, colCore, colRim);
      this.facingBand(o[0], o[1], o[2], rs * 0.92, rs, colRim, colRim);
      this.facingBand(o[0], o[1], o[2], rs, rs * 1.18, colRim, fadeArgb(colRim, 0));
    }

    tube(f, x0, y0, z0, x1, y1, z1, r0, r1, sides, rotation, col0, col1) {
      if (clear(col0) && clear(col1)) return;
      const n = Math.max(3, Math.min(64, count(sides)));
      const a = [0, 0, 0], b = [0, 0, 0];
      f.p3(x0, y0, z0, a);
      f.p3(x1, y1, z1, b);
      const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
      const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (len < 1e-5) return;
      let ux, uy, uz;
      if (Math.abs(dy) > 0.9 * len) { ux = 0; uy = dz; uz = -dy; } else { ux = -dz; uy = 0; uz = dx; }
      const ul = Math.sqrt(ux * ux + uy * uy + uz * uz);
      ux /= ul; uy /= ul; uz /= ul;
      const vx = (dy * uz - dz * uy) / len, vy = (dz * ux - dx * uz) / len, vz = (dx * uy - dy * ux) / len;
      const ra = r0 * f.scale, rb = r1 * f.scale;
      const { pa, pb, pc, pd } = this;
      for (let i = 0; i < n; i++) {
        const a0 = (rotation + 360 * i / n) * DEG, a1 = (rotation + 360 * (i + 1) / n) * DEG;
        const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
        const ox0 = ux * c0 + vx * s0, oy0 = uy * c0 + vy * s0, oz0 = uz * c0 + vz * s0;
        const ox1 = ux * c1 + vx * s1, oy1 = uy * c1 + vy * s1, oz1 = uz * c1 + vz * s1;
        pa[0] = a[0] + ox0 * ra; pa[1] = a[1] + oy0 * ra; pa[2] = a[2] + oz0 * ra;
        pb[0] = a[0] + ox1 * ra; pb[1] = a[1] + oy1 * ra; pb[2] = a[2] + oz1 * ra;
        pc[0] = b[0] + ox1 * rb; pc[1] = b[1] + oy1 * rb; pc[2] = b[2] + oz1 * rb;
        pd[0] = b[0] + ox0 * rb; pd[1] = b[1] + oy0 * rb; pd[2] = b[2] + oz0 * rb;
        this.quad(pa, col0, pb, col0, pc, col1, pd, col1);
      }
    }

    helix(f, r0, r1, h, turns, w, segments, rotation, col0, col1) {
      if (w <= 0 || (clear(col0) && clear(col1))) return;
      const n = Math.max(2, Math.min(1024, count(segments)));
      const p = [0, 0, 0], q = [0, 0, 0];
      const ws = w * f.scale;
      let pcol = 0;
      for (let i = 0; i <= n; i++) {
        const k = i / n;
        const a = (rotation + 360 * turns * k) * DEG, r = lerp(r0, r1, k);
        f.p3(Math.cos(a) * r, h * k, Math.sin(a) * r, p);
        const col = lerpArgb(col0, col1, k);
        if (i > 0) this.ribbon(q[0], q[1], q[2], p[0], p[1], p[2], ws, ws, pcol, col);
        q[0] = p[0]; q[1] = p[1]; q[2] = p[2]; pcol = col;
      }
    }

    sparks(f, n0, age, speed, spread, gravity, drag, life, len, w, seed, colHead, colTail) {
      const n = Math.min(2048, count(n0));
      if (n === 0 || w <= 0 || age < 0 || life <= 0 || (clear(colHead) && clear(colTail))) return;
      const capCos = Math.cos(Math.min(360, Math.max(0, spread)) * 0.5 * DEG);
      const ws = w * f.scale;
      const a = [0, 0, 0], b = [0, 0, 0];
      const tb = Math.max(0, age - Math.max(0, len));
      for (let i = 0; i < n; i++) {
        const s = F(F(seed) + F(i * F(4.13)));
        const lifeI = life * (0.6 + 0.4 * hash(s + F(0.3)));
        if (age >= lifeI) continue;
        const cosT = 1 - (1 - capCos) * hash(s + F(1.7));
        const sinT = Math.sqrt(Math.max(0, 1 - cosT * cosT));
        const ph = hash(s + F(2.9)) * TAU;
        const dx = sinT * Math.cos(ph), dy = cosT, dz = sinT * Math.sin(ph);
        const v = speed * (0.5 + 0.5 * hash(s + F(3.3)));
        const da = sparkDist(v, drag, age), db = sparkDist(v, drag, tb);
        f.p3(dx * da, dy * da - 0.5 * gravity * age * age, dz * da, a);
        f.p3(dx * db, dy * db - 0.5 * gravity * tb * tb, dz * db, b);
        const k = 1 - age / lifeI;
        this.ribbon(b[0], b[1], b[2], a[0], a[1], a[2], ws * 0.4, ws, fadeArgb(colTail, k), fadeArgb(colHead, k));
      }
    }

    smoke(f, n0, radius, rise, life, grow, drift, size, seed, col) {
      const n = Math.min(1024, count(n0));
      if (n === 0 || size <= 0 || life <= 0 || clear(col)) return;
      const p = [0, 0, 0];
      for (let i = 0; i < n; i++) {
        const s = F(F(seed) + F(i * F(2.97)));
        const k = fract(this.t / (life * (0.7 + 0.6 * hash(s + F(0.9)))) + hash(s));
        const a = hash(s + F(1.3)) * TAU, rr = radius * Math.sqrt(hash(s + F(2.2)));
        const ox = (hash(s + F(3.1)) - 0.5) * 2 * drift * k, oz = (hash(s + F(4.7)) - 0.5) * 2 * drift * k;
        f.p3(Math.cos(a) * rr + ox, rise * k, Math.sin(a) * rr + oz, p);
        const sz = size * f.scale * (0.5 + 0.5 * hash(s + F(5.3))) * (1 + grow * k);
        this.sprite(p[0], p[1], p[2], sz, fadeArgb(col, Math.sin(k * PI)));
      }
    }

    shards(f, n0, radius, len, width, spread, rotation, seed, colBase, colTip) {
      const n = Math.min(512, count(n0));
      if (n === 0 || len === 0 || (clear(colBase) && clear(colTip))) return;
      const capCos = Math.cos(Math.min(360, Math.max(0, spread)) * 0.5 * DEG);
      const colMid = lerpArgb(colBase, colTip, 0.3);
      const bp = [0, 0, 0], tp = [0, 0, 0], m = new Array(12).fill(0);
      const { pa, pb, pc, pd } = this;
      for (let i = 0; i < n; i++) {
        const s = F(F(seed) + F(i * F(5.77)));
        const cosT = 1 - (1 - capCos) * hash(s + F(0.4));
        const sinT = Math.sqrt(Math.max(0, 1 - cosT * cosT));
        const ph = hash(s + F(1.9)) * TAU + rotation * DEG;
        const dx = sinT * Math.cos(ph), dy = cosT, dz = sinT * Math.sin(ph);
        const l = len * (0.6 + 0.4 * hash(s + F(2.6))), wd = width * (0.7 + 0.6 * hash(s + F(3.4))) * 0.5;
        let e1x, e1z;
        const e1y = 0;
        if (Math.abs(dy) > 0.95) { e1x = 1; e1z = 0; } else { const el = Math.sqrt(dx * dx + dz * dz); e1x = -dz / el; e1z = dx / el; }
        const e2x = dy * e1z - dz * e1y, e2y = dz * e1x - dx * e1z, e2z = dx * e1y - dy * e1x;
        const bx = dx * radius, by = dy * radius, bz = dz * radius;
        const mx = bx + dx * l * 0.3, my = by + dy * l * 0.3, mz = bz + dz * l * 0.3;
        f.p3(bx, by, bz, bp);
        f.p3(bx + dx * l, by + dy * l, bz + dz * l, tp);
        for (let k = 0; k < 4; k++) {
          const ca = k === 0 ? 1 : k === 2 ? -1 : 0, sa = k === 1 ? 1 : k === 3 ? -1 : 0;
          f.p3(mx + (e1x * ca + e2x * sa) * wd, my + (e1y * ca + e2y * sa) * wd, mz + (e1z * ca + e2z * sa) * wd, pb);
          m[k * 3] = pb[0]; m[k * 3 + 1] = pb[1]; m[k * 3 + 2] = pb[2];
        }
        for (let k = 0; k < 4; k++) {
          const sh = k === 0 ? 1 : k === 1 ? 0.72 : k === 2 ? 0.5 : 0.82;
          const k2 = (k + 1) % 4;
          pa[0] = bp[0]; pa[1] = bp[1]; pa[2] = bp[2];
          pb[0] = m[k * 3]; pb[1] = m[k * 3 + 1]; pb[2] = m[k * 3 + 2];
          pc[0] = tp[0]; pc[1] = tp[1]; pc[2] = tp[2];
          pd[0] = m[k2 * 3]; pd[1] = m[k2 * 3 + 1]; pd[2] = m[k2 * 3 + 2];
          const cm = shadeArgb(colMid, sh);
          this.quad(pa, shadeArgb(colBase, sh), pb, cm, pc, shadeArgb(colTip, sh), pd, cm);
        }
      }
    }

    // ---- chains, petals, ripples, tendrils, vortex, dial, orbits, wings (twins in VfxCanvas.java) ----
    chain(f, x0, y0, z0, x1, y1, z1, links, w, sag, rotation, colA, colB) {
      const n = Math.max(1, Math.min(256, count(links)));
      if (w <= 0 || (clear(colA) && clear(colB))) return;
      const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0;
      const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (len < 1e-4) return;
      const seg = len / n, hl = seg * 0.62, hw = seg * 0.32, ws = w * f.scale;
      const p = [0, 0, 0], q = [0, 0, 0];
      for (let i = 0; i < n; i++) {
        const k0 = i / n, k1 = (i + 1) / n, km = (i + 0.5) / n;
        const ax = x0 + dx * k0, ay = y0 + dy * k0 - sag * 4 * k0 * (1 - k0), az = z0 + dz * k0;
        const bx = x0 + dx * k1, by = y0 + dy * k1 - sag * 4 * k1 * (1 - k1), bz = z0 + dz * k1;
        const mx = (ax + bx) * 0.5, my = (ay + by) * 0.5, mz = (az + bz) * 0.5;
        let ex = bx - ax, ey = by - ay, ez = bz - az;
        const el = Math.sqrt(ex * ex + ey * ey + ez * ez);
        if (el < 1e-6) continue;
        ex /= el; ey /= el; ez /= el;
        let sx, sz;
        if (Math.abs(ey) > 0.95) { sx = 1; sz = 0; } else { const l = Math.sqrt(ex * ex + ez * ez); sx = -ez / l; sz = ex / l; }
        const tx = ey * sz, ty = ez * sx - ex * sz, tz = -ey * sx;
        const r = (rotation + i * 90) * DEG, cr = Math.cos(r), sr = Math.sin(r);
        const px = sx * cr + tx * sr, py = ty * sr, pz = sz * cr + tz * sr;
        const col = lerpArgb(colA, colB, km);
        for (let j = 0; j <= 12; j++) {
          const a = j * TAU / 12, ca = Math.cos(a) * hl, sa = Math.sin(a) * hw;
          f.p3(mx + ex * ca + px * sa, my + ey * ca + py * sa, mz + ez * ca + pz * sa, p);
          if (j > 0) this.ribbon(q[0], q[1], q[2], p[0], p[1], p[2], ws, ws, col, col);
          q[0] = p[0]; q[1] = p[1]; q[2] = p[2];
        }
      }
    }

    petals(f, n0, radius, h, fall, size, sway, seed, colA, colB) {
      const n = Math.min(1024, count(n0));
      if (n === 0 || size <= 0 || h <= 0 || (clear(colA) && clear(colB))) return;
      const sp = Math.abs(fall), t = this.t;
      for (let i = 0; i < n; i++) {
        const s = F(F(seed) + F(i * F(6.17)));
        const k = fract(t * sp * (0.7 + 0.6 * hash(s + F(0.5))) / h + hash(s));
        const y = fall >= 0 ? (1 - k) * h : k * h;
        const a = hash(s + F(1.1)) * TAU, rr = radius * sqrt(hash(s + F(2.3)));
        const ph = hash(s + F(3.7)) * TAU;
        const px = Math.cos(a) * rr + sway * Math.sin(t * 0.07 + ph);
        const pz = Math.sin(a) * rr + sway * Math.cos(t * 0.05 + ph * 1.3);
        const th = ph + t * 0.06 * (0.5 + hash(s + F(4.4))), fi = t * 0.11 + ph * 2;
        const ct = Math.cos(th), st = Math.sin(th), cf = Math.cos(fi), sf = Math.sin(fi);
        const sz = size * (0.6 + 0.6 * hash(s + F(5.9))), nw = sz * 0.45;
        const ux = ct * sz, uz = st * sz;
        const vx = -st * cf * nw, vy = sf * nw, vz = ct * cf * nw;
        const col = fadeArgb(lerpArgb(colA, colB, hash(s + F(6.6))), Math.min(1, Math.sin(k * PI) * 3));
        if (clear(col)) continue;
        f.p3(px + ux, y, pz + uz, this.pa);
        f.p3(px + vx, y + vy, pz + vz, this.pb);
        f.p3(px - ux, y, pz - uz, this.pc);
        f.p3(px - vx, y - vy, pz - vz, this.pd);
        this.quad(this.pa, col, this.pb, col, this.pc, col, this.pd, col);
      }
    }

    ripples(f, n0, r, period, w, soft, colA, colB) {
      const n = Math.min(64, count(n0));
      if (n === 0 || r <= 0 || period <= 0 || w <= 0) return;
      for (let i = 0; i < n; i++) {
        const k = fract(this.t / period + i / n);
        const col = fadeArgb(lerpArgb(colA, colB, k), (1 - k) * Math.min(1, k * 10));
        if (!clear(col)) this.ring(f, r * k, w * (1 - k * 0.5), 0, 360, 64, soft, col, col);
      }
    }

    tendrils(f, n0, radius, h, curl, sway, w, seed, colRoot, colTip) {
      const n = Math.min(128, count(n0));
      if (n === 0 || w <= 0 || (clear(colRoot) && clear(colTip))) return;
      const p = [0, 0, 0], q = [0, 0, 0], t = this.t;
      for (let i = 0; i < n; i++) {
        const s = F(F(seed) + F(i * F(2.53)));
        const a0 = (i + (hash(s) - 0.5) * 0.6) * TAU / n, ph = hash(s + F(1.7)) * TAU;
        const hi = h * (0.7 + 0.3 * hash(s + F(2.9)));
        let pw = 0, pcol = 0;
        for (let j = 0; j <= 24; j++) {
          const k = j / 24;
          const a = a0 + curl * TAU * k * k + sway * k * Math.sin(t * 0.07 + k * 4 + ph);
          const rr = radius * (1 - 0.7 * k);
          f.p3(Math.cos(a) * rr, hi * k, Math.sin(a) * rr, p);
          const ws = w * f.scale * (1 - k);
          const col = lerpArgb(colRoot, colTip, k);
          if (j > 0) this.ribbon(q[0], q[1], q[2], p[0], p[1], p[2], pw, ws, pcol, col);
          q[0] = p[0]; q[1] = p[1]; q[2] = p[2]; pw = ws; pcol = col;
        }
      }
    }

    vortex(f, strands, r0, r1, h, twist, spin, flow, w, colBottom, colTop) {
      const n = Math.min(64, count(strands));
      if (n === 0 || w <= 0 || (clear(colBottom) && clear(colTop))) return;
      const p = [0, 0, 0], q = [0, 0, 0], t = this.t;
      const ws = w * f.scale;
      for (let i = 0; i < n; i++) {
        const base = i * TAU / n + t * spin * DEG;
        let pcol = 0;
        for (let j = 0; j <= 48; j++) {
          const k = j / 48;
          const a = base + twist * TAU * k, r = lerp(r0, r1, k);
          f.p3(Math.cos(a) * r, h * k, Math.sin(a) * r, p);
          let band = 1;
          if (flow !== 0) {
            const b = 0.5 + 0.5 * Math.sin((k * 3 - t * flow) * TAU + i * 1.7);
            band = 0.25 + 0.75 * b * b * b;
          }
          const col = fadeArgb(lerpArgb(colBottom, colTop, k), band);
          if (j > 0) this.ribbon(q[0], q[1], q[2], p[0], p[1], p[2], ws, ws, pcol, col);
          q[0] = p[0]; q[1] = p[1]; q[2] = p[2]; pcol = col;
        }
      }
    }

    dial(f, r, marks, hand1, hand2, w, colFace, colHands) {
      if (r <= 0 || w <= 0) return;
      this.ring(f, r, w, 0, 360, 96, 0, colFace, colFace);
      this.ring(f, r * 0.9, w * 0.5, 0, 360, 96, 0, colFace, colFace);
      const n = Math.min(120, count(marks));
      for (let i = 0; i < n; i++) {
        const a = i * TAU / n, sx = Math.sin(a), cy = Math.cos(a);
        const major = i % 3 === 0;
        const inner = major ? 0.68 : 0.76, mw = w * (major ? 1.4 : 0.8);
        this.flat(f, sx * r * inner, cy * r * inner, sx * r * 0.86, cy * r * 0.86, mw, mw, colFace, colFace);
      }
      const a1 = hand1 * DEG, a2 = hand2 * DEG;
      this.flat(f, 0, 0, Math.sin(a1) * r * 0.5, Math.cos(a1) * r * 0.5, w * 2.2, w * 0.8, colHands, colHands);
      this.flat(f, 0, 0, Math.sin(a2) * r * 0.78, Math.cos(a2) * r * 0.78, w * 1.4, w * 0.5, colHands, colHands);
      this.ring(f, w * 1.2, w * 2.4, 0, 360, 24, 0, colHands, colHands);
    }

    orbits(f, n0, r, tilt, speed, size, seed, colBody, colLine) {
      const n = Math.min(64, count(n0));
      if (n === 0 || r <= 0) return;
      const p = [0, 0, 0], q = [0, 0, 0];
      const lw = size * 0.25 * f.scale;
      for (let i = 0; i < n; i++) {
        const s = F(F(seed) + F(i * F(3.31)));
        const ri = r * (0.6 + 0.4 * hash(s));
        const ti = tilt * (hash(s + F(1.3)) * 2 - 1) * DEG, yi = i * PI / n + hash(s + F(2.1)) * 0.5;
        const ct = Math.cos(ti), st = Math.sin(ti), cy = Math.cos(yi), sy = Math.sin(yi);
        if (!clear(colLine) && lw > 0) {
          for (let j = 0; j <= 48; j++) {
            orbitPoint(f, ri, j * TAU / 48, ct, st, cy, sy, p);
            if (j > 0) this.ribbon(q[0], q[1], q[2], p[0], p[1], p[2], lw, lw, colLine, colLine);
            q[0] = p[0]; q[1] = p[1]; q[2] = p[2];
          }
        }
        const ph = hash(s + F(3.7)) * TAU + this.t * speed * DEG * (0.7 + 0.6 * hash(s + F(4.9)));
        orbitPoint(f, ri, ph, ct, st, cy, sy, p);
        this.sprite(p[0], p[1], p[2], size * f.scale, colBody);
      }
    }

    wings(f, span, feathers, flap, fold, w, colRoot, colTip) {
      const n = Math.max(4, Math.min(64, count(feathers)));
      if (span <= 0 || w <= 0 || (clear(colRoot) && clear(colTip))) return;
      const np = Math.max(2, Math.floor((n * 9 + 10) / 20)), ns = Math.max(2, n - np);
      const fl = flap * DEG, fo = fold * DEG;
      const cf = Math.cos(fl), sf = Math.sin(fl), co = Math.cos(fo), so = Math.sin(fo);
      for (let side = -1; side <= 1; side += 2) {
        for (let i = 0; i < ns; i++) {
          const k = (i + 0.5) / ns;
          const ax = span * (0.09 + 0.31 * k), ay = span * 0.3 * Math.sin(k * PI * 0.5);
          this.feather(f, side, ax, ay, (-88 + 18 * k) * DEG, span * (0.36 + 0.12 * k), w, 0.25, 0.9, span, cf, sf, co, so, colRoot, colTip);
        }
        for (let i = 0; i < np; i++) {
          const k = i / (np - 1);
          const hx = span * (0.4 + 0.1 * k), hy = span * (0.3 + 0.02 * k);
          this.feather(f, side, hx, hy, (-75 + 68 * k) * DEG, span * (0.42 + 0.12 * k), w * 0.9, 0.3, 1, span, cf, sf, co, so, colRoot, colTip);
        }
        for (let i = 0; i < ns; i++) {
          const k = (i + 0.25) / ns;
          const ax = span * (0.09 + 0.31 * k), ay = span * 0.3 * Math.sin(k * PI * 0.5);
          this.feather(f, side, ax, ay, (-100 + 30 * k) * DEG, span * (0.17 + 0.06 * k), w * 1.1, 0, 0.45, span, cf, sf, co, so, colRoot, colTip);
        }
      }
    }

    feather(f, side, bx, by, ang, len, wd, m0, m1, span, cf, sf, co, so, colRoot, colTip) {
      const dx = Math.cos(ang), dy = Math.sin(ang), nx = -dy, ny = dx;
      let plx = 0, ply = 0, prx = 0, pry = 0, pcol = 0;
      for (let j = 0; j <= 6; j++) {
        const k = j / 6;
        const px = bx + dx * len * k, py = by + dy * len * k;
        const h = wd * 0.5 * Math.sqrt(Math.max(0, Math.sin(PI * (0.1 + 0.9 * k))));
        const lx = px + nx * h, ly = py + ny * h, rx = px - nx * h, ry = py - ny * h;
        const col = lerpArgb(colRoot, colTip, m0 + (m1 - m0) * k);
        if (j > 0) {
          wingPoint(f, side, plx, ply, span, cf, sf, co, so, this.pa);
          wingPoint(f, side, prx, pry, span, cf, sf, co, so, this.pb);
          wingPoint(f, side, rx, ry, span, cf, sf, co, so, this.pc);
          wingPoint(f, side, lx, ly, span, cf, sf, co, so, this.pd);
          this.quad(this.pa, pcol, this.pb, pcol, this.pc, col, this.pd, col);
        }
        plx = lx; ply = ly; prx = rx; pry = ry; pcol = col;
      }
    }

    // ---- constellation, bloom, blades, flames, butterflies (twins of VfxCanvas.java) ----

    constellation(f, n0, r, reveal, starSize, twinkle, lw, seed, colStar, colLine) {
      const n = Math.min(96, count(n0));
      if (n === 0 || r <= 0) return;
      const sx = new Array(n), sy = new Array(n), t = this.t;
      for (let i = 0; i < n; i++) {
        const s = F(F(seed) + F(i * F(4.79)));
        const a = hash(s) * TAU, rr = r * sqrt(hash(s + F(1.9)));
        sx[i] = Math.cos(a) * rr;
        sy[i] = Math.sin(a) * rr;
      }
      if (lw > 0 && n > 1 && !clear(colLine)) {
        const shown = reveal * (n - 1);
        for (let i = 1; i < n; i++) {
          const k = Math.max(0, Math.min(1, shown - (i - 1)));
          if (k <= 0) break;
          let best = 0, bd = Infinity;
          for (let j = 0; j < i; j++) {
            const dx = sx[j] - sx[i], dy = sy[j] - sy[i], d = dx * dx + dy * dy;
            if (d < bd) { bd = d; best = j; }
          }
          this.flat(f, sx[best], sy[best], lerp(sx[best], sx[i], k), lerp(sy[best], sy[i], k), lw, lw, colLine, colLine);
        }
      }
      if (starSize <= 0 || clear(colStar)) return;
      const p = [0, 0, 0];
      for (let i = 0; i < n; i++) {
        const s = F(F(seed) + F(i * F(4.79)));
        const tw = 1 - twinkle * (0.5 + 0.5 * Math.sin(t * (0.15 + 0.25 * hash(s + F(2.7))) + hash(s + F(3.3)) * TAU));
        const sz = starSize * (0.6 + 0.8 * hash(s + F(4.1))) * tw;
        f.p(sx[i], sy[i], p);
        this.sprite(p[0], p[1], p[2], sz * f.scale, colStar);
      }
    }

    bloom(f, petals, rings, r, open, cup, rotation, colBase, colTip) {
      const n = Math.min(48, count(petals)), m = Math.max(1, Math.min(6, count(rings)));
      if (n === 0 || r <= 0 || (clear(colBase) && clear(colTip))) return;
      const lift = (1 - Math.max(0, Math.min(1, open))) * 80 * DEG;
      for (let ring = m - 1; ring >= 0; ring--) {
        const len = r * (1 - 0.3 * ring), li = lift + ring * 12 * DEG;
        const cl = Math.cos(li), sl = Math.sin(li);
        for (let i = 0; i < n; i++) {
          const a = (rotation + (i + ring * 0.5) * 360 / n) * DEG;
          const ca = Math.cos(a), sa = Math.sin(a);
          let hw0 = 0, ax0 = 0, ay0 = 0, az0 = 0, c0 = colBase;
          for (let j = 0; j <= 8; j++) {
            const k = j / 8, u = len * k;
            const h = u * cl, y = u * sl + cup * len * k * k;
            const hw = len * 0.3 * Math.pow(Math.max(0, Math.sin(k * PI)), 0.7);
            const ax = ca * h, az = sa * h;
            const c1 = lerpArgb(colBase, colTip, k);
            if (j > 0) {
              f.p3(ax0 - sa * hw0, ay0, az0 + ca * hw0, this.pa);
              f.p3(ax - sa * hw, y, az + ca * hw, this.pb);
              f.p3(ax + sa * hw, y, az - ca * hw, this.pc);
              f.p3(ax0 + sa * hw0, ay0, az0 - ca * hw0, this.pd);
              this.quad(this.pa, c0, this.pb, c1, this.pc, c1, this.pd, c0);
            }
            hw0 = hw; ax0 = ax; ay0 = y; az0 = az; c0 = c1;
          }
        }
      }
    }

    blades(f, n0, r, len, w, aim, spin, bob, rotation, colHilt, colTip) {
      const n = Math.min(64, count(n0));
      if (n === 0 || len <= 0 || w <= 0 || (clear(colHilt) && clear(colTip))) return;
      const am = aim * DEG, cm = Math.cos(am), sm = Math.sin(am), t = this.t;
      const mid = lerpArgb(colHilt, colTip, 0.4);
      for (let i = 0; i < n; i++) {
        const a = (rotation + i * 360 / n + t * spin) * DEG, ca = Math.cos(a), sa = Math.sin(a);
        const by = bob * Math.sin(t * 0.1 + i * 2.1);
        const px = ca * r, py = by, pz = sa * r;
        const dx = ca * cm, dy = -sm, dz = sa * cm;
        const cx = ca * sm, cy = cm, cz = sa * sm;
        const hw = w * 0.5, b = len * 0.84;
        this.bladeQuad(f, px - cx * hw, py - cy * hw, pz - cz * hw, px + cx * hw, py + cy * hw, pz + cz * hw,
          px + dx * b + cx * hw, py + dy * b + cy * hw, pz + dz * b + cz * hw,
          px + dx * b - cx * hw, py + dy * b - cy * hw, pz + dz * b - cz * hw, colHilt, mid);
        const tx = px + dx * len, ty = py + dy * len, tz = pz + dz * len;
        this.bladeQuad(f, px + dx * b - cx * hw, py + dy * b - cy * hw, pz + dz * b - cz * hw,
          px + dx * b + cx * hw, py + dy * b + cy * hw, pz + dz * b + cz * hw, tx, ty, tz, tx, ty, tz, mid, colTip);
        const gw = w * 1.6, gt = w * 0.18;
        this.bladeQuad(f, px - cx * gw - dx * gt, py - cy * gw - dy * gt, pz - cz * gw - dz * gt,
          px + cx * gw - dx * gt, py + cy * gw - dy * gt, pz + cz * gw - dz * gt,
          px + cx * gw + dx * gt, py + cy * gw + dy * gt, pz + cz * gw + dz * gt,
          px - cx * gw + dx * gt, py - cy * gw + dy * gt, pz - cz * gw + dz * gt, colHilt, colHilt);
        const gr = w * 0.18, gl = len * 0.24;
        this.bladeQuad(f, px - cx * gr, py - cy * gr, pz - cz * gr, px + cx * gr, py + cy * gr, pz + cz * gr,
          px + cx * gr - dx * gl, py + cy * gr - dy * gl, pz + cz * gr - dz * gl,
          px - cx * gr - dx * gl, py - cy * gr - dy * gl, pz - cz * gr - dz * gl, colHilt, colHilt);
      }
    }

    bladeQuad(f, ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz, colAB, colCD) {
      f.p3(ax, ay, az, this.pa);
      f.p3(bx, by, bz, this.pb);
      f.p3(cx, cy, cz, this.pc);
      f.p3(dx, dy, dz, this.pd);
      this.quad(this.pa, colAB, this.pb, colAB, this.pc, colCD, this.pd, colCD);
    }

    flames(f, n0, r, h, w, flicker, seed, colBase, colTip) {
      const n = Math.min(128, count(n0));
      if (n === 0 || h <= 0 || w <= 0 || (clear(colBase) && clear(colTip))) return;
      const p = [0, 0, 0], q = [0, 0, 0], t = this.t;
      for (let i = 0; i < n; i++) {
        const s = F(F(seed) + F(i * F(3.97)));
        const a = (i + hash(s) * 0.8) * TAU / n, rr = r * (0.4 + 0.6 * sqrt(hash(s + F(1.3))));
        const ph = hash(s + F(2.2)) * TAU, sp = 0.8 + 0.5 * hash(s + F(2.9));
        const hi = h * (0.55 + 0.45 * hash(s + F(3.6))) * (1 - flicker * 0.35 * (0.5 + 0.5 * Math.sin(t * 0.45 * sp + ph)));
        const bx = Math.cos(a) * rr, bz = Math.sin(a) * rr;
        const wi = w * (0.7 + 0.3 * hash(s + F(4.4)));
        let pw = 0, pcol = 0;
        for (let j = 0; j <= 10; j++) {
          const k = j / 10;
          const sw = flicker * 0.3 * hi * k * k;
          const x = bx * (1 - 0.5 * k) + sw * Math.sin(t * 0.3 * sp + k * 3 + ph);
          const z = bz * (1 - 0.5 * k) + sw * Math.cos(t * 0.23 * sp + k * 2.4 + ph);
          f.p3(x, hi * k, z, p);
          const ws = wi * f.scale * Math.sin(Math.min(1, k * 1.6 + 0.12) * PI * 0.5) * (1 - k);
          const col = lerpArgb(colBase, colTip, k);
          if (j > 0) this.ribbon(q[0], q[1], q[2], p[0], p[1], p[2], pw, ws, pcol, col);
          q[0] = p[0]; q[1] = p[1]; q[2] = p[2];
          pw = ws; pcol = col;
        }
      }
    }

    butterflies(f, n0, r, h, speed, size, seed, colA, colB) {
      const n = Math.min(256, count(n0));
      if (n === 0 || size <= 0 || (clear(colA) && clear(colB))) return;
      const t = this.t;
      for (let i = 0; i < n; i++) {
        const s = F(F(seed) + F(i * F(5.23)));
        const dir = hash(s) < 0.5 ? -1 : 1, ph = hash(s + F(1.7)) * TAU, sp = 0.7 + 0.6 * hash(s + F(2.3));
        const a = ph + dir * t * speed * sp * DEG + 0.4 * Math.sin(t * 0.04 + ph);
        const rr = r * (0.55 + 0.45 * hash(s + F(3.1))) + r * 0.2 * Math.sin(t * 0.031 * sp + ph * 2);
        const flap = Math.sin(t * 1.1 * sp + ph * 3) * 1.05 + 0.25;
        const y = h * (0.2 + 0.7 * hash(s + F(4.3))) + 0.25 * Math.sin(t * 0.05 + ph) + 0.03 * Math.sin(flap);
        const ca = Math.cos(a), sa = Math.sin(a);
        const px = ca * rr, pz = sa * rr;
        const fx = -sa * dir, fz = ca * dir;
        const sz = size * (0.7 + 0.6 * hash(s + F(5.5))) * 0.5;
        const col = lerpArgb(colA, colB, hash(s + F(6.2))), edge = fadeArgb(col, 0.55);
        const cf = Math.cos(flap), sf = Math.sin(flap);
        for (let side = -1; side <= 1; side += 2) {
          const ox = -fz * side * cf * sz, oy = sf * sz, oz = fx * side * cf * sz;
          f.p3(px + fx * sz * 0.25, y, pz + fz * sz * 0.25, this.pa);
          f.p3(px + ox + fx * sz * 0.6, y + oy, pz + oz + fz * sz * 0.6, this.pb);
          f.p3(px + ox * 0.8 - fx * sz * 0.45, y + oy * 0.8, pz + oz * 0.8 - fz * sz * 0.45, this.pc);
          f.p3(px - fx * sz * 0.3, y, pz - fz * sz * 0.3, this.pd);
          this.quad(this.pa, col, this.pb, edge, this.pc, edge, this.pd, col);
        }
      }
    }

    featherBurst(f, n0, age, speed, fall, life, size, seed, colA, colB) {
      const n = Math.min(512, count(n0));
      if (n === 0 || size <= 0 || life <= 0 || age < 0 || (clear(colA) && clear(colB))) return;
      for (let i = 0; i < n; i++) {
        const s = F(F(seed) + F(i * F(4.71)));
        const li = life * (0.7 + 0.6 * hash(s + F(0.9))), k = age / li;
        if (k >= 1) continue;
        const a = hash(s) * TAU, up = 0.15 + 0.85 * hash(s + F(1.3)), v = speed * (0.5 + 0.9 * hash(s + F(2.1)));
        const d = v * (1 - Math.exp(-age * 0.12)) / 0.12;
        const ph = hash(s + F(3.7)) * TAU, sw = size * 0.8 * Math.min(1, age * 0.05);
        const px = Math.cos(a) * d + sw * Math.sin(age * 0.09 + ph);
        const pz = Math.sin(a) * d + sw * Math.cos(age * 0.07 + ph * 1.3);
        const y = up * d * 0.6 - fall * age;
        const th = a + ph + age * 0.05 * (0.5 + hash(s + F(4.4))), fi = age * 0.08 + ph * 2;
        const ct = Math.cos(th), st = Math.sin(th), cf = Math.cos(fi), sf = Math.sin(fi);
        const sz = size * (0.6 + 0.6 * hash(s + F(5.9))) * 0.5, nw = sz * 0.28;
        const ux = ct * sz, uz = st * sz;
        const vx = -st * cf * nw, vy = sf * nw, vz = ct * cf * nw;
        const col = fadeArgb(lerpArgb(colA, colB, hash(s + F(6.6))), Math.min(1, (1 - k) * 3));
        if (clear(col)) continue;
        const quill = fadeArgb(col, 0.6);
        f.p3(px + ux, y, pz + uz, this.pa);
        f.p3(px + vx + ux * 0.15, y + vy, pz + vz + uz * 0.15, this.pb);
        f.p3(px - ux * 0.8, y, pz - uz * 0.8, this.pc);
        f.p3(px - vx + ux * 0.15, y - vy, pz - vz + uz * 0.15, this.pd);
        this.quad(this.pa, col, this.pb, col, this.pc, quill, this.pd, col);
      }
    }

    pillar(f, r, h, core, flicker, colBase, colTop) {
      if (r <= 0 || h <= 0 || (clear(colBase) && clear(colTop))) return;
      const p = [0, 0, 0], q = [0, 0, 0], t = this.t;
      let pw = 0, pcol = 0;
      for (let j = 0; j <= 12; j++) {
        const k = j / 12;
        f.p3(0, h * k, 0, p);
        const ws = r * f.scale * (1 - 0.55 * k) * (1 + flicker * 0.2 * Math.sin(t * 0.21 + k * 5));
        const col = lerpArgb(colBase, colTop, k);
        if (j > 0) {
          this.softStrip(q[0], q[1], q[2], p[0], p[1], p[2], pw, ws, pcol, col);
          if (core > 0) this.softStrip(q[0], q[1], q[2], p[0], p[1], p[2], pw * core, ws * core, pcol, col);
        }
        q[0] = p[0]; q[1] = p[1]; q[2] = p[2];
        pw = ws; pcol = col;
      }
    }

    softStrip(ax, ay, az, bx, by, bz, wa, wb, ca, cb) {
      const dx = bx - ax, dy = by - ay, dz = bz - az;
      const mx = (ax + bx) * 0.5, my = (ay + by) * 0.5, mz = (az + bz) * 0.5;
      const tx = this.cx - mx, ty = this.cy - my, tz = this.cz - mz;
      let sx = dy * tz - dz * ty, sy = dz * tx - dx * tz, sz = dx * ty - dy * tx;
      const l = Math.sqrt(sx * sx + sy * sy + sz * sz);
      if (l < 1.0e-7) return;
      sx /= l; sy /= l; sz /= l;
      const ea = fadeArgb(ca, 0), eb = fadeArgb(cb, 0);
      const pa = this.pa, pb = this.pb, pc = this.pc, pd = this.pd;
      for (let side = -1; side <= 1; side += 2) {
        pa[0] = ax; pa[1] = ay; pa[2] = az;
        pb[0] = bx; pb[1] = by; pb[2] = bz;
        pc[0] = bx + sx * wb * side; pc[1] = by + sy * wb * side; pc[2] = bz + sz * wb * side;
        pd[0] = ax + sx * wa * side; pd[1] = ay + sy * wa * side; pd[2] = az + sz * wa * side;
        this.quad(pa, ca, pb, cb, pc, eb, pd, ea);
      }
    }

    shockwave(f, r, height, age, life, w, colSurface, colRing) {
      if (r <= 0 || life <= 0 || age < 0 || age >= life) return;
      const k = age / life, e = 1 - (1 - k) * (1 - k), rr = r * e, fade = 1 - k;
      if (rr <= 1.0e-4) return;
      if (!clear(colSurface) && height > 0) {
        const segs = 32, rows = 6;
        for (let j = 0; j < rows; j++) {
          const f0 = j / rows, f1 = (j + 1) / rows;
          const p0 = f0 * PI * 0.5, p1 = f1 * PI * 0.5;
          const c0 = Math.cos(p0), s0 = Math.sin(p0), c1 = Math.cos(p1), s1 = Math.sin(p1);
          const col0 = fadeArgb(colSurface, fade * (1 - f0 * 0.85)), col1 = fadeArgb(colSurface, fade * (1 - f1 * 0.85));
          for (let i = 0; i < segs; i++) {
            const a0 = TAU * i / segs, a1 = TAU * (i + 1) / segs;
            const ca0 = Math.cos(a0), sa0 = Math.sin(a0), ca1 = Math.cos(a1), sa1 = Math.sin(a1);
            f.p3(ca0 * rr * c0, rr * height * s0, sa0 * rr * c0, this.pa);
            f.p3(ca1 * rr * c0, rr * height * s0, sa1 * rr * c0, this.pb);
            f.p3(ca1 * rr * c1, rr * height * s1, sa1 * rr * c1, this.pc);
            f.p3(ca0 * rr * c1, rr * height * s1, sa0 * rr * c1, this.pd);
            this.quad(this.pa, col0, this.pb, col0, this.pc, col1, this.pd, col1);
          }
        }
      }
      if (w > 0 && !clear(colRing)) {
        const col = fadeArgb(colRing, fade);
        this.ring(f, rr, w * (1 - k * 0.5), 0, 360, 64, 1, col, col);
      }
    }

    sigil(f, r, strokes, draw, w, seed, colLine, colPen) {
      const n = Math.min(64, count(strokes));
      if (n === 0 || r <= 0 || w <= 0 || draw <= 0) return;
      const shown = n * saturate(draw);
      let prev = Math.floor(hash(seed + F(0.31)) * 17) % 17;
      let px = sigilNodeX(prev, r), py = sigilNodeY(prev, r);
      const p = [0, 0, 0];
      for (let i = 0; i < n && i < shown; i++) {
        let next = Math.floor(hash(F(F(seed) + F(i * F(1.37))) + F(0.77)) * 17) % 17;
        if (next === prev) next = (next + 5) % 17;
        const nx = sigilNodeX(next, r), ny = sigilNodeY(next, r);
        const k = Math.min(1, shown - i);
        const ex = px + (nx - px) * k, ey = py + (ny - py) * k;
        const c0 = shown - i < 2 ? lerpArgb(colLine, colPen, Math.max(0, 1 - (shown - i - 1))) : colLine;
        const c1 = shown - i < 1.5 ? colPen : colLine;
        this.flat(f, px, py, ex, ey, w, w, c0, c1);
        if (k < 1 || i === n - 1) {
          f.p(ex, ey, p);
          this.sprite(p[0], p[1], p[2], w * 2.5 * f.scale, fadeArgb(colPen, k < 1 ? 1 : 0.6));
        }
        px = nx; py = ny; prev = next;
      }
    }

    embers(f, n0, r, h, speed, size, sway, seed, colA, colB) {
      const n = Math.min(512, count(n0));
      if (n === 0 || h <= 0 || size <= 0 || (clear(colA) && clear(colB))) return;
      const p = [0, 0, 0], t = this.t;
      for (let i = 0; i < n; i++) {
        const s = F(F(seed) + F(i * F(3.31)));
        const k = fract(t * speed * (0.6 + 0.8 * hash(s + F(0.5))) / h + hash(s));
        const a = hash(s + F(1.1)) * TAU, rr = r * sqrt(hash(s + F(2.3))), ph = hash(s + F(3.7)) * TAU;
        const px = Math.cos(a) * rr + sway * k * Math.sin(t * 0.06 + ph);
        const pz = Math.sin(a) * rr + sway * k * Math.cos(t * 0.05 + ph * 1.7);
        const tw = 0.65 + 0.35 * Math.sin(t * 0.5 + ph * 3);
        const col = fadeArgb(lerpArgb(colA, colB, k), Math.min(1, (1 - k) * 2) * Math.min(1, k * 8) * tw);
        if (clear(col)) continue;
        f.p3(px, k * h, pz, p);
        this.sprite(p[0], p[1], p[2], size * 0.5 * f.scale * (1 - 0.6 * k) * (0.6 + 0.6 * hash(s + F(5.1))), col);
      }
    }

    // ---- OBJ models (twins of VfxCanvas.java) ----

    modelWire(f, name, size, build, dir, glow, w, dots, colLine, colFront) {
      const md = this.model(name);
      if (md.edges === 0 || size <= 0 || build <= 0 || (clear(colLine) && clear(colFront))) return;
      const d = Math.trunc(dir);
      const g = Math.max(0, glow), b = build * (1 + g), ws = w * f.scale;
      const p = [0, 0, 0], q = [0, 0, 0], ep = md.ep;
      if (ws > 0) {
        for (let e = 0; e < md.edges; e++) {
          const o = e * 6;
          let ax = ep[o], ay = ep[o + 1], az = ep[o + 2], bx = ep[o + 3], by = ep[o + 4], bz = ep[o + 5];
          const rnd = d === MODEL_RANDOM ? hash(F(F(e * F(0.37)) + F(3.1))) : 0;
          let ka = modelKey(md, d, ax, ay, az, rnd), kb = modelKey(md, d, bx, by, bz, rnd);
          if (kb < ka) {
            [ax, bx] = [bx, ax]; [ay, by] = [by, ay]; [az, bz] = [bz, az]; [ka, kb] = [kb, ka];
          }
          if (b <= ka) continue;
          const fr = kb > ka ? Math.min(1, (b - ka) / (kb - ka)) : 1;
          const ex = ax + (bx - ax) * fr, ey = ay + (by - ay) * fr, ez = az + (bz - az) * fr, ke = ka + (kb - ka) * fr;
          f.p3(ax * size, ay * size, az * size, p);
          f.p3(ex * size, ey * size, ez * size, q);
          this.ribbon(p[0], p[1], p[2], q[0], q[1], q[2], ws, ws, frontCol(colLine, colFront, b - ka, g), frontCol(colLine, colFront, b - ke, g));
        }
      }
      if (dots > 0) {
        const vp = md.vp;
        for (let v = 0; v < md.verts; v++) {
          const x = vp[v * 3], y = vp[v * 3 + 1], z = vp[v * 3 + 2];
          const k = modelKey(md, d, x, y, z, d === MODEL_RANDOM ? hash(F(F(v * F(0.37)) + F(5.3))) : 0);
          if (b <= k) continue;
          f.p3(x * size, y * size, z * size, p);
          this.sprite(p[0], p[1], p[2], dots * f.scale, frontCol(colLine, colFront, b - k, g));
        }
      }
    }

    modelSolid(f, name, size, light, useTex, shade, rimPow, dissolve, dir, edgeW, colTint, colRim, colEdge) {
      const md = this.model(name);
      if (md.tris === 0 || size <= 0) return;
      const add = light > 0.5, tex = useTex > 0.5 && md.textured;
      let body = this.texturedPass ? tex && this.texAdd === add && name === this.texModel : !tex && !this.xrayPass && this.additive === add;
      const glowPass = !this.texturedPass && this.additive && !this.xrayPass;
      const rim = glowPass && !clear(colRim);
      const edge = glowPass && dissolve > 0 && edgeW > 0 && !clear(colEdge);
      if (body && clear(colTint)) body = false;
      if (!body && !rim && !edge) return;
      const d = Math.trunc(dir);
      const sh = Math.max(0, Math.min(1, shade));
      const tp = md.tp, tn = md.tn, uv = md.tuv;
      const pts = [this.pa, this.pb, this.pc], bc = [0, 0, 0], rc = [0, 0, 0];
      for (let t3 = 0; t3 < md.tris; t3++) {
        const o = t3 * 9;
        let key = 0;
        if (dissolve > 0) {
          const gx = F(F(F(tp[o] + tp[o + 3]) + tp[o + 6]) / 3), gy = F(F(F(tp[o + 1] + tp[o + 4]) + tp[o + 7]) / 3);
          const gz = F(F(F(tp[o + 2] + tp[o + 5]) + tp[o + 8]) / 3);
          key = modelKey(md, d, gx, gy, gz, d === MODEL_RANDOM ? hash(F(F(t3 * F(0.37)) + F(1.7))) : 0);
          if (key < dissolve) continue;
        }
        const inEdge = edge && key < dissolve + edgeW;
        if (!body && !rim && !inEdge) continue;
        for (let k = 0; k < 3; k++) {
          const i = o + k * 3;
          f.p3(tp[i] * size, tp[i + 1] * size, tp[i + 2] * size, pts[k]);
          if (!body && !rim) continue;
          const nx = f.ux * tn[i] + f.wx * tn[i + 1] + f.vx * tn[i + 2];
          const ny = f.uy * tn[i] + f.wy * tn[i + 1] + f.vy * tn[i + 2];
          const nz = f.uz * tn[i] + f.wz * tn[i + 1] + f.vz * tn[i + 2];
          if (body) {
            const ndl = Math.max(0, nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2]);
            bc[k] = sh > 0 ? shadeArgb(colTint, 1 - sh + sh * (0.45 + 0.55 * ndl)) : colTint;
          }
          if (rim) {
            const vx = this.cx - pts[k][0], vy = this.cy - pts[k][1], vz = this.cz - pts[k][2];
            const vl = Math.sqrt(vx * vx + vy * vy + vz * vz);
            const ndv = vl > 1.0e-6 ? Math.abs(nx * vx + ny * vy + nz * vz) / vl : 1;
            rc[k] = fadeArgb(colRim, Math.pow(Math.max(0, 1 - ndv), Math.max(0.1, rimPow)));
          }
        }
        if (body) {
          if (this.texturedPass) {
            const u = t3 * 6;
            this.texTri(this.pa, uv[u], uv[u + 1], bc[0], this.pb, uv[u + 2], uv[u + 3], bc[1], this.pc, uv[u + 4], uv[u + 5], bc[2]);
          } else {
            this.quad(this.pa, bc[0], this.pb, bc[1], this.pc, bc[2], this.pc, bc[2]);
          }
        }
        if (rim) this.quad(this.pa, rc[0], this.pb, rc[1], this.pc, rc[2], this.pc, rc[2]);
        if (inEdge) {
          const ce = fadeArgb(colEdge, 1 - (key - dissolve) / edgeW);
          this.quad(this.pa, ce, this.pb, ce, this.pc, ce, this.pc, ce);
        }
      }
    }
  }

  const CRACK_SEGS = 8;
  function crackArm(x, y, a, len, jag, s, xs, ys, as) {
    const step = len / CRACK_SEGS;
    xs[0] = x; ys[0] = y; as[0] = a;
    for (let j = 1; j <= CRACK_SEGS; j++) {
      a += (hash(s + F(j * F(1.37))) - 0.5) * jag * 1.2;
      x += Math.cos(a) * step;
      y += Math.sin(a) * step;
      xs[j] = x; ys[j] = y; as[j] = a;
    }
  }
  function wingPoint(f, side, x, y, span, cf, sf, co, so, out) {
    const x1 = x * cf - y * sf, y1 = x * sf + y * cf;
    const back = x1 * so + 0.12 * x1 * x1 / span;
    f.p3(side * x1 * co, -back, y1, out);
  }
  function orbitPoint(f, r, a, ct, st, cy, sy, out) {
    const x = Math.cos(a) * r;
    let z = Math.sin(a) * r;
    // tilt round x, then turn round the up axis
    const y = -z * st;
    z = z * ct;
    f.p3(x * cy + z * sy, y, -x * sy + z * cy, out);
  }
  function gridCol(col, x, y, hw, hh, fe) {
    if (fe <= 0) return col;
    const dx = hw > 0 ? x / hw : 0, dy = hh > 0 ? y / hh : 0;
    return fadeArgb(col, 1 - smooth(1 - fe, 1, Math.sqrt(dx * dx + dy * dy)));
  }
  const sparkDist = (v, drag, t) => (drag > 1e-4 ? v * (1 - Math.exp(-drag * t)) / drag : v * t);

  const GX = [-1, 0, 1, -1, 0, 1, -1, 0, 1];
  const GY = [-1, -1, -1, 0, 0, 0, 1, 1, 1];

  function axesAlong(f, dx, dy, dz) {
    const l = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (l < 1e-5) { dx = 0; dy = 0; dz = 1; } else { dx /= l; dy /= l; dz /= l; }
    let ux = -dz, uy = 0, uz = dx;
    const ul = Math.sqrt(ux * ux + uz * uz);
    if (ul < 1e-5) { ux = 1; uz = 0; } else { ux /= ul; uz /= ul; }
    f.setU(ux, uy, uz);
    f.setV(uy * dz - uz * dy, uz * dx - ux * dz, ux * dy - uy * dx);
  }

  VFX.Canvas = Canvas;
  VFX.parseObj = parseObj;
  VFX.EMPTY_MODEL = EMPTY_MODEL;
  VFX.Frame = Frame;
  VFX.ANCHOR = { ORIGIN, CHEST, EYE, TOP, HAND, END };
  VFX.ORIENT = { GROUND, BILLBOARD, AXIS_BILLBOARD, FACING, LOOK, PATH };
})(typeof window !== 'undefined' ? window : globalThis);
