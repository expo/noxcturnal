import assert from 'node:assert/strict';
import { test } from 'vitest';

import { native } from '../binding';
import { packRouteManifest } from '../../protocol/manifest';

const manifest = () =>
  packRouteManifest(
    [
      {
        id: 0,
        pluginId: 0,
        order: 0,
        nodeType: 'Identifier',
        side: 'enter',
        predicates: {},
        payloadFields: ['name'],
      },
    ],
    true,
    true,
    (1 << 6) - 1,
  );
const source = `export function run(input = fallback) {
  const result = require('雪😀');
  return () => result + input;
}`;

test('syntax selection preserves parsed materialization identities and scope facts', () => {
  const raw = manifest();
  const selected = new native.NativeParsedSource(source, 'input.js');
  const direct = new native.NativeParsedSource(source, 'input.js');
  const facts = selected.syntaxFacts();
  assert.deepEqual(selected.syntaxFacts(), facts);
  const selectedSession = selected.materialize(raw, raw);
  const directSession = direct.materialize(raw, raw);
  try {
    assert.deepEqual(selectedSession.nextRoutedPacked(raw), directSession.nextRoutedPacked(raw));
    assert.deepEqual(
      selectedSession.nextRoutedPacked(raw, undefined, undefined, 0),
      directSession.nextRoutedPacked(raw, undefined, undefined, 0),
    );
    assert.deepEqual(
      selectedSession.queryBindings('result', undefined, false, false),
      directSession.queryBindings('result', undefined, false, false),
    );
    assert.throws(() => selected.syntaxFacts(), /parsed-source-consumed/);
    assert.throws(() => selected.materialize(raw, raw), /parsed-source-consumed/);
  } finally {
    selectedSession.close();
    directSession.close();
  }
});

test('syntax selection preserves stateless routing and early-error validation', () => {
  const raw = manifest();
  const parsed = new native.NativeParsedSource(source, 'input.js');
  parsed.syntaxFacts();
  assert.deepEqual(
    parsed.materializeRouted(raw),
    native.materializeRoutedBuffer(source, 'input.js', raw),
  );
  assert.throws(() => parsed.materializeRouted(raw), /parsed-source-consumed/);

  const invalid = new native.NativeParsedSource('let duplicate; let duplicate;', 'input.js');
  invalid.syntaxFacts();
  assert.throws(() => invalid.materializeRouted(raw), /duplicate|declared/i);
  assert.throws(() => invalid.syntaxFacts(), /parsed-source-consumed/);
});

test('repeated observations reuse only counts before retention or a native phase', () => {
  const input = 'var x; var x; function f(y) { x = y; return () => x + missing; }';
  const filename = 'input.cjs';
  for (const [parent, scope, fields] of [
    [false, false, ['name']],
    [false, false, ['name', 'read', 'write', 'global']],
    [true, false, ['name', 'read']],
    [false, true, ['name', 'bindingScopeId']],
  ] as const) {
    const route = packRouteManifest(
      [
        {
          id: 0,
          pluginId: 0,
          order: 0,
          nodeType: 'Identifier',
          side: 'enter',
          predicates: {},
          payloadFields: fields,
        },
      ],
      parent,
      scope,
    );
    const expected = native.materializeRoutedBuffer(input, filename, route);
    const observed = new native.NativeParsedSource(input, filename);
    assert.deepEqual(observed.observeRouted(route), expected);
    assert.deepEqual(observed.observeRouted(route), expected);
    const selected = new native.NativeParsedSource(input, filename);
    selected.syntaxFacts();
    const index = selected.materialize(route, route);
    const unselected = new native.NativeParsedSource(input, filename).materialize(route, route);
    try {
      assert.deepEqual(index.nextRoutedPacked(route), unselected.nextRoutedPacked(route));
      assert.deepEqual(
        index.nextRoutedPacked(route, undefined, undefined, 0),
        unselected.nextRoutedPacked(route, undefined, undefined, 0),
      );
    } finally {
      index.close();
      unselected.close();
    }
    const raw = manifest();
    const retained = observed.materialize(raw, raw);
    const fresh = new native.NativeParsedSource(input, filename).materialize(raw, raw);
    try {
      assert.deepEqual(retained.nextRoutedPacked(raw), fresh.nextRoutedPacked(raw));
      assert.deepEqual(
        retained.queryBindings('x', undefined, false, false),
        fresh.queryBindings('x', undefined, false, false),
      );
    } finally {
      retained.close();
      fresh.close();
    }
    const parsed = new native.NativeParsedSource(input, filename);
    assert.deepEqual(parsed.observeRouted(route), expected);
    const session = new native.NativePipelineSession(filename, input);
    const direct = new native.NativePipelineSession(filename, input);
    const options = [{ blockScoping: true, deadCodeElimination: true }];
    assert.deepEqual(
      session.runNativePhasesFromParsed(options, parsed),
      direct.runNativePhases(options),
    );
    assert.deepEqual(session.finish(), direct.finish());
    assert.throws(() => parsed.observeRouted(route), /consumed/);
  }
});
