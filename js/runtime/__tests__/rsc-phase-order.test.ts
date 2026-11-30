import { expect, test } from 'vitest';
import {
  defineNativePipeline,
  defineNativePlugin,
  defineVisitor,
  transform,
  NativeTransformError,
  type Code,
} from '../../index';

interface BoundaryFacts {
  moduleServer: boolean;
  extractions: number;
}

function typedExportAnalysis() {
  return defineNativePlugin({
    name: 'typed-rsc-export-analysis',
    contract: {
      queries: [{ bindings: [{}] }],
      metadata: { writes: ['typedBindings', 'serverExports'] },
    },
    visitors: [
      defineVisitor(
        'Program',
        {
          scope: true,
          children: { directives: { route: 'Directive', fields: ['value'] } },
        },
        path => {
          const facts = path.context.pluginData as BoundaryFacts;
          const directive = path
            .getChildList('directives', { filter: true })
            .find(item => item.node.value === 'use server');
          facts.moduleServer = directive != null;
          directive?.remove();
          const bindings = path.context.query({ bindings: [{ scopeId: path.scope.id }] }).bindings;
          path.context.metadata.set(
            'typedBindings',
            bindings.map(binding => ({
              name: binding.name,
              spaces: binding.spaces,
              ambient: binding.ambient,
            })),
          );
          path.context.metadata.set(
            'serverExports',
            facts.moduleServer
              ? bindings
                  .filter(binding => binding.spaces.includes('value') && !binding.ambient)
                  .map(binding => binding.name)
                  .sort()
              : [],
          );
        },
      ),
    ],
  });
}

function inlineExtraction() {
  return defineNativePlugin({
    name: 'rsc-extraction-after-types',
    visitors: [
      defineVisitor(
        'Function',
        {
          fields: ['async'],
          scope: true,
          extraction: true,
          children: {
            body: {
              route: 'FunctionBody',
              children: { directives: { route: 'Directive', fields: ['value'] } },
            },
          },
        },
        path => {
          const facts = path.context.pluginData as BoundaryFacts;
          if (facts.moduleServer) return;
          const directive = path
            .getChild('body', { filter: true })
            ?.getChildList('directives', { filter: true })
            .find(item => item.node.value === 'use server');
          if (!directive) return;
          if (!path.node.async) throw path.buildCodeFrameError('Server Functions must be async');
          facts.extractions++;
          const action = path.scope.getProgramParent().generateUid('action');
          const plan = path.planFunctionExtraction({
            removeDirectives: ['use server'],
          });
          const closure = plan.captures.length ? path.scope.generateUid('closure') : null;
          const extracted = plan.emit({
            closure: closure
              ? { parameter: closure, value: path.context.code.template`${closure}.value` }
              : undefined,
          });
          let values: Code = '';
          for (const [index, capture] of plan.captures.entries())
            values = path.context.code.template`${values}${index ? ',' : ''}${capture.reference}`;
          extracted.hoist({
            declaration: path.context.code.template`var ${action} = ${extracted.code};`,
            replacement: closure
              ? path.context.code.template`${action}.bind(null, {get value(){return [${values}];}})`
              : action,
          });
        },
      ),
    ],
  });
}

function pipeline() {
  return defineNativePipeline({
    phases: [
      { name: 'classify-typed-exports', plugins: [typedExportAnalysis()] },
      { name: 'strip-types', native: { typescript: 'strip' } },
      { name: 'extract-inline-actions', plugins: [inlineExtraction()] },
    ],
  });
}

test('typed export facts survive stripping without carrying node IDs into extraction', () => {
  const facts: BoundaryFacts = { moduleServer: false, extractions: 0 };
  const result = transform(
    `"use server";
export type T = number;
export interface Props { value: T }
export declare function ambient(): void;
export async function action(x: T) { "use server"; return x; }
export enum E { A }
export namespace N { export const value = 1; }`,
    'actions.ts',
    pipeline(),
    { pluginData: facts },
  );
  expect(result.status).toBe('complete');
  if (result.status !== 'complete') throw new Error('unexpected RSC bailout');
  expect(result.metadata.serverExports).toEqual(['E', 'N', 'action']);
  expect(result.metadata.typedBindings).toEqual(
    expect.arrayContaining([
      { name: 'T', spaces: ['type'], ambient: false },
      { name: 'Props', spaces: ['type'], ambient: false },
      { name: 'ambient', spaces: ['value'], ambient: true },
    ]),
  );
  expect(facts).toEqual({ moduleServer: true, extractions: 0 });
  expect(result.code).not.toContain('interface Props');
  expect(result.code).not.toContain('declare function');
  expect(result.code).toContain('async function action');
});

test('outer generic annotations can be stripped before native inline extraction', async () => {
  const facts: BoundaryFacts = { moduleServer: false, extractions: 0 };
  const result = transform(
    `type T = number;
declare const absent: string;
function outer<U>(x: T) {
  return async (y: U) => { "use server"; return x; };
}`,
    'actions.ts',
    pipeline(),
    { pluginData: facts },
  );
  expect(result.status).toBe('complete');
  if (result.status !== 'complete') throw new Error('unexpected RSC bailout');
  expect(result.metadata.typedBindings).toEqual(
    expect.arrayContaining([
      { name: 'T', spaces: ['type'], ambient: false },
      { name: 'absent', spaces: ['value'], ambient: true },
    ]),
  );
  expect(facts).toEqual({ moduleServer: false, extractions: 1 });
  expect(result.code).not.toContain('use server');
  expect(await new Function(`${result.code}; return outer(7)(2);`)()).toBe(7);
});

test('inline errors after stripping point at the original typed input', () => {
  const facts: BoundaryFacts = { moduleServer: false, extractions: 0 };
  const source = 'function outer<T>(x: T) {\n  return () => { "use server"; return x; };\n}';
  let failure: unknown;
  try {
    transform(source, 'actions.ts', pipeline(), { pluginData: facts });
  } catch (error) {
    failure = error;
  }
  expect(failure).toBeInstanceOf(NativeTransformError);
  expect(failure).toMatchObject({ loc: { line: 2, column: 9 } });
  expect((failure as Error).message).toContain('Server Functions must be async');
  expect((failure as Error).message).toContain('return () => { "use server"; return x; };');
});
