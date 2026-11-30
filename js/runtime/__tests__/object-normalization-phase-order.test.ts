import { expect, test } from 'vitest';
import { defineNativePipeline, defineNativePlugin, defineVisitor, transform } from '../../index';

test('object normalization preserves lexical receivers for a later inline extraction phase', async () => {
  let normalized = 0;
  let extracted = 0;
  const result = transform(
    'function outer(x){return {run(){return async(y)=>{"use server";return [x,y,this.tag]}},tag:4}}',
    'owners.js',
    defineNativePipeline({
      phases: [
        {
          name: 'normalize',
          plugins: [
            defineNativePlugin({
              name: 'normalize',
              visitors: [
                defineVisitor('ObjectExpression', { extraction: true, scope: true }, path => {
                  normalized++;
                  path.installMethods({ methods: [], normalize: true });
                }),
              ],
            }),
          ],
        },
        {
          name: 'inline',
          plugins: [
            defineNativePlugin({
              name: 'inline',
              visitors: [
                defineVisitor(
                  'ArrowFunctionExpression',
                  { extraction: true, scope: true, where: { async: { equals: true } } },
                  path => {
                    extracted++;
                    const callable = path
                      .planFunctionExtraction({ removeDirectives: ['use server'] })
                      .emit({
                        mode: 'environment',
                        environment: { parameter: path.scope.generateUid('env') },
                      });
                    const factory = path.scope.generateUid('factory');
                    callable.hoist({
                      replacement: callable.instantiate(factory),
                      declaration: path.context.code.template`var ${factory}=${callable.code};`,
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
  if (result.status !== 'complete') throw new Error('unexpected owner bailout');
  expect(normalized).toBe(1);
  expect(extracted).toBe(1);
  expect(result.code).not.toContain('use server');
  expect(await new Function(`${result.code};return outer(7).run()(2);`)()).toEqual([7, 2, 4]);
});
