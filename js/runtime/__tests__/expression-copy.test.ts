import { originalPositionFor, TraceMap } from '@jridgewell/trace-mapping';
import { expect, test } from 'vitest';
import { bindingIdentity } from '../path';
import {
  defineNativePipeline,
  defineNativePlugin,
  defineVisitor,
  transform,
  type Code,
  type CopiedExpression,
  type NativePlugin,
  type ExpressionCopyTarget,
} from '../../index';
function run(source: string, plugins: NativePlugin<any, any>[]) {
  const result = transform(
    source,
    'copy.js',
    defineNativePipeline({ phases: [{ name: 'copy', plugins }] }),
    { sourceMapMode: 'character' },
  );
  expect(result.status).toBe('complete');
  if (result.status !== 'complete') throw new Error('unexpected copy bailout');
  return result;
}

test.each(['substitution', 'copy rename'] as const)(
  'shorthand __proto__ stays an own data property after %s',
  operation => {
    let visits = 0;
    const result = run('const value={marker:1};const __proto__=value;const original={__proto__};', [
      defineNativePlugin({
        name: 'proto',
        visitors: [
          defineVisitor('ObjectExpression', { copy: true, scope: true }, path => {
            if (path.sourceText() !== '{__proto__}') return;
            visits++;
            const binding = path.scope.getBinding('__proto__')!;
            const copy = path.copyExpression(
              operation === 'substitution'
                ? { substitutions: [{ binding, replacement: 'value' }] }
                : { renames: [{ binding, name: 'other' }] },
            );
            path.context.appendToProgram(
              path.context.code.template`const other=value;const copied=${copy};`,
            );
          }),
        ],
      }),
    ]);
    expect(visits).toBe(1);
    expect(
      new Function(
        `${result.code};return [Object.hasOwn(copied,'__proto__'),copied.__proto__===value,Object.getPrototypeOf(copied)===Object.prototype];`,
      )(),
    ).toEqual([true, true, true]);
  },
);

test.each(['copy.ts', 'copy.cts', 'copy.mts', 'COPY.TSX'])(
  'replacement validation uses the actual TypeScript dialect: %s',
  filename => {
    let visits = 0;
    const plugin = defineNativePlugin({
      name: 'typed-copy',
      visitors: [
        defineVisitor('ObjectExpression', { copy: true, scope: true }, path => {
          visits++;
          const copied = path.copyExpression({
            substitutions: [{ binding: path.scope.getBinding('x')!, replacement: 'x as number' }],
          });
          path.context.appendToProgram(path.context.code.template`const copied = ${copied};`);
        }),
      ],
    });
    const result = transform(
      'const x=1; const original={x};',
      filename,
      defineNativePipeline({
        phases: [
          { name: 'copy-typed-expression', plugins: [plugin] },
          { name: 'strip-types', native: { typescript: 'strip' } },
        ],
      }),
    );
    expect(visits).toBe(1);
    expect(result.status).toBe('complete');
    if (result.status !== 'complete') throw new Error('unexpected typed copy bailout');
    expect(new Function(`${result.code}; return copied.x;`)()).toBe(1);
  },
);

test.each(['before', 'after'] as const)(
  'isolated copies ignore original edits queued %s creation',
  order => {
    let visits = 0;
    const copy = defineNativePlugin({
      name: 'snapshot',
      visitors: [
        defineVisitor('ObjectExpression', { copy: true }, path => {
          visits++;
          const value = path.copyExpression();
          path.context.appendToProgram(path.context.code.template`const copied=${value};`);
        }),
      ],
    });
    const edit = defineNativePlugin({
      name: 'edit-original',
      visitors: [defineVisitor('ObjectExpression', {}, path => path.replaceWith('{x:9}'))],
    });
    const result = run(
      'const x=1;const original={x};',
      order === 'before' ? [edit, copy] : [copy, edit],
    );
    expect(visits).toBe(1);
    expect(new Function(`${result.code};return [original.x,copied.x];`)()).toEqual([9, 1]);
    const column = result.code.indexOf('{x}', result.code.indexOf('const copied'));
    expect(column).toBeGreaterThanOrEqual(0);
    const prefix = result.code.slice(0, column).split('\n');
    const location = originalPositionFor(
      new TraceMap({ version: 3, sources: ['copy.js'], ...result.map }),
      { line: prefix.length, column: prefix.at(-1)!.length },
    );
    expect(location.line).toBe(1);
    expect(location.column).toBe('const x=1;const original='.length);
  },
);

test('references from bindings feed opaque substitution targets without another traversal', () => {
  let visits = 0;
  const result = run('const x=1;const original={x};', [
    defineNativePlugin({
      name: 'substitute',
      visitors: [
        defineVisitor('ObjectExpression', { copy: true, scope: true }, path => {
          visits++;
          const reference = path.scope.getBinding('x')!.references[0];
          const value = path.copyExpression({
            substitutions: [{ target: path.context.copyTarget(reference.id), replacement: '2' }],
          });
          path.context.appendToProgram(path.context.code.template`const copied=${value};`);
        }),
      ],
    }),
  ]);
  expect(visits).toBe(1);
  expect(new Function(`${result.code};return [original.x,copied.x];`)()).toEqual([1, 2]);
});

test('binding renames preserve property keys, shorthand and shadowed binding identities', () => {
  let visits = 0;
  const result = run('const original=(x)=>{const g=(x)=>x;return {x,g};};', [
    defineNativePlugin({
      name: 'rename',
      visitors: [
        defineVisitor('ArrowFunctionExpression', { copy: true, scope: true }, path => {
          if (path.scope.parent?.id !== path.scope.getProgramParent().id) return;
          visits++;
          const value = path.copyExpression({
            renames: [{ binding: path.scope.getBinding('x')!, name: 'renamed' }],
          });
          path.context.appendToProgram(path.context.code.template`const copied=${value};`);
        }),
      ],
    }),
  ]);
  expect(visits).toBe(1);
  expect(
    new Function(
      `${result.code};const value=copied(2);return [original(1).x,value.x,value.g(3)];`,
    )(),
  ).toEqual([1, 2, 3]);
});

test('rename collision and capture of a global reference reject', () => {
  for (const source of ['const f=(x)=>{const y=2;return x+y;};', 'const f=(x)=>x+y;']) {
    expect(() =>
      run(source, [
        defineNativePlugin({
          name: 'collision',
          visitors: [
            defineVisitor('ArrowFunctionExpression', { copy: true, scope: true }, path => {
              path.copyExpression({
                renames: [{ binding: path.scope.getBinding('x')!, name: 'y' }],
              });
            }),
          ],
        }),
      ]),
    ).toThrow(/capture|collide/);
  }
});

test('attached PURE/comments copy with the call and do not transfer to a full substitution', () => {
  let visits = 0;
  const result = run('const original=/*#__PURE__*/factory(1);', [
    defineNativePlugin({
      name: 'comments',
      visitors: [
        defineVisitor('CallExpression', { copy: true }, path => {
          visits++;
          const value = path.copyExpression();
          const changed = path.copyExpression({
            substitutions: [{ target: path, replacement: 'other()' }],
          });
          path.context.appendToProgram(
            path.context.code.template`const copied=${value};const replaced=${changed};`,
          );
        }),
      ],
    }),
  ]);
  expect(visits).toBe(1);
  expect(result.code.match(/#__PURE__/g)).toHaveLength(2);
  expect(result.code).toContain('other()');
});

test('earlier recipes and ordinary source replacements freeze input provenance', () => {
  let earlier: CopiedExpression | undefined;
  let visits = 0;
  const result = run('const x=1,y=2;const original={x};const later={y};', [
    defineNativePlugin({
      name: 'compose',
      visitors: [
        defineVisitor('ObjectExpression', { copy: true, scope: true }, path => {
          visits++;
          if (!earlier) {
            earlier = path.copyExpression();
            path.replaceWith('{x:9}');
            return;
          }
          const reference = path.scope.getBinding('y')!.references[0];
          const value = path.copyExpression({
            substitutions: [
              { target: path.context.copyTarget(reference.id), replacement: earlier },
            ],
          });
          path.context.appendToProgram(path.context.code.template`const copied=${value};`);
        }),
      ],
    }),
  ]);
  expect(visits).toBe(2);
  expect(new Function(`${result.code};return [original.x,copied.y.x];`)()).toEqual([9, 1]);
});

test('duplicate, ancestor/descendant, unknown targets and cyclic replacement composites reject', () => {
  let visits = 0;
  run('const x=1;const original={x};', [
    defineNativePlugin({
      name: 'invalid',
      visitors: [
        defineVisitor('ObjectExpression', { copy: true, scope: true }, path => {
          visits++;
          const target = path.context.copyTarget(path.scope.getBinding('x')!.references[0].id);
          expect(() =>
            path.copyExpression({
              substitutions: [
                { target, replacement: '2' },
                { target, replacement: '3' },
              ],
            }),
          ).toThrow('duplicate');
          expect(() =>
            path.copyExpression({
              substitutions: [
                { target: path, replacement: '2' },
                { target, replacement: '3' },
              ],
            }),
          ).toThrow('ancestor/descendant');
          expect(() =>
            path.copyExpression({
              substitutions: [{ target: path.context.copyTarget(999999), replacement: '2' }],
            }),
          ).toThrow('outside');
          const cyclic: { kind: 'composite'; parts: unknown[] } = { kind: 'composite', parts: [] };
          cyclic.parts.push(cyclic);
          expect(() =>
            path.copyExpression({
              substitutions: [{ target, replacement: cyclic as unknown as Code }],
            }),
          ).toThrow('cyclic');
        }),
      ],
    }),
  ]);
  expect(visits).toBe(1);
});

test('stale/foreign recipe targets and recipes reject', () => {
  let saved: CopiedExpression | undefined, target: ExpressionCopyTarget | undefined;
  run('const original={x:1};', [
    defineNativePlugin({
      name: 'first',
      visitors: [
        defineVisitor('ObjectExpression', { copy: true }, path => {
          saved = path.copyExpression();
          target = path.context.copyTarget(path.id);
        }),
      ],
    }),
  ]);
  let visits = 0;
  run('const original={x:1};', [
    defineNativePlugin({
      name: 'second',
      visitors: [
        defineVisitor('ObjectExpression', { copy: true }, path => {
          visits++;
          expect(() =>
            path.copyExpression({ substitutions: [{ target: target!, replacement: '2' }] }),
          ).toThrow(/foreign|phase|session/);
          expect(() => path.replaceWith(saved!)).toThrow(/phase|session/);
        }),
      ],
    }),
  ]);
  expect(visits).toBe(1);
});

test.each(['const object={method(){return 1;}};', 'class C{method(){return 1;}}'])(
  'method function carriers are not standalone expression snapshots: %s',
  source => {
    let visits = 0;
    run(source, [
      defineNativePlugin({
        name: 'method',
        visitors: [
          defineVisitor('FunctionExpression', { copy: true }, path => {
            visits++;
            expect(() => path.copyExpression()).toThrow('requires an expression node');
          }),
        ],
      }),
    ]);
    expect(visits).toBe(1);
  },
);

test('binding substitutions select only references in the copied subtree', () => {
  let visits = 0;
  const result = run('const x=1;const outside=x;const original={x,again:x};const after=x;', [
    defineNativePlugin({
      name: 'binding-substitute',
      visitors: [
        defineVisitor('ObjectExpression', { copy: true, scope: true }, path => {
          visits++;
          const value = path.copyExpression({
            substitutions: [{ binding: path.scope.getBinding('x')!, replacement: '2' }],
          });
          path.context.appendToProgram(path.context.code.template`const copied=${value};`);
        }),
      ],
    }),
  ]);
  expect(visits).toBe(1);
  expect(
    new Function(`${result.code};return [outside,after,original.x,copied.x,copied.again];`)(),
  ).toEqual([1, 1, 1, 2, 2]);
});

test('binding substitutions reject writes and malformed expression replacements', () => {
  expect(() =>
    run('let x=1;const original=()=>x++;', [
      defineNativePlugin({
        name: 'write-substitution',
        visitors: [
          defineVisitor('ArrowFunctionExpression', { copy: true, scope: true }, path => {
            path.copyExpression({
              substitutions: [{ binding: path.scope.getBinding('x')!, replacement: '2' }],
            });
          }),
        ],
      }),
    ]),
  ).toThrow('assignment targets');
  expect(() =>
    run('const x=1;const original={x};', [
      defineNativePlugin({
        name: 'syntax-substitution',
        visitors: [
          defineVisitor('ObjectExpression', { copy: true, scope: true }, path => {
            path.copyExpression({
              substitutions: [
                { binding: path.scope.getBinding('x')!, replacement: 'first();second()' },
              ],
            });
          }),
        ],
      }),
    ]),
  ).toThrow('expression fragment');
});

test('ordinary source fragments used as replacements snapshot input and retain mappings', () => {
  let replacement: Code | undefined;
  const result = run('const x=0;const first=1+2;const original={x};', [
    defineNativePlugin({
      name: 'source-replacement',
      visitors: [
        defineVisitor('BinaryExpression', {}, path => {
          replacement = path.getSource();
        }),
        defineVisitor('NumericLiteral', {}, path => {
          if (path.sourceText() === '1') path.replaceWith('9');
        }),
        defineVisitor('ObjectExpression', { copy: true, scope: true }, path => {
          expect(replacement).toBeDefined();
          const value = path.copyExpression({
            substitutions: [{ binding: path.scope.getBinding('x')!, replacement: replacement! }],
          });
          path.context.appendToProgram(path.context.code.template`const copied=${value};`);
        }),
      ],
    }),
  ]);
  expect(new Function(`${result.code};return [first,copied.x];`)()).toEqual([11, 3]);
});

test('live binding-reference replacements freeze canonical input spelling despite prior rename intents', () => {
  let reference: Code | undefined;
  let visits = 0;
  const result = run('function outer(x){const fn=()=>x;return {x};}', [
    defineNativePlugin({
      name: 'canonical-reference',
      visitors: [
        defineVisitor('FunctionDeclaration', { scope: true }, path =>
          path.scope.rename('x', 'renamed'),
        ),
        defineVisitor('ArrowFunctionExpression', { scope: true }, path => {
          reference = path.scope.getBinding('x')!.reference!;
        }),
        defineVisitor('ObjectExpression', { copy: true, scope: true }, path => {
          visits++;
          expect(reference).toBeDefined();
          const value = path.copyExpression({
            substitutions: [{ binding: path.scope.getBinding('x')!, replacement: reference! }],
          });
          path.context.appendToProgram(path.context.code.template`const copied=${value};`);
        }),
      ],
    }),
  ]);
  expect(visits).toBe(1);
  expect(result.code).toMatch(/\{x: \(x\s*\)\}/);
});

test('planned capture references freeze canonical input spelling despite prior rename intents', () => {
  let reference: Code | undefined;
  let visits = 0;
  const result = run('function outer(x){const fn=()=>x;return {x};}', [
    defineNativePlugin({
      name: 'canonical-reference',
      visitors: [
        defineVisitor('FunctionDeclaration', { scope: true }, path =>
          path.scope.rename('x', 'renamed'),
        ),
        defineVisitor('ArrowFunctionExpression', { extraction: true }, path => {
          reference = path.planFunctionExtraction().captures[0].reference;
        }),
        defineVisitor('ObjectExpression', { copy: true, scope: true }, path => {
          visits++;
          expect(reference).toBeDefined();
          const value = path.copyExpression({
            substitutions: [{ binding: path.scope.getBinding('x')!, replacement: reference! }],
          });
          path.context.appendToProgram(path.context.code.template`const copied=${value};`);
        }),
      ],
    }),
  ]);
  expect(visits).toBe(1);
  expect(result.code).toMatch(/\{x: \(x\s*\)\}/);
});

test('trailing comments of preceding statements are not attached to copied calls', () => {
  let visits = 0;
  const result = run('var prior=1; // belongs to prior\n const original=factory();', [
    defineNativePlugin({
      name: 'trailing-comment',
      visitors: [
        defineVisitor('CallExpression', { copy: true }, path => {
          visits++;
          const value = path.copyExpression();
          path.context.appendToProgram(path.context.code.template`const copied=${value};`);
        }),
      ],
    }),
  ]);
  expect(visits).toBe(1);
  expect(result.code.match(/belongs to prior/g)).toHaveLength(1);
});

test.each(['const original=/*#__PURE__*/(factory());', 'const original=(/*#__PURE__*/factory());'])(
  'PURE ownership remains with parenthesized call copies: %s',
  source => {
    let visits = 0;
    const result = run(source, [
      defineNativePlugin({
        name: 'parenthesized-pure',
        visitors: [
          defineVisitor('CallExpression', { copy: true }, path => {
            visits++;
            const value = path.copyExpression();
            path.context.appendToProgram(path.context.code.template`const copied=${value};`);
          }),
        ],
      }),
    ]);
    expect(visits).toBe(1);
    expect(result.code.match(/#__PURE__/g)).toHaveLength(2);
    expect(new Function('factory', `${result.code};return copied;`)(() => 42)).toBe(42);
  },
);

test('safe shadowing and simultaneous binding swaps retain semantic identities', () => {
  let visits = 0;
  const result = run('const original=(x,y)=>{const g=(renamed)=>renamed;return [x-y,g(4)];};', [
    defineNativePlugin({
      name: 'swap',
      visitors: [
        defineVisitor('ArrowFunctionExpression', { copy: true, scope: true }, path => {
          if (path.scope.parent?.id !== path.scope.getProgramParent().id) return;
          visits++;
          const renamed = path.copyExpression({
            renames: [{ binding: path.scope.getBinding('x')!, name: 'renamed' }],
          });
          const swapped = path.copyExpression({
            renames: [
              { binding: path.scope.getBinding('x')!, name: 'y' },
              { binding: path.scope.getBinding('y')!, name: 'x' },
            ],
          });
          path.context.appendToProgram(
            path.context.code.template`const copied=${renamed};const swapped=${swapped};`,
          );
        }),
      ],
    }),
  ]);
  expect(visits).toBe(1);
  expect(new Function(`${result.code};return [copied(5,2),swapped(5,2)];`)()).toEqual([
    [3, 4],
    [3, 4],
  ]);
});

test('explicit expression targets in assignment positions reject arbitrary substitutions', () => {
  let target: ExpressionCopyTarget | undefined;
  expect(() =>
    run('const original=()=>obj.member=1;', [
      defineNativePlugin({
        name: 'assignment-target',
        visitors: [
          defineVisitor('StaticMemberExpression', { copy: true }, path => {
            target = path.context.copyTarget(path.id);
          }),
          defineVisitor(
            'ArrowFunctionExpression',
            { copy: true },
            {
              exit: path => {
                expect(target).toBeDefined();
                path.copyExpression({
                  substitutions: [{ target: target!, replacement: 'other()' }],
                });
              },
            },
          ),
        ],
      }),
    ]),
  ).toThrow('assignment targets');
});

test('equivalent independently created snapshot recipes converge as shared helpers', () => {
  const plugin = (name: string) =>
    defineNativePlugin({
      name,
      visitors: [
        defineVisitor('ObjectExpression', { copy: true }, path => {
          const value = path.copyExpression();
          path.context.ensureHelper(
            'copy/shared',
            path.context.code.template`const copied=${value};`,
          );
        }),
      ],
    });
  const result = run('const original={x:1};', [plugin('first-copy'), plugin('second-copy')]);
  expect(result.code.match(/const copied/g)).toHaveLength(1);
});

test('snapshot equality compares immutable coordinates and stays distinct from composed copies', async () => {
  const { identicalContentParts } = await import('../fragments');
  expect(
    identicalContentParts(
      [{ kind: 'snapshot', start: 0, end: 1 }],
      [{ kind: 'snapshot', start: 0, end: 1 }],
    ),
  ).toBe(true);
  expect(
    identicalContentParts(
      [{ kind: 'snapshot', start: 0, end: 1 }],
      [{ kind: 'snapshot', start: 0, end: 2 }],
    ),
  ).toBe(false);
  expect(
    identicalContentParts([{ kind: 'snapshot', start: 0, end: 1 }], [{ start: 0, end: 1 }]),
  ).toBe(false);
});

test.each(['const f=()=>({x}=o);', 'const f=()=>({x=1}=o);'])(
  'shorthand destructuring writes are not expression substitution targets: %s',
  source => {
    let target: ExpressionCopyTarget | undefined;
    let visits = 0;
    expect(() =>
      run(source, [
        defineNativePlugin({
          name: 'destructuring-target',
          visitors: [
            defineVisitor('ReferencedIdentifier', { copy: true, fields: ['name'] }, path => {
              if (path.node.name === 'x') target = path.context.copyTarget(path.id);
            }),
            defineVisitor(
              'ArrowFunctionExpression',
              { copy: true },
              {
                exit: path => {
                  visits++;
                  expect(target).toBeDefined();
                  path.copyExpression({
                    substitutions: [{ target: target!, replacement: 'foo()' }],
                  });
                },
              },
            ),
          ],
        }),
      ]),
    ).toThrow('assignment');
    expect(visits).toBe(1);
  },
);

test('copy renames cannot turn component names into JSX intrinsic tags', () => {
  let visits = 0;
  expect(() =>
    transform(
      'const Foo=()=>null;const original=()=> <Foo/>;',
      'copy.jsx',
      defineNativePipeline({
        phases: [
          {
            name: 'copy',
            plugins: [
              defineNativePlugin({
                name: 'jsx-rename',
                visitors: [
                  defineVisitor(
                    'ArrowFunctionExpression',
                    { copy: true, scope: true, children: { body: { route: 'JSXElement' } } },
                    path => {
                      if (!path.getChild('body', { filter: true })) return;
                      visits++;
                      path.copyExpression({
                        renames: [{ binding: path.scope.getBinding('Foo')!, name: 'foo' }],
                      });
                    },
                  ),
                ],
              }),
            ],
          },
        ],
      }),
    ),
  ).toThrow('intrinsic');
  expect(visits).toBeGreaterThan(0);
});

test('component-to-component copy renames update opening and closing JSX tags', () => {
  let visits = 0;
  const result = transform(
    'const Foo=()=>null;const original=()=> <Foo></Foo>;',
    'copy.jsx',
    defineNativePipeline({
      phases: [
        {
          name: 'copy',
          plugins: [
            defineNativePlugin({
              name: 'paired-jsx-rename',
              visitors: [
                defineVisitor(
                  'ArrowFunctionExpression',
                  { copy: true, scope: true, children: { body: { route: 'JSXElement' } } },
                  path => {
                    if (!path.getChild('body', { filter: true })) return;
                    visits++;
                    const copied = path.copyExpression({
                      renames: [{ binding: path.scope.getBinding('Foo')!, name: 'Bar' }],
                    });
                    path.context.appendToProgram(
                      path.context.code.template`const copied=${copied};`,
                    );
                  },
                ),
              ],
            }),
          ],
        },
        { name: 'parse-copy', native: { jsx: 'preserve' } },
      ],
    }),
  );
  expect(visits).toBe(1);
  expect(result.status).toBe('complete');
  if (result.status !== 'complete') throw new Error('unexpected copy bailout');
  expect(result.code).toMatch(/<Bar>\s*<\/Bar>/);
});

test.each([
  'function f(){const renamed=1;const x=2;return ()=>x+renamed;}',
  'const renamed=10;function f(){const x=2;return ()=>x+renamed;}',
  'function f(){const x=2;return ()=>x+renamed;}',
])('outer-binding copy renames reject collisions and global references: %s', source => {
  let visits = 0;
  expect(() =>
    run(source, [
      defineNativePlugin({
        name: 'outer-collision',
        visitors: [
          defineVisitor('ArrowFunctionExpression', { copy: true, scope: true }, path => {
            visits++;
            path.copyExpression({
              renames: [{ binding: path.scope.getBinding('x')!, name: 'renamed' }],
            });
          }),
        ],
      }),
    ]),
  ).toThrow(/capture|collide/);
  expect(visits).toBe(1);
});

test('outer-binding copy renames allow fresh names and simultaneous swaps', () => {
  let visits = 0;
  const result = run('function f(){const x=2,y=1;const original=()=>x-y;return original();}', [
    defineNativePlugin({
      name: 'outer-safe',
      visitors: [
        defineVisitor('ArrowFunctionExpression', { copy: true, scope: true }, path => {
          visits++;
          const x = path.scope.getBinding('x')!,
            y = path.scope.getBinding('y')!;
          const fresh = path.copyExpression({ renames: [{ binding: x, name: 'fresh' }] });
          const swapped = path.copyExpression({
            renames: [
              { binding: x, name: 'y' },
              { binding: y, name: 'x' },
            ],
          });
          path.context.appendToProgram(
            path.context.code
              .template`function copied(fresh,y){return (${fresh})();} function swapped(x,y){return (${swapped})();}`,
          );
        }),
      ],
    }),
  ]);
  expect(visits).toBe(1);
  expect(new Function(`${result.code};return [f(),copied(2,1),swapped(1,2)];`)()).toEqual([
    1, 1, 1,
  ]);
});

test('lazy binding provenance keeps canonical identity and rejects forged or stale handles', () => {
  let saved: Parameters<typeof bindingIdentity>[0] | undefined;
  let visits = 0;
  const result = run('const x=1;const original={x};', [
    defineNativePlugin({
      name: 'canonical-binding',
      visitors: [
        defineVisitor('ObjectExpression', { copy: true, scope: true }, path => {
          visits++;
          const binding = path.scope.getBinding('x')!;
          saved = binding;
          const scope = binding.scopeId;
          Object.assign(binding, { name: 'forged', scopeId: -1 });
          const identity = bindingIdentity(binding);
          expect(identity).toMatchObject({ name: 'x', scopeId: scope });
          expect(bindingIdentity(binding)).toBe(identity);
          expect(() => bindingIdentity(Object.create(Object.getPrototypeOf(binding)))).toThrow(
            'does not belong',
          );
          expect(() => bindingIdentity({ ...binding })).toThrow('does not belong');
          const copied = path.copyExpression({ substitutions: [{ binding, replacement: '42' }] });
          path.context.appendToProgram(path.context.code.template`const copied=${copied};`);
        }),
      ],
    }),
  ]);
  expect(visits).toBe(1);
  expect(new Function(`${result.code};return copied.x;`)()).toBe(42);
  expect(saved).toBeDefined();
  expect(() => bindingIdentity(saved!)).toThrow(/session-closed|phase-ended/);
});
