import { expect, test } from 'vitest';
import type { NativeNodePath } from '../../index';
import { defineNativePipeline, defineNativePlugin, defineVisitor, transform } from '../../index';

for (const side of ['enter', 'exit'] as const) {
  for (const transport of ['default', 'reference', 'cell'] as const) {
    test(`nested extraction remaps live cells and lexical/private bridges (${side}, transport=${transport})`, () => {
      let visits = 0;
      const result = transform(
        `class C{#v=3;make(x){return ()=>{"use server";return ()=>{"use server";${transport === 'reference' ? '' : 'x++;'}return [x,this.#v];};}}}`,
        'nested.js',
        defineNativePipeline({
          phases: [
            {
              name: 'lift',
              plugins: [
                defineNativePlugin({
                  name: 'lift',
                  visitors: [
                    defineVisitor(
                      'ArrowFunctionExpression',
                      { extraction: true, scope: true },
                      {
                        [side]: (path: NativeNodePath) => {
                          visits++;
                          const code = path.context.code;
                          const plan = path.planFunctionExtraction({
                            removeDirectives: ['use server'],
                          });
                          const extracted = plan.emit({
                            mode: 'environment',
                            environment: {
                              parameter: path.scope.generateUid('env'),
                            },
                          });
                          const factory = path.scope.generateUid('factory');
                          const captures =
                            transport !== 'default'
                              ? plan.environmentCaptures.map(capture =>
                                  transport === 'cell'
                                    ? capture.cell
                                    : code.template`{get value(){return ${capture.reference}}}`,
                                )
                              : undefined;
                          extracted.hoist({
                            declaration: code.template`var ${factory}=${extracted.code};`,
                            replacement: extracted.instantiate(
                              factory,
                              captures ? { captures } : undefined,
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
      expect(result.status).toBe('complete');
      if (result.status !== 'complete') throw new Error('unexpected bailout');
      expect(new Function(`${result.code};const f=new C().make(4)();return [f(),f()];`)()).toEqual(
        transport === 'reference'
          ? [
              [4, 3],
              [4, 3],
            ]
          : [
              [5, 3],
              [6, 3],
            ],
      );
    });
  }
}

for (const side of ['enter', 'exit'] as const) {
  test(`nested super bridges preserve receiver and current home prototype (${side})`, () => {
    let visits = 0;
    const result = transform(
      'class A{get n(){return this.tag+"A"}}class B{get n(){return this.tag+"B"}}class C extends A{make(x){return ()=>{return ()=>{x++;return [super.n,this.tag,x]}}}}',
      'nested-super.js',
      defineNativePipeline({
        phases: [
          {
            name: 'lift',
            plugins: [
              defineNativePlugin({
                name: 'lift',
                visitors: [
                  defineVisitor(
                    'ArrowFunctionExpression',
                    { extraction: true, scope: true },
                    {
                      [side]: (path: NativeNodePath) => {
                        visits++;
                        const code = path.context.code;
                        const extracted = path.planFunctionExtraction().emit({
                          mode: 'environment',
                          environment: { parameter: path.scope.generateUid('env') },
                        });
                        const factory = path.scope.generateUid('factory');
                        extracted.hoist({
                          declaration: code.template`var ${factory}=${extracted.code};`,
                          replacement: extracted.instantiate(factory),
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
    expect(result.status).toBe('complete');
    if (result.status !== 'complete') throw new Error('unexpected bailout');
    expect(
      new Function(
        `${result.code};const o=new C;o.tag='T';const f=o.make(4)();const first=f();Object.setPrototypeOf(C.prototype,B.prototype);return [first,f()];`,
      )(),
    ).toEqual([
      ['TA', 'T', 5],
      ['TB', 'T', 6],
    ]);
  });
}
