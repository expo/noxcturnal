import { expect, test } from 'vitest';
import {
  defineNativePipeline,
  defineNativePlugin,
  defineVisitor,
  transform,
  type Code,
  type EnvironmentExtractedFunction,
} from '../../index';
import { NativeTransformSession } from '../session';
import {
  codeFactory,
  containsProvenance,
  makePhaseAnchor,
  realizeContent,
  snapshotCopyCode,
} from '../fragments';

function generatedOnly(code: Code): boolean {
  if (typeof code === 'string') return true;
  if ('code' in code) return true;
  return code.kind === 'composite' && code.parts.every(generatedOnly);
}
const products = [
  {
    name: 'source-free factory',
    source: 'void function(){};',
    pick: (value: EnvironmentExtractedFunction) => value.code,
  },
  {
    name: 'empty environment',
    source: 'void function(){};',
    pick: (value: EnvironmentExtractedFunction) => value.environment,
  },
  {
    name: 'environment with helper globals',
    source: 'const owner={method(){return super.read()}};',
    pick: (value: EnvironmentExtractedFunction) =>
      value.instantiate('factory', { homeObject: 'globalThis.owner' }),
  },
];

for (const product of products) {
  test(`${product.name} remains phase-bound without source or binding fragments`, () => {
    let saved: Code | undefined;
    let captures = 0;
    expect(() =>
      transform(
        product.source,
        'product.js',
        defineNativePipeline({
          phases: [
            {
              name: 'capture',
              plugins: [
                defineNativePlugin({
                  name: 'capture',
                  visitors: [
                    defineVisitor('FunctionExpression', { extraction: true, scope: true }, path => {
                      captures++;
                      const plan = path.planFunctionExtraction();
                      expect(plan.environmentCaptures).toHaveLength(0);
                      saved = product.pick(
                        plan.emit({
                          mode: 'environment',
                          environment: { parameter: path.scope.generateUid('environment') },
                        }),
                      );
                      expect(generatedOnly(saved)).toBe(true);
                    }),
                  ],
                }),
              ],
            },
            {
              name: 'reuse',
              plugins: [
                defineNativePlugin({
                  name: 'reuse',
                  visitors: [
                    defineVisitor('Program', {}, path => {
                      expect(saved).toBeDefined();
                      if (saved === undefined) throw new Error('missing extraction product');
                      path.replaceWith(path.context.code.template`${saved}`);
                    }),
                  ],
                }),
              ],
            },
          ],
        }),
      ),
    ).toThrow(/phase-ended|different transform/);
    expect(captures).toBe(1);
  });

  test(`${product.name} rejects a foreign transform before plain-text realization`, () => {
    let saved: Code | undefined;
    transform(
      product.source,
      'first.js',
      defineNativePipeline({
        phases: [
          {
            name: 'capture',
            plugins: [
              defineNativePlugin({
                name: 'capture',
                visitors: [
                  defineVisitor('FunctionExpression', { extraction: true, scope: true }, path => {
                    saved = product.pick(
                      path.planFunctionExtraction().emit({
                        mode: 'environment',
                        environment: { parameter: path.scope.generateUid('environment') },
                      }),
                    );
                  }),
                ],
              }),
            ],
          },
        ],
      }),
    );
    expect(saved).toBeDefined();
    expect(() =>
      transform(
        '0;',
        'second.js',
        defineNativePipeline({
          phases: [
            {
              name: 'foreign',
              plugins: [
                defineNativePlugin({
                  name: 'foreign',
                  visitors: [
                    defineVisitor('Program', {}, path => {
                      if (saved === undefined) throw new Error('missing extraction product');
                      path.replaceWith(saved);
                    }),
                  ],
                }),
              ],
            },
          ],
        }),
      ),
    ).toThrow('different transform');
  });
}

for (const product of products)
  test(`${product.name} rejects a foreign transform while its producing session remains active`, () => {
    let visits = 0;
    transform(
      product.source,
      'active-producer.js',
      defineNativePipeline({
        phases: [
          {
            name: 'producer',
            plugins: [
              defineNativePlugin({
                name: 'producer',
                visitors: [
                  defineVisitor('FunctionExpression', { extraction: true, scope: true }, path => {
                    visits++;
                    const value = product.pick(
                      path.planFunctionExtraction().emit({
                        mode: 'environment',
                        environment: { parameter: path.scope.generateUid('environment') },
                      }),
                    );
                    expect(() =>
                      transform(
                        '0;',
                        'active-consumer.js',
                        defineNativePipeline({
                          phases: [
                            {
                              name: 'consumer',
                              plugins: [
                                defineNativePlugin({
                                  name: 'consumer',
                                  visitors: [
                                    defineVisitor('Program', {}, consumer =>
                                      consumer.replaceWith(value),
                                    ),
                                  ],
                                }),
                              ],
                            },
                          ],
                        }),
                      ),
                    ).toThrow('different transform');
                  }),
                ],
              }),
            ],
          },
        ],
      }),
    );
    expect(visits).toBe(1);
  });

test('plain phase anchors survive templates and validate foreign sessions before reading text', () => {
  const first = new NativeTransformSession('', 'first.js'),
    second = new NativeTransformSession('', 'second.js');
  try {
    const anchor = makePhaseAnchor(first);
    const code = codeFactory.template`${anchor}()=>42`;
    expect(containsProvenance(anchor)).toBe(true);
    expect(containsProvenance(code)).toBe(true);
    expect(realizeContent(first, code).content).toBe('()=>42');
    expect(snapshotCopyCode(first, code).join('')).toBe('()=>42');
    first.beginPhase();
    expect(() => realizeContent(first, code)).toThrow('phase-ended');
    expect(() => snapshotCopyCode(first, code)).toThrow('phase-ended');
    expect(() => realizeContent(second, code)).toThrow('different transform');
    expect(() => snapshotCopyCode(second, code)).toThrow('different transform');
  } finally {
    first.close();
    second.close();
  }
});

test('foreign phase anchors reject a mixed replacement before any gap edit is queued', () => {
  let visits = 0;
  transform(
    'void function(){};',
    'atomic-producer.js',
    defineNativePipeline({
      phases: [
        {
          name: 'producer',
          plugins: [
            defineNativePlugin({
              name: 'producer',
              visitors: [
                defineVisitor('FunctionExpression', { extraction: true, scope: true }, path => {
                  visits++;
                  const product = path.planFunctionExtraction().emit({
                    mode: 'environment',
                    environment: { parameter: path.scope.generateUid('environment') },
                  });
                  let rejection = '';
                  const result = transform(
                    '0;',
                    'atomic-consumer.js',
                    defineNativePipeline({
                      phases: [
                        {
                          name: 'consumer',
                          plugins: [
                            defineNativePlugin({
                              name: 'consumer',
                              visitors: [
                                defineVisitor('Program', {}, consumer => {
                                  try {
                                    consumer.replaceWith(
                                      consumer.context.code
                                        .template`var injected;${consumer.getSource()}${product.code}`,
                                    );
                                  } catch (error) {
                                    rejection = String(error);
                                  }
                                }),
                              ],
                            }),
                          ],
                        },
                      ],
                    }),
                  );
                  expect(rejection).toContain('different transform');
                  expect(result.status).toBe('complete');
                  if (result.status !== 'complete') throw new Error('unexpected bailout');
                  expect(result.code).toBe('0;');
                }),
              ],
            }),
          ],
        },
      ],
    }),
  );
  expect(visits).toBe(1);
});
