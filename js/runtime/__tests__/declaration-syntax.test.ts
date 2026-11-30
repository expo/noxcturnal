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

test('parenthesis and namespace children expose parsed identifiers and string module names', () => {
  const names: string[] = [];
  scan(
    'import * as ns from "m"; export default ((/* comment */ ns)); namespace N {} declare module "m" {}',
    defineNativePlugin({
      name: 'roles',
      visitors: [
        defineVisitor(
          'ParenthesizedExpression',
          { children: { expression: { route: 'Expression', fields: ['name'] } } },
          path => {
            const child = path.getChild('expression', { filter: true });
            if (child?.node.type === 'Identifier') names.push(String(child.node.name));
          },
        ),
        defineVisitor(
          'TSModuleDeclaration',
          { children: { id: { route: 'Identifier|StringLiteral', fields: ['name', 'value'] } } },
          path => {
            const id = path.getChild('id', { filter: true })!;
            names.push(String(id.node.type === 'Identifier' ? id.node.name : id.node.value));
          },
        ),
      ],
    }),
  );
  expect(names).toEqual(['ns', 'N', 'm']);
});

test('declare modifier distinguishes ambient functions from overload signatures', () => {
  const declarations: [string, boolean][] = [];
  scan(
    'declare const a: number; declare class C {} declare enum E {} declare namespace N {} declare interface I {} declare type T = number; declare function f(): void; function g(): void; function g() {}',
    defineNativePlugin({
      name: 'modifiers',
      visitors: [
        defineVisitor(
          'VariableDeclaration|Class|TSEnumDeclaration|TSModuleDeclaration|TSInterfaceDeclaration|TSTypeAliasDeclaration|Function',
          { fields: ['declare'] },
          path => {
            declarations.push([path.node.type, path.node.declare!]);
          },
        ),
      ],
    }),
  );
  expect(declarations).toEqual([
    ['VariableDeclaration', true],
    ['Class', true],
    ['TSEnumDeclaration', true],
    ['TSModuleDeclaration', true],
    ['TSInterfaceDeclaration', true],
    ['TSTypeAliasDeclaration', true],
    ['Function', true],
    ['Function', false],
    ['Function', false],
  ]);
});

test('repeated child node types keep the contract of their exact route', () => {
  let checked = 0;
  scan(
    '(a + b) + (c + d);',
    defineNativePlugin({
      name: 'nested-contract-routes',
      visitors: [
        defineVisitor(
          'BinaryExpression',
          {
            children: {
              left: {
                route: 'ParenthesizedExpression',
                children: {
                  expression: {
                    route: 'BinaryExpression',
                    children: { left: { route: 'StringLiteral' } },
                  },
                },
              },
              right: {
                route: 'ParenthesizedExpression',
                children: {
                  expression: {
                    route: 'BinaryExpression',
                    children: { left: { route: 'Identifier' } },
                  },
                },
              },
            },
          },
          path => {
            const left = path
              .getChild('left', { filter: true })
              ?.getChild('expression', { filter: true });
            const right = path
              .getChild('right', { filter: true })
              ?.getChild('expression', { filter: true });
            if (path.sourceText() !== '(a + b) + (c + d)') return;
            checked++;
            expect(left).not.toBeNull();
            expect(right).not.toBeNull();
            expect(left!.getChild('left', { filter: true })).toBeNull();
            expect(right!.getChild('left', { filter: true })?.type).toBe('Identifier');
            const unchecked = left as unknown as { getChild(role: string): unknown };
            expect(() => unchecked.getChild('right')).toThrow(
              'undeclared child role BinaryExpression.right',
            );
          },
        ),
      ],
    }),
  );
  expect(checked).toBe(1);
});
