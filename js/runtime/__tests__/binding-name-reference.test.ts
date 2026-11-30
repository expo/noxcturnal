import { expect, test } from 'vitest';
import { NativeTransformSession } from '../session';
import {
  identicalRealizedContent,
  makeBindingNameReference,
  makeBindingReference,
  realizeContent,
  realizedContentText,
  snapshotCopyCode,
} from '../fragments';

test('deferred display names preserve hygiene names and follow later public renames', () => {
  const session = new NativeTransformSession('let value=1', 'names.js');
  try {
    const identifier = makeBindingReference(session, 0, 'value');
    const display = makeBindingNameReference(session, 0, 'value');
    const identifierCode = realizeContent(session, identifier);
    const displayCode = realizeContent(session, display);
    expect(identicalRealizedContent(identifierCode, displayCode)).toBe(false);
    expect(
      identicalRealizedContent(
        displayCode,
        realizeContent(session, makeBindingNameReference(session, 0, 'value')),
      ),
    ).toBe(true);
    session.recordBindingRename(0, 'value', '_value');
    expect(realizedContentText(identifierCode, session.source)).toBe('_value');
    expect(realizedContentText(displayCode, session.source)).toBe('_value');
    session.preserveBindingName(0, 'value', 'value');
    expect(realizedContentText(identifierCode, session.source)).toBe('_value');
    expect(realizedContentText(displayCode, session.source)).toBe('value');
    session.recordBindingRename(0, 'value', 'userValue');
    expect(realizedContentText(identifierCode, session.source)).toBe('userValue');
    expect(realizedContentText(displayCode, session.source)).toBe('userValue');
    expect(snapshotCopyCode(session, display)).toEqual(['userValue']);
    expect(snapshotCopyCode(session, identifier)).toEqual(['value']);
    session.preserveBindingName(0, 'value', 'preserved');
    expect(realizedContentText(displayCode, session.source)).toBe('preserved');
  } finally {
    session.close();
  }
});

test('display-name preservation uses scope identities and expires at the phase boundary', () => {
  const session = new NativeTransformSession('let value=1', 'names.js');
  try {
    const outer = makeBindingNameReference(session, 0, 'value');
    const inner = makeBindingNameReference(session, 1, 'value');
    session.recordBindingRename(0, 'value', '_outer');
    session.recordBindingRename(1, 'value', '_inner');
    session.preserveBindingName(0, 'value', 'value');
    expect(outer.text()).toBe('value');
    expect(inner.text()).toBe('_inner');
    const realized = realizeContent(session, outer);
    session.beginPhase();
    expect(() => outer.text()).toThrow('phase-ended');
    expect(() => snapshotCopyCode(session, inner)).toThrow('phase-ended');
    expect(() => realizedContentText(realized, session.source)).toThrow('phase-ended');
    expect(makeBindingNameReference(session, 0, 'value').text()).toBe('value');
  } finally {
    session.close();
  }
});
