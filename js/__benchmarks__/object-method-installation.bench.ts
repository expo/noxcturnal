import assert from 'node:assert/strict';
import { bench, describe } from 'vitest';
import { defineNativePipeline, defineNativePlugin, defineVisitor, transform } from '../index';

for (const size of [10, 100, 500]) {
  const source = `const keys=[];const key=i=>({toString(){keys.push(i);return 'm'+(i%${size / 2})}});const owner={__proto__:null,${Array.from({ length: size }, (_, i) => `[key(${i})](){return ${i}},...{extra:${i}}`).join(',')}};`;
  let normalized = 0;
  const pipeline = defineNativePipeline({
    phases: [
      {
        name: 'object-install',
        plugins: [
          defineNativePlugin({
            name: 'object-install',
            visitors: [
              defineVisitor('ObjectExpression', { extraction: true, scope: true }, path => {
                if (!path.sourceText().startsWith('{__proto__:null,')) return;
                normalized++;
                path.installMethods({ methods: [], normalize: true });
              }),
            ],
          }),
        ],
      },
    ],
  });
  const run = () => {
    normalized = 0;
    const result = transform(source, 'owners.js', pipeline);
    assert.equal(result.status, 'complete');
    if (result.status !== 'complete') throw new Error(result.reason);
    return result;
  };
  describe(`object owner normalization: ${size} computed definitions and spreads`, () => {
    const control = run();
    assert.equal(normalized, 1);
    assert.deepEqual(
      new Function(
        `${control.code};return [keys.length,owner.m0(),owner['m${size / 2 - 1}'](),owner.extra,Object.getPrototypeOf(owner)];`,
      )(),
      [size, size / 2, size - 1, size - 1, null],
    );
    bench('ordered normalization and duplicate descriptor ownership', run);
  });
}
