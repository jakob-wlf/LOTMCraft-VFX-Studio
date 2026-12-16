/*
 * VFX Studio - the expression language.
 * Every number field in the studio is an expression: "2", "t * 3", "easeOut(linear(0, 20, t)) * radius",
 * "keys(t, 0,0, 10,1, 30,1, 40,0)", "i < n / 2 ? 1 : 0.5". This file parses them, checks the names, and writes them
 * out as JavaScript (for the preview) or Java (for the exported effect).
 */
(function (root) {
  'use strict';
  const VFX = root.VFX || (root.VFX = {});

  /** name: [min args, max args (-1 = any), description]. All take and return numbers. */
  const FUNCTIONS = {
    sin: [1, 1, 'sine (radians)'], cos: [1, 1, 'cosine (radians)'], tan: [1, 1, 'tangent (radians)'],
    atan2: [2, 2, 'angle of (y, x) in radians'],
    abs: [1, 1, 'absolute value'], sign: [1, 1, '-1, 0 or 1'],
    floor: [1, 1, 'round down'], ceil: [1, 1, 'round up'], round: [1, 1, 'round to nearest'],
    fract: [1, 1, 'fractional part (x - floor(x))'], mod: [2, 2, 'mod(x, m): positive remainder'],
    min: [2, 2, 'smaller of two'], max: [2, 2, 'larger of two'],
    clamp: [3, 3, 'clamp(x, lo, hi)'], saturate: [1, 1, 'clamp to 0..1'],
    lerp: [3, 3, 'lerp(a, b, k): a at k=0, b at k=1'], mix: [3, 3, 'same as lerp'],
    pow: [2, 2, 'pow(x, p)'], sqrt: [1, 1, 'square root'], exp: [1, 1, 'e^x'],
    rad: [1, 1, 'degrees to radians'], deg: [1, 1, 'radians to degrees'],
    step: [2, 2, 'step(edge, x): 0 before edge, 1 after'],
    linear: [3, 3, 'linear(a, b, x): 0 at a, 1 at b, straight ramp, clamped'],
    smooth: [3, 3, 'smooth(a, b, x): 0 at a, 1 at b, S-curve, clamped'],
    easeIn: [1, 1, 'slow start (0..1)'], easeOut: [1, 1, 'slow end (0..1)'], easeInOut: [1, 1, 'slow start and end (0..1)'],
    easeOutBack: [1, 1, 'overshoots past 1, then settles (0..1)'],
    easeInBack: [1, 1, 'pulls back below 0 first, then goes to 1 (0..1)'],
    easeOutElastic: [1, 1, 'springs past 1 and wobbles in (0..1)'],
    easeOutBounce: [1, 1, 'falls to 1 and bounces (0..1)'],
    tri: [1, 1, 'triangle wave 0..1..0 per unit'], pulse: [1, 1, 'sine wave 0..1 (radians)'],
    square: [1, 1, 'square wave: 1 for the first half of each unit, 0 for the second'],
    remap: [5, 5, 'remap(x, a, b, c, d): x from a..b onto c..d (not clamped)'],
    fadeIO: [4, 4, 'fadeIO(x, len, in, out): 0..1, fading in over in and out over the last out of len'],
    keys: [3, -1, 'keys(x, x0,v0, x1,v1, ...): keyframes, eased between'],
    lkeys: [3, -1, 'lkeys(x, x0,v0, x1,v1, ...): keyframes, straight between'],
    hash: [1, 1, 'stable random 0..1 for a number: hash(seed + i)'],
    hash2: [2, 2, 'stable random 0..1 for two numbers'],
    noise: [1, 1, 'smooth random 0..1 along x'], noise2: [2, 2, 'smooth random 0..1 over (x, y)'],
    fade: [2, 2, 'fade(in, out): fade in over in ticks, out over the last out ticks'],
  };
  /** Functions that are methods of the canvas, not static helpers. */
  const CONTEXT_FUNCTIONS = { fade: true };

  /** Names every expression can use. */
  const BUILTINS = {
    t: 'ticks since the effect started (fractional)',
    T: 'the effect\'s duration in ticks',
    life: 't / T, 0..1',
    seed: 'random number per effect instance (0..1023)',
    height: 'followed entity height (1.8 for a player)',
    width: 'followed entity width (0.6)',
    eye: 'followed entity eye height (1.62)',
    yaw: 'followed entity yaw in degrees',
    endX: 'end point x relative to the origin (directional effects)',
    endY: 'end point y relative to the origin (directional effects)',
    endZ: 'end point z relative to the origin (directional effects)',
    PI: '3.14159...', TAU: '2 * PI',
  };
  const CONSTANTS = { PI: Math.PI, TAU: Math.PI * 2 };

  const RESERVED = new Set(('abstract assert boolean break byte case catch char class const continue default do double else enum ' +
    'extends final finally float for goto if implements import instanceof int interface long native new package private ' +
    'protected public return short static strictfp super switch synchronized this throw throws transient try void volatile ' +
    'while true false null var let function arguments await delete export in of typeof with yield eval undefined NaN ' +
    'Infinity Math c f i n s lt lp M P _i _n _k _m').split(' '));

  /** Extra names inside a layer. */
  const LAYER_NAMES = {
    i: 'copy number (0, 1, 2 ... n - 1) when the layer repeats',
    n: 'how many copies the layer has',
    lt: 'layer time: ticks since the layer\'s start, times its speed (Timing)',
    lp: 'layer progress 0..1 over the layer\'s length (Timing)',
  };

  // ---------------------------------------------------------------------------------------------------------------
  // tokenizer + parser

  function ExprError(msg, pos) {
    const e = new Error(msg);
    e.pos = pos;
    return e;
  }

  function tokenize(src) {
    const out = [];
    let i = 0;
    while (i < src.length) {
      const ch = src[i];
      if (/\s/.test(ch)) { i++; continue; }
      const num = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i));
      if (num) { out.push({ k: 'num', v: parseFloat(num[0]), p: i }); i += num[0].length; continue; }
      const id = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i));
      if (id) { out.push({ k: 'id', v: id[0], p: i }); i += id[0].length; continue; }
      const two = src.slice(i, i + 2);
      if (['<=', '>=', '==', '!=', '&&', '||'].includes(two)) { out.push({ k: 'op', v: two, p: i }); i += 2; continue; }
      if ('+-*/%()<>?:,!'.includes(ch)) { out.push({ k: 'op', v: ch, p: i }); i++; continue; }
      if (ch === '^') throw ExprError('use pow(x, p) for powers', i);
      throw ExprError(`unexpected "${ch}"`, i);
    }
    out.push({ k: 'end', v: '', p: src.length });
    return out;
  }

  function parse(src) {
    const text = String(src == null ? '' : src).trim();
    if (text === '') throw ExprError('empty', 0);
    const toks = tokenize(text);
    let pos = 0;
    const peek = () => toks[pos];
    const isOp = (v) => toks[pos].k === 'op' && toks[pos].v === v;
    const expect = (v) => {
      if (!isOp(v)) throw ExprError(`expected "${v}"`, toks[pos].p);
      pos++;
    };

    function ternary() {
      const c = or();
      if (isOp('?')) {
        pos++;
        const a = ternary();
        expect(':');
        const b = ternary();
        return { k: 'tern', c, a, b };
      }
      return c;
    }
    function binLevel(ops, next) {
      return function () {
        let a = next();
        while (toks[pos].k === 'op' && ops.includes(toks[pos].v)) {
          const op = toks[pos++].v;
          a = { k: 'bin', op, a, b: next() };
        }
        return a;
      };
    }
    function unary() {
      if (isOp('-')) { pos++; return { k: 'un', op: '-', a: unary() }; }
      if (isOp('+')) { pos++; return unary(); }
      if (isOp('!')) { pos++; return { k: 'un', op: '!', a: unary() }; }
      return primary();
    }
    function primary() {
      const tk = peek();
      if (tk.k === 'num') { pos++; return { k: 'num', v: tk.v }; }
      if (tk.k === 'id') {
        pos++;
        if (isOp('(')) {
          pos++;
          const args = [];
          if (!isOp(')')) {
            args.push(ternary());
            while (isOp(',')) { pos++; args.push(ternary()); }
          }
          expect(')');
          return { k: 'call', name: tk.v, args, p: tk.p };
        }
        return { k: 'id', name: tk.v, p: tk.p };
      }
      if (isOp('(')) { pos++; const e = ternary(); expect(')'); return e; }
      if (tk.k === 'end') throw ExprError('incomplete expression', tk.p);
      throw ExprError(`unexpected "${tk.v}"`, tk.p);
    }
    const mul = binLevel(['*', '/', '%'], unary);
    const add = binLevel(['+', '-'], mul);
    const rel = binLevel(['<', '>', '<=', '>='], add);
    const eq = binLevel(['==', '!='], rel);
    const and = binLevel(['&&'], eq);
    const or = binLevel(['||'], and);

    const ast = ternary();
    if (peek().k !== 'end') throw ExprError(`unexpected "${peek().v}"`, peek().p);
    return ast;
  }

  /** Checks names and argument counts. [scope] is a Set of the names this field may use. */
  function check(ast, scope) {
    const used = new Set();
    (function walk(n) {
      switch (n.k) {
        case 'num': return;
        case 'id':
          if (!scope.has(n.name)) {
            if (FUNCTIONS[n.name]) throw ExprError(`${n.name} is a function: ${n.name}(...)`, n.p);
            throw ExprError(`unknown name "${n.name}"`, n.p);
          }
          used.add(n.name);
          return;
        case 'un': walk(n.a); return;
        case 'bin': walk(n.a); walk(n.b); return;
        case 'tern': walk(n.c); walk(n.a); walk(n.b); return;
        case 'call': {
          const fn = FUNCTIONS[n.name];
          if (!fn) throw ExprError(`unknown function "${n.name}"`, n.p);
          const [lo, hi] = fn;
          if (n.args.length < lo || (hi >= 0 && n.args.length > hi)) {
            throw ExprError(`${n.name} takes ${hi < 0 ? `at least ${lo}` : lo === hi ? lo : `${lo}-${hi}`} argument${lo === 1 && hi === 1 ? '' : 's'}`, n.p);
          }
          if ((n.name === 'keys' || n.name === 'lkeys') && n.args.length % 2 === 0) {
            throw ExprError(`${n.name}(x, x0,v0, x1,v1, ...) needs pairs after x`, n.p);
          }
          n.args.forEach(walk);
          return;
        }
        default: throw ExprError('bad expression', 0);
      }
    })(ast);
    return used;
  }

  /** The value of a constant expression, or null if it uses a name. */
  function constant(ast) {
    try {
      return (function ev(n) {
        switch (n.k) {
          case 'num': return n.v;
          case 'id': if (n.name in CONSTANTS) return CONSTANTS[n.name]; throw 0;
          case 'un': return n.op === '-' ? -ev(n.a) : (ev(n.a) === 0 ? 1 : 0);
          case 'bin': {
            const a = ev(n.a), b = ev(n.b);
            switch (n.op) {
              case '+': return a + b; case '-': return a - b; case '*': return a * b; case '/': return a / b; case '%': return a % b;
              default: throw 0;
            }
          }
          default: throw 0;
        }
      })(ast);
    } catch (e) {
      return null;
    }
  }

  // ---------------------------------------------------------------------------------------------------------------
  // emitters

  const PREC = { '||': 1, '&&': 2, '==': 3, '!=': 3, '<': 4, '>': 4, '<=': 4, '>=': 4, '+': 5, '-': 5, '*': 6, '/': 6, '%': 6 };

  /** JavaScript: everything is a number; comparisons give 1 or 0. */
  function toJS(ast, names) {
    function e(n) {
      switch (n.k) {
        case 'num': return numJS(n.v);
        case 'id': return names && names[n.name] ? names[n.name] : n.name;
        case 'un': return n.op === '-' ? `(-${e(n.a)})` : `(${e(n.a)} === 0 ? 1 : 0)`;
        case 'bin':
          if (n.op === '&&') return `((${e(n.a)}) !== 0 && (${e(n.b)}) !== 0 ? 1 : 0)`;
          if (n.op === '||') return `((${e(n.a)}) !== 0 || (${e(n.b)}) !== 0 ? 1 : 0)`;
          if (n.op === '==') return `(${e(n.a)} === ${e(n.b)} ? 1 : 0)`;
          if (n.op === '!=') return `(${e(n.a)} !== ${e(n.b)} ? 1 : 0)`;
          if (['<', '>', '<=', '>='].includes(n.op)) return `(${e(n.a)} ${n.op} ${e(n.b)} ? 1 : 0)`;
          return `F(${e(n.a)} ${n.op} ${e(n.b)})`;
        case 'tern': return `((${e(n.c)}) !== 0 ? ${e(n.a)} : ${e(n.b)})`;
        case 'call': return `F(${CONTEXT_FUNCTIONS[n.name] ? 'c.' : ''}${n.name}(${n.args.map(e).join(', ')}))`;
        default: return '0';
      }
    }
    return e(ast);
  }

  /** A float literal, as Java will see it (the preview runs the expressions in 32-bit floats like the game). */
  function numJS(v) {
    return String(Math.fround(v));
  }

  /** A Java float literal. */
  function numJava(v) {
    if (!Number.isFinite(v)) return '0f';
    let s = String(v);
    if (/e/i.test(s)) return s + 'f';
    if (Number.isInteger(v)) return s + 'f';
    return s + 'f';
  }

  /**
   * Java: comparisons and && / || are booleans, everything else floats; converts where needed.
   * Returns { c: code, b: isBoolean, p: precedence of the outermost operator (9 = atomic) }.
   */
  function javaNode(n) {
    switch (n.k) {
      case 'num': return { c: numJava(n.v), b: false, p: 9 };
      case 'id': return { c: n.name, b: false, p: 9 };
      case 'un':
        if (n.op === '-') return { c: `-${wrap(asFloat(javaNode(n.a)), 8).c}`, b: false, p: 8 };
        return { c: `!${wrap(asBool(javaNode(n.a)), 8).c}`, b: true, p: 8 };
      case 'bin': {
        const p = PREC[n.op];
        if (n.op === '&&' || n.op === '||') {
          return { c: `${wrap(asBool(javaNode(n.a)), p).c} ${n.op} ${wrap(asBool(javaNode(n.b)), p + 1).c}`, b: true, p };
        }
        const bool = ['==', '!=', '<', '>', '<=', '>='].includes(n.op);
        return { c: `${wrap(asFloat(javaNode(n.a)), p).c} ${n.op} ${wrap(asFloat(javaNode(n.b)), p + 1).c}`, b: bool, p };
      }
      case 'tern':
        return { c: `${wrap(asBool(javaNode(n.c)), 1).c} ? ${wrap(asFloat(javaNode(n.a)), 1).c} : ${wrap(asFloat(javaNode(n.b)), 0).c}`, b: false, p: 0 };
      case 'call': {
        const args = n.args.map((a) => asFloat(javaNode(a)).c).join(', ');
        return { c: `${CONTEXT_FUNCTIONS[n.name] ? 'c.' : ''}${n.name}(${args})`, b: false, p: 9 };
      }
      default: return { c: '0f', b: false, p: 9 };
    }
  }
  function wrap(x, minPrec) {
    return x.p < minPrec ? { c: `(${x.c})`, b: x.b, p: 9 } : x;
  }
  function asFloat(x) {
    return x.b ? { c: `(${x.c} ? 1f : 0f)`, b: false, p: 9 } : x;
  }
  function asBool(x) {
    return x.b ? x : { c: `${wrap(x, 4).c} != 0f`, b: true, p: 3 };
  }

  function toJava(ast) {
    return asFloat(javaNode(ast)).c;
  }
  function toJavaBool(ast) {
    return asBool(javaNode(ast)).c;
  }

  function validName(name) {
    if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(name)) return 'letters, digits and _ only, starting with a letter';
    if (RESERVED.has(name) || name in BUILTINS || FUNCTIONS[name]) return `"${name}" is reserved`;
    return null;
  }

  VFX.expr = { FUNCTIONS, BUILTINS, CONSTANTS, RESERVED, LAYER_NAMES, parse, check, constant, toJS, toJava, toJavaBool, numJava, validName };
})(typeof window !== 'undefined' ? window : globalThis);
