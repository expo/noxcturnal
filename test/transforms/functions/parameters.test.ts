import { expect, test } from 'vitest';
import { transformSource } from '../transform';

test('lowers default and rest parameters', async () => {
  const source = `export function join(first = 'a', ...rest) { return [first, rest]; }`;
  expect(await transformSource(source, 'input.js', { transforms: { parameters: true } }))
    .toMatchInlineSnapshot(`
      "'use strict';
      export function join() {
        let first = arguments.length > 0 && arguments[0] !== void 0 ? arguments[0] : 'a';
        for (var _len = arguments.length, rest = [], _key = 1; _key < _len; _key++) {
          rest[_key - 1] = arguments[_key];
        }
        return [first, rest];
      }"
    `);
});

test('composes rest parameter and block-scoping lowering across closure boundaries', async () => {
  const source = `function merge(...refs) {
  const readCount = () => refs.length;
  return () => readCount();
}`;
  const output = await transformSource(source, 'input.js', {
    transforms: { parameters: true, blockScoping: true },
  });
  expect(output).not.toMatch(/\.\.\.refs|\b(?:const|let)\b/);
  expect(output).toContain('for (var _len = arguments.length');
  expect(output).toContain('var readCount = () => refs.length;');
});

test('captures reassigned arguments when a concise arrow creates a lowered arrow', async () => {
  const source = `function f() {
    let make = () => (x = 1) => arguments[0];
    arguments = ['later'];
    return make()();
  }`;
  const output = await transformSource(source, 'input.js', { transforms: { parameters: true } });
  expect(new Function(`${source}; return f('before');`)()).toBe('later');
  expect(new Function(`${output}; return f('before');`)()).toBe('later');
});

test('destructures comparator inputs directly from named formals', async () => {
  const output = await transformSource('const compare = ([a], [b]) => a - b;', 'input.js', {
    transforms: { parameters: true },
  });
  expect(output).toMatchInlineSnapshot(`
    "const compare = function (_arg, _arg4) {
      let [a] = _arg;
      let [b] = _arg4;
      return a - b;
    };"
  `);
});

test('defers checks only when a parameter initializer can observe a later binding', async () => {
  const options = { transforms: { parameters: true, blockScoping: true } };
  const deferred = await transformSource(
    'function read(get = () => x, set = v => x = v, x = 1) { return [get(), set(2), get()]; }',
    'input.js',
    options,
  );
  expect(deferred).not.toContain('_parameterValue');
  expect(new Function(deferred + ';return read()')()).toEqual([1, 2, 2]);
  const early = await transformSource(
    'function read(get = () => x, x = get()) { return get(); }',
    'input.js',
    options,
  );
  expect(new Function(early + ';return read()')).toThrow(ReferenceError);
});
