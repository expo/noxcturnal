import { expect, test } from 'vitest';
import {
  defineNativePipeline,
  defineNativePlugin,
  defineVisitor,
  transform,
  type NativePlugin,
  type NativeBinding,
} from '../../index';

function scan(source: string, plugin: NativePlugin<any, any>) {
  return transform(
    source,
    'actions.ts',
    defineNativePipeline({ phases: [{ name: 'scan', plugins: [plugin] }] }),
  );
}

test.each([false, true])(
  'scope bindings retain declarations without a dummy query (explicit=%s)',
  explicit => {
    const seen: Record<string, NativeBinding> = {};
    const owners: Record<string, string | undefined> = {};
    scan(
      'declare function ambientFn(): void; type T = 1; interface I {} enum E { V } namespace N { export const x = 1; } export { ambientFn, T, I, E, N, X }; import type { X } from "m";',
      defineNativePlugin({
        name: 'bindings',
        contract: explicit ? { queries: [{ bindings: [{}] }] } : {},
        visitors: [
          defineVisitor('ExportNamedDeclaration', { scope: true }, path => {
            for (const name of ['ambientFn', 'T', 'I', 'E', 'N', 'X']) {
              seen[name] = path.scope.getBinding(name)!;
              owners[name] = seen[name].path?.type;
            }
          }),
        ],
      }),
    );
    expect(owners).toEqual({
      ambientFn: 'Function',
      T: 'TSTypeAliasDeclaration',
      I: 'TSInterfaceDeclaration',
      E: 'TSEnumDeclaration',
      N: 'TSModuleDeclaration',
      X: 'ImportSpecifier',
    });
    expect(seen.ambientFn.declaration?.type).toBe('Identifier');
    expect(seen.ambientFn.ambient).toBe(true);
    expect(seen.T.spaces).toEqual(['type']);
    expect(seen.E.spaces).toEqual(['value', 'type', 'namespace']);
    expect(seen.X.importKind).toBe('type');
    expect(seen.X.spaces).not.toContain('value');
  },
);

test('effective import kind is independent of declaration order and specifier syntax', () => {
  const facts: [string, string | null, string | undefined][] = [];
  scan(
    'export { A, B, C, D, ns }; import type { A } from "a"; import { type B, C } from "b"; import type D from "d"; import * as ns from "n";',
    defineNativePlugin({
      name: 'imports',
      visitors: [
        defineVisitor('ExportNamedDeclaration', { scope: true }, path => {
          for (const name of ['A', 'B', 'C', 'D', 'ns']) {
            const binding = path.scope.getBinding(name)!;
            facts.push([name, binding.importKind, binding.path?.type]);
          }
        }),
      ],
    }),
  );
  expect(facts).toEqual([
    ['A', 'type', 'ImportSpecifier'],
    ['B', 'type', 'ImportSpecifier'],
    ['C', 'value', 'ImportSpecifier'],
    ['D', 'type', 'ImportDefaultSpecifier'],
    ['ns', 'value', 'ImportNamespaceSpecifier'],
  ]);
});

test('merged bindings retain each identifier and ambient status reflects all declarations', () => {
  const names: string[] = [];
  scan(
    'declare namespace N {} namespace N { export const x = 1; } interface C {} class C {} export { N, C };',
    defineNativePlugin({
      name: 'merged',
      contract: { queries: [{ bindings: [{}] }] },
      visitors: [
        defineVisitor('ExportNamedDeclaration', { scope: true }, path => {
          if (path.scope.id !== path.scope.getProgramParent().id) return;
          const namespace = path.scope.getBinding('N')!;
          expect(namespace.declarations).toHaveLength(2);
          expect(namespace.ambient).toBe(false);
          const merged = path.scope.getBinding('C')!;
          expect(merged.declarations).toHaveLength(2);
          expect(merged.spaces).toContain('value');
          for (const declaration of namespace.declarations)
            names.push(path.context.source.slice(declaration.start, declaration.end));
        }),
      ],
    }),
  );
  expect(names).toEqual(['N', 'N']);
});

test('type parameters and type-only import-equals have accurate owners and symbol spaces', () => {
  const owners: string[] = [];
  scan(
    'import type Foo = require("m"); import Bar = require("m"); import { C } from "m"; import * as ns from "m"; function g<T>(a:T){ return a; } class K {} enum E {}',
    defineNativePlugin({
      name: 'binding-kinds',
      visitors: [
        defineVisitor('Program', { scope: true }, path => {
          for (const [name, kind, spaces] of [
            ['Foo', 'type', ['type']],
            ['Bar', 'value', ['value']],
            ['C', 'value', ['value']],
            ['ns', 'value', ['value']],
            ['K', null, ['value', 'type']],
            ['E', null, ['value', 'type', 'namespace']],
          ] as const) {
            const binding = path.scope.getBinding(name)!;
            expect(binding.importKind).toBe(kind);
            expect(binding.spaces).toEqual(spaces);
            if (name === 'Foo') owners.push(binding.path!.type);
          }
        }),
        defineVisitor('Function', { scope: true }, path => {
          owners.push(path.scope.getBinding('T')!.path!.type);
        }),
      ],
    }),
  );
  expect(owners).toEqual(['TSImportEqualsDeclaration', 'TSTypeParameter']);
});

test('global augmentations keep their bindings in the augmentation scope', () => {
  let globals = 0;
  scan(
    'export {}; declare global { var g1: number; }',
    defineNativePlugin({
      name: 'global-augmentation',
      visitors: [
        defineVisitor('Program', { scope: true }, path =>
          expect(path.scope.getBinding('g1')).toBeNull(),
        ),
        defineVisitor('VariableDeclaration', { scope: true }, path => {
          globals++;
          const binding = path.scope.getBinding('g1')!;
          expect(binding.name).toBe('g1');
          expect(binding.ambient).toBe(true);
        }),
      ],
    }),
  );
  expect(globals).toBe(1);
});

test('binding-only queries retain ambient declaration facts', () => {
  const facts: unknown[] = [];
  scan(
    'declare const ambient: number; const live = 1;',
    defineNativePlugin({
      name: 'ambient-query',
      contract: { queries: [{ bindings: [{}] }] },
      post(context) {
        for (const name of ['ambient', 'live']) {
          const binding = context.query({ bindings: [{ name }] }).bindings[0]!;
          facts.push([binding.name, binding.ambient, binding.spaces]);
        }
      },
    }),
  );
  expect(facts).toEqual([
    ['ambient', true, ['value']],
    ['live', false, ['value']],
  ]);
});
