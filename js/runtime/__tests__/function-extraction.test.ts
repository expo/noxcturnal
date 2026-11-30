import { expect, test } from 'vitest';
import {
  defineNativePipeline,
  defineNativePlugin,
  defineVisitor,
  transform,
  type NativePlugin,
  type SourceFragment,
} from '../../index';
import { originalPositionFor, TraceMap } from '@jridgewell/trace-mapping';

function run(source: string, plugins: NativePlugin<any, any>[], filename = 'input.js') {
  const result = transform(
    source,
    filename,
    defineNativePipeline({ phases: [{ name: 'extract', plugins }] }),
    { sourceMapMode: 'character' },
  );
  expect(result.status).toBe('complete');
  if (result.status !== 'complete') throw new Error('unexpected extraction bailout');
  return result;
}

test('extracts a captured async action with source-backed defaults, rest parameters and comments', async () => {
  let visits = 0;
  const plugin = defineNativePlugin({
    name: 'extract-action',
    visitors: [
      defineVisitor('ArrowFunctionExpression', { extraction: true, scope: true }, path => {
        visits++;
        const closure = path.scope.generateUid('closure');
        const result = path.extractFunction({
          removeDirectives: ['use server'],
          closure: { parameter: closure, value: path.context.code.template`${closure}.value` },
        });
        expect(result.captures).toEqual(['base']);
        expect(
          result.code.parts.some(
            part => typeof part !== 'string' && 'kind' in part && part.kind === 'source',
          ),
        ).toBe(true);
        result.hoist({
          declaration: path.context.code.template`var extracted = ${result.code};`,
          replacement: 'extracted.bind(null, {value: [base]})',
        });
      }),
    ],
  });
  const output = run(
    `function outer(base) { return async (x = 2, /* keep params */ ...rest) => { "use server"; /* keep body */ return base + x + rest.length; }; }`,
    [plugin],
  );
  expect(visits).toBe(1);
  expect(output.code).not.toContain('use server');
  expect(output.code).toContain('/* keep params */');
  expect(output.code).toContain('/* keep body */');
  const fn = new Function(`${output.code}; return outer(5);`)();
  expect(await fn(undefined, 3, 4)).toBe(9);
});

test('source copies preserve inner edits from another plugin and exact body mappings', () => {
  let visits = 0;
  const source = 'function outer(x) { return function action(n) { "use server"; return x + n; }; }';
  const extract = defineNativePlugin({
    name: 'extract',
    visitors: [
      defineVisitor('FunctionExpression', { extraction: true, scope: true }, path => {
        visits++;
        const closure = path.scope.generateUid('closure');
        const extracted = path.extractFunction({
          removeDirectives: ['use server'],
          closure: { parameter: closure },
        });
        extracted.hoist({
          declaration: path.context.code.template`var moved = ${extracted.code};`,
          replacement: 'moved.bind(null, [x])',
        });
      }),
    ],
  });
  const edit = defineNativePlugin({
    name: 'edit',
    visitors: [
      defineVisitor(
        'BinaryExpression',
        { children: { right: { route: 'Identifier', fields: ['name'] } } },
        path => {
          const right = path.getChild('right', { filter: true });
          if (right?.node.name === 'n') right.replaceWith('2');
        },
      ),
    ],
  });
  const result = run(source, [extract, edit]);
  expect(visits).toBe(1);
  expect(new Function(`${result.code}; return outer(5)(100);`)()).toBe(7);
  const column = result.code.lastIndexOf('return x');
  const before = result.code.slice(0, column).split('\n');
  const original = originalPositionFor(
    new TraceMap({ version: 3, sources: ['input.js'], ...result.map }),
    { line: before.length, column: before.at(-1)!.length },
  );
  expect(original.line).toBe(1);
  expect(original.column).toBe(source.indexOf('return x'));
});

test('preserves generators, recursive names and inherited strict mode when extracting to script top level', () => {
  let visits = 0;
  const plugin = defineNativePlugin({
    name: 'recursive-generator',
    visitors: [
      defineVisitor('FunctionDeclaration', { fields: ['name'], extraction: true }, path => {
        if (path.node.name !== 'action') return;
        visits++;
        const result = path.extractFunction();
        expect(result.captures).toEqual([]);
        result.hoist({
          declaration: path.context.code.template`var moved = ${result.code};`,
          replacement: 'const action = moved;',
        });
      }),
    ],
  });
  const result = run(
    'function outer(){ "use strict"; function* action(n){ if(n) yield* action(n-1); else yield this; } return action; }',
    [plugin],
  );
  expect(visits).toBe(1);
  expect([...new Function(`${result.code}; return outer()(1);`)()]).toEqual([undefined]);
});

test('preserves ordinary-function arguments when no closure parameter is added', () => {
  let visits = 0;
  const result = run('var fn = function(){return arguments[0];};', [
    defineNativePlugin({
      name: 'arguments',
      visitors: [
        defineVisitor('FunctionExpression', { extraction: true }, path => {
          visits++;
          path.replaceWith(path.extractFunction().code);
        }),
      ],
    }),
  ]);
  expect(visits).toBe(1);
  expect(new Function(`${result.code}; return fn(7);`)()).toBe(7);
});

for (const [label, source, reason] of [
  ['lexical this', 'function outer(){ return () => { return this; }; }', 'lexical this'],
  ['lexical arguments', 'function outer(){ return () => { return arguments[0]; }; }', 'arguments'],
  ['direct eval', 'function outer(x){ return () => { return eval("x"); }; }', 'eval'],
  ['default capture', 'function outer(x){ return (y=x) => { return y; }; }', 'parameter defaults'],
  ['capture write', 'function outer(x){ return () => { x++; return x; }; }', 'writes to captured'],
  ['concise body', 'function outer(x){ return () => x; }', 'block body'],
] as const)
  test(`rejects unsafe ${label} extraction without a fallback`, () => {
    let visits = 0;
    const plugin = defineNativePlugin({
      name: 'unsafe',
      visitors: [
        defineVisitor('ArrowFunctionExpression', { extraction: true, scope: true }, path => {
          visits++;
          path.extractFunction({ closure: { parameter: path.scope.generateUid('closure') } });
        }),
      ],
    });
    expect(() => run(source, [plugin])).toThrow(reason);
    expect(visits).toBe(1);
  });

test('adding even an unused closure parameter must not shift arguments', () => {
  const plugin = defineNativePlugin({
    name: 'arguments',
    visitors: [
      defineVisitor('FunctionExpression', { extraction: true, scope: true }, path => {
        path.extractFunction({ closure: { parameter: path.scope.generateUid('closure') } });
      }),
    ],
  });
  expect(() => run('var f = function(){return arguments[0];};', [plugin])).toThrow(
    'change arguments',
  );
});

test('extraction requires a fresh parameter and a declared capability', () => {
  let visits = 0;
  run('var f = function(x){return x;};', [
    defineNativePlugin({
      name: 'fresh',
      visitors: [
        defineVisitor('FunctionExpression', { extraction: true }, path => {
          visits++;
          expect(() => path.extractFunction({ closure: { parameter: 'x' } })).toThrow(
            'fresh identifier',
          );
        }),
      ],
    }),
  ]);
  expect(visits).toBe(1);
  run('function f(){}', [
    defineNativePlugin({
      name: 'undeclared',
      visitors: [
        defineVisitor('FunctionDeclaration', {}, path => {
          expect(() =>
            (path as unknown as { extractFunction(): unknown }).extractFunction(),
          ).toThrow('undeclared function extraction');
        }),
      ],
    }),
  ]);
});

test('source fragments validate UTF-16 boundaries and compose with relocation', () => {
  let saved: SourceFragment | undefined;
  const source = 'const x = "😀";\nuse(x);';
  const plugin = defineNativePlugin({
    name: 'fragment',
    visitors: [
      defineVisitor('Program', {}, path => {
        saved = path.context.sourceFragment(0, source.indexOf(';') + 1);
        expect(() => path.context.sourceFragment(-1, 2)).toThrow('invalid source fragment');
        expect(() => path.context.sourceFragment(0, source.length + 1)).toThrow(
          'invalid source fragment',
        );
        const pair = source.indexOf('😀');
        expect(() => path.context.sourceFragment(pair, pair + 1)).toThrow('surrogate pair');
        expect(() => String(saved)).toThrow('carries provenance');
      }),
      defineVisitor('ExpressionStatement', {}, path => path.moveTo(0)),
    ],
  });
  const result = run(source, [plugin]);
  expect(saved?.text()).toBe('const x = "😀";');
  expect(result.code.indexOf('use(x)')).toBeLessThan(result.code.indexOf('const x'));
});

test('extraction cannot replace mutable recursive declaration references with an immutable self name', () => {
  let visits = 0;
  const plugin = defineNativePlugin({
    name: 'self-name',
    visitors: [
      defineVisitor('FunctionDeclaration', { fields: ['name'], extraction: true }, path => {
        if (path.node.name !== 'action') return;
        visits++;
        path.extractFunction();
      }),
    ],
  });
  expect(() =>
    run(
      'function outer(){function action(n){return n ? action(0) : 1;} action = () => 2; return action;}',
      [plugin],
    ),
  ).toThrow('reassigned declaration name');
  expect(visits).toBe(1);
});

test('hoist cannot discard extracted fragments or run twice', () => {
  let visits = 0;
  const result = run('var f = function(){return 1;};', [
    defineNativePlugin({
      name: 'hoist-ownership',
      visitors: [
        defineVisitor('FunctionExpression', { extraction: true }, path => {
          visits++;
          const extracted = path.extractFunction();
          expect(() =>
            extracted.hoist({ replacement: 'moved', declaration: 'var moved=()=>2;' }),
          ).toThrow('preserve the extracted function fragments');
          extracted.hoist({
            replacement: 'moved',
            declaration: path.context.code.template`var moved = ${extracted.code};`,
          });
          expect(() =>
            extracted.hoist({ replacement: 'moved', declaration: extracted.code }),
          ).toThrow('already hoisted');
        }),
      ],
    }),
  ]);
  expect(visits).toBe(1);
  expect(new Function(`${result.code};return f();`)()).toBe(1);
});

test('extraction plans cannot install edits after their phase has ended', () => {
  let saved: import('../../index').ExtractedFunction | undefined;
  const first = defineNativePlugin({
    name: 'first',
    visitors: [
      defineVisitor('FunctionDeclaration', { extraction: true }, path => {
        saved = path.extractFunction();
      }),
    ],
  });
  const second = defineNativePlugin({
    name: 'second',
    visitors: [defineVisitor('FunctionDeclaration', { extraction: true }, () => {})],
    pre() {
      expect(saved).toBeDefined();
      expect(() => saved!.hoist({ replacement: 'moved', declaration: saved!.code })).toThrow(
        /session-closed|phase-ended/,
      );
    },
  });
  expect(
    transform(
      'function f(){return 1;}',
      'input.js',
      defineNativePipeline({
        phases: [
          { name: 'one', plugins: [first] },
          { name: 'two', plugins: [second] },
        ],
      }),
    ).status,
  ).toBe('complete');
});

test.each([
  ['FunctionExpression', 'function outer(k){ return function g(n){ return n ? g(n-1) : k; }; }'],
  ['FunctionDeclaration', 'function outer(k){ function g(n){ return n ? g(n-1) : k; } return g; }'],
] as const)(
  'rejects %s self references when closure arguments would shift recursive calls',
  (route, source) => {
    let visits = 0;
    const plugin = defineNativePlugin({
      name: 'recursive-closure',
      visitors: [
        defineVisitor(route, { extraction: true, fields: ['name'], scope: true }, path => {
          if (path.node.name !== 'g') return;
          visits++;
          path.extractFunction({ closure: { parameter: path.scope.generateUid('closure') } });
        }),
      ],
    });
    expect(() => run(source, [plugin])).toThrow('self references when adding a closure parameter');
    expect(visits).toBe(1);
  },
);

test('rejects hoisting annotations that depend on an outer type binding', () => {
  let visits = 0;
  const plugin = defineNativePlugin({
    name: 'outer-types',
    visitors: [
      defineVisitor('ArrowFunctionExpression', { extraction: true }, path => {
        visits++;
        path.extractFunction();
      }),
    ],
  });
  expect(() =>
    run('function outer<T>() { return (x: T): T => { return x; }; }', [plugin], 'input.ts'),
  ).toThrow('outer type bindings');
  expect(visits).toBe(1);
});

test.each([
  [
    'object',
    'var container = { async action(){ "use server"; return 1; } };',
    'action: moved',
    'container.action()',
  ],
  [
    'class',
    'class Container { async action(){ "use server"; return 1; } }',
    'action = moved;',
    'new Container().action()',
  ],
] as const)(
  'extracts %s methods through an explicit enclosing target while retaining inner edits',
  async (_kind, source, replacement, invoke) => {
    let visits = 0;
    const extract = defineNativePlugin({
      name: 'method-extraction',
      visitors: [
        defineVisitor(
          'FunctionExpression',
          { extraction: true, ancestry: { mode: 'parent' } },
          path => {
            visits++;
            const extracted = path.extractFunction({ removeDirectives: ['use server'] });
            const declaration = path.context.code.template`var moved = ${extracted.code};`;
            expect(() => extracted.hoist({ replacement: 'moved', declaration })).toThrow(
              'method extraction requires',
            );
            extracted.hoist({ target: path.parentPath!, replacement, declaration });
          },
        ),
      ],
    });
    const edit = defineNativePlugin({
      name: 'method-body-edit',
      visitors: [defineVisitor('NumericLiteral', {}, path => path.replaceWith('2'))],
    });
    const result = run(source, [extract, edit]);
    expect(visits).toBe(1);
    expect(await new Function(`${result.code}; return ${invoke};`)()).toBe(2);
  },
);

test('copied function names follow same-phase semantic renames with recursive body references', () => {
  let visits = 0;
  const plugin = defineNativePlugin({
    name: 'renamed-extraction',
    visitors: [
      defineVisitor('FunctionExpression', { extraction: true, scope: true }, path => {
        visits++;
        const extracted = path.extractFunction();
        path.scope.rename('action', 'renamed');
        extracted.hoist({
          replacement: 'moved',
          declaration: path.context.code.template`var moved = ${extracted.code};`,
        });
      }),
    ],
  });
  const result = run(
    'function outer(){ return function action(n){ return n ? action(n-1) : 42; }; }',
    [plugin],
  );
  expect(visits).toBe(1);
  expect(result.code).toContain('function renamed');
  expect(new Function(`${result.code};return outer()(2);`)()).toBe(42);
});

test('extracts a function that owns an entire class with private names', () => {
  let visits = 0;
  const plugin = defineNativePlugin({
    name: 'private-class',
    visitors: [
      defineVisitor('FunctionExpression', { fields: ['name'], extraction: true }, path => {
        if (path.node.name !== 'action') return;
        visits++;
        const extracted = path.extractFunction();
        extracted.hoist({
          replacement: 'moved',
          declaration: path.context.code.template`var moved = ${extracted.code};`,
        });
      }),
    ],
  });
  const result = run(
    'function outer(){ return function action(){ class C { #x = 1; get(){ return this.#x; } } return new C().get(); }; }',
    [plugin],
  );
  expect(visits).toBe(1);
  expect(new Function(`${result.code};return outer()();`)()).toBe(1);
});

test('optional eval calls remain indirect during extraction', () => {
  let visits = 0;
  const result = run('var f = function(){ return eval?.("1+1"); };', [
    defineNativePlugin({
      name: 'indirect-eval',
      visitors: [
        defineVisitor('FunctionExpression', { extraction: true }, path => {
          visits++;
          path.replaceWith(path.extractFunction().code);
        }),
      ],
    }),
  ]);
  expect(visits).toBe(1);
  expect(new Function(`${result.code};return f();`)()).toBe(2);
});

test('even an empty function must remain present in its hoisted declaration', () => {
  let visits = 0;
  run('var f = function(){};', [
    defineNativePlugin({
      name: 'empty-function',
      visitors: [
        defineVisitor('FunctionExpression', { extraction: true }, path => {
          visits++;
          const extracted = path.extractFunction();
          expect(() =>
            extracted.hoist({ replacement: 'moved', declaration: 'var moved=()=>2;' }),
          ).toThrow('preserve the extracted function fragments');
        }),
      ],
    }),
  ]);
  expect(visits).toBe(1);
});

test.each([
  'class Outer { #x=1; static read=function action(o){return class Inner {get(){return o.#x;}};};}',
  'class Outer { #x=class Base {}; static read=function action(o){return class Inner extends o.#x {#x=2;};};}',
])('extraction resolves private names to the declaring outer class: %s', source => {
  let visits = 0;
  const plugin = defineNativePlugin({
    name: 'outer-private-owner',
    visitors: [
      defineVisitor('FunctionExpression', { fields: ['name'], extraction: true }, path => {
        if (path.node.name !== 'action') return;
        visits++;
        const plan = path.planFunctionExtraction();
        expect(plan.unsupported).toContain('private names');
        expect(() => plan.emit()).toThrow('private names');
      }),
    ],
  });
  run(source, [plugin]);
  expect(visits).toBe(1);
});

test('an inner class that shadows an outer private name can move with the extraction', () => {
  let visits = 0;
  const result = run(
    'class Outer { #x=1; static read=function action(){return class Inner {#x=2;get(){return this.#x;}};};}',
    [
      defineNativePlugin({
        name: 'shadowed-private-owner',
        visitors: [
          defineVisitor('FunctionExpression', { fields: ['name'], extraction: true }, path => {
            if (path.node.name !== 'action') return;
            visits++;
            const extracted = path.extractFunction();
            extracted.hoist({
              replacement: 'moved',
              declaration: path.context.code.template`var moved=${extracted.code};`,
            });
          }),
        ],
      }),
    ],
  );
  expect(visits).toBe(1);
  expect(new Function(`${result.code};return new (Outer.read())().get();`)()).toBe(2);
});
