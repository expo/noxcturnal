import { expect, test } from 'vitest';
import { transformSource } from '../transform';

test('lowers classes', async () => {
  const source = `export class Counter { add(value) { return value + 1; } }`;
  expect(await transformSource(source, 'input.js', { transforms: { classes: true } }))
    .toMatchInlineSnapshot(`
      "'use strict';
      export let Counter = (() => {
        'use strict';
        const Counter = function Counter() {
          if (!new.target) throw new TypeError('Cannot call a class as a function');
        };
        Object.defineProperty(Counter.prototype, 'add', {
          value: Object.defineProperty(
            function (value) {
              if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
              return value + 1;
            },
            'name',
            {
              value: 'add',
              configurable: true,
            },
          ),
          writable: true,
          configurable: true,
        });
        Object.defineProperty(Counter, 'prototype', { writable: false });
        return Counter;
      })();"
    `);
});

test('exports the outer binding of a lowered named default class', async () => {
  const source = `export default class DOMException extends Error {
    #name;
    constructor(message) { super(message); this.#name = 'Error'; }
    get name() { return this.#name; }
  }
  DOMException.code = 1;`;
  const output = await transformSource(source, 'input.js', {
    transforms: {
      classes: true,
      classProperties: { loose: true },
      privateMethods: true,
      privatePropertyInObject: true,
    },
  });
  expect(output).toMatch(/(?:let|var) DOMException =/);
  expect(output).toMatch(/export default DOMException;/);
  expect(output).not.toMatch(/export default _DOMException;/);
});

test('shares repeated class operations per module in both helper modes', async () => {
  const source = Array.from(
    { length: 12 },
    (_, i) => `class C${i} extends Base { m${i}() { return this; } }`,
  ).join('\n');
  for (const helpers of [
    { mode: 'inline' },
    { mode: 'runtime', moduleName: '@babel/runtime', version: '7.23.9' },
  ] as const) {
    const code = await transformSource(source, 'input.js', {
      transforms: { classes: true },
      helpers,
    });
    for (const name of [
      '_defineMethod',
      '_inheritClass',
      '_classCallError',
      '_methodConstructError',
    ]) {
      expect(code.split('function ' + name + '(')).toHaveLength(2);
      expect(code.split(name + '(')).toHaveLength(14);
    }
    expect(code.match(/if \(new\.target\)/g)).toHaveLength(12);
    expect(code.match(/if \(!new\.target\)/g)).toHaveLength(12);
  }
});

test('small classes and shadowed builtins keep local class operations', async () => {
  const methods = 'm() {}'.repeat(12);
  for (const source of [
    'class Small { a() {} b() {} c() {} }',
    `function make(Object, TypeError) { return class Local { ${methods} }; }`,
  ]) {
    const code = await transformSource(source, 'input.js', { transforms: { classes: true } });
    expect(code).not.toMatch(/_defineMethod|_methodConstructError/);
    expect(code).toContain('Object.defineProperty');
    expect(code).toContain('throw new TypeError');
  }
});
