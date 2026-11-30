import { expect, test } from 'vitest';
import { defineNativePipeline, defineNativePlugin, defineVisitor, transform } from '../../index';

test('unsupported owner normalization can be caught without renaming authored globals', () => {
  const source = 'const Reflect={};const obj={bad(){eval("")},good(){return 42}};';
  let failures = 0;
  const result = transform(
    source,
    'retry.js',
    defineNativePipeline({
      phases: [
        {
          name: 'install',
          plugins: [
            defineNativePlugin({
              name: 'install',
              visitors: [
                defineVisitor('ObjectExpression', { extraction: true, scope: true }, path => {
                  if (!path.sourceText().includes('bad')) return;
                  expect(() => path.installMethods({ methods: [], normalize: true })).toThrow(
                    /eval/,
                  );
                  failures++;
                }),
              ],
            }),
          ],
        },
      ],
    }),
  );
  expect(failures).toBe(1);
  expect(result.status).toBe('complete');
  if (result.status !== 'complete') throw new Error('unexpected bailout');
  expect(result.code).toBe(source);
});
