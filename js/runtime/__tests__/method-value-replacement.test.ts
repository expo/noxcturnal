import { expect, test } from 'vitest';
import {
  defineNativePipeline,
  defineNativePlugin,
  defineVisitor,
  transform,
  type ExtractedFunction,
} from '../../index';

function replace(source: string, rename = false) {
  let visits = 0;
  const plugin = defineNativePlugin({
    name: 'method-value',
    visitors: [
      defineVisitor(
        'Function',
        {
          extraction: true,
          scope: true,
          ancestry: { mode: 'parent', routes: { ObjectProperty: {} } },
        },
        path => {
          if (path.parentPath?.type !== 'ObjectProperty') return;
          visits++;
          const product = path.extractFunction();
          product.hoist({
            target: path.parentPath,
            declaration: path.context.code.template`var moved=${product.code};`,
            replacement: product.methodValueReplacement('moved.bind(null)'),
          });
          if (rename) path.scope.rename('key', 'renamedKey');
        },
      ),
    ],
  });
  const result = transform(
    source,
    'method.js',
    defineNativePipeline({ phases: [{ name: 'replace', plugins: [plugin] }] }),
  );
  expect(result.status).toBe('complete');
  if (result.status !== 'complete') throw new Error(result.status);
  expect(visits).toBe(1);
  return result.code;
}

test.each(['save', '"save"', '7', '__proto__'])(
  'keeps static method key %s as an own data property',
  key => {
    const code = replace(`var obj={${key}(){return 42;}};`);
    const object = Function(`${code};return obj;`)();
    const name = key === '"save"' ? 'save' : key;
    expect(Object.hasOwn(object, name)).toBe(true);
    expect(object[name]()).toBe(42);
    expect(Object.getPrototypeOf(object)).toBe(Object.prototype);
  },
);

test('computed key runs once in place and keeps same-phase semantic renames', () => {
  const code = replace(
    'var log=[]; var key="save"; var obj={[(log.push("key"),key)](){return 42;}, after:log.push("after")};',
    true,
  );
  const [object, log] = Function(`${code};return [obj,log];`)();
  expect(object.save()).toBe(42);
  expect(log).toEqual(['key', 'after']);
  expect(code).toContain('renamedKey');
});

test.each(['get value(){return 42;}', 'set value(v){}'])(
  'rejects accessor replacement: %s',
  member => {
    let visits = 0;
    const result = transform(
      `var obj={${member}};`,
      'method.js',
      defineNativePipeline({
        phases: [
          {
            name: 'test',
            plugins: [
              defineNativePlugin({
                name: 'reject',
                visitors: [
                  defineVisitor('Function', { extraction: true }, path => {
                    visits++;
                    expect(() => path.extractFunction().methodValueReplacement('42')).toThrow(
                      'ordinary object method',
                    );
                  }),
                ],
              }),
            ],
          },
        ],
      }),
    );
    expect(result.status).toBe('complete');
    expect(visits).toBe(1);
  },
);

test('method value replacement rejects class methods and ordinary functions', () => {
  let visits = 0;
  const result = transform(
    'class C{save(){return 1;}} var fn=function(){return 1;};',
    'method.js',
    defineNativePipeline({
      phases: [
        {
          name: 'test',
          plugins: [
            defineNativePlugin({
              name: 'reject',
              visitors: [
                defineVisitor('Function', { extraction: true }, path => {
                  visits++;
                  expect(() => path.extractFunction().methodValueReplacement('42')).toThrow(
                    'ordinary object method',
                  );
                }),
              ],
            }),
          ],
        },
      ],
    }),
  );
  expect(result.status).toBe('complete');
  expect(visits).toBe(2);
});

test('method value replacements expire with their extraction phase', () => {
  let extracted: ExtractedFunction | undefined;
  const result = transform(
    'var obj={save(){return 42;}};',
    'method.js',
    defineNativePipeline({
      phases: [
        {
          name: 'plan',
          plugins: [
            defineNativePlugin({
              name: 'plan',
              visitors: [
                defineVisitor('Function', { extraction: true }, path => {
                  extracted = path.extractFunction();
                }),
              ],
            }),
          ],
        },
        {
          name: 'stale',
          plugins: [
            defineNativePlugin({
              name: 'stale',
              pre() {
                expect(extracted).toBeDefined();
                expect(() => extracted!.methodValueReplacement('42')).toThrow(
                  /phase-ended|session-closed/,
                );
              },
            }),
          ],
        },
      ],
    }),
  );
  expect(result.status).toBe('complete');
});

test('environment products can replace a method with arbitrary module references', () => {
  let visits = 0;
  const result = transform(
    'var obj={async save(){return 42;}};',
    'method.js',
    defineNativePipeline({
      phases: [
        {
          name: 'test',
          plugins: [
            defineNativePlugin({
              name: 'environment',
              visitors: [
                defineVisitor(
                  'Function',
                  {
                    extraction: true,
                    ancestry: { mode: 'parent', routes: { ObjectProperty: {} } },
                  },
                  path => {
                    visits++;
                    const extracted = path
                      .planFunctionExtraction()
                      .emit({ mode: 'environment', environment: { parameter: 'env' } });
                    extracted.hoist({
                      target: path.parentPath!,
                      declaration: path.context.code
                        .template`var factory=${extracted.code}; var ACTION=factory([]);`,
                      replacement: extracted.methodValueReplacement('ACTION.bind(null)'),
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
  expect(result.status).toBe('complete');
  expect(visits).toBe(1);
  if (result.status !== 'complete') throw new Error(result.status);
  return expect(Function(`${result.code};return obj.save();`)()).resolves.toBe(42);
});

test('a method replacement cannot be committed to another property and can be retried', () => {
  let first: ReturnType<ExtractedFunction['methodValueReplacement']> | undefined;
  let visits = 0;
  const result = transform(
    'var obj={one(){return 1;},two(){return 2;}};',
    'method.js',
    defineNativePipeline({
      phases: [
        {
          name: 'test',
          plugins: [
            defineNativePlugin({
              name: 'identity',
              visitors: [
                defineVisitor(
                  'Function',
                  {
                    extraction: true,
                    ancestry: { mode: 'parent', routes: { ObjectProperty: {} } },
                  },
                  path => {
                    const extracted = path.extractFunction();
                    const recipe = extracted.methodValueReplacement('moved');
                    visits++;
                    if (visits === 1) {
                      first = recipe;
                      return;
                    }
                    const operation = {
                      target: path.parentPath!,
                      declaration: path.context.code.template`var moved=${extracted.code};`,
                      replacement: first!,
                    };
                    expect(() => extracted.hoist(operation)).toThrow('different property');
                    extracted.hoist({
                      ...operation,
                      replacement: path.context.code.template`${recipe}`,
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
  expect(result.status).toBe('complete');
  expect(visits).toBe(2);
  if (result.status !== 'complete') throw new Error(result.status);
  expect(Function(`${result.code};return [obj.one(),obj.two()];`)()).toEqual([1, 2]);
  expect(result.code.match(/var moved/g)).toHaveLength(1);
});

test('replacement values can compose source code outside the reconstructed property', () => {
  let value: import('../../index').SourceFragment | undefined;
  let visits = 0;
  const result = transform(
    'var value=()=>42; var obj={save(){return 1;}};',
    'method.js',
    defineNativePipeline({
      phases: [
        {
          name: 'test',
          plugins: [
            defineNativePlugin({
              name: 'external-value',
              visitors: [
                defineVisitor('ArrowFunctionExpression', {}, path => {
                  value = path.getSource();
                }),
                defineVisitor(
                  'FunctionExpression',
                  {
                    extraction: true,
                    ancestry: { mode: 'parent', routes: { ObjectProperty: {} } },
                  },
                  path => {
                    if (path.parentPath?.type !== 'ObjectProperty') return;
                    visits++;
                    expect(value).toBeDefined();
                    const extracted = path.extractFunction();
                    extracted.hoist({
                      target: path.parentPath,
                      declaration: path.context.code.template`var moved=${extracted.code};`,
                      replacement: extracted.methodValueReplacement(value!),
                    });
                  },
                ),
                defineVisitor('NumericLiteral', { fields: ['value'] }, path => {
                  if (path.node.value === 42) path.replaceWith('43');
                }),
              ],
            }),
          ],
        },
      ],
    }),
  );
  expect(result.status).toBe('complete');
  expect(visits).toBe(1);
  if (result.status !== 'complete') throw new Error(result.status);
  expect(Function(`${result.code};return [value(),obj.save()];`)()).toEqual([43, 43]);
});
