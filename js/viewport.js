/*
 * VFX Studio - the 3D preview. Plain WebGL: a ground with a block grid, a stand-in for the entity, and the effect's
 * two passes drawn like the game does (blend pass, then additive pass; depth-tested, no depth writes, no culling).
 * Coordinates are Minecraft's: y up, 1 unit = 1 block, yaw 0 faces +Z (south).
 */
(function (root) {
  'use strict';
  const VFX = root.VFX || (root.VFX = {});
  const DEG = Math.PI / 180;

  const BACKGROUNDS = {
    night: { sky: [0.035, 0.045, 0.08], horizon: [0.07, 0.08, 0.13], ground: [0.075, 0.085, 0.11], grid: 0.07, label: 'Night' },
    dusk: { sky: [0.12, 0.09, 0.17], horizon: [0.42, 0.24, 0.22], ground: [0.13, 0.11, 0.12], grid: 0.07, label: 'Dusk' },
    day: { sky: [0.47, 0.64, 0.86], horizon: [0.75, 0.84, 0.93], ground: [0.36, 0.46, 0.25], grid: 0.10, label: 'Day (worst case for light effects)' },
    cave: { sky: [0.01, 0.01, 0.012], horizon: [0.02, 0.02, 0.025], ground: [0.16, 0.16, 0.17], grid: 0.06, label: 'Cave' },
    nether: { sky: [0.16, 0.03, 0.02], horizon: [0.35, 0.09, 0.04], ground: [0.27, 0.1, 0.09], grid: 0.07, label: 'Nether' },
    end: { sky: [0.06, 0.04, 0.09], horizon: [0.1, 0.08, 0.13], ground: [0.55, 0.55, 0.42], grid: 0.08, label: 'The End' },
    custom: { sky: [0.1, 0.1, 0.15], horizon: [0.2, 0.2, 0.25], ground: [0.12, 0.12, 0.14], grid: 0.07, label: 'Custom colour…' },
  };

  // ---- tiny matrix helpers (column-major, like GL) ----
  function perspective(fovy, aspect, near, far) {
    const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
    return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]);
  }
  function lookAt(eye, target, up) {
    let zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2];
    let l = Math.hypot(zx, zy, zz); zx /= l; zy /= l; zz /= l;
    let xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx;
    l = Math.hypot(xx, xy, xz); xx /= l; xy /= l; xz /= l;
    const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
    return new Float32Array([xx, yx, zx, 0, xy, yy, zy, 0, xz, yz, zz, 0,
      -(xx * eye[0] + xy * eye[1] + xz * eye[2]), -(yx * eye[0] + yy * eye[1] + yz * eye[2]), -(zx * eye[0] + zy * eye[1] + zz * eye[2]), 1]);
  }
  function translation(x, y, z) {
    return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]);
  }
  /** The custom sky from one colour: darker overhead, lighter at the horizon, ground in between. */
  function customBg(hex) {
    const v = parseInt(String(hex || '#203048').replace('#', ''), 16) || 0;
    const c = [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
    const lum = 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
    return {
      sky: c.map((x) => x * 0.55), horizon: c.map((x) => Math.min(1, x * 1.05 + 0.04)), ground: c.map((x) => x * 0.6 + 0.05),
      grid: lum > 0.5 ? 0.1 : 0.07, label: 'Custom',
    };
  }
  function mul(a, b) {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) {
      for (let r = 0; r < 4; r++) {
        o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
      }
    }
    return o;
  }

  const VS = `attribute vec3 aPos; attribute vec4 aCol; uniform mat4 uMVP; varying vec4 vCol;
    void main() { vCol = aCol; gl_Position = uMVP * vec4(aPos, 1.0); }`;
  const FS = `precision mediump float; varying vec4 vCol; void main() { gl_FragColor = vCol; }`;
  const SKY_VS = `attribute vec2 aPos; varying float vY; void main() { vY = aPos.y; gl_Position = vec4(aPos, 0.9999, 1.0); }`;
  const SKY_FS = `precision mediump float; varying float vY; uniform vec3 uSky; uniform vec3 uHorizon;
    void main() { float k = smoothstep(-0.2, 0.9, vY); gl_FragColor = vec4(mix(uHorizon, uSky, k), 1.0); }`;

  // model layers drawn with their texture: texture × colour, cut out under 0.1 alpha (position_tex_color in game)
  const TEX_VS = `attribute vec3 aPos; attribute vec4 aCol; attribute vec2 aUv; uniform mat4 uMVP; varying vec4 vCol; varying vec2 vUv;
    void main() { vCol = aCol; vUv = aUv; gl_Position = uMVP * vec4(aPos, 1.0); }`;
  const TEX_FS = `precision mediump float; varying vec4 vCol; varying vec2 vUv; uniform sampler2D uTex;
    void main() { vec4 c = texture2D(uTex, vUv) * vCol; if (c.a < 0.1) discard; gl_FragColor = c; }`;

  const POST_VS = `attribute vec2 aPos; varying vec2 texCoord; void main() { texCoord = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }`;
  const POST_FS = `
    precision highp float;

    uniform sampler2D DiffuseSampler;
    uniform vec2 OutSize;
    uniform float Time;
    uniform float Grey;
    uniform float Invert;
    uniform float Impact;
    uniform float Lines;
    uniform float Zoom;
    uniform float Warp;
    uniform float Shock;
    uniform float ShockAmt;
    uniform float Chroma;
    uniform float Cracks;
    uniform float CenterX;
    uniform float CenterY;

    varying vec2 texCoord;

    const vec3 LUMA = vec3(0.299, 0.587, 0.114);

    float hash1(float n) {
        return fract(sin(n * 127.1 + 11.3) * 43758.5453);
    }

    vec2 hash2(vec2 p) {
        return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5453);
    }

    vec3 split(vec2 uv, vec2 off) {
        return vec3(texture2D(DiffuseSampler, uv + off).r, texture2D(DiffuseSampler, uv).g, texture2D(DiffuseSampler, uv - off).b);
    }

    void main() {
        float aspect = OutSize.x / OutSize.y;
        vec2 center = vec2(CenterX, CenterY);
        vec2 uv = texCoord;
        vec2 d = (uv - center) * vec2(aspect, 1.0);
        float r = length(d);
        vec2 dir = r > 0.0001 ? d / r : vec2(0.0, 1.0);
        vec2 back = dir / vec2(aspect, 1.0);

        if (Warp > 0.0) {
            uv += Warp * 0.012 * vec2(sin(uv.y * 23.0 + Time * 0.31) + sin(uv.y * 7.0 - Time * 0.17),
                    cos(uv.x * 19.0 + Time * 0.27) + sin(uv.x * 5.0 + Time * 0.13));
        }

        if (ShockAmt > 0.0) {
            float k = (r - Shock) / 0.07;
            uv -= back * ShockAmt * 0.06 * k * exp(-k * k);
        }

        float crack = 0.0;
        if (Cracks > 0.0) {
            float spread = Cracks * 1.8;
            vec2 p = d * 2.8;
            vec2 cell = floor(p);
            float f1 = 9.0;
            float f2 = 9.0;
            vec2 near = cell;
            for (int y = -1; y <= 1; y++) {
                for (int x = -1; x <= 1; x++) {
                    vec2 c = cell + vec2(float(x), float(y));
                    vec2 q = c + hash2(c);
                    float dist = length(p - q);
                    if (dist < f1) {
                        f2 = f1;
                        f1 = dist;
                        near = c;
                    } else if (dist < f2) {
                        f2 = dist;
                    }
                }
            }
            float reach = 1.0 - smoothstep(spread - 0.3, spread, r);
            crack = (1.0 - smoothstep(0.0, 0.03, f2 - f1)) * reach;
            uv += (hash2(near + 7.0) - 0.5) * 0.025 * min(Cracks, 1.0) * reach;
        }

        vec3 col;
        vec2 off = back * Chroma * 0.01 * (0.3 + r);
        if (Zoom > 0.0) {
            vec3 sum = vec3(0.0);
            for (int i = 0; i < 12; i++) {
                float s = float(i) / 11.0;
                sum += split(mix(uv, center, s * min(Zoom, 2.0) * 0.2), off);
            }
            col = sum / 12.0;
        } else {
            col = split(uv, off);
        }

        col = mix(col, vec3(dot(col, LUMA)), clamp(Grey, 0.0, 1.0));

        if (Impact > 0.0) {
            float grain = hash1(dot(floor(texCoord * OutSize / 2.0), vec2(1.0, 157.0)) + floor(Time * 0.5) * 13.0);
            float lit = smoothstep(0.36, 0.44, dot(col, LUMA) + (grain - 0.5) * 0.08);
            col = mix(col, vec3(lit), clamp(Impact, 0.0, 1.0));
        }

        if (Lines > 0.0) {
            float a = atan(d.y, d.x) / 6.2831853 + 0.5;
            float bins = 150.0;
            float id = floor(a * bins);
            float frame = floor(Time * 0.5);
            float h = hash1(id * 1.7 + frame * 31.0);
            float inner = 0.2 + 0.35 * hash1(id * 3.1 + frame * 5.0);
            float width = (0.1 + 0.4 * hash1(id + frame * 7.0)) * smoothstep(inner, inner + 0.5, r);
            float line = step(1.0 - clamp(Lines, 0.0, 1.0) * 0.55, h) * (1.0 - smoothstep(width * 0.5, width * 0.5 + 0.08, abs(fract(a * bins) - 0.5)));
            line *= smoothstep(inner, inner + 0.12, r);
            col = mix(col, vec3(dot(col, LUMA) > 0.5 ? 0.0 : 1.0), line * min(Lines, 1.0));
        }

        if (crack > 0.0) {
            col = mix(col, vec3(dot(col, LUMA) > 0.6 ? 0.05 : 1.0), crack * 0.85);
        }

        col = mix(col, 1.0 - col, clamp(Invert, 0.0, 1.0));
        gl_FragColor = vec4(col, 1.0);
    }
  `;
  const POST_UNIFORMS = ['Grey', 'Invert', 'Impact', 'Lines', 'Zoom', 'Warp', 'Shock', 'ShockAmt', 'Chroma', 'Cracks'];

  class Viewport {
    constructor(canvas) {
      this.el = canvas;
      const gl = canvas.getContext('webgl', { antialias: true, alpha: false, preserveDrawingBuffer: true });
      if (!gl) throw new Error('WebGL is not available in this browser');
      this.gl = gl;
      this.prog = program(gl, VS, FS);
      this.skyProg = program(gl, SKY_VS, SKY_FS);
      this.aPos = gl.getAttribLocation(this.prog, 'aPos');
      this.aCol = gl.getAttribLocation(this.prog, 'aCol');
      this.uMVP = gl.getUniformLocation(this.prog, 'uMVP');
      this.texProg = program(gl, TEX_VS, TEX_FS);
      this.tPos = gl.getAttribLocation(this.texProg, 'aPos');
      this.tCol = gl.getAttribLocation(this.texProg, 'aCol');
      this.tUv = gl.getAttribLocation(this.texProg, 'aUv');
      this.tMVP = gl.getUniformLocation(this.texProg, 'uMVP');
      // textures of model layers by data URL; [texSource](name) gives a model's PNG data URL (set by the studio)
      this.textures = new Map();
      this.texSource = null;
      this.buf = gl.createBuffer();
      this.skyBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.skyBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1]), gl.STATIC_DRAW);

      // orbit camera
      this.target = [0, 1.2, 0];
      this.yaw = 35; // degrees round the target
      this.pitch = 22;
      this.dist = 9;
      this.fov = 70;

      // scene
      this.scene = { entity: true, yaw: 0, pitch: 0, height: 1.8, end: null, bg: 'night', grid: true, ground: true, sky: '#203048', offset: [0, 0, 0] };
      // first person: the camera sits at fpEye looking along fpDir (both set by the studio every frame)
      this.fp = false;
      this.fpEye = [0, 1.62, 0];
      this.fpDir = [0, 0, 1];
      this.shake = 0;
      this.roll = 0;
      this.post = null;
      this.postProg = null;
      this.postTarget = null;
      // cutscene camera: { eye, dir, roll, fov } while looking through it (set by the studio every frame)
      this.cine = null;
      this.onLeaveCine = null;
      // camera path lines (Float32Array of LINES), drawn when not looking through the cutscene camera
      this.pathLines = null;
      this.scratch = new Float32Array(7 * 6 * 2048);
      this.installControls();
    }

    resetCamera() {
      this.fp = false;
      this.target = [0, 1.2, 0]; this.yaw = 35; this.pitch = 22; this.dist = 9;
    }

    /** Orbit presets round a point: 'front' / 'back' / 'side' / 'top' relative to an entity facing [facing] degrees. */
    preset(name, facing, center) {
      this.fp = false;
      const f = facing || 0;
      if (center) this.target = center.slice();
      // yaw here is the camera's angle round the target; the entity faces -sin/cos of its yaw
      if (name === 'front') { this.yaw = -f; this.pitch = 8; }
      if (name === 'back') { this.yaw = 180 - f; this.pitch = 14; }
      if (name === 'side') { this.yaw = -90 - f; this.pitch = 6; }
      if (name === 'top') { this.yaw = -f; this.pitch = 89; }
    }

    /** Camera position in world space (the scene's origin). */
    eye() {
      if (this.cine) return this.cine.eye.slice();
      if (this.fp) return this.fpEye.slice();
      const cp = Math.cos(this.pitch * DEG), sp = Math.sin(this.pitch * DEG);
      return [this.target[0] + Math.sin(this.yaw * DEG) * cp * this.dist, this.target[1] + sp * this.dist,
        this.target[2] + Math.cos(this.yaw * DEG) * cp * this.dist];
    }

    installControls() {
      const el = this.el;
      let drag = null;
      el.addEventListener('contextmenu', (ev) => ev.preventDefault());
      el.addEventListener('pointerdown', (ev) => {
        el.setPointerCapture(ev.pointerId);
        if (this.cine) {
          // leave the cutscene camera where it is: orbit round a point just ahead of it
          const e = this.cine.eye, d = this.cine.dir;
          this.cine = null;
          this.fp = false;
          this.dist = 4;
          this.target = [e[0] + d[0] * 4, e[1] + d[1] * 4, e[2] + d[2] * 4];
          this.yaw = Math.atan2(-d[0], -d[2]) / DEG;
          this.pitch = Math.asin(Math.max(-1, Math.min(1, -d[1]))) / DEG;
          if (this.onLeaveCine) this.onLeaveCine();
        } else if (this.fp) {
          // leave first person where it was: orbit round a point just ahead of the eye
          const e = this.fpEye, d = this.fpDir;
          this.fp = false;
          this.dist = 4;
          this.target = [e[0] + d[0] * 4, e[1] + d[1] * 4, e[2] + d[2] * 4];
          this.yaw = Math.atan2(-d[0], -d[2]) / DEG;
          this.pitch = Math.asin(Math.max(-1, Math.min(1, -d[1]))) / DEG;
        }
        drag = { x: ev.clientX, y: ev.clientY, pan: ev.button === 2 || ev.button === 1 || ev.shiftKey };
      });
      el.addEventListener('pointermove', (ev) => {
        if (!drag) return;
        const dx = ev.clientX - drag.x, dy = ev.clientY - drag.y;
        drag.x = ev.clientX; drag.y = ev.clientY;
        if (drag.pan) {
          const k = this.dist * 0.0018;
          const cy = Math.cos(this.yaw * DEG), sy = Math.sin(this.yaw * DEG);
          this.target[0] -= cy * dx * k;
          this.target[2] += sy * dx * k;
          this.target[1] += dy * k;
        } else {
          this.yaw -= dx * 0.4;
          this.pitch = Math.max(-80, Math.min(89, this.pitch + dy * 0.4));
        }
      });
      const end = () => { drag = null; };
      el.addEventListener('pointerup', end);
      el.addEventListener('pointercancel', end);
      el.addEventListener('wheel', (ev) => {
        ev.preventDefault();
        if (this.cine) return;
        this.fp = false;
        this.dist = Math.max(1.5, Math.min(120, this.dist * Math.exp(ev.deltaY * 0.001)));
      }, { passive: false });
      el.addEventListener('dblclick', () => { if (!this.cine) this.resetCamera(); });
    }

    /** Frames a sphere of the given radius round a height. */
    frameRadius(r, y) {
      this.target = [0, y == null ? Math.min(r * 0.4, 3) : y, 0];
      this.dist = Math.max(4, r * 2.4);
    }

    resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.round(this.el.clientWidth * dpr)), h = Math.max(1, Math.round(this.el.clientHeight * dpr));
      if (this.el.width !== w || this.el.height !== h) { this.el.width = w; this.el.height = h; }
    }

    /** Draws one frame. [buffers] is the effect canvas's {blend, add, blendX, addX}; [origin] where the effect sits. */
    render(buffers, origin) {
      const gl = this.gl;
      this.resize();
      const post = this.post && this.postReady() ? this.post : null;
      gl.bindFramebuffer(gl.FRAMEBUFFER, post ? this.postTarget.fb : null);
      gl.viewport(0, 0, this.el.width, this.el.height);
      const bg = this.scene.bg === 'custom' ? customBg(this.scene.sky) : (BACKGROUNDS[this.scene.bg] || BACKGROUNDS.night);

      // sky
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      gl.depthMask(true);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.useProgram(this.skyProg);
      gl.uniform3fv(gl.getUniformLocation(this.skyProg, 'uSky'), bg.sky);
      gl.uniform3fv(gl.getUniformLocation(this.skyProg, 'uHorizon'), bg.horizon);
      const sp = gl.getAttribLocation(this.skyProg, 'aPos');
      gl.bindBuffer(gl.ARRAY_BUFFER, this.skyBuf);
      gl.enableVertexAttribArray(sp);
      gl.vertexAttribPointer(sp, 2, gl.FLOAT, false, 8, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      gl.disableVertexAttribArray(sp);

      const aspect = this.el.width / this.el.height;
      // camera shake (as VfxScreenFx does in game): small yaw / pitch / roll wobble
      const cine = this.cine;
      const fwd = cine ? cine.dir : this.fpDir;
      let eye = this.eye(), target = cine || this.fp ? [eye[0] + fwd[0], eye[1] + fwd[1], eye[2] + fwd[2]] : this.target;
      let up = [0, 1, 0];
      if (cine && cine.roll) {
        // as Camera.setRotation in game: positive roll leans the camera's up toward its right
        const d = cine.dir, yr = (cine.yaw || 0) * DEG, r = cine.roll * DEG;
        const R = [-Math.cos(yr), 0, -Math.sin(yr)];
        const U = [R[1] * d[2] - R[2] * d[1], R[2] * d[0] - R[0] * d[2], R[0] * d[1] - R[1] * d[0]];
        const c = Math.cos(r), sn = Math.sin(r);
        up = [U[0] * c + R[0] * sn, U[1] * c + R[1] * sn, U[2] * c + R[2] * sn];
      }
      if (this.shake > 0.01) {
        const time = performance.now() / 50, k = Math.min(this.shake, 20) * DEG;
        const dp = k * (Math.sin(time * 1.9) * 0.6 + Math.sin(time * 3.7 + 1.3) * 0.4);
        const dy = k * (Math.sin(time * 2.3 + 1) * 0.5 + Math.sin(time * 4.1) * 0.3);
        // (+x is the camera's left here, so a cutscene roll leans the other way)
        const dr = k * Math.sin(time * 1.3 + 2) * 0.6 - (cine ? (cine.roll || 0) * DEG : 0);
        let fx = target[0] - eye[0], fy = target[1] - eye[1], fz = target[2] - eye[2];
        const len = Math.hypot(fx, fy, fz) || 1;
        let yawA = Math.atan2(fx, fz) + dy, pit = Math.asin(Math.max(-1, Math.min(1, fy / len))) - dp;
        pit = Math.max(-1.5, Math.min(1.5, pit));
        fx = Math.sin(yawA) * Math.cos(pit); fy = Math.sin(pit); fz = Math.cos(yawA) * Math.cos(pit);
        target = [eye[0] + fx * len, eye[1] + fy * len, eye[2] + fz * len];
        const rx = Math.cos(yawA), rz = -Math.sin(yawA);
        up = [Math.sin(dr) * rx, Math.cos(dr), Math.sin(dr) * rz];
      }
      const mvp = mul(perspective((cine ? cine.fov : this.fov) * DEG, aspect, 0.05, 400), lookAt(eye, target, up));
      gl.useProgram(this.prog);
      gl.uniformMatrix4fv(this.uMVP, false, mvp);
      gl.enableVertexAttribArray(this.aPos);
      gl.enableVertexAttribArray(this.aCol);
      gl.disable(gl.CULL_FACE);

      // opaque world
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.depthMask(true);
      if (this.scene.ground !== false) this.drawTris(groundTris(bg));
      if (this.scene.entity && !this.fp) this.drawTris(entityTris(this.scene));

      // grid and markers
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      if (this.scene.grid) this.drawLines(gridLines(bg));
      if (this.scene.end) this.drawLines(endMarker(this.scene.end));
      if (this.pathLines && !cine) this.drawLines(this.pathLines);

      // the effect: blend pass, then additive pass, then both again over everything (as VfxEffect does)
      if (buffers) {
        const o = origin || [0, 0, 0];
        if (o[0] || o[1] || o[2]) gl.uniformMatrix4fv(this.uMVP, false, mul(mvp, translation(o[0], o[1], o[2])));
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        this.drawBuffer(buffers.blend, gl.TRIANGLES);
        if (buffers.tex) this.drawTextured(buffers.tex, o[0] || o[1] || o[2] ? mul(mvp, translation(o[0], o[1], o[2])) : mvp);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
        this.drawBuffer(buffers.add, gl.TRIANGLES);
        if ((buffers.blendX && buffers.blendX.length) || (buffers.addX && buffers.addX.length)) {
          gl.disable(gl.DEPTH_TEST);
          gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
          this.drawBuffer(buffers.blendX, gl.TRIANGLES);
          gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
          this.drawBuffer(buffers.addX, gl.TRIANGLES);
          gl.enable(gl.DEPTH_TEST);
        }
      }
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      if (post) this.drawPost(post, mvp, origin || [0, 0, 0]);
    }

    postReady() {
      const gl = this.gl;
      if (this.postProg === false) return false;
      if (!this.postProg) {
        try { this.postProg = program(gl, POST_VS, POST_FS); } catch (err) { console.error(err); this.postProg = false; return false; }
      }
      const w = this.el.width, h = this.el.height;
      let t = this.postTarget;
      if (!t) {
        t = this.postTarget = { fb: gl.createFramebuffer(), tex: gl.createTexture(), depth: gl.createRenderbuffer(), w: 0, h: 0 };
      }
      if (t.w !== w || t.h !== h) {
        gl.bindTexture(gl.TEXTURE_2D, t.tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.bindRenderbuffer(gl.RENDERBUFFER, t.depth);
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, w, h);
        gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.tex, 0);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, t.depth);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        t.w = w; t.h = h;
      }
      return true;
    }

    drawPost(post, mvp, o) {
      const gl = this.gl, p = this.postProg;
      gl.disableVertexAttribArray(this.aCol);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, this.el.width, this.el.height);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      gl.useProgram(p);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.postTarget.tex);
      gl.uniform1i(gl.getUniformLocation(p, 'DiffuseSampler'), 0);
      gl.uniform2f(gl.getUniformLocation(p, 'OutSize'), this.el.width, this.el.height);
      gl.uniform1f(gl.getUniformLocation(p, 'Time'), post.time || 0);
      POST_UNIFORMS.forEach((name, i) => gl.uniform1f(gl.getUniformLocation(p, name), post.v[i] || 0));
      let cx = 0.5, cy = 0.5;
      if (post.at) {
        const x = mvp[0] * o[0] + mvp[4] * o[1] + mvp[8] * o[2] + mvp[12];
        const y = mvp[1] * o[0] + mvp[5] * o[1] + mvp[9] * o[2] + mvp[13];
        const w = mvp[3] * o[0] + mvp[7] * o[1] + mvp[11] * o[2] + mvp[15];
        if (w > 0.01) {
          cx = Math.max(-0.5, Math.min(1.5, x / w * 0.5 + 0.5));
          cy = Math.max(-0.5, Math.min(1.5, y / w * 0.5 + 0.5));
        }
      }
      gl.uniform1f(gl.getUniformLocation(p, 'CenterX'), cx);
      gl.uniform1f(gl.getUniformLocation(p, 'CenterY'), cy);
      const ap = gl.getAttribLocation(p, 'aPos');
      gl.bindBuffer(gl.ARRAY_BUFFER, this.skyBuf);
      gl.enableVertexAttribArray(ap);
      gl.vertexAttribPointer(ap, 2, gl.FLOAT, false, 8, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      gl.disableVertexAttribArray(ap);
      gl.bindTexture(gl.TEXTURE_2D, null);
    }

    drawBuffer(tb, mode) {
      if (!tb || tb.length === 0) return;
      const gl = this.gl;
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
      gl.bufferData(gl.ARRAY_BUFFER, tb.data.subarray(0, tb.length), gl.STREAM_DRAW);
      gl.vertexAttribPointer(this.aPos, 3, gl.FLOAT, false, 28, 0);
      gl.vertexAttribPointer(this.aCol, 4, gl.FLOAT, false, 28, 12);
      gl.drawArrays(mode, 0, tb.length / 7);
    }
    /** The textured model passes, between the blend and the additive pass as in game: solid ones write depth. */
    drawTextured(tex, mvp) {
      const gl = this.gl;
      const keys = Object.keys(tex).filter((k) => tex[k].length);
      if (!keys.length) return;
      gl.disableVertexAttribArray(this.aPos);
      gl.disableVertexAttribArray(this.aCol);
      gl.useProgram(this.texProg);
      gl.uniformMatrix4fv(this.tMVP, false, mvp);
      gl.uniform1i(gl.getUniformLocation(this.texProg, 'uTex'), 0);
      gl.enableVertexAttribArray(this.tPos);
      gl.enableVertexAttribArray(this.tCol);
      gl.enableVertexAttribArray(this.tUv);
      gl.activeTexture(gl.TEXTURE0);
      keys.sort((a, b) => a.endsWith('+') - b.endsWith('+')).forEach((k) => {
        const add = k.endsWith('+');
        const t = this.texture(add ? k.slice(0, -1) : k);
        if (!t) return;
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.depthMask(!add);
        gl.blendFunc(gl.SRC_ALPHA, add ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
        const tb = tex[k];
        gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
        gl.bufferData(gl.ARRAY_BUFFER, tb.data.subarray(0, tb.length), gl.STREAM_DRAW);
        gl.vertexAttribPointer(this.tPos, 3, gl.FLOAT, false, 36, 0);
        gl.vertexAttribPointer(this.tCol, 4, gl.FLOAT, false, 36, 12);
        gl.vertexAttribPointer(this.tUv, 2, gl.FLOAT, false, 36, 28);
        gl.drawArrays(gl.TRIANGLES, 0, tb.length / 9);
      });
      gl.depthMask(false);
      gl.disableVertexAttribArray(this.tPos);
      gl.disableVertexAttribArray(this.tCol);
      gl.disableVertexAttribArray(this.tUv);
      gl.useProgram(this.prog);
      gl.enableVertexAttribArray(this.aPos);
      gl.enableVertexAttribArray(this.aCol);
    }

    /** The GL texture of a model's PNG (loads it on first use; null until it is ready). */
    texture(name) {
      const url = this.texSource ? this.texSource(name) : null;
      if (!url) return null;
      let entry = this.textures.get(url);
      if (!entry) {
        entry = { tex: null };
        this.textures.set(url, entry);
        const img = new Image();
        img.onload = () => {
          const gl = this.gl, t = gl.createTexture();
          gl.bindTexture(gl.TEXTURE_2D, t);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
          // pixel art, as in game; WebGL 1 only repeats power-of-two textures
          const pot = (n) => (n & (n - 1)) === 0;
          const wrap = pot(img.width) && pot(img.height) ? gl.REPEAT : gl.CLAMP_TO_EDGE;
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
          entry.tex = t;
        };
        img.src = url;
      }
      return entry.tex;
    }

    drawTris(arr) { this.drawBuffer({ data: arr, length: arr.length }, this.gl.TRIANGLES); }
    drawLines(arr) { this.drawBuffer({ data: arr, length: arr.length }, this.gl.LINES); }

    /** PNG of the last frame. */
    snapshot() { return this.el.toDataURL('image/png'); }
  }

  function program(gl, vs, fs) {
    const p = gl.createProgram();
    [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]].forEach(([type, src]) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    });
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    return p;
  }

  // ---- scene geometry ----
  const GROUND = 24; // half size in blocks

  let groundCache = null, groundKey = '';
  function groundTris(bg) {
    const key = bg.ground.join();
    if (groundCache && groundKey === key) return groundCache;
    const out = [];
    const [r, g, b] = bg.ground;
    for (let x = -GROUND; x < GROUND; x++) {
      for (let z = -GROUND; z < GROUND; z++) {
        const k = ((x + z) & 1) ? 1 : 0.92;
        const d = Math.hypot(x + 0.5, z + 0.5) / GROUND;
        const fade = 1 - Math.min(1, d) * 0.5;
        const c = [r * k * fade, g * k * fade, b * k * fade, 1];
        quad(out, [x, 0, z], [x + 1, 0, z], [x + 1, 0, z + 1], [x, 0, z + 1], c);
      }
    }
    groundCache = new Float32Array(out);
    groundKey = key;
    return groundCache;
  }

  let gridCache = null, gridKey = -1;
  function gridLines(bg) {
    if (gridCache && gridKey === bg.grid) return gridCache;
    const out = [];
    const y = 0.003;
    for (let i = -GROUND; i <= GROUND; i++) {
      const a = i === 0 ? bg.grid * 3 : (i % 8 === 0 ? bg.grid * 1.8 : bg.grid);
      const c = i === 0 ? [1, 1, 1, a] : [1, 1, 1, a];
      line(out, [i, y, -GROUND], [i, y, GROUND], i === 0 ? [0.5, 0.7, 1, a] : c);
      line(out, [-GROUND, y, i], [GROUND, y, i], i === 0 ? [1, 0.55, 0.5, a] : c);
    }
    gridCache = new Float32Array(out);
    gridKey = bg.grid;
    return gridCache;
  }

  function endMarker(end) {
    const out = [];
    const [x, y, z] = end;
    const s = 0.3, c = [1, 0.8, 0.3, 0.9];
    line(out, [x - s, y, z], [x + s, y, z], c);
    line(out, [x, y - s, z], [x, y + s, z], c);
    line(out, [x, y, z - s], [x, y, z + s], c);
    line(out, [x, 0.01, z], [x, y, z], [1, 0.8, 0.3, 0.3]);
    line(out, [0, 0.01, 0], [x, 0.01, z], [1, 0.8, 0.3, 0.25]);
    line(out, [0, 0, 0], [x, y, z], [1, 0.8, 0.3, 0.35]);
    return new Float32Array(out);
  }

  /** A blocky stand-in (player proportions, scaled to the entity height), turned to yaw, head pitched. */
  function entityTris(sc) {
    const out = [];
    const k = sc.height / 32; // model is 32 px tall
    const yr = sc.yaw * DEG;
    const fx = -Math.sin(yr), fz = Math.cos(yr); // forward
    const rx = -fz, rz = fx; // right
    const o = sc.offset || [0, 0, 0];
    const toWorld = (px, py, pz) => [(rx * px + fx * pz) * k + o[0], py * k + o[1], (rz * px + fz * pz) * k + o[2]];
    const shirt = [0.27, 0.36, 0.5], skin = [0.78, 0.62, 0.48], pants = [0.2, 0.22, 0.3], dark = [0.1, 0.1, 0.12];
    const box = (x0, y0, z0, x1, y1, z1, col, xf) => {
      const P = (x, y, z) => (xf ? xf(x, y, z) : toWorld(x, y, z));
      const v = [P(x0, y0, z0), P(x1, y0, z0), P(x1, y0, z1), P(x0, y0, z1), P(x0, y1, z0), P(x1, y1, z0), P(x1, y1, z1), P(x0, y1, z1)];
      const sh = (m) => [col[0] * m, col[1] * m, col[2] * m, 1];
      quad(out, v[4], v[5], v[6], v[7], sh(1.0)); // top
      quad(out, v[0], v[1], v[2], v[3], sh(0.45)); // bottom
      quad(out, v[3], v[2], v[6], v[7], sh(0.85)); // front (+z = forward)
      quad(out, v[0], v[1], v[5], v[4], sh(0.6)); // back
      quad(out, v[0], v[3], v[7], v[4], sh(0.72)); // right side
      quad(out, v[1], v[2], v[6], v[5], sh(0.72)); // left side
    };
    box(-4, 0, -2, 0, 12, 2, pants);
    box(0, 0, -2, 4, 12, 2, pants);
    box(-4, 12, -2, 4, 24, 2, shirt);
    box(-8, 12, -2, -4, 24, 2, shirt);
    box(4, 12, -2, 8, 24, 2, shirt);
    // head pitched round the neck (positive pitch looks down, like Minecraft)
    const pr = sc.pitch * DEG, cp = Math.cos(pr), spp = Math.sin(pr);
    const headXf = (x, y, z) => {
      const hy = y - 24;
      const ny = hy * cp - z * spp, nz = hy * spp + z * cp;
      return toWorld(x, 24 + ny, nz);
    };
    box(-4, 24, -4, 4, 32, 4, skin, headXf);
    box(-3, 27.5, 4, -1, 28.5, 4.15, dark, headXf);
    box(1, 27.5, 4, 3, 28.5, 4.15, dark, headXf);
    return new Float32Array(out);
  }

  function quad(out, a, b, c, d, col) {
    [a, b, c, a, c, d].forEach((p) => out.push(p[0], p[1], p[2], col[0], col[1], col[2], col[3]));
  }
  function line(out, a, b, col) {
    out.push(a[0], a[1], a[2], col[0], col[1], col[2], col[3], b[0], b[1], b[2], col[0], col[1], col[2], col[3]);
  }

  VFX.Viewport = Viewport;
  VFX.BACKGROUNDS = BACKGROUNDS;
})(typeof window !== 'undefined' ? window : globalThis);
