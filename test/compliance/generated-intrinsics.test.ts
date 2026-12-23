import { expect, test } from 'vitest';
import { execute, executeModule } from './runtime';

test('a hoisted block binding cannot capture generated RegExp', () => {
  const context = execute('{ const RegExp = 0; } globalThis.result = /x/y.test("x");', {
    transforms: { blockScoping: true, regexpSticky: true },
  });
  expect(context.result).toBe(true);
});

test('a hoisted block binding cannot capture generated Math', () => {
  const context = execute('{ const Math = {}; } globalThis.result = 3 ** 2;', {
    transforms: { blockScoping: true, exponentiationOperator: true },
  });
  expect(context.result).toBe(9);
});

test('private storage uses the ambient WeakMap alongside a local binding', () => {
  const context = execute(
    'const WeakMap = 0; class C { #x = 1; read(){ return this.#x; } } globalThis.result = [WeakMap, new C().read()];',
    { transforms: { classProperties: { loose: false } } },
  );
  expect(context.result).toEqual([0, 1]);
});

test('nested shadows and authored references survive assignment lowering and DCE', () => {
  const context = execute(
    `
    const _Math = 7;
    function power(Math, RegExp) {
      let x = 3;
      x **= 2;
      return [Math, RegExp, _Math, x, x ** 2, /x/y.test("x")];
    }
    globalThis.result = power(4, 5);
  `,
    {
      transforms: { exponentiationOperator: true, regexpSticky: true },
      optimize: { deadCodeElimination: true },
    },
  );
  expect(context.result).toEqual([4, 5, 7, 9, 81, true]);
});

test('private method brands use the ambient WeakSet', () => {
  const context = execute(
    `
    const WeakSet = 0;
    class C { #method() { return 1; } read() { return this.#method(); } }
    globalThis.result = [WeakSet, new C().read()];
  `,
    { transforms: { privateMethods: true, classProperties: { loose: false } } },
  );
  expect(context.result).toEqual([0, 1]);
});

test('loose private fields use the ambient Object inside a constructor', () => {
  const context = execute(
    `
    const Object = 0;
    class C {
      #x = 1;
      constructor(Object) { this.input = Object; }
      read() { return this.#x; }
    }
    const c = new C(42);
    globalThis.result = [Object, c.input, c.read()];
  `,
    { transforms: { classProperties: { loose: true } } },
  );
  expect(context.result).toEqual([0, 42, 1]);
});

test('renamed exports keep their public names, live values and assignment keys', async () => {
  const module = await executeModule(
    `
    export let Math = 7;
    export function update(source) {
      ({ Math } = source);
      return { Math, square: Math ** 2 };
    }
  `,
    { transforms: { exponentiationOperator: true } },
  );
  expect(module.Math).toBe(7);
  expect((module.update as (source: { Math: number }) => unknown)({ Math: 3 })).toEqual({
    Math: 3,
    square: 9,
  });
  expect(module.Math).toBe(3);
});
