import assert from 'node:assert/strict';
import { bench, describe } from 'vitest';
import { defineNativePipeline, defineNativePlugin, defineVisitor, transform } from '../index';

// New API scaling workloads: construct sources and plans outside the timed runs.
// Run without concurrent builds or tests using pnpm benchmark on this file.
for (const size of [10, 100, 500]) {
  const source = `const shared=1;${Array.from({ length: size }, (_, i) => `const f${i}=(x)=>x+shared+${i};`).join('\n')}`;
  describe(`expression copies: ${size}`, () => {
    for (const substitution of [false, true]) {
      let seen = 0;
      const pipeline = defineNativePipeline({
        phases: [
          {
            name: 'copy',
            plugins: [
              defineNativePlugin({
                name: 'copy',
                visitors: [
                  defineVisitor('ArrowFunctionExpression', { copy: true, scope: true }, path => {
                    const copied = path.copyExpression(
                      substitution
                        ? {
                            substitutions: [
                              { binding: path.scope.getBinding('shared')!, replacement: '41' },
                            ],
                          }
                        : { renames: [{ binding: path.scope.getBinding('x')!, name: 'renamed' }] },
                    );
                    path.context.appendToProgram(
                      path.context.code.template`const copied${String(seen++)}=${copied};`,
                    );
                  }),
                ],
              }),
            ],
          },
        ],
      });
      const run = () => {
        seen = 0;
        const result = transform(source, 'copies.js', pipeline);
        assert.equal(result.status, 'complete');
        if (result.status !== 'complete') throw new Error(result.reason);
        return result;
      };
      const control = run();
      assert.equal(seen, size);
      assert.deepEqual(
        new Function(`${control.code};return [copied0(1),copied${size - 1}(1)];`)(),
        substitution ? [42, size + 41] : [2, size + 1],
      );
      bench(substitution ? 'widely referenced binding substitution' : 'local binding rename', run);
    }
  });
}
