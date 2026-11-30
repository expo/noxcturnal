import { expect, test } from 'vitest';
import { defineNativePipeline, defineNativePlugin, defineVisitor, transform } from '../../index';

for (const retry of [false, true]) {
  test(`failed private method installation leaves its anonymous owner intact (retry=${retry})`, () => {
    const source =
      'const C=class{#value=42;#action(){return this.#value}run(){return this.#action()}};';
    let failures = 0;
    let selected = 0;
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
                  defineVisitor('Function', { extraction: true, scope: true }, path => {
                    if (!path.sourceText().includes('return this.#value')) return;
                    selected++;
                    const extracted = path.planFunctionExtraction().emit({
                      mode: 'environment',
                      environment: { parameter: path.scope.generateUid('env') },
                    });
                    const factory = path.scope.generateUid('factory');
                    expect(() =>
                      extracted.installMethod({ factory, declaration: 'var unused=0;' }),
                    ).toThrow('preserve the extracted function fragments');
                    failures++;
                    if (retry)
                      extracted.installMethod({
                        factory,
                        declaration: path.context.code.template`var ${factory}=${extracted.code};`,
                      });
                  }),
                ],
              }),
            ],
          },
        ],
      }),
    );
    expect(selected).toBe(1);
    expect(failures).toBe(1);
    expect(result.status).toBe('complete');
    if (result.status !== 'complete') throw new Error('unexpected bailout');
    if (!retry) expect(result.code).toBe(source);
    expect(new Function(`${result.code};return [new C().run(),C.name];`)()).toEqual([42, 'C']);
  });
}

for (const retry of [false, true]) {
  test(`failed owner installation rejects stale factory before changing source (retry=${retry})`, () => {
    let foreign: import('../../index').Code | undefined;
    transform(
      'const f=()=>{return 1};',
      'previous.js',
      defineNativePipeline({
        phases: [
          {
            name: 'previous',
            plugins: [
              defineNativePlugin({
                name: 'previous',
                visitors: [
                  defineVisitor(
                    'ArrowFunctionExpression',
                    { extraction: true, scope: true },
                    path => {
                      foreign = path.planFunctionExtraction().emit({
                        mode: 'environment',
                        environment: { parameter: path.scope.generateUid('env') },
                      }).code;
                    },
                  ),
                ],
              }),
            ],
          },
        ],
      }),
    );
    expect(foreign).toBeDefined();
    const source =
      'const Reflect={};const C=class{#action(){return 42}run(){return this.#action()}};';
    let extracted: import('../../index').EnvironmentExtractedFunction | undefined;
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
                  defineVisitor('Function', { extraction: true, scope: true }, path => {
                    if (path.sourceText().includes('return 42'))
                      extracted = path.planFunctionExtraction().emit({
                        mode: 'environment',
                        environment: { parameter: path.scope.generateUid('env') },
                      });
                  }),
                  defineVisitor(
                    'Class',
                    { extraction: true, scope: true },
                    {
                      exit: path => {
                        expect(extracted).toBeDefined();
                        const factory = path.scope.generateUid('factory');
                        const declaration = path.context.code
                          .template`var ${factory}=${extracted!.code};`;
                        expect(() =>
                          path.installMethods({
                            methods: [{ extracted: extracted!, factory: foreign!, declaration }],
                          }),
                        ).toThrow();
                        failures++;
                        if (retry)
                          path.installMethods({
                            methods: [{ extracted: extracted!, factory, declaration }],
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
    expect(failures).toBe(1);
    expect(result.status).toBe('complete');
    if (result.status !== 'complete') throw new Error('unexpected bailout');
    if (!retry) expect(result.code).toBe(source);
    expect(new Function(`${result.code};return [new C().run(),C.name];`)()).toEqual([42, 'C']);
  });
}

for (const ownerLevel of [false, true]) {
  test(`private installation preserves an intrinsic-named anonymous class (ownerLevel=${ownerLevel})`, () => {
    let extracted: import('../../index').EnvironmentExtractedFunction | undefined;
    let visits = 0;
    const result = transform(
      'const output=[];const Reflect=class{#action(){return 42}run(){return this.#action()}};output.push(Reflect.name,new Reflect().run());',
      'names.js',
      defineNativePipeline({
        phases: [
          {
            name: 'install',
            plugins: [
              defineNativePlugin({
                name: 'install',
                visitors: [
                  defineVisitor('Function', { extraction: true, scope: true }, path => {
                    if (!path.sourceText().includes('return 42')) return;
                    visits++;
                    extracted = path.planFunctionExtraction().emit({
                      mode: 'environment',
                      environment: { parameter: path.scope.generateUid('env') },
                    });
                    if (!ownerLevel) {
                      const factory = path.scope.generateUid('factory');
                      extracted.installMethod({
                        factory,
                        declaration: path.context.code.template`var ${factory}=${extracted.code};`,
                      });
                    }
                  }),
                  defineVisitor(
                    'Class',
                    { extraction: true, scope: true },
                    {
                      exit: path => {
                        if (!ownerLevel) return;
                        const factory = path.scope.generateUid('factory');
                        path.installMethods({
                          methods: [
                            {
                              extracted: extracted!,
                              factory,
                              declaration: path.context.code
                                .template`var ${factory}=${extracted!.code};`,
                            },
                          ],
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
    expect(visits).toBe(1);
    expect(result.status).toBe('complete');
    if (result.status !== 'complete') throw new Error('unexpected bailout');
    expect(new Function(`${result.code};return output;`)()).toEqual(['Reflect', 42]);
  });
}
