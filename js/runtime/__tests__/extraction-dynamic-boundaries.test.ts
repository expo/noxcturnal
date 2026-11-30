import { expect, test } from 'vitest';
import { defineNativePipeline, defineNativePlugin, defineVisitor, transform } from '../../index';

function extract(source: string, environment: boolean, arrow = false) {
  return transform(
    source,
    'dynamic.ts',
    defineNativePipeline({
      phases: [
        {
          name: 'extract',
          plugins: [
            defineNativePlugin({
              name: 'extract',
              visitors: [
                defineVisitor(
                  arrow ? 'ArrowFunctionExpression' : 'FunctionExpression',
                  { extraction: true, scope: true, fields: ['name'] },
                  path => {
                    if (!arrow && (!('name' in path.node) || path.node.name !== 'action')) return;
                    const plan = path.planFunctionExtraction();
                    const factory = path.scope.generateUid('factory');
                    if (environment) {
                      const extracted = plan.emit({
                        mode: 'environment',
                        environment: { parameter: path.scope.generateUid('env') },
                      });
                      extracted.hoist({
                        declaration: path.context.code.template`var ${factory}=${extracted.code};`,
                        replacement: extracted.instantiate(factory),
                      });
                    } else {
                      const extracted = plan.emit();
                      extracted.hoist({
                        declaration: path.context.code.template`var ${factory}=${extracted.code};`,
                        replacement: factory,
                      });
                    }
                  },
                ),
              ],
            }),
          ],
        },
      ],
    }),
  );
}

for (const environment of [false, true]) {
  test.each(['eval', '(eval)', '((eval))', '(e\\u0076al)'])(
    `direct eval stays an extraction boundary (environment=${environment}): %s`,
    callee =>
      expect(() =>
        extract(`function outer(x){return function action(){return ${callee}("x")}}`, environment),
      ).toThrow(/direct eval/),
  );
}

test('a parenthesized eval in the enclosing environment is also rejected', () => {
  expect(() =>
    extract('function outer(x){const f=function action(){return x};(eval)("x");return f}', true),
  ).toThrow(/direct eval/);
});

test.each(['(0,eval)("1")', 'eval?.("1")'])(
  'indirect eval remains ordinary global execution: %s',
  expression => {
    const result = extract(
      `function outer(){return function action(){return ${expression}}}`,
      true,
    );
    if (result.status !== 'complete') throw new Error('unexpected indirect-eval bailout');
    expect(new Function(`${result.code};return outer()()`)()).toBe(1);
  },
);

test('auto-accessor function initializers require the existing native lowering phase', () => {
  expect(() => extract('class C{accessor f=(function action(){return 1})}', true)).toThrow(
    /auto-accessor.*lowering/,
  );
});

for (const environment of [false, true]) {
  test.each([
    'function unrelated(){eval("1")}function outer(){return function action(){return 42}}',
    'function outer(){function unrelated(){eval("1")}return function action(){return 42}}',
  ])(`unrelated eval does not block extraction (environment=${environment}): %s`, source => {
    const result = extract(source, environment);
    if (result.status !== 'complete') throw new Error('unexpected unrelated-eval bailout');
    expect(new Function(`${result.code};return outer()()`)()).toBe(42);
  });

  test(`contained class field super stays with its receiver (environment=${environment})`, () => {
    const result = extract(
      'class Base{value=42;read(){return this.value}}function outer(){return function action(){class Inner extends Base{value=super.read()}return new Inner().value}}',
      environment,
    );
    if (result.status !== 'complete') throw new Error('unexpected class-field bailout');
    expect(new Function(`${result.code};return outer()()`)()).toBe(42);
  });

  test(`contained static block this stays with its class (environment=${environment})`, () => {
    const result = extract(
      'function outer(){return ()=>{class Inner{static{this.value=42}}return Inner.value}}',
      environment,
      true,
    );
    if (result.status !== 'complete') throw new Error('unexpected static-block bailout');
    expect(new Function(`${result.code};return outer()()`)()).toBe(42);
  });
}

test('a sibling eval can update a live capture without moving its dynamic scope', () => {
  const result = extract(
    'function outer(x){function update(){eval("x=43")}const action=function action(){return x};update();return action}',
    true,
  );
  if (result.status !== 'complete') throw new Error('unexpected live-capture bailout');
  expect(new Function(`${result.code};return outer(42)()`)()).toBe(43);
});
