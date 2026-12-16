/*
 * VFX Studio - cutscene camera paths. Twin of de.jakob.lotm.cutscene.CameraPath (Java): change both together.
 *
 * A path is a list of keys { t, x, y, z, yaw, pitch, roll, fov, tx, ty, tz, ease } in ticks and blocks, relative to
 * where the cutscene is played. Between two keys the camera follows a Catmull-Rom spline (or straight lines), with
 * the arriving key's ease shaping the timing; an arriving "cut" key jumps there instead. In look-at mode the camera
 * aims at the interpolated target (tx, ty, tz) and the yaw / pitch fields are not used.
 */
(function (root) {
  'use strict';
  const VFX = root.VFX || (root.VFX = {});
  const DEG = Math.PI / 180;

  const EASES = [
    ['linear', 'Linear'],
    ['smooth', 'Ease in-out'],
    ['in', 'Ease in'],
    ['out', 'Ease out'],
    ['cut', 'Cut (jump to it)'],
  ];
  const FIELDS = ['x', 'y', 'z', 'yaw', 'pitch', 'roll', 'fov', 'tx', 'ty', 'tz'];

  function newKey(t) {
    return { t: t || 0, x: 4, y: 2.5, z: 5, yaw: 141, pitch: 12, roll: 0, fov: 70, tx: 0, ty: 1.2, tz: 0, ease: 'linear' };
  }

  /** Keys sorted by time (stable), with each yaw unwrapped to within 180° of the one before. */
  function prepare(keys) {
    const ks = (keys || []).map((k, i) => {
      const o = { i, ease: EASES.some((e) => e[0] === k.ease) ? k.ease : 'linear', t: Number(k.t) || 0 };
      FIELDS.forEach((f) => { o[f] = Number(k[f]); if (!Number.isFinite(o[f])) o[f] = f === 'fov' ? 70 : 0; });
      return o;
    });
    ks.sort((a, b) => a.t - b.t || a.i - b.i);
    for (let i = 1; i < ks.length; i++) {
      while (ks[i].yaw - ks[i - 1].yaw > 180) ks[i].yaw -= 360;
      while (ks[i].yaw - ks[i - 1].yaw < -180) ks[i].yaw += 360;
    }
    return ks;
  }

  function ease(kind, u) {
    switch (kind) {
      case 'smooth': return u * u * (3 - 2 * u);
      case 'in': return u * u;
      case 'out': return 1 - (1 - u) * (1 - u);
      default: return u;
    }
  }

  function spline(p0, p1, p2, p3, u) {
    const u2 = u * u, u3 = u2 * u;
    return 0.5 * (2 * p1 + (-p0 + p2) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u2 + (-p0 + 3 * p1 - 3 * p2 + p3) * u3);
  }

  function aim(s) {
    const dx = s.tx - s.x, dy = s.ty - s.y, dz = s.tz - s.z;
    if (Math.abs(dx) + Math.abs(dy) + Math.abs(dz) < 1e-9) return;
    s.yaw = Math.atan2(-dx, dz) / DEG;
    s.pitch = -Math.atan2(dy, Math.sqrt(dx * dx + dz * dz)) / DEG;
  }

  /**
   * The camera at tick t, relative to the play position: { x, y, z, yaw, pitch, roll, fov }, or null without keys.
   * [ks] is prepare(cam.keys); [lookAt] / [smooth] as in the cutscene settings.
   */
  function sample(ks, t, lookAt, smooth) {
    const n = ks.length;
    if (!n) return null;
    const out = {};
    let i = 0;
    if (n === 1 || t <= ks[0].t) {
      FIELDS.forEach((f) => { out[f] = ks[0][f]; });
    } else if (t >= ks[n - 1].t) {
      FIELDS.forEach((f) => { out[f] = ks[n - 1][f]; });
    } else {
      while (i < n - 2 && t >= ks[i + 1].t) i++;
      const a = ks[i], b = ks[i + 1];
      if (b.ease === 'cut') {
        FIELDS.forEach((f) => { out[f] = a[f]; });
      } else {
        const u = ease(b.ease, Math.max(0, Math.min(1, (t - a.t) / Math.max(1e-6, b.t - a.t))));
        // a cut breaks the spline: the keys on the far side of it don't bend this segment
        const p0 = i > 0 && a.ease !== 'cut' ? ks[i - 1] : a;
        const p3 = i + 2 < n && ks[i + 2].ease !== 'cut' ? ks[i + 2] : b;
        FIELDS.forEach((f) => { out[f] = smooth ? spline(p0[f], a[f], b[f], p3[f], u) : a[f] + (b[f] - a[f]) * u; });
      }
    }
    if (lookAt) aim(out);
    out.fov = Math.max(5, Math.min(170, out.fov));
    return { x: out.x, y: out.y, z: out.z, yaw: out.yaw, pitch: Math.max(-90, Math.min(90, out.pitch)), roll: out.roll, fov: out.fov };
  }

  /** Turns a shot by the yaw the cutscene was played with (round the play position), like the game does. */
  function turn(shot, yaw) {
    if (!shot || !yaw) return shot;
    const c = Math.cos(yaw * DEG), s = Math.sin(yaw * DEG);
    return Object.assign({}, shot, { x: shot.x * c - shot.z * s, z: shot.x * s + shot.z * c, yaw: shot.yaw + yaw });
  }

  /** Unit look vector of a yaw / pitch (Minecraft: yaw 0 looks +z, positive pitch looks down). */
  function dir(yaw, pitch) {
    const yr = yaw * DEG, pr = pitch * DEG;
    return [-Math.sin(yr) * Math.cos(pr), -Math.sin(pr), Math.cos(yr) * Math.cos(pr)];
  }

  VFX.camera = { EASES, FIELDS, newKey, prepare, sample, turn, dir };
})(typeof window !== 'undefined' ? window : globalThis);
