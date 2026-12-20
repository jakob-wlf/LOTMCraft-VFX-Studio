# VFX Studio

A small in-browser editor for LOTMCraft's code-drawn effects (magic circles, runes, rings, lightning, domes, curves…).
You design the effect with a live 3D preview, then export a Java class that draws exactly the same thing in game.

No install, no build: open **`/index.html`** in Chrome, Edge or Firefox.
(Or run `node vfx-studio/serve.js` and open http://localhost:5178.)

## Workflow

1. **New…** and pick a template, or build up layers with **+ Add**. Each layer is one shape.
2. Tweak the selected layer on the right. Every number is an *expression*:
   `2`, `t * 3`, `easeOut(linear(0, 20, t)) * radius`, `keys(t, 0,0, 10,1, 30,1, 40,0)`.
   `t` is the time in ticks. Drag a field's label sideways to nudge a number; **▾** lists common expressions.
   The **Reference** tab lists every name and function.
   **▾ → Edit as keyframes…** draws any value as a curve (it writes `keys()` / `lkeys()`, so it stays editable),
   and expression fields suggest names and functions as you type.
3. **Export Java** shows five copy-paste steps:
   1. save the class to `src/main/java/de/jakob/lotm/rendering/vfxkit/effects/<Name>Effect.java`,
   2. add an id to `EffectIds`,
   3. register it in `EffectRegistry`,
   4. test it in game with `/vfx play <id>` (op; restart the client first so it has the new class),
   5. play it from the ability with `EffectManager` (the snippet matches the effect's settings).

The design is embedded in the exported Java (the `// vfx-studio:` lines at the bottom), so **Open…** on the `.java`
file brings it back for editing. Don't hand-edit exported classes; change them in the studio and export again.
Work also autosaves in the browser, and **Save** writes a `.vfx.json`.

## Concepts

| | |
|---|---|
| **Layer** | One primitive. Shapes: ring, disc, polygon, panel, stroke, sparkle, glow, rays/starburst, spiral, wave ring, grid, crescent/slash, filled star, ground cracks, ripples, wings, bloom. Glyphs: rune, rune circle, rune band, magic circle, eye, brackets, clock dial, constellation, sigil trace. 3D: line, curve, lightning, curtain, dome, prism/tower, orb, tube/cone, helix, crystal shards, motion trail, chain, tendrils, vortex, orbits, blades, flames, light pillar, shockwave. Particles: motes, sparks (thrown, with gravity and drag), smoke puffs, falling petals, butterflies, feather burst, embers. Models: OBJ wireframe, OBJ solid. |
| **Light / Ink** | Light layers are additive (glows; they can't darken). Ink layers use normal blending (shadows, smoke). Ink is always drawn before light. |
| **Repeat** | Copies of a layer. Each copy has `i` (0…n-1) and `n`: `spin = i * 360 / n` spreads them round a circle; `hash(seed + i)` varies them. |
| **Anchor** | Origin (feet / play position), chest, eyes, top of head, hand, or the end point. |
| **Orientation** | The plane flat shapes lie in: ground, billboard (faces the camera), upright-turning-to-camera, facing (entity front), look direction, start→end path. Tilt / roll / spin / turn / scale adjust it. |
| **Params** | Numbers the ability passes in `EffectParams` (radius, strength…), used like variables. The preview value is only for the editor. |
| **Variables** | Shared formulas, e.g. `a = fade(5, 10)`, `grow = easeOut(linear(0, 20, t))`. |
| **Start → end** | Directional effects (chains, strikes between targets): played with two points; use `endX/endY/endZ`, the End anchor and the Path orientation. Params then start at index 6. |
| **Timing** | Per layer: start tick, length (empty = to the end), fade in/out and speed. Inside the layer `lt` is its own time and `lp` its progress 0 → 1. The **Tracks** under the preview show every layer as a bar you can drag and trim. |
| **Style** | Per layer: opacity, glow (a soft wide copy behind lines/rings/curves/crescents), wobble (flowing distortion), dashes (with a moving offset), mirror (a left-right flipped copy) and *show through blocks* (x-ray passes). Each colour can **blend toward** another palette colour by an amount. |
| **Orbit** | Moves a layer round its anchor on a flat circle (radius, angle) without touching its orientation. |
| **Whole effect** | One size and one opacity for everything (handy with a param). |
| **Sounds** | Any sound id at a tick, optionally repeating; played at the effect for everyone nearby. ♪ marks in the Tracks. |
| **Screen** | Camera shake, a screen tint and a vignette for players near the effect, all expressions over time with a fall-off radius (client-side, `VfxScreenFx`). |
| **Screen shaders** | Post-processing of the whole picture for players near the effect: impact frame (black-and-white silhouette), speed lines, desaturate, invert, a shockwave ring, zoom blur, distortion, colour split and cracks. Each is an amount from 0 (off) to about 1 over time; the centre is the effect's place on screen or the screen centre. In game `VfxScreenFx` runs `shaders/post/vfx_screen.json`; the preview runs the same shader (`POST_FS` in `viewport.js` is a twin of `vfx_screen.fsh`: change both). Try the **Impact frame** template. |
| **Screen text** | Titles with an optional subtitle on the screens of players near the effect, at a tick for a number of ticks (top / middle / bottom, size, colour; lang keys work). Bars in the Tracks. |
| **Play effects** | Starts other registered effects (by EffectIds number) at ticks, optionally repeating, at an offset or on the same entity: combine studio effects with hand-written ones. ▶ marks in the Tracks. |
| **Models** | Wavefront OBJ files (plus an optional PNG texture) loaded in the Effect tab. **Model (wireframe)** builds the edges in as glowing lines; **Model (solid)** draws the textured, shaded mesh with a rim light and a dissolve (additive as Light). The design only names the models; their data lives in the browser (IndexedDB) and in saved .vfx.json files (`modelData`). In game they load from `assets/lotmcraft/vfx_models/<name>.obj` and `textures/vfx_models/<name>.png` (`VfxModels`, reloaded with F3+T); Export lists the files. Sample models to try (crystals, sword, rune ring, orb, obelisk, tree, knot) are in `samples/models/`, made by `make_samples.py`. |
| **Motion trail** | A layer that draws a ribbon through where its point was over the last ticks. In game `VfxEffect` records the origin every tick; the preview uses **Entity moves**. Nothing shows while the entity stands still. |

## Cutscenes

The **Cutscene** tab turns an effect into a cutscene: the viewers' camera flies a path while everything from the Layer and
Effect tabs (layers, sounds, shake, tint) plays at the place it is played, or on the player it is played on.

- **Camera path**: frame a shot in the preview, scrub to a tick, press **+ Key from view**. Keys are relative to the play
  position (the stand-in's feet) and show as ◆ in the Tracks (drag to retime). Each key has a position, yaw / pitch (or a
  look-at point), roll, FOV and an ease for how the camera arrives (linear, in-out, in, out, or a hard *cut*). Smooth paths
  are Catmull-Rom splines; **Turn with the player** turns the path (and the effect) to the facing it is played with.
- **🎥 Look through** (key **6**) shows the viewers' view with the letterbox, fades, captions and skip hint; the path and the
  camera's frustum are drawn in the scene otherwise.
- **Who sees it**: only the player it is played on, every player within a radius (max 512 blocks), or the whole dimension.
- **While watching**: skippable (hold Sneak) or forced, invulnerable or not, HUD hidden, letterbox, fade in / out.
- **Captions**: subtitle lines at ticks (a lang key works too).
- **Commands**: server commands at ticks (`summon`, `setblock`, `give`, `tp`…), run with op level 2 once per showing, even if
  viewers skip: as the server at the play position, as the player it is played on, or once per viewer (`@s` = them). They
  stay on the server (not sent to clients). ⌘ marks in the Tracks; the preview lists them as their tick passes.

Export writes the effect class (only if the cutscene draws or plays anything) and `data/lotmcraft/cutscenes/<id>.json`, which
carries the design, so **Open…** on it brings the cutscene back. In game: `/cutscene play <id> [players] [subject|radius|dimension] [radius]`,
`/cutscene at <id> <pos> [yaw]`, `/cutscene stop [players]`, `/cutscene list` (op), or from code
`CutsceneManager.play(id, serverPlayer)` / `CutsceneManager.play(id, level, pos, yaw, subjectOrNull[, audience, radius])` /
`CutsceneManager.stop(player)`. Cutscene files reload with `/reload`. The camera only sees chunks the viewer has loaded, so
keep paths within their view distance.

`js/camera.js` and `cutscene/CameraPath.java` are twins (the path the preview flies is the one the game flies): change both.

Built-in names: `t T life seed height width eye yaw endX endY endZ PI TAU` (+ `i n lt lp` in layers, `s` in curves).
Angles in fields are degrees; `sin`/`cos` take radians (`rad()` converts). Minecraft axes: y up, +z south, yaw 0 faces +z.

## How it fits together

```
vfx-studio/                    the editor (plain JS, no dependencies)
  js/expr.js                   expression parser -> JavaScript (preview) and Java (export)
  js/compiler.js               effect JSON -> preview draw function + Java class + snippets
  js/model.js, templates.js    layer types / defaults, starting templates
  js/canvas.js, vfxmath.js     JS twins of VfxCanvas / VfxMath (what the preview draws with); canvas.js also parses OBJ
  js/models.js                 the OBJ / texture data of model layers (IndexedDB, bundled into saved files)
  js/camera.js                 JS twin of cutscene/CameraPath (cutscene camera paths)
  js/viewport.js, ui.js        WebGL preview, editor UI
  js/tools.js                  timeline tracks, keyframe curve editor, autocomplete, WebM recording
  cli.js                       node cli.js export|check|snippets|templates ...

src/main/java/de/jakob/lotm/rendering/vfxkit/
  VfxEffect                    base class of exported effects (an ActiveEffect): sets up the canvas, runs the passes
  VfxCanvas, VfxFrame          the drawing primitives, layer styles (glow, dash, wobble…) and placement maths
  VfxMath                      the expression functions (static-imported by exported classes)
  VfxRenderTypes               the blend / additive render types, x-ray copies without depth test, textured model types
  VfxModel, VfxModels          OBJ parser (twin of parseObj in canvas.js) and the client cache that loads them
  VfxScreenFx                  client camera shake, screen tint, vignette, screen text and sounds fired by effects
command/VfxCommand             /vfx play|at|path|stop for testing effects by id

src/main/java/de/jakob/lotm/cutscene/
  CutsceneDefinition           a cutscene file (data/<ns>/cutscenes/*.json): settings, camera keys, captions
  CameraPath                   samples the camera path (twin of js/camera.js)
  CutsceneManager              loads the files, plays / stops cutscenes, keeps viewers safe and in place
  CutsceneNetwork              play / stop / skip packets
  client/CutsceneClient        flies the camera, holds input, draws letterbox, fades, captions, skip hint
command/CutsceneCommand        /cutscene play|at|stop|list
```

The preview and the game run the same structure: `compiler.js` emits the same statements to both backends, and
`canvas.js` / `vfxmath.js` are line-for-line twins of `VfxCanvas.java` / `VfxMath.java` (integer hashing included,
so random layouts match). The preview also does its maths in 32-bit floats like Java (`Math.fround`), so even
hashed and dashed layouts land on the same vertices. **If you change a primitive or a math function, change both twins.**

Passes: blend, then additive, then (only when a layer shows through blocks) blend and additive again without the
depth test. Sounds, shake and tint are worked out in the first pass only. Solid model layers with a texture add one
textured pass per model (`texturePasses()`: `"name"` blended, `"name+"` additive) between blend and additive.

Adding a new primitive: implement it in `VfxCanvas.java` and `canvas.js`, then add an entry to `TYPES` in
`model.js` (fields, colour slots, and the `call` template). The editor, export and CLI pick it up from there.

## CLI

```
node vfx-studio/cli.js export  MyEffect.java [outDir]     # re-export (e.g. after a studio update); cutscenes also write their .json
node vfx-studio/cli.js check   my.vfx.json                # problems, exit 1 if any
node vfx-studio/cli.js snippets my.vfx.json               # registration + trigger lines
node vfx-studio/cli.js templates <outDir> [package]       # every template as Java (to test the kit compiles)
```

## Preview tools

- **Entity moves**: stands still, walks a circle or back and forth, steps sideways, jumps or looks around, to test
  effects that follow the entity (and ones that stay where they were played).
- Camera views: **1** front, **2** side, **3** back, **4** top, **5** through the entity's eyes; **F** fits the view.
- **●** records one play-through as a WebM video; **PNG** saves a still. **Blips** beep when sounds fire.
- Skies: night, dusk, day, cave, nether, end or a custom colour; the ground and grid can be hidden.
- **Ctrl+C / Ctrl+V** copy and paste layers, also between effects or browser tabs. **Theme** recolours the palette.
- **Library…** keeps any number of designs in the browser (localStorage) with a thumbnail each: open, copy, download, delete.

## Tips

- Fade everything in and out (`fade(5, 10)`), grow things in with an ease, draw circles in (`draw = smooth(0, 30, t)`).
- Check your effect on the **Day** sky: light layers fade out in daylight; a faint ink disc underneath keeps them readable.
- Subtle beats loud: a few clean, moving shapes read better than lots of noise. Keep the quad count (top left of the
  preview) well under 30k.
- Build sequences with Timing instead of `t >= 20 ? … : …` everywhere: give each stage its own layers and drag them
  into place in the Tracks.
- Keep x-ray for markers; everything drawn through walls competes with the game for attention.

Note for files from older versions: the rune band's height field is now `bandY` (it used to clash with the layer's
own `y`); opening an older file moves it over by itself.
