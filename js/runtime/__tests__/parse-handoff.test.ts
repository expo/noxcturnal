import { afterEach, expect, test, vi } from 'vitest';
import {
  defineNativePipeline,
  defineNativePlugin,
  defineVisitor,
  transform,
  type PreflightPlan,
} from '../../index';
import { native, type NativeParsedSourceBinding } from '../../native/binding';

afterEach(() => vi.restoreAllMocks());

const fixtures: [string, string, string, PreflightPlan][] = [
  [
    'JavaScript',
    'input.js',
    "import {v} from 'a'; export const x = require('b') + v;",
    { optimize: { constantFolding: true } },
  ],
  [
    'TypeScript',
    'input.ts',
    "import {v} from 'a'; export const x: number = require('b') + v;",
    { typescript: 'strip' },
  ],
  [
    'TypeScript prepass',
    'input.ts',
    'enum E { A } export function f(x: number = E.A) { return x; }',
    { typescript: 'strip', transforms: { parameters: true } },
  ],
  [
    'JSX',
    'input.jsx',
    "import React from 'react'; export const x = <View/>;",
    { jsx: 'automatic', injectedDependencies: 'require' },
  ],
  [
    'regexp AST option mismatch',
    'input.js',
    String.raw`export const re = /\p{ASCII}/u;`,
    { transforms: { regexpUnicodePropertyEscapes: true } },
  ],
];

test.each(fixtures)(
  'read-only handoff preserves the complete result and diagnostics for %s',
  (_, filename, source, plan) => {
    const outputs = [false, true].map(handoff => {
      const records: unknown[] = [];
      let scopedVisits = 0;
      const binding =
        filename.endsWith('.ts') && source.startsWith('enum')
          ? 'f'
          : source.includes('const re')
            ? 're'
            : 'x';
      const result = transform(
        source,
        filename,
        defineNativePipeline({
          phases: [
            {
              name: 'pristine',
              plugins: [
                defineNativePlugin({
                  name: 'source-diagnostics',
                  // The control emits no edits, but deliberately does not promise read-only execution.
                  editEffect: handoff ? 'none' : 'text-only',
                  visitors: [
                    defineVisitor('ImportDeclaration', { fields: ['source'] }, path => {
                      records.push([path.node.source, path.getLocation()]);
                    }),
                    defineVisitor(
                      'CallExpression',
                      {
                        fields: ['calleeGlobal', 'staticArgument'],
                        where: {
                          calleePath: { equals: 'require' },
                          calleeGlobal: { equals: true },
                        },
                      },
                      path => {
                        records.push([path.node.staticArgument, path.getLocation()]);
                      },
                    ),
                  ],
                }),
              ],
            },
            { name: 'native', native: plan },
            {
              name: 'module',
              plugins: [
                defineNativePlugin({
                  name: 'scope',
                  editEffect: 'none',
                  visitors: [
                    defineVisitor('Program', { scope: true }, path => {
                      scopedVisits++;
                      expect(path.scope.hasBinding(binding)).toBe(true);
                    }),
                  ],
                }),
              ],
            },
          ],
        }),
        { functionMap: true, sourceMapMode: 'character' },
      );
      expect(result.status).toBe('complete');
      expect(scopedVisits).toBe(1);
      return { result, records };
    });
    expect(outputs[1]).toEqual(outputs[0]);
  },
);

test('hands the exact observed owner to the native phase and consumes it once', () => {
  const observe = vi.spyOn(native.NativeParsedSource.prototype, 'observeRouted');
  const consume = vi.spyOn(native.NativePipelineSession.prototype, 'runNativePhasesFromParsed');
  const pipeline = defineNativePipeline({
    phases: [
      {
        name: 'source',
        plugins: [
          defineNativePlugin({
            name: 'scalar',
            editEffect: 'none',
            visitors: [defineVisitor('CallExpression', { fields: ['calleeGlobal'] }, () => {})],
          }),
        ],
      },
      { name: 'lower', native: { optimize: { constantFolding: true } } },
    ],
  });
  const result = transform("const x = require('a');", 'input.js', pipeline);
  expect(result.status).toBe('complete');
  expect(observe).toHaveBeenCalledTimes(1);
  expect(consume).toHaveBeenCalledTimes(1);
  const owner = observe.mock.contexts[0] as NativeParsedSourceBinding;
  expect(consume.mock.calls[0][1]).toBe(owner);
  expect(() => owner.syntaxFacts()).toThrow(/consumed/);
});

test('byte edits prevent handoff and native work sees the committed source', () => {
  const observe = vi.spyOn(native.NativeParsedSource.prototype, 'observeRouted');
  const result = transform(
    "globalThis.answer = require('a');",
    'input.js',
    defineNativePipeline({
      phases: [
        {
          name: 'edit',
          plugins: [
            defineNativePlugin({
              name: 'replace',
              editEffect: 'expression-shape',
              visitors: [
                defineVisitor('CallExpression', { fields: ['calleeGlobal'] }, path =>
                  path.replaceWith('40 + 2'),
                ),
              ],
            }),
          ],
        },
        { name: 'native', native: { optimize: { constantFolding: true } } },
      ],
    }),
  );
  expect(result.status).toBe('complete');
  expect(observe).not.toHaveBeenCalled();
  if (result.status !== 'complete') throw new Error('transform failed');
  const context: { answer?: number } = {};
  new Function('globalThis', result.code)(context);
  expect(context.answer).toBe(42);
});

test('an observer error releases the borrowed parse before native execution', () => {
  const observe = vi.spyOn(native.NativeParsedSource.prototype, 'observeRouted');
  const consume = vi.spyOn(native.NativePipelineSession.prototype, 'runNativePhasesFromParsed');
  const pipeline = defineNativePipeline({
    phases: [
      {
        name: 'source',
        plugins: [
          defineNativePlugin({
            name: 'failing-observer',
            editEffect: 'none',
            visitors: [
              defineVisitor('CallExpression', { fields: ['calleeGlobal'] }, () => {
                throw new Error('observer failed');
              }),
            ],
          }),
        ],
      },
      { name: 'native', native: { optimize: { constantFolding: true } } },
    ],
  });
  expect(() => transform("require('a')", 'input.js', pipeline)).toThrow('observer failed');
  expect(observe).toHaveBeenCalledTimes(1);
  expect(consume).not.toHaveBeenCalled();
  const owner = observe.mock.contexts[0] as NativeParsedSourceBinding;
  expect(() => owner.syntaxFacts()).toThrow(/consumed/);
});
