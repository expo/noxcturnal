import { expect, test, vi } from 'vitest';
import {
  defineNativePipeline,
  defineNativePlugin,
  defineVisitor,
  transform,
  type Code,
  type FunctionExtractionPlan,
  type NativePlugin,
} from '../../index';
import { NativeTransformSession } from '../session';

function run(source: string, plugins: NativePlugin<any, any>[]) {
  const result = transform(
    source,
    'plan.js',
    defineNativePipeline({ phases: [{ name: 'plan', plugins }] }),
  );
  expect(result.status).toBe('complete');
  if (result.status !== 'complete') throw new Error('unexpected bailout');
  return result;
}

test('planning exposes native capture identities without a closure and analyzes only once', () => {
  const analyzed = vi.spyOn(NativeTransformSession.prototype, 'functionExtractionPlan');
  let visits = 0;
  try {
    const result = run('function outer(x){return function action(n){return x+n;};}', [
      defineNativePlugin({
        name: 'planned',
        visitors: [
          defineVisitor('FunctionExpression', { extraction: true, scope: true }, path => {
            visits++;
            const plan = path.planFunctionExtraction();
            expect(plan.captures.map(capture => capture.name)).toEqual(['x']);
            expect(plan.captures[0].binding).toMatchObject({
              name: 'x',
              scopeId: expect.any(Number),
            });
            expect(plan.unsupported).toContain('requires a closure parameter');
            expect(plan.unsupportedWithClosure).toBeNull();
            expect(() => plan.emit()).toThrow('requires a closure parameter');
            const closure = path.scope.generateUid('closure');
            const code = plan.emit({ closure: { parameter: closure } });
            expect(plan.emit({ closure: { parameter: closure } }).captures).toEqual(['x']);
            code.hoist({
              declaration: path.context.code.template`var moved=${code.code};`,
              replacement: path.context.code
                .template`moved.bind(null,[${plan.captures[0].reference}])`,
            });
          }),
        ],
      }),
    ]);
    expect(visits).toBe(1);
    expect(analyzed).toHaveBeenCalledTimes(1);
    expect(new Function(`${result.code};return outer(40)(2);`)()).toBe(42);
  } finally {
    analyzed.mockRestore();
  }
});

test('capture-free plans need no transport parameter and preserve recursive calls', () => {
  let visits = 0;
  const result = run('var f=function action(n){return n?action(n-1):42;};', [
    defineNativePlugin({
      name: 'no-captures',
      visitors: [
        defineVisitor('FunctionExpression', { extraction: true }, path => {
          visits++;
          const plan = path.planFunctionExtraction();
          expect(plan.captures).toEqual([]);
          expect(plan.unsupportedWithClosure).toContain('self references');
          const emitted = plan.emit();
          emitted.hoist({
            replacement: 'moved',
            declaration: path.context.code.template`var moved=${emitted.code};`,
          });
        }),
      ],
    }),
  ]);
  expect(visits).toBe(1);
  expect(new Function(`${result.code};return f(2);`)()).toBe(42);
});

test.each(['before', 'between', 'after'] as const)(
  'capture locals and references follow a destructured binding rename %s emission/installation',
  timing => {
    let visits = 0;
    const result = run('function outer({x}){return function action(){return x;};}', [
      defineNativePlugin({
        name: 'rename-capture',
        visitors: [
          defineVisitor('FunctionExpression', { extraction: true, scope: true }, path => {
            visits++;
            if (timing === 'before') path.scope.rename('x', 'renamed');
            const plan = path.planFunctionExtraction();
            const parameter = path.scope.generateUid('closure');
            const emitted = plan.emit({ closure: { parameter } });
            if (timing === 'between') path.scope.rename('x', 'renamed');
            emitted.hoist({
              declaration: path.context.code.template`var moved=${emitted.code};`,
              replacement: path.context.code
                .template`moved.bind(null,[${plan.captures[0].reference}])`,
            });
            if (timing === 'after') path.scope.rename('x', 'renamed');
          }),
        ],
      }),
    ]);
    expect(visits).toBe(1);
    expect(result.code).toContain('x: renamed');
    expect(result.code).toContain('const [renamed]');
    expect(result.code).not.toContain('const [x:');
    expect(new Function(`${result.code};return outer({x:42})();`)()).toBe(42);
  },
);

test('capture identities distinguish the same spelling in two scopes and follow a later sibling plugin rename', () => {
  const identities: number[] = [];
  const extract = defineNativePlugin({
    name: 'extract-both',
    visitors: [
      defineVisitor('FunctionExpression', { extraction: true, scope: true }, path => {
        const plan = path.planFunctionExtraction();
        identities.push(plan.captures[0].binding.scopeId);
        const parameter = path.scope.generateUid('closure');
        const action = path.scope.getProgramParent().generateUid('action');
        const emitted = plan.emit({ closure: { parameter } });
        emitted.hoist({
          declaration: path.context.code.template`var ${action}=${emitted.code};`,
          replacement: path.context.code
            .template`${action}.bind(null,[${plan.captures[0].reference}])`,
        });
      }),
    ],
  });
  const rename = defineNativePlugin({
    name: 'rename-left',
    visitors: [
      defineVisitor('FunctionExpression', { scope: true, fields: ['name'] }, path => {
        if (path.node.name === 'a') path.scope.rename('x', 'leftValue');
      }),
    ],
  });
  const result = run(
    'function left(x){return function a(){return x;};} function right(x){return function b(){return x;};}',
    [extract, rename],
  );
  expect(identities).toHaveLength(2);
  expect(identities[0]).not.toBe(identities[1]);
  expect(new Function(`${result.code};return [left(42)(),right(7)()];`)()).toEqual([42, 7]);
});

test('planning reports unsupported syntax without throwing until emission', () => {
  let visits = 0;
  run('var f=()=>42;', [
    defineNativePlugin({
      name: 'unsupported-plan',
      visitors: [
        defineVisitor('ArrowFunctionExpression', { extraction: true }, path => {
          visits++;
          const plan = path.planFunctionExtraction();
          expect(plan.unsupported).toContain('block body');
          expect(() => plan.emit()).toThrow('block body');
        }),
      ],
    }),
  ]);
  expect(visits).toBe(1);
});

test('plans and binding references expire at the phase boundary', () => {
  let plan: FunctionExtractionPlan | undefined;
  let reference: Code | undefined;
  const first = defineNativePlugin({
    name: 'save-plan',
    visitors: [
      defineVisitor('FunctionExpression', { extraction: true }, path => {
        plan = path.planFunctionExtraction();
        reference = plan.captures[0].reference;
      }),
    ],
  });
  const second = defineNativePlugin({
    name: 'use-stale-plan',
    pre(context) {
      expect(plan).toBeDefined();
      expect(() => plan!.emit()).toThrow(/phase-ended|session-closed/);
      expect(() =>
        context.ensureHelper('stale', context.code.template`consume(${reference!});`),
      ).toThrow(/phase-ended|session-closed|different phase/);
    },
    visitors: [defineVisitor('Program', {}, () => {})],
  });
  expect(
    transform(
      'function outer(x){return function action(){return x;};}',
      'plan.js',
      defineNativePipeline({
        phases: [
          { name: 'first', plugins: [first] },
          { name: 'second', plugins: [second] },
        ],
      }),
    ).status,
  ).toBe('complete');
});

test.each([
  ['capture write', 'function outer(x){return async()=>{x++;};}', 'writes to captured bindings'],
  ['captured default', 'function outer(x){return (y=x)=>{return y;};}', 'parameter defaults'],
  ['body shape', 'var f=()=>42;', 'block body'],
] as const)(
  'closure support includes shared snapshot restrictions: %s',
  (_label, source, reason) => {
    let visits = 0;
    run(source, [
      defineNativePlugin({
        name: 'closure-support',
        visitors: [
          defineVisitor('ArrowFunctionExpression', { extraction: true }, path => {
            visits++;
            const plan = path.planFunctionExtraction();
            expect(plan.unsupported).toContain(reason);
            expect(plan.unsupportedWithClosure).toBe(plan.unsupported);
            expect(() => plan.emit({ closure: { parameter: 'closure' } })).toThrow(
              plan.unsupportedWithClosure!,
            );
          }),
        ],
      }),
    ]);
    expect(visits).toBe(1);
  },
);
