import { expect, test } from 'vitest';

import { defineNativePipeline, defineNativePlugin, defineVisitor, transform } from '../../index';

test.each([false, true])(
  'ancestry survives an earlier read-only phase (scope lookup: %s)',
  lookup => {
    const observer = defineNativePlugin({
      name: 'assignment-observer',
      visitors: [
        defineVisitor(
          'AssignmentExpression',
          {
            scope: true,
            children: { left: { route: 'StaticMemberExpression', fields: ['memberPath'] } },
          },
          path => {
            // @ts-expect-error An earlier route still has no ancestry capability.
            expect(() => path.parentPath).toThrow('undeclared ancestry access');
            if (lookup) path.scope.hasBinding('module');
          },
        ),
      ],
    });
    const chains: string[][] = [];
    const reader = defineNativePlugin({
      name: 'ancestry-reader',
      visitors: [
        defineVisitor(
          'CallExpression',
          {
            ancestry: {
              mode: 'findParent',
              routes: {
                Statement: {},
                TryStatement: { children: { block: { route: 'BlockStatement' } } },
              },
            },
          },
          path => {
            const chain: string[] = [];
            for (let parent = path.parentPath; parent; parent = parent.parentPath)
              chain.push(parent.type);
            chains.push(chain);
          },
        ),
      ],
    });
    const result = transform(
      "try { module.exports = require('a'); } catch {}",
      'fixture.js',
      defineNativePipeline({
        phases: [
          { name: 'observe', plugins: [observer] },
          { name: 'read', plugins: [reader] },
        ],
      }),
    );
    expect(result.status).toBe('complete');
    expect(chains).toEqual([
      ['AssignmentExpression', 'ExpressionStatement', 'BlockStatement', 'TryStatement', 'Program'],
    ]);
  },
);
