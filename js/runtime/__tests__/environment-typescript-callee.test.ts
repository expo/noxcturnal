import { expect, test } from 'vitest';
import { defineNativePipeline, defineNativePlugin, defineVisitor, transform } from '../../index';

function liftTyped(source: string, route: 'FunctionExpression' | 'ArrowFunctionExpression') {
  let visits = 0;
  const result = transform(
    source,
    'callee.ts',
    defineNativePipeline({
      phases: [
        {
          name: 'extract',
          plugins: [
            defineNativePlugin({
              name: 'extract',
              visitors: [
                defineVisitor(route, { extraction: true, scope: true }, path => {
                  visits++;
                  const extracted = path
                    .planFunctionExtraction({ removeDirectives: ['use server'] })
                    .emit({
                      mode: 'environment',
                      environment: { parameter: path.scope.generateUid('env') },
                    });
                  const factory = path.scope.generateUid('factory');
                  extracted.hoist({
                    declaration: path.context.code.template`var ${factory}=${extracted.code};`,
                    replacement: extracted.instantiate(factory),
                  });
                }),
              ],
            }),
          ],
        },
        { name: 'strip', native: { typescript: 'strip' } },
      ],
    }),
  );
  expect(visits).toBe(1);
  if (result.status !== 'complete') throw new Error('unexpected typed-callee bailout');
  return result.code;
}

test.each([
  '(f<number>)()',
  '(f<number>)?.()',
  '(f<number>)`tag`',
  '(f as any)()',
  '(f satisfies any)()',
  '(f!)()',
  '(<any>f)()',
])('captured callees remain unbound through TypeScript wrappers: %s', expression => {
  const code = liftTyped(
    `function make(f){return function action(){return ${expression}}}`,
    'FunctionExpression',
  );
  expect(
    new Function(`${code};return make(function(){"use strict";return this})()`)(),
  ).toBeUndefined();
});

const wrappers = [
  (member: string) => `${member}!()`,
  (member: string) => `(${member} as any)()`,
  (member: string) => `(${member} satisfies any)()`,
  (member: string) => `(<any>${member})()`,
  (member: string) => `(${member}<number>)()`,
  (member: string) => `(${member} as any)?.()`,
  (member: string) => `(${member} as any)\`tag\``,
];
for (const member of ['this.#method', 'super.method']) {
  for (const wrap of wrappers) {
    const expression = wrap(member);
    test(`typed lexical member callees preserve receiver: ${expression}`, () => {
      const code = liftTyped(
        `class Base{method<T>(){return this.value}}class C extends Base{value=42;#method<T>(){return this.value}make(){return ()=>{"use server";return ${expression}}}}`,
        'ArrowFunctionExpression',
      );
      expect(new Function(`${code};return new C().make()()`)()).toBe(42);
    });
  }
}
for (const suffix of ['()', '?.()', '`tag`']) {
  test(`typed wrapper around a private optional chain retains its final receiver ${suffix}`, () => {
    const code = liftTyped(
      `class C{value=42;#method(){return this.value}make(){return ()=>{return ((this?.#method) as any)${suffix}}}}`,
      'ArrowFunctionExpression',
    );
    expect(new Function(`${code};return new C().make()()`)()).toBe(42);
  });
}
