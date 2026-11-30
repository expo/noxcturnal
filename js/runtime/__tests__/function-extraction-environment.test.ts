import { expect, test } from 'vitest';
import { defineNativePipeline, defineNativePlugin, defineVisitor, transform } from '../../index';

function extract(source: string, expression: string) {
  let visits = 0;
  const result = transform(
    source,
    'environment.js',
    defineNativePipeline({
      phases: [
        {
          name: 'environment',
          plugins: [
            defineNativePlugin({
              name: 'environment',
              visitors: [
                defineVisitor('FunctionExpression', { extraction: true, scope: true }, path => {
                  if (!/^(?:async )?function\s*\*?\s+action\(/.test(path.sourceText())) return;
                  visits++;
                  const plan = path.planFunctionExtraction({ removeDirectives: ['use server'] });
                  const extracted = plan.emit({
                    mode: 'environment',
                    environment: { parameter: path.scope.generateUid('environment') },
                  });
                  extracted.hoist({
                    declaration: path.context.code.template`var moved=${extracted.code};`,
                    replacement: extracted.instantiate('moved'),
                  });
                }),
              ],
            }),
          ],
        },
      ],
    }),
  );
  expect(visits).toBe(1);
  expect(result.status).toBe('complete');
  if (result.status !== 'complete') throw new Error('unexpected bailout');
  return new Function(`${result.code};return (${expression});`)();
}

test('environment captures initialize before defaults and remain live', () => {
  expect(
    extract(
      'function outer(x){const f=function action(n=x){return n+x};x=21;return f}',
      'outer(1)()',
    ),
  ).toBe(42);
});

test('environment does not prepend a transport argument to own arguments', () => {
  expect(
    extract(
      'function outer(x){return function action(n){return [arguments.length,arguments[0],x]}}',
      'outer(42)(2,3)',
    ),
  ).toEqual([2, 2, 42]);
});

test('environment preserves capture writes and shorthand assignment', () => {
  expect(
    extract(
      'function outer(x){const f=function action(){({x}={x:21});return {x,answer:++x}};return [f,()=>x]}',
      '(()=>{const [f,get]=outer(1);return [f(),get()]})()',
    ),
  ).toEqual([{ x: 21, answer: 22 }, 22]);
});

test('environment preserves unbound call receivers', () => {
  expect(
    extract(
      'function outer(f){return function action(){return f()}}',
      'outer(function(){"use strict";return this})()',
    ),
  ).toBeUndefined();
});

test('environment preserves unbound optional capture calls', () => {
  expect(
    extract(
      'function outer(f){return function action(){return f?.()}}',
      'outer(function(){"use strict";return this})()',
    ),
  ).toBeUndefined();
});

test('named expression self identity and recursion keep the original signature', () => {
  expect(
    extract(
      'function outer(k){return function action(n){return n?action(n-1):[k,action]}}',
      '(()=>{const f=outer(42);const [k,self]=f(2);return [k,self===f]})()',
    ),
  ).toEqual([42, true]);
});

test('environment forwards own receiver without a wrapper call', () => {
  expect(
    extract(
      'function outer(x){return function action(n){return this.value+x+n}}',
      '({value:20,f:outer(20)}).f(2)',
    ),
  ).toBe(42);
});

test('environment preserves generator invocation and captures', () => {
  expect(
    extract(
      'function outer(x){return function* action(n=x){yield n;return arguments.length}}',
      '(()=>{const iterator=outer(42)();return [iterator.next(),iterator.next()]})()',
    ),
  ).toEqual([
    { value: 42, done: false },
    { value: 0, done: true },
  ]);
});

test('capture cells remain lexical for bindings called value and read', () => {
  expect(
    extract(
      'function outer(value,read){return function action(){value+=read;return value}}',
      'outer(40,2)()',
    ),
  ).toBe(42);
});

test('shorthand __proto__ remains an own property', () => {
  expect(
    extract(
      'function outer(__proto__){return function action(){return {__proto__}}}',
      'Object.hasOwn(outer(42)(),"__proto__")',
    ),
  ).toBe(true);
});

test('framework capture cells override transport while native capture facts describe reads and writes', () => {
  let visits = 0;
  const result = transform(
    'function outer(x){return function action(){x++;return x}}',
    'environment.js',
    defineNativePipeline({
      phases: [
        {
          name: 'environment',
          plugins: [
            defineNativePlugin({
              name: 'cells',
              visitors: [
                defineVisitor('FunctionExpression', { extraction: true, scope: true }, path => {
                  visits++;
                  const plan = path.planFunctionExtraction();
                  expect(
                    plan.environmentCaptures.map(capture => [
                      capture.name,
                      capture.read,
                      capture.write,
                    ]),
                  ).toEqual([['x', true, true]]);
                  const extracted = plan.emit({
                    mode: 'environment',
                    environment: { parameter: path.scope.generateUid('environment') },
                  });
                  expect(() => extracted.instantiate('moved', { captures: [] })).toThrow(
                    'capture count',
                  );
                  extracted.hoist({
                    declaration: path.context.code.template`var moved=${extracted.code};`,
                    replacement: extracted.instantiate('moved', { captures: ['{value:41}'] }),
                  });
                }),
              ],
            }),
          ],
        },
      ],
    }),
  );
  expect(visits).toBe(1);
  expect(result.status).toBe('complete');
  if (result.status !== 'complete') throw new Error('unexpected bailout');
  expect(new Function(`${result.code};return outer(1)();`)()).toBe(42);
});

test('a declaration self reference follows the external binding after reassignment', () => {
  let visits = 0;
  const result = transform(
    'function outer(k){function action(n){return n?action(n-1):[k,action]};const first=action;action=()=>42;return first}',
    'environment.js',
    defineNativePipeline({
      phases: [
        {
          name: 'environment',
          plugins: [
            defineNativePlugin({
              name: 'declaration',
              visitors: [
                defineVisitor('FunctionDeclaration', { extraction: true, scope: true }, path => {
                  if (!path.sourceText().startsWith('function action(')) return;
                  visits++;
                  const extracted = path.planFunctionExtraction().emit({
                    mode: 'environment',
                    environment: { parameter: path.scope.generateUid('environment') },
                  });
                  expect(extracted.captures).toEqual(['action', 'k']);
                  const replacement = extracted.instantiate('moved');
                  extracted.hoist({
                    declaration: path.context.code.template`var moved=${extracted.code};`,
                    replacement: path.context.code.template`var action=${replacement};`,
                  });
                }),
              ],
            }),
          ],
        },
      ],
    }),
  );
  expect(visits).toBe(1);
  expect(result.status).toBe('complete');
  if (result.status !== 'complete') throw new Error('unexpected bailout');
  expect(new Function(`${result.code};return outer(1)(2);`)()).toBe(42);
});

test('async defaults reject through the original async function', async () => {
  const action = extract(
    'function outer(x){return async function action(n=x.missing()){return n}}',
    'outer({})',
  );
  let promise: unknown;
  expect(() => {
    promise = action();
  }).not.toThrow();
  await expect(promise).rejects.toBeInstanceOf(TypeError);
});

test.each([false, true])(
  'anonymous callable name inference follows semantic renames through parentheses: %s',
  parenthesized => {
    const initializer = 'function(n=x){return n}';
    const result = transform(
      `function outer(x){const action=${parenthesized ? `(/*name*/(${initializer}))` : initializer};return action}`,
      'environment.js',
      defineNativePipeline({
        phases: [
          {
            name: 'environment',
            plugins: [
              defineNativePlugin({
                name: 'name',
                visitors: [
                  defineVisitor('FunctionExpression', { extraction: true, scope: true }, path => {
                    const extracted = path.planFunctionExtraction().emit({
                      mode: 'environment',
                      environment: { parameter: path.scope.generateUid('environment') },
                    });
                    path.scope.parent!.rename('action', 'renamedAction');
                    extracted.hoist({
                      declaration: path.context.code.template`var moved=${extracted.code};`,
                      replacement: extracted.instantiate('moved'),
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
    if (result.status !== 'complete') throw new Error('unexpected bailout');
    expect(
      new Function(`${result.code};return [outer(42).name,outer(42).length,outer(42)()];`)(),
    ).toEqual(['renamedAction', 0, 42]);
  },
);

test('read-only eval captures do not generate strict-invalid setters at the home site', () => {
  let visits = 0;
  const result = transform(
    'function outer(eval){return class C{action(){return function inner(){"use server";return eval;}}};}',
    'readonly.js',
    defineNativePipeline({
      phases: [
        {
          name: 'environment',
          plugins: [
            defineNativePlugin({
              name: 'readonly',
              visitors: [
                defineVisitor(
                  'FunctionExpression',
                  { extraction: true, scope: true, fields: ['name'] },
                  path => {
                    if (path.node.name !== 'inner') return;
                    visits++;
                    const extracted = path
                      .planFunctionExtraction({ removeDirectives: ['use server'] })
                      .emit({
                        mode: 'environment',
                        environment: { parameter: path.scope.generateUid('env') },
                      });
                    extracted.hoist({
                      declaration: path.context.code.template`var moved=${extracted.code};`,
                      replacement: extracted.instantiate('moved'),
                    });
                  },
                ),
              ],
            }),
          ],
        },
      ],
    }),
  );
  expect(visits).toBe(1);
  if (result.status !== 'complete') throw new Error('readonly bailout');
  expect(new Function(`${result.code};return new (outer(42))().action()();`)()).toBe(42);
});

test('unbound capture calls preserve sloppy callee global-this substitution', () => {
  expect(
    extract(
      'function outer(f){return function action(){return f()}}',
      'outer(Function("return this === globalThis"))()',
    ),
  ).toBe(true);
});

test.each([false, true])(
  'internal environment names reject conflicting explicit renames: before=%s',
  before => {
    let visits = 0;
    transform(
      'function outer(x,local){return function action(){return x+local}}',
      'environment.js',
      defineNativePipeline({
        phases: [
          {
            name: 'environment',
            plugins: [
              defineNativePlugin({
                name: 'internal-name',
                visitors: [
                  defineVisitor('FunctionExpression', { extraction: true, scope: true }, path => {
                    visits++;
                    const parameter = path.scope.generateUid('environment');
                    const plan = path.planFunctionExtraction();
                    if (before) {
                      path.scope.parent!.rename('local', parameter);
                      expect(() =>
                        plan.emit({ mode: 'environment', environment: { parameter } }),
                      ).toThrow('conflicts with a renamed binding');
                    } else {
                      plan.emit({ mode: 'environment', environment: { parameter } });
                      expect(() => path.scope.parent!.rename('local', parameter)).toThrow(
                        'internal generated identifier',
                      );
                    }
                  }),
                ],
              }),
            ],
          },
        ],
      }),
    );
    expect(visits).toBe(1);
  },
);

test('a function used as a computed key keeps its function-expression role', () => {
  let visits = 0;
  const result = transform(
    'const object={[function(){return 1}](){return 42}}',
    'environment.js',
    defineNativePipeline({
      phases: [
        {
          name: 'environment',
          plugins: [
            defineNativePlugin({
              name: 'key-role',
              visitors: [
                defineVisitor('FunctionExpression', { extraction: true, scope: true }, path => {
                  if (!path.sourceText().startsWith('function(')) return;
                  visits++;
                  const extracted = path.planFunctionExtraction().emit({
                    mode: 'environment',
                    environment: { parameter: path.scope.generateUid('environment') },
                  });
                  extracted.hoist({
                    declaration: path.context.code.template`var moved=${extracted.code};`,
                    replacement: extracted.instantiate('moved'),
                  });
                }),
              ],
            }),
          ],
        },
      ],
    }),
  );
  expect(visits).toBe(1);
  expect(result.status).toBe('complete');
  if (result.status !== 'complete') throw new Error('unexpected bailout');
  expect(new Function(`${result.code};return Object.values(object)[0]();`)()).toBe(42);
});

test.each([false, true])(
  'name inference distinguishes a prototype setter from an ordinary key: computed=%s',
  computed => {
    let visits = 0;
    const source = `const object={${computed ? '["__proto__"]' : '__proto__'}:function(){}}`;
    const result = transform(
      source,
      'environment.js',
      defineNativePipeline({
        phases: [
          {
            name: 'environment',
            plugins: [
              defineNativePlugin({
                name: 'prototype-name',
                visitors: [
                  defineVisitor('FunctionExpression', { extraction: true, scope: true }, path => {
                    visits++;
                    const extracted = path.planFunctionExtraction().emit({
                      mode: 'environment',
                      environment: { parameter: path.scope.generateUid('environment') },
                    });
                    extracted.hoist({
                      declaration: path.context.code.template`var moved=${extracted.code};`,
                      replacement: extracted.instantiate('moved'),
                    });
                  }),
                ],
              }),
            ],
          },
        ],
      }),
    );
    expect(visits).toBe(1);
    expect(result.status).toBe('complete');
    if (result.status !== 'complete') throw new Error('unexpected bailout');
    expect(
      new Function(
        `${result.code};return ${computed ? 'object.__proto__' : 'Object.getPrototypeOf(object)'}.name;`,
      )(),
    ).toBe(computed ? '__proto__' : '');
  },
);

test.each(['({action=function(){return 42}}={});', '[action=function(){return 42}]=[];'])(
  'assignment defaults retain rename-aware inferred names: %s',
  assignment => {
    let visits = 0;
    const result = transform(
      `let action;${assignment}`,
      'environment.js',
      defineNativePipeline({
        phases: [
          {
            name: 'environment',
            plugins: [
              defineNativePlugin({
                name: 'assignment-name',
                visitors: [
                  defineVisitor('FunctionExpression', { extraction: true, scope: true }, path => {
                    visits++;
                    const extracted = path.planFunctionExtraction().emit({
                      mode: 'environment',
                      environment: { parameter: path.scope.generateUid('environment') },
                    });
                    path.scope.parent!.rename('action', 'renamedAction');
                    extracted.hoist({
                      declaration: path.context.code.template`var moved=${extracted.code};`,
                      replacement: extracted.instantiate('moved'),
                    });
                  }),
                ],
              }),
            ],
          },
        ],
      }),
    );
    expect(visits).toBe(1);
    expect(result.status).toBe('complete');
    if (result.status !== 'complete') throw new Error('unexpected bailout');
    expect(new Function(`${result.code};return [renamedAction.name,renamedAction()];`)()).toEqual([
      'renamedAction',
      42,
    ]);
  },
);

test.each(['variable', 'default export', 'computed property'] as const)(
  'TypeScript instantiation preserves the %s naming context',
  context => {
    const expression = '(function(){return 42})<any>';
    const source =
      context === 'variable'
        ? `const action=${expression};`
        : context === 'default export'
          ? `export default ${expression};`
          : `const key=Symbol('action');const object={[key]:${expression}};`;
    let visits = 0;
    const result = transform(
      source,
      'names.ts',
      defineNativePipeline({
        phases: [
          {
            name: 'extract',
            plugins: [
              defineNativePlugin({
                name: 'names',
                visitors: [
                  defineVisitor('FunctionExpression', { extraction: true, scope: true }, path => {
                    visits++;
                    const plan = path.planFunctionExtraction();
                    expect(plan.environmentRequirements.evaluatedName).toBe(
                      context === 'computed property',
                    );
                    const extracted = plan.emit({
                      mode: 'environment',
                      environment: { parameter: path.scope.generateUid('environment') },
                    });
                    if (context === 'computed property') {
                      expect(() => extracted.instantiate('factory')).toThrow(
                        'evaluated function name',
                      );
                    }
                    extracted.hoist({
                      declaration: path.context.code.template`var factory=${extracted.code};`,
                      replacement: extracted.instantiate(
                        'factory',
                        context === 'computed property'
                          ? { name: path.context.code.stringLiteral('[action]') }
                          : undefined,
                      ),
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
    if (result.status !== 'complete') throw new Error('unexpected naming bailout');
    const code = result.code.replace('export default', 'const action =');
    const reference = context === 'computed property' ? 'object[key]' : 'action';
    expect(new Function(`${code};return [${reference}.name,${reference}()];`)()).toEqual([
      context === 'default export'
        ? 'default'
        : context === 'computed property'
          ? '[action]'
          : 'action',
      42,
    ]);
  },
);
