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

test('child routes filter single and list children rather than returning out-of-route nodes', () => {
  const children: (string | null)[] = [];
  scan(
    'export default interface A {} const a = 1, b = () => 2;',
    defineNativePlugin({
      name: 'filtered',
      visitors: [
        defineVisitor(
          'ExportDefaultDeclaration',
          { children: { declaration: { route: 'Function|Expression' } } },
          path => children.push(path.getChild('declaration', { filter: true })?.type ?? null),
        ),
        defineVisitor(
          'VariableDeclaration',
          {
            children: {
              declarations: {
                route: 'VariableDeclarator',
                children: { init: { route: 'ArrowFunctionExpression' } },
              },
            },
          },
          path => {
            children.push(
              ...path
                .getChildList('declarations', { filter: true })
                .map(child => child.getChild('init', { filter: true })?.type ?? null),
            );
          },
        ),
        defineVisitor('Program', { children: { body: { route: 'VariableDeclaration' } } }, path =>
          expect(path.getChildList('body', { filter: true }).map(child => child.type)).toEqual([
            'VariableDeclaration',
          ]),
        ),
      ],
    }),
  );
  expect(children).toEqual([null, null, 'ArrowFunctionExpression']);
});

test('ancestor children preserve their declared routes and compatible cached paths', () => {
  let visits = 0;
  scan(
    'const a = f(1);',
    defineNativePlugin({
      name: 'ancestor-children',
      visitors: [
        defineVisitor(
          'NumericLiteral',
          {
            ancestry: {
              mode: 'findParent',
              routes: {
                VariableDeclaration: {
                  children: { declarations: { route: 'VariableDeclarator' } },
                },
                VariableDeclarator: { children: { init: { route: 'Expression' } } },
                CallExpression: { children: { callee: { route: 'Expression' } } },
              },
            },
          },
          path => {
            visits++;
            const declaration = path.findParent(parent => parent.type === 'VariableDeclarator')!;
            const statement = path.findParent(parent => parent.type === 'VariableDeclaration')!;
            const fromChild = statement.getChildList('declarations', { filter: true })[0];
            expect(fromChild).toBe(declaration);
            expect(
              fromChild.getChild('init', { filter: true })?.getChild('callee', { filter: true })
                ?.type,
            ).toBe('Identifier');
          },
        ),
      ],
    }),
  );
  expect(visits).toBe(1);
});

test('binding paths retain nested child contracts reached through scope lookup', () => {
  let visits = 0;
  scan(
    'const a = g(h(1));',
    defineNativePlugin({
      name: 'binding-children',
      visitors: [
        defineVisitor(
          'VariableDeclarator',
          {
            scope: true,
            children: {
              init: { route: 'CallExpression', children: { arguments: { route: 'Expression' } } },
            },
          },
          path => {
            visits++;
            const direct = path
              .getChild('init', { filter: true })!
              .getChildList('arguments', { filter: true })
              .map(child => child.type);
            const fromBinding = path.scope
              .getBinding('a')!
              .path!.getChild('init', { filter: true })!
              .getChildList('arguments', { filter: true })
              .map(child => child.type);
            expect(fromBinding).toEqual(direct);
            expect(fromBinding).toEqual(['CallExpression']);
          },
        ),
      ],
    }),
  );
  expect(visits).toBe(1);
});

test('overlapping alias ancestry routes union their child demands explicitly', () => {
  let visits = 0;
  scan(
    'call(1, id, ...spread);',
    defineNativePlugin({
      name: 'ancestor-union',
      visitors: [
        defineVisitor(
          'NumericLiteral',
          {
            ancestry: {
              mode: 'findParent',
              routes: {
                CallExpression: { children: { arguments: { route: 'SpreadElement' } } },
                Expression: { children: { arguments: { route: 'Identifier' } } },
              },
            },
          },
          path => {
            visits++;
            const parent = path.findParent(parent => parent.type === 'CallExpression')!;
            expect(
              parent.getChildList('arguments', { filter: true }).map(child => child.type),
            ).toEqual(['Identifier', 'SpreadElement']);
          },
        ),
      ],
    }),
  );
  expect(visits).toBe(1);
});

test('repeated child node types keep the contract of their exact route', () => {
  let checked = 0;
  scan(
    'a * b + c * d;',
    defineNativePlugin({
      name: 'nested-contract-routes',
      visitors: [
        defineVisitor(
          'BinaryExpression',
          {
            children: {
              left: {
                route: 'BinaryExpression',
                children: { left: { route: 'StringLiteral' } },
              },
              right: {
                route: 'BinaryExpression',
                children: { left: { route: 'Identifier' } },
              },
            },
          },
          path => {
            const left = path.getChild('left', { filter: true });
            const right = path.getChild('right', { filter: true });
            if (path.sourceText() !== 'a * b + c * d') return;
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
