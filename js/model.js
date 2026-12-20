/*
 * VFX Studio - the effect model: layer types, their fields and defaults.
 * An effect is plain JSON (saved as .vfx.json and embedded in exported Java), so keep this format stable: add
 * fields with defaults rather than renaming them (normalize() fills in anything missing).
 */
(function (root) {
  'use strict';
  const VFX = root.VFX || (root.VFX = {});

  const ANCHORS = [
    ['origin', 'Origin (feet / effect position)'],
    ['chest', 'Chest (60% of height)'],
    ['eye', 'Eyes'],
    ['top', 'Top of head'],
    ['hand', 'Hand (in front of the eyes)'],
    ['end', 'End point (directional effects)'],
  ];
  const ORIENTS = [
    ['ground', 'Ground (flat, horizontal)'],
    ['billboard', 'Billboard (faces the camera)'],
    ['axis', 'Upright, turns to the camera'],
    ['facing', 'Upright, faces where the entity faces'],
    ['look', 'Faces along the entity\'s look'],
    ['path', 'Faces along the start → end path'],
  ];
  const ANCHOR_JAVA = ['ORIGIN', 'CHEST', 'EYE', 'TOP', 'HAND', 'END'];
  const ORIENT_JAVA = ['GROUND', 'BILLBOARD', 'AXIS_BILLBOARD', 'FACING', 'LOOK', 'PATH'];

  // prop helper: [key, label, default, kind, help]
  const P = (key, label, def, kind = 'expr', help = '', options = null) => ({ key, label, def, kind, help, options });

  /** Build / dissolve orders of model layers (index = VfxCanvas.MODEL_UP …). */
  const MODEL_ORDERS = [['up', 'Bottom → top'], ['down', 'Top → bottom'], ['out', 'Centre → out'], ['random', 'Scattered']];

  /**
   * Layer types. call(a) builds the canvas call from compiled arguments: a.<prop> for each prop, a.c1 / a.c2 / a.c3
   * for the colour slots. The same text works in Java and JavaScript.
   */
  const TYPES = {
    ring: {
      label: 'Ring', icon: '◯', group: 'Shapes',
      desc: 'A ring or arc round the layer\'s centre. Sweep < 360 makes an arc; animate start for a spinning arc.',
      props: [P('radius', 'Radius', '1.5'), P('width', 'Width', '0.06'), P('start', 'Arc start °', '0', 'deg'),
        P('sweep', 'Sweep °', '360', 'deg', 'how much of the circle is drawn'), P('segments', 'Segments', '64', 'int'),
        P('soft', 'Softness', '0', 'expr', '0 = hard band, 1 = feathered edges (a glow ring)')],
      colors: [['Colour (arc start)'], ['Arc end colour', true]],
      call: (a) => `c.ring(f, ${a.radius}, ${a.width}, ${a.start}, ${a.sweep}, ${a.segments}, ${a.soft}, ${a.c1}, ${a.c2})`,
    },
    disc: {
      label: 'Disc', icon: '●', group: 'Shapes',
      desc: 'A filled disc, centre colour fading to the edge colour. Ink discs make shadows and scorch marks.',
      props: [P('radius', 'Radius', '1.5'), P('segments', 'Segments', '48', 'int')],
      colors: [['Centre colour'], ['Edge colour', true, '', '0']],
      call: (a) => `c.disc(f, ${a.radius}, ${a.segments}, ${a.c1}, ${a.c2})`,
    },
    polygon: {
      label: 'Polygon / star', icon: '⬠', group: 'Shapes',
      desc: 'A regular polygon outline (step 1) or star polygon (step 2: 5 sides = pentagram, 6 = hexagram).',
      props: [P('radius', 'Radius', '1.2'), P('sides', 'Sides', '5', 'int'), P('step', 'Step', '2', 'int', '1 = polygon, 2+ = star'),
        P('rotation', 'Rotation °', '0', 'deg'), P('width', 'Line width', '0.04')],
      colors: [['Colour']],
      call: (a) => `c.polygon(f, ${a.radius}, ${a.sides}, ${a.step}, ${a.rotation}, ${a.width}, ${a.c1})`,
    },
    rect: {
      label: 'Panel', icon: '▭', group: 'Shapes',
      desc: 'A rectangle centred on the layer: pages, windows, cards, light sheets.',
      props: [P('w', 'Width', '1'), P('h', 'Height', '0.6')],
      colors: [['Bottom colour'], ['Top colour', true]],
      defaults: { orient: 'billboard', anchor: 'chest' },
      call: (a) => `c.rect(f, ${a.w}, ${a.h}, ${a.c1}, ${a.c2})`,
    },
    stroke: {
      label: 'Stroke', icon: '╱', group: 'Shapes',
      desc: 'A straight line lying in the layer\'s plane, from (x0, y0) to (x1, y1).',
      props: [P('x0', 'From x', '-1'), P('y0', 'From y', '0'), P('x1', 'To x', '1'), P('y1', 'To y', '0'), P('width', 'Width', '0.05')],
      colors: [['Start colour'], ['End colour', true]],
      call: (a) => `c.stroke(f, ${a.x0}, ${a.y0}, ${a.x1}, ${a.y1}, ${a.width}, ${a.c1}, ${a.c2})`,
    },
    sparkle: {
      label: 'Sparkle', icon: '✦', group: 'Shapes',
      desc: 'A four-pointed glint.',
      props: [P('size', 'Size', '0.5'), P('rotation', 'Rotation °', '0', 'deg')],
      colors: [['Colour']],
      defaults: { orient: 'billboard', anchor: 'chest' },
      call: (a) => `c.sparkle(f, ${a.size}, ${a.rotation}, ${a.c1})`,
    },
    glow: {
      label: 'Glow', icon: '☀', group: 'Shapes',
      desc: 'A soft round glow that always faces the camera. Use additive blend for light, ink for shadow.',
      props: [P('size', 'Radius', '0.8')],
      colors: [['Colour']],
      defaults: { anchor: 'chest' },
      call: (a) => `c.glow(f, 0f, 0f, 0f, ${a.size}, ${a.c1})`,
      jsCall: (a) => `c.glow(f, 0, 0, 0, ${a.size}, ${a.c1})`,
    },
    rune: {
      label: 'Rune', icon: 'ᚱ', group: 'Glyphs',
      desc: 'One glyph of a made-up script. Each seed gives a different glyph; the same seed always the same one.',
      props: [P('size', 'Size', '0.5'), P('rotation', 'Rotation °', '0', 'deg'), P('runeSeed', 'Glyph seed', 'seed', 'seed'),
        P('width', 'Line width', '0.04')],
      colors: [['Colour']],
      defaults: { orient: 'billboard', anchor: 'top', y: '0.5' },
      call: (a) => `c.rune(f, 0f, 0f, ${a.size}, ${a.rotation}, ${a.runeSeed}, ${a.width}, ${a.c1})`,
      jsCall: (a) => `c.rune(f, 0, 0, ${a.size}, ${a.rotation}, ${a.runeSeed}, ${a.width}, ${a.c1})`,
    },
    runeCircle: {
      label: 'Rune circle', icon: '⊛', group: 'Glyphs',
      desc: 'Runes round a circle, standing on it. Animate fill 0 → 1 to write them in.',
      props: [P('radius', 'Radius', '1.4'), P('count', 'Count', '16', 'int'), P('size', 'Rune size', '0.22'),
        P('rotation', 'Rotation °', 't * 0.5', 'deg'), P('runeSeed', 'Glyph seed', 'seed', 'seed'), P('width', 'Line width', '0.025'),
        P('fill', 'Fill', '1', 'expr', '0..1 - how many runes are written')],
      colors: [['Colour']],
      call: (a) => `c.runeCircle(f, ${a.radius}, ${a.count}, ${a.size}, ${a.rotation}, ${a.runeSeed}, ${a.width}, ${a.fill}, ${a.c1})`,
    },
    runeBand: {
      label: 'Rune band', icon: '☰', group: 'Glyphs',
      desc: 'Runes standing round a cylinder at a height, facing outward: a belt of script round a tower or a body.',
      props: [P('radius', 'Radius', '1.2'), P('bandY', 'Height', '1'), P('count', 'Count', '20', 'int'), P('size', 'Rune size', '0.3'),
        P('rotation', 'Rotation °', 't', 'deg'), P('runeSeed', 'Glyph seed', 'seed', 'seed'), P('width', 'Line width', '0.03'),
        P('fill', 'Fill', '1')],
      colors: [['Colour']],
      call: (a) => `c.runeBand(f, ${a.radius}, ${a.bandY}, ${a.count}, ${a.size}, ${a.rotation}, ${a.runeSeed}, ${a.width}, ${a.fill}, ${a.c1})`,
    },
    diagram: {
      label: 'Magic circle', icon: '✡', group: 'Glyphs',
      desc: 'A complete magic circle: double ring, rune band, ticks, an inscribed star. Animate draw 0 → 1 to draw it in.',
      props: [P('radius', 'Radius', '2'), P('points', 'Star points', '5', 'int', '0 = no star'), P('rotation', 'Rotation °', 't * 0.3', 'deg'),
        P('runeSeed', 'Glyph seed', 'seed', 'seed'), P('draw', 'Draw', 'smooth(0, 30, t)', 'expr', '0..1 - draws the circle in'),
        P('width', 'Line width ×', '1')],
      colors: [['Colour']],
      call: (a) => `c.diagram(f, ${a.radius}, ${a.points}, ${a.rotation}, ${a.runeSeed}, ${a.draw}, ${a.width}, ${a.c1})`,
    },
    eye: {
      label: 'Eye', icon: '◉', group: 'Glyphs',
      desc: 'An eye: two lids, iris and pupil. Animate open 0 → 1; look moves the iris sideways.',
      props: [P('w', 'Width', '1.6'), P('h', 'Height', '0.8'), P('open', 'Open', 'smooth(0, 12, t)', 'expr', '0 closed .. 1 open'),
        P('look', 'Look', 'sin(t * 0.05) * 0.6', 'expr', '-1 .. 1')],
      colors: [['Lid colour'], ['Iris colour', true]],
      defaults: { orient: 'billboard', anchor: 'top', y: '1.2' },
      call: (a) => `c.eyeMark(f, ${a.w}, ${a.h}, ${a.open}, ${a.look}, ${a.c1}, ${a.c2})`,
    },
    brackets: {
      label: 'Brackets', icon: '⌜', group: 'Glyphs',
      desc: 'Four corner brackets round a box: targeting, scanning, framing.',
      props: [P('w', 'Width', '1'), P('h', 'Height', '2'), P('length', 'Corner length', '0.25'), P('lineWidth', 'Line width', '0.03')],
      colors: [['Colour']],
      defaults: { orient: 'axis', anchor: 'chest' },
      call: (a) => `c.brackets(f, ${a.w}, ${a.h}, ${a.length}, ${a.lineWidth}, ${a.c1})`,
    },
    line: {
      label: 'Line (3D)', icon: '│', group: '3D',
      desc: 'A line between two points that always faces the camera. Repeat it for rays, cracks, spokes.',
      props: [P('x0', 'From x', '0'), P('y0', 'From y', '0'), P('z0', 'From z', '0'),
        P('x1', 'To x', '0'), P('y1', 'To y', '2'), P('z1', 'To z', '0'), P('width', 'Width', '0.06')],
      colors: [['Start colour'], ['End colour', true]],
      call: (a) => `c.line(f, ${a.x0}, ${a.y0}, ${a.z0}, ${a.x1}, ${a.y1}, ${a.z1}, ${a.width}, ${a.c1}, ${a.c2})`,
    },
    path: {
      label: 'Curve', icon: '∿', group: '3D',
      desc: 'A curve through points you describe with s (0 at the start, 1 at the end): spirals, waves, threads, trails. ' +
        'x, y, z, width and the alphas can all use s.',
      props: [P('samples', 'Samples', '48', 'int', 'how many segments the curve has'),
        P('px', 'x(s)', 'cos(s * TAU * 2 + t * 0.1) * (1.5 - s)', 'path'), P('py', 'y(s)', 's * 3', 'path'),
        P('pz', 'z(s)', 'sin(s * TAU * 2 + t * 0.1) * (1.5 - s)', 'path'), P('width', 'Width(s)', '0.08 * (1 - s * 0.7)', 'path')],
      colors: [['Start colour'], ['End colour', true]],
      pathAlpha: true,
      call: null, // emitted by the compiler (it is a loop)
    },
    bolt: {
      label: 'Lightning', icon: 'ϟ', group: '3D',
      desc: 'A jagged bolt between two points: wide glow under a thin core. Change the seed over time to make it flicker.',
      props: [P('x0', 'From x', '0'), P('y0', 'From y', '8'), P('z0', 'From z', '0'),
        P('x1', 'To x', '0'), P('y1', 'To y', '0'), P('z1', 'To z', '0'), P('segments', 'Segments', '14', 'int'),
        P('jag', 'Jaggedness', '0.6'), P('width', 'Width', '0.07'), P('boltSeed', 'Shape seed', 'seed + floor(t / 2)', 'seed')],
      colors: [['Core colour'], ['Glow colour', true, '', '0.25']],
      call: (a) => `c.bolt(f, ${a.x0}, ${a.y0}, ${a.z0}, ${a.x1}, ${a.y1}, ${a.z1}, ${a.segments}, ${a.jag}, ${a.width}, ${a.boltSeed}, ${a.c1}, ${a.c2})`,
    },
    curtain: {
      label: 'Curtain', icon: '▥', group: '3D',
      desc: 'An upright wall of light round the centre, fading upward, wavering with noise. Domain edges, auras, pillars.',
      props: [P('radius', 'Radius', '3'), P('height', 'Height', '2.5'), P('segments', 'Segments', '64', 'int'),
        P('noise', 'Noise', '0.6', 'expr', '0 = even, 1 = strongly broken up'), P('flow', 'Flow', 't * 0.03', 'expr', 'moves the noise; use t')],
      colors: [['Bottom colour'], ['Top colour', true, '', '0']],
      call: (a) => `c.curtain(f, ${a.radius}, ${a.height}, ${a.segments}, ${a.noise}, ${a.flow}, ${a.c1}, ${a.c2})`,
    },
    dome: {
      label: 'Dome', icon: '◠', group: '3D',
      desc: 'A wire dome (or sphere) of meridians and parallels. Animate draw 0 → 1 to raise it from the ground.',
      props: [P('radius', 'Radius', '5'), P('meridians', 'Meridians', '12', 'int'), P('parallels', 'Parallels', '4', 'int'),
        P('draw', 'Draw', 'smooth(0, 30, t)'), P('width', 'Line width', '0.05'), P('rotation', 'Rotation °', 't * 0.2', 'deg'),
        P('sphere', 'Full sphere', false, 'bool')],
      colors: [['Colour']],
      call: (a) => `c.dome(f, ${a.radius}, ${a.meridians}, ${a.parallels}, ${a.draw}, ${a.width}, ${a.rotation}, ${a.sphere}, ${a.c1})`,
    },
    prism: {
      label: 'Prism / tower', icon: '⬡', group: '3D',
      desc: 'A tapering polygonal tube: pillars, towers, spires, cages. Faces fade bottom → top; edges are optional lines.',
      props: [P('sides', 'Sides', '8', 'int'), P('radius', 'Bottom radius', '1'), P('radius2', 'Top radius', '0.8'),
        P('height', 'Height', '6'), P('rotation', 'Rotation °', '0', 'deg'), P('edgeWidth', 'Edge width', '0.06', 'expr', '0 = no edges')],
      colors: [['Faces (bottom)'], ['Faces (top)', true, '', '0.1'], ['Edge colour', true]],
      call: (a) => `c.prism(f, ${a.sides}, ${a.radius}, ${a.radius2}, ${a.height}, ${a.rotation}, ${a.c1}, ${a.c2}, ${a.edgeWidth}, ${a.c3})`,
    },
    motes: {
      label: 'Motes', icon: '⁘', group: 'Particles',
      desc: 'Points of light drifting up (or down, with negative speed) inside a cylinder.',
      props: [P('count', 'Count', '30', 'int'), P('radius', 'Radius', '2'), P('height', 'Height', '3'),
        P('speed', 'Speed', '0.02', 'expr', 'cycles per tick; negative sinks'), P('size', 'Size', '0.08'), P('moteSeed', 'Seed', 'seed', 'seed')],
      colors: [['Colour']],
      call: (a) => `c.motes(f, ${a.count}, ${a.radius}, ${a.height}, ${a.speed}, ${a.size}, ${a.moteSeed}, ${a.c1})`,
    },
    rays: {
      label: 'Rays / starburst', icon: '✺', group: 'Shapes',
      desc: 'Spokes of light from an inner to an outer radius: sun bursts, impact flashes, halos. Jitter makes them ragged.',
      props: [P('count', 'Count', '16', 'int'), P('r0', 'Inner radius', '0.3'), P('r1', 'Outer radius', '2'),
        P('width', 'Width', '0.08'), P('taper', 'Taper', '1', 'expr', '0 = even width, 1 = sharp points'),
        P('jitter', 'Jitter', '0.4', 'expr', '0 = even, 1 = ragged lengths and spacing'), P('rotation', 'Rotation °', 't * 0.5', 'deg'),
        P('raySeed', 'Seed', 'seed', 'seed')],
      colors: [['Root colour'], ['Tip colour', true, '', '0']],
      call: (a) => `c.rays(f, ${a.count}, ${a.r0}, ${a.r1}, ${a.width}, ${a.taper}, ${a.jitter}, ${a.rotation}, ${a.raySeed}, ${a.c1}, ${a.c2})`,
    },
    spiral: {
      label: 'Spiral', icon: '꩜', group: 'Shapes',
      desc: 'A flat spiral from an inner to an outer radius: vortices, portals, hypnotic marks.',
      props: [P('turns', 'Turns', '3'), P('r0', 'Inner radius', '0.1'), P('r1', 'Outer radius', '2'), P('width', 'Width', '0.05'),
        P('segments', 'Segments', '96', 'int'), P('rotation', 'Rotation °', 't * 2', 'deg')],
      colors: [['Inner colour'], ['Outer colour', true, '', '0']],
      call: (a) => `c.spiral(f, ${a.turns}, ${a.r0}, ${a.r1}, ${a.width}, ${a.segments}, ${a.rotation}, ${a.c1}, ${a.c2})`,
    },
    waveRing: {
      label: 'Wave ring', icon: '〰', group: 'Shapes',
      desc: 'A ring whose edge ripples in and out: shockwaves, sound, unstable barriers. Whole numbers of waves close it.',
      props: [P('radius', 'Radius', '1.5 + t * 0.05'), P('amp', 'Wave height', '0.15'), P('waves', 'Waves', '8'),
        P('phase', 'Phase °', 't * 10', 'deg', 'animate it to make the waves travel'), P('width', 'Width', '0.05'),
        P('segments', 'Segments', '128', 'int')],
      colors: [['Trough colour'], ['Crest colour', true]],
      call: (a) => `c.waveRing(f, ${a.radius}, ${a.amp}, ${a.waves}, ${a.phase}, ${a.width}, ${a.segments}, ${a.c1}, ${a.c2})`,
    },
    grid: {
      label: 'Grid', icon: '#', group: 'Shapes',
      desc: 'A lattice of cells that fades out toward its edge: scans, wards, holograms, floor plans.',
      props: [P('w', 'Width', '4'), P('h', 'Height', '4'), P('cellsX', 'Cells across', '8', 'int'), P('cellsY', 'Cells down', '8', 'int'),
        P('lineWidth', 'Line width', '0.02'), P('fadeEdge', 'Edge fade', '0.6', 'expr', '0 = hard edge, 1 = fades from the middle')],
      colors: [['Colour']],
      call: (a) => `c.grid(f, ${a.w}, ${a.h}, ${a.cellsX}, ${a.cellsY}, ${a.lineWidth}, ${a.fadeEdge}, ${a.c1})`,
    },
    crescent: {
      label: 'Crescent / slash', icon: '☾', group: 'Shapes',
      desc: 'A blade-shaped arc, thick in the middle and sharp at both tips: sword slashes, claw marks, moons.',
      props: [P('radius', 'Radius', '1.8'), P('thick', 'Thickness', '0.45'), P('start', 'Arc start °', '30', 'deg'),
        P('sweep', 'Sweep °', '120 * easeOut(linear(0, 5, t))', 'deg'), P('segments', 'Segments', '48', 'int'),
        P('soft', 'Softness', '0.7', 'expr', 'feathers the inner edge')],
      colors: [['Start colour'], ['End colour', true]],
      defaults: { anchor: 'chest', orient: 'facing', tilt: '-90' },
      call: (a) => `c.crescent(f, ${a.radius}, ${a.thick}, ${a.start}, ${a.sweep}, ${a.segments}, ${a.soft}, ${a.c1}, ${a.c2})`,
    },
    star: {
      label: 'Star (filled)', icon: '★', group: 'Shapes',
      desc: 'A filled star: tips at the outer radius, notches at the inner one. Flares, holy marks, glints.',
      props: [P('points', 'Points', '5', 'int'), P('r0', 'Inner radius', '0.4'), P('r1', 'Outer radius', '1.2'),
        P('rotation', 'Rotation °', '90', 'deg')],
      colors: [['Centre colour'], ['Tip colour', true, '', '0.2']],
      call: (a) => `c.star(f, ${a.points}, ${a.r0}, ${a.r1}, ${a.rotation}, ${a.c1}, ${a.c2})`,
    },
    cracks: {
      label: 'Cracks', icon: '⌇', group: 'Shapes',
      desc: 'Jagged cracks spreading from the centre, with forks. Animate grow 0 → 1; ink on the ground for broken earth.',
      props: [P('count', 'Arms', '7', 'int'), P('length', 'Length', '3'), P('branches', 'Forks per arm', '2', 'int'),
        P('jag', 'Jaggedness', '0.8'), P('crackSeed', 'Seed', 'seed', 'seed'), P('width', 'Width', '0.08'),
        P('grow', 'Grow', 'easeOut(linear(0, 12, t))', 'expr', '0..1 - how far the cracks have run')],
      colors: [['Colour']],
      defaults: { y: '0.02', blend: 'blend', color: 'ink', alpha: 'fade(0, 20) * 0.85' },
      call: (a) => `c.cracks(f, ${a.count}, ${a.length}, ${a.branches}, ${a.jag}, ${a.crackSeed}, ${a.width}, ${a.grow}, ${a.c1})`,
    },
    orb: {
      label: 'Orb', icon: '◍', group: '3D',
      desc: 'A sphere that always faces the camera: dim core, bright rim (a bubble, a shield, a planet, an eye of power).',
      props: [P('size', 'Radius', '0.8')],
      colors: [['Core colour'], ['Rim colour', true]],
      defaults: { anchor: 'chest', alpha: 'fade(5, 10) * 0.3', alpha2: 'fade(5, 10)' },
      call: (a) => `c.orb(f, 0f, 0f, 0f, ${a.size}, ${a.c1}, ${a.c2})`,
      jsCall: (a) => `c.orb(f, 0, 0, 0, ${a.size}, ${a.c1}, ${a.c2})`,
    },
    tube: {
      label: 'Tube / cone', icon: '⏃', group: '3D',
      desc: 'A solid round tube or cone between two points: beams of matter, horns, spikes, funnels.',
      props: [P('x0', 'From x', '0'), P('y0', 'From y', '0'), P('z0', 'From z', '0'),
        P('x1', 'To x', '0'), P('y1', 'To y', '3'), P('z1', 'To z', '0'),
        P('r0', 'Start radius', '0.5'), P('r1', 'End radius', '0.05'), P('sides', 'Sides', '12', 'int'), P('rotation', 'Rotation °', '0', 'deg')],
      colors: [['Start colour'], ['End colour', true, '', '0']],
      call: (a) => `c.tube(f, ${a.x0}, ${a.y0}, ${a.z0}, ${a.x1}, ${a.y1}, ${a.z1}, ${a.r0}, ${a.r1}, ${a.sides}, ${a.rotation}, ${a.c1}, ${a.c2})`,
    },
    helix: {
      label: 'Helix', icon: '➰', group: '3D',
      desc: 'A spiral climbing upward round the centre: wrapping energy, rising winds, DNA, coils. Repeat it with rotation i * 360 / n.',
      props: [P('r0', 'Bottom radius', '1'), P('r1', 'Top radius', '0.6'), P('height', 'Height', '3'), P('turns', 'Turns', '3'),
        P('width', 'Width', '0.05'), P('segments', 'Segments', '96', 'int'), P('rotation', 'Rotation °', 't * 4', 'deg')],
      colors: [['Bottom colour'], ['Top colour', true, '', '0']],
      call: (a) => `c.helix(f, ${a.r0}, ${a.r1}, ${a.height}, ${a.turns}, ${a.width}, ${a.segments}, ${a.rotation}, ${a.c1}, ${a.c2})`,
    },
    shards: {
      label: 'Crystal shards', icon: '◆', group: '3D',
      desc: 'Shaded four-sided spikes jutting from the centre: ice, crystal, bone, obsidian. Grow them with the length.',
      props: [P('count', 'Count', '12', 'int'), P('radius', 'Start radius', '0.2'), P('length', 'Length', '1.6 * easeOutBack(linear(0, 8, t))'),
        P('width', 'Thickness', '0.35'), P('spread', 'Spread °', '100', 'deg', 'how far from straight up; 360 = every way'),
        P('rotation', 'Rotation °', '0', 'deg'), P('shardSeed', 'Seed', 'seed', 'seed')],
      colors: [['Root colour'], ['Tip colour', true]],
      defaults: { blend: 'blend', alpha: 'fade(3, 10) * 0.85' },
      call: (a) => `c.shards(f, ${a.count}, ${a.radius}, ${a.length}, ${a.width}, ${a.spread}, ${a.rotation}, ${a.shardSeed}, ${a.c1}, ${a.c2})`,
    },
    trail: {
      label: 'Motion trail', icon: '➶', group: '3D',
      desc: 'A ribbon through where the layer\'s point was over the last ticks: dashes, leaps, fast swings. It only shows while ' +
        'the entity moves - try Motion in the Preview panel.',
      props: [P('length', 'Length (ticks)', '10', 'expr', 'how far back the trail reaches'), P('samples', 'Samples', '24', 'int'),
        P('width', 'Width', '0.5'), P('taper', 'Taper', '1', 'expr', '0 = even width, 1 = thins to a point')],
      colors: [['Head colour'], ['Tail colour', true, '', '0']],
      defaults: { anchor: 'chest', alpha: 'fade(3, 10) * 0.7' },
      call: (a) => `c.trail(f, ${a.length}, ${a.samples}, ${a.width}, ${a.taper}, ${a.c1}, ${a.c2})`,
    },
    chain: {
      label: 'Chain', icon: '⛓', group: '3D',
      desc: 'A chain of links between two points, sagging in the middle: bindings, seals, anchors, prisoners.',
      props: [P('x0', 'From x', '-2'), P('y0', 'From y', '2'), P('z0', 'From z', '0'),
        P('x1', 'To x', '2'), P('y1', 'To y', '2'), P('z1', 'To z', '0'), P('links', 'Links', '14', 'int'),
        P('width', 'Thickness', '0.035'), P('sag', 'Sag', '0.4', 'expr', 'how far the middle hangs down'),
        P('rotation', 'Rotation °', '0', 'deg', 'turns every link round the chain')],
      colors: [['Start colour'], ['End colour', true]],
      call: (a) => `c.chain(f, ${a.x0}, ${a.y0}, ${a.z0}, ${a.x1}, ${a.y1}, ${a.z1}, ${a.links}, ${a.width}, ${a.sag}, ${a.rotation}, ${a.c1}, ${a.c2})`,
    },
    petals: {
      label: 'Falling petals', icon: '❀', group: 'Particles',
      desc: 'Petals, leaves, feathers or ash drifting down and tumbling. Negative fall makes them rise.',
      props: [P('count', 'Count', '40', 'int'), P('radius', 'Radius', '3'), P('height', 'Height', '4'),
        P('fall', 'Fall', '0.03', 'expr', 'blocks per tick; negative rises'), P('size', 'Size', '0.18'),
        P('sway', 'Sway', '0.4', 'expr', 'blocks they drift sideways'), P('petalSeed', 'Seed', 'seed', 'seed')],
      colors: [['Colour'], ['Second colour', true, 'core']],
      defaults: { blend: 'blend', alpha: 'fade(10, 15)' },
      call: (a) => `c.petals(f, ${a.count}, ${a.radius}, ${a.height}, ${a.fall}, ${a.size}, ${a.sway}, ${a.petalSeed}, ${a.c1}, ${a.c2})`,
    },
    ripples: {
      label: 'Ripples', icon: '◎', group: 'Shapes',
      desc: 'Rings spreading from the centre and fading, one after another: water, ground pulses, sonar, a heartbeat.',
      props: [P('count', 'Rings', '4', 'int', 'how many are spreading at once'), P('radius', 'Radius', '3'),
        P('period', 'Period (ticks)', '40', 'expr', 'how long one ring takes to reach the radius'),
        P('width', 'Width', '0.08'), P('soft', 'Softness', '0.6')],
      colors: [['Colour (new ring)'], ['Colour (dying ring)', true]],
      defaults: { y: '0.02' },
      call: (a) => `c.ripples(f, ${a.count}, ${a.radius}, ${a.period}, ${a.width}, ${a.soft}, ${a.c1}, ${a.c2})`,
    },
    tendrils: {
      label: 'Tendrils', icon: '⺌', group: '3D',
      desc: 'Tapering tendrils rising from a circle and curling inward, swaying: roots, tentacles, grasping shadow, vines.',
      props: [P('count', 'Count', '7', 'int'), P('radius', 'Radius', '1.2'), P('height', 'Height', '3 * easeOut(linear(0, 20, t))'),
        P('curl', 'Curl (turns)', '0.35'), P('sway', 'Sway', '0.5'), P('width', 'Width', '0.16'), P('tendrilSeed', 'Seed', 'seed', 'seed')],
      colors: [['Root colour'], ['Tip colour', true, '', '0.2']],
      defaults: { blend: 'blend', color: 'ink', alpha: 'fade(5, 15) * 0.9' },
      call: (a) => `c.tendrils(f, ${a.count}, ${a.radius}, ${a.height}, ${a.curl}, ${a.sway}, ${a.width}, ${a.tendrilSeed}, ${a.c1}, ${a.c2})`,
    },
    vortex: {
      label: 'Vortex', icon: '🌀', group: '3D',
      desc: 'A twisting funnel of streaks, narrow at the foot and wide at the top, with bright bands running up it: whirlwinds, drains, summoning.',
      props: [P('strands', 'Strands', '8', 'int'), P('r0', 'Bottom radius', '0.4'), P('r1', 'Top radius', '2.2'), P('height', 'Height', '4'),
        P('twist', 'Twist (turns)', '1.2'), P('spinRate', 'Spin °/tick', '6'), P('flow', 'Flow', '0.04', 'expr', 'bands per tick running up; 0 = even'),
        P('width', 'Width', '0.05')],
      colors: [['Bottom colour'], ['Top colour', true, '', '0.2']],
      call: (a) => `c.vortex(f, ${a.strands}, ${a.r0}, ${a.r1}, ${a.height}, ${a.twist}, ${a.spinRate}, ${a.flow}, ${a.width}, ${a.c1}, ${a.c2})`,
    },
    dial: {
      label: 'Clock dial', icon: '🕰', group: 'Glyphs',
      desc: 'A clock face: double rim, marks and two hands. Turn the hands with t for time slowing, racing or running back.',
      props: [P('radius', 'Radius', '1.6'), P('marks', 'Marks', '12', 'int'), P('hand1', 'Short hand °', 't * 0.5', 'deg'),
        P('hand2', 'Long hand °', 't * 6', 'deg'), P('width', 'Line width', '0.035')],
      colors: [['Face colour'], ['Hands colour', true, 'core']],
      defaults: { orient: 'billboard', anchor: 'top', y: '1.4' },
      call: (a) => `c.dial(f, ${a.radius}, ${a.marks}, ${a.hand1}, ${a.hand2}, ${a.width}, ${a.c1}, ${a.c2})`,
    },
    orbits: {
      label: 'Orbits', icon: '⚛', group: '3D',
      desc: 'Bodies circling the centre on tilted orbits, with the orbits drawn faintly: atoms, planets, satellites of power.',
      props: [P('count', 'Bodies', '5', 'int'), P('radius', 'Radius', '1.6'), P('orbitTilt', 'Tilt °', '35', 'deg', 'how far the orbits lean'),
        P('speed', 'Speed °/tick', '4'), P('size', 'Body size', '0.14'), P('orbitSeed', 'Seed', 'seed', 'seed')],
      colors: [['Body colour'], ['Orbit colour', true, '', '0.25']],
      defaults: { anchor: 'chest' },
      call: (a) => `c.orbits(f, ${a.count}, ${a.radius}, ${a.orbitTilt}, ${a.speed}, ${a.size}, ${a.orbitSeed}, ${a.c1}, ${a.c2})`,
    },
    wings: {
      label: 'Wings', icon: '𓆩', group: 'Shapes',
      desc: 'A pair of feathered wings: a curved arm, hanging secondaries, primaries fanning to the tip and short coverts on top. ' +
        'Animate the flap to beat them; fold sweeps them back for depth. Behind an entity: Facing orientation, z -0.25.',
      props: [P('span', 'Span', '2', 'expr', 'how far each wing reaches'), P('feathers', 'Feathers', '11', 'int', 'per wing, not counting the coverts'),
        P('flap', 'Flap °', '10 + 15 * sin(t * 0.2)', 'deg', 'raises the wings; animate it to beat them'),
        P('fold', 'Fold °', '25', 'deg', 'sweeps the wings back: 0 = flat, 80 = folded behind'),
        P('width', 'Feather width', '0.24')],
      colors: [['Root colour'], ['Tip colour', true, '', '0.3']],
      defaults: { anchor: 'chest', orient: 'facing', facing: true, y: '0.2', z: '-0.25', alpha: 'fade(8, 10) * 0.85' },
      call: (a) => `c.wings(f, ${a.span}, ${a.feathers}, ${a.flap}, ${a.fold}, ${a.width}, ${a.c1}, ${a.c2})`,
    },
    constellation: {
      label: 'Constellation', icon: '✧', group: 'Glyphs',
      desc: 'Stars scattered over a disc, joined one by one into a figure as Reveal goes 0 → 1: star charts, fate, divination, a sky sign.',
      props: [P('count', 'Stars', '14', 'int'), P('radius', 'Radius', '1.6'),
        P('reveal', 'Reveal', 'smooth(5, 40, t)', 'expr', '0 = no lines, 1 = every line drawn'),
        P('starSize', 'Star size', '0.12'), P('twinkle', 'Twinkle', '0.5', 'expr', '0..1'), P('lineW', 'Line width', '0.02'),
        P('starSeed', 'Seed', 'seed', 'seed')],
      colors: [['Star colour'], ['Line colour', true, '', '0.45']],
      defaults: { orient: 'billboard', anchor: 'top', y: '1.2', color: 'core' },
      call: (a) => `c.constellation(f, ${a.count}, ${a.radius}, ${a.reveal}, ${a.starSize}, ${a.twinkle}, ${a.lineW}, ${a.starSeed}, ${a.c1}, ${a.c2})`,
    },
    bloom: {
      label: 'Bloom', icon: '✿', group: 'Shapes',
      desc: 'A flower opening: rings of pointed petals that stand up as a bud (Open 0) and lie flat (Open 1). Lotus seats, blessings, life magic.',
      props: [P('petals', 'Petals', '8', 'int', 'per ring'), P('rings', 'Rings', '2', 'int'), P('radius', 'Length', '1.2'),
        P('open', 'Open', 'easeOut(linear(0, 30, t))', 'expr', '0 = closed bud, 1 = flat'),
        P('cup', 'Cup', '0.2', 'expr', 'how far the tips curl up'), P('rotation', 'Rotation °', 't * 0.3', 'deg')],
      colors: [['Heart colour'], ['Tip colour', true, '', '0.15']],
      defaults: { y: '0.05', alpha: 'fade(5, 10) * 0.6' },
      call: (a) => `c.bloom(f, ${a.petals}, ${a.rings}, ${a.radius}, ${a.open}, ${a.cup}, ${a.rotation}, ${a.c1}, ${a.c2})`,
    },
    blades: {
      label: 'Blades', icon: '⚔', group: '3D',
      desc: 'Floating swords on a turning ring, with guards and grips: a sword halo, a blade barrier, a rain of swords pointing down.',
      props: [P('count', 'Blades', '6', 'int'), P('radius', 'Ring radius', '1.4'), P('length', 'Length', '1.1'),
        P('width', 'Width', '0.12'), P('aim', 'Aim °', '90', 'deg', '0 = point out, 90 = down, -90 = up, 180 = in'),
        P('spinRate', 'Spin °/tick', '2'), P('bob', 'Bob', '0.08', 'expr', 'how far each floats up and down'),
        P('rotation', 'Rotation °', '0', 'deg')],
      colors: [['Hilt colour'], ['Tip colour', true, 'core']],
      defaults: { anchor: 'chest', y: '0.6', alpha: 'fade(5, 10) * 0.85' },
      call: (a) => `c.blades(f, ${a.count}, ${a.radius}, ${a.length}, ${a.width}, ${a.aim}, ${a.spinRate}, ${a.bob}, ${a.rotation}, ${a.c1}, ${a.c2})`,
    },
    flames: {
      label: 'Flames', icon: '🔥', group: '3D',
      desc: 'Tongues of flame rising from a circle (or one spot with radius 0), licking and swaying: fires, burning auras, candles, spirit flames.',
      props: [P('count', 'Tongues', '9', 'int'), P('radius', 'Radius', '0.5'), P('height', 'Height', '1.2'),
        P('width', 'Width', '0.35'), P('flicker', 'Flicker', '0.6', 'expr', '0 = still, 1 = wild'), P('flameSeed', 'Seed', 'seed', 'seed')],
      colors: [['Base colour'], ['Tip colour', true, '', '0']],
      defaults: { alpha: 'fade(5, 10) * 0.8' },
      call: (a) => `c.flames(f, ${a.count}, ${a.radius}, ${a.height}, ${a.width}, ${a.flicker}, ${a.flameSeed}, ${a.c1}, ${a.c2})`,
    },
    butterflies: {
      label: 'Butterflies', icon: '🦋', group: 'Particles',
      desc: 'Butterflies (or moths, bats, far-off birds) wandering round the centre with beating wings. Ink blend makes dark ones.',
      props: [P('count', 'Count', '10', 'int'), P('radius', 'Radius', '2'), P('height', 'Height', '2.5'),
        P('speed', 'Speed °/tick', '1.5'), P('size', 'Size', '0.3'), P('flySeed', 'Seed', 'seed', 'seed')],
      colors: [['Colour'], ['Second colour', true, 'core']],
      defaults: { alpha: 'fade(10, 15) * 0.85' },
      call: (a) => `c.butterflies(f, ${a.count}, ${a.radius}, ${a.height}, ${a.speed}, ${a.size}, ${a.flySeed}, ${a.c1}, ${a.c2})`,
    },
    featherBurst: {
      label: 'Feather burst', icon: '🪶', group: 'Particles',
      desc: 'Feathers thrown out from the centre, slowed by the air, then tumbling down. Age is the time since the burst: mod(t, 40) repeats it.',
      props: [P('count', 'Count', '24', 'int'), P('age', 'Age', 't', 'expr', 'ticks since the burst: t, or mod(t, 40) to repeat'),
        P('speed', 'Speed', '0.2', 'expr', 'blocks per tick at the start'), P('fall', 'Fall', '0.015', 'expr', 'blocks per tick they sink'),
        P('life', 'Life (ticks)', '50'), P('size', 'Size', '0.35'), P('featherSeed', 'Seed', 'seed', 'seed')],
      colors: [['Colour'], ['Second colour', true]],
      defaults: { anchor: 'chest', color: 'core', alpha: '0.85' },
      call: (a) => `c.featherBurst(f, ${a.count}, ${a.age}, ${a.speed}, ${a.fall}, ${a.life}, ${a.size}, ${a.featherSeed}, ${a.c1}, ${a.c2})`,
    },
    pillar: {
      label: 'Light pillar', icon: '▮', group: '3D',
      desc: 'A soft shaft of light rising from the ground, narrowing and fading as it climbs, its width gently breathing: blessings, a holy spot, a summoning point.',
      props: [P('radius', 'Width', '0.6', 'expr', 'half its width at the foot'), P('height', 'Height', '3'),
        P('core', 'Core', '0.35', 'expr', 'a brighter centre this wide (0..1, 0 = none)'), P('flicker', 'Flicker', '0.3', 'expr', '0 = still, 1 = breathing hard')],
      colors: [['Foot colour'], ['Top colour', true, '', '0']],
      defaults: { alpha: 'fade(10, 15) * 0.45' },
      call: (a) => `c.pillar(f, ${a.radius}, ${a.height}, ${a.core}, ${a.flicker}, ${a.c1}, ${a.c2})`,
    },
    shockwave: {
      label: 'Shockwave', icon: '◠', group: '3D',
      desc: 'A dome swelling out from an impact and fading as it goes, with a ring where it meets the ground. Age is the time since the hit: mod(t, 30) repeats it.',
      props: [P('radius', 'Radius', '3', 'expr', 'how far it gets'), P('domeH', 'Dome height', '0.5', 'expr', 'times its radius: 1 = a half sphere, 0 = only the ring'),
        P('age', 'Age', 't', 'expr', 'ticks since the hit'), P('life', 'Life (ticks)', '18'), P('width', 'Ring width', '0.15')],
      colors: [['Dome colour', false, '', ''], ['Ring colour', true, 'core']],
      defaults: { alpha: '0.35', alpha2: '0.9' },
      call: (a) => `c.shockwave(f, ${a.radius}, ${a.domeH}, ${a.age}, ${a.life}, ${a.width}, ${a.c1}, ${a.c2})`,
    },
    sigil: {
      label: 'Sigil trace', icon: '✍', group: 'Glyphs',
      desc: 'A sigil drawn stroke by stroke by a glowing pen point as Draw goes 0 → 1. Strokes join points on a circle, a smaller circle and the centre; the seed picks the sigil.',
      props: [P('radius', 'Radius', '1.2'), P('strokes', 'Strokes', '9', 'int'), P('draw', 'Draw', 'smooth(0, 30, t)', 'expr', '0 = nothing, 1 = finished'),
        P('width', 'Line width', '0.04'), P('sigilSeed', 'Seed', 'seed', 'seed')],
      colors: [['Line colour'], ['Pen colour', true, 'core']],
      defaults: { y: '0.05', alpha: 'fade(5, 10)' },
      call: (a) => `c.sigil(f, ${a.radius}, ${a.strokes}, ${a.draw}, ${a.width}, ${a.sigilSeed}, ${a.c1}, ${a.c2})`,
    },
    embers: {
      label: 'Embers', icon: '·', group: 'Particles',
      desc: 'Small glowing specks rising from the ground, swaying, twinkling and shrinking as they climb: fire, cinders, spirit sparks.',
      props: [P('count', 'Count', '30', 'int'), P('radius', 'Radius', '1'), P('height', 'Height', '2.5'),
        P('speed', 'Speed', '0.04', 'expr', 'blocks per tick'), P('size', 'Size', '0.14'), P('sway', 'Sway', '0.3'), P('emberSeed', 'Seed', 'seed', 'seed')],
      colors: [['Low colour'], ['High colour', true, '', '0.6']],
      defaults: { alpha: 'fade(10, 15)' },
      call: (a) => `c.embers(f, ${a.count}, ${a.radius}, ${a.height}, ${a.speed}, ${a.size}, ${a.sway}, ${a.emberSeed}, ${a.c1}, ${a.c2})`,
    },
    modelWire: {
      label: 'Model (wireframe)', icon: '⬡', group: 'Models',
      desc: 'An OBJ model (Effect tab → Models) drawn as glowing lines. Its edges build in as Build goes 0 → 1, with a bright ' +
        'front: summoning, scanning, a construct taking shape. Upright on the ground; Size is its largest side in blocks.',
      props: [P('model', 'Model', '', 'model'), P('size', 'Size', '2', 'expr', 'blocks across the model\'s largest side'),
        P('build', 'Build', 'smooth(0, 40, t)', 'expr', '0 = nothing, 1 = every edge drawn'),
        P('buildDir', 'Build order', 'up', 'choice', '', MODEL_ORDERS),
        P('glow', 'Front glow', '0.1', 'expr', 'how far behind the build front the front colour fades (0 = none)'),
        P('width', 'Line width', '0.025'), P('dots', 'Vertex dots', '0', 'expr', 'size of a dot on every vertex (0 = none)')],
      colors: [['Line colour'], ['Front colour', true, 'core']],
      defaults: { alpha: 'fade(5, 10) * 0.8' },
      call: (a) => `c.modelWire(f, ${a.model}, ${a.size}, ${a.build}, ${a.buildDir}, ${a.glow}, ${a.width}, ${a.dots}, ${a.c1}, ${a.c2})`,
    },
    modelSolid: {
      label: 'Model (solid)', icon: '⬢', group: 'Models',
      desc: 'An OBJ model (Effect tab → Models) drawn solid with its texture, shaded, with a glowing rim and a dissolve. ' +
        'Ink blend = a solid body; Light = a ghostly, additive one. Upright on the ground; Size is its largest side in blocks.',
      props: [P('model', 'Model', '', 'model'), P('size', 'Size', '2', 'expr', 'blocks across the model\'s largest side'),
        P('useTexture', 'Use its texture', true, 'bool'),
        P('shade', 'Shading', '0.6', 'expr', '0 = flat, 1 = full light and shadow'),
        P('rimPower', 'Rim sharpness', '2.5', 'expr', 'higher = a thinner rim of light'),
        P('dissolve', 'Dissolve', '0', 'expr', '0 = whole, 1 = gone'),
        P('dissolveDir', 'Dissolve order', 'random', 'choice', '', MODEL_ORDERS),
        P('edge', 'Dissolve edge', '0.08', 'expr', 'width of the glowing edge where it dissolves')],
      colors: [['Tint', false, 'core'], ['Rim colour', true, '', '0.7'], ['Dissolve edge colour', true, 'core']],
      defaults: { blend: 'blend', color: 'core', alpha: 'fade(5, 10)' },
      call: (a) => `c.modelSolid(f, ${a.model}, ${a.size}, ${a.light}, ${a.useTexture}, ${a.shade}, ${a.rimPower}, ${a.dissolve}, ${a.dissolveDir}, ${a.edge}, ${a.c1}, ${a.c2}, ${a.c3})`,
    },
    sparks: {
      label: 'Sparks', icon: '✳', group: 'Particles',
      desc: 'A burst of streaking sparks with speed, drag and gravity. Age is the time since the burst: mod(t, 20) repeats it.',
      props: [P('count', 'Count', '40', 'int'), P('age', 'Age', 't', 'expr', 'ticks since the burst: t, or mod(t, 20) to repeat'),
        P('speed', 'Speed', '0.35', 'expr', 'blocks per tick'), P('spread', 'Spread °', '140', 'deg', 'round the up axis; 360 = every way'),
        P('gravity', 'Gravity', '0.02'), P('drag', 'Drag', '0.08'), P('life', 'Life (ticks)', '20'),
        P('length', 'Streak (ticks)', '2'), P('width', 'Width', '0.04'), P('sparkSeed', 'Seed', 'seed', 'seed')],
      colors: [['Head colour'], ['Tail colour', true, '', '0']],
      defaults: { anchor: 'chest', alpha: '1' },
      call: (a) => `c.sparks(f, ${a.count}, ${a.age}, ${a.speed}, ${a.spread}, ${a.gravity}, ${a.drag}, ${a.life}, ${a.length}, ${a.width}, ${a.sparkSeed}, ${a.c1}, ${a.c2})`,
    },
    smoke: {
      label: 'Smoke / mist', icon: '☁', group: 'Particles',
      desc: 'Soft puffs rising, growing and drifting. Ink (blend) for smoke, light (add) for mist, steam or spirit glow.',
      props: [P('count', 'Count', '16', 'int'), P('radius', 'Radius', '1'), P('rise', 'Rise', '2'), P('life', 'Life (ticks)', '40'),
        P('grow', 'Growth', '1.5'), P('drift', 'Drift', '0.4'), P('size', 'Size', '0.7'), P('smokeSeed', 'Seed', 'seed', 'seed')],
      colors: [['Colour']],
      defaults: { blend: 'blend', color: 'ink', alpha: 'fade(10, 15) * 0.5' },
      call: (a) => `c.smoke(f, ${a.count}, ${a.radius}, ${a.rise}, ${a.life}, ${a.grow}, ${a.drift}, ${a.size}, ${a.smokeSeed}, ${a.c1})`,
    },
  };

  const GROUPS = ['Shapes', 'Glyphs', '3D', 'Particles', 'Models'];

  /** Expression snippets offered next to fields, by field kind. */
  const PRESETS = {
    any: [
      ['Grow in (0 → 1 over 20 ticks)', 'easeOut(linear(0, 20, t))'],
      ['Over the whole effect (0 → 1)', 'life'],
      ['Pulse', '0.75 + 0.25 * sin(t * 0.3)'],
      ['Keyframes', 'keys(t, 0,0, 10,1, 30,1, 40,0)'],
      ['Random per copy', 'hash(seed + i)'],
      ['Spread over copies (0 → 1)', 'i / n'],
      ['Shrink out at the end', '1 - smooth(T - 10, T, t)'],
    ],
    alpha: [
      ['Fade in 5, out 10', 'fade(5, 10)'],
      ['Flash (bright, then fade)', '1 - smooth(0, 12, t)'],
      ['Flicker', '0.6 + 0.4 * noise(t * 0.4 + i)'],
      ['Pulse', 'fade(5, 10) * (0.7 + 0.3 * sin(t * 0.3))'],
    ],
    deg: [
      ['Spin slowly', 't * 0.5'],
      ['Spin fast', 't * 4'],
      ['Spin the other way', '-t * 1'],
      ['Around the circle by copy', 'i * 360 / n'],
      ['Random angle per copy', 'hash(seed + i) * 360'],
    ],
    int: [['Fixed', '16'], ['Grows over time', '1 + floor(linear(0, 20, t) * 15)']],
    seed: [['Effect seed', 'seed'], ['Different per copy', 'seed + i * 13'], ['Re-roll every 2 ticks', 'seed + floor(t / 2)']],
    path: [
      ['Spiral', 'cos(s * TAU * 3 + t * 0.1) * (1 - s) * 2'],
      ['Wave', 'sin(s * TAU * 2 + t * 0.2) * 0.3'],
      ['Straight up', 's * 4'],
      ['Taper', '0.08 * (1 - s)'],
    ],
  };

  let nextId = 1;
  const uid = () => `L${Date.now().toString(36)}${(nextId++).toString(36)}`;

  function newLayer(type, overrides) {
    const def = TYPES[type];
    const layer = {
      id: uid(), name: def.label, type, enabled: true, blend: 'add', visible: '1', repeat: '1', note: '',
      anchor: 'origin', facing: false, x: '0', y: '0', z: '0', orient: 'ground',
      turn: '0', tilt: '0', roll: '0', spin: '0', scale: '1',
      color: 'main', alpha: 'fade(5, 10)', color2: '', alpha2: '', color3: '', alpha3: '',
      // colour blending: colour N mixes toward colorNTo by colorNK (0..1)
      colorTo: '', colorK: '0.5', color2To: '', color2K: '0.5', color3To: '', color3K: '0.5',
      // timing (effect ticks): when the layer shows, its fades and its own clock
      tStart: '0', tLength: '', tIn: '0', tOut: '0', tSpeed: '1',
      // style
      opacity: '1', haloW: '0', haloA: '0.35', wobAmp: '0', wobScale: '2', wobSpeed: '0.1',
      dashOn: '0', dashOff: '0.15', dashShift: '0', mirror: false, xray: false,
      // orbit: moves the layer round the anchor on a horizontal circle
      orbitR: '0', orbitA: '0',
    };
    def.props.forEach((p) => { layer[p.key] = p.def; });
    (def.colors || []).forEach((slot, i) => {
      if (i > 0 && slot[2] !== undefined) layer['color' + (i + 1)] = slot[2];
      if (i > 0 && slot[3] !== undefined) layer['alpha' + (i + 1)] = slot[3];
    });
    Object.assign(layer, def.defaults || {}, overrides || {});
    return layer;
  }

  function newEffect() {
    return {
      format: 'vfx-studio', version: 2,
      name: 'NewEffect', pkg: 'de.jakob.lotm.rendering.vfxkit.effects', description: '',
      duration: 60, infinite: false, follow: true, hideFirstPerson: false, directional: false,
      idConst: '', idNumber: 200,
      palette: [
        { name: 'main', hex: '#8cadff' },
        { name: 'core', hex: '#ffffff' },
        { name: 'ink', hex: '#0b0d1a' },
      ],
      params: [],
      vars: [],
      layers: [],
      // whole-effect size and opacity (expressions)
      gSize: '1', gOpacity: '1',
      // events: sounds at ticks, camera shake and a screen tint for viewers nearby
      sounds: [],
      shakeAmt: '0', shakeRadius: '24',
      flashColor: 'core', flashAlpha: '0', flashRadius: '24',
      // OBJ models used by model layers: { name, obj: key of the OBJ text, tex: key of the PNG or '' } (the data itself
      // lives in the studio's model store and in saved .vfx.json files, not in the design)
      models: [],
      // vignette: darkened (or tinted) screen edges for viewers nearby
      vigColor: 'ink', vigAlpha: '0', vigRadius: '24',
      postImpact: '0', postLines: '0', postGrey: '0', postInvert: '0', postShockAmt: '0', postShock: '0',
      postZoom: '0', postWarp: '0', postChroma: '0', postCracks: '0', postCenter: 'effect', postRadius: '24',
      // screen text (titles) and other effects played from this one
      texts: [], spawns: [],
      // cutscene: a camera path and who watches it (off = a plain effect)
      cutscene: newCutscene(),
    };
  }

  const AUDIENCES = [
    ['subject', 'Only the player it is played on'],
    ['radius', 'Every player within a radius'],
    ['dimension', 'Every player in the dimension'],
  ];

  function newCutscene() {
    return {
      enabled: false, id: '',
      audience: 'subject', radius: 64,
      skippable: true, invulnerable: true,
      hideHud: true, bars: true, fadeIn: 10, fadeOut: 10,
      turnWithYaw: true, lookAt: false, smooth: true,
      keys: [], captions: [], commands: [],
    };
  }

  const COMMAND_AS = [
    ['server', 'The server, at the cutscene'],
    ['subject', 'The player it is played on'],
    ['viewers', 'Each player watching'],
  ];

  function newCommand(t) {
    return { t: Math.round(t || 0), cmd: 'say The cutscene reached this tick', as: 'server' };
  }

  const TEXT_POS = [['top', 'Top'], ['middle', 'Middle'], ['bottom', 'Bottom']];
  const POST_KEYS = ['postGrey', 'postInvert', 'postImpact', 'postLines', 'postZoom', 'postWarp', 'postShock', 'postShockAmt', 'postChroma', 'postCracks'];

  function newText(tick) {
    return { title: 'Title text', sub: '', tick: String(Math.round(tick || 0)), len: '60', color: 'core', alpha: '1', pos: 'middle', size: '2', radius: '0' };
  }

  function newSpawn(tick) {
    return { id: '0', tick: String(Math.round(tick || 0)), every: '0', x: '0', y: '0', z: '0', duration: '0', follow: true };
  }

  function newCaption(t) {
    return { t: Math.round(t || 0), len: 60, text: 'Caption text' };
  }

  /** The cutscene's file name: its id, or the effect name in snake_case. */
  function cutsceneId(e) {
    const own = String((e.cutscene && e.cutscene.id) || '').trim();
    if (own) return own;
    const base = String(e.name || 'cutscene').replace(/[^A-Za-z0-9_]/g, '').replace(/(Effect|Cutscene)$/, '') || 'cutscene';
    return base.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
  }

  function newSound() {
    return { id: 'minecraft:block.beacon.activate', tick: '0', volume: '1', pitch: '1', every: '0' };
  }

  /** Fills in missing fields (older files, hand-written JSON). */
  function normalize(effect) {
    const base = newEffect();
    const e = Object.assign(base, effect || {});
    e.palette = (e.palette || []).map((c) => ({ name: String(c.name), hex: String(c.hex || '#ffffff') }));
    e.params = (e.params || []).map((p) => ({ name: String(p.name), def: String(p.def ?? '0'), preview: String(p.preview ?? p.def ?? '0'), note: String(p.note || '') }));
    e.vars = (e.vars || []).map((v) => ({ name: String(v.name), expr: String(v.expr ?? '0') }));
    e.sounds = (e.sounds || []).map((x) => Object.assign(newSound(), x, {
      id: String(x.id || ''), tick: String(x.tick ?? '0'), volume: String(x.volume ?? '1'),
      pitch: String(x.pitch ?? '1'), every: String(x.every ?? '0'),
    }));
    ['gSize', 'gOpacity', 'shakeAmt', 'shakeRadius', 'flashAlpha', 'flashRadius', 'flashColor', 'vigColor', 'vigAlpha', 'vigRadius']
      .forEach((k) => { e[k] = String(e[k]); });
    POST_KEYS.concat(['postRadius']).forEach((k) => { e[k] = String(e[k]); });
    if (e.postCenter !== 'screen') e.postCenter = 'effect';
    e.texts = (e.texts || []).map((x) => {
      const o = Object.assign(newText(0), x);
      ['title', 'sub', 'tick', 'len', 'color', 'alpha', 'size', 'radius'].forEach((k) => { o[k] = String(o[k] ?? ''); });
      if (!TEXT_POS.some((p) => p[0] === o.pos)) o.pos = 'middle';
      return o;
    });
    e.spawns = (e.spawns || []).map((x) => {
      const o = Object.assign(newSpawn(0), x);
      ['id', 'tick', 'every', 'x', 'y', 'z', 'duration'].forEach((k) => { o[k] = String(o[k] ?? '0'); });
      o.follow = !!o.follow;
      return o;
    });
    // a saved .vfx.json carries its models' data: into the model store with it, not into the design
    if (e.modelData) {
      if (VFX.modelStore) VFX.modelStore.absorb(e.modelData);
      delete e.modelData;
    }
    e.models = (e.models || []).filter((m) => m && m.name).map((m) => ({ name: String(m.name), obj: String(m.obj || ''), tex: String(m.tex || '') }));
    e.layers = (e.layers || []).filter((l) => TYPES[l.type]).map((l) => {
      const src = Object.assign({}, l);
      // version 1 runeBand used "y" for both its height and the layer's placement
      if (src.type === 'runeBand' && src.bandY === undefined && src.y !== undefined) src.bandY = src.y;
      const fresh = newLayer(l.type);
      const out = Object.assign(fresh, src);
      if (!out.id) out.id = uid();
      return out;
    });
    const cs = Object.assign(newCutscene(), e.cutscene || {});
    cs.enabled = !!cs.enabled;
    cs.id = String(cs.id || '');
    cs.audience = AUDIENCES.some((a) => a[0] === cs.audience) ? cs.audience : 'subject';
    ['radius', 'fadeIn', 'fadeOut'].forEach((k) => { cs[k] = Number(cs[k]); if (!Number.isFinite(cs[k])) cs[k] = newCutscene()[k]; });
    ['skippable', 'invulnerable', 'hideHud', 'bars', 'turnWithYaw', 'lookAt', 'smooth'].forEach((k) => { cs[k] = !!cs[k]; });
    cs.keys = (cs.keys || []).map((k) => {
      const o = VFX.camera ? VFX.camera.newKey(0) : {};
      Object.keys(o).forEach((f) => { if (f !== 'ease' && k[f] !== undefined) o[f] = Number(k[f]) || 0; });
      if (k.fov !== undefined) o.fov = Number(k.fov) || 70;
      o.ease = String(k.ease || 'linear');
      return o;
    });
    cs.captions = (cs.captions || []).map((c) => ({ t: Number(c.t) || 0, len: Number(c.len ?? 60) || 0, text: String(c.text ?? '') }));
    cs.commands = (cs.commands || []).map((c) => ({
      t: Number(c.t) || 0, cmd: String(c.cmd ?? ''), as: COMMAND_AS.some((a) => a[0] === c.as) ? c.as : 'server',
    }));
    e.cutscene = cs;
    e.duration = Math.max(1, Math.round(Number(e.duration) || 60));
    e.idNumber = Math.max(0, Math.round(Number(e.idNumber) || 0));
    return e;
  }

  /** A model's file name: lower-case letters, digits and _ (it becomes vfx_models/<name>.obj in the mod). */
  function modelName(raw) {
    const n = String(raw || '').toLowerCase().replace(/\.obj$/, '').replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
    return n || 'model';
  }

  function className(e) {
    let n = String(e.name || 'Effect').replace(/[^A-Za-z0-9_]/g, '');
    if (!/^[A-Za-z]/.test(n)) n = 'Fx' + n;
    if (!/Effect$/.test(n)) n += 'Effect';
    return n.charAt(0).toUpperCase() + n.slice(1);
  }

  function constName(e) {
    if (e.idConst && /^[A-Z][A-Z0-9_]*$/.test(e.idConst)) return e.idConst;
    return className(e).replace(/Effect$/, '').replace(/([a-z0-9])([A-Z])/g, '$1_$2').toUpperCase() || 'MY_EFFECT';
  }

  VFX.model = {
    ANCHORS, ORIENTS, ANCHOR_JAVA, ORIENT_JAVA, TYPES, GROUPS, PRESETS,
    uid, newLayer, newEffect, newSound, normalize, className, constName,
    AUDIENCES, newCutscene, newCaption, cutsceneId,
    COMMAND_AS, newCommand, TEXT_POS, newText, newSpawn, MODEL_ORDERS, modelName, POST_KEYS,
  };
})(typeof window !== 'undefined' ? window : globalThis);
