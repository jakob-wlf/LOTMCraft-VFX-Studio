/*
 * VFX Studio - expression functions.
 * Twin of src/main/java/de/jakob/lotm/rendering/vfxkit/VfxMath.java: same names, same maths (integer hashes, so the
 * preview's random layouts are the game's). Change one, change the other.
 */
(function (root) {
  'use strict';
  const VFX = root.VFX || (root.VFX = {});

  const PI = Math.PI, TAU = Math.PI * 2, DEG = Math.PI / 180;

  const sin = Math.sin, cos = Math.cos, tan = Math.tan, atan2 = Math.atan2, abs = Math.abs, exp = Math.exp;
  const sign = (x) => (x > 0 ? 1 : x < 0 ? -1 : 0);
  const floor = Math.floor, ceil = Math.ceil;
  const round = (x) => Math.floor(x + 0.5);
  const fract = (x) => x - Math.floor(x);
  const mod = (x, m) => (m === 0 ? 0 : x - m * Math.floor(x / m));
  const min = (a, b) => Math.min(a, b), max = (a, b) => Math.max(a, b);
  const clamp = (x, lo, hi) => (x < lo ? lo : Math.min(x, hi));
  const saturate = (x) => clamp(x, 0, 1);
  const lerp = (a, b, k) => a + (b - a) * k;
  const mix = lerp;
  const pow = Math.pow;
  const sqrt = (x) => (x <= 0 ? 0 : Math.sqrt(x));
  const rad = (d) => d * DEG, deg = (r) => r / DEG;

  const step = (edge, x) => (x < edge ? 0 : 1);
  function linear(a, b, x) {
    if (a === b) return x < a ? 0 : 1;
    return saturate((x - a) / (b - a));
  }
  function smooth(a, b, x) {
    const k = linear(a, b, x);
    return k * k * (3 - 2 * k);
  }
  const easeIn = (x) => { x = saturate(x); return x * x * x; };
  const easeOut = (x) => { x = 1 - saturate(x); return 1 - x * x * x; };
  const easeInOut = (x) => { x = saturate(x); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
  const easeOutBack = (x) => { x = saturate(x) - 1; return 1 + 2.70158 * x * x * x + 1.70158 * x * x; };
  const easeInBack = (x) => { x = saturate(x); return 2.70158 * x * x * x - 1.70158 * x * x; };
  function easeOutElastic(x) {
    x = saturate(x);
    if (x === 0 || x === 1) return x;
    return Math.pow(2, -10 * x) * Math.sin((x * 10 - 0.75) * (2 * Math.PI / 3)) + 1;
  }
  function easeOutBounce(x) {
    x = saturate(x);
    const n = 7.5625, d = 2.75;
    if (x < 1 / d) return n * x * x;
    if (x < 2 / d) { x -= 1.5 / d; return n * x * x + 0.75; }
    if (x < 2.5 / d) { x -= 2.25 / d; return n * x * x + 0.9375; }
    x -= 2.625 / d;
    return n * x * x + 0.984375;
  }
  const square = (x) => (fract(x) < 0.5 ? 1 : 0);
  const remap = (x, a, b, c, d) => (a === b ? c : c + (d - c) * (x - a) / (b - a));
  function fadeIO(x, len, fin, fout) {
    let a = fin > 0 ? smooth(0, fin, x) : 1;
    if (fout > 0 && len > 0) a = Math.min(a, 1 - smooth(len - fout, len, x));
    return a;
  }
  const tri = (x) => { const f = fract(x); return f < 0.5 ? f * 2 : 2 - f * 2; };
  const pulse = (x) => 0.5 + 0.5 * Math.sin(x);

  function keyframes(x, eased, kv) {
    const n = Math.floor(kv.length / 2);
    if (n === 0) return 0;
    if (x <= kv[0]) return kv[1];
    for (let i = 1; i < n; i++) {
      const x1 = kv[i * 2];
      if (x <= x1) {
        const x0 = kv[i * 2 - 2];
        let k = x1 === x0 ? 1 : (x - x0) / (x1 - x0);
        if (eased) k = k * k * (3 - 2 * k);
        return lerp(kv[i * 2 - 1], kv[i * 2 + 1], k);
      }
    }
    return kv[n * 2 - 1];
  }
  const keys = (x, ...kv) => keyframes(x, true, kv);
  const lkeys = (x, ...kv) => keyframes(x, false, kv);

  function ihash(a) {
    let h = Math.imul(a | 0, 0x9E3779B1 | 0);
    h ^= h >>> 16;
    h = Math.imul(h, 0x85EBCA6B | 0);
    h ^= h >>> 13;
    h = Math.imul(h, 0xC2B2AE35 | 0);
    h ^= h >>> 16;
    return (h >>> 8) / 16777216;
  }
  // Java takes a float: round to one first, so the preview hashes the same number
  const hash = (x) => ihash(Math.floor(Math.fround(x) * 1013) | 0);
  const hash2 = (x, y) => ihash(Math.imul(Math.floor(Math.fround(x) * 1013) | 0, 73856093) ^ Math.imul(Math.floor(Math.fround(y) * 1013) | 0, 19349663));
  const lattice = (x, y) => ihash(Math.imul(x, 73856093) ^ Math.imul(y, 19349663));
  function noise(x) {
    const i = Math.floor(x) | 0;
    const f = x - Math.floor(x);
    const u = f * f * (3 - 2 * f);
    return lerp(ihash(i), ihash((i + 1) | 0), u);
  }
  function noise2(x, y) {
    const i = Math.floor(x) | 0, j = Math.floor(y) | 0;
    const fx = x - Math.floor(x), fy = y - Math.floor(y);
    const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
    const a = lerp(lattice(i, j), lattice((i + 1) | 0, j), ux);
    const b = lerp(lattice(i, (j + 1) | 0), lattice((i + 1) | 0, (j + 1) | 0), ux);
    return lerp(a, b, uy);
  }

  // ---- colour: ARGB as unsigned 32-bit ints (Java uses the same bits as signed ints) ----
  const rgb = (hex) => [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];
  function channel(v) {
    const c = Math.trunc(v * 255 + 0.5);
    return c < 0 ? 0 : Math.min(c, 255);
  }
  const argb4 = (r, g, b, a) => ((channel(a) << 24) | (channel(r) << 16) | (channel(g) << 8) | channel(b)) >>> 0;
  const argb = (c, alpha) => argb4(c[0], c[1], c[2], alpha);
  function lerpArgb(a, b, k) {
    if (a === b || k <= 0) return a;
    if (k >= 1) return b;
    const aa = a >>> 24, ar = (a >>> 16) & 255, ag = (a >>> 8) & 255, ab = a & 255;
    const ba = b >>> 24, br = (b >>> 16) & 255, bg = (b >>> 8) & 255, bb = b & 255;
    return ((Math.trunc(aa + (ba - aa) * k + 0.5) << 24) | (Math.trunc(ar + (br - ar) * k + 0.5) << 16)
      | (Math.trunc(ag + (bg - ag) * k + 0.5) << 8) | Math.trunc(ab + (bb - ab) * k + 0.5)) >>> 0;
  }
  function fadeArgb(c, k) {
    const a = Math.trunc((c >>> 24) * saturate(k) + 0.5);
    return ((a << 24) | (c & 0xFFFFFF)) >>> 0;
  }
  function argbMix(a, b, k, alpha) {
    k = saturate(k);
    return argb4(a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k, alpha);
  }
  function shadeArgb(c, k) {
    if (k < 0) k = 0;
    const r = Math.trunc(Math.min(255, ((c >>> 16) & 255) * k + 0.5));
    const g = Math.trunc(Math.min(255, ((c >>> 8) & 255) * k + 0.5));
    const b = Math.trunc(Math.min(255, (c & 255) * k + 0.5));
    return ((c & 0xFF000000) | (r << 16) | (g << 8) | b) >>> 0;
  }
  function lightenArgb(c, k) {
    let r = (c >>> 16) & 255, g = (c >>> 8) & 255, b = c & 255;
    r = Math.trunc(r + (255 - r) * k + 0.5);
    g = Math.trunc(g + (255 - g) * k + 0.5);
    b = Math.trunc(b + (255 - b) * k + 0.5);
    return ((c & 0xFF000000) | (r << 16) | (g << 8) | b) >>> 0;
  }

  VFX.math = {
    PI, TAU, DEG,
    sin, cos, tan, atan2, abs, sign, floor, ceil, round, fract, mod, min, max, clamp, saturate, lerp, mix, pow, sqrt,
    exp, rad, deg, step, linear, smooth, easeIn, easeOut, easeInOut, easeOutBack, easeInBack, easeOutElastic,
    easeOutBounce, tri, pulse, square, remap, fadeIO, keys, lkeys,
    ihash, hash, hash2, noise, noise2,
    rgb, argb, argb4, argbMix, lerpArgb, fadeArgb, shadeArgb, lightenArgb,
  };
})(typeof window !== 'undefined' ? window : globalThis);
