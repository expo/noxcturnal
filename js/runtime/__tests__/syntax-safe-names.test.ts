import { expect, test } from 'vitest';
import {
  defineNativePipeline,
  defineNativePlugin,
  defineVisitor,
  transform,
  isBindingIdentifier,
  isIdentifierName,
  type NativePlugin,
} from '../../index';

function scan(source: string, plugin: NativePlugin<any, any>) {
  return transform(
    source,
    'actions.ts',
    defineNativePipeline({ phases: [{ name: 'scan', plugins: [plugin] }] }),
  );
}

test('export names preserve syntax kind and print valid module names independently of bindings', () => {
  const kinds: string[] = [];
  scan(
    'const a = 1; export { a as "a-b", a as b, a as "b", a as default };',
    defineNativePlugin({
      name: 'export-names',
      visitors: [
        defineVisitor(
          'ExportSpecifier',
          { fields: ['localKind', 'exportedKind', 'exported'] },
          path => {
            kinds.push(path.node.exportedKind);
            expect(
              path.context.code.moduleExportName(path.node.exported, path.node.exportedKind).code,
            ).toBe(
              path.node.exportedKind === 'string'
                ? JSON.stringify(path.node.exported)
                : path.node.exported,
            );
          },
        ),
      ],
    }),
  );
  expect(kinds).toEqual(['string', 'identifier', 'string', 'identifier']);
  scan(
    '0;',
    defineNativePlugin({
      name: 'module-name-validation',
      pre(context) {
        expect(context.code.moduleExportName('a\"b\n').code).toBe(JSON.stringify('a\"b\n'));
        expect(() => context.code.moduleExportName('\ud800')).toThrow();
      },
    }),
  );
  expect(isIdentifierName('default')).toBe(true);
  expect(isIdentifierName('a-b')).toBe(false);
  expect(isBindingIdentifier('default')).toBe(false);
  for (const name of ['π', '变量', '𐐀', '$x']) expect(isBindingIdentifier(name)).toBe(true);
  expect(isBindingIdentifier('arguments')).toBe(false);
  expect(isBindingIdentifier('arguments', { sourceType: 'script' })).toBe(true);
  expect(isBindingIdentifier('await', { sourceType: 'script' })).toBe(true);
  expect(isBindingIdentifier('await', { sourceType: 'script', async: true })).toBe(false);
  expect(isBindingIdentifier('yield', { sourceType: 'script', generator: true })).toBe(false);
});

test('binding identifier validation distinguishes parameter and lexical declarations', () => {
  expect(isBindingIdentifier('let', { sourceType: 'script', kind: 'parameter' })).toBe(true);
  expect(isBindingIdentifier('let', { sourceType: 'script', kind: 'var' })).toBe(true);
  expect(isBindingIdentifier('let', { sourceType: 'script', kind: 'let' })).toBe(false);
  expect(isBindingIdentifier('let', { sourceType: 'script', kind: 'const' })).toBe(false);
});
