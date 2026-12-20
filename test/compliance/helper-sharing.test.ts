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
