import { expect, test } from 'vitest';
import { defineNativePipeline, defineNativePlugin, defineVisitor, transform } from '../../index';
import type { ContractPath } from '../../index';
type FunctionPath = ContractPath<'Function', { extraction: true; scope: true }>;
function replace(source: string, handler: (path: FunctionPath) => void) {
  return transform(
    source,
    'factory-replacement.js',
    defineNativePipeline({
      phases: [
        {
          name: 'factory',
          plugins: [
            defineNativePlugin({
              name: 'factory',
              visitors: [defineVisitor('Function', { extraction: true, scope: true }, handler)],
            }),
          ],
        },
      ],
    }),
  );
}
for (const wrapper of ['direct', 'parenthesized', 'registered'] as const)
  test(`${wrapper} environment factory replacement composes body edits and retains the capture factory`, () => {
    const result = transform(
      'function outer(x){return ()=>{return x+1}}',
      'factory.js',
      defineNativePipeline({
        phases: [
          {
            name: 'factory',
            plugins: [
              defineNativePlugin({
                name: 'factory',
                visitors: [
                  defineVisitor(
                    'ArrowFunctionExpression',
                    { extraction: true, scope: true },
                    path => {
                      const extracted = path.planFunctionExtraction().emit({
                        mode: 'environment',
                        environment: { parameter: path.scope.generateUid('env') },
                      });
                      const replacement =
                        wrapper === 'direct'
                          ? extracted.code
                          : wrapper === 'parenthesized'
                            ? path.context.code.template`(${extracted.code})`
                            : path.context.code.template`register(${extracted.code})`;
                      path.replaceWith(replacement);
                    },
                  ),
                  defineVisitor('NumericLiteral', {}, path => path.replaceWith('2')),
                ],
              }),
            ],
          },
        ],
      }),
    );
    expect(result.status).toBe('complete');
    if (result.status !== 'complete') throw new Error('unexpected bailout');
    expect(
      new Function(
        `let calls=0;function register(factory){calls++;return factory};${result.code};return [outer(4)([{value:4}])(),calls];`,
      )(),
    ).toEqual([6, wrapper === 'registered' ? 1 : 0]);
  });
test('direct environment factory replacement rejects method values', () => {
  expect(() =>
    replace('class C{method(){return 1}}', path => {
      const extracted = path
        .planFunctionExtraction()
        .emit({ mode: 'environment', environment: { parameter: path.scope.generateUid('env') } });
      path.replaceWith(path.context.code.template`(${extracted.code})`);
    }),
  ).toThrow('owner-level installation');
});
test('direct environment factory replacement rejects a different native function target', () => {
  let first: FunctionPath | undefined;
  expect(() =>
    replace('const a=function(){return 1};const b=function(){return 2}', path => {
      if (!first) {
        first = path;
        return;
      }
      const extracted = path
        .planFunctionExtraction()
        .emit({ mode: 'environment', environment: { parameter: path.scope.generateUid('env') } });
      first.replaceWith(path.context.code.template`register(${extracted.code})`);
    }),
  ).toThrow('original function path');
});

test('a copied provenance marker cannot authorize a partial factory replacement', () => {
  expect(() =>
    replace('void function(){return 1}', path => {
      const extracted = path.planFunctionExtraction().emit({
        mode: 'environment',
        environment: { parameter: path.scope.generateUid('env') },
      });
      path.replaceWith({ kind: 'composite', parts: [extracted.code.parts[0], '()=>42'] });
    }),
  ).toThrow('complete extracted factory');
});
