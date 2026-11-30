import { expect, test } from 'vitest';
import { defineNativePipeline, defineNativePlugin, defineVisitor, transform } from '../../index';

for (const retained of [false, true]) {
  test(`snapshot selects declared fields and preserves earlier snapshots: retained=${retained}`, () => {
    let visits = 0;
    let saved: Readonly<Record<string, unknown>> | undefined;
    const visitor = defineVisitor(
      'NumericLiteral',
      { scope: retained, fields: ['value'] },
      path => {
        visits++;
        const before = path.snapshot({ fields: [] });
        expect(Object.hasOwn(before, 'value')).toBe(false);
        saved = path.snapshot({ fields: ['value'] });
        expect(saved.value).toBe(3);
        expect(Object.isFrozen(saved)).toBe(true);
        expect(Object.hasOwn(before, 'value')).toBe(false);
        expect(Reflect.get(path.snapshot({ fields: ['value'] }), 'value')).toBe(3);
        expect(Object.hasOwn(path.snapshot({ fields: [] }), 'value')).toBe(false);
      },
    );
    expect(
      transform(
        '3;',
        'input.js',
        defineNativePipeline({
          phases: [
            {
              name: 'scan',
              plugins: [defineNativePlugin({ name: 'snapshot', visitors: [visitor] })],
            },
          ],
        }),
      ).status,
    ).toBe('complete');
    expect(visits).toBe(1);
    expect(saved?.value).toBe(3);
  });

  test(`snapshot rejects unknown fields before enrichment: retained=${retained}`, () => {
    let visits = 0;
    const visitor = defineVisitor('NumericLiteral', { scope: retained }, path => {
      visits++;
      expect(() => path.snapshot({ fields: ['value', 'notAField'] })).toThrow(
        'unknown snapshot field notAField',
      );
      expect(Object.hasOwn(path.snapshot(), 'value')).toBe(false);
      expect(() => path.snapshot({ fields: ['value'] })).toThrow(
        'undeclared inspection field value',
      );
      // Explicit snapshot selection does not widen the typed visitor view.
      // @ts-expect-error value was not declared on this visitor
      void path.node.value;
    });
    expect(
      transform(
        '3;',
        'input.js',
        defineNativePipeline({
          phases: [
            {
              name: 'scan',
              plugins: [defineNativePlugin({ name: 'snapshot', visitors: [visitor] })],
            },
          ],
        }),
      ).status,
    ).toBe('complete');
    expect(visits).toBe(1);
  });
}

test('declared boolean and numeric snapshot fields stay isolated from sibling requirements', () => {
  let visits = 0;
  const result = transform(
    'async function f(a,b){return a}',
    'snapshot.js',
    defineNativePipeline({
      phases: [
        {
          name: 'snapshot',
          plugins: [
            defineNativePlugin({
              name: 'provider',
              visitors: [defineVisitor('Function', { fields: ['name', 'bodyStart'] }, () => {})],
            }),
            defineNativePlugin({
              name: 'consumer',
              visitors: [
                defineVisitor(
                  'Function',
                  { fields: ['async', 'generator', 'parameterCount'] },
                  path => {
                    visits++;
                    expect(
                      path.snapshot({ fields: ['async', 'generator', 'parameterCount'] }),
                    ).toMatchObject({ async: true, generator: false, parameterCount: 2 });
                    expect(() => path.snapshot({ fields: ['bodyStart'] })).toThrow(
                      'undeclared inspection field bodyStart',
                    );
                    expect(() => path.snapshot({ fields: ['name'] })).toThrow(
                      'undeclared inspection field name',
                    );
                    expect(path.snapshot()).not.toHaveProperty('bodyStart');
                    expect(path.snapshot()).not.toHaveProperty('name');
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
});
