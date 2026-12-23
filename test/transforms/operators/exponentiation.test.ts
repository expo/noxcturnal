import { originalPositionFor, TraceMap } from '@jridgewell/trace-mapping';
import { defineNativePipeline, transform } from '../../../js/index';
import { expect, test } from 'vitest';
import { transformSource } from '../transform';

test('lowers exponentiation', async () => {
  expect(
    await transformSource(`export const value = base ** power;`, 'input.js', {
      transforms: { exponentiationOperator: true },
    }),
  ).toMatchInlineSnapshot(`
    "'use strict';
    export const value = Math.pow(base, power);"
  `);
});

test('preserves BigInt exponentiation instead of emitting incompatible Math.pow calls', async () => {
  expect(
    await transformSource(`export const value = 2n ** 64n;`, 'input.js', {
      transforms: { exponentiationOperator: true },
    }),
  ).toMatchInlineSnapshot(`
    "'use strict';
    export const value = 2n ** 64n;"
  `);
});

test('a shared Math alias is unmapped and preserves operand locations', () => {
  const source = 'function power(Math, base) {\n  return base ** Math + base ** 2;\n}';
  const result = transform(
    source,
    'input.js',
    defineNativePipeline({
      phases: [{ name: 'power', native: { transforms: { exponentiationOperator: true } } }],
    }),
  );
  if (result.status !== 'complete') throw new Error(JSON.stringify(result));
  expect(result.code.match(/=\s*Math;/g)).toHaveLength(1);
  expect(result.code.match(/\.pow\(/g)).toHaveLength(2);
  const lines = result.code.split('\n');
  const line = lines.findIndex(line => line.includes('.pow('));
  const map = new TraceMap({ version: 3, sources: ['input.js'], ...result.map! });
  expect(originalPositionFor(map, { line: 1, column: 0 }).source).toBeNull();
  expect(
    originalPositionFor(map, { line: line + 1, column: lines[line]!.indexOf('base') }),
  ).toMatchObject({ source: 'input.js', line: 2, column: 9 });
});
