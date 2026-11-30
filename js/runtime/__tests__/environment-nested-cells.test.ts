import { expect, test } from 'vitest';
import { defineNativePipeline, defineNativePlugin, defineVisitor, transform } from '../../index';

for (const side of ['enter', 'exit'] as const)
  for (const transport of ['default', 'cells'] as const)
    test(`nested live writes reuse parent cells (${side}, ${transport})`, () => {
      let visits = 0;
      const result = transform(
        'function outer(x){return function action(){return function child(){return ++x}}}',
        'nested-cells.js',
        defineNativePipeline({
          phases: [
            {
              name: 'environment',
              plugins: [
                defineNativePlugin({
                  name: 'environment',
                  visitors: [
                    defineVisitor(
                      'FunctionExpression',
                      { extraction: true, scope: true },
                      {
                        [side]: (path: import('../../index').NativeNodePath) => {
                          visits++;
                          const plan = path.planFunctionExtraction();
                          const extracted = plan.emit({
                            mode: 'environment',
                            environment: { parameter: path.scope.generateUid('env') },
                          });
                          const factory = path.scope.generateUid('factory');
                          extracted.hoist({
                            declaration: path.context.code
                              .template`var ${factory}=${extracted.code};`,
                            replacement: extracted.instantiate(
                              factory,
                              transport === 'cells'
                                ? {
                                    captures: plan.environmentCaptures.map(capture => capture.cell),
                                  }
                                : undefined,
                            ),
                          });
                        },
                      },
                    ),
                  ],
                }),
              ],
            },
          ],
        }),
      );
      expect(visits).toBe(2);
      if (result.status !== 'complete') throw new Error('unexpected bailout');
      expect(
        new Function(
          `${result.code};const f=outer(1);const child=f();return [child(),child(),f()()]`,
        )(),
      ).toEqual([2, 3, 4]);
    });

test('wrapped factory replacement reconstructs captured defaults and writes atomically', () => {
  let visits = 0;
  const result = transform(
    'function outer(x){return function action(n=x){return n+ ++x}}',
    'factory.js',
    defineNativePipeline({
      phases: [
        {
          name: 'environment',
          plugins: [
            defineNativePlugin({
              name: 'environment',
              visitors: [
                defineVisitor('FunctionExpression', { extraction: true, scope: true }, path => {
                  visits++;
                  const extracted = path.planFunctionExtraction().emit({
                    mode: 'environment',
                    environment: { parameter: path.scope.generateUid('env') },
                  });
                  path.replaceWith(path.context.code.template`${extracted.code}`);
                  expect(() =>
                    extracted.hoist({ declaration: extracted.code, replacement: 'unused' }),
                  ).toThrow(/already/);
                }),
              ],
            }),
          ],
        },
      ],
    }),
  );
  expect(visits).toBe(1);
  if (result.status !== 'complete') throw new Error('unexpected bailout');
  expect(
    new Function(
      `${result.code};const callable=outer(1)([{value:4}]);return [callable.name,callable.length,callable()]`,
    )(),
  ).toEqual(['action', 0, 9]);
});

test('environment products and cells expire before a later phase queues edits', () => {
  let extracted: import('../../index').EnvironmentExtractedFunction | undefined;
  let cell: import('../../index').CodeFragment | undefined;
  let checks = 0;
  const result = transform(
    'function outer(x){return function action(){return x}}',
    'lifetime.js',
    defineNativePipeline({
      phases: [
        {
          name: 'plan',
          plugins: [
            defineNativePlugin({
              name: 'plan',
              visitors: [
                defineVisitor('FunctionExpression', { extraction: true }, path => {
                  const plan = path.planFunctionExtraction();
                  extracted = plan.emit({ mode: 'environment', environment: { parameter: 'env' } });
                  cell = plan.environmentCaptures[0].cell;
                }),
              ],
            }),
          ],
        },
        {
          name: 'later',
          plugins: [
            defineNativePlugin({
              name: 'later',
              visitors: [
                defineVisitor('Program', {}, path => {
                  checks++;
                  expect(() => extracted!.environment).toThrow(/phase-ended|session-closed/);
                  expect(() => extracted!.instantiate('factory')).toThrow(
                    /phase-ended|session-closed/,
                  );
                  expect(() =>
                    path.context.ensureHelper('cell', path.context.code.template`${cell!}`),
                  ).toThrow(/phase-ended|session-closed/);
                }),
              ],
            }),
          ],
        },
      ],
    }),
  );
  expect(checks).toBe(1);
  expect(result.status).toBe('complete');
});
