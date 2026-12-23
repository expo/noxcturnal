import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { expect, test } from 'vitest';
import { nativePreflightOptions } from '../../js/native/binding';
import { compile, execute, inlineFactoryCalls } from './runtime';

const runtime = { mode: 'runtime', moduleName: '@babel/runtime', version: '7.29.7' } as const;
const require = createRequire(import.meta.url);

test.each(['inline', '7.23.5', '7.23.9', '7.29.7', '8.0.0'])(
  'static block names survive helper selection (%s)',
  version => {
    const binding = Object.keys(require.cache).find(name => /noxcturnal\.[^/]+\.node$/.test(name));
    expect(binding).toBeDefined();
    const options = nativePreflightOptions({
      transforms: { classStaticBlock: true },
      helpers: version === 'inline' ? { mode: 'inline' } : { ...runtime, version },
      injectedDependencies: 'require',
    });
    const source = `const key=Symbol('x');class C{static{this.x=1} static f=()=>1; static [key]=function(){}; static inner=class{static{this.seen=this.name}}}globalThis.out=[C.x,C.f.name,C[key].name,C.inner.name,C.inner.seen]`;
    // A missing helper contract used to abort the host process.
    const child = spawnSync(process.execPath, [], {
      encoding: 'utf8',
      input: `
    const r=require(${JSON.stringify(binding)}).nativePreflightTransform(${JSON.stringify(source)},'input.js',${JSON.stringify(options)});
    if(r.status!=='complete') throw Error(JSON.stringify(r));
    const ctx={};new Function('globalThis','require',r.code)(ctx,require);
    console.log(JSON.stringify([ctx.out,r.code.includes('runtime/helpers/setFunctionName')]));
  `,
    });
    expect(child.status, child.stderr).toBe(0);
    expect(JSON.parse(child.stdout)).toEqual([
      [1, 'f', '[x]', 'inner', 'inner'],
      ['7.23.9', '7.29.7'].includes(version),
    ]);
  },
);

test.each(['input.js', 'input.mjs'])(
  'for-of follows explicit dependency policy in %s',
  filename => {
    for (const injectedDependencies of ['require', 'import'] as const) {
      const code = compile(
        'import x from "x";for(const v of x)use(v)',
        { transforms: { forOf: true }, helpers: runtime, injectedDependencies },
        filename,
      );
      expect(code).toContain('import x');
      expect(code.includes('require("@babel/runtime/helpers/createForOfIteratorHelper")')).toBe(
        injectedDependencies === 'require',
      );
      expect(code).toContain('runtime/helpers/createForOfIteratorHelper');
    }
  },
);

test('single inline requests omit unrelated helpers', () => {
  expect(
    compile('class C{static name=1}', { transforms: { classProperties: { loose: true } } }),
  ).not.toContain('objectSpread2');
  expect(
    compile('async function* g(){yield 1}', { transforms: { asyncGeneratorFunctions: true } }),
  ).not.toContain('asyncGeneratorDelegate');
  expect(compile('class C{#m(){}}', { transforms: { privateMethods: true } })).not.toContain(
    'classPrivateFieldLooseBase',
  );
});

test('array patterns select only the required consumption modes', () => {
  for (const [source, excluded] of [
    ['const [x]=it', 'toConsumableArray'],
    ['[x,...xs]=it', 'slicedToArray'],
  ]) {
    for (const helpers of [runtime, { mode: 'inline' }] as const)
      expect(compile(source, { helpers, transforms: { destructuring: true } })).not.toContain(
        excluded,
      );
  }
  const { result } = execute(
    `
    let closed=0; function* seq(){try{yield 1;yield 2}finally{closed++}}
    const [x]=seq();let y,rest; [,[y,...rest]]=[0,[3,,4]];
    globalThis.result=[closed,x,y,rest.length,0 in rest,rest[1]];
  `,
    { transforms: { destructuring: true } },
  );
  expect(result).toEqual([1, 1, 3, 2, true, 4]);
});

test('object rest, spread and computed classes reuse dependencies', () => {
  const source =
    'class C{[key](){}} const {[key]:x,...rest}=input;const {...copy}=rest; use({...copy})';
  const transforms = {
    classes: true,
    destructuring: true,
    objectRestSpread: { loose: true, useBuiltIns: false },
  } as const;
  const code = compile(source, { helpers: runtime, transforms, injectedDependencies: 'require' });
  for (const name of ['toPropertyKey', 'objectDestructuringEmpty', 'extends'])
    expect(code.split('runtime/helpers/' + name)).toHaveLength(2);
  const inline = compile(source, { transforms });
  expect(inline.match(/function _extends\d*\(/g)).toHaveLength(1);
  const { out } = execute(
    `
    const events=[];try{const {[events.push('key')]:x,...r}=null}catch(e){events.push(e.name)}
    const k=Symbol('key');class C{[k](){return this.x}}const {[k]:f,...r}={[k]:C.prototype[k],x:9};const {...c}=r;
    globalThis.out=[events,f.call({...c}),f.name];
  `,
    { transforms },
  );
  expect(out).toEqual([['TypeError'], 9, '[key]']);
});

test('rest-heavy functions share copying while preserving arity and offsets', () => {
  const source =
    Array.from({ length: 12 }, (_, i) => `function f${i}(a,...xs){return xs}`).join('\n') +
    'const Array=null;globalThis.out=[f1.length,f0(0,1,2),f9()]';
  const { out } = execute(source, { transforms: { parameters: true } }, {}, 'input.js', code =>
    expect(code.match(/for\s*\(/g)).toHaveLength(1),
  );
  expect(out).toEqual([1, [1, 2], []]);
});

test('frequent derived returns and field definitions retain descriptor and receiver semantics', () => {
  const source =
    `class Base{set x(v){throw Error('setter')}}` +
    Array.from(
      { length: 12 },
      (_, i) => `
    class C${i} extends Base {x=4; #v=1; get v(){return this.#v} set v(x){this.#v=x} has(o){return #v in o}
    constructor(value,skip){if(!skip)super();return value}}
  `,
    ).join('\n') +
    `
    const c=new C0();c.v=3;const other={};const errors=[];
    for(const v of [null,1,undefined])try{new C2(v,true)}catch(e){errors.push(e.name)}
    globalThis.out=[c.x,c.v,c.has(c),c.has(other),new C1(other,true)===other,errors,Object.keys(c),Object.getOwnPropertyDescriptor(C1,'prototype').writable];
  `;
  const { out } = execute(
    source,
    {
      transforms: {
        classes: true,
        classProperties: { loose: false },
        privateMethods: true,
        privatePropertyInObject: true,
      },
    },
    {},
    'input.js',
    code => {
      expect(code.match(/Derived constructors may only return/g)).toHaveLength(1);
      expect(code.match(/"prototype",\s*\{\s*writable/g)).toHaveLength(1);
    },
  );
  expect(out).toEqual([
    4,
    3,
    true,
    false,
    true,
    ['TypeError', 'TypeError', 'ReferenceError'],
    ['x'],
    false,
  ]);
});

test('inline structural and Oxc helpers coexist in ESM without CommonJS export markers', async () => {
  const code = compile(
    'export async function read([value]){return value}',
    { transforms: { asyncFunctions: true, parameters: true, destructuring: true } },
    'input.mjs',
  );
  expect(code).not.toMatch(/\bexports\b/);
  const { read } = await import(
    'data:text/javascript;base64,' + Buffer.from(code).toString('base64')
  );
  expect(await read([42])).toBe(42);
});

test('mixed array consumption shares inline dependencies', () => {
  const code = compile('const [x]=input; const [y,...rest]=other', {
    transforms: { destructuring: true },
  });
  expect(inlineFactoryCalls(code, 'unsupportedIterableToArray')).toHaveLength(1);
});

test('shared computed names preserve internal symbol descriptions', () => {
  const source = `const keys=[Symbol(),Symbol(''),Symbol('named')];
    const original=Object.getOwnPropertyDescriptor(Symbol.prototype,'description');
    Object.defineProperty(Symbol.prototype,'description',{configurable:true,get(){throw Error('observable')}});
    try {
      class C {
        ${Array.from({ length: 12 }, (_, i) => `[keys[${i % 3}]](){return ${i}}`).join('\n')}
      }
      globalThis.out=keys.map(k=>[C.prototype[k].name,new C()[k]()]);
    }finally{Object.defineProperty(Symbol.prototype,'description',original)}`;
  const { out } = execute(source, { transforms: { classes: true } }, {}, 'input.js', code => {
    expect(code.match(/function _computedName\(/g)).toHaveLength(1);
    expect(code.match(/function _defineMethod\(/g)).toHaveLength(1);
  });
  expect(out).toEqual([
    ['', 9],
    ['[]', 10],
    ['[named]', 11],
  ]);
});

test('the static-block name path uses native symbol naming for computed keys', () => {
  const source = `const key=Symbol(''); class C { static { this.x=1 } static [key]=()=>1 }
    globalThis.out=C[key].name;`;
  for (const helpers of [runtime, { mode: 'inline' }] as const) {
    const { out } = execute(
      source,
      { helpers, transforms: { classStaticBlock: true } },
      { require },
    );
    expect(out).toBe('[]');
  }
});

test.each(['get', 'set'])('shared %s resolves defineProperty before naming the accessor', kind => {
  const members = Array.from({ length: 10 }, (_, i) =>
    kind === 'get' ? `get p${i}() { return ${i}; }` : `set p${i}(v) { this.value = v; }`,
  );
  const source = `
    const define = Object.defineProperty;
    let named;
    Object.defineProperty = function (target, key, descriptor) {
      if (this !== Object) throw Error('lost receiver');
      if (key === 'name' && descriptor.value === '${kind} p0') {
        Object.defineProperty = function (target, key, descriptor) {
          if (key === 'p0') throw Error('late lookup');
          return define(target, key, descriptor);
        };
        named = new Proxy(define(target, key, descriptor), {});
        return named;
      }
      return define(target, key, descriptor);
    };
    class C { ${members.join('\n')} }
    const instance = new C();
    const descriptor = Object.getOwnPropertyDescriptor(C.prototype, 'p0');
    globalThis.out = [descriptor.${kind} === named, ${kind === 'get' ? 'instance.p0' : '(instance.p0 = 0, instance.value)'}];
  `;
  for (const compact of [false, true]) {
    const code = compile(source, { compact, transforms: { classes: true } });
    expect(code).toContain('function _defineAccessor(');
    const context = { out: undefined };
    runInNewContext(code, context);
    expect(context.out).toEqual([true, 0]);
  }
});

test('field helpers keep defineProperty lookup before effectful initializers', () => {
  const source = `
    const define = Object.defineProperty;
    function change() {
      Object.defineProperty = () => { throw Error('late lookup') };
      return 42;
    }
    class C {
      ${Array.from({ length: 12 }, (_, i) => `a${i}=1;#b${i}=2;`).join('')}
      last = change();
    }
    try { globalThis.out = new C().last } finally { Object.defineProperty = define }
  `;
  const { out } = execute(
    source,
    { transforms: { classes: true, classProperties: { loose: false }, privateMethods: true } },
    {},
    'input.js',
    code => {
      expect(code).toContain('function _defineField(');
      expect(code).toContain('function _definePrivate(');
    },
  );
  expect(out).toBe(42);
});

test.each([{ mode: 'inline' }, { ...runtime, version: '8.0.0' }] as const)(
  'one dependency graph across computed rest and spread ($mode)',
  helpers => {
    const { out } = execute(
      `
    const babelHelpers=4,babelHelpersFallback=5, key=Symbol('k');
    const {[key]:x,...rest}={[key]:1,y:2};const result={...rest};
    globalThis.out=[x,result.y,key in result,babelHelpers,babelHelpersFallback];
  `,
      {
        helpers,
        transforms: { destructuring: true, objectRestSpread: { loose: false, useBuiltIns: false } },
      },
      {},
      'input.js',
      code => {
        for (const name of ['toPropertyKey', 'toPrimitive', 'typeof']) {
          expect(inlineFactoryCalls(code, name)).toHaveLength(1);
        }
        expect(code).not.toMatch(/\bexports\b|\brequire\(/);
      },
    );
    expect(out).toEqual([1, 2, false, 4, 5]);
  },
);

test('private reads omit unrelated class factories in inline and fallback modes', () => {
  for (const helpers of [{ mode: 'inline' }, { ...runtime, version: '7.23.9' }] as const) {
    const { out } = execute(
      'class C{#x=42;get(){return this.#x}}globalThis.out=new C().get()',
      {
        helpers,
        injectedDependencies: 'require',
        transforms: { classProperties: { loose: false } },
      },
      { require },
      'input.js',
      code => {
        expect(code).toContain('classPrivateFieldGet2');
        expect(code).not.toMatch(
          /superPropSet|taggedTemplateLiteral|classPrivateMethodInitSpec|classPrivateFieldSet2/,
        );
        expect(code.includes('runtime/helpers/classPrivateFieldInitSpec')).toBe(
          helpers.mode === 'runtime',
        );
      },
    );
    expect(out).toBe(42);
  }
});

test('for-of and destructuring share iterable conversion dependencies', () => {
  const { out } = execute(
    'const [x]=xs;let n=0;for(const y of xs)n+=y;globalThis.out=[x,n]',
    { transforms: { forOf: true, destructuring: true } },
    { xs: new Set([1, 2]) },
    'input.js',
    code => {
      expect(inlineFactoryCalls(code, 'unsupportedIterableToArray')).toHaveLength(1);
      expect(code).not.toMatch(/unsupportedIterableToArray\s*=\s*function/);
    },
  );
  expect(out).toEqual([1, 3]);
});

test('shared structural helpers keep their bindings with shadowed cache names and globals', () => {
  const source = `
    const c=1,__registry=2,_inlineHelpers=3,Symbol=null;
    const key=symbolKey;
    function read(input){const {[key]:x,...rest}=input;return [x,rest.y,c,__registry,_inlineHelpers,Symbol]}
    globalThis.out=[read({[key]:4,y:5}),read({[key]:6,y:7})];
  `;
  for (const compact of [false, true]) {
    const { out } = execute(
      source,
      { compact, transforms: { destructuring: true } },
      { symbolKey: Symbol('test') },
    );
    expect(out).toEqual([
      [4, 5, 1, 2, 3, null],
      [6, 7, 1, 2, 3, null],
    ]);
  }
});

test('repeated object rest calls use the initialized inline extends helper', () => {
  const source = `
    function rest(a) { const {...r} = a; return r }
    function spread(a) { return {...a} }
    const assign = Object.assign;
    try {
      const first = rest({x:1});
      Object.assign = () => ({changed:true});
      globalThis.out = [first, rest({x:2}), spread({x:3})];
    } finally { Object.assign = assign }
  `;
  const code = compile(source, {
    transforms: { destructuring: true, objectRestSpread: { loose: true, useBuiltIns: false } },
  });
  const context = { out: undefined };
  runInNewContext(code, context);
  expect(context.out).toEqual([{ x: 1 }, { x: 2 }, { x: 3 }]);
});

test('rest copying preserves strict and sloppy writes in the same script', () => {
  const source = `
    class C { m(...r) { return r } }
    ${Array.from({ length: 10 }, (_, i) => `function f${i}(...r){return r}`).join('\n')}
    let error, length;
    Object.defineProperty(Array.prototype, '0', {value:99,configurable:true});
    try {
      try { new C().m(3) } catch (e) { error = e.name }
      length = f0(3).length;
    } finally { delete Array.prototype[0] }
    globalThis.out = [error,length];
  `;
  const code = compile(source, { transforms: { parameters: true } }, 'input.cjs');
  const context = { out: undefined };
  runInNewContext(code, context);
  expect(context.out).toEqual(['TypeError', 0]);
});

test('brand checks look up hasOwnProperty before evaluating the right operand', () => {
  const source = `
    class C { #x;
      ${Array.from({ length: 10 }, (_, i) => `m${i}(f){return #x in f()}`).join('\n')}
    }
    const c = new C(), has = Object.prototype.hasOwnProperty;
    try {
      globalThis.out = c.m0(() => { Object.prototype.hasOwnProperty = () => false; return c });
    } finally { Object.prototype.hasOwnProperty = has }
  `;
  const code = compile(source, {
    transforms: {
      classes: true,
      classProperties: { loose: true },
      privateMethods: true,
      privatePropertyInObject: true,
    },
  });
  const context = { out: undefined };
  runInNewContext(code, context);
  expect(context.out).toBe(true);
});

test('with cannot intercept shared class or rest helpers in nested functions', () => {
  const methods = Array.from({ length: 10 }, (_, i) => `m${i}(){return ${i}}`).join('\n');
  const functions = Array.from({ length: 10 }, (_, i) => `function f${i}(...xs){return xs}`).join(
    '\n',
  );
  const source = `
    class Outside { ${methods} }
    ${functions}
    with ({_defineMethod(){throw Error('intercepted method')}, _restArgs(){throw Error('intercepted rest')}}) {
      globalThis.make = function(...args) {
        class Inside { ${methods} }
        return [new Inside().m9(), args[0]];
      };
    }
    globalThis.out = globalThis.make(42);
  `;
  const code = compile(source, { transforms: { classes: true, parameters: true } }, 'input.cjs');
  expect(code).toContain('function _defineMethod(');
  expect(code).toContain('function _restArgs(');
  const context = { out: undefined };
  runInNewContext(code, context);
  expect(context.out).toEqual([9, 42]);
});

test.each([1, 10])('with keeps builtin lookups at the class site for %i fields', count => {
  const source = `
    const real = Object;
    let writes = 0;
    with ({Object:{defineProperty(target,key,desc){
      if (desc.enumerable) writes++;
      return real.defineProperty(target,key,desc);
    }}}) {
      class C { ${Array.from({ length: count }, (_, i) => `x${i}=1;`).join('')} }
      new C();
    }
    globalThis.out = writes;
  `;
  const code = compile(
    source,
    { transforms: { classes: true, classProperties: { loose: false } } },
    'input.cjs',
  );
  const context = { out: undefined };
  runInNewContext(code, context);
  expect(context.out).toBe(count);
});

test('with keeps derived construction and private brand checks local above the sharing threshold', () => {
  const source = `
    class Base {}
    const intercepted = () => { throw Error('intercepted class helper') };
    with ({_inheritClass:intercepted, _getHasOwn:intercepted}) {
      ${Array.from({ length: 10 }, (_, i) => `class C${i} extends Base { #x; has(o){return #x in o} }`).join('\n')}
      const c = new C0();
      globalThis.out = [c instanceof Base, c.has(c), c.has(new C9())];
    }
  `;
  const code = compile(
    source,
    {
      transforms: {
        classes: true,
        classProperties: { loose: true },
        privateMethods: true,
        privatePropertyInObject: true,
      },
    },
    'input.cjs',
  );
  expect(code).not.toContain('function _inheritClass(');
  expect(code).not.toContain('function _getHasOwn(');
  const context = { out: undefined };
  runInNewContext(code, context);
  expect(context.out).toEqual([true, true, false]);
});

test.each(['inline', '7.23.9', '7.29.7', '8.0.0'])(
  'async parameter lowering preserves shared helpers and authored bindings (%s)',
  async version => {
    const code = compile(
      `const babelHelpers = 7, babelHelpersFallback = 8, key = Symbol('key');
       function require() { return 'authored'; }
       const read = async ({[key]: x, ...rest}) => {
         const copy = {...rest};
         return [x, copy.y, key in copy, babelHelpers, babelHelpersFallback, require()];
       };
       globalThis.out = read({[key]: 42, y: 1});`,
      {
        helpers: version === 'inline' ? { mode: 'inline' } : { ...runtime, version },
        injectedDependencies: 'require',
        transforms: {
          asyncFunctions: true,
          parameters: true,
          blockScoping: true,
          destructuring: true,
          objectRestSpread: { loose: false, useBuiltIns: false },
        },
        optimize: { deadCodeElimination: true },
      },
    );
    expect(code).not.toMatch(/async\s*\(|\.\.\.rest/);
    if (version === 'inline' || version === '8.0.0') {
      expect(inlineFactoryCalls(code, 'toPropertyKey')).toHaveLength(1);
    } else {
      expect(code.match(/@babel\/runtime\/helpers\/toPropertyKey/g)).toHaveLength(1);
    }
    const context = { require, out: undefined };
    runInNewContext(code, context);
    await expect(context.out).resolves.toEqual([42, 1, false, 7, 8, 'authored']);
  },
);
