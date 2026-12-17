/*
 * VFX Studio - editor tools: timeline tracks, the keyframe curve editor, expression autocomplete and video recording.
 * ui.js creates them with VFX.tools(ctx), passing the editor state and the functions they need.
 */
(function () {
  'use strict';

  VFX.tools = function (ctx) {
    const { S, el, $, M, X } = ctx;

    /** A field's value as a plain number, or null if it is an expression. */
    function num(v) {
      const s = String(v == null ? '' : v).trim();
      if (s === '') return null;
      const n = Number(s);
      return Number.isFinite(n) ? n : null;
    }
    const fmt = (v) => String(Math.round(v * 1000) / 1000);

    // ------------------------------------------------------------------------------------------------------------
    // timeline tracks

    let playhead = null;

    function niceStep(end) {
      const steps = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000];
      return steps.find((s) => end / s <= 12) || 5000;
    }

    function renderTracks() {
      const box = $('tracks');
      if (!box || S.dragging) return;
      box.textContent = '';
      playhead = null;
      const e = S.effect, end = ctx.timeEnd();
      box.classList.toggle('collapsed', !S.tracksOpen);
      box.append(el('div', { class: 'trk-head' },
        el('button', {
          class: 'small', text: S.tracksOpen ? 'Tracks ▾' : 'Tracks ▸',
          onclick: () => { S.tracksOpen = !S.tracksOpen; ctx.savePrefs(); renderTracks(); },
        }),
        S.tracksOpen ? el('span', { class: 'trk-hint', text: 'Drag a bar to move a layer in time, its edges to trim it. Click a lane to jump there.' }) : null));
      if (!S.tracksOpen) return;

      const body = el('div', { class: 'trk-body' });
      // ruler
      const ruler = el('div', { class: 'trk-lane trk-ruler' });
      const step = niceStep(end);
      for (let k = 0; k <= end + 1e-6; k += step) {
        ruler.append(el('span', { class: 'trk-tick', style: `left:${(k / end) * 100}%`, text: String(k) }));
      }
      if (!e.infinite) ruler.append(el('span', { class: 'trk-end', style: 'left:100%', title: 'end of the effect' }));
      body.append(el('div', { class: 'trk-row' }, el('div', { class: 'trk-label dim', text: 'ticks' }), ruler));

      // sounds
      if (e.sounds.length) {
        const lane = el('div', { class: 'trk-lane' });
        e.sounds.forEach((snd, idx) => {
          const tick = num(snd.tick), every = num(snd.every);
          const at = [];
          if (tick !== null) {
            at.push(tick);
            if (every && every > 0) for (let k = tick + every; k <= end && at.length < 60; k += every) at.push(k);
          }
          at.forEach((tk, j) => {
            const mk = el('span', {
              class: 'trk-sound' + (j ? ' rep' : ''), style: `left:${(tk / end) * 100}%`, text: '♪',
              title: `${snd.id} at t ${fmt(tk)}${j ? ' (repeat)' : ' - drag to move, click to edit'}`,
            });
            if (!j) dragMarker(mk, lane, end, tick, (v) => { snd.tick = String(v); }, () => ctx.focusSound(idx));
            lane.append(mk);
          });
          if (tick === null) lane.append(el('span', { class: 'trk-note', text: `♪ ${snd.id}: tick is an expression` }));
        });
        laneScrub(lane, end);
        body.append(el('div', { class: 'trk-row' }, el('div', { class: 'trk-label', text: '♪ Sounds', onclick: () => ctx.focusSound(0) }), lane));
      }

      // screen text: bars like captions
      if (e.texts.length) {
        const lane = el('div', { class: 'trk-lane' });
        e.texts.forEach((tx, idx) => {
          const tick = num(tx.tick), len = num(tx.len);
          const focus = () => ctx.focusRow('effect', 'texts', `[data-text="${idx}"]`);
          if (tick === null || len === null) {
            lane.append(el('span', { class: 'trk-note', text: `Ⓣ ${tx.title || tx.sub}: tick or length is an expression`, onclick: focus }));
            return;
          }
          const label = tx.title || tx.sub;
          const bar = el('span', { class: 'trk-cap stx', text: label, title: `"${label}" t ${fmt(tick)} for ${fmt(len)} - drag to move, click to edit` });
          bar.style.left = `${(tick / end) * 100}%`;
          bar.style.width = `${Math.max(0.4, (Math.min(len, end - tick) / end) * 100)}%`;
          dragMarker(bar, lane, end, tick, (v) => { tx.tick = String(v); }, focus);
          lane.append(bar);
        });
        laneScrub(lane, end);
        body.append(el('div', { class: 'trk-row' }, el('div', { class: 'trk-label', text: 'Ⓣ Screen text', onclick: () => ctx.focusRow('effect', 'texts', '[data-text="0"]') }), lane));
      }

      // other effects played from this one
      if (e.spawns.length) {
        const lane = el('div', { class: 'trk-lane' });
        e.spawns.forEach((sp, idx) => {
          const tick = num(sp.tick), every = num(sp.every);
          const focus = () => ctx.focusRow('effect', 'spawns', `[data-spawn="${idx}"]`);
          if (tick === null) { lane.append(el('span', { class: 'trk-note', text: `▶ ${sp.id}: tick is an expression`, onclick: focus })); return; }
          const at = [tick];
          if (every && every > 0) for (let k = tick + every; k <= end && at.length < 60; k += every) at.push(k);
          at.forEach((tk, j) => {
            const mk = el('span', {
              class: 'trk-sound spawn' + (j ? ' rep' : ''), style: `left:${(tk / end) * 100}%`, text: '▶',
              title: `effect ${sp.id} at t ${fmt(tk)}${j ? ' (repeat)' : ' - drag to move, click to edit'}`,
            });
            if (!j) dragMarker(mk, lane, end, tick, (v) => { sp.tick = String(v); }, focus);
            lane.append(mk);
          });
        });
        laneScrub(lane, end);
        body.append(el('div', { class: 'trk-row' }, el('div', { class: 'trk-label', text: '▶ Effects', onclick: () => ctx.focusRow('effect', 'spawns', '[data-spawn="0"]') }), lane));
      }

      // cutscene: camera keys and captions
      if (ctx.isCut()) {
        const cs = e.cutscene;
        const lane = el('div', { class: 'trk-lane' });
        cs.keys.forEach((k, idx) => {
          const mk = el('span', {
            class: 'trk-key' + (k.ease === 'cut' ? ' cut' : '') + (idx === S.selKey ? ' sel' : ''), style: `left:${(k.t / end) * 100}%`,
            title: `camera key at t ${fmt(k.t)} (${k.ease}) - drag to retime, click to select`,
          });
          dragMarker(mk, lane, end, k.t, (v) => { k.t = v; S.selKey = idx; }, () => ctx.selectKey(idx));
          lane.append(mk);
        });
        laneScrub(lane, end);
        body.append(el('div', { class: 'trk-row' }, el('div', { class: 'trk-label', text: '🎥 Camera', title: 'Cutscene camera keys', onclick: () => ctx.selectKey(Math.max(0, S.selKey)) }), lane));
        if (cs.captions.length) {
          const cl = el('div', { class: 'trk-lane' });
          cs.captions.forEach((c) => {
            const bar = el('span', { class: 'trk-cap', text: c.text, title: `"${c.text}" t ${fmt(c.t)} for ${fmt(c.len)} - drag to move` });
            bar.style.left = `${(c.t / end) * 100}%`;
            bar.style.width = `${Math.max(0.4, (Math.min(c.len, end - c.t) / end) * 100)}%`;
            dragMarker(bar, cl, end, c.t, (v) => { c.t = v; }, () => { S.t = c.t; S.playing = false; ctx.updatePlay(); });
            cl.append(bar);
          });
          laneScrub(cl, end);
          body.append(el('div', { class: 'trk-row' }, el('div', { class: 'trk-label', text: '❝ Captions' }), cl));
        }
        if (cs.commands.length) {
          const ml = el('div', { class: 'trk-lane' });
          cs.commands.forEach((c, idx) => {
            const focus = () => ctx.focusRow('cutscene', null, `[data-command="${idx}"]`);
            const mk = el('span', {
              class: 'trk-sound cmd', style: `left:${(c.t / end) * 100}%`, text: '⌘',
              title: `/${String(c.cmd).replace(/^\//, '')} at t ${fmt(c.t)} - drag to move, click to edit`,
            });
            dragMarker(mk, ml, end, c.t, (v) => { c.t = v; }, focus);
            ml.append(mk);
          });
          laneScrub(ml, end);
          body.append(el('div', { class: 'trk-row' }, el('div', { class: 'trk-label', text: '⌘ Commands', onclick: () => ctx.focusRow('cutscene', null, '[data-command="0"]') }), ml));
        }
      }

      // one row per layer
      e.layers.forEach((l) => {
        const def = M.TYPES[l.type];
        const lane = el('div', { class: 'trk-lane' });
        const start = num(l.tStart), blank = String(l.tLength || '').trim() === '', len = blank ? null : num(l.tLength);
        const exact = start !== null && (blank || len !== null);
        const s0 = start !== null ? Math.max(0, start) : 0;
        const s1 = blank || len === null ? end : Math.min(end, s0 + Math.max(0, len));
        const bar = el('div', {
          class: ['trk-bar', l.blend === 'blend' ? 'ink' : 'light', exact ? '' : 'expr', l.enabled ? '' : 'off', l.xray ? 'xray' : ''].join(' '),
          title: exact ? `${l.name}: t ${fmt(s0)} → ${blank ? 'end' : fmt(s1)}` : `${l.name}: start or length is an expression - edit it in the Timing section`,
        }, el('span', { class: 'trk-grip-l' }), el('span', { class: 'trk-grip' }));
        place(bar, s0, s1, end);
        const fin = num(l.tIn), fout = num(l.tOut), span = Math.max(1e-6, s1 - s0);
        if ((fin && fin > 0) || (fout && fout > 0)) {
          const a = Math.min(100, ((fin || 0) / span) * 100), b = Math.max(0, 100 - ((fout || 0) / span) * 100);
          bar.style.setProperty('--fade', `linear-gradient(90deg, rgba(0,0,0,.55) 0%, transparent ${a}%, transparent ${b}%, rgba(0,0,0,.55) 100%)`);
          bar.classList.add('faded');
        }
        if (exact) dragBar(bar, lane, l, end, s0, blank ? null : Math.max(0, len));
        else bar.addEventListener('pointerdown', (ev) => { ev.stopPropagation(); ctx.select(l.id); });
        lane.append(bar);
        laneScrub(lane, end);
        body.append(el('div', { class: 'trk-row' + (l.id === S.sel ? ' sel' : '') },
          el('div', { class: 'trk-label', title: def.label, onclick: () => ctx.select(l.id) }, el('span', { class: 'licon', text: def.icon }), ' ', l.name || def.label),
          lane));
      });
      if (!e.layers.length) body.append(el('div', { class: 'trk-row' }, el('div', { class: 'trk-label dim', text: 'no layers' }), el('div', { class: 'trk-lane' })));

      playhead = el('div', { class: 'trk-playhead' });
      body.append(playhead);
      box.append(body);
      updatePlayhead();
    }

    function place(bar, s0, s1, end) {
      bar.style.left = `${(s0 / end) * 100}%`;
      bar.style.width = `${Math.max(0.4, ((s1 - s0) / end) * 100)}%`;
    }

    function laneScrub(lane, end) {
      lane.addEventListener('pointerdown', (ev) => {
        if (ev.button !== 0 || ev.target !== lane) return;
        const r = lane.getBoundingClientRect();
        const go = (x) => { S.t = Math.max(0, Math.min(end, ((x - r.left) / r.width) * end)); };
        S.playing = false;
        ctx.updatePlay();
        go(ev.clientX);
        lane.setPointerCapture(ev.pointerId);
        const move = (e2) => go(e2.clientX);
        const up = () => { lane.removeEventListener('pointermove', move); lane.removeEventListener('pointerup', up); };
        lane.addEventListener('pointermove', move);
        lane.addEventListener('pointerup', up);
      });
    }

    function dragBar(bar, lane, l, end, s0, len) {
      bar.addEventListener('pointerdown', (ev) => {
        if (ev.button !== 0) return;
        ev.stopPropagation();
        const mode = ev.target.classList.contains('trk-grip') ? 'end' : ev.target.classList.contains('trk-grip-l') ? 'start' : 'move';
        const W = lane.getBoundingClientRect().width, x0 = ev.clientX;
        const stop0 = len === null ? end : s0 + len;
        let moved = false;
        // keep this bar in the page while dragging (selecting re-renders the tracks otherwise)
        S.dragging = true;
        if (S.sel !== l.id) ctx.select(l.id);
        bar.setPointerCapture(ev.pointerId);
        const move = (e2) => {
          if (e2.buttons === 0) { up(); return; }
          const dx = e2.clientX - x0;
          if (!moved && Math.abs(dx) < 3) return;
          moved = true;
          const snap = (v) => (e2.shiftKey ? Math.round(v * 10) / 10 : Math.round(v));
          const dt = (dx / W) * end;
          let a = s0, b = stop0;
          if (mode === 'move') {
            a = Math.max(0, snap(s0 + dt));
            b = a + (stop0 - s0);
            l.tStart = String(a);
          } else if (mode === 'start') {
            a = Math.max(0, Math.min(snap(s0 + dt), stop0 - 1));
            l.tStart = String(a);
            if (len !== null) l.tLength = String(fmt(stop0 - a));
          } else {
            b = Math.max(s0 + 1, snap(stop0 + dt));
            l.tLength = String(fmt(b - s0));
          }
          place(bar, a, Math.min(end, b), end);
          bar.title = `${l.name}: t ${fmt(a)} → ${fmt(b)}`;
          ctx.edited();
        };
        let done = false;
        const up = () => {
          if (done) return;
          done = true;
          bar.removeEventListener('pointermove', move);
          bar.removeEventListener('pointerup', up);
          bar.removeEventListener('lostpointercapture', up);
          S.dragging = false;
          if (moved) ctx.changed(); else renderTracks();
        };
        bar.addEventListener('pointermove', move);
        bar.addEventListener('pointerup', up);
        bar.addEventListener('lostpointercapture', up);
      });
    }

    function dragMarker(mk, lane, end, tick0, set, click) {
      mk.addEventListener('pointerdown', (ev) => {
        if (ev.button !== 0) return;
        ev.stopPropagation();
        const W = lane.getBoundingClientRect().width, x0 = ev.clientX;
        let moved = false;
        mk.setPointerCapture(ev.pointerId);
        S.dragging = true;
        const move = (e2) => {
          if (e2.buttons === 0) { up(); return; }
          const dx = e2.clientX - x0;
          if (!moved && Math.abs(dx) < 3) return;
          moved = true;
          const v = Math.max(0, Math.min(end, Math.round(tick0 + (dx / W) * end)));
          set(v);
          mk.style.left = `${(v / end) * 100}%`;
          ctx.edited();
        };
        let done = false;
        const up = () => {
          if (done) return;
          done = true;
          mk.removeEventListener('pointermove', move);
          mk.removeEventListener('pointerup', up);
          mk.removeEventListener('lostpointercapture', up);
          S.dragging = false;
          if (moved) ctx.changed(); else click();
        };
        mk.addEventListener('pointermove', move);
        mk.addEventListener('pointerup', up);
        mk.addEventListener('lostpointercapture', up);
      });
    }

    function updatePlayhead() {
      if (!playhead) return;
      const end = ctx.timeEnd();
      playhead.parentElement.style.setProperty('--p', String(Math.max(0, Math.min(1, S.t / end))));
    }

    // ------------------------------------------------------------------------------------------------------------
    // keyframe editor

    /** Splits "keys(x, 0,0, 10,1)" into its parts, or null if the text is not a single keys()/lkeys() call. */
    function parseKeys(src) {
      const m = /^\s*(l?keys)\s*\((.*)\)\s*$/.exec(String(src || ''));
      if (!m) return null;
      const args = [];
      let depth = 0, cur = '';
      for (const ch of m[2]) {
        if (ch === '(') depth++;
        if (ch === ')') depth--;
        if (depth < 0) return null;
        if (ch === ',' && depth === 0) { args.push(cur.trim()); cur = ''; } else cur += ch;
      }
      args.push(cur.trim());
      if (args.length < 3 || (args.length - 1) % 2) return null;
      const nums = args.slice(1).map(Number);
      if (nums.some((n) => !Number.isFinite(n))) return null;
      const pts = [];
      for (let i = 0; i < nums.length; i += 2) pts.push([nums[i], nums[i + 1]]);
      return { eased: m[1] === 'keys', input: args[0], pts };
    }

    function openKeyframes({ obj, key, label }) {
      const original = obj[key];
      const end = ctx.timeEnd();
      const parsed = parseKeys(original);
      const k = parsed || { eased: true, input: 't', pts: [[0, 0], [Math.min(20, end), 1]] };
      if (!parsed) {
        const c = num(original);
        if (c !== null) k.pts = [[0, c], [Math.min(20, end), c]];
      }
      const rangeFor = (input) => (/^(life|lp|s)$/.test(input.trim()) ? [0, 1] : /^(t|lt)$/.test(input.trim()) ? [0, end] : [0, Math.max(1, ...k.pts.map((p) => p[0]))]);
      let xr = rangeFor(k.input);
      if (parsed) xr = [Math.min(xr[0], ...k.pts.map((p) => p[0])), Math.max(xr[1], ...k.pts.map((p) => p[0]))];

      const cv = el('canvas', { class: 'kf-canvas', width: 640, height: 260 });
      const g = cv.getContext('2d');
      const ML = 44, MR = 12, MT = 12, MB = 26;
      let yr = null;
      // the value range only grows while editing, so keys never jump under the mouse
      const fitY = () => {
        const ys = k.pts.map((p) => p[1]);
        const lo = Math.min(0, ...ys), hi = Math.max(1, ...ys);
        const pad = (hi - lo) * 0.12 || 0.1;
        if (!yr) { yr = [lo - pad, hi + pad]; return; }
        if (lo < yr[0]) yr[0] = lo - pad;
        if (hi > yr[1]) yr[1] = hi + pad;
      };
      fitY();
      const W = () => cv.width - ML - MR, Hh = () => cv.height - MT - MB;
      const sx = (x) => ML + ((x - xr[0]) / ((xr[1] - xr[0]) || 1)) * W();
      const sy = (y) => MT + (1 - (y - yr[0]) / ((yr[1] - yr[0]) || 1)) * Hh();
      const ix = (px) => xr[0] + ((px - ML) / W()) * (xr[1] - xr[0]);
      const iy = (py) => yr[0] + (1 - (py - MT) / Hh()) * (yr[1] - yr[0]);
      const snapX = (x) => ((xr[1] - xr[0]) > 20 ? Math.round(x) : Math.round(x * 100) / 100);
      const snapY = (y) => Math.round(y * 100) / 100;

      const build = () => `${k.eased ? 'keys' : 'lkeys'}(${k.input.trim() || 't'}, ${k.pts.map(([x, y]) => `${fmt(x)},${fmt(y)}`).join(', ')})`;
      const write = () => {
        k.pts.sort((a, b) => a[0] - b[0]);
        obj[key] = build();
        code.textContent = obj[key];
        ctx.edited();
      };

      function draw() {
        g.clearRect(0, 0, cv.width, cv.height);
        g.fillStyle = '#0b0d12';
        g.fillRect(0, 0, cv.width, cv.height);
        g.font = '11px ui-monospace, Consolas, monospace';
        // grid
        g.strokeStyle = '#1f2430';
        g.fillStyle = '#5c6376';
        g.lineWidth = 1;
        const xs = niceStep(xr[1] - xr[0] > 2 ? xr[1] - xr[0] : (xr[1] - xr[0]) * 100);
        const xstep = xr[1] - xr[0] > 2 ? xs : xs / 100;
        for (let x = Math.ceil(xr[0] / xstep) * xstep; x <= xr[1] + 1e-9; x += xstep) {
          g.beginPath(); g.moveTo(sx(x) + 0.5, MT); g.lineTo(sx(x) + 0.5, MT + Hh()); g.stroke();
          g.fillText(fmt(x), sx(x) - 6, cv.height - 8);
        }
        const yspan = yr[1] - yr[0], ystep = yspan > 6 ? niceStep(yspan) : yspan > 1.5 ? 0.5 : 0.1;
        for (let y = Math.ceil(yr[0] / ystep) * ystep; y <= yr[1] + 1e-9; y += ystep) {
          g.beginPath(); g.moveTo(ML, sy(y) + 0.5); g.lineTo(ML + W(), sy(y) + 0.5); g.stroke();
          g.fillText(fmt(y), 4, sy(y) + 4);
        }
        // zero line
        g.strokeStyle = '#343b4e';
        g.beginPath(); g.moveTo(ML, sy(0) + 0.5); g.lineTo(ML + W(), sy(0) + 0.5); g.stroke();
        // playhead (for time inputs)
        if (/^(t|lt)$/.test(k.input.trim())) {
          g.strokeStyle = 'rgba(122,162,255,0.6)';
          g.beginPath(); g.moveTo(sx(S.t) + 0.5, MT); g.lineTo(sx(S.t) + 0.5, MT + Hh()); g.stroke();
        }
        // curve
        const flat = [];
        k.pts.slice().sort((a, b) => a[0] - b[0]).forEach(([x, y]) => flat.push(x, y));
        const f = k.eased ? VFX.math.keys : VFX.math.lkeys;
        g.strokeStyle = '#ffd27a';
        g.lineWidth = 2;
        g.beginPath();
        for (let i = 0; i <= 240; i++) {
          const x = xr[0] + ((xr[1] - xr[0]) * i) / 240;
          const y = f(x, ...flat);
          if (i) g.lineTo(sx(x), sy(y)); else g.moveTo(sx(x), sy(y));
        }
        g.stroke();
        // points
        k.pts.forEach((p, i) => {
          g.fillStyle = i === drag ? '#ffffff' : '#7aa2ff';
          g.beginPath(); g.arc(sx(p[0]), sy(p[1]), 5, 0, Math.PI * 2); g.fill();
        });
      }

      let drag = -1;
      const at = (ev) => {
        const r = cv.getBoundingClientRect();
        return [((ev.clientX - r.left) / r.width) * cv.width, ((ev.clientY - r.top) / r.height) * cv.height];
      };
      const hit = (px, py) => k.pts.findIndex((p) => Math.hypot(sx(p[0]) - px, sy(p[1]) - py) < 9);
      cv.addEventListener('pointerdown', (ev) => {
        const [px, py] = at(ev);
        if (ev.button === 2) return;
        drag = hit(px, py);
        if (drag < 0) {
          const added = [snapX(ix(px)), snapY(iy(py))];
          k.pts.push(added);
          write();
          drag = k.pts.indexOf(added);
          table();
        }
        cv.setPointerCapture(ev.pointerId);
        draw();
      });
      const endDrag = () => {
        if (drag < 0) return;
        drag = -1;
        fitY();
        draw();
        table();
      };
      cv.addEventListener('pointermove', (ev) => {
        if (drag < 0) return;
        if (ev.buttons === 0) { endDrag(); return; }
        const [px, py] = at(ev);
        const p = k.pts[drag];
        p[0] = snapX(Math.max(xr[0], Math.min(xr[1], ix(px))));
        p[1] = snapY(iy(py));
        const moving = p;
        write();
        drag = k.pts.indexOf(moving);
        draw();
      });
      cv.addEventListener('pointerup', endDrag);
      cv.addEventListener('pointercancel', endDrag);
      cv.addEventListener('lostpointercapture', endDrag);
      const remove = (ev) => {
        ev.preventDefault();
        const [px, py] = at(ev);
        const i = hit(px, py);
        if (i >= 0 && k.pts.length > 1) {
          k.pts.splice(i, 1);
          write();
          fitY();
          draw();
          table();
        }
      };
      cv.addEventListener('contextmenu', remove);
      cv.addEventListener('dblclick', remove);

      // controls
      const code = el('code', { class: 'kf-code', text: build() });
      const ease = el('div', { class: 'seg' },
        el('button', { text: 'Eased', class: k.eased ? 'on' : '', onclick: (ev) => { k.eased = true; setSeg(ev); write(); draw(); } }),
        el('button', { text: 'Straight', class: k.eased ? '' : 'on', onclick: (ev) => { k.eased = false; setSeg(ev); write(); draw(); } }));
      function setSeg(ev) { ease.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === ev.currentTarget)); }
      const input = el('input', { class: 'expr', value: k.input, spellcheck: 'false', title: 'What the keyframes follow: t (ticks), lt (layer time), life or lp (0..1), s (along a curve), i (copy)…' });
      input.addEventListener('change', () => {
        k.input = input.value.trim() || 't';
        xr = rangeFor(k.input);
        x0in.value = fmt(xr[0]);
        x1in.value = fmt(xr[1]);
        write();
        draw();
      });
      const x0in = el('input', { type: 'number', step: 'any', value: fmt(xr[0]) });
      const x1in = el('input', { type: 'number', step: 'any', value: fmt(xr[1]) });
      const setRange = () => {
        const a = Number(x0in.value), b = Number(x1in.value);
        if (Number.isFinite(a) && Number.isFinite(b) && b > a) { xr = [a, b]; draw(); }
      };
      x0in.addEventListener('input', setRange);
      x1in.addEventListener('input', setRange);
      const rows = el('div', { class: 'kf-rows' });
      function table() {
        rows.textContent = '';
        k.pts.forEach((p, i) => {
          const xi = el('input', { type: 'number', step: 'any', value: fmt(p[0]) });
          const yi = el('input', { type: 'number', step: 'any', value: fmt(p[1]) });
          xi.addEventListener('change', () => { if (Number.isFinite(Number(xi.value))) { p[0] = Number(xi.value); write(); draw(); table(); } });
          yi.addEventListener('change', () => { if (Number.isFinite(Number(yi.value))) { p[1] = Number(yi.value); write(); fitY(); draw(); } });
          rows.append(el('div', { class: 'kf-row' }, el('span', { class: 'dim', text: `#${i + 1}` }), xi, yi,
            el('button', { class: 'lbtn', text: '✕', title: 'Remove key', disabled: k.pts.length < 2, onclick: () => { k.pts.splice(i, 1); write(); fitY(); draw(); table(); } })));
        });
      }
      table();

      let live = true;
      const tick = () => { if (!live) return; if (/^(t|lt)$/.test(k.input.trim())) draw(); requestAnimationFrame(tick); };
      const body = el('div', { class: 'kf' },
        el('p', { class: 'hint', text: 'Click to add a key, drag to move it, double-click or right-click to delete it. The preview follows as you edit.' }),
        cv,
        el('div', { class: 'kf-bar' }, el('label', { text: 'Follows' }), input, el('label', { text: 'from' }), x0in, el('label', { text: 'to' }), x1in, ease),
        el('div', { class: 'kf-bar' }, code),
        el('div', { class: 'kf-head' }, el('span', { text: 'key' }), el('span', { text: 'at' }), el('span', { text: 'value' })),
        rows,
        el('div', { class: 'kf-bar end' },
          el('button', { text: 'Cancel', onclick: () => { obj[key] = original; ctx.closeModal(); } }),
          el('button', { class: 'primary', text: 'Done', onclick: () => { write(); ctx.closeModal(); } })));
      ctx.openModal(`Keyframes - ${label}`, body, () => { live = false; ctx.changed(); });
      write();
      draw();
      requestAnimationFrame(tick);
    }

    // ------------------------------------------------------------------------------------------------------------
    // expression autocomplete

    function attachAutocomplete() {
      const box = el('div', { id: 'ac', class: 'menu', hidden: true });
      document.body.append(box);
      let target = null, items = [], index = 0, from = 0;

      const names = () => {
        const out = [];
        Object.entries(X.FUNCTIONS).forEach(([n, [, , d]]) => out.push({ name: n, insert: n + '(', desc: d, kind: 'fn' }));
        Object.entries(X.BUILTINS).forEach(([n, d]) => out.push({ name: n, insert: n, desc: d, kind: 'name' }));
        Object.entries(X.LAYER_NAMES).forEach(([n, d]) => out.push({ name: n, insert: n, desc: d, kind: 'name' }));
        out.push({ name: 's', insert: 's', desc: '0 → 1 along a curve (curve fields only)', kind: 'name' });
        S.effect.params.forEach((p) => out.push({ name: p.name, insert: p.name, desc: `param (default ${p.def})${p.note ? ' - ' + p.note : ''}`, kind: 'param' }));
        S.effect.vars.forEach((v) => out.push({ name: v.name, insert: v.name, desc: `= ${v.expr}`, kind: 'var' }));
        return out;
      };
      const hide = () => { box.hidden = true; target = null; };
      function show(input) {
        const caret = input.selectionStart == null ? input.value.length : input.selectionStart;
        const before = input.value.slice(0, caret);
        const m = /[A-Za-z_][A-Za-z0-9_]*$/.exec(before);
        if (!m) { hide(); return; }
        const pre = m[0], prev = before[before.length - pre.length - 1];
        if (prev && /[0-9.]/.test(prev)) { hide(); return; }
        const all = names();
        const lower = pre.toLowerCase();
        let list = all.filter((n) => n.name.startsWith(pre) && n.name !== pre);
        list = list.concat(all.filter((n) => !n.name.startsWith(pre) && n.name.toLowerCase().includes(lower) && n.name !== pre));
        if (!list.length) { hide(); return; }
        items = list.slice(0, 9);
        index = 0;
        from = caret - pre.length;
        target = input;
        render();
        const r = input.getBoundingClientRect();
        box.hidden = false;
        box.style.left = Math.max(6, Math.min(r.left, window.innerWidth - box.offsetWidth - 6)) + 'px';
        const below = r.bottom + 2;
        box.style.top = (below + box.offsetHeight > window.innerHeight - 6 ? r.top - box.offsetHeight - 2 : below) + 'px';
      }
      function render() {
        box.textContent = '';
        items.forEach((it, i) => {
          const row = el('div', { class: 'mitem ac-item' + (i === index ? ' on' : '') },
            el('code', { text: it.kind === 'fn' ? it.name + '()' : it.name }), el('span', { class: 'md', text: it.desc }));
          row.addEventListener('mousedown', (ev) => { ev.preventDefault(); index = i; accept(); });
          box.append(row);
        });
      }
      function accept() {
        const it = items[index], input = target;
        if (!it || !input) return;
        const caret = input.selectionStart;
        let after = input.value.slice(caret);
        let insert = it.insert;
        if (insert.endsWith('(') && after.startsWith('(')) insert = insert.slice(0, -1);
        input.value = input.value.slice(0, from) + insert + after;
        const pos = from + insert.length;
        input.setSelectionRange(pos, pos);
        hide();
        input.dispatchEvent(new Event('input'));
      }
      document.addEventListener('input', (ev) => {
        const t = ev.target;
        if (!ev.isTrusted || !t.matches || !t.matches('input.expr')) return;
        show(t);
      }, true);
      document.addEventListener('keydown', (ev) => {
        if (box.hidden || ev.target !== target) return;
        if (ev.key === 'ArrowDown') { ev.preventDefault(); index = (index + 1) % items.length; render(); } else if (ev.key === 'ArrowUp') {
          ev.preventDefault(); index = (index + items.length - 1) % items.length; render();
        } else if (ev.key === 'Enter' || ev.key === 'Tab') { ev.preventDefault(); ev.stopPropagation(); accept(); } else if (ev.key === 'Escape') {
          ev.stopPropagation(); hide();
        }
      }, true);
      document.addEventListener('focusout', (ev) => { if (ev.target === target) setTimeout(() => { if (document.activeElement !== target) hide(); }, 120); }, true);
      window.addEventListener('resize', hide);
    }

    // ------------------------------------------------------------------------------------------------------------
    // video recording

    let rec = null;
    function record() {
      if (rec) { rec.stop(); return; }
      const canvas = $('view');
      if (!canvas || !canvas.captureStream || typeof MediaRecorder === 'undefined') { ctx.toast('Recording needs a browser with MediaRecorder (Chrome, Edge, Firefox)'); return; }
      const type = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((t) => MediaRecorder.isTypeSupported(t));
      if (!type) { ctx.toast('This browser cannot record WebM'); return; }
      const stream = canvas.captureStream(60);
      const chunks = [];
      rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 10000000 });
      rec.ondataavailable = (ev) => { if (ev.data && ev.data.size) chunks.push(ev.data); };
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks, { type: 'video/webm' });
        const a = el('a', { href: URL.createObjectURL(blob), download: `${M.className(S.effect)}.webm` });
        document.body.append(a);
        a.click();
        setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
        rec = null;
        ctx.onRecord(false);
        ctx.toast('Saved the recording');
      };
      const e = S.effect;
      S.t = 0;
      S.playing = true;
      ctx.updatePlay();
      rec.start(250);
      ctx.onRecord(true);
      const ticks = e.infinite ? Math.max(e.duration, 40) * 2 : e.duration + 12;
      const ms = (ticks / 20 / (S.speed || 1)) * 1000;
      setTimeout(() => { if (rec && rec.state === 'recording') rec.stop(); }, ms);
      ctx.toast(`Recording ${(ms / 1000).toFixed(1)} s… (click ● again to stop)`);
    }
    const recording = () => !!rec;

    return { renderTracks, updatePlayhead, openKeyframes, parseKeys, attachAutocomplete, record, recording };
  };
})();
