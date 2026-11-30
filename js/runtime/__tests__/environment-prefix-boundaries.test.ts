import { expect, test } from 'vitest';
import { defineNativePipeline, defineNativePlugin, defineVisitor, transform } from '../../index';

test.each([
  ['this', 'const action=()=>{return this.value}', 'ArrowFunctionExpression'],
  ['new.target', 'function outer(){return ()=>{return new.target}}', 'ArrowFunctionExpression'],
  [
    'private',
    'class C{#value;make(){return function action(){return this.#value}}}',
    'FunctionExpression',
  ],
  [
    'super',
    'class C extends B{make(){return ()=>{return super.value}}}',
    'ArrowFunctionExpression',
  ],
] as const)('unused %s environment emission is inert', (_name, source, type) => {
  const result = transform(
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
  );
  expect(result.status).toBe('complete');
  if (result.status === 'complete') expect(result.code).toBe(source);
});
