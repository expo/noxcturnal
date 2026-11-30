import assert from 'node:assert/strict';
import { test } from 'vitest';
import { originalPositionFor, TraceMap } from '@jridgewell/trace-mapping';
import {
  defineNativePipeline,
  defineNativePlugin,
  defineVisitor,
  transform,
  type NativeNodePath,
} from '../../index';

function removalPlugin(names: readonly string[]) {
  return defineNativePlugin({
    name: 'remove-declarators',
    visitors: [
      defineVisitor(
        'VariableDeclaration',
        {
          declaratorEditing: true,
          children: { declarations: { route: 'VariableDeclarator', fields: ['bindingName'] } },
        },
        path =>
          path.removeDeclarators(
            path
              .getChildList('declarations', { filter: true })
              .filter(child => names.includes(child.node.bindingName ?? '')),
          ),
      ),
    ],
  });
}
function run(
  source: string,
  names: readonly string[],
  extra: ReturnType<typeof defineNativePlugin>[] = [],
) {
  const result = transform(
    source,
    'input.js',
    defineNativePipeline({ phases: [{ name: 'edit', plugins: [removalPlugin(names), ...extra] }] }),
    { sourceMapMode: 'character' },
  );
  assert.equal(result.status, 'complete');
  if (result.status !== 'complete') throw new Error('unexpected bailout');
  return result;
}

test.each([
  ['first', ['a'], ['b', 'c', 'd']],
  ['middle', ['b'], ['a', 'c', 'd']],
  ['last', ['d'], ['a', 'b', 'c']],
  ['multiple adjacent', ['b', 'c'], ['a', 'd']],
  ['multiple separated', ['a', 'c'], ['b', 'd']],
  ['all', ['a', 'b', 'c', 'd'], []],
] as const)(
  'atomically removes %s declarators while preserving survivors',
  (_label, remove, retain) => {
    const result = run('var a=1,b=2,c=3,d=4;', remove);
    const values = new Function(`${result.code};return [${retain.join(',')}];`)();
    assert.deepEqual(
      values,
      retain.map(name => ({ a: 1, b: 2, c: 3, d: 4 })[name]),
    );
    for (const name of remove) assert.ok(!result.code.includes(`${name}=`));
  },
);

test('supports BlockStatement.body with lexical declarations', () => {
  const result = run('var result;{ let a=1,b=2; result=b; }', ['a']);
  assert.equal(new Function(`${result.code};return result;`)(), 2);
});

test('native punctuation ranges use UTF-16 coordinates with non-BMP trivia', () => {
  const result = run('/*😀*/ var a=1, /*😺*/ b=2;', ['a']);
  assert.ok(result.code.includes('/*😀*/'));
  assert.ok(result.code.includes('/*😺*/'));
  assert.equal(new Function(`${result.code};return b;`)(), 2);
});

test.each([{ remove: ['a'] }, { remove: ['b'] }, { remove: ['c'] }, { remove: ['a', 'c'] }])(
  'handles line/block comments around commas: $remove',
  ({ remove }) => {
    const source =
      'var a=1, // before b, with comma\n b=2 /* trailing b, comma */, /* before c */ c=3;';
    const result = run(source, remove);
    const remain = ['a', 'b', 'c'].filter(name => !remove.includes(name));
    assert.deepEqual(
      new Function(`${result.code};return [${remain.join(',')}];`)(),
      remain.map(name => ({ a: 1, b: 2, c: 3 } as Record<string, number>)[name]),
    );
  },
);

test('keeps ordinary declaration-leading comments but cannot transfer PURE to the following call', () => {
  const result = run(
    '/* declaration */\n/*#__PURE__*/ var a=/*#__PURE__*/ make();\nsideEffect();',
    ['a'],
  );
  assert.ok(result.code.includes('/* declaration */'));
  assert.ok(!result.code.includes('PURE'));
  let effects = 0;
  new Function('make', 'sideEffect', result.code)(
    () => {
      throw new Error('removed initializer ran');
    },
    () => effects++,
  );
  assert.equal(effects, 1);
});

test('keeps only the surviving initializer annotation and drops removed trailing trivia', () => {
  const result = run(
    'var keep=/*#__PURE__*/ kept(), drop=/*#__PURE__*/ removed() /* drop trailing */;',
    ['drop'],
  );
  assert.equal(result.code.match(/PURE/g)?.length, 1);
  assert.ok(result.code.includes('kept()'));
  assert.ok(!result.code.includes('drop trailing'));
  assert.ok(!result.code.includes('removed()'));
});

test('cannot transfer a declaration-prefix function annotation from the first declarator', () => {
  const result = run('/* declaration */\n/*#__NO_SIDE_EFFECTS__*/ var first=()=>1, second=()=>2;', [
    'first',
  ]);
  assert.ok(result.code.includes('/* declaration */'));
  assert.ok(!result.code.includes('NO_SIDE_EFFECTS'));
  assert.equal(new Function(`${result.code};return second();`)(), 2);
});

test('surviving initializer edits and exact untouched mappings compose without list reconstruction', () => {
  const source = 'var a=1, b=2;';
  const extra = defineNativePlugin({
    name: 'survivor-edit',
    visitors: [
      defineVisitor('NumericLiteral', {}, path => {
        if (path.sourceText() === '2') path.replaceWith({ code: '42', mapping: 'anchor-start' });
      }),
    ],
  });
  const result = run(source, ['a'], [extra]);
  assert.equal(new Function(`${result.code};return b;`)(), 42);
  const generated = result.code.indexOf('b=');
  const mapped = originalPositionFor(
    new TraceMap({ version: 3, sources: ['input.js'], ...result.map }),
    { line: 1, column: generated },
  );
  assert.equal(mapped.line, 1);
  assert.equal(mapped.column, source.indexOf('b='));
});

test.each([
  ['function f(){var a=1;}', 'FunctionBody'],
  ['for(var a=0;a<1;a++){}', 'ForStatement'],
  ['export var a=1;', 'ExportNamedDeclaration'],
  ['class C {static {var a=1;}}', 'StaticBlock'],
  ['switch(x){case 0:var a=1;}', 'SwitchCase'],
  ['label:var a=1;', 'LabeledStatement'],
  ['if(x)var a=1;', 'IfStatement'],
  ['while(x)var a=1;', 'WhileStatement'],
  ['do var a=1;while(x);', 'DoWhileStatement'],
  ['for(;x;)var a=1;', 'ForStatement.body'],
  ['for(var k in obj)var a=1;', 'ForInStatement.body'],
  ['for(var k of values)var a=1;', 'ForOfStatement.body'],
])('supports declaration removal in %s (%s)', source => {
  const result = run(source, ['a']);
  assert.ok(!result.code.includes('a='));
  const reparsed = transform(
    result.code,
    'output.js',
    defineNativePipeline({
      phases: [
        {
          name: 'parse',
          plugins: [
            defineNativePlugin({
              name: 'parse',
              visitors: [defineVisitor('Program', {}, () => {})],
            }),
          ],
        },
      ],
    }),
  );
  assert.equal(reparsed.status, 'complete');
});

test.each([
  ['for(var a in obj){}', 'ForInStatement'],
  ['for(var a of values){}', 'ForOfStatement'],
])('required iteration targets cannot be deleted: %s', (source, parent) => {
  assert.throws(
    () => run(source, ['a']),
    new RegExp(
      `cannot remove the required iteration binding of ${parent}.*replace the owning loop explicitly`,
    ),
  );
});

test('empty selections in iteration headers are no-ops rather than invalid deletion requests', () => {
  const source = 'for(var key in obj){} for(var value of values){}';
  assert.equal(run(source, []).code, source);
});

test('removing all function-body declarations preserves directives and prevents directive promotion', () => {
  const ordinary = 'function f(){var a=1;"use strict";return this===globalThis;}';
  const result = run(ordinary, ['a']);
  assert.equal(
    new Function(`${result.code};return f();`)(),
    new Function(`${ordinary};return f();`)(),
  );
  const strict = run('function f(){"use strict";var a=1;return this===undefined;}', ['a']);
  assert.equal(new Function(`${strict.code};return f();`)(), true);
});

test('class static-block and switch-case declarations retain their surrounding behavior', () => {
  const staticResult = run('class C{static{var a=1,keep=2;this.value=keep;}}', ['a']);
  assert.equal(new Function(`${staticResult.code};return C.value;`)(), 2);
  const switchResult = run(
    'function choose(x){switch(x){case 1:var a=1;case 2:return 5;default:return 0;}}',
    ['a'],
  );
  assert.deepEqual(
    new Function(`${switchResult.code};return [choose(1),choose(2),choose(3)];`)(),
    [5, 5, 0],
  );
});

test.each([true, false])(
  'empty single-statement positions retain if/else association (%s)',
  flag => {
    const result = run(`var other=0;if(${flag})var a=effect();else other++;`, ['a']);
    const value = new Function('effect', `${result.code};return other;`)(() => {
      throw new Error('removed initializer ran');
    });
    assert.equal(value, flag ? 0 : 1);
  },
);

test('loop bodies can become empty statements without changing iteration evaluation', () => {
  const result = run(
    'var count=0;while(count++<2)var a=effect();for(var k of [1,2])var a=effect();',
    ['a'],
  );
  const value = new Function('effect', `${result.code};return [count,k];`)(() => {
    throw new Error('removed initializer ran');
  });
  assert.deepEqual(value, [3, 2]);
});

test('classic for-init removal keeps test/update/body and the mandatory separators', () => {
  const result = run(
    'var visits=0,updates=0;for(var a=effect() /* ; in trivia */;visits<3;updates++)visits++;',
    ['a'],
  );
  const value = new Function('effect', `${result.code};return [visits,updates];`)(() => {
    throw new Error('removed initializer ran');
  });
  assert.deepEqual(value, [3, 3]);
  const partial = run('var visits=0;for(var a=effect(),keep=0 /* kept */;keep<3;keep++)visits++;', [
    'a',
  ]);
  assert.equal(
    new Function('effect', `${partial.code};return visits;`)(() => {
      throw new Error('removed initializer ran');
    }),
    3,
  );
  assert.ok(partial.code.includes('/* kept */'));
});

test('partial classic-for cleanup preserves survivor edits and original binding mappings', () => {
  const source = 'for(var a=0,keep=2;keep<3;keep++)use(keep);';
  const edit = defineNativePlugin({
    name: 'edit-for-survivor',
    visitors: [
      defineVisitor('NumericLiteral', { fields: ['value'] }, path => {
        if (path.node.value === 2) path.replaceWith({ code: '1', mapping: 'anchor-start' });
      }),
    ],
  });
  const result = run(source, ['a'], [edit]);
  const values: number[] = [];
  new Function('use', result.code)((value: number) => values.push(value));
  assert.deepEqual(values, [1, 2]);
  const location = originalPositionFor(
    new TraceMap({ version: 3, sources: ['input.js'], ...result.map }),
    { line: 1, column: result.code.indexOf('keep=') },
  );
  assert.equal(location.line, 1);
  assert.equal(location.column, source.indexOf('keep='));
});

test('export-wrapper deletion removes export syntax and preserves neighboring ASI', async () => {
  const result = run(
    'var result=0\n/* declaration */export var a=1;\n(result=7);export {result};',
    ['a'],
  );
  assert.ok(result.code.includes('/* declaration */'));
  assert.ok(!result.code.includes('export var'));
  const loaded = await import(`data:text/javascript,${encodeURIComponent(result.code)}`);
  assert.equal(loaded.result, 7);
  const partial = run('export const a=1,keep=2;', ['a']);
  assert.ok(partial.code.includes('export const'));
  assert.equal((await import(`data:text/javascript,${encodeURIComponent(partial.code)}`)).keep, 2);
});

test('validates direct child identity and duplicate requests before queuing edits', () => {
  let previous: NativeNodePath | undefined;
  let visits = 0;
  const plugin = defineNativePlugin({
    name: 'direct-children',
    visitors: [
      defineVisitor(
        'VariableDeclaration',
        {
          declaratorEditing: true,
          children: { declarations: { route: 'VariableDeclarator' } },
        },
        path => {
          visits++;
          const child = path.getChildList('declarations', { filter: true })[0]!;
          if (previous) {
            assert.throws(
              () => path.removeDeclarators([previous!] as unknown as (typeof child)[]),
              /direct VariableDeclarator children/,
            );
            assert.throws(
              () => path.removeDeclarators([child, child]),
              /duplicate declarator node ID/,
            );
            path.removeDeclarators([]);
          }
          previous = child as unknown as NativeNodePath;
        },
      ),
    ],
  });
  assert.equal(
    transform(
      'var a=1;var b=2;',
      'input.js',
      defineNativePipeline({ phases: [{ name: 'edit', plugins: [plugin] }] }),
    ).status,
    'complete',
  );
  assert.equal(visits, 2);
});

test('capability cannot be borrowed from another visitor', () => {
  let visits = 0;
  const provider = removalPlugin([]);
  const consumer = defineNativePlugin({
    name: 'unauthorized',
    visitors: [
      defineVisitor('VariableDeclaration', {}, path => {
        visits++;
        // @ts-expect-error Intentionally exercise the runtime capability check.
        assert.throws(() => path.removeDeclarators([]), /undeclared declaratorEditing capability/);
      }),
    ],
  });
  assert.equal(
    transform(
      'var a=1;',
      'input.js',
      defineNativePipeline({ phases: [{ name: 'edit', plugins: [provider, consumer] }] }),
    ).status,
    'complete',
  );
  assert.equal(visits, 1);
});

test('rejects foreign and stale declarator paths', () => {
  let foreign: NativeNodePath | undefined;
  const save = defineNativePlugin({
    name: 'save',
    visitors: [
      defineVisitor(
        'VariableDeclaration',
        { declaratorEditing: true, children: { declarations: { route: 'VariableDeclarator' } } },
        path => {
          foreign = path.getChildList('declarations', {
            filter: true,
          })[0] as unknown as NativeNodePath;
        },
      ),
    ],
  });
  const initial = defineNativePipeline({ phases: [{ name: 'save', plugins: [save] }] });
  assert.equal(transform('var old=1;', 'old.js', initial).status, 'complete');
  let visits = 0;
  const use = defineNativePlugin({
    name: 'use',
    visitors: [
      defineVisitor(
        'VariableDeclaration',
        { declaratorEditing: true, children: { declarations: { route: 'VariableDeclarator' } } },
        path => {
          visits++;
          assert.ok(foreign);
          // The old session must not contribute a child even if its integer ID matches.
          assert.throws(
            () =>
              path.removeDeclarators([foreign] as unknown as Parameters<
                typeof path.removeDeclarators
              >[0]),
            /same phase\/session|session-closed|phase-ended/,
          );
        },
      ),
    ],
  });
  assert.equal(
    transform(
      'var next=2;',
      'next.js',
      defineNativePipeline({ phases: [{ name: 'edit', plugins: [use] }] }),
    ).status,
    'complete',
  );
  assert.equal(visits, 1);
  assert.equal(
    transform(
      'var old=1;',
      'old.js',
      defineNativePipeline({
        phases: [
          { name: 'save', plugins: [save] },
          { name: 'edit', plugins: [use] },
        ],
      }),
    ).status,
    'complete',
  );
  assert.equal(visits, 2);
});

test.each([
  'var x={value:7};let y=x\nvar a=1\n;[1].map(f)\n',
  'var x={value:7};let y=x\nvar a=1;\n(f)()',
  'var x={value:7};let y=x\nvar a\n(f)()',
])('removing all declarators preserves statement separation: %s', source => {
  const result = run(source, ['a']);
  let calls = 0;
  const y = new Function('f', `${result.code};return y;`)(() => {
    calls++;
  });
  assert.equal(calls, 1);
  assert.deepEqual(y, { value: 7 });
});

test('comments after a separating comma belong to the following declarator', () => {
  const result = run('var a=1, // about the following slot\n b=2;', ['b']);
  assert.ok(!result.code.includes('about the following slot'));
  assert.equal(new Function(`${result.code};return a;`)(), 1);
});
