import { native } from '../../native/binding';
import { originalPositionFor, TraceMap } from '@jridgewell/trace-mapping';
import { expect, test, vi } from 'vitest';
import {
  defineNativePipeline,
  defineNativePlugin,
  defineVisitor,
  transform,
  type NativeNodePath,
} from '../../index';

const source = `function outer(x) {
  return function a() {
    return function b() {
      return function c() {
        return x + 1;
      };
    };
  };
}`;

for (const side of ['enter', 'exit'] as const) {
  test(`composes three nested extractions on ${side} with repeated copies, sibling edits and maps`, () => {
    let visits = 0;
    const extract = (path: Pick<NativeNodePath, 'scope' | 'context' | 'extractFunction'>) => {
      visits++;
      const closure = path.scope.generateUid('closure');
      const moved = path.scope.getProgramParent().generateUid('moved');
      const extracted = path.extractFunction({ closure: { parameter: closure } });
      extracted.hoist({
        declaration: path.context.code
          .template`var ${moved} = ${extracted.code}; var ${moved}Copy = ${extracted.code};`,
        replacement: `${moved}.bind(null, [${extracted.captures.join(',')}])`,
      });
    };
    const result = transform(
      source,
      'nested.js',
      defineNativePipeline({
        phases: [
          {
            name: 'extract',
            plugins: [
              defineNativePlugin({
                name: 'nested',
                visitors: [
                  defineVisitor(
                    'FunctionExpression',
                    { extraction: true, scope: true },
                    side === 'enter' ? extract : { exit: extract },
                  ),
                ],
              }),
              defineNativePlugin({
                name: 'inner-edit',
                visitors: [defineVisitor('NumericLiteral', {}, path => path.replaceWith('2'))],
              }),
            ],
          },
        ],
      }),
      { sourceMapMode: 'character' },
    );
    expect(result.status).toBe('complete');
    if (result.status !== 'complete') throw new Error('unexpected extraction bailout');
    expect(visits).toBe(3);
    expect(new Function(`${result.code};return outer(5)()()();`)()).toBe(7);
    const generated = result.code.indexOf('return x + 2');
    expect(generated).toBeGreaterThanOrEqual(0);
    const prefix = result.code.slice(0, generated).split('\n');
    const trace = originalPositionFor(
      new TraceMap({ version: 3, sources: ['nested.js'], ...result.map }),
      {
        line: prefix.length,
        column: prefix.at(-1)!.length,
      },
    );
    expect(trace.line).toBe(5);
    expect(trace.column).toBe(8);
  });
}

test("sibling extractions do not become each other's owning group", () => {
  let visits = 0;
  const result = transform(
    'function outer(x){ return [function a(){return x+1;}, function b(){return x+2;}]; }',
    'siblings.js',
    defineNativePipeline({
      phases: [
        {
          name: 'extract',
          plugins: [
            defineNativePlugin({
              name: 'siblings',
              visitors: [
                defineVisitor('FunctionExpression', { extraction: true, scope: true }, path => {
                  visits++;
                  const moved = path.scope.getProgramParent().generateUid('moved');
                  const extracted = path.extractFunction({
                    closure: { parameter: path.scope.generateUid('closure') },
                  });
                  extracted.hoist({
                    declaration: path.context.code.template`var ${moved}=${extracted.code};`,
                    replacement: `${moved}.bind(null,[x])`,
                  });
                }),
              ],
            }),
          ],
        },
      ],
    }),
  );
  expect(result.status).toBe('complete');
  if (result.status !== 'complete') throw new Error('unexpected extraction bailout');
  expect(visits).toBe(2);
  expect(new Function(`${result.code};return outer(5).map(fn=>fn());`)()).toEqual([6, 7]);
});

test('an unrelated edit partially straddling a copied body still throws', () => {
  const start = source.indexOf('function c') + 'function'.length;
  const end = source.indexOf('return x') + 'return x'.length;
  expect(() =>
    transform(
      source,
      'conflict.js',
      defineNativePipeline({
        phases: [
          {
            name: 'extract',
            plugins: [
              defineNativePlugin({
                name: 'nested',
                visitors: [
                  defineVisitor('FunctionExpression', { extraction: true, scope: true }, path => {
                    const moved = path.scope.getProgramParent().generateUid('moved');
                    const extracted = path.extractFunction({
                      closure: { parameter: path.scope.generateUid('closure') },
                    });
                    extracted.hoist({
                      declaration: path.context.code.template`var ${moved}=${extracted.code};`,
                      replacement: `${moved}.bind(null,[x])`,
                    });
                  }),
                ],
              }),
              defineNativePlugin({
                name: 'unrelated',
                pre(context) {
                  context.editor.overwrite(start, end, 'something');
                },
              }),
            ],
          },
        ],
      }),
    ),
  ).toThrow(/partially overlaps|overlapping edits/);
});

test('convergent retries do not drop a root group referenced by a child', async () => {
  const { commitWithDedupe } = await import('../editor');
  const edits: import('../../protocol/edits').InternalEditCommand[] = [];
  for (const order of [2, 0]) {
    edits.push({
      kind: 'Prologue',
      start: 0,
      end: 0,
      order,
      contentParts: ['copy ', { start: 0, end: 3 }],
    });
    edits.push({ kind: 'Replace', start: 0, end: 3, order, content: 'outer' });
  }
  edits.push({
    kind: 'Prologue',
    start: 0,
    end: 0,
    order: 1,
    groupParent: 0,
    contentParts: [{ start: 1, end: 2 }],
  });
  edits.push({ kind: 'Replace', start: 1, end: 2, order: 1, groupParent: 0, content: 'inner' });
  let calls = 0;
  expect(() =>
    commitWithDedupe(edits, () => {
      calls++;
      throw new Error('overlapping edits at 0..3 and 0..3');
    }),
  ).toThrow('overlapping');
  expect(calls).toBe(1);
});

test('ordered singleton retries protect a referenced parent that arrives later', async () => {
  const { commitWithDedupe } = await import('../editor');
  const edits: import('../../protocol/edits').InternalEditCommand[] = [
    { kind: 'Replace', start: 0, end: 3, order: 0, content: 'outer' },
    { kind: 'Replace', start: 1, end: 2, order: 1, groupParent: 2, content: 'inner' },
    { kind: 'Replace', start: 0, end: 3, order: 2, content: 'outer' },
  ];
  let calls = 0;
  expect(() =>
    commitWithDedupe(edits, () => {
      calls++;
      throw new Error('overlapping edits at 0..3 and 0..3');
    }),
  ).toThrow('overlapping');
  expect(calls).toBe(1);
});

test('registering independent extraction groups does not rescan every existing pair', async () => {
  const { NativeTransformSession } = await import('../session');
  const count = 100;
  const data = new Uint32Array(count * 2);
  for (let index = 0; index < count; index++) {
    data[index * 2] = index * 2;
    data[index * 2 + 1] = index * 2 + 1;
  }
  let reads = 0;
  const intervals = new Proxy(data, {
    get(target, key) {
      if (typeof key === 'string' && /^\d+$/.test(key)) reads++;
      return Reflect.get(target, key, target);
    },
  });
  const session = new NativeTransformSession('', 'groups.js');
  session.traversalIntervals = () => intervals;
  try {
    for (let index = 0; index < count; index++)
      session.registerExtractionGroup(index, index, [
        { kind: 'Replace', start: 0, end: 0, content: '' },
      ]);
    expect(reads).toBeLessThan(8 * count * count);
  } finally {
    session.close();
  }
});

test('program payloads retain source ranges instead of flattening nested copies', () => {
  const depth = 40;
  const source = `function outer(x){return ${'function(){return '.repeat(depth)}x${'}'.repeat(depth)}}`;
  const operations = native.NativePipelineSession.prototype as InstanceType<
    typeof native.NativePipelineSession
  >;
  const commits = vi.spyOn(operations, 'commitDecoded');
  let visits = 0;
  try {
    const result = transform(
      source,
      'nested.js',
      defineNativePipeline({
        phases: [
          {
            name: 'extract',
            plugins: [
              defineNativePlugin({
                name: 'extract',
                visitors: [
                  defineVisitor('FunctionExpression', { extraction: true, scope: true }, path => {
                    visits++;
                    const extracted = path.planFunctionExtraction().emit({
                      mode: 'environment',
                      environment: { parameter: path.scope.generateUid('env') },
                    });
                    const factory = path.scope.generateUid('factory');
                    extracted.hoist({
                      declaration: path.context.code.template`var ${factory}=${extracted.code};`,
                      replacement: extracted.instantiate(factory),
                    });
                  }),
                ],
              }),
            ],
          },
        ],
      }),
    );
    expect(visits).toBe(depth);
    if (result.status !== 'complete') throw new Error('unexpected nested bailout');
    let ranges = 0;
    expect(commits).toHaveBeenCalled();
    for (const [data] of commits.mock.calls) {
      const wordsOffset = data.readUInt32LE(4);
      const word = (index: number) => data.readUInt32LE(wordsOffset + index * 4);
      let cursor = word(0);
      while (wordsOffset + cursor * 4 < data.length) {
        const count = word(cursor++);
        for (let index = 0; index < count; index++, cursor += 3) if (word(cursor) === 1) ranges++;
      }
    }
    expect(ranges).toBeGreaterThanOrEqual(depth);
    expect(
      new Function(
        `${result.code};let value=outer(41);for(let i=0;i<${depth};i++)value=value();return value;`,
      )(),
    ).toBe(41);
  } finally {
    commits.mockRestore();
  }
});
