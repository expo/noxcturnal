import { expect, test } from 'vitest';
import { defineNativePipeline, defineNativePlugin, defineVisitor, transform } from '../../index';

test.each([
  ['this', 'const action=()=>this.value', 'ArrowFunctionExpression'],
  ['new.target', 'function outer(){return ()=>new.target}', 'ArrowFunctionExpression'],
  [
    'private',
    'class C{#value;make(){return function action(){return this.#value}}}',
    'FunctionExpression',
  ],
  ['super', 'class C extends B{make(){return ()=>super.value}}', 'ArrowFunctionExpression'],
] as const)('live environments keep %s as an explicit prefix boundary', (_name, source, type) => {
  expect(() =>
    transform(
      source,
      'environment-boundary.js',
      defineNativePipeline({
        phases: [
          {
            name: 'environment',
            plugins: [
              defineNativePlugin({
                name: 'environment',
                visitors: [
                  defineVisitor(type, { extraction: true, scope: true }, path => {
                    path.planFunctionExtraction().emit({
                      mode: 'environment',
                      environment: { parameter: path.scope.generateUid('env') },
                    });
                  }),
                ],
              }),
            ],
          },
        ],
      }),
    ),
  ).toThrow(/lexical|private|capability|owner/);
});
