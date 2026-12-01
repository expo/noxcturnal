import { expect, test } from 'vitest';
import { defineNativePipeline, defineNativePlugin, defineVisitor, transform } from '../../index';

test.each(['snapshot', 'environment'] as const)(
  'extraction inherits module output strictness without an IIFE (%s)',
  mode => {
    let visits = 0;
    const extract = defineNativePlugin({
      name: 'strict-extraction',
      visitors: [
        defineVisitor('FunctionExpression', { extraction: true }, path => {
          visits++;
          const plan = path.planFunctionExtraction();
          const product =
            mode === 'snapshot'
              ? plan.emit()
              : plan.emit({ mode: 'environment', environment: { parameter: 'env' } });
          product.hoist({
            declaration: path.context.code.template`var ACTION = ${product.code};`,
            replacement: mode === 'snapshot' ? 'ACTION' : 'ACTION([])',
          });
        }),
      ],
    });
    const erase = defineNativePlugin({
      name: 'erase-and-wrap',
      visitors: [
        defineVisitor(
          'ExportNamedDeclaration',
          { children: { declaration: { route: 'Declaration' } } },
          path => {
            path.replaceWith(path.getChild('declaration', { filter: true })!.getSource());
          },
        ),
      ],
      post(context) {
        context.editor.prepend('capture(function(){\n');
        context.editor.append('\nreturn f;});');
      },
    });
    const result = transform(
      'export function f(){return function(){return this;};}',
      'strict.js',
      defineNativePipeline({ phases: [{ name: 'extract', plugins: [extract, erase] }] }),
    );
    expect(result.status).toBe('complete');
    if (result.status !== 'complete') throw new Error(result.status);
    expect(visits).toBe(1);
    expect(result.code.match(/use strict/g)).toHaveLength(1);
    expect(result.code).not.toContain('(function(){"use strict";return');
    let f: (() => () => unknown) | undefined;
    Function(
      'capture',
      result.code,
    )((factory: () => () => () => unknown) => {
      f = factory();
    });
    expect(f!()()).toBeUndefined();
  },
);

test.each(['"use strict"; ', 'export '])('omits redundant extraction wrappers under %s', prefix => {
  let visited = 0;
  const plugin = defineNativePlugin({
    name: 'extract',
    visitors: [
      defineVisitor('FunctionExpression', { extraction: true }, path => {
        visited++;
        const extracted = path.extractFunction();
        // Plain text snapshots remain strict even if consumed outside this output body.
        expect(
          extracted.code.parts.some(
            part => typeof part !== 'string' && 'code' in part && part.code.includes('use strict'),
          ),
        ).toBe(true);
        extracted.hoist({
          declaration: path.context.code.template`var ACTION=${extracted.code};`,
          replacement: 'ACTION',
        });
      }),
    ],
  });
  const result = transform(
    `${prefix}var action=function(){return this;};`,
    'module.js',
    defineNativePipeline({
      phases: [
        { name: 'read', plugins: [defineNativePlugin({ name: 'read', editEffect: 'none' })] },
        { name: 'extract', plugins: [plugin] },
      ],
    }),
  );
  expect(result.status).toBe('complete');
  if (result.status !== 'complete') throw new Error(result.status);
  expect(visited).toBe(1);
  expect(result.code.match(/use strict/g)).toHaveLength(1);
  expect(result.code).not.toContain('(function(){"use strict";return');
});
