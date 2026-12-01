import { afterEach, expect, test, vi } from 'vitest';
import { originalPositionFor, TraceMap } from '@jridgewell/trace-mapping';
import { defineNativePipeline, defineNativePlugin, defineVisitor, transform } from '../../index';
import { native } from '../../native/binding';
import { ArtifactDemand } from '../../pipeline/artifacts';
import { SourceVersionStore } from '../source-versions';

afterEach(() => vi.restoreAllMocks());

const loaderContract = {
  fields: ['calleePath', 'calleeGlobal', 'staticArgument', 'argumentCount'],
  where: { calleePath: { equals: 'require' }, calleeGlobal: { equals: true } },
} as const;

test('projects global loader scalars without retaining an index, even when no calls match', () => {
  const materialize = vi.spyOn(native.NativeParsedSource.prototype, 'materialize');
  const routed = vi.spyOn(native.NativeParsedSource.prototype, 'materializeRouted');
  const records: unknown[] = [];
  const plugin = defineNativePlugin({
    name: 'diagnostics',
    editEffect: 'none',
    visitors: [
      defineVisitor('CallExpression', loaderContract, path => {
        records.push([path.node.staticArgument, path.node.argumentCount, path.getLocation()]);
      }),
    ],
  });
  const pipeline = defineNativePipeline({ phases: [{ name: 'source', plugins: [plugin] }] });
  for (const source of [
    "import { v } from 'a'; export const x = v;",
    "render('not-a-dependency');",
    "function f(require) { return require('shadowed'); }",
    "require('real');",
  ])
    expect(transform(source, 'input.js', pipeline).status).toBe('complete');
  expect(materialize).not.toHaveBeenCalled();
  expect(routed).toHaveBeenCalledTimes(4);
  expect(records).toEqual([
    ['real', 1, { start: { line: 1, column: 0 }, end: { line: 1, column: 15 } }],
  ]);
});

test('keeps original ranges, source/function maps and later scoped semantics across lowering', () => {
  const source =
    "import { v } from 'a';\nconst x: number = require('b');\nexport function f() { return v + x; }";
  const lower = {
    name: 'lower',
    native: { typescript: 'strip' as const, optimize: { constantFolding: true } },
  };
  const baseline = transform(source, 'input.ts', defineNativePipeline({ phases: [lower] }), {
    functionMap: true,
    sourceMapMode: 'character',
  });
  const records: unknown[] = [];
  const bindings: string[] = [];
  const materialize = vi.spyOn(native.NativeParsedSource.prototype, 'materialize');
  const ensure = vi.spyOn(SourceVersionStore.prototype, 'ensure');
  const result = transform(
    source,
    'input.ts',
    defineNativePipeline({
      phases: [
        {
          name: 'diagnostics',
          plugins: [
            defineNativePlugin({
              name: 'source',
              editEffect: 'none',
              visitors: [
                defineVisitor('ImportDeclaration', { fields: ['source'] }, path => {
                  records.push([path.node.source, path.getLocation()]);
                }),
                defineVisitor('CallExpression', loaderContract, path => {
                  records.push([path.node.staticArgument, path.getLocation()]);
                }),
              ],
            }),
          ],
        },
        lower,
        {
          name: 'module',
          plugins: [
            defineNativePlugin({
              name: 'module',
              editEffect: 'none',
              visitors: [
                defineVisitor('Program', { scope: true }, path => {
                  for (const name of ['v', 'x', 'f']) {
                    expect(path.scope.getBinding(name)).toBeTruthy();
                    bindings.push(name);
                  }
                }),
              ],
            }),
          ],
        },
      ],
    }),
    { functionMap: true, sourceMapMode: 'character' },
  );
  expect(records).toEqual([
    ['a', { start: { line: 1, column: 0 }, end: { line: 1, column: 22 } }],
    ['b', { start: { line: 2, column: 18 }, end: { line: 2, column: 30 } }],
  ]);
  expect(bindings).toEqual(['v', 'x', 'f']);
  expect(materialize).toHaveBeenCalledTimes(1); // Later scoped phase only.
  expect(ensure.mock.results[0].value.plan).toBe('stateless-semantic');
  expect(result.status).toBe('complete');
  if (result.status !== 'complete' || baseline.status !== 'complete')
    throw new Error('transform failed');
  expect(result.code).toBe(baseline.code);
  expect(result.functionMap).toEqual(baseline.functionMap);
  const lines = result.code.split('\n');
  const line = lines.findIndex(text => text.includes('require("b")'));
  expect(line).toBeGreaterThanOrEqual(0);
  expect(
    originalPositionFor(new TraceMap({ version: 3, sources: ['input.ts'], ...result.map }), {
      line: line + 1,
      column: lines[line].indexOf('require'),
    }),
  ).toMatchObject({ line: 2, column: 18 });
});

test('transient artifacts expire after routing, while indexed capabilities and reuse still retain', () => {
  const ensure = vi.spyOn(SourceVersionStore.prototype, 'ensure');
  const materialize = vi.spyOn(native.NativeParsedSource.prototype, 'materialize');
  const scalar = defineNativePlugin({
    name: 'scalar',
    editEffect: 'none',
    visitors: [defineVisitor('CallExpression', loaderContract, () => {})],
  });
  expect(
    transform(
      "require('a')",
      'input.js',
      defineNativePipeline({ phases: [{ name: 'one', plugins: [scalar] }] }),
    ).status,
  ).toBe('complete');
  expect(ensure.mock.results[0].value.version.availableArtifacts).toBe(ArtifactDemand.RenderedText);
  expect(materialize).not.toHaveBeenCalled();
  const observations: unknown[] = [];
  const scoped = defineNativePlugin({
    name: 'scoped',
    editEffect: 'none',
    visitors: [
      defineVisitor('Program', { scope: true }, path =>
        observations.push(path.scope.hasBinding('local')),
      ),
    ],
  });
  expect(
    transform(
      'const local = 1;',
      'input.js',
      defineNativePipeline({
        phases: [
          { name: 'one', plugins: [scalar] },
          { name: 'two', plugins: [scoped] },
        ],
      }),
    ).status,
  ).toBe('complete');
  expect(observations).toEqual([true]);
  expect(materialize).toHaveBeenCalledTimes(1);
  materialize.mockClear();
  expect(
    transform(
      "require('a')",
      'input.js',
      defineNativePipeline({
        phases: [{ name: 'fresh', plugins: [scalar], requiresFreshSemantics: true }],
      }),
    ).status,
  ).toBe('complete');
  expect(materialize).toHaveBeenCalledTimes(1);
});

test('transient semantic routing preserves early errors and can apply ordinary text edits', () => {
  const plugin = defineNativePlugin({
    name: 'edit',
    editEffect: 'expression-shape',
    visitors: [defineVisitor('CallExpression', loaderContract, path => path.replaceWith('42'))],
  });
  const pipeline = defineNativePipeline({ phases: [{ name: 'edit', plugins: [plugin] }] });
  expect(() => transform("let x; let x; require('a')", 'input.js', pipeline)).toThrow();
  const result = transform("const x = require('a'); globalThis.answer = x;", 'input.js', pipeline);
  expect(result.status).toBe('complete');
  if (result.status !== 'complete') throw new Error('transform failed');
  const target: { answer?: number } = {};
  new Function('globalThis', result.code)(target);
  expect(target.answer).toBe(42);
});
