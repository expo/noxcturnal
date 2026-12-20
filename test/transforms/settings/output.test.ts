import { expect, test } from 'vitest';
import { transformOutcome, transformSource } from '../transform';

test('emits compact output', async () => {
  expect(
    await transformSource(`export function value() { return 1 + 2; }`, 'input.js', {
      compact: true,
    }),
  ).toMatchInlineSnapshot(`
    "'use strict';
    export function value() {
      return 1 + 2;
    }"
  `);
});

test('preserves comments by default', async () => {
  expect(await transformSource(`// leading\nexport const value = 1; // trailing`, 'input.js', {}))
    .toMatchInlineSnapshot(`
      "'use strict';
      // leading
      export const value = 1; // trailing"
    `);
});

test('removes comments when requested', async () => {
  expect(
    await transformSource(`// leading\nexport const value = 1; // trailing`, 'input.js', {
      comments: false,
    }),
  ).toMatchInlineSnapshot(`
    "'use strict';
    export const value = 1;"
  `);
});

test('rejects a runtime module with an incompatible helper ABI', async () => {
  expect(
    await transformOutcome(`export async function value() { await work(); }`, 'input.js', {
      helpers: { mode: 'runtime', moduleName: 'custom-runtime', version: '7.29.7' },
      transforms: { asyncFunctions: true },
    }),
  ).toMatchInlineSnapshot(`"[bailout] preflight:helper-runtime-module-unsupported:custom-runtime"`);
});

test('materializes inline helpers', async () => {
  expect(
    await transformSource(`export async function value() { await work(); }`, 'input.js', {
      helpers: { mode: 'inline' },
      transforms: { asyncFunctions: true },
    }),
  ).toMatchInlineSnapshot(`
    "'use strict';
    var babelHelpers = (() => {
      var c = { __proto__: null };
      (function (o, e) {
        function c(f, s, v, a, i, u, t) {
          try {
            var r = f[u](t),
              n = r.value;
          } catch (w) {
            return void v(w);
          }
          r.done ? s(n) : Promise.resolve(n).then(a, i);
        }
        function p(f) {
          return function () {
            var s = this,
              v = arguments;
            return new Promise(function (a, i) {
              var u = f.apply(s, v);
              function t(n) {
                c(u, a, i, t, r, 'next', n);
              }
              function r(n) {
                c(u, a, i, t, r, 'throw', n);
              }
              t(void 0);
            });
          };
        }
        ((o[e] = p), (o[e].__esModule = !0), (o[e].default = o[e]));
      })(c, 'asyncToGenerator');
      return { asyncToGenerator: c.asyncToGenerator };
    })();
    export function value() {
      return _value.apply(this, arguments);
    }
    function _value() {
      _value = babelHelpers.asyncToGenerator(function* () {
        yield work();
      });
      return _value.apply(this, arguments);
    }"
  `);
});
