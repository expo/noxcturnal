import { runInNewContext } from 'node:vm';
import { createRequire } from 'node:module';
import { expect, test } from 'vitest';
import type { PreflightTransforms } from '../../js';
import { compile } from './runtime';

const cases = [
  {
    name: 'if condition updates arguments before arrow creation',
    body: `if ((arguments = [7], true))
      out.push(((value = arguments[0]) => value)());`,
    expected: [7],
  },
  {
    name: 'for test updates arguments on each iteration',
    body: `for (var i = 0; (arguments = [i], i < 2); i++)
      out.push(((value = arguments[0]) => value)());`,
    expected: [0, 1],
  },
  {
    name: 'while test updates arguments on each iteration',
    body: `var i = 0;
      while ((arguments = [i++], i < 3))
        out.push(((value = arguments[0]) => value)());`,
    expected: [0, 1],
  },
  {
    name: 'loop-local arguments shadows the function arguments',
    body: `for (const arguments of [[1], [2]])
      out.push(((value = arguments[0]) => value)());`,
    expected: [1, 2],
  },
];

for (const mode of ['parameters', 'object-rest parameters'] as const) {
  const transforms: PreflightTransforms =
    mode === 'parameters'
      ? { parameters: true }
      : { objectRestSpread: { loose: true, useBuiltIns: true } };
  test.each(cases)(
    `keeps ${mode} capture initialization at the arrow: $name`,
    ({ body, expected }) => {
      const selectedBody =
        mode === 'parameters'
          ? body
          : body.replace('(value = arguments[0]) => value', '({...value} = arguments) => value[0]');
      const source = `function read() {
      const out = [];
      ${selectedBody}
      return out;
    }
    globalThis.result = read(9);`;
      expect(runInNewContext(source)).toEqual(expected);
      const code = compile(source, { transforms });
      if (mode === 'parameters') expect(code).not.toMatch(/\(\s*value\s*=/);
      else expect(code).not.toContain('...value');
      expect(runInNewContext(code)).toEqual(expected);
    },
  );

  test(`keeps ${mode} arguments live after the lowered arrow is created`, () => {
    const arrow =
      mode === 'parameters'
        ? '(value = arguments[0]) => value'
        : '({...value} = arguments) => value[0]';
    const source = `function read() {
      const later = ${arrow};
      arguments = [7];
      return later();
    }
    globalThis.result = read(9);`;
    expect(runInNewContext(source)).toBe(7);
    expect(runInNewContext(compile(source, { transforms }))).toBe(7);
  });

  test(`writes through ${mode} arrows update the owning arguments binding`, () => {
    const arrow =
      mode === 'parameters'
        ? '(value = 7) => (arguments = [value])'
        : '({...value} = {value: 7}) => (arguments = [value.value])';
    const source = `function read() {
      const write = ${arrow};
      write();
      return arguments[0];
    }
    globalThis.result = read(9);`;
    expect(runInNewContext(source)).toBe(7);
    expect(runInNewContext(compile(source, { transforms }))).toBe(7);
  });
}

test('braced parameter capture placement control', () => {
  const source = `function read() {
    const out = [];
    for (var i = 0; (arguments = [i], i < 2); i++) {
      out.push(((value = arguments[0]) => value)());
    }
    return out;
  }
  globalThis.result = read(9);`;
  expect(runInNewContext(source)).toEqual([0, 1]);
  expect(runInNewContext(compile(source, { transforms: { parameters: true } }))).toEqual([0, 1]);
});

for (const declaration of ['var', 'let', 'const']) {
  test(`defers ${declaration} arguments initialization until invocation`, () => {
    const source = `function read() {
      const later = (v = arguments[0]) => v;
      ${declaration} arguments = [7];
      return [later(), later.name];
    }
    globalThis.result = read(9);`;
    expect(runInNewContext(compile(source, { transforms: { parameters: true } }))).toEqual([
      7,
      'later',
    ]);
  });
}

test.each([
  [
    'object property',
    'const holder = {later: (v = arguments[0]) => v}; const later = holder.later;',
  ],
  ['assignment', 'let later; later = (v = arguments[0]) => v;'],
])('preserves inferred names for %s captures', (_, declaration) => {
  const source = `function read() { ${declaration} arguments = [7]; return [later(), later.name]; }
    globalThis.result = read(9);`;
  expect(runInNewContext(compile(source, { transforms: { parameters: true } }))).toEqual([
    7,
    'later',
  ]);
});

test.each([
  [
    'destructuring write',
    `const later = (v=0) => ({arguments} = {arguments:[7]}); later(); return arguments[0];`,
    7,
  ],
  [
    'nested ordinary function',
    `const later = (v=arguments[0]) => [v, (function(){return arguments[0]})(3)]; arguments=[7]; return later();`,
    [7, 3],
  ],
  [
    'owner eval write',
    `const later = (v=arguments[0]) => v; eval('arguments=[7]'); return later();`,
    7,
  ],
  [
    'bare call receiver',
    `const later = (v=0) => arguments(); arguments=function(){'use strict';return this===undefined}; return later();`,
    true,
  ],
  [
    'parameter initializer',
    `return (function(value=((v=arguments[0])=>v)()){return value})(undefined);`,
    undefined,
  ],
])('preserves %s with lexical capture', (_, body, expected) => {
  const source = `function read(){${body}} globalThis.result=read(9);`;
  expect(runInNewContext(source)).toEqual(expected);
  expect(runInNewContext(compile(source, { transforms: { parameters: true } }))).toEqual(expected);
});

test('defers absent top-level arguments reads and preserves typeof', () => {
  const source = `const later=(v=0)=>arguments; const type=(v=0)=>typeof arguments;
    globalThis.result=type(); try { later(); } catch(error){globalThis.result += ':'+error.name;}`;
  expect(runInNewContext(compile(source, { transforms: { parameters: true } }))).toBe(
    'undefined:ReferenceError',
  );
});

test.each([{ parameters: true }, { asyncFunctions: true }])(
  'leaves direct eval calls to ordinary arrow lowering: %o',
  transforms => {
    const source = `function read(){const later=async (v=0)=>eval('arguments[0]'); arguments=[7]; return later();}`;
    const code = compile(source, { transforms });
    expect(code).toContain('eval(');
    if ('parameters' in transforms) expect(code).not.toMatch(/async\s*\(v\s*=/);
    else expect(code).not.toMatch(/async\s*\(/);
  },
);

test.each([
  `function read(later=(v=arguments[0])=>v){return later.name} globalThis.result=read();`,
  `function read(){const [later=(v=arguments[0])=>v]=[]; arguments=[7]; return later.name} globalThis.result=read();`,
  `function read(){const holder={['__proto__']:(v=arguments[0])=>v}; arguments=[7]; return holder.__proto__.name} globalThis.result=read();`,
])('preserves inferred names in capture defaults: %s', source => {
  expect(runInNewContext(compile(source, { transforms: { parameters: true } }))).toBe(
    runInNewContext(source),
  );
});

test.each([
  `const f=(x=1)=>eval('x'); globalThis.result=f();`,
  `const f=(x=1)=>eval?.('1'); globalThis.result=f();`,
  `function read(){const eval=x=>x; return ((x=1)=>eval(x))();} globalThis.result=read();`,
])('does not reject eval in arrows left intact by object rest: %s', source => {
  expect(
    runInNewContext(
      compile(source, { transforms: { objectRestSpread: { loose: true, useBuiltIns: true } } }),
    ),
  ).toBe(1);
});

test.each([
  `'later'`,
  `Symbol('later')`,
  `({[Symbol.toPrimitive](hint){calls.push(hint); return 'later'}})`,
])('preserves dynamic inferred names and coerces keys once: %s', key => {
  const source = `function read(){const calls=[];const key=${key};
    const holder={[key]:(v=arguments[0])=>v};arguments=[7];
    const name=Reflect.ownKeys(holder)[0];return [holder[name](),holder[name].name,calls];}
    globalThis.result=read(9);`;
  expect(runInNewContext(compile(source, { transforms: { parameters: true } }))).toEqual(
    runInNewContext(source),
  );
});

test('uses runtime property-key helpers for computed capture names', () => {
  const source = `function read(){let calls=0;const key={[Symbol.toPrimitive](){calls++;return 'later'}};
    const holder={[key]:(v=arguments[0])=>v};arguments=[7];return [holder.later(),holder.later.name,calls];}
    globalThis.result=read(9);`;
  const code = compile(source, {
    transforms: { parameters: true },
    helpers: { mode: 'runtime', version: '7.29.7' },
  });
  expect(code).toContain('@babel/runtime/helpers/toPropertyKey');
  expect(runInNewContext(code, { require: createRequire(import.meta.url) })).toEqual([
    7,
    'later',
    1,
  ]);
});

test('a parameter named eval can update the owning arguments binding', () => {
  const source = `function read(eval){const later=(v=arguments[1])=>v;eval('arguments=[0,7]');return later()}
    globalThis.result=read(globalThis.eval,9);`;
  expect(runInNewContext(compile(source, { transforms: { parameters: true } }))).toBe(7);
});

test('resolved eval calls follow ordinary converted-arrow behavior', () => {
  const source = `function read(eval){return (v=0)=>eval('arguments[0]')}
    globalThis.result=read(globalThis.eval)(9);`;
  // Converted functions expose their own call arguments to direct eval.
  expect(runInNewContext(compile(source, { transforms: { parameters: true } }))).toBe(9);
});

test.each([false, true])(
  'live arguments and loop bindings survive async lowering, DCE=%s',
  async deadCodeElimination => {
    const source = `function read() {
    const callbacks = [];
    for (const {x} of [{x: 1}, {x: 2}]) {
      callbacks.push(async ({y} = {y: arguments[0]}) => {
        await 0;
        return [x, y, arguments[0], (function () { return arguments[0]; })(x + 10)];
      });
    }
    arguments = [7];
    return Promise.all(callbacks.map(callback => callback()));
  }
  globalThis.result = read(9);`;
    const code = compile(source, {
      transforms: {
        asyncFunctions: true,
        parameters: true,
        forOf: true,
        destructuring: true,
        blockScoping: true,
      },
      optimize: { deadCodeElimination },
    });
    expect(code).not.toMatch(/\basync\s*\(|\bfor\s*\(const/);
    await expect(runInNewContext(code)).resolves.toEqual([
      [1, 7, 7, 11],
      [2, 7, 7, 12],
    ]);
  },
);

test.each([false, true])(
  'super arrows use their own call arguments and retain lexical captures (split phases: %s)',
  split => {
    const source = `
      class Parent {
        read(value) { return this.base + value; }
      }
      class Child extends Parent {
        make() {
          const read = (first, { x, ...obj }, [y, ...arr], z = super.read(first), ...tail) =>
            [x, obj, y, arr, z, tail, this.base, arguments[0]];
          return read;
        }
      }
      const child = new Child();
      child.base = 10;
      const read = child.make(90, 91, 92, 93, 94);
      let constructible = true;
      try { Reflect.construct(Object, [], read); } catch { constructible = false; }
      globalThis.result = [
        read.name, read.length, constructible,
        read.call({ base: 100 }, 1, { x: 2, k: 3 }, [4, 5], undefined, 6, 7),
        read(8, { x: 9 }, [10], 11)
      ];
    `;
    const syntax = { parameters: true, destructuring: true };
    const code = split
      ? compile(compile(source, { transforms: syntax }), {
          transforms: {
            blockScoping: true,
            classes: true,
            asyncFunctions: true,
            asyncGeneratorFunctions: true,
            objectRestSpread: { loose: true, useBuiltIns: true },
          },
        })
      : compile(source, { transforms: { parameters: true } });
    expect(runInNewContext(code)).toEqual([
      'read',
      3,
      false,
      [2, { k: 3 }, 4, [5], 11, [6, 7], 10, 90],
      [9, {}, 10, [], 11, [], 10, 90],
    ]);
  },
);

test('a forwarding arrow can call super before this is initialized', () => {
  const source = `
    class Parent { constructor(...values) { this.values = values; } }
    class Child extends Parent {
      constructor() {
        const init = (x = 3, ...tail) => super(new.target === Child, x, ...tail);
        init(undefined, 4, 5);
      }
    }
    globalThis.result = new Child(8, 9).values;
  `;
  expect(runInNewContext(compile(source, { transforms: { parameters: true } }))).toEqual([
    true,
    3,
    4,
    5,
  ]);
});

test('nested super arrows keep separate calls and one live lexical arguments binding', () => {
  const source = `
    const obj = {
      __proto__: { value: 1 },
      make() {
        const outer = (x = super.value, ...a) => (y = super.value, ...b) => [x, a, y, b, arguments[0]];
        const inner = outer(2, 3);
        arguments = [9];
        return inner;
      },
    };
    globalThis.result = obj.make(8)(undefined, 4, 5);
  `;
  expect(runInNewContext(compile(source, { transforms: { parameters: true } }))).toEqual([
    2,
    [3],
    1,
    [4, 5],
    9,
  ]);
});

test.each(['inline', 'runtime'] as const)(
  'computed super arrow names coerce the key once with %s helpers',
  mode => {
    const source = `
    let calls = 0;
    const symbol = Symbol('read');
    const key = { [Symbol.toPrimitive]() { calls++; return symbol; } };
    const obj = {
      __proto__: { value: 1 },
      make() { return { [key]: ({ x, ...obj }, ...tail) => [super.value, x, obj, tail] }; },
    };
    const read = obj.make(9)[symbol];
    globalThis.result = [calls, read.name, read.length, read({ x: 2, y: 3 }, 4)];
  `;
    const code = compile(source, {
      transforms: { objectRestSpread: { loose: true, useBuiltIns: true } },
      helpers: { mode, version: '7.29.7' },
    });
    expect(runInNewContext(code, { require: createRequire(import.meta.url) })).toEqual([
      1,
      '[read]',
      1,
      [1, 2, { y: 3 }, [4]],
    ]);
  },
);

test.each([false, true])(
  'async super arrow forwards fulfillment and parameter rejection (async lowering: %s)',
  async asyncFunctions => {
    const source = `
    const obj = {
      __proto__: { value: 2 },
      make() {
        const read = async ({ x }, y = super.value, ...tail) => [await x, y, tail, arguments[0]];
        return read;
      },
    };
    const read = obj.make(9);
    globalThis.result = Promise.all([read.name, read.length, read({ x: 1 }, undefined, 3), read(null).catch(e => e.name)]);
  `;
    const code = compile(source, { transforms: { parameters: true, asyncFunctions } });
    await expect(runInNewContext(code)).resolves.toEqual(['read', 1, [1, 2, [3], 9], 'TypeError']);
  },
);

test('private field arrows preserve their names and use shared rest copying for each invocation', () => {
  const fields = Array.from(
    { length: 10 },
    (_, i) => `#read${i} = (first, ...tail) => [super.value, first, tail];`,
  );
  const source = `
    'use strict';
    class Parent { get value() { return 2; } }
    class Child extends Parent {
      ${fields.join('\n')}
      read() { return [this.#read0.name, this.#read0.length, this.#read0(3, 4, 5), this.#read9(6)]; }
    }
    globalThis.result = new Child(9).read();
  `;
  const code = compile(source, { transforms: { parameters: true } });
  expect(code).toContain('_restArgs');
  expect(runInNewContext(code)).toEqual(['#read0', 1, [2, 3, [4, 5]], [2, 6, []]]);
});

test('only the value arrow receives the computed property name', () => {
  const source = `
    class Child extends Object {
      make() { return { [(x = super.x) => x]: (y = super.x) => y }; }
    }
    const [[key, fn]] = Object.entries(new Child().make());
    globalThis.result = [fn.name === key, fn(3)];
  `;
  expect(runInNewContext(compile(source, { transforms: { parameters: true } }))).toEqual([true, 3]);
});

test('forwarding field arrows retain per-class computed names and coerce keys once', () => {
  const source = `
    let calls = 0;
    function make(key) {
      const obj = { [Symbol.toPrimitive]() { calls++; return key; } };
      return class extends Object {
        [obj] = (x = super.x) => x;
        static [key] = (y = super.y) => y;
      };
    }
    const symbol = Symbol('read');
    const A = make('first'), B = make(symbol);
    globalThis.result = [A.first.name, B[symbol].name, new A().first.name, new B()[symbol].name, calls];
  `;
  expect(runInNewContext(compile(source, { transforms: { parameters: true } }))).toEqual([
    'first',
    '[read]',
    'first',
    '[read]',
    2,
  ]);
});

test('forwarded async arrows keep their prototype and promise timing', async () => {
  const source = `
    class Child extends Object { make() { return async (x = super.x) => x; } }
    const fn = new Child().make();
    const order = [];
    const result = fn(1).then(() => order.push('result'));
    Promise.resolve().then(() => order.push('tick'));
    globalThis.result = result.then(() => [Object.getPrototypeOf(fn) === Object.getPrototypeOf(async () => {}), Object.prototype.toString.call(fn), order]);
  `;
  await expect(
    runInNewContext(compile(source, { transforms: { parameters: true } })),
  ).resolves.toEqual([true, '[object AsyncFunction]', ['result', 'tick']]);
});

test('computed field name storage is fresh for each loop iteration and parameter default', () => {
  const source = `
    const classes = [];
    for (const key of ['a', 'b']) classes.push(class extends Object { [key] = (x = super.x) => x; });
    function make(key, C = class extends Object { [key] = (x = super.x) => x; }) { return C; }
    const A = make('a'), B = make('b');
    globalThis.result = [new classes[0]().a.name, new classes[1]().b.name, new A().a.name, new B().b.name];
  `;
  expect(runInNewContext(compile(source, { transforms: { parameters: true } }))).toEqual([
    'a',
    'b',
    'a',
    'b',
  ]);
});

test.each(['parameters', 'combined', 'split'])(
  'computed arrow names belong to each class evaluation (%s)',
  mode => {
    const source = `
    let i = 0;
    class Outer {
      C = class extends Object {
        static initialName = this.name;
        [++i] = (x = super.x) => x;
      };
    }
    const a = new Outer(), b = new Outer();
    const classes = [];
    for (let n = 0; n < 2 && classes.push(class extends Object {
      [n] = (x = super.x) => x;
    }); n++) {}
    globalThis.result = [a.C.initialName, new a.C()[1].name, new b.C()[2].name,
      ...classes.map((C, n) => new C()[n].name)];
  `;
    const input = mode === 'split' ? compile(source, { transforms: { parameters: true } }) : source;
    const code = compile(input, {
      transforms: { parameters: mode !== 'split', blockScoping: mode !== 'parameters' },
    });
    expect(runInNewContext(code)).toEqual(['C', '1', '2', '0', '1']);
  },
);

test('async forwarding works without Object.setPrototypeOf', async () => {
  const source = `
    class Child extends Object { make() { return async (x = super.x) => x; } }
    Object.setPrototypeOf = undefined;
    const fn = new Child().make();
    globalThis.result = fn(4).then(value => [fn.constructor.name, value]);
  `;
  await expect(
    runInNewContext(compile(source, { transforms: { parameters: true } })),
  ).resolves.toEqual(['AsyncFunction', 4]);
});

test.each([false, true])(
  'suspended field keys in loop tests retain each evaluation (split: %s)',
  async split => {
    const source = `
    async function read() {
      const classes = [];
      for (let i = 0; i < 2 && classes.push(class extends Object {
        [await i] = (x = super.x) => x;
      }); i++) {}
      return classes.map((C, i) => new C()[i].name);
    }
    globalThis.result = read();
  `;
    const code = compile(source, { transforms: { parameters: true } });
    const output = split ? compile(code, { transforms: { blockScoping: true } }) : code;
    await expect(runInNewContext(output)).resolves.toEqual(['0', '1']);
  },
);

test.each(['parameters', 'combined', 'split'])(
  'suspended class keys survive do-while tests and for updates (%s)',
  async mode => {
    const source = `
    async function read() {
      const after = [], updates = [], log = [], captures = [];
      let n = 0;
      again: do {
        n++;
        if (n === 1) continue again;
        log.push(n);
      } while (after.push(class extends Object {
        [await (n - 1)] = (x = super.x) => x;
      }) && n < 2);
      outer: for (let i = 0; i < 2; updates.push(class extends Object {
        [await i] = (x = super.x) => x;
      }), i++) {
        captures.push(() => i);
        for (;;) {
          if (i === 0) continue outer;
          break;
        }
        log.push(i);
      }
      const names = classes => classes.map((C, i) => new C()[i].name);
      return [names(after), names(updates), log, captures.map(f => f())];
    }
    globalThis.result = read();
  `;
    const input = mode === 'split' ? compile(source, { transforms: { parameters: true } }) : source;
    const code = compile(input, {
      transforms: { parameters: mode !== 'split', blockScoping: mode !== 'parameters' },
    });
    await expect(runInNewContext(code)).resolves.toEqual([
      ['0', '1'],
      ['0', '1'],
      [2, 1],
      [0, 1],
    ]);
  },
);

test.each(['parameters', 'combined', 'split'])(
  'suspended field names in unbraced iteration bodies have fresh storage (%s)',
  async mode => {
    const source = `
      async function run() {
        const of = [], keys = [], open = [];
        for (const i of [0, 1]) of.push(class extends Object { [await i] = (x = super.x) => x; });
        for (const i in [0, 1]) keys.push(class extends Object { [await i] = (x = super.x) => x; });
        let i = 0;
        again: for (;;) if (i === 2) break again;
          else open.push(class extends Object { [await i++] = (x = super.x) => x; });
        return [of, keys, open].map(list => list.map((C, i) => new C()[i].name));
      }
      globalThis.result = run();
    `;
    const input = mode === 'split' ? compile(source, { transforms: { parameters: true } }) : source;
    const code = compile(input, {
      transforms: { parameters: mode !== 'split', blockScoping: mode !== 'parameters' },
    });
    await expect(runInNewContext(code)).resolves.toEqual([
      ['0', '1'],
      ['0', '1'],
      ['0', '1'],
    ]);
  },
);

test.each(['parameters', 'combined', 'split'])(
  'suspended field names in loop binding and assignment defaults belong to each iteration (%s)',
  async mode => {
    const source = `
      async function run() {
        const bound = [], assigned = [];
        let index = 0, C;
        outer: for (const [K = class extends Object { [await index++] = (x = super.x) => x; }] of [[], []]) {
          let index = 99;
          bound.push(K);
          continue outer;
        }
        index = 0;
        for ([C = class extends Object { [await index++] = (x = super.x) => x; }] of [[], []])
          assigned.push(C);
        return [bound,assigned].map(list => list.map((Ctor, i) => new Ctor()[i].name));
      }
      globalThis.result = run();
    `;
    const input = mode === 'split' ? compile(source, { transforms: { parameters: true } }) : source;
    const code = compile(input, {
      transforms: { parameters: mode !== 'split', blockScoping: mode !== 'parameters' },
    });
    await expect(runInNewContext(code)).resolves.toEqual([
      ['0', '1'],
      ['0', '1'],
    ]);
  },
);

test.each(['C', '(read = () => C, [[]])'])(
  'moving a suspended loop binding preserves the iterable TDZ for %s',
  async iterable => {
    const code = compile(
      `
      async function run() {
        const C = [[]];
        let read;
        for (const [C = class extends Object { [await 0] = (x = super.x) => x; }] of ${iterable}) {}
        return read?.();
      }
      globalThis.result = run();
    `,
      { transforms: { parameters: true } },
    );
    const split = compile(code, { transforms: { blockScoping: true } });
    await expect(runInNewContext(split)).rejects.toMatchObject({ name: 'ReferenceError' });
    await expect(runInNewContext(code)).rejects.toMatchObject({ name: 'ReferenceError' });
  },
);
