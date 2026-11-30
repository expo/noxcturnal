import { expect, test } from 'vitest';
import { defineNativePipeline, defineNativePlugin, defineVisitor, transform } from '../../index';

test.each(['object', 'class'] as const)(
  'owner normalization rejects parenthesized eval in %s methods',
  kind => {
    expect(() =>
      transform(
        kind === 'object'
          ? 'const obj={run(){return((eval))("1")}}'
          : 'class C{safe(){return 1}run(){return((eval))("1")}}',
        'owner.js',
        defineNativePipeline({
          phases: [
            {
              name: 'owner',
              plugins: [
                defineNativePlugin({
                  name: 'owner',
                  visitors: [
                    defineVisitor('ObjectExpression', { extraction: true, scope: true }, path => {
                      path.installMethods({ methods: [], normalize: true });
                    }),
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
