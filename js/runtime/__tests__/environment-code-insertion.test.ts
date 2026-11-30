import { expect, test } from 'vitest';
import {
  defineNativePipeline,
  defineNativePlugin,
  defineVisitor,
  transform,
  type Code,
  type ContractPath,
} from '../../index';

test.each(['before', 'after', 'unshift', 'push'] as const)(
  'structured capture cells stay live through %s insertion and later renames',
  operation => {
    let cell: Code | undefined;
    let marker: ContractPath<'VariableDeclaration', {}> | undefined;
    let visits = 0;
    const result = transform(
      `function outer(x){const action=()=>{return x};const marker=0;${operation === 'push' ? '' : 'return [action(),cell.value];'}}`,
      'insert.js',
      defineNativePipeline({
        phases: [
          {
            name: 'insert',
            plugins: [
              defineNativePlugin({
                name: 'insert',
                visitors: [
                  defineVisitor(
                    'ArrowFunctionExpression',
                    { extraction: true, scope: true },
                    path => {
                      cell = path.planFunctionExtraction().environmentCaptures[0]!.cell;
                    },
                  ),
                  defineVisitor('VariableDeclaration', {}, path => {
                    if (path.sourceText() === 'const marker=0;') marker = path;
                  }),
                  defineVisitor(
                    'FunctionDeclaration',
                    {
                      scope: true,
                      children: { body: { route: 'FunctionBody' } },
                    },
                    {
                      exit: path => {
                        expect(cell).toBeDefined();
                        expect(marker).toBeDefined();
                        if (!cell || !marker) throw new Error('missing insertion inputs');
                        visits++;
                        const body = path.getChild('body', { filter: true })!;
                        const code = path.context.code;
                        const declaration = code.template`var cell=${cell};`;
                        const returning = 'return [action(),cell.value];';
                        if (operation === 'push')
                          body.pushContainer('body', code.template`${declaration}${returning}`);
                        else {
                          if (operation === 'before') marker.insertBefore(declaration);
                          if (operation === 'after') marker.insertAfter(declaration);
                          if (operation === 'unshift') body.unshiftContainer('body', declaration);
                        }
                        path.scope.rename('x', 'renamed');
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
    if (result.status !== 'complete') throw new Error('unexpected insertion bailout');
    expect(new Function(`${result.code};return outer(42);`)()).toEqual([42, 42]);
  },
);
