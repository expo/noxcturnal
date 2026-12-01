import assert from 'node:assert/strict';
import { test } from 'vitest';

import { classify } from '../../index';
import { classifyForTransform, parserFilename, sourceHints } from '../classification';

test('loads the Noxcturnal binding and classifies parser routes', () => {
  assert.deepEqual(classify('fixture.tsx', 'const view = <View />').syntax, 'tsx');
  assert.equal(classify('fixture.js', '// @flow\nconst x: number = 1').supported, false);
});

test('classifies filenames, parser overrides, and lazy source hints', () => {
  assert.equal(parserFilename('fixture.js', 'tsx'), 'fixture.tsx');
  assert.equal(parserFilename('fixture.d.ts', 'dts'), 'fixture.d.ts');
  assert.equal(parserFilename('fixture.mjs', 'auto'), 'fixture.mjs');
  assert.equal(classifyForTransform('fixture.d.ts', '').syntax, 'dts');
  assert.equal(classifyForTransform('fixture.unknown', '').reason, 'unknown-extension');
  assert.equal(classifyForTransform('fixture.js', '', 'jsx').syntax, 'jsx');

  const hints = sourceHints('import value from "pkg"; process.env.NODE_ENV;');
  assert.equal(hints.has('import'), true);
  assert.equal(hints.has('require'), false);
  assert.equal(hints.size, 2);
  assert.deepEqual([...hints], ['process.env', 'import']);
  assert.deepEqual([...hints.keys()], ['process.env', 'import']);
  assert.deepEqual([...hints.values()], ['process.env', 'import']);
  assert.deepEqual(
    [...hints.entries()],
    [
      ['process.env', 'process.env'],
      ['import', 'import'],
    ],
  );
  const visited: string[] = [];
  hints.forEach(value => visited.push(value));
  assert.deepEqual(visited, ['process.env', 'import']);
});

test.each([
  ['/app/.env', '/app/.env.jsx'],
  ['', 'input.jsx'],
  ['C:.env', 'C:input.jsx'],
  ['/dir.with.dots/', '/dir.with.dots/input.jsx'],
  ['virtual:pkg.part/', 'virtual:pkg.part/input.jsx'],
  ['/app/.env.local', '/app/.env.jsx'],
  ['/app/.env.development.local', '/app/.env.development.jsx'],
  ['/app/.anything.unknown', '/app/.anything.jsx'],
  ['/dir.with.dots/source', '/dir.with.dots/source.jsx'],
  ['C:\\dir.with.dots\\.env', 'C:\\dir.with.dots\\.env.jsx'],
  ['/app/source.es6', '/app/source.jsx'],
])('parser overrides retain a basename for %s', (filename, expected) => {
  assert.equal(parserFilename(filename, 'jsx'), expected);
});

test.each(['/app/.d', 'input.D.TS', 'input.d.d.ts', 'thing.d.css.ts', 'C:\\foo.d.bar\\index.ts'])(
  'explicit ts does not select declaration syntax for %s',
  filename => {
    assert.equal(classifyForTransform(parserFilename(filename, 'ts'), '').syntax, 'ts');
  },
);
