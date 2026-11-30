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

test('declaration query follows binding patterns and excludes initializer/body bindings', () => {
  const names: string[][] = [];
  scan(
    'export const { a, b: [c, ...d], e = function hidden(p) { const inner = p; } } = obj, f = class Hidden {}; export namespace N { export const nested = 1; }',
    defineNativePlugin({
      name: 'declared',
      contract: { queries: [{ bindings: [{}] }] },
      visitors: [
        defineVisitor(
          'ExportNamedDeclaration',
          { children: { declaration: { route: 'Declaration' } } },
          path => {
            const declaration = path.getChild('declaration', { filter: true });
            if (declaration)
              names.push(
                path.context
                  .query({ bindings: [{ declarationId: declaration.id }] })
                  .bindings.map(binding => binding.name),
              );
          },
        ),
      ],
    }),
  );
  expect(names).toEqual([['a', 'c', 'd', 'e', 'f'], ['N'], ['nested']]);
});

test('declaration queries reject wrappers and stale IDs consistently', () => {
  const names: string[][] = [];
  scan(
    'export const a = 1; export function f(){} export class K {}',
    defineNativePlugin({
      name: 'declaration-ids',
      contract: { queries: [{ bindings: [{}] }] },
      visitors: [
        defineVisitor(
          'ExportNamedDeclaration',
          { children: { declaration: { route: 'Declaration' } } },
          path => {
            const declaration = path.getChild('declaration', { filter: true })!;
            names.push(
              path.context
                .query({ bindings: [{ declarationId: declaration.id }] })
                .bindings.map(binding => binding.name),
            );
            expect(() => path.context.query({ bindings: [{ declarationId: path.id }] })).toThrow(
              'cannot own',
            );
            expect(() => path.context.query({ bindings: [{ declarationId: 999999 }] })).toThrow(
              'unknown declaration node',
            );
          },
        ),
      ],
    }),
  );
  expect(names).toEqual([['a'], ['f'], ['K']]);
});

test('declaration binding queries combine native reference filters with symbol selectors', () => {
  let visits = 0;
  scan(
    'let x = 1; x++; consume(x);',
    defineNativePlugin({
      name: 'declaration-reference-filters',
      contract: { queries: [{ bindings: [{}] }] },
      visitors: [
        defineVisitor('VariableDeclaration', {}, path => {
          visits++;
          const query = (filters: {
            reads?: boolean;
            writes?: boolean;
            name?: string;
            scopeId?: number;
          }) => path.context.query({ bindings: [{ declarationId: path.id, ...filters }] }).bindings;
          expect(query({})[0]!.references).toHaveLength(2);
          expect(query({ reads: true })[0]!.references).toHaveLength(2);
          expect(query({ writes: true })[0]!.references).toHaveLength(1);
          expect(query({ reads: true, writes: true })[0]!.references).toHaveLength(1);
          const scopeId = query({})[0]!.scopeId;
          expect(query({ name: 'x', scopeId })).toHaveLength(1);
          expect(query({ name: 'other' })).toEqual([]);
          expect(query({ scopeId: scopeId + 999 })).toEqual([]);
        }),
      ],
    }),
  );
  expect(visits).toBe(1);
});
