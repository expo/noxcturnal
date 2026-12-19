import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';
import { describe, expect, test } from 'vitest';
import type { PreflightPlan } from '../../js';
import { compile, importCode } from './runtime';

const require = createRequire(import.meta.url);
const modes = [
  { mode: 'inline' as const },
  { mode: 'runtime' as const, version: '7.29.7' },
  { mode: 'runtime' as const, version: '7.0.0' },
  { mode: 'runtime' as const, version: '8.0.0' },
];
function moduleImports(code: string) {
  return code.replace(
    /from\s*(["'])(@babel\/runtime\/[^"']+)\1/g,
    (_m, _q, path) => `from ${JSON.stringify(pathToFileURL(require.resolve(path)).href)}`,
  );
}
const captures: {
  name: string;
  source: string;
  transforms: PreflightPlan['transforms'];
  syntax: RegExp;
  expected: unknown;
}[] = [
  {
    name: 'async Promise',
    source: 'const Promise=null;async function read(){return 1}globalThis.result=read();',
    transforms: { asyncFunctions: true },
    syntax: /async function/,
    expected: 1,
  },
  {
    name: 'async-generator Promise',
    source:
      'const Promise=null;async function* read(){yield 2}globalThis.result=read().next().then(x=>x.value);',
    transforms: { asyncGeneratorFunctions: true },
    syntax: /async function\*/,
    expected: 2,
  },
  {
    name: 'mixed object and async helper globals',
    source:
      'const Object=null,Promise=null;async function read(){return {...{value:3}}.value}globalThis.result=read();',
    transforms: { asyncFunctions: true, objectRestSpread: { loose: false, useBuiltIns: false } },
    syntax: /async function|\.\.\./,
    expected: 3,
  },
  {
    name: 'resource helper globals',
    source:
      'const Symbol=null,Error=null;const events=[];{using x={[globalThis.Symbol.dispose](){events.push("disposed")}}}globalThis.result=events;',
    transforms: { explicitResourceManagement: true },
    syntax: /using x/,
    expected: ['disposed'],
  },
];
describe.each(modes)('helper globals $mode $version', helpers => {
  test.each([false, true])(
    'class helpers and temporaries preserve free references, compact=%s',
    compact => {
      const source = String.raw`
      class Base { get value(){return 42} }
      class Child extends Base {
        #x=7;
        constructor(n){super();this.args=[_this,_result,_newtarget,_super,n]}
        ['read'](){return [super.value,this.#x,_g\u0065t,_construct,_classKey,_key,_x,_initialize,...this.args]}
      }
      globalThis.result=new Child(9).read();
    `;
      const globals = {
        require,
        _get: 1,
        _construct: 2,
        _classKey: 3,
        _key: 4,
        _x: 5,
        _initialize: 6,
        _this: 7,
        _result: 8,
        _newtarget: 9,
        _super: 10,
      };
      const code = compile(source, {
        compact,
        helpers,
        injectedDependencies: 'require',
        transforms: { classes: true, classProperties: { loose: true }, privateMethods: true },
      });
      expect(code).not.toContain('class Child');
      const context = { ...globals, result: undefined };
      runInNewContext(code, context);
      expect(context.result).toEqual([42, 7, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 9]);
    },
  );
  test('derived constructor locals do not shadow private keys', () => {
    const code = compile(
      `
      class Base {}
      class Child extends Base {
        #this=1; #result=2; #super=3; #newtarget=4;
        constructor(n){
          super();
          this.values=[this.#this,this.#result,this.#super,this.#newtarget,n];
        }
      }
      globalThis.result=new Child(5).values;
    `,
      {
        helpers,
        injectedDependencies: 'require',
        transforms: { classes: true, classProperties: { loose: true }, privateMethods: true },
      },
    );
    expect(code).not.toContain('class Child');
    const context = { require, result: undefined };
    runInNewContext(code, context);
    expect(context.result).toEqual([1, 2, 3, 4, 5]);
  });
  test('an unrelated intrinsic binding keeps its original name', () => {
    const code = compile(
      'function Promise(){};globalThis.result=[Promise.name,{...{value:1}}.value];',
      {
        transforms: { objectRestSpread: { loose: false, useBuiltIns: false } },
        helpers,
      },
    );
    expect(code).not.toContain('...');
    const context = { require, result: undefined };
    runInNewContext(code, context);
    expect(context.result).toEqual(['Promise', 1]);
  });
  for (const entry of captures)
    test(entry.name, async () => {
      if (
        entry.name !== 'resource helper globals' ||
        Number(process.versions.node.split('.')[0]) >= 24
      ) {
        const native = { require, Symbol, result: undefined };
        runInNewContext(entry.source, native);
        expect(await native.result).toEqual(entry.expected);
      }
      const code = compile(entry.source, { transforms: entry.transforms, helpers });
      expect(code).not.toMatch(entry.syntax);
      const context = { require, Symbol, result: undefined };
      runInNewContext(code, context);
      expect(await context.result).toEqual(entry.expected);
    });
  test.each([false, true])('escaped helper names, compact=%s', compact => {
    const source = String.raw`const _ext\u0065nds='user',babelH\u{65}lpers='external';globalThis.result=[_extends,babelHelpers,{...{value:1}}];`;
    const code = compile(source, {
      compact,
      transforms: { objectRestSpread: { loose: true, useBuiltIns: false } },
      helpers,
    });
    expect(code).not.toContain('...');
    const context = { require, Symbol, result: undefined };
    runInNewContext(code, context);
    expect(context.result).toEqual(['user', 'external', { value: 1 }]);
  });
  test.each([false, true])(
    'user namespace retains helper-like references, compact=%s',
    async compact => {
      const code = compile(
        `namespace babelHelpers {
        export const value = 7;
      }
      async function read() { return babelHelpers.value; }
      globalThis.result = read();`,
        { typescript: 'strip', compact, transforms: { asyncFunctions: true }, helpers },
        'input.ts',
      );
      expect(code).not.toMatch(/namespace |async function/);
      const context = { require, result: undefined };
      runInNewContext(code, context);
      expect(await context.result).toBe(7);
    },
  );
  for (const privateClass of [false, true]) {
    test.each([false, true])(
      `helpers initialize before top-level disposal, privateClass=${privateClass}, compact=%s`,
      async compact => {
        const source = `#!/usr/bin/env node
"use helper-order";
export const events = [];
using resource = {
  [Symbol.dispose || Symbol.for("Symbol.dispose")]() { events.push("disposed"); }
};
${privateClass ? 'class Box { #value = 7; read() { return this.#value; } }' : ''}
export const result = ${privateClass ? 'new Box().read()' : '7'};`;
        const code = compile(
          source,
          {
            compact,
            helpers,
            transforms: { explicitResourceManagement: true, classes: privateClass },
          },
          'input.mjs',
        );
        expect(code).toMatch(/^#!\/usr\/bin\/env node\n["']use helper-order["'];/);
        expect(code).not.toMatch(/\busing resource\b|#value/);
        expect(code).not.toMatch(/\brequire\(/);
        const result = await importCode(moduleImports(code));
        expect(result.result).toBe(7);
        expect(result.events).toEqual(['disposed']);
      },
    );
  }
  test('named regexp adapter executes in native ESM', async () => {
    const code = compile(
      'export default /(?<x>a)/.exec("a").groups.x;',
      { transforms: { regexpNamedCaptureGroups: true }, helpers },
      'input.mjs',
    );
    expect(code).not.toContain('(?<x>');
    expect(code).not.toMatch(/\brequire\(/);
    expect((await importCode(moduleImports(code))).default).toBe('a');
  });
  test('global protection preserves public exports, live references and shorthand keys', async () => {
    const source = `export let Object=null, factory=(parameter)=>parameter;export {Object as alias};export function update(){Object=8}export const result={...{value:1}};export const read=()=>({Object});`;
    const code = compile(
      source,
      { transforms: { objectRestSpread: { loose: false, useBuiltIns: false } }, helpers },
      'input.mjs',
    );
    const result = await importCode(moduleImports(code));
    expect(result.Object).toBeNull();
    expect(Object.keys(result).sort()).toEqual([
      'Object',
      'alias',
      'factory',
      'read',
      'result',
      'update',
    ]);
    expect((result.factory as (value: number) => number)(7)).toBe(7);
    expect(result.alias).toBeNull();
    expect(result.result).toEqual({ value: 1 });
    (result.update as () => void)();
    expect(result.Object).toBe(8);
    expect(result.alias).toBe(8);
    expect((result.read as () => unknown)()).toEqual({ Object: 8 });
  });
});

// Explicit module filenames must select imports even without import/export syntax.
describe.each(modes)('explicit module helper loading $mode $version', helpers => {
  test.each([
    {
      name: 'adapter',
      source: 'const [x]=[5];globalThis.__helperModuleResult=x;',
      transforms: { destructuring: true },
    },
    {
      name: 'Oxc bridge',
      source: 'async function read(){return 6}globalThis.__helperModuleResult=await read();',
      transforms: { asyncFunctions: true },
    },
  ])('$name', async ({ source, transforms }) => {
    const code = compile(source, { transforms, helpers }, 'input.mjs');
    expect(code).not.toMatch(/\brequire\(/);
    await importCode(moduleImports(code));
    const host = globalThis as typeof globalThis & { __helperModuleResult?: number };
    expect(host.__helperModuleResult).toBe(source.includes('return 6') ? 6 : 5);
    delete host.__helperModuleResult;
  });
});

test.each([
  'globalThis.observed = Promise.name; function Promise() {}',
  'class Promise { static observed = this.name } globalThis.observed = Promise.observed;',
])('inline async helpers preserve declaration names in %s', async source => {
  const code = compile(source + 'globalThis.result = (async () => 42)();', {
    transforms: { asyncFunctions: true },
  });
  const context = { observed: undefined, result: undefined };
  runInNewContext(code, context);
  expect(await context.result).toBe(42);
  expect(context.observed).toBe('Promise');
});

test('helper renames preserve hoisting, descriptors and a shadowed Object', async () => {
  const code = compile(
    `
    const Object = 7;
    export const before = [Promise.name, Promise(), Object];
    export function Promise() { return 3; }
    export const result = (async () => 42)();
  `,
    { transforms: { asyncFunctions: true } },
    'input.mjs',
  );
  const mod = await importCode(code);
  expect(mod.before).toEqual(['Promise', 3, 7]);
  expect(Object.getOwnPropertyDescriptor(mod.Promise, 'name')).toEqual({
    value: 'Promise',
    writable: false,
    enumerable: false,
    configurable: true,
  });
  expect(await mod.result).toBe(42);
});

test.each([false, true])(
  'renamed default classes retain their inner binding, block scoping %s',
  async blockScoping => {
    const code = compile(
      `
    export default class Promise {
      static observed = [this.name, Promise.name];
      static self() { return Promise; }
    }
    export const original = Promise;
    Promise = 123;
    export const result = (async () => 42)();
  `,
      { transforms: { asyncFunctions: true, blockScoping } },
      'input.mjs',
    );
    const mod = await importCode(code);
    const original = mod.original as { observed: string[]; self(): unknown };
    expect(original.observed).toEqual(['Promise', 'Promise']);
    expect(original.self()).toBe(original);
    expect(mod.default).toBe(123);
    expect(await mod.result).toBe(42);
  },
);

test.each([false, true])(
  'DCE removes a hoisted declaration but retains the effectful var, folding %s',
  async constantFolding => {
    const code = compile(
      `function Promise() {}
       var Promise = sideEffect();
       var Object = 7;
       globalThis.observed = globalThis.Object === Object;
       globalThis.result = (async () => 42)();`,
      {
        transforms: { asyncFunctions: true },
        optimize: { deadCodeElimination: true, moduleContext: true, constantFolding },
      },
    );
    let calls = 0;
    const context = { sideEffect: () => ++calls, observed: undefined, result: undefined };
    runInNewContext(code, context);
    expect(calls).toBe(1);
    expect(await context.result).toBe(42);
    expect(context.observed).toBe(true);
  },
);

test('DCE preserves the name of a live hoisted function sharing a var binding', async () => {
  const code = compile(
    `globalThis.observed = Promise.name;
     function Promise() {}
     var Promise = sideEffect();
     globalThis.result = (async () => 42)();`,
    {
      transforms: { asyncFunctions: true },
      optimize: { deadCodeElimination: true, moduleContext: true },
    },
  );
  let calls = 0;
  const context = { sideEffect: () => ++calls, observed: undefined, result: undefined };
  runInNewContext(code, context);
  expect(context.observed).toBe('Promise');
  expect(calls).toBe(1);
  expect(await context.result).toBe(42);
});

test.each([false, true])(
  'hoisted names follow directives and precede user code, compact=%s',
  async compact => {
    const code = compile(
      `#!/usr/bin/env node
"use strict";
globalThis.observed = [Object.name, Promise.name, (function () { return this; })()];
function Object() {}
function Promise() {}
globalThis.result = (async () => 42)();`,
      { compact, transforms: { asyncFunctions: true } },
      'input.cjs',
    );
    expect(code.startsWith('#!/usr/bin/env node')).toBe(true);
    const context = { observed: undefined, result: undefined };
    runInNewContext(code, context);
    expect(context.observed).toEqual(['Object', 'Promise', undefined]);
    expect(await context.result).toBe(42);
  },
);

test('block scoping protects inline helpers from globals hoisted out of a block', async () => {
  const code = compile(
    `{ const Promise = null; globalThis.saved = Promise; }
     globalThis.result = (async () => 42)();`,
    { transforms: { asyncFunctions: true, blockScoping: true } },
  );
  expect(code).not.toContain('const Promise');
  const context = { saved: undefined, result: undefined };
  runInNewContext(code, context);
  expect(context.saved).toBeNull();
  await expect(context.result).resolves.toBe(42);
});

test.each(['7.23.9', '7.29.7'])(
  'authored require survives async parameter lowering with runtime %s',
  async version => {
    const code = compile(
      `function require() { return 'authored'; }
     globalThis.result = (async ({x}) => [x, require()])({x: 42});`,
      {
        helpers: { mode: 'runtime', version },
        injectedDependencies: 'require',
        transforms: {
          parameters: true,
          destructuring: true,
          asyncFunctions: true,
          blockScoping: true,
        },
      },
    );
    const context = { require, result: undefined };
    runInNewContext(code, context);
    await expect(context.result).resolves.toEqual([42, 'authored']);
  },
);

test('DCE preserves generated and authored require calls in deferred async lowering', async () => {
  const code = compile(
    `function require() { return 'authored'; }
     async function read() { return [<View/>, require()]; }
     globalThis.result = read();`,
    {
      helpers: { mode: 'runtime', version: '7.29.7' },
      injectedDependencies: 'require',
      jsx: 'automatic',
      reactRefresh: {},
      transforms: { asyncFunctions: true },
      optimize: { deadCodeElimination: true },
    },
    'input.jsx',
  );
  const context = {
    View: 'View',
    require: (name: string) => (name === 'react/jsx-runtime' ? { jsx: () => 42 } : require(name)),
    result: undefined,
  };
  runInNewContext(code, context);
  await expect(context.result).resolves.toEqual([42, 'authored']);
});
