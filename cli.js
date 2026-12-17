#!/usr/bin/env node
/*
 * VFX Studio from the command line (Node 16+). Same compiler as the editor.
 *
 *   node vfx-studio/cli.js export <effect.vfx.json | Effect.java> [outDir]   write the Java class (+ cutscene file)
 *   node vfx-studio/cli.js check  <effect.vfx.json | Effect.java>            list problems, exit 1 if any
 *   node vfx-studio/cli.js snippets <effect.vfx.json | Effect.java>          print the registration / trigger lines
 *   node vfx-studio/cli.js templates <outDir> [package]                       export every built-in template
 *
 * outDir defaults to src/main/java (the package decides the sub-folders). A cutscene also writes its .json to
 * src/main/resources/data/lotmcraft/cutscenes/ (next to outDir/../resources when outDir is given).
 * Input may also be an exported cutscene .json (it carries the design).
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const here = __dirname;
for (const f of ['vfxmath', 'canvas', 'models', 'expr', 'camera', 'model', 'compiler', 'templates']) {
  vm.runInThisContext(fs.readFileSync(path.join(here, 'js', f + '.js'), 'utf8'), { filename: f + '.js' });
}
const VFX = globalThis.VFX;

function load(file) {
  return VFX.compiler.importText(fs.readFileSync(file, 'utf8'));
}

function write(effect, outDir) {
  const res = VFX.compiler.compile(effect);
  const sn = VFX.compiler.snippets(effect);
  let file = null;
  if (!sn.cutscene || sn.cutscene.visuals) {
    const dir = path.join(outDir, ...res.effect.pkg.split('.'));
    fs.mkdirSync(dir, { recursive: true });
    file = path.join(dir, sn.file);
    fs.writeFileSync(file, res.java);
  }
  let cutscene = null;
  if (sn.cutscene) {
    const resources = path.join(outDir, '..', 'resources');
    cutscene = path.join(resources, 'data', 'lotmcraft', 'cutscenes', ...VFX.model.cutsceneId(res.effect).split('/')) + '.json';
    fs.mkdirSync(path.dirname(cutscene), { recursive: true });
    fs.writeFileSync(cutscene, VFX.compiler.cutsceneJson(effect));
  }
  return { file: [file, cutscene].filter(Boolean).join(' + '), res, sn };
}

function report(errors) {
  errors.forEach((e) => console.log(`  - ${e.where}${e.id !== null && e.id !== undefined ? ' ' + e.id : ''} ${e.key}: ${e.msg}`));
}

function main(argv) {
  const [cmd, a, b, c] = argv;
  const defaultOut = path.resolve(here, '..', 'src', 'main', 'java');
  switch (cmd) {
    case 'export': {
      if (!a) break;
      const { file, res } = write(load(a), b ? path.resolve(b) : defaultOut);
      console.log(`wrote ${file}`);
      if (res.errors.length) {
        console.log(`${res.errors.length} problem(s) - the class will not compile:`);
        report(res.errors);
        return 1;
      }
      return 0;
    }
    case 'check': {
      if (!a) break;
      const res = VFX.compiler.compile(load(a));
      if (!res.errors.length) { console.log('ok'); return 0; }
      report(res.errors);
      return 1;
    }
    case 'snippets': {
      if (!a) break;
      const sn = VFX.compiler.snippets(load(a));
      console.log([sn.ids, '', sn.reg, '', sn.trigger, '', '// in game', sn.test].join('\n'));
      if (sn.cutscene) console.log(['', `// cutscene ${sn.cutscene.id} -> ${sn.cutscene.path}`, sn.cutscene.trigger, '', '// in game', sn.cutscene.test].join('\n'));
      return 0;
    }
    case 'templates': {
      if (!a) break;
      let bad = 0;
      VFX.templates.forEach((tp, i) => {
        const e = tp.make();
        if (b) e.pkg = b;
        e.idNumber = 900 + i;
        const { file, res } = write(e, path.resolve(a));
        console.log(`${res.errors.length ? 'FAIL' : 'ok  '} ${file}`);
        if (res.errors.length) { bad++; report(res.errors); }
      });
      return bad ? 1 : 0;
    }
    default:
      break;
  }
  console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(2, 14).map((l) => l.replace(/^ \* ?/, '')).join('\n'));
  return 2;
}

process.exitCode = main(process.argv.slice(2));
