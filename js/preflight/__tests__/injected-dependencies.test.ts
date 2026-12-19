import { expect, test } from 'vitest';
import { defineNativePipeline, transform, type PreflightPlan } from '../../index';

function run(source: string, native: PreflightPlan, filename = 'input.jsx') {
  return transform(
    source,
    filename,
    defineNativePipeline({ phases: [{ name: 'native', native }] }),
  );
}
function complete(source: string, native: PreflightPlan, filename = 'input.jsx') {
  const result = run(source, native, filename);
  expect(result.status).toBe('complete');
  if (result.status !== 'complete') throw new Error(`unexpected ${result.reason}`);
  return result;
}
const helperPlan = {
  transforms: { asyncFunctions: true },
  helpers: { mode: 'runtime' as const, moduleName: '@babel/runtime', version: '7.29.7' },
};

test('forced require dependencies preserve authored ESM declarations', () => {
  const result = complete(
    'import authored from "authored";export const element=<View value={authored}/>;',
    { jsx: 'automatic', injectedDependencies: 'require' },
  );
  expect(result.code).toMatch(/import authored from ["']authored["']/);
  expect(result.code).toMatch(/require\(["']react\/jsx-runtime["']\)/);
  expect(result.code).not.toMatch(/from ["']react\/jsx-runtime/);
  expect(result.code).toContain('export const element');
});

test('explicit import and omitted policy preserve default ESM dependency output', () => {
  const source = 'import value from "authored";export const element=<View value={value}/>;';
  const implicit = complete(source, { jsx: 'automatic' });
  const imports = complete(source, { jsx: 'automatic', injectedDependencies: 'import' });
  expect(imports.code).toBe(implicit.code);
  expect(imports.code).toMatch(/from ["']react\/jsx-runtime["']/);
});

test.each(['automatic', 'automatic-development'] as const)(
  'forced require covers %s JSX and custom JSX runtime modules',
  jsx => {
    const result = complete('export const element=<><View/></>;', {
      jsx,
      jsxImportSource: 'custom-react',
      injectedDependencies: 'require',
    });
    expect(result.code).toMatch(/require\(["']custom-react\/jsx-(?:dev-)?runtime["']\)/);
    expect(result.code).not.toMatch(/from ["']custom-react/);
  },
);

test('generated require calls cannot capture an authored require binding or helper name', () => {
  const result = complete(
    'const require=()=>"authored";const _reactJsxRuntime=123;const element=<View/>;globalThis.result=[element,require(),_reactJsxRuntime];',
    { jsx: 'automatic', injectedDependencies: 'require' },
  );
  const loads: string[] = [];
  const global: { result?: unknown } = {};
  new Function('require', 'View', 'globalThis', result.code)(
    (source: string) => {
      loads.push(source);
      return { jsx: () => 42 };
    },
    () => null,
    global,
  );
  expect(loads).toEqual(['react/jsx-runtime']);
  expect(global.result).toEqual([42, 'authored', 123]);
});

test('protecting require preserves its public export name', () => {
  const result = complete('export const require=()=>"authored";export const element=<View/>;', {
    jsx: 'automatic',
    injectedDependencies: 'require',
  });
  expect(result.code).toMatch(/as require\s*}/);
  expect(result.code).toMatch(/require\(["']react\/jsx-runtime/);
  expect(result.code).not.toMatch(/const require\s*=/);
});

test('runtime helpers can require while authored imports remain ESM', () => {
  const result = complete(
    'import authored from "authored";export async function action(){await authored();}',
    { ...helperPlan, injectedDependencies: 'require' },
  );
  expect(result.code).toMatch(/import authored from ["']authored["']/);
  expect(result.code).toMatch(/require\(["']@babel\/runtime\/helpers\/asyncToGenerator["']\)/);
});

test('required Babel helpers execute with the runtime default-export interop', async () => {
  const result = complete(
    'async function action(){return await Promise.resolve(42);}',
    { ...helperPlan, injectedDependencies: 'require' },
    'input.js',
  );
  expect(await new Function('require', `${result.code};return action();`)(require)).toBe(42);
});

test.each(['7.0.0', '7.29.7'])(
  'helper availability at %s still controls runtime versus inline emission',
  version => {
    const source = 'export class C extends Base {constructor(){super();}}';
    const result = complete(source, {
      transforms: { classes: true },
      helpers: { ...helperPlan.helpers, version },
      injectedDependencies: 'require',
    });
    expect(result.code).not.toMatch(/from ["']@babel\/runtime/);
    expect(result.code).toMatch(/require\(/);
  },
);

test('custom Babel helper fragments also honor require mode', () => {
  const result = complete(
    'import authored from "authored";export class C extends authored {method(){return super.method();}}',
    { transforms: { classes: true }, helpers: helperPlan.helpers, injectedDependencies: 'require' },
  );
  expect(result.code).toMatch(/import authored from ["']authored["']/);
  expect(result.code).toMatch(/require\(["']@babel\/runtime\/helpers\//);
  expect(result.code).not.toMatch(/from ["']@babel\/runtime/);
});

test('inline helper output is independent of dependency policy', () => {
  const source = 'async function action(){return await value();}';
  const native: PreflightPlan = {
    transforms: { asyncFunctions: true },
    helpers: { mode: 'inline' },
  };
  const implicit = complete(source, native, 'input.js');
  for (const injectedDependencies of ['import', 'require'] as const) {
    const result = complete(source, { ...native, injectedDependencies }, 'input.js');
    expect(result.code).toBe(implicit.code);
  }
});

test('default script emission remains requires and forced import rejects explicit script dialects', () => {
  const source = 'async function action(){await value();}';
  const result = complete(source, helperPlan, 'input.cjs');
  expect(result.code).toMatch(/require\(/);
  expect(() => run(source, { ...helperPlan, injectedDependencies: 'import' }, 'input.cjs')).toThrow(
    'CommonJS script dialect',
  );
  expect(() =>
    run(
      source,
      { ...helperPlan, typescript: 'strip', injectedDependencies: 'import' },
      'input.cts',
    ),
  ).toThrow('CommonJS script dialect');
});

test('unsupported custom helper module layouts keep their existing boundary', () => {
  const native = {
    ...helperPlan,
    helpers: { ...helperPlan.helpers, moduleName: 'custom-runtime' },
  };
  const source = 'export async function action(){await value();}';
  const implicit = run(source, native);
  const forced = run(source, { ...native, injectedDependencies: 'require' });
  expect(forced.status).toBe('bailout');
  expect(implicit.status).toBe('bailout');
  if (forced.status === 'bailout' && implicit.status === 'bailout')
    expect(forced.reason).toBe(implicit.reason);
});

test('invalid dependency policy throws', () => {
  expect(() =>
    defineNativePipeline({
      phases: [
        { name: 'invalid', native: { injectedDependencies: 'auto' } as unknown as PreflightPlan },
      ],
    }),
  ).toThrow('invalid injectedDependencies');
});

test.each(['declare const require: any;', 'declare function require(name:string): any;'])(
  'ambient require does not become an undefined renamed binding during stripping: %s',
  declaration => {
    const result = complete(
      `${declaration} const m=require("m");const e=<View/>;globalThis.result=[m,e];`,
      { jsx: 'automatic', typescript: 'strip', injectedDependencies: 'require' },
      'input.tsx',
    );
    const loads: string[] = [];
    const target: { result?: unknown } = {};
    new Function('require', 'View', 'globalThis', result.code)(
      (name: string) => {
        loads.push(name);
        return name === 'm' ? 42 : { jsx: () => 7 };
      },
      () => null,
      target,
    );
    expect(target.result).toEqual([42, 7]);
    expect(loads).toContain('m');
    expect(result.code).not.toMatch(/_require\(["']m["']\)/);
  },
);

const reactCompiler = {
  compilationMode: 'infer',
  panicThreshold: 'none',
  target: '19',
  enableResetCacheOnSourceFileChanges: false,
} as const;
const component = 'function Component({value}) { return <View value={value}/>; }';

test('React Compiler require policy preserves authored imports from its runtime module', () => {
  const result = complete(
    `import { marker as authored } from 'react/compiler-runtime';
     import untouched from 'untouched';
     ${component}
     export { Component, authored, untouched };`,
    { reactCompiler, jsx: 'automatic', injectedDependencies: 'require' },
  );
  expect(result.code).toMatch(
    /import \{ marker as authored \} from ["']react\/compiler-runtime["']/,
  );
  expect(result.code).toMatch(/import untouched from ["']untouched["']/);
  expect(result.code).toMatch(/require\(["']react\/compiler-runtime["']\)/);
  expect(result.code).toMatch(/require\(["']react\/jsx-runtime["']\)/);
  expect(result.code).toMatch(/_c\(\d+\)/);
});

test('React Compiler import policy and implicit policy retain existing import behavior', () => {
  const source = `import { marker } from 'react/compiler-runtime'; ${component} export {Component,marker};`;
  const implicit = complete(source, { reactCompiler, jsx: 'automatic' });
  const explicit = complete(source, {
    reactCompiler,
    jsx: 'automatic',
    injectedDependencies: 'import',
  });
  expect(explicit.code).toBe(implicit.code);
  expect(explicit.code).toMatch(
    /import \{[^}]*c as _c[^}]*\} from ["']react\/compiler-runtime["']/,
  );
  expect(explicit.code).not.toContain('require(');
});

test.each([
  ['', 'input.jsx'],
  ['const require = name => "authored:" + name; const _require = 9;', 'input.jsx'],
  ['function require(name) { return "authored:" + name; }', 'input.jsx'],
  ['declare const require: any;', 'input.tsx'],
  ['declare function require(name: string): any;', 'input.tsx'],
])(
  'React Compiler loader references survive authored require protection: %s',
  (declaration, filename) => {
    const result = complete(
      `${declaration}
     ${component}
     function nested(require) { return require('nested'); }
     globalThis.result = [Component({value:42}), nested(name => name), require('authored')];`,
      { reactCompiler, jsx: 'automatic', typescript: 'strip', injectedDependencies: 'require' },
      filename,
    );
    const loads: string[] = [];
    const target: { result?: unknown } = {};
    new Function('require', 'View', 'globalThis', result.code)(
      (name: string) => {
        loads.push(name);
        if (name === 'react/compiler-runtime')
          return { c: (size: number) => Array(size).fill(Symbol.for('react.memo_cache_sentinel')) };
        if (name === 'react/jsx-runtime')
          return { jsx: (_type: unknown, props: { value: number }) => props.value };
        return name;
      },
      () => null,
      target,
    );
    expect(loads).toContain('react/compiler-runtime');
    expect(loads).toContain('react/jsx-runtime');
    expect(target.result).toEqual([
      42,
      'nested',
      declaration.startsWith('const require') || declaration.startsWith('function require')
        ? 'authored:authored'
        : 'authored',
    ]);
    expect(result.code).toMatch(/_c\(\d+\)/);
  },
);

test('React Compiler, JSX, and runtime helpers share forced require emission', () => {
  const result = complete(
    `${component} async function worker() { return await Promise.resolve(1); } export {Component, worker};`,
    { ...helperPlan, reactCompiler, jsx: 'automatic', injectedDependencies: 'require' },
  );
  for (const dependency of [
    'react/compiler-runtime',
    'react/jsx-runtime',
    '@babel/runtime/helpers/asyncToGenerator',
  ])
    expect(result.code).toContain(`require("${dependency}")`);
  expect(result.code).not.toMatch(/import.*from/);
});

test.each(['input.cjs', 'input.cts'])(
  'React Compiler import policy rejects script dialect: %s',
  filename => {
    expect(() =>
      run(
        'function Component(){return 1}',
        { reactCompiler, injectedDependencies: 'import' },
        filename,
      ),
    ).toThrow('CommonJS script dialect');
  },
);

test('React Compiler dependency policy does not rename authored require when no dependency is emitted', () => {
  const source = 'const require = value => value; globalThis.result = require(42);';
  expect(complete(source, { reactCompiler, injectedDependencies: 'require' }).code).toBe(
    complete(source, { reactCompiler }).code,
  );
});

test('React Compiler loader stays free when require is an authored import', () => {
  const result = complete(
    `import require from 'authored-loader'; ${component} export const value = require('authored'); export {Component};`,
    { reactCompiler, jsx: 'automatic', injectedDependencies: 'require' },
  );
  expect(result.code).toMatch(/import _require from ["']authored-loader["']/);
  expect(result.code).toMatch(/_require\(["']authored["']\)/);
  expect(result.code).toMatch(/require\(["']react\/compiler-runtime["']\)/);
  expect(result.code).toMatch(/require\(["']react\/jsx-runtime["']\)/);
});

for (const version of ['7.23.9', '7.29.7']) {
  for (const blockScoping of [false, true]) {
    for (const refresh of [false, true]) {
      test.each([
        { name: 'hoisted', declaration: 'function require(name) { return name; }' },
        { name: 'lexical', declaration: 'const require = name => name;' },
        {
          name: 'reserved alias',
          declaration: 'const _require = 42; const require = name => name;',
        },
      ])(
        `$name loader with compiler, JSX and async runtime ${version}, blockScoping=${blockScoping}, refresh=${refresh}`,
        async ({ name, declaration }) => {
          const result = complete(
            `${declaration}
             ${component}
             async function read() {
               return [Component({value: ${name === 'reserved alias' ? '_require' : '42'}}),
                       require('react/jsx-runtime'), (require => require('nested'))(x => x)];
             }
             globalThis.result = read();`,
            {
              reactCompiler,
              reactRefresh: refresh ? {} : undefined,
              jsx: 'automatic',
              helpers: { mode: 'runtime', version },
              injectedDependencies: 'require',
              transforms: { asyncFunctions: true, blockScoping },
              optimize: { deadCodeElimination: true },
            },
          );
          const loads: string[] = [];
          const target = { result: undefined };
          new Function(
            'require',
            'View',
            'globalThis',
            '$RefreshReg$',
            '$RefreshSig$',
            result.code,
          )(
            (name: string) => {
              loads.push(name);
              if (name === 'react/compiler-runtime')
                return {
                  c: (size: number) => Array(size).fill(Symbol.for('react.memo_cache_sentinel')),
                };
              if (name === 'react/jsx-runtime')
                return { jsx: (_type: unknown, props: { value: number }) => props.value };
              return require(name);
            },
            () => null,
            target,
            () => {},
            () => (value: unknown) => value,
          );
          await expect(target.result).resolves.toEqual([42, 'react/jsx-runtime', 'nested']);
          expect(loads.sort()).toEqual([
            '@babel/runtime/helpers/asyncToGenerator',
            'react/compiler-runtime',
            'react/jsx-runtime',
          ]);
        },
      );
    }
  }
}
