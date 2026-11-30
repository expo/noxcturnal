import { expect, test } from 'vitest';
import { NativeTransformSession } from '../session';
import {
  codeFactory,
  containsProvenance,
  makeSourceFragment,
  makeStructuredCode,
  makeScopedBindingReference,
  makeBindingReference,
  realizeContent,
  realizedContentText,
  snapshotCopyCode,
  preservesCodeParts,
} from '../fragments';

test('structured source sections defer composed decisions until packing and retain fallback text', () => {
  const session = new NativeTransformSession('abc', 'sections.js');
  try {
    let child = false,
      compositions = 0;
    const section = makeStructuredCode(session, mode => {
      if (mode === 'compose') {
        compositions++;
        if (child) return [makeSourceFragment(session, 0, 1), '-child'];
      }
      return [makeSourceFragment(session, 0, 3)];
    });
    const product = codeFactory.template`(${section})`;
    expect(containsProvenance(section)).toBe(true);
    const realized = realizeContent(session, product);
    expect(realizedContentText(realized, session.source)).toBe('(abc)');
    expect(compositions).toBe(0);
    child = true;
    const result = session.commit([{ kind: 'AppendLeft', start: 3, end: 3, ...realized }]);
    expect(result.code).toBe('abc(a-child)');
    expect(compositions).toBe(1);
    expect(realizedContentText(realized, session.source)).toBe('(abc)');
  } finally {
    session.close();
  }
});

test('one opaque section shared by many copies is resolved once per packing', () => {
  const session = new NativeTransformSession('abc', 'repeated.js');
  try {
    let calls = 0;
    const section = makeStructuredCode(session, mode => {
      if (mode === 'compose') calls++;
      return [makeSourceFragment(session, 0, 1)];
    });
    const content = realizeContent(session, section);
    const edits = Array.from({ length: 100 }, () => ({
      kind: 'AppendLeft' as const,
      start: 3,
      end: 3,
      order: 0,
      ...content,
    }));
    expect(session.commit(edits).code).toBe('abc' + 'a'.repeat(100));
    expect(calls).toBe(1);
  } finally {
    session.close();
  }
});

test('snapshot replacement uses immutable fallback rather than queued structured composition', () => {
  const session = new NativeTransformSession('abc', 'snapshot.js');
  try {
    const section = makeStructuredCode(session, mode =>
      mode === 'snapshot' ? [makeSourceFragment(session, 0, 3)] : ['changed'],
    );
    expect(snapshotCopyCode(session, section)).toEqual([{ kind: 'snapshot', start: 0, end: 3 }]);
    expect(
      session.commit([
        { kind: 'AppendLeft', start: 3, end: 3, ...realizeContent(session, section) },
      ]).code,
    ).toBe('abcchanged');
  } finally {
    session.close();
  }
});

test('scoped capture references compose home cells while explicit text and snapshots stay canonical', () => {
  const session = new NativeTransformSession('value', 'captures.js');
  try {
    const scoped = makeScopedBindingReference(session, 0, 'value', () => ['_parent[0].value']);
    session.recordBindingRename(0, 'value', 'renamed');
    expect(scoped.text()).toBe('renamed');
    expect(snapshotCopyCode(session, scoped)).toEqual(['value']);
    expect(
      session.commit([{ kind: 'AppendLeft', start: 5, end: 5, ...realizeContent(session, scoped) }])
        .code,
    ).toBe('value_parent[0].value');
    expect(
      realizedContentText(
        realizeContent(session, makeBindingReference(session, 0, 'value')),
        session.source,
      ),
    ).toBe('renamed');
  } finally {
    session.close();
  }
});

test('structured sections validate session lifetime before resolving and reject cycles', () => {
  const session = new NativeTransformSession('abc', 'first.js'),
    foreign = new NativeTransformSession('abc', 'foreign.js');
  try {
    let resolutions = 0;
    const section = makeStructuredCode(session, () => {
      resolutions++;
      return ['x'];
    });
    expect(() => realizeContent(foreign, section)).toThrow('different transform');
    expect(() => snapshotCopyCode(foreign, section)).toThrow('different transform');
    expect(resolutions).toBe(0);
    const cycle = makeStructuredCode(session, () => [cycle]);
    expect(() => snapshotCopyCode(session, cycle)).toThrow('cyclic');
    expect(() =>
      session.commit([{ kind: 'AppendLeft', start: 3, end: 3, ...realizeContent(session, cycle) }]),
    ).toThrow('cyclic');
    session.beginPhase();
    expect(() => realizeContent(session, section)).toThrow('phase-ended');
    expect(() => snapshotCopyCode(session, section)).toThrow('phase-ended');
    expect(resolutions).toBe(0);
  } finally {
    session.close();
    foreign.close();
  }
});

test('hoisted declarations must preserve opaque section identity, not only matching fallback text', () => {
  const session = new NativeTransformSession('abc', 'identity.js');
  try {
    const section = makeStructuredCode(session, () => [makeSourceFragment(session, 0, 3)]);
    const expected = realizeContent(session, section);
    expect(
      preservesCodeParts(expected, realizeContent(session, codeFactory.template`(${section})`)),
    ).toBe(true);
    expect(preservesCodeParts(expected, { content: 'abc' })).toBe(false);
    const other = makeStructuredCode(session, () => [makeSourceFragment(session, 0, 3)]);
    expect(preservesCodeParts(expected, realizeContent(session, other))).toBe(false);
  } finally {
    session.close();
  }
});

test('source fragments cannot reuse coordinates after their session advances phase', () => {
  const session = new NativeTransformSession('abc', 'fragments.js');
  try {
    const source = makeSourceFragment(session, 0, 3);
    expect(realizedContentText(realizeContent(session, source), session.source)).toBe('abc');
    session.beginPhase();
    expect(() => realizeContent(session, source)).toThrow('phase-ended');
    expect(() => realizeContent(session, codeFactory.template`(${source})`)).toThrow('phase-ended');
  } finally {
    session.close();
  }
});
