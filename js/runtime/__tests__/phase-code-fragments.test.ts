import { expect, test } from 'vitest';
import {
  defineNativePipeline,
  defineNativePlugin,
  defineVisitor,
  transform,
  type NativeBinding,
  type BindingReferenceFragment,
  type SourceFragment,
} from '../../index';
import { bindingIdentity } from '../path';

const run = (source: string, plugin: Parameters<typeof defineNativePlugin>[0]) =>
  transform(
    source,
    'fragments.js',
    defineNativePipeline({
      phases: [{ name: 'fragments', plugins: [defineNativePlugin(plugin)] }],
    }),
  );

test('source fragments validate UTF-16 boundaries and compose with relocation', () => {
  let saved: SourceFragment | undefined;
  const source = 'const x = "😀";\nuse(x);';
  const result = run(source, {
    name: 'fragment',
    visitors: [
      defineVisitor('Program', {}, path => {
        saved = path.context.sourceFragment(0, source.indexOf(';') + 1);
        for (const [start, end] of [
          [-1, 2],
          [0, source.length + 1],
          [1.5, 2],
          [3, 2],
        ])
          expect(() => path.context.sourceFragment(start, end)).toThrow('invalid source fragment');
        const pair = source.indexOf('😀');
        expect(() => path.context.sourceFragment(pair, pair + 1)).toThrow('surrogate pair');
        expect(() => String(saved)).toThrow('carries provenance');
      }),
      defineVisitor('ExpressionStatement', {}, path => path.moveTo(0)),
    ],
  });
  expect(saved?.text()).toBe('const x = "😀";');
  expect(result.status).toBe('complete');
  if (result.status === 'complete')
    expect(result.code.indexOf('use(x)')).toBeLessThan(result.code.indexOf('const x'));
});

test('deferred references follow later renames in replacements and native output roots', () => {
  const result = run('const value = 1; consume(value); 0;', {
    name: 'rename-reference',
    visitors: [
      defineVisitor(
        'Program',
        {
          scope: true,
          children: {
            body: {
              route: 'ExpressionStatement',
              children: { expression: { route: 'NumericLiteral' } },
            },
          },
        },
        path => {
          const binding = path.scope.getBinding('value')!;
          const reference = binding.reference!;
          expect(reference.text()).toBe('value');
          path.context.appendToProgram(path.context.code.template`consume(${reference});`);
          path
            .getChildList('body', { filter: true })
            .at(-1)!
            .getChild('expression', { filter: true })!
            .replaceWith(reference);
          path.scope.rename('value', 'renamed');
          expect(reference.text()).toBe('renamed');
          expect(() => String(reference)).toThrow('semantic identity');
        },
      ),
    ],
  });
  expect(result.status).toBe('complete');
  if (result.status === 'complete') {
    expect(result.code).toContain('const renamed = 1;');
    expect(result.code).toContain('renamed;');
    expect(result.code.match(/consume\(renamed\)/g)).toHaveLength(2);
  }
});

test('binding provenance is lazy, privately branded, and independent of public properties', () => {
  run('let original = 1; missing(original);', {
    name: 'canonical-binding',
    visitors: [
      defineVisitor('Program', { scope: true }, path => {
        const binding = path.scope.getBinding('original')!;
        Reflect.set(binding, 'name', 'forged');
        Reflect.set(binding, 'scopeId', 999999);
        const identity = bindingIdentity(binding);
        expect(bindingIdentity(binding)).toBe(identity);
        expect(identity.name).toBe('original');
        expect(identity.scopeId).not.toBe(999999);
        expect(binding.scope!.id).toBe(identity.scopeId);
        expect(binding.reference!.text()).toBe('original');
        path.scope.rename('original', 'renamed');
        expect(binding.reference!.text()).toBe('renamed');
        expect(path.scope.getBinding('missing')!.reference).toBeNull();
        expect(() => bindingIdentity({ ...binding } as NativeBinding)).toThrow('native phase');
        expect(() => bindingIdentity(Object.create(Object.getPrototypeOf(binding)))).toThrow(
          'native phase',
        );
      }),
    ],
  });
});

test('foreign and forged references cannot be composed into another transform', () => {
  run('let value = 1;', {
    name: 'owner',
    visitors: [
      defineVisitor('Program', { scope: true }, path => {
        const reference = path.scope.getBinding('value')!.reference!;
        for (const foreign of [
          reference,
          {
            kind: 'binding-reference',
            binding: { scopeId: 0, name: 'value' },
            text: () => 'value',
          } as BindingReferenceFragment,
        ]) {
          expect(() =>
            run('0;', {
              name: 'foreign',
              visitors: [
                defineVisitor('NumericLiteral', {}, target => target.replaceWith(foreign)),
              ],
            }),
          ).toThrow('different phase');
        }
      }),
    ],
  });
});

test('binding handles and references expire after the owning phase', () => {
  let binding: NativeBinding;
  let reference: BindingReferenceFragment;
  transform(
    'let value = 1;',
    'phases.js',
    defineNativePipeline({
      phases: [
        {
          name: 'first',
          plugins: [
            defineNativePlugin({
              name: 'save',
              visitors: [
                defineVisitor('Program', { scope: true }, path => {
                  binding = path.scope.getBinding('value')!;
                  reference = binding.reference!;
                }),
              ],
            }),
          ],
        },
        {
          name: 'second',
          plugins: [
            defineNativePlugin({
              name: 'check',
              visitors: [
                defineVisitor('Program', {}, () => {
                  expect(() => bindingIdentity(binding)).toThrow();
                  expect(() => binding.reference).toThrow();
                  expect(() => reference.text()).toThrow();
                }),
              ],
            }),
          ],
        },
      ],
    }),
  );
});
