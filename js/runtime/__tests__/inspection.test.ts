import { expect, test } from 'vitest';
import {
  defineNativePipeline,
  defineNativePlugin,
  defineVisitor,
  transform,
  type NativePlugin,
} from '../../index';

function scan(source: string, plugin: NativePlugin<any, any>) {
  return transform(
    source,
    'actions.ts',
    defineNativePipeline({ phases: [{ name: 'scan', plugins: [plugin] }] }),
  );
}

test('inspection retains explicitly requested fields without a visitor for the target', () => {
  let visits = 0;
  scan(
    'import type { X } from "m"; export { X };',
    defineNativePlugin({
      name: 'inspection',
      contract: { inspection: { ImportDeclaration: ['importKind'] } },
      visitors: [
        defineVisitor('ImportSpecifier', { ancestry: { mode: 'parent' } }, path => {
          visits++;
          const nodeId = path.parent!.id;
          expect(path.context.inspect([{ nodeId, fields: ['importKind'] }])[0]).toMatchObject({
            type: 'ImportDeclaration',
            importKind: 'type',
          });
          expect(() => path.context.inspect([{ nodeId, fields: ['source'] }])).toThrow(
            'undeclared inspection field source',
          );
        }),
      ],
    }),
  );
  expect(visits).toBe(1);
});

test('inspection permissions cannot come from a sibling plugin', () => {
  const provider = defineNativePlugin({
    name: 'provider',
    contract: { inspection: { ImportDeclaration: ['source'] } },
  });
  const consumer = defineNativePlugin({
    name: 'consumer',
    visitors: [
      defineVisitor('ImportDeclaration', {}, path => {
        expect(() => path.context.inspect([{ nodeId: path.id, fields: ['source'] }])).toThrow(
          'consumer: undeclared inspection field source',
        );
      }),
    ],
  });
  expect(
    transform(
      'import "m";',
      'input.js',
      defineNativePipeline({ phases: [{ name: 'scan', plugins: [provider, consumer] }] }),
    ).status,
  ).toBe('complete');
});

test('snapshot cannot use fields retained only by a sibling plugin, even when cached', () => {
  let visits = 0;
  const provider = defineNativePlugin({
    name: 'provider',
    contract: { inspection: { ImportDeclaration: ['source'] } },
  });
  const consumer = defineNativePlugin({
    name: 'consumer',
    visitors: [
      defineVisitor('ImportDeclaration', {}, path => {
        visits++;
        expect(path.snapshot()).not.toHaveProperty('source');
        expect(() => path.snapshot({ fields: ['source'] })).toThrow(
          'undeclared inspection field source',
        );
      }),
    ],
  });
  expect(
    transform(
      'import "m";',
      'input.js',
      defineNativePipeline({ phases: [{ name: 'scan', plugins: [provider, consumer] }] }),
    ).status,
  ).toBe('complete');
  expect(visits).toBe(1);
});

test('inspection of the current routed node works without retaining a native index', () => {
  let visits = 0;
  scan(
    'const a = 1; export { a };',
    defineNativePlugin({
      name: 'own-fields',
      visitors: [
        defineVisitor('ExportSpecifier', { fields: ['local'] }, path => {
          visits++;
          expect(path.context.inspect([{ nodeId: path.id, fields: ['local'] }])[0].local).toBe('a');
          const identity = path.context.inspect([{ nodeId: path.id, fields: [] }])[0];
          expect(identity).toMatchObject({ id: path.id, type: 'ExportSpecifier' });
          expect(identity).not.toHaveProperty('local');
        }),
      ],
    }),
  );
  expect(visits).toBe(1);
});
