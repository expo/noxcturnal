import { expect, test } from 'vitest';
import { defineNativePipeline, defineNativePlugin, defineVisitor, transform } from '../../index';

function extract(source: string, environment: boolean, arrow = false) {
  return transform(
    source,
    'dynamic.ts',
    defineNativePipeline({
      phases: [
        {
          name: 'extract',
          plugins: [
            defineNativePlugin({
              name: 'extract',
              visitors: [
                defineVisitor(
                  arrow ? 'ArrowFunctionExpression' : 'FunctionExpression',
                  { extraction: true, scope: true, fields: ['name'] },
                  path => {
                    if (!arrow && (!('name' in path.node) || path.node.name !== 'action')) return;
                    const plan = path.planFunctionExtraction();
                    const factory = path.scope.generateUid('factory');
                    if (environment) {
                      const extracted = plan.emit({
                        mode: 'environment',
                        environment: { parameter: path.scope.generateUid('env') },
                      });
                      extracted.hoist({
                        declaration: path.context.code.template`var ${factory}=${extracted.code};`,
                        replacement: extracted.instantiate(factory),
                      });
                    } else {
                      const extracted = plan.emit();
                      extracted.hoist({
                        declaration: path.context.code.template`var ${factory}=${extracted.code};`,
                        replacement: factory,
                      });
                    }
                  },
                ),
              ],
            }),
          ],
        },
      ],
    }),
  );
}

for (const environment of [false, true]) {
  test.each(['eval', '(eval)', '((eval))', '(e\\u0076al)'])(
    `direct eval stays an extraction boundary (environment=${environment}): %s`,
    callee =>
      expect(() =>
        extract(`function outer(x){return function action(){return ${callee}("x")}}`, environment),
      ).toThrow(/direct eval/),
  );
}

test.each(['class'] as const)(
  'owner normalization rejects parenthesized eval in %s methods',
  _kind => {
    expect(() =>
      transform(
        'class C{safe(){return 1}run(){return((eval))("1")}}',
        'owner.js',
        defineNativePipeline({
          phases: [
            {
              name: 'owner',
              plugins: [
                defineNativePlugin({
                  name: 'owner',
                  visitors: [
                    defineVisitor(
                      'Class',
                      {
                        extraction: true,
                        scope: true,
                        children: {
                          body: {
                            route: 'ClassBody',
                            children: {
                              body: {
                                route: 'MethodDefinition',
                                children: { value: { route: 'Function' } },
                              },
                            },
                          },
                        },
                      },
                      path => {
                        const fn = path
                          .getChild('body', { filter: true })!
                          .getChildList('body', { filter: true })[0]!
                          .getChild('value', { filter: true })!;
                        const extracted = fn.planFunctionExtraction().emit({
                          mode: 'environment',
                          environment: { parameter: fn.scope.generateUid('env') },
                        });
                        path.installMethods({
                          methods: [
                            {
                              extracted,
                              factory: 'factory',
                              declaration: path.context.code
                                .template`var factory=${extracted.code};`,
                            },
                          ],
                        });
                      },
                    ),
                  ],
                }),
              ],
            },
          ],
        }),
      ),
    ).toThrow(/direct eval/);
  },
);
