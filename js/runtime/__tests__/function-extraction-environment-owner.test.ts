import { expect, test } from 'vitest';
import { defineNativePipeline, defineNativePlugin, defineVisitor, transform } from '../../index';

test('native method names use JavaScript numeric key formatting', () => {
  let visits = 0;
  const result = transform(
    'const object={1e21(n){return n}}',
    'environment.js',
    defineNativePipeline({
      phases: [
        {
          name: 'environment',
          plugins: [
            defineNativePlugin({
              name: 'numeric-name',
              visitors: [
                defineVisitor(
                  'FunctionExpression',
                  { extraction: true, scope: true, ancestry: { mode: 'parent' } },
                  path => {
                    visits++;
                    const extracted = path.planFunctionExtraction().emit({
                      mode: 'environment',
                      environment: { parameter: path.scope.generateUid('environment') },
                    });
                    extracted.hoist({
                      target: path.parentPath!,
                      declaration: path.context.code.template`var moved=${extracted.code};`,
                      replacement: extracted.methodReplacement('moved'),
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
  expect(visits).toBe(1);
  expect(result.status).toBe('complete');
  if (result.status !== 'complete') throw new Error('unexpected bailout');
  expect(new Function(`${result.code};return object[1e21].name;`)()).toBe('1e+21');
});

test.each(['', 'async ', '*'])('environment method factories retain callable kind: %s', prefix => {
  const result = transform(
    `const object={${prefix}action(n){return n}}`,
    'environment.js',
    defineNativePipeline({
      phases: [
        {
          name: 'environment',
          plugins: [
            defineNativePlugin({
              name: 'method-kind',
              visitors: [
                defineVisitor(
                  'FunctionExpression',
                  { extraction: true, scope: true, ancestry: { mode: 'parent' } },
                  path => {
                    const extracted = path.planFunctionExtraction().emit({
                      mode: 'environment',
                      environment: { parameter: path.scope.generateUid('environment') },
                    });
                    const callable = extracted.instantiate('moved');
                    extracted.hoist({
                      target: path.parentPath!,
                      declaration: path.context.code.template`var moved=${extracted.code};`,
                      replacement: path.context.code.template`action:${callable}`,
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
  if (result.status !== 'complete') throw new Error('unexpected bailout');
  expect(
    new Function(
      `${result.code};try{new object.action;return false}catch(error){return [object.action.name,object.action.length,error instanceof TypeError]}`,
    )(),
  ).toEqual(['action', 1, true]);
});
