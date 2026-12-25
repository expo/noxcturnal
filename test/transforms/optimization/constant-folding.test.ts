import { originalPositionFor, TraceMap } from '@jridgewell/trace-mapping';
import { defineNativePipeline, transform } from '../../../js';
import { expect, test } from 'vitest';
import { transformSource } from '../transform';

const options = { optimize: { constantFolding: true } } as const;

test('folds arithmetic, comparison, equality, and bitwise expressions', async () => {
  const source = `
export const arithmetic = 2 * 3 + 8 / 4 - 1;
export const comparison = 3 < 4;
export const equality = 'x' === 'x';
export const bitwise = (5 & 3) | 8;
`;
  expect(await transformSource(source, 'input.js', options)).toMatchInlineSnapshot(`
    "'use strict';
    export const arithmetic = 7;
    export const comparison = true;
    export const equality = true;
    export const bitwise = 9;"
  `);
});

test('folds supported unary expressions without replacing safe void expressions', async () => {
  const source = `
export const negative = -2;
export const positive = +'2';
export const inverted = !0;
export const complement = ~1;
export const absent = void 0;
`;
  expect(await transformSource(source, 'input.js', options)).toMatchInlineSnapshot(`
    "'use strict';
    export const negative = -2;
    export const positive = 2;
    export const inverted = true;
    export const complement = -2;
    export const absent = void 0;"
  `);
});

test('folds logical expressions according to short-circuit semantics', async () => {
  const source = `
export const orRight = 0 || call();
export const orLeft = 'value' || call();
export const andRight = 1 && call();
export const andLeft = '' && call();
export const nullishRight = null ?? call();
export const nullishLeft = 0 ?? call();
`;
  expect(await transformSource(source, 'input.js', options)).toMatchInlineSnapshot(`
    "'use strict';
    export const orRight = call();
    export const orLeft = 'value';
    export const andRight = call();
    export const andLeft = '';
    export const nullishRight = call();
    export const nullishLeft = 0;"
  `);
});

test('folds conditional expressions and constant if statements', async () => {
  const source = `
export const yes = 1 ? consequent() : alternate();
export const no = 0 ? consequent() : alternate();
if ('value') keep(); else discard();
if (null) discard(); else keep();
if (false) discard();
`;
  expect(await transformSource(source, 'input.js', options)).toMatchInlineSnapshot(`
    "'use strict';
    export const yes = consequent();
    export const no = alternate();
    keep();
    keep();"
  `);
});

test('does not fold expressions with observable or unknown values', async () => {
  const source = `
export const binary = value + 1;
export const logical = value && call();
export const conditional = value ? left() : right();
if (value) branch();
`;
  expect(await transformSource(source, 'input.js', options)).toMatchInlineSnapshot(`
    "'use strict';
    export const binary = value + 1;
    export const logical = value && call();
    export const conditional = value ? left() : right();
    if (value) branch();"
  `);
});

test('scales through long constant-string and failed-expression chains', async () => {
  const count = 1_024;
  const strings = Array.from({ length: count }, () => "'x'").join('+');
  const unknown = Array.from({ length: count }, () => 'value').join('+');
  const output = await transformSource(
    `export const text=${strings}; export const untouched=${unknown};`,
    'input.js',
    options,
  );
  expect(output).toContain(`'${'x'.repeat(count)}'`);
  expect(output).toContain('export const untouched =');
  expect(output.match(/\bvalue\b/g)).toHaveLength(count);
});

test('folds every supported numeric binary operator', async () => {
  const source = `
export const remainder = 7 % 4;
export const exponent = 2 ** 5;
export const lessEqual = 2 <= 2;
export const greater = 3 > 2;
export const greaterEqual = 3 >= 3;
export const shiftLeft = 3 << 2;
export const shiftRight = -8 >> 2;
export const shiftRightUnsigned = -1 >>> 30;
export const xor = 6 ^ 3;
`;
  expect(await transformSource(source, 'input.js', options)).toMatchInlineSnapshot(`
    "'use strict';
    export const remainder = 3;
    export const exponent = 32;
    export const lessEqual = true;
    export const greater = true;
    export const greaterEqual = true;
    export const shiftLeft = 12;
    export const shiftRight = -2;
    export const shiftRightUnsigned = 3;
    export const xor = 5;"
  `);
});

test('folds string concatenation and ECMAScript constant coercions', async () => {
  const source = `
export const concatenated = 'value: ' + 2;
export const nullString = '' + null;
export const booleanString = true + ' value';
export const looseNumber = '2' == 2;
export const looseBoolean = false == 0;
export const looseNull = null == 0;
export const strictDifferentKinds = '2' === 2;
export const notEqual = 1 != '2';
export const strictlyNotEqual = 1 !== 2;
export const lexical = 'alpha' < 'beta';
`;
  expect(await transformSource(source, 'input.js', options)).toMatchInlineSnapshot(`
    "'use strict';
    export const concatenated = 'value: 2';
    export const nullString = 'null';
    export const booleanString = 'true value';
    export const looseNumber = true;
    export const looseBoolean = true;
    export const looseNull = false;
    export const strictDifferentKinds = false;
    export const notEqual = true;
    export const strictlyNotEqual = true;
    export const lexical = true;"
  `);
});

test('folds parenthesized and side-effect-free sequence expressions', async () => {
  const source = `
export const grouped = ((1 + 2) * (3 + 1));
export const sequence = (1, 2, 3 + 4);
export const nested = (false || (2 + 3)) ? 'yes' : 'no';
`;
  expect(await transformSource(source, 'input.js', options)).toMatchInlineSnapshot(`
    "'use strict';
    export const grouped = 12;
    export const sequence = (1, 2, 7);
    export const nested = 'yes';"
  `);
});

test('retains sequences when any preceding expression cannot be evaluated safely', async () => {
  const source = `export const value = (sideEffect(), 1 + 2);`;
  expect(await transformSource(source, 'input.js', options)).toMatchInlineSnapshot(
    `
    "'use strict';
    export const value = (sideEffect(), 3);"
  `,
  );
});

test('uses ECMAScript ToInt32 and ToUint32 wrapping for bitwise folds', async () => {
  const source = `
export const wrapped = 4294967296 | 0;
export const signed = 4294967295 | 0;
export const unsigned = 4294967296 >>> 0;
export const shifted = 4294967297 << 1;
`;
  expect(await transformSource(source, 'input.js', options)).toMatchInlineSnapshot(`
    "'use strict';
    export const wrapped = 0;
    export const signed = -1;
    export const unsigned = 0;
    export const shifted = 2;"
  `);
});

test('does not emit shadowable identifiers for void or non-finite results', async () => {
  const source = `
export function read(undefined, Infinity, NaN) {
  return [void 0, 1 / 0, 0 / 0, -1 / 0];
}
`;
  expect(await transformSource(source, 'input.js', options)).toMatchInlineSnapshot(`
    "'use strict';
    export function read(undefined, Infinity, NaN) {
      return [void 0, 1 / 0, 0 / 0, -1 / 0];
    }"
  `);
});

test('retains constant if statements whose function declarations create Annex B bindings', async () => {
  const source = `
if (false) function hidden() {}
consume(hidden);
`;
  expect(await transformSource(source, 'input.js', options)).toMatchInlineSnapshot(`
    "if (false) function hidden() {}
    consume(hidden);"
  `);
});

test('compares strings using ECMAScript UTF-16 code-unit ordering', async () => {
  const source = `
export const supplementaryFirst = '\\u{10000}' < '\\uE000';
export const bmpFirst = '\\uE000' < '\\u{10000}';
`;
  expect(await transformSource(source, 'input.js', options)).toMatchInlineSnapshot(`
    "'use strict';
    export const supplementaryFirst = true;
    export const bmpFirst = false;"
  `);
});

test('uses ECMAScript StringNumericLiteral parsing rather than Rust float spellings', async () => {
  const source = `
export const infIsFalsy = !+'inf';
export const negativeInfIsFalsy = !+'-inf';
export const infinityIsTruthy = !!+'Infinity';
export const hexadecimal = +'0x10';
export const binary = +'0b10';
export const octal = +'0o10';
export const invalidSeparator = !+'1_0';
export const relation = '-inf' < 0;
export const trailingWhitespace = +'1\u00a0';
export const byteOrderMarkOnly = !+'\ufeff';
`;
  expect(await transformSource(source, 'input.js', options)).toMatchInlineSnapshot(`
    "'use strict';
    export const infIsFalsy = true;
    export const negativeInfIsFalsy = true;
    export const infinityIsTruthy = true;
    export const hexadecimal = 16;
    export const binary = 2;
    export const octal = 8;
    export const invalidSeparator = true;
    export const relation = false;
    export const trailingWhitespace = 1;
    export const byteOrderMarkOnly = true;"
  `);
});

test('leaves wide radix string conversion to the JavaScript runtime', async () => {
  const source = `export const wide = +'0b100000000000000000000000000000000000000000000000000001';`;
  expect(await transformSource(source, 'input.js', options)).toBe(`'use strict';\n${source}`);
});

test('preserves signed zero through unary, exponentiation, and string conversion folds', async () => {
  const source = `
export const literal = 1 / -0;
export const parsed = 1 / +'-0';
export const oddPower = 1 / ((0 * -1) ** 3);
export const evenPower = 1 / ((0 * -1) ** 2);
`;
  expect(await transformSource(source, 'input.js', options)).toMatchInlineSnapshot(`
    "'use strict';
    export const literal = 1 / -0;
    export const parsed = 1 / -0;
    export const oddPower = 1 / -0;
    export const evenPower = 1 / 0;"
  `);
});

test.each([false, true])('drops unreachable var initializers (truthy=%s)', async truthy => {
  const source = `export function read() {
    if (${truthy}) { ${truthy ? 'return 1;' : "var { [key()]: value = require('default'), ...rest } = require('dead');"} }
    else { ${truthy ? "var [value, ...rest] = require('dead');" : 'return 1;'} }
    return [value, rest];
  }`;
  const output = await transformSource(source, 'input.js', options);
  expect(output).not.toContain('require(');
  expect(output).not.toContain('key()');
  expect(output).toContain('var value, rest;');
  expect(output).toContain('return 1;');
});

test('hoists vars from nested statements without hoisting catch parameters or nested locals', async () => {
  const output = await transformSource(
    `export function read() {
    if (false) {
      try {} catch (error) { var caught = require('caught'); }
      while (unknown) { var nested = require('nested'); }
      var fn = function () { var privateBinding; };
      class Hidden { static { var staticBinding; } }
    }
    return [caught, nested, fn];
  }`,
    'input.js',
    options,
  );
  expect(output).toContain('var caught, nested, fn;');
  for (const text of ['require(', 'error', 'privateBinding', 'staticBinding']) {
    expect(output).not.toContain(text);
  }
});

test.each([false, true])(
  'removes explicit unreachable var dependencies (moduleContext=%s)',
  async moduleContext => {
    const output = await transformSource(
      `function read() {
    if (false) { var value = require('unreachable'); }
    return value;
  }
  globalThis.read = read;`,
      'input.js',
      {
        optimize: { constantFolding: true, deadCodeElimination: true, moduleContext },
      },
    );
    expect(output).not.toContain('require(');
    expect(output).toContain('var value;');
    expect(output).toContain('return value;');
  },
);

test.each([
  { name: 'ESM', source: 'export const value=1;' },
  { name: 'strict script', source: '"use strict";module.exports=1;' },
  { name: 'nested strict function', source: 'function run(){"use strict";BODY} run();' },
  {
    name: 'inherited function strictness',
    source: 'function run(){"use strict";function nested(){BODY}nested();}run();',
  },
  {
    name: 'inherited module strictness',
    source: 'export function run(){function nested(){BODY}nested();}',
  },
  { name: 'class static block', source: 'class C { static {BODY} }' },
  { name: 'strict arrow', source: 'const run=()=>{"use strict";BODY};run();' },
  { name: 'class method', source: 'class C { run(){BODY} } new C().run();' },
])('removes dead block functions and dependencies in $name', async ({ source }) => {
  const branch = 'if(false){function hidden(){};var kept;require("DEV_ONLY")}';
  const input = source.includes('BODY') ? source.replace('BODY', branch) : source + branch;
  for (const deadCodeElimination of [false, true]) {
    const output = await transformSource(input, 'input.js', {
      optimize: { constantFolding: true, deadCodeElimination, moduleContext: true },
    });
    expect(output).not.toContain('DEV_ONLY');
    expect(output).not.toContain('if (false)');
    if (deadCodeElimination) expect(output).not.toContain('var kept');
    else expect(output).toContain('var kept');
  }
});

test('retains sloppy block functions even when their own body is strict', async () => {
  const output = await transformSource(
    `
    function strict() { "use strict"; if(false){function gone(){};require('STRICT_ONLY')} }
    strict();
    if(false){function hidden(){"use strict";} require('SLOPPY_ONLY')}
    consume(hidden);
  `,
    'input.js',
    options,
  );
  expect(output).not.toContain('STRICT_ONLY');
  expect(output).toContain('SLOPPY_ONLY');
  expect(output).toContain('if (false)');
});

test('preserves selected block function scope and source locations', () => {
  const source = `"use strict";
if (false) { function hidden() {} require('DEV_ONLY'); }
else { function selected() { return 42; } globalThis.result = selected(); }
`;
  const result = transform(
    source,
    'input.js',
    defineNativePipeline({ phases: [{ name: 'optimization', native: options }] }),
  );
  expect(result.status).toBe('complete');
  if (result.status !== 'complete') throw new Error('expected complete');
  expect(result.code).not.toContain('DEV_ONLY');
  expect(result.code).toContain('function selected');
  const lines = result.code.split('\n');
  const line = lines.findIndex(line => line.includes('globalThis.result'));
  const map = new TraceMap({ version: 3, sources: ['input.js'], ...result.map! });
  expect(
    originalPositionFor(map, { line: line + 1, column: lines[line]!.indexOf('globalThis') }),
  ).toMatchObject({
    source: 'input.js',
    line: 3,
    column: source.split('\n')[2]!.indexOf('globalThis'),
  });
});

test('restores sloppy Annex B behavior after leaving a strict class', async () => {
  const output = await transformSource(
    `
    class C { static { if(false){function gone(){};require('STRICT_ONLY')} } }
    if(false){function hidden(){};require('SLOPPY_ONLY')}
    consume(hidden);
  `,
    'input.js',
    { optimize: { constantFolding: true, deadCodeElimination: true, moduleContext: true } },
  );
  expect(output).not.toContain('STRICT_ONLY');
  expect(output).toContain('SLOPPY_ONLY');
  expect(output).toContain('if (false)');
});

test.each([
  {
    name: 'module-private script',
    source: 'if(false){var redundant=require("DEV_ONLY")}module.exports=1;',
    filename: 'input.js',
  },
  {
    name: 'ESM',
    source: 'export const value=1;if(false){var redundant=require("DEV_ONLY")}',
    filename: 'input.js',
  },
  {
    name: 'function local',
    source: 'function run(){if(false){var redundant=require("DEV_ONLY")}return 1}run();',
    filename: 'input.js',
  },
])('drops unused hoisted vars in $name', async ({ source, filename }) => {
  const output = await transformSource(source, filename, {
    optimize: { constantFolding: true, deadCodeElimination: true, moduleContext: true },
  });
  expect(output).not.toContain('redundant');
  expect(output).not.toContain('DEV_ONLY');
});

test.each([
  { name: 'script global', source: 'if(false){var visible=fail()}', moduleContext: false },
  {
    name: 'exported var',
    source: 'export var visible;if(false){var visible=fail()}',
    moduleContext: true,
  },
  {
    name: 'export specifier',
    source: 'if(false){var visible=fail()}export {visible}',
    moduleContext: true,
  },
])('preserves observable hoisted declarations: $name', async ({ source, moduleContext }) => {
  const output = await transformSource(source, 'input.js', {
    optimize: { constantFolding: true, deadCodeElimination: true, moduleContext },
  });
  expect(output).toContain('var visible');
  expect(output).not.toContain('fail');
});

test('DCE drops references erased by folding TypeScript assertions and preserves live reads', async () => {
  const output = await transformSource(
    'function f(){ const dead = 7; const live = 11; return [((1 as typeof dead)!) + 2, live] } globalThis.result = f();',
    'input.ts',
    { optimize: { constantFolding: true, deadCodeElimination: true } },
  );
  expect(output).not.toContain('dead');
  expect(output).toContain('const live = 11');
  expect(output).toContain('return [3, live]');
});
