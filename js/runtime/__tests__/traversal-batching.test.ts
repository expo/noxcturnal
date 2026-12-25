import { NativeTransformSession } from '../session';
import { expect, test, vi } from 'vitest';
import * as events from '../../protocol/events';
import { defineNativePipeline, defineNativePlugin, defineVisitor, transform } from '../../index';
import { compileNestedVisitor } from '../../pipeline/routes';

const references = (names: string[], seen: string[]) =>
  defineVisitor(
    { route: 'ReferencedIdentifier', where: { name: { oneOf: names } } },
    { fields: ['name'], scope: true, ancestry: { mode: 'parent' } },
    path => seen.push(String(path.node.name)),
  );

test('nested names reuse the plan but bind each list and handler independently', () => {
  const owner = defineNativePlugin({ name: 'owner', visitors: [] });
  const compile = (names: string[]) => compileNestedVisitor([references(names, [])], owner);
  const first = compile(['a']);
  for (const names of [['b', '𐐀'], [], ['a', 'a']]) {
    const next = compile(names);
    expect(next.capabilities).toBe(first.capabilities);
    expect(next.callbacks[0][0]).not.toBe(first.callbacks[0][0]);
    expect(next.manifest).toEqual(compileNestedVisitor([references(names, [])]).manifest);
  }
  expect(() => compile(Array(1025).fill('x'))).toThrow();
});

test('nested traversal preserves fresh state on the same source', () => {
  const seen: string[][] = [];
  const plugin = defineNativePlugin({
    name: 'dynamic',
    visitors: [
      defineVisitor(
        'Program',
        {
          controlFlow: ['nested-traverse'],
          nested: [references(['a'], [])],
        },
        path => {
          for (const names of [['a'], ['b', 'b'], [], ['𐐀']]) {
            const values: string[] = [];
            seen.push(values);
            path.traverse([references(names, values)]);
          }
        },
      ),
    ],
  });
  const pipeline = defineNativePipeline({ phases: [{ name: 'scan', plugins: [plugin] }] });
  for (let i = 0; i < 2; i++)
    expect(transform('a;b;a;𐐀;', 'x.js', pipeline).status).toBe('complete');
  expect(seen).toEqual([['a', 'a'], ['b'], [], ['𐐀'], ['a', 'a'], ['b'], [], ['𐐀']]);
});

test('same projection keeps fresh phase views and reverse exit delivery', () => {
  const visits: string[] = [];
  const views = new Set<unknown>();
  const phases = [0, 1, 2].map(i => ({
    name: 'read' + i,
    plugins: [0, 1].map(j =>
      defineNativePlugin({
        name: 'p' + i + j,
        visitors: [
          defineVisitor(
            'Identifier',
            { fields: ['name'] },
            {
              enter(p) {
                if (j === 0) {
                  expect(views.has(p.node)).toBe(false);
                  views.add(p.node);
                }
                visits.push(i + ':' + j + '+' + p.node.name);
              },
              exit(p) {
                visits.push(i + ':' + j + '-' + p.node.name);
              },
            },
          ),
        ],
      }),
    ),
  }));
  const result = transform('a;b;'.repeat(20), 'x.js', defineNativePipeline({ phases }));
  expect(result.status).toBe('complete');
  expect(visits).toEqual(
    [0, 1, 2].flatMap(i =>
      Array.from('ab'.repeat(20)).flatMap(n => ['0+', '1+', '1-', '0-'].map(k => i + ':' + k + n)),
    ),
  );
});

test('an intervening edit invalidates replay', () => {
  const names: string[] = [];
  const phases = [0, 1, 2].map(i => ({
    name: 'read' + i,
    plugins: [
      defineNativePlugin({
        name: 'p' + i,
        visitors: [
          defineVisitor('Identifier', { fields: ['name'] }, p => {
            names.push(String(p.node.name));
            if (i === 1) p.replaceWith('changed');
          }),
        ],
      }),
    ],
  }));
  expect(transform('initial;'.repeat(32), 'x.js', defineNativePipeline({ phases })).status).toBe(
    'complete',
  );
  expect(names).toEqual([...Array(64).fill('initial'), ...Array(32).fill('changed')]);
});

test('record only predicted repeated projections and replay only completed deliveries', () => {
  const original = events.dispatchRoutedEvents;
  const modes: string[] = [];
  const spy = vi
    .spyOn(events, 'dispatchRoutedEvents')
    .mockImplementation((batch, handlers, onEvent) => {
      modes.push(batch.replay ? 'replay' : batch.recordReplay ? 'record' : 'packed');
      original(batch, handlers, onEvent);
    });
  try {
    const run = (count: number, size = 32, withApply = false, scope = false) => {
      modes.length = 0;
      const phases = Array.from({ length: count }, (_, i) => ({
        name: 'read' + i,
        plugins: [
          defineNativePlugin({
            name: 'p' + i,
            ...(withApply ? { apply() {} } : {}),
            visitors: [defineVisitor('Identifier', { fields: ['name'], scope }, () => {})],
          }),
        ],
      }));
      transform('a;'.repeat(size), 'input.js', defineNativePipeline({ phases }));
      return modes;
    };
    expect(run(1)).toEqual(['packed']);
    expect(run(3)).toEqual(['record', 'replay', 'replay']);
    expect(run(2, 31)).toEqual(['packed', 'packed']);
    expect(run(2, 32, true)).toEqual(['packed', 'packed']);
    expect(run(3, 40, false, true)).toEqual(['packed', 'packed', 'packed']);
    expect(run(2, 8193)).toEqual(['packed', 'packed']);
  } finally {
    spy.mockRestore();
  }
});

test('rebinding ordered visitor slots preserves alias intersections and evicts old shapes', () => {
  const owner = defineNativePlugin({ name: 'slots', visitors: [] });
  const group = (names: string[]) => [
    references(names, []),
    defineVisitor(
      'Identifier',
      { where: { name: { oneOf: names } }, fields: ['name'] },
      { enter() {}, exit() {} },
    ),
  ];
  const first = compileNestedVisitor(group(['one']), owner);
  for (const names of [[], ['a', 'b', 'a'], ['𐐀']]) {
    const next = compileNestedVisitor(group(names), owner);
    expect(next.capabilities).toBe(first.capabilities);
    const cold = compileNestedVisitor(group(names));
    expect(next.routes).toEqual(cold.routes);
    expect(next.manifest).toEqual(cold.manifest);
    expect(next.callbacks).toHaveLength(3);
    for (let i = 0; i < 3; i++) expect(next.callbacks[i][0]).not.toBe(first.callbacks[i][0]);
  }
  compileNestedVisitor([references(['other'], [])], owner);
  expect(compileNestedVisitor(group(['again']), owner).capabilities).not.toBe(first.capabilities);
});

test('alternating predicates in one session agree with independently packed deliveries', () => {
  const dispatch = events.dispatchRoutedEvents;
  const run = (packed: boolean) => {
    const visits: string[] = [];
    const modes: string[] = [];
    const spy = vi
      .spyOn(events, 'dispatchRoutedEvents')
      .mockImplementation((batch, handlers, onEvent) => {
        if (packed) {
          batch.replay = undefined;
          batch.recordReplay = false;
          batch.staticProjection = false;
        }
        modes.push(batch.replay ? 'replay' : batch.recordReplay ? 'record' : 'packed');
        dispatch(batch, handlers, onEvent);
      });
    try {
      const phases = ['a', 'a', 'b', 'b', 'a', 'a'].map((name, i) => ({
        name: 'read' + i,
        plugins: [
          defineNativePlugin({
            name: 'plugin' + i,
            visitors: [
              defineVisitor(
                { route: 'Identifier', where: { name: { oneOf: [name] } } },
                { fields: ['name', 'read'] },
                {
                  enter(p) {
                    visits.push(i + '+' + p.node.name + ':' + p.node.read);
                  },
                  exit(p) {
                    visits.push(i + '-' + p.node.name);
                  },
                },
              ),
            ],
          }),
        ],
      }));
      const result = transform('a;b;'.repeat(40), 'input.js', defineNativePipeline({ phases }));
      expect(result.status).toBe('complete');
      expect(visits).toHaveLength(480);
      return { result, visits, modes };
    } finally {
      spy.mockRestore();
    }
  };
  const packed = run(true);
  const replay = run(false);
  expect(replay.modes).toContain('replay');
  expect(replay.result).toEqual(packed.result);
  expect(replay.visits).toEqual(packed.visits);
});

test('scalar replay retains a separate node cache only when a phase can query it', () => {
  const spy = vi.spyOn(NativeTransformSession.prototype, 'replaceProjectedEvent');
  try {
    for (const scope of [false, true]) {
      spy.mockClear();
      const phases = [0, 1, 2].map(i => ({
        name: 'read' + i,
        plugins: [
          defineNativePlugin({
            name: 'p' + i,
            visitors: [
              defineVisitor('Identifier', { fields: ['name'], scope: scope && i === 2 }, p => {
                expect(p.node.name).toBe('a');
              }),
            ],
          }),
        ],
      }));
      expect(transform('a;'.repeat(40), 'input.js', defineNativePipeline({ phases })).status).toBe(
        'complete',
      );
      expect(spy.mock.calls.length > 0).toBe(scope);
    }
  } finally {
    spy.mockRestore();
  }
});
