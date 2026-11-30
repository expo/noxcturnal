import assert from 'node:assert/strict';
import { test, vi } from 'vitest';
import {
  defineNativePipeline,
  defineNativePlugin,
  defineVisitor,
  pipelineCacheKey,
  transform,
} from '../../index';
import { native } from '../../native/binding';
import { NativeTransformSession } from '../session';

const wrap = (value: string, depth: number): string =>
  '('.repeat(depth) + value + ')'.repeat(depth);

test('memoizes every transparent intermediate per contract and phase without changing raw children', () => {
  const edges = vi.spyOn(NativeTransformSession.prototype, 'child');
  try {
    let transparent = 0,
      raw = 0;
    const names: string[] = [];
    const plugin = defineNativePlugin({
      name: 'memoized-projection',
      visitors: [
        defineVisitor(
          'ParenthesizedExpression',
          {
            children: {
              expression: {
                route: 'Identifier',
                unwrap: ['ParenthesizedExpression'],
                fields: ['name'],
              },
            },
          },
          path => {
            transparent++;
            const final = path.getChild('expression', { filter: true });
            assert.ok(final);
            names.push(final.node.name);
          },
        ),
        defineVisitor(
          'ParenthesizedExpression',
          { children: { expression: { route: 'ParenthesizedExpression|Identifier' } } },
          path => {
            if (path.getChild('expression', { filter: true })?.type === 'ParenthesizedExpression')
              raw++;
          },
        ),
      ],
    });
    const pipeline = defineNativePipeline({ phases: [{ name: 'project', plugins: [plugin] }] });
    for (const [depth, name] of [
      [64, 'first'],
      [128, 'second'],
    ] as const) {
      edges.mockClear();
      transparent = raw = 0;
      names.length = 0;
      const source = `const result=${wrap(name, depth)};`;
      const result = transform(source, 'memoized.js', pipeline);
      assert.equal(result.status, 'complete');
      if (result.status !== 'complete') throw new Error('unexpected bailout');
      assert.equal(result.code, source);
      assert.equal(transparent, depth);
      assert.equal(raw, depth - 1);
      assert.deepEqual(names, Array(depth).fill(name));
      assert.ok(
        edges.mock.calls.length <= depth * 3,
        `${edges.mock.calls.length} edge lookups for ${depth} wrappers`,
      );
    }
  } finally {
    edges.mockRestore();
  }
});

test.each([0, 1, 32])(
  'unwraps %s parentheses to actual Identifier identity and ancestry',
  depth => {
    let visits = 0;
    let innerId: number | undefined;
    let identifierId: number | undefined;
    const source = `export default ${wrap('/* comment */value', depth)};`;
    const plugin = defineNativePlugin({
      name: 'transparent-default',
      visitors: [
        defineVisitor(
          'ExportDefaultDeclaration',
          {
            ancestry: { mode: 'parent' },
            children: {
              declaration: {
                route: 'Identifier',
                unwrap: ['ParenthesizedExpression'],
                fields: ['name'],
              },
            },
          },
          path => {
            visits++;
            const inner = path.getChild('declaration', { filter: true });
            assert.ok(inner);
            assert.equal(inner.type, 'Identifier');
            assert.equal(inner.node.name, 'value');
            assert.equal(inner.sourceText(), 'value');
            innerId = inner.id;
            assert.equal(
              inner.parentPath?.type,
              depth ? 'ParenthesizedExpression' : 'ExportDefaultDeclaration',
            );
            assert.throws(
              // @ts-expect-error Exercise the runtime guard behind the typed capability gate.
              () => inner.getChild('expression', { filter: true }),
              /undeclared child role/,
            );
          },
        ),
        defineVisitor('Identifier', { fields: ['name'] }, path => {
          if (path.node.name === 'value') identifierId = path.id;
        }),
      ],
    });
    const result = transform(
      source,
      'input.js',
      defineNativePipeline({ phases: [{ name: 'unwrap', plugins: [plugin] }] }),
    );
    assert.equal(result.status, 'complete');
    if (result.status !== 'complete') throw new Error('unexpected bailout');
    assert.equal(result.code, '"use strict";\n' + source);
    const baseline = transform(
      source,
      'input.js',
      defineNativePipeline({
        phases: [
          {
            name: 'noop',
            plugins: [
              defineNativePlugin({
                name: 'noop',
                visitors: [defineVisitor('Program', {}, () => {})],
              }),
            ],
          },
        ],
      }),
    );
    assert.equal(baseline.status, 'complete');
    if (baseline.status !== 'complete') throw new Error('unexpected baseline bailout');
    assert.deepEqual(result.map, baseline.map);
    assert.equal(visits, 1);
    assert.equal(innerId, identifierId);
  },
);

test('hydrates final nested contracts through many wrappers in the native bulk child batch', () => {
  let visits = 0;
  const calls = vi.spyOn(native.NativeIndexedSession.prototype, 'childrenPackedBuffer');
  const routed = vi.spyOn(native.NativeIndexedSession.prototype, 'childrenRoutedPackedBuffer');
  try {
    const plugin = defineNativePlugin({
      name: 'transparent-call',
      visitors: [
        defineVisitor(
          'ExportDefaultDeclaration',
          {
            children: {
              declaration: {
                route: 'CallExpression',
                unwrap: ['ParenthesizedExpression'],
                children: { callee: { route: 'Identifier', fields: ['name'] } },
              },
            },
          },
          path => {
            visits++;
            const before = [calls.mock.calls.length, routed.mock.calls.length];
            const call = path.getChild('declaration', { filter: true });
            assert.ok(call);
            const callee = call.getChild('callee', { filter: true });
            assert.ok(callee);
            assert.equal(callee.node.name, 'invoke');
            assert.equal(callee.sourceText(), 'invoke');
            assert.throws(
              // @ts-expect-error Exercise the runtime guard behind the typed capability gate.
              () => call.getChildList('arguments', { filter: true }),
              /undeclared child role/,
            );
            assert.deepEqual([calls.mock.calls.length, routed.mock.calls.length], before);
          },
        ),
      ],
    });
    const source = `export default ${wrap('invoke(other(argument))', 48)};`;
    assert.equal(
      transform(
        source,
        'input.js',
        defineNativePipeline({ phases: [{ name: 'unwrap', plugins: [plugin] }] }),
      ).status,
      'complete',
    );
    assert.equal(visits, 1);
  } finally {
    calls.mockRestore();
    routed.mockRestore();
  }
});

test('raw and transparent contracts keep different paths for the same role', () => {
  const seen: string[] = [];
  const plugin = defineNativePlugin({
    name: 'transparent-isolation',
    visitors: [
      defineVisitor(
        'ExportDefaultDeclaration',
        { children: { declaration: { route: 'ParenthesizedExpression' } } },
        path => {
          const raw = path.getChild('declaration', { filter: true });
          assert.ok(raw);
          seen.push(raw.type);
          assert.throws(
            // @ts-expect-error Exercise the runtime guard behind the typed capability gate.
            () => raw.getChild('expression', { filter: true }),
            /undeclared child role/,
          );
        },
      ),
      defineVisitor(
        'ExportDefaultDeclaration',
        {
          children: {
            declaration: {
              route: 'Identifier',
              unwrap: ['ParenthesizedExpression'],
              fields: ['name'],
            },
          },
        },
        path => {
          const inner = path.getChild('declaration', { filter: true });
          assert.ok(inner);
          seen.push(inner.type);
          assert.equal(inner.node.name, 'ns');
        },
      ),
    ],
  });
  assert.equal(
    transform(
      'export default ((ns));',
      'input.js',
      defineNativePipeline({ phases: [{ name: 'unwrap', plugins: [plugin] }] }),
    ).status,
    'complete',
  );
  assert.deepEqual(seen, ['ParenthesizedExpression', 'Identifier']);
});

test('ancestor child contracts unwrap and hydrate the final nested fields', () => {
  let visits = 0;
  const plugin = defineNativePlugin({
    name: 'transparent-ancestor',
    visitors: [
      defineVisitor(
        'NumericLiteral',
        {
          ancestry: {
            mode: 'findParent',
            routes: {
              ExportDefaultDeclaration: {
                children: {
                  declaration: {
                    route: 'CallExpression',
                    unwrap: ['ParenthesizedExpression'],
                    children: { callee: { route: 'Identifier', fields: ['name'] } },
                  },
                },
              },
            },
          },
        },
        path => {
          visits++;
          const owner = path.findParent(parent => parent.type === 'ExportDefaultDeclaration');
          assert.ok(owner);
          const call = owner.getChild('declaration', { filter: true });
          assert.ok(call);
          assert.equal(call.getChild('callee', { filter: true })?.node.name, 'invoke');
        },
      ),
    ],
  });
  assert.equal(
    transform(
      `export default ${wrap('invoke(1)', 24)};`,
      'input.js',
      defineNativePipeline({ phases: [{ name: 'unwrap', plugins: [plugin] }] }),
    ).status,
    'complete',
  );
  assert.equal(visits, 1);
});

test('applies route filtering after unwrapping each list member', () => {
  let visits = 0;
  const plugin = defineNativePlugin({
    name: 'transparent-arguments',
    visitors: [
      defineVisitor(
        'CallExpression',
        {
          children: {
            arguments: {
              route: 'Identifier',
              unwrap: ['ParenthesizedExpression'],
              fields: ['name'],
            },
          },
        },
        path => {
          visits++;
          assert.deepEqual(
            path.getChildList('arguments', { filter: true }).map(argument => argument.node.name),
            ['a', 'b'],
          );
        },
      ),
    ],
  });
  assert.equal(
    transform(
      'call(((a)), ((1)), b);',
      'input.js',
      defineNativePipeline({ phases: [{ name: 'unwrap', plugins: [plugin] }] }),
    ).status,
    'complete',
  );
  assert.equal(visits, 1);
});

test('transparent default IDs resolve namespace and type bindings without source text parsing', () => {
  const seen: [string, readonly string[], string | undefined][] = [];
  const plugin = defineNativePlugin({
    name: 'transparent-bindings',
    visitors: [
      defineVisitor(
        'ExportDefaultDeclaration',
        {
          scope: true,
          children: {
            declaration: {
              route: 'Identifier',
              unwrap: ['ParenthesizedExpression'],
              fields: ['name'],
            },
          },
        },
        path => {
          const value = path.getChild('declaration', { filter: true });
          assert.ok(value);
          const binding = path.scope.getBinding(value.node.name);
          assert.ok(binding);
          seen.push([value.node.name, binding.spaces, binding.path?.type]);
        },
      ),
    ],
  });
  for (const source of [
    'import * as ns from "m"; export default ((/*comment*/ns));',
    'type T = number;export default ((T));',
  ])
    assert.equal(
      transform(
        source,
        'input.ts',
        defineNativePipeline({ phases: [{ name: 'unwrap', plugins: [plugin] }] }),
      ).status,
      'complete',
    );
  assert.deepEqual(seen, [
    ['ns', ['value'], 'ImportNamespaceSpecifier'],
    ['T', ['type'], 'TSTypeAliasDeclaration'],
  ]);
});

test('unwrap is frozen, part of cache identity, and rejects unsupported wrappers', () => {
  const wrappers: 'ParenthesizedExpression'[] = ['ParenthesizedExpression'];
  const make = (unwrap?: readonly 'ParenthesizedExpression'[]) =>
    defineNativePipeline({
      phases: [
        {
          name: 'unwrap',
          plugins: [
            defineNativePlugin({
              name: 'cache',
              visitors: [
                defineVisitor(
                  'ExportDefaultDeclaration',
                  { children: { declaration: { route: 'Expression', unwrap } } },
                  () => {},
                ),
              ],
            }),
          ],
        },
      ],
    });
  const transparent = make(wrappers);
  const key = pipelineCacheKey(transparent, 'input.js');
  wrappers.length = 0;
  assert.equal(pipelineCacheKey(transparent, 'input.js'), key);
  assert.notEqual(key, pipelineCacheKey(make(), 'input.js'));
  assert.throws(
    () => make(['TSAsExpression'] as unknown as readonly 'ParenthesizedExpression'[]),
    /unsupported transparent child wrapper/,
  );
});

test('rejects conflicting ancestry projections after concrete alias expansion', () => {
  assert.throws(
    () =>
      defineNativePipeline({
        phases: [
          {
            name: 'unwrap',
            plugins: [
              defineNativePlugin({
                name: 'conflicting-ancestry',
                visitors: [
                  defineVisitor(
                    'NumericLiteral',
                    {
                      ancestry: {
                        mode: 'findParent',
                        routes: {
                          CallExpression: { children: { arguments: { route: 'Expression' } } },
                          Expression: {
                            children: {
                              arguments: {
                                route: 'Expression',
                                unwrap: ['ParenthesizedExpression'],
                              },
                            },
                          },
                        },
                      },
                    },
                    () => {},
                  ),
                ],
              }),
            ],
          },
        ],
      }),
    /conflicting transparent child projections for ancestry CallExpression.arguments/,
  );
});

test('different direct nested projections do not conflict through fallback hydration unions', () => {
  const source = '((a)+1) + (((b))+2)';
  let visits = 0;
  const plugin = defineNativePlugin({
    name: 'direct-projections',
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
                  children: { left: { route: 'Expression' } },
                },
              },
            },
            right: {
              route: 'ParenthesizedExpression',
              children: {
                expression: {
                  route: 'BinaryExpression',
                  children: {
                    left: {
                      route: 'Identifier',
                      unwrap: ['ParenthesizedExpression'],
                      fields: ['name'],
                    },
                  },
                },
              },
            },
          },
        },
        path => {
          if (path.sourceText() !== source) return;
          visits++;
          const left = path
            .getChild('left', { filter: true })
            ?.getChild('expression', { filter: true })
            ?.getChild('left', { filter: true });
          const right = path
            .getChild('right', { filter: true })
            ?.getChild('expression', { filter: true })
            ?.getChild('left', { filter: true });
          assert.equal(left?.type, 'ParenthesizedExpression');
          assert.equal(right?.node.name, 'b');
        },
      ),
    ],
  });
  assert.equal(
    transform(
      source,
      'input.js',
      defineNativePipeline({ phases: [{ name: 'unwrap', plugins: [plugin] }] }),
    ).status,
    'complete',
  );
  assert.equal(visits, 1);
});

const nestedDeclaratorInitializer = {
  route: 'ParenthesizedExpression',
  children: {
    expression: {
      route: 'CallExpression',
      children: {
        arguments: {
          route: 'ArrowFunctionExpression',
          children: {
            body: {
              route: 'FunctionBody',
              children: {
                body: {
                  route: 'VariableDeclaration',
                  children: {
                    declarations: {
                      route: 'VariableDeclarator',
                      fields: ['bindingName'],
                      children: {
                        init: {
                          route: 'Identifier',
                          unwrap: ['ParenthesizedExpression'],
                          fields: ['name'],
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
} as const;
const nestedDeclaratorSource = 'const outer=(make(()=>{const inner=((x));return inner;}));';

test('binding-owner paths prefer the current visitor root projection over nested hydration unions', () => {
  let visits = 0;
  const plugin = defineNativePlugin({
    name: 'root-binding-projection',
    visitors: [
      defineVisitor(
        'VariableDeclarator',
        {
          fields: ['bindingName'],
          scope: true,
          children: { init: nestedDeclaratorInitializer },
        },
        path => {
          if (path.node.bindingName !== 'outer') return;
          visits++;
          const direct = path.getChild('init', { filter: true });
          assert.ok(direct);
          assert.equal(direct.type, 'ParenthesizedExpression');
          const binding = path.scope.getBinding('outer');
          assert.ok(binding?.path);
          assert.equal(
            binding.path.getChild('init', { filter: true })?.type,
            'ParenthesizedExpression',
          );
          const inner = direct
            .getChild('expression', { filter: true })
            ?.getChildList('arguments', { filter: true })[0]
            ?.getChild('body', { filter: true })
            ?.getChildList('body', { filter: true })[0]
            ?.getChildList('declarations', { filter: true })[0]
            ?.getChild('init', { filter: true });
          assert.equal(inner?.node.name, 'x');
        },
      ),
    ],
  });
  assert.equal(
    transform(
      nestedDeclaratorSource,
      'input.js',
      defineNativePipeline({ phases: [{ name: 'unwrap', plugins: [plugin] }] }),
    ).status,
    'complete',
  );
  assert.equal(visits, 1);
});

test('fallback-only binding paths reject ambiguous projections rather than silently unwrapping', () => {
  let visits = 0;
  const plugin = defineNativePlugin({
    name: 'ambiguous-binding-projection',
    visitors: [
      defineVisitor(
        'VariableDeclaration',
        {
          scope: true,
          children: {
            declarations: {
              route: 'VariableDeclarator',
              fields: ['bindingName'],
              children: { init: nestedDeclaratorInitializer },
            },
          },
        },
        path => {
          const outer = path.getChildList('declarations', { filter: true })[0];
          if (outer?.node.bindingName !== 'outer') return;
          visits++;
          assert.equal(outer.getChild('init', { filter: true })?.type, 'ParenthesizedExpression');
          const binding = path.scope.getBinding('outer');
          assert.ok(binding?.path);
          assert.throws(
            () => binding.path!.getChild('init', { filter: true }),
            /ambiguous fallback child projection/,
          );
        },
      ),
    ],
  });
  assert.equal(
    transform(
      nestedDeclaratorSource,
      'input.js',
      defineNativePipeline({ phases: [{ name: 'unwrap', plugins: [plugin] }] }),
    ).status,
    'complete',
  );
  assert.equal(visits, 1);
});
