/*
 * VFX Studio - starting points. Each template is a normal effect; open one, change it, export it.
 */
(function (root) {
  'use strict';
  const VFX = root.VFX || (root.VFX = {});
  const M = VFX.model;
  const L = (type, name, props) => Object.assign(M.newLayer(type, props), { name });

  function effect(fields, layers) {
    const e = Object.assign(M.newEffect(), fields);
    e.layers = layers;
    return M.normalize(e);
  }

  const INK = { name: 'ink', hex: '#0b0d1a' };
  const CORE = { name: 'core', hex: '#ffffff' };

  const TEMPLATES = [
    {
      id: 'blank', title: 'Blank', blurb: 'A glow and a ring to start from.',
      make: () => effect({ name: 'NewEffect', duration: 40 }, [
        L('ring', 'Ring', { radius: '1 + 0.5 * easeOut(linear(0, 15, t))', width: '0.06', y: '0.05' }),
        L('glow', 'Glow', { size: '0.8', alpha: '0.5 * fade(5, 10)' }),
      ]),
    },
    {
      id: 'magic_circle', title: 'Magic circle', blurb: 'A ground circle that draws itself in, with standing runes and rising motes.',
      make: () => effect({
        name: 'MagicCircle', duration: 80, description: 'A magic circle drawn on the ground round the caster.',
        params: [{ name: 'r', def: '3', preview: '3', note: 'radius of the circle' }],
        vars: [{ name: 'a', expr: 'fade(10, 20)' }],
      }, [
        L('disc', 'Shadow', { blend: 'blend', color: 'ink', radius: 'r * 1.05', alpha: '0.35 * a', alpha2: '0', y: '0.02' }),
        L('disc', 'Ground haze', { radius: 'r', alpha: '0.12 * a', alpha2: '0', y: '0.03' }),
        L('diagram', 'Outer circle', { radius: 'r', points: '5', rotation: 't * 0.4', draw: 'smooth(0, 40, t)', alpha: 'a', y: '0.05' }),
        L('diagram', 'Inner circle', { radius: 'r * 0.45', points: '6', rotation: '-t * 0.8', draw: 'smooth(15, 45, t)', alpha: 'a', y: '0.06' }),
        L('runeBand', 'Standing runes', { radius: 'r * 0.7', bandY: '0.4 + 0.1 * sin(t * 0.1)', count: '18', size: '0.22', rotation: 't * 1.2', fill: 'smooth(20, 50, t)', alpha: '0.8 * a' }),
        L('motes', 'Motes', { radius: 'r', height: '3', count: '40', speed: '0.015', size: '0.07', alpha: '0.8 * a' }),
        L('glow', 'Centre glow', { anchor: 'origin', y: '0.3', size: '1.2 + 0.3 * sin(t * 0.2)', alpha: '0.35 * a' }),
      ]),
    },
    {
      id: 'shockwave', title: 'Shockwave', blurb: 'A flash, an expanding ring, ground cracks and a dust wall.',
      make: () => effect({
        name: 'Shockwave', duration: 30, follow: false, description: 'An expanding shockwave along the ground.',
        palette: [{ name: 'main', hex: '#ffb46b' }, CORE, INK],
        params: [{ name: 'radius', def: '8', preview: '8', note: 'how far the wave travels' }],
        vars: [{ name: 'k', expr: 'easeOut(linear(0, 18, t))' }, { name: 'front', expr: 'radius * k' }, { name: 'fadeK', expr: '1 - smooth(10, 30, t)' }],
      }, [
        L('disc', 'Scorch', { blend: 'blend', color: 'ink', radius: 'front * 0.8', alpha: '0.35 * fadeK', alpha2: '0', y: '0.02' }),
        L('curtain', 'Dust wall', { blend: 'blend', color: 'ink', radius: 'front', height: '0.8 * (1 - k) + 0.2', alpha: '0.25 * fadeK', alpha2: '0', noise: '0.7', flow: 't * 0.05', segments: '96' }),
        L('glow', 'Flash', { anchor: 'origin', y: '1', color: 'core', size: '2 + 4 * k', alpha: '0.9 * (1 - smooth(0, 8, t))' }),
        L('ring', 'Wave edge', { color: 'core', radius: 'front', width: '0.15 + 0.3 * (1 - k)', alpha: 'fadeK', y: '0.05', segments: '96' }),
        L('ring', 'Wave glow', { radius: 'front - 0.4', width: '1.2', soft: '1', alpha: '0.5 * fadeK', y: '0.04', segments: '96' }),
        L('path', 'Cracks', {
          repeat: '14', samples: '10', y: '0.06',
          px: 'cos(i / n * TAU + hash(seed + i) * 0.5 + (noise(s * 5 + i * 7) - 0.5) * 0.6) * s * front * (0.5 + 0.4 * hash(seed + i * 7))',
          py: '0',
          pz: 'sin(i / n * TAU + hash(seed + i) * 0.5 + (noise(s * 5 + i * 7) - 0.5) * 0.6) * s * front * (0.5 + 0.4 * hash(seed + i * 7))',
          width: '0.1 * (1 - s) + 0.02', alpha: '0.9 * fadeK', color2: 'core',
        }),
      ]),
    },
    {
      id: 'rune_cage', title: 'Rune cage', blurb: 'Two rings of script close round the head; a seal on the brow; stray runes orbit.',
      make: () => effect({
        name: 'RuneCage', duration: 100, hideFirstPerson: true, description: 'A cage of script round a target\'s head.',
        palette: [{ name: 'main', hex: '#8cadff' }, CORE, { name: 'gold', hex: '#ffd27a' }, { name: 'violet', hex: '#c9a2ff' }, INK],
        vars: [{ name: 'close', expr: 'smooth(0, 16, t)' }, { name: 'r', expr: 'lerp(1.1, 0.5, close)' }, { name: 'a', expr: 'fade(4, 15)' }],
      }, [
        L('ring', 'Cage rings', {
          repeat: '2', anchor: 'eye', tilt: '90', turn: 'i * 90 + t * (i == 0 ? 2 : -2) + (1 - close) * (i == 0 ? -80 : 80)',
          color: 'core', radius: 'r', width: '0.015', alpha: '0.8 * a',
        }),
        L('runeCircle', 'Cage script', {
          repeat: '2', anchor: 'eye', tilt: '90', turn: 'i * 90 + t * (i == 0 ? 2 : -2) + (1 - close) * (i == 0 ? -80 : 80)',
          radius: 'r + 0.06', count: '16', size: '0.08', width: '0.012', rotation: 't * 2', alpha: 'a',
        }),
        L('ring', 'Equator', { anchor: 'eye', radius: 'r', width: '0.015', alpha: '0.6 * close * a' }),
        L('diagram', 'Brow seal', { anchor: 'eye', facing: true, orient: 'facing', y: '0.12', z: 'r + 0.02', color: 'gold', radius: '0.14', points: '4', rotation: 't * 3', draw: 'close', alpha: 'a' }),
        L('rune', 'Stray thoughts', {
          repeat: '5', anchor: 'eye', orient: 'billboard',
          x: 'cos(t * 0.04 * (1 + i * 0.3) + i * 2) * r * 1.3', y: '0.25 * sin(t * 0.05 + i * 2)', z: 'sin(t * 0.04 * (1 + i * 0.3) + i * 2) * r * 1.3',
          size: '0.08', rotation: 't * 4 + i * 40', runeSeed: 'seed + i * 5', width: '0.02', color: 'violet', alpha: '0.7 * a',
        }),
      ]),
    },
    {
      id: 'light_pillar', title: 'Light pillar', blurb: 'A column of light rises from a circle: stacked prisms, curtain, motes.',
      make: () => effect({
        name: 'LightPillar', duration: 80, follow: false, description: 'A pillar of light rising from the ground.',
        palette: [{ name: 'main', hex: '#ffe9a8' }, CORE, INK],
        params: [{ name: 'tall', def: '12', preview: '12', note: 'pillar height' }],
        vars: [{ name: 'rise', expr: 'easeOut(linear(0, 20, t))' }, { name: 'h', expr: 'tall * rise' }, { name: 'a', expr: 'fade(4, 25)' }],
      }, [
        L('diagram', 'Ground circle', { radius: '2.4', rotation: 't', draw: 'smooth(0, 20, t)', alpha: 'a', y: '0.05' }),
        L('prism', 'Shaft', { sides: '12', radius: '0.9 * (1 + 0.05 * sin(t * 0.4))', radius2: '0.7', height: 'h', alpha: '0.35 * a', alpha2: '0.05 * a', edgeWidth: '0.04', color3: 'core', alpha3: '0.3 * a' }),
        L('prism', 'Core', { sides: '8', radius: '0.3', radius2: '0.25', height: 'h', color: 'core', alpha: '0.8 * a', alpha2: '0.2 * a', edgeWidth: '0' }),
        L('curtain', 'Halo', { radius: '1.6', height: 'h * 0.5', alpha: '0.4 * a', alpha2: '0', noise: '0.7', flow: 't * 0.05' }),
        L('motes', 'Motes', { count: '50', radius: '1.4', height: 'h', speed: '0.03', size: '0.1', alpha: 'a' }),
        L('glow', 'Top', { anchor: 'origin', y: 'h', color: 'core', size: '2.2', alpha: '0.6 * a' }),
        L('glow', 'Base flash', { anchor: 'origin', y: '0.3', size: '3 * (1 - smooth(0, 10, t)) + 1', alpha: '0.7 * a' }),
      ]),
    },
    {
      id: 'lightning', title: 'Lightning strike', blurb: 'A flickering bolt from the sky with branches, a flash and a scorch mark.',
      make: () => effect({
        name: 'LightningStrike', duration: 24, follow: false, description: 'A lightning bolt striking the ground.',
        palette: [{ name: 'main', hex: '#9d8cff' }, { name: 'core', hex: '#f2f4ff' }, { name: 'bolt', hex: '#6d5cff' }, INK],
        vars: [{ name: 'strike', expr: '1 - smooth(2, 14, t)' }, { name: 'flick', expr: 'step(0.35, hash(seed + floor(t / 2)))' }],
      }, [
        L('disc', 'Scorch', { blend: 'blend', color: 'ink', radius: '2.2', alpha: '0.5 * (1 - smooth(10, 24, t))', alpha2: '0', y: '0.02' }),
        L('bolt', 'Main bolt', { y0: '24', segments: '18', jag: '1.4', width: '0.18', color: 'core', alpha: 'strike * (0.5 + 0.5 * flick)', color2: 'bolt', alpha2: '0.3 * strike' }),
        L('bolt', 'Branches', {
          repeat: '3', x0: '0', y0: '8 + hash(seed + i * 3) * 8', z0: '0',
          x1: '(hash(seed + i * 11) - 0.5) * 10', y1: '2 + hash(seed + i * 17) * 4', z1: '(hash(seed + i * 19) - 0.5) * 10',
          segments: '10', jag: '0.8', width: '0.07', boltSeed: 'seed + i * 31 + floor(t / 2)', color: 'core', alpha: '0.8 * strike', color2: 'bolt', alpha2: '0.2 * strike',
        }),
        L('glow', 'Flash', { anchor: 'origin', y: '2', color: 'core', size: '7', alpha: '0.6 * (1 - smooth(0, 6, t))' }),
        L('ring', 'Impact ring', { radius: 'easeOut(linear(0, 10, t)) * 5', width: '0.4', soft: '1', alpha: '0.7 * strike', y: '0.05' }),
      ]),
    },
    {
      id: 'vortex', title: 'Vortex', blurb: 'Six spiral arms twisting up round the caster, with a turning arc and motes.',
      make: () => effect({
        name: 'Vortex', duration: 80, description: 'A spiral vortex round the caster.',
        palette: [{ name: 'main', hex: '#7ff0d0' }, CORE, INK],
        vars: [{ name: 'grow', expr: 'easeOut(linear(0, 20, t))' }, { name: 'a', expr: 'fade(10, 20)' }],
      }, [
        L('disc', 'Shadow', { blend: 'blend', color: 'ink', radius: '2.8', alpha: '0.3 * a', alpha2: '0', y: '0.02' }),
        L('path', 'Arms', {
          repeat: '6', spin: 'i * 60', samples: '40',
          px: 'cos(s * TAU * 1.5 + t * 0.15) * (0.3 + 2.2 * (1 - s))', py: 's * 4 * grow', pz: 'sin(s * TAU * 1.5 + t * 0.15) * (0.3 + 2.2 * (1 - s))',
          width: '0.12 * (1 - s) + 0.02', alpha: 'a * (1 - s * 0.6)', color2: 'core', alpha2: '0.2 * a',
        }),
        L('ring', 'Turning arc', { radius: '2.6 * grow', width: '0.08', start: 't * 6', sweep: '270', alpha: '0', color2: 'main', alpha2: 'a', y: '0.05' }),
        L('motes', 'Motes', { radius: '2.5', height: '4', count: '40', speed: '0.04', alpha: 'a' }),
        L('glow', 'Eye of the storm', { anchor: 'origin', y: '2', color: 'core', size: '1.2', alpha: '0.4 * a' }),
      ]),
    },
    {
      id: 'domain', title: 'Domain dome', blurb: 'A wire dome raised over a written circle, with a curtain at its edge and pulses climbing it.',
      make: () => effect({
        name: 'DomainDome', duration: 200, follow: false, description: 'A sealed domain: a dome of light over a circle.',
        params: [{ name: 'radius', def: '12', preview: '12', note: 'domain radius' }],
        vars: [{ name: 'a', expr: 'fade(20, 40)' }, { name: 'd', expr: 'smooth(0, 50, t)' }],
      }, [
        L('curtain', 'Dark foot', { blend: 'blend', color: 'ink', radius: 'radius', height: '0.8', alpha: '0.3 * a', alpha2: '0', segments: '160' }),
        L('diagram', 'Ground circle', { radius: 'radius', points: '8', rotation: 't * 0.05', draw: 'smooth(0, 40, t)', width: '1.5', alpha: 'a', y: '0.05' }),
        L('dome', 'Dome', { radius: 'radius', meridians: '16', parallels: '5', draw: 'd', width: '0.08', rotation: 't * 0.1', alpha: '0.45 * a' }),
        L('path', 'Pulses', {
          repeat: '16', spin: 'i * 360 / n + t * 0.1', samples: '32',
          px: 'cos(s * PI / 2) * radius', py: 'sin(s * PI / 2) * radius', pz: '0', width: '0.25',
          color: 'core', alpha: 'a * d * max(0, 1 - abs(s - fract(t * 0.012 + hash(seed + i))) * 10)',
        }),
        L('curtain', 'Edge', { radius: 'radius', height: '3', alpha: '0.5 * a', alpha2: '0', noise: '0.6', flow: 't * 0.02', segments: '160' }),
        L('glow', 'Keystone', { anchor: 'origin', y: 'radius', color: 'core', size: '3', alpha: '0.5 * a * d' }),
      ]),
    },
    {
      id: 'eye', title: 'Eye of insight', blurb: 'An eye opens above the head behind a circle of script, with rays.',
      make: () => effect({
        name: 'EyeOfInsight', duration: 70, description: 'A great eye opening over the caster.',
        vars: [{ name: 'open', expr: 'smooth(4, 18, t) * (1 - smooth(T - 16, T - 6, t))' }, { name: 'a', expr: 'fade(6, 14)' }],
      }, [
        L('glow', 'Backlight', { anchor: 'top', y: '1.6', size: '2.5', alpha: '0.25 * a * open' }),
        L('line', 'Rays', {
          repeat: '16', anchor: 'top', y: '1.6', orient: 'billboard',
          x0: 'cos(i / n * TAU + t * 0.004) * 1.55', y0: '0', z0: 'sin(i / n * TAU + t * 0.004) * 1.55',
          x1: 'cos(i / n * TAU + t * 0.004) * (1.55 + (1.2 + 0.6 * hash(seed + i) + 0.3 * sin(t * 0.08 + i)) * open)', y1: '0',
          z1: 'sin(i / n * TAU + t * 0.004) * (1.55 + (1.2 + 0.6 * hash(seed + i) + 0.3 * sin(t * 0.08 + i)) * open)',
          width: 'i % 2 == 0 ? 0.07 : 0.04', color: 'core', alpha: '0.6 * a', alpha2: '0',
        }),
        L('diagram', 'Halo', { anchor: 'top', y: '1.6', orient: 'billboard', radius: '1.4', points: '8', rotation: 't * 0.6', draw: 'smooth(0, 20, t)', alpha: '0.8 * a' }),
        L('eye', 'Eye', { anchor: 'top', y: '1.6', orient: 'billboard', w: '2.2', h: '1', open: 'open', look: 'sin(t * 0.05) * 0.7', alpha: 'a' }),
        L('diagram', 'Ground circle', { radius: '1.6', points: '0', rotation: '-t * 0.3', draw: 'smooth(0, 25, t)', alpha: '0.6 * a', y: '0.05' }),
      ]),
    },
    {
      id: 'orbit', title: 'Orbiting sigils', blurb: 'A looping aura: glowing runes circling the chest. Infinite until cancelled.',
      make: () => effect({
        name: 'OrbitingSigils', duration: 60, infinite: true, description: 'Runes orbiting the entity until cancelled.',
        palette: [{ name: 'main', hex: '#ff8fb1' }, CORE, INK],
      }, [
        L('glow', 'Sigil glow', {
          repeat: '6', anchor: 'chest',
          x: 'cos(rad(t * 3 + i * 360 / n)) * 1.1', y: '0.15 * sin(t * 0.1 + i)', z: 'sin(rad(t * 3 + i * 360 / n)) * 1.1',
          size: '0.35', alpha: '0.35 * fade(10, 0)',
        }),
        L('rune', 'Sigils', {
          repeat: '6', anchor: 'chest', orient: 'billboard', y: '0.15 * sin(t * 0.1 + i)',
          x: 'cos(rad(t * 3 + i * 360 / n)) * 1.1', z: 'sin(rad(t * 3 + i * 360 / n)) * 1.1',
          size: '0.28', runeSeed: 'seed + i * 17', width: '0.03', color: 'core', alpha: '0.9 * fade(10, 0)',
        }),
        L('ring', 'Orbit', { anchor: 'chest', radius: '1.1', width: '0.015', tilt: '8 * sin(t * 0.03)', alpha: '0.4 * fade(10, 0)' }),
      ]),
    },
    {
      id: 'slash', title: 'Arc slash', blurb: 'A quick crescent in front of the caster, aimed where they face.',
      make: () => effect({
        name: 'ArcSlash', duration: 14, description: 'A sweeping slash in front of the caster.',
        palette: [{ name: 'main', hex: '#9fd8ff' }, CORE, INK],
        vars: [{ name: 'k', expr: 'easeOut(linear(0, 6, t))' }, { name: 'a', expr: '1 - smooth(4, 14, t)' }],
      }, [
        L('ring', 'Crescent', { anchor: 'chest', radius: '1.8', width: '0.5', soft: '0.6', start: 'yaw + 10', sweep: '160 * k', alpha: '0', color2: 'main', alpha2: 'a' }),
        L('ring', 'Edge', { anchor: 'chest', color: 'core', radius: '1.8', width: '0.08', start: 'yaw + 10', sweep: '160 * k', alpha: '0', alpha2: 'a' }),
        L('sparkle', 'Tip', {
          anchor: 'chest', orient: 'billboard', x: 'cos(rad(yaw + 10 + 160 * k)) * 1.8', z: 'sin(rad(yaw + 10 + 160 * k)) * 1.8',
          color: 'core', size: '0.5', rotation: 't * 20', alpha: 'a',
        }),
      ]),
    },
    {
      id: 'chain', title: 'Chain bolt (start → end)', blurb: 'A directional effect: lightning from the start point to the end point.',
      make: () => effect({
        name: 'ChainBolt', duration: 20, directional: true, follow: false, description: 'Lightning arcing from one point to another.',
        palette: [{ name: 'main', hex: '#8fb8ff' }, CORE, INK],
        vars: [{ name: 'a', expr: 'fade(0, 8)' }, { name: 'len', expr: 'sqrt(endX * endX + endY * endY + endZ * endZ)' }],
      }, [
        L('bolt', 'Bolt', { x0: '0', y0: '0', z0: '0', x1: 'endX', y1: 'endY', z1: 'endZ', segments: 'max(6, floor(len * 1.5))', jag: '0.5', width: '0.08', color: 'core', alpha: 'a', color2: 'main', alpha2: '0.3 * a' }),
        L('bolt', 'Second strand', { x0: '0', y0: '0', z0: '0', x1: 'endX', y1: 'endY', z1: 'endZ', segments: 'max(6, floor(len * 1.5))', jag: '0.8', width: '0.035', boltSeed: 'seed + 77 + floor(t / 3)', color: 'core', alpha: '0.7 * a', color2: 'main', alpha2: '0.15 * a' }),
        L('glow', 'Source', { anchor: 'origin', size: '0.8', alpha: '0.6 * a' }),
        L('glow', 'Impact', { anchor: 'end', color: 'core', size: '1.2 * (0.8 + 0.2 * noise(t))', alpha: '0.7 * a' }),
        L('ring', 'Impact ring', { anchor: 'end', orient: 'path', radius: '0.6 + 0.4 * easeOut(linear(0, 10, t))', width: '0.06', alpha: 'a' }),
      ]),
    },
    {
      id: 'sun_burst', title: 'Sun burst', blurb: 'A radiant star flares at the chest: rays, a hot core, a heat ripple on the ground, a warm screen tint.',
      make: () => effect({
        name: 'SunBurst', duration: 40, description: 'A burst of sunlight from the caster.',
        palette: [{ name: 'main', hex: '#ffcf6b' }, { name: 'core', hex: '#fff6da' }, { name: 'ink', hex: '#2a1c08' }],
        vars: [{ name: 'pop', expr: 'easeOutBack(linear(0, 8, t))' }, { name: 'a', expr: 'fade(2, 16)' }],
        sounds: [{ id: 'minecraft:block.beacon.activate', tick: '0', volume: '1', pitch: '1.5', every: '0' }],
        flashColor: 'main', flashAlpha: '0.16 * (1 - linear(0, 8, t))', flashRadius: '20',
      }, [
        L('glow', 'Bloom', { size: '2.6', alpha: '0.45 * (1 - smooth(0, 14, t))' }),
        L('rays', 'Rays', {
          anchor: 'chest', orient: 'billboard', count: '18', r0: '0.45', r1: '0.8 + 2.2 * easeOut(linear(0, 10, t))', width: '0.11',
          jitter: '0.5', rotation: 't * 0.6', color: 'core', color2: 'main', alpha: '0.85 * a',
        }),
        L('star', 'Star', {
          anchor: 'chest', orient: 'billboard', points: '8', r0: '0.22', r1: '0.95 * pop', rotation: '-t * 1.5',
          color: 'core', color2: 'main', alpha: '0.7 * a',
        }),
        L('orb', 'Core', { size: '0.35 + 0.15 * pop', color: 'core', color2: 'main', alpha: '0.55 * a' }),
        L('waveRing', 'Heat ripple', {
          y: '0.05', radius: '0.8 + 3.2 * lp', amp: '0.08 * (1 - lp)', waves: '12', phase: 't * 9', width: '0.05',
          alpha: '0.6', tStart: '2', tLength: '24', tOut: '12', wobAmp: '0.05', wobScale: '3', wobSpeed: '0.2',
        }),
      ]),
    },
    {
      id: 'crystal_eruption', title: 'Crystal eruption', blurb: 'The ground cracks, crystals burst out, chips fly and dust settles. Shakes the camera.',
      make: () => effect({
        name: 'CrystalEruption', duration: 60, follow: false, description: 'Crystals erupting from cracked ground.',
        palette: [{ name: 'main', hex: '#a98bff' }, { name: 'core', hex: '#f1e9ff' }, INK, { name: 'dust', hex: '#4a4252' }],
        params: [{ name: 'radius', def: '3', preview: '3', note: 'how far the cracks run' }],
        vars: [{ name: 'out', expr: '1 - smooth(40, 60, t)' }],
        sounds: [
          { id: 'minecraft:block.amethyst_cluster.break', tick: '2', volume: '1.2', pitch: '0.7', every: '0' },
          { id: 'minecraft:block.amethyst_block.chime', tick: '8', volume: '1', pitch: '1.2', every: '0' },
        ],
        shakeAmt: '2.5 * (1 - linear(2, 14, t)) * (t >= 2)', shakeRadius: '16',
      }, [
        L('cracks', 'Cracks', { count: '9', length: 'radius', jag: '0.9', width: '0.09', y: '0.02', alpha: '0.8 * out' }),
        L('cracks', 'Crack glow', {
          blend: 'add', color: 'main', count: '9', length: 'radius', jag: '0.9', width: '0.04', y: '0.03',
          alpha: '0.7 * (1 - smooth(10, 45, t))', haloW: '0',
        }),
        L('shards', 'Crystals', {
          count: '13', radius: '0.25', length: '2.2 * easeOutBack(linear(0, 8, lt))', width: '0.42', spread: '55',
          color: 'main', color2: 'core', alpha: '0.9 * out', tStart: '2',
        }),
        L('shards', 'Crystal shine', {
          blend: 'add', count: '13', radius: '0.25', length: '2.2 * easeOutBack(linear(0, 8, lt))', width: '0.42', spread: '55',
          color: 'main', color2: 'core', alpha: '0.25 * (0.6 + 0.4 * sin(t * 0.3)) * out', tStart: '2',
        }),
        L('sparks', 'Chips', {
          anchor: 'origin', y: '0.3', count: '30', age: 'lt', speed: '0.3', spread: '70', gravity: '0.035', life: '18',
          color: 'core', color2: 'main', tStart: '2', tLength: '22',
        }),
        L('smoke', 'Dust', {
          color: 'dust', count: '12', radius: 'radius * 0.5', rise: '1.2', life: '35', grow: '2', drift: '0.3', size: '0.9',
          alpha: '0.35', tStart: '2', tIn: '3', tOut: '15',
        }),
      ]),
    },
    {
      id: 'hit_spark', title: 'Hit spark', blurb: 'A quick impact: a star flash, sparks thrown out and a small shake. Short and punchy.',
      make: () => effect({
        name: 'HitSpark', duration: 18, description: 'An impact flash where a hit lands.',
        palette: [{ name: 'main', hex: '#ffb46b' }, CORE, INK],
        sounds: [{ id: 'minecraft:entity.player.attack.crit', tick: '0', volume: '1', pitch: '1.1', every: '0' }],
        shakeAmt: '1.2 * (1 - linear(0, 6, t))', shakeRadius: '10',
      }, [
        L('star', 'Flash', {
          anchor: 'chest', orient: 'billboard', points: '4', r0: '0.08', r1: '0.9 * (1 - smooth(0, 6, t)) + 0.1', rotation: '45 + t * 4',
          color: 'core', color2: 'main', alpha: '1 - smooth(2, 8, t)',
        }),
        L('sparks', 'Sparks', { count: '24', speed: '0.45', spread: '160', gravity: '0.025', life: '12', length: '2.5', width: '0.035', color: 'core', color2: 'main' }),
        L('ring', 'Shock ring', {
          anchor: 'chest', orient: 'billboard', radius: '0.3 + 0.9 * easeOut(linear(0, 8, t))', width: '0.05', color: 'core',
          alpha: '0.8 * (1 - smooth(2, 10, t))', haloW: '4', haloA: '0.3',
        }),
        L('glow', 'Glow', { size: '1.4', alpha: '0.5 * (1 - smooth(0, 10, t))' }),
      ]),
    },
    {
      id: 'shadow_step', title: 'Shadow step', blurb: 'Smoke and a wavering dark ring swallow the caster: for vanishing, blinking or a dark aura.',
      make: () => effect({
        name: 'ShadowStep', duration: 50, description: 'Shadowy smoke closing round the caster.',
        palette: [{ name: 'main', hex: '#7a6cff' }, { name: 'core', hex: '#d9d4ff' }, { name: 'ink', hex: '#050509' }],
        vars: [{ name: 'a', expr: 'fade(5, 15)' }],
        sounds: [{ id: 'minecraft:entity.enderman.teleport', tick: '0', volume: '0.8', pitch: '0.6', every: '0' }],
      }, [
        L('disc', 'Pool', { blend: 'blend', color: 'ink', radius: '1.4 * easeOut(linear(0, 10, t))', alpha: '0.6 * a', alpha2: '0', y: '0.02', wobAmp: '0.08', wobScale: '2.5', wobSpeed: '0.15' }),
        L('smoke', 'Smoke', { count: '22', radius: '0.7', rise: '2.2', life: '30', grow: '1.8', drift: '0.25', size: '0.8', alpha: '0.55 * a' }),
        L('ring', 'Rim', {
          y: '0.04', radius: '1.3 * easeOut(linear(0, 10, t))', width: '0.04', alpha: '0.7 * a', segments: '96',
          wobAmp: '0.06', wobScale: '3', wobSpeed: '0.25', dashOn: '0.25', dashOff: '0.12', dashShift: '-t * 0.03', haloW: '4', haloA: '0.25',
        }),
        L('motes', 'Embers', { radius: '1.2', height: '2.4', count: '18', speed: '0.02', size: '0.05', color: 'core', alpha: '0.6 * a' }),
      ]),
    },
    {
      id: 'helix_aura', title: 'Helix aura', blurb: 'A looping aura: two strands wind round the caster over a slowly turning spiral. Infinite until cancelled.',
      make: () => effect({
        name: 'HelixAura', duration: 80, infinite: true, description: 'A spiralling aura round the caster (cancel it to stop).',
        palette: [{ name: 'main', hex: '#7df08a' }, { name: 'core', hex: '#eaffd9' }, { name: 'ink', hex: '#07180b' }],
        vars: [{ name: 'a', expr: 'fade(15, 0)' }, { name: 'h', expr: 'height * 1.15' }],
      }, [
        L('helix', 'Strands', {
          repeat: '2', r0: 'width * 1.6', r1: 'width * 1.1', height: 'h', turns: '2.5', width: '0.04', rotation: 't * 3 + i * 180',
          color: 'main', color2: 'core', alpha: '0.75 * a',
        }),
        L('spiral', 'Ground spiral', { y: '0.04', turns: '2', r0: '0.2', r1: '1.3', width: '0.035', rotation: '-t * 1.2', alpha: '0.5 * a', dashOn: '0.3', dashOff: '0.15', dashShift: 't * 0.02' }),
        L('ring', 'Crown', {
          y: 'h * (0.5 + 0.5 * sin(t * 0.05))', radius: 'width * 1.3', width: '0.02', color: 'core', alpha: '0.5 * a', haloW: '5', haloA: '0.25',
        }),
        L('motes', 'Motes', { radius: '1.1', height: 'h', count: '16', speed: '0.015', size: '0.05', color: 'core', alpha: '0.7 * a' }),
      ]),
    },
    {
      id: 'twin_slash', title: 'Twin slash', blurb: 'Two mirrored crescents carve down either side of the caster like closing claws, with a glowing edge and sparks.',
      make: () => effect({
        name: 'TwinSlash', duration: 14, description: 'A mirrored double slash in front of the caster.',
        palette: [{ name: 'main', hex: '#ff6b7a' }, { name: 'core', hex: '#ffe0e4' }, INK],
        vars: [{ name: 'k', expr: 'easeOut(linear(0, 5, t))' }, { name: 'a', expr: '1 - smooth(5, 14, t)' }],
        sounds: [{ id: 'minecraft:entity.player.attack.sweep', tick: '0', volume: '1', pitch: '1.2', every: '0' }],
      }, [
        L('crescent', 'Blades', {
          facing: true, z: '0.8', tilt: '0', radius: '1.6', thick: '0.4', start: '100', sweep: '160 * k', color: 'core', color2: 'main',
          alpha: 'a', mirror: true, haloW: '3', haloA: '0.3',
        }),
        L('sparks', 'Sparks', { facing: true, z: '0.8', count: '14', speed: '0.3', spread: '120', gravity: '0.02', life: '10', color: 'core', color2: 'main', alpha: 'a' }),
      ]),
    },
    {
      id: 'orb_shield', title: 'Orb shield', blurb: 'A shimmering sphere round the caster with a marching dashed equator and a hex-like grid beneath. Infinite.',
      make: () => effect({
        name: 'OrbShield', duration: 60, infinite: true, description: 'A protective sphere round the caster (cancel it to stop).',
        palette: [{ name: 'main', hex: '#8fe3ff' }, { name: 'core', hex: '#f2fdff' }, { name: 'ink', hex: '#0a1a24' }],
        params: [{ name: 'size', def: '1.6', preview: '1.6', note: 'sphere radius' }],
        vars: [{ name: 'a', expr: 'fade(10, 0)' }, { name: 'r', expr: 'size * easeOutBack(linear(0, 10, t))' }],
      }, [
        L('orb', 'Shell', { y: 'height * 0.5', size: 'r', color: 'main', color2: 'main', alpha: '0.05 * a', alpha2: '0.28 * a', wobAmp: '0.03', wobScale: '2', wobSpeed: '0.1' }),
        L('ring', 'Equator', {
          y: 'height * 0.5', radius: 'r', width: '0.03', color: 'core', alpha: '0.7 * a', segments: '96',
          dashOn: '0.4', dashOff: '0.2', dashShift: 't * 0.04', haloW: '4', haloA: '0.25',
        }),
        L('ring', 'Tilted band', {
          y: 'height * 0.5', tilt: '70', turn: 't * 2', radius: 'r', width: '0.02', alpha: '0.45 * a', segments: '96',
        }),
        L('grid', 'Floor grid', { y: '0.03', w: 'r * 2', h: 'r * 2', cellsX: '8', cellsY: '8', lineWidth: '0.02', fadeEdge: '0.9', alpha: '0.35 * a' }),
      ]),
    },
    {
      id: 'target_mark', title: 'Target mark', blurb: 'A turning reticle over a target that shows through walls (x-ray). Infinite.',
      make: () => effect({
        name: 'TargetMark', duration: 40, infinite: true, description: 'A marker over a target, visible through blocks.',
        palette: [{ name: 'main', hex: '#ff4a3d' }, { name: 'core', hex: '#ffd0b8' }, { name: 'ink', hex: '#1a0406' }],
        vars: [{ name: 'a', expr: 'fade(8, 0) * (0.75 + 0.25 * sin(t * 0.25))' }],
      }, [
        L('ring', 'Reticle', {
          anchor: 'top', orient: 'billboard', y: '0.6', radius: '0.35', width: '0.03', alpha: 'a', xray: true,
          dashOn: '0.2', dashOff: '0.09', dashShift: 't * 0.02',
        }),
        L('star', 'Pointer', {
          anchor: 'top', orient: 'billboard', y: '0.6', points: '4', r0: '0.04', r1: '0.2', rotation: 't * 3', color: 'core', alpha: 'a', xray: true,
        }),
        L('ring', 'Ground ring', { y: '0.04', radius: 'width * 1.2', width: '0.03', alpha: '0.6 * a', haloW: '4', haloA: '0.3' }),
      ]),
    },
    {
      id: 'summoning', title: 'Summoning (timeline)', blurb: 'A sequence in steps: a grid, then a seal, then a pillar and a burst. Shows off Timing and the Tracks.',
      make: () => effect({
        name: 'Summoning', duration: 90, follow: false, description: 'A summoning circle that builds up in stages.',
        palette: [{ name: 'main', hex: '#ff9a3c' }, { name: 'core', hex: '#fff1c9' }, { name: 'ink', hex: '#1f0b02' }],
        sounds: [
          { id: 'minecraft:block.enchantment_table.use', tick: '0', volume: '1', pitch: '0.8', every: '0' },
          { id: 'minecraft:block.end_portal_frame.fill', tick: '20', volume: '1', pitch: '1', every: '0' },
          { id: 'minecraft:block.respawn_anchor.charge', tick: '45', volume: '1', pitch: '0.9', every: '0' },
          { id: 'minecraft:entity.generic.explode', tick: '70', volume: '0.6', pitch: '1.4', every: '0' },
        ],
        shakeAmt: '1.5 * (1 - linear(70, 80, t)) * (t >= 70)', shakeRadius: '20',
        flashColor: 'core', flashAlpha: '0.25 * (1 - linear(70, 76, t)) * (t >= 70)', flashRadius: '24',
      }, [
        L('grid', 'Grid', { y: '0.03', w: '5 * easeOut(lp * 3)', h: '5 * easeOut(lp * 3)', cellsX: '10', cellsY: '10', alpha: '0.4', tLength: '75', tIn: '6', tOut: '10' }),
        L('star', 'Seal', { y: '0.05', points: '6', r0: '0.6', r1: '2 * easeOutBack(linear(0, 10, lt))', rotation: 'lt * 0.5', color: 'main', color2: 'core', alpha: '0.35', tStart: '20', tLength: '55', tIn: '4', tOut: '10' }),
        L('ring', 'Seal ring', { y: '0.06', radius: '2.1', width: '0.05', sweep: '360 * smooth(0, 15, lt)', alpha: '0.9', tStart: '20', tLength: '55', tOut: '10', haloW: '4', haloA: '0.3' }),
        L('tube', 'Pillar', { y1: '6 * easeOut(linear(0, 12, lt))', r0: '0.6', r1: '0.25', sides: '16', rotation: 'lt * 4', color: 'core', color2: 'main', alpha: '0.5', alpha2: '0', tStart: '45', tLength: '30', tIn: '3', tOut: '8', wobAmp: '0.04', wobScale: '2', wobSpeed: '0.3' }),
        L('rays', 'Burst', { y: '0.3', count: '24', r0: '0.5', r1: '1 + 5 * easeOut(lp)', width: '0.12', color: 'core', color2: 'main', alpha: '0.9', tStart: '70', tLength: '16', tOut: '10' }),
        L('smoke', 'Smoke', { radius: '1.6', rise: '2.5', life: '25', size: '1', alpha: '0.4', tStart: '70', tLength: '20', tIn: '2', tOut: '10' }),
      ]),
    },
    {
      id: 'cutscene_awakening', title: 'Cutscene: awakening', blurb: 'A cutscene: a circle writes itself round the player while the camera swoops down from above, then cuts to a close-up. Captions, letterbox, fades.',
      make: () => {
        const e = effect({
          name: 'Awakening', duration: 160, follow: false,
          description: 'Cutscene: a magic circle wakes under the player.',
          vars: [{ name: 'a', expr: 'fade(15, 25)' }],
          sounds: [
            { id: 'minecraft:block.beacon.activate', tick: '10', volume: '1', pitch: '0.7', every: '0' },
            { id: 'minecraft:block.amethyst_block.chime', tick: '130', volume: '1.2', pitch: '0.8', every: '0' },
          ],
        }, [
          L('disc', 'Shadow', { blend: 'blend', color: 'ink', radius: '3.2', alpha: '0.35 * a', alpha2: '0', y: '0.02' }),
          L('diagram', 'Circle', { radius: '3', points: '7', rotation: 't * 0.3', draw: 'smooth(10, 70, t)', alpha: 'a', y: '0.05' }),
          L('runeBand', 'Rising script', { radius: '2.2', bandY: '0.3 + 1.2 * smooth(60, 120, t)', count: '22', size: '0.24', rotation: 't * 1.1', fill: 'smooth(40, 90, t)', alpha: '0.8 * a' }),
          L('motes', 'Motes', { radius: '3', height: '4', count: '50', speed: '0.012', size: '0.07', alpha: '0.7 * a' }),
          L('glow', 'Glow', { anchor: 'chest', size: '1 + 0.2 * sin(t * 0.2)', alpha: '0.3 * smooth(100, 130, t) * a' }),
        ]);
        Object.assign(e.cutscene, {
          enabled: true, audience: 'subject', skippable: true, invulnerable: true, hideHud: true, bars: true,
          fadeIn: 15, fadeOut: 15, turnWithYaw: true, lookAt: true, smooth: true,
          keys: [
            { t: 0, x: 0, y: 10, z: 11, tx: 0, ty: 0.5, tz: 0, yaw: 180, pitch: 40, roll: 0, fov: 60, ease: 'linear' },
            { t: 55, x: 7, y: 4, z: 4.5, tx: 0, ty: 0.8, tz: 0, yaw: 120, pitch: 20, roll: 0, fov: 65, ease: 'smooth' },
            { t: 110, x: -3, y: 2.2, z: 6, tx: 0, ty: 1.3, tz: 0, yaw: 155, pitch: 8, roll: -4, fov: 65, ease: 'linear' },
            { t: 128, x: -2.4, y: 2, z: 5, tx: 0, ty: 1.4, tz: 0, yaw: 155, pitch: 6, roll: -2, fov: 60, ease: 'out' },
            { t: 130, x: 0.4, y: 1.7, z: 2.2, tx: 0, ty: 1.6, tz: 0, yaw: 170, pitch: 2, roll: 0, fov: 50, ease: 'cut' },
            { t: 160, x: 0.2, y: 1.72, z: 1.5, tx: 0, ty: 1.62, tz: 0, yaw: 172, pitch: 2, roll: 0, fov: 42, ease: 'out' },
          ],
          captions: [
            { t: 25, len: 55, text: 'Something stirs beneath your feet...' },
            { t: 132, len: 26, text: '...and it knows your name.' },
          ],
        });
        return M.normalize(e);
      },
    },
    {
      id: 'angel_wings', title: 'Wings of light', blurb: 'Feathered wings unfold behind the caster and beat slowly; feathers drift down, a halo turns, a title names the power.',
      make: () => effect({
        name: 'WingsOfLight', duration: 120, description: 'Wings of light unfold behind the caster.',
        palette: [{ name: 'main', hex: '#ffe6a8' }, CORE, INK],
        vars: [{ name: 'open', expr: 'easeOutBack(linear(0, 25, t))' }, { name: 'a', expr: 'fade(8, 20)' }],
        sounds: [{ id: 'minecraft:block.beacon.activate', tick: '0', volume: '1', pitch: '1.6', every: '0' },
          { id: 'minecraft:entity.phantom.flap', tick: '20', volume: '0.7', pitch: '1.4', every: '22' }],
        texts: [{ title: 'Wings of Light', sub: 'The Sun answers', tick: '12', len: '70', color: 'main', alpha: '1', pos: 'top', size: '2.5', radius: '24' }],
        vigColor: 'main', vigAlpha: '0.25 * a * (1 - smooth(40, 100, t))', vigRadius: '16',
      }, [
        L('wings', 'Wings', { span: '2.2 * open', flap: '8 + 14 * sin(t * 0.28)', fold: '30 - 10 * sin(t * 0.28)', feathers: '12', width: '0.26', alpha: '0.55 * a', alpha2: '0.12 * a' }),
        L('wings', 'Wing glow', { span: '2.25 * open', flap: '8 + 14 * sin(t * 0.28)', fold: '30 - 10 * sin(t * 0.28)', feathers: '12', width: '0.4', alpha: '0.12 * a', alpha2: '0', haloW: '0' }),
        L('petals', 'Falling feathers', { blend: 'add', anchor: 'chest', y: '-1', radius: '2', height: '3', count: '24', fall: '0.02', size: '0.12', alpha: '0.7 * a', color2: 'core' }),
        L('ring', 'Halo', { anchor: 'top', y: '0.35', radius: '0.32', width: '0.05', soft: '0.5', color: 'core', alpha: 'a', tilt: '-12', orient: 'ground' }),
        L('glow', 'Back glow', { anchor: 'chest', facing: true, z: '-0.3', size: '1.4 * open', alpha: '0.3 * a' }),
      ]),
    },
    {
      id: 'time_stop', title: 'Time stands still', blurb: 'A clock face slows over the caster, ripples freeze in the air, the screen edges darken and the words appear.',
      make: () => effect({
        name: 'TimeStop', duration: 100, follow: false, description: 'Time stops round a point.',
        palette: [{ name: 'main', hex: '#a9c6ff' }, CORE, INK],
        vars: [{ name: 'a', expr: 'fade(10, 20)' }, { name: 'slow', expr: '1 - smooth(10, 60, t)' }],
        sounds: [{ id: 'minecraft:block.bell.use', tick: '0', volume: '1', pitch: '0.6', every: '0' },
          { id: 'minecraft:block.amethyst_block.resonate', tick: '30', volume: '1', pitch: '0.5', every: '0' }],
        texts: [{ title: 'Time stands still', sub: '', tick: '20', len: '60', color: 'core', alpha: '0.9', pos: 'middle', size: '2', radius: '32' }],
        vigColor: 'ink', vigAlpha: '0.55 * a', vigRadius: '32',
        shakeAmt: '1.5 * (1 - smooth(0, 10, t))',
      }, [
        L('dial', 'Clock', { anchor: 'origin', y: '3.2', radius: '1.8', hand1: '40 + t * 4 * slow', hand2: '200 + t * 40 * slow', alpha: '0.85 * a', alpha2: 'a' }),
        L('ripples', 'Frozen ripples', { radius: '6', period: '40 + 400 * (1 - slow)', count: '5', alpha: '0.6 * a', y: '0.04' }),
        L('orbits', 'Stopped motes', { anchor: 'origin', y: '1.5', radius: '3', count: '9', speed: '3 * slow', size: '0.1', alpha: 'a', alpha2: '0.12 * a' }),
        L('grid', 'Floor grid', { w: '10', h: '10', cellsX: '10', cellsY: '10', alpha: '0.2 * a', y: '0.03', fadeEdge: '0.9' }),
      ]),
    },
    {
      id: 'binding', title: 'Binding chains', blurb: 'Chains shoot in from four sides and lock onto the target while dark tendrils rise from the ground.',
      make: () => effect({
        name: 'Binding', duration: 80, description: 'Binds the entity with chains and grasping shadow.',
        palette: [{ name: 'main', hex: '#c9b48a' }, CORE, INK],
        vars: [{ name: 'k', expr: 'easeOut(linear(0, 10, t))' }, { name: 'a', expr: 'fade(3, 15)' }],
        sounds: [{ id: 'minecraft:block.chain.place', tick: '0', volume: '1.2', pitch: '0.7', every: '0' },
          { id: 'minecraft:block.anvil.land', tick: '10', volume: '0.4', pitch: '1.6', every: '0' }],
        shakeAmt: '2 * (1 - smooth(8, 18, t)) * smooth(8, 10, t)',
      }, [
        L('chain', 'Chains', {
          repeat: '4', anchor: 'chest', blend: 'blend', color: 'main', alpha: 'a',
          x0: 'cos(i / n * TAU + 0.8) * 4', y0: '1.5', z0: 'sin(i / n * TAU + 0.8) * 4',
          x1: 'cos(i / n * TAU + 0.8) * 4 * (1 - k) + cos(i / n * TAU + 0.8) * 0.35 * k', y1: '1.5 * (1 - k)', z1: 'sin(i / n * TAU + 0.8) * 4 * (1 - k) + sin(i / n * TAU + 0.8) * 0.35 * k',
          links: '16', width: '0.045', sag: '0.3 * k', rotation: 'i * 45',
        }),
        L('tendrils', 'Grasping shadow', { radius: '1', height: '2 * easeOut(linear(5, 25, t))', count: '8', alpha: '0.85 * a', alpha2: '0.1 * a' }),
        L('ripples', 'Seal', { color: 'main', radius: '1.6', period: '30', count: '3', alpha: '0.5 * a', y: '0.03' }),
      ]),
    },
    {
      id: 'dash_trail', title: 'Dash trail', blurb: 'A streak of light that follows the caster while they move, with sparks at the feet. Set Entity moves to see it.',
      make: () => effect({
        name: 'DashTrail', duration: 60, description: 'A light trail behind a moving entity.',
        palette: [{ name: 'main', hex: '#7fd4ff' }, CORE, INK],
      }, [
        L('trail', 'Trail', { length: '12', width: '0.9', alpha: 'fade(2, 10) * 0.55', alpha2: '0' }),
        L('trail', 'Core', { length: '8', width: '0.25', color: 'core', alpha: 'fade(2, 10) * 0.9', alpha2: '0' }),
        L('trail', 'Feet', { anchor: 'origin', y: '0.1', length: '6', width: '0.4', alpha: 'fade(2, 10) * 0.4', alpha2: '0' }),
        L('sparks', 'Kick-off sparks', { anchor: 'origin', count: '20', age: 'mod(t, 12)', speed: '0.2', spread: '160', alpha: '0.8' }),
      ]),
    },
    {
      id: 'spirit_garden', title: 'Spirit garden', blurb: 'A lotus opens at the feet, spirit flames light round it and butterflies drift up.',
      make: () => effect({
        name: 'SpiritGarden', duration: 100, description: 'A blooming lotus with spirit flames and butterflies.',
        palette: [{ name: 'main', hex: '#9fffd2' }, CORE, INK],
        vars: [{ name: 'a', expr: 'fade(10, 20)' }],
        sounds: [{ id: 'minecraft:block.amethyst_block.chime', tick: '0', volume: '1', pitch: '1.4', every: '0' }],
      }, [
        L('disc', 'Shadow', { blend: 'blend', color: 'ink', radius: '1.8', alpha: '0.3 * a', alpha2: '0', y: '0.02' }),
        L('bloom', 'Lotus', { petals: '10', rings: '2', radius: '1.3', open: 'easeOut(linear(0, 35, t))', alpha: '0.55 * a', alpha2: '0.1 * a' }),
        L('flames', 'Spirit flames', { repeat: '6', orbitR: '1.6', orbitA: 'i * 60 + t * 0.5', count: '3', radius: '0.08', height: '0.5', width: '0.16', alpha: '0.8 * a * smooth(15, 30, t)' }),
        L('butterflies', 'Butterflies', { count: '8', radius: '1.6', height: '2.4', size: '0.22', alpha: '0.8 * a * smooth(25, 40, t)' }),
      ]),
    },
    {
      id: 'sword_halo', title: 'Sword halo', blurb: 'A ring of swords descends round the caster, points down, under a constellation that draws itself.',
      make: () => effect({
        name: 'SwordHalo', duration: 80, description: 'Swords gather round the caster under a star sign.',
        palette: [{ name: 'main', hex: '#ffd88a' }, CORE, INK],
        vars: [{ name: 'a', expr: 'fade(5, 15)' }, { name: 'k', expr: 'easeOut(linear(0, 25, t))' }],
        sounds: [{ id: 'minecraft:item.trident.return', tick: '0', volume: '1', pitch: '0.8', every: '0' },
          { id: 'minecraft:block.anvil.land', tick: '24', volume: '0.3', pitch: '1.8', every: '0' }],
      }, [
        L('blades', 'Swords', { count: '8', radius: '1.5', y: '2.5 - 1.6 * k', aim: '90', spinRate: '1.5', alpha: '0.85 * a', alpha2: 'a' }),
        L('blades', 'Sword glow', { count: '8', radius: '1.5', y: '2.5 - 1.6 * k', aim: '90', spinRate: '1.5', width: '0.3', alpha: '0.15 * a', alpha2: '0' }),
        L('constellation', 'Star sign', { count: '12', reveal: 'smooth(10, 50, t)', alpha: 'a', alpha2: '0.4 * a' }),
        L('ring', 'Ground ring', { radius: '1.5', width: '0.05', alpha: '0.6 * a * k', y: '0.04' }),
      ]),
    },
    {
      id: 'impact_frame', title: 'Impact frame', blurb: 'A heavy hit: a black-and-white impact frame with speed lines, a screen shockwave and cracks.',
      make: () => effect({
        name: 'ImpactFrame', duration: 40, follow: false, description: 'A heavy blow that freezes the screen for a moment.',
        palette: [{ name: 'main', hex: '#ff6b6b' }, CORE, INK],
        vars: [{ name: 'hit', expr: '1 - smooth(4, 7, t)' }, { name: 'after', expr: '1 - smooth(6, 30, t)' }],
        shakeAmt: '4 * after', postImpact: 'hit', postLines: 'hit', postInvert: 't >= 2 && t < 4 ? 1 : 0',
        postShockAmt: 'after', postShock: 'easeOut(linear(3, 20, t)) * 1.6', postChroma: '0.8 * after', postCracks: '0.6 * after',
        sounds: [{ id: 'minecraft:entity.generic.explode', tick: '0', volume: '1', pitch: '0.7', every: '0' }],
      }, [
        L('glow', 'Flash', { anchor: 'origin', y: '1', color: 'core', size: '1.5 + 3 * (1 - after)', alpha: '0.8 * after' }),
        L('ring', 'Ring', { radius: '0.5 + 6 * easeOut(linear(0, 15, t))', width: '0.2', alpha: 'after', y: '0.05' }),
      ]),
    },
  ];

  VFX.templates = TEMPLATES;
})(typeof window !== 'undefined' ? window : globalThis);
