import { expect, test } from 'vitest';
import type { InternalEditCommand as EditCommand } from '../../protocol/edits';
import { createEditor } from '../editor';
import { NativeTransformSession } from '../session';

function sessionWithIntervals(intervals: readonly number[]) {
  const session = new NativeTransformSession('abcd', 'group-roles.js');
  session.traversalIntervals = () => Uint32Array.from(intervals);
  return session;
}

const schedules = [
  ['E', 'P', 'C'],
  ['E', 'C', 'P'],
  ['P', 'E', 'C'],
  ['P', 'C', 'E'],
  ['C', 'E', 'P'],
  ['C', 'P', 'E'],
] as const;
for (const schedule of schedules)
  test(`same-node scope prologue composes through extraction in ${schedule.join('-')} order`, () => {
    const session = sessionWithIntervals([0, 5, 1, 4]);
    const groups: Record<'E' | 'P' | 'C', EditCommand[]> = {
      E: [
        {
          kind: 'AppendLeft',
          start: 4,
          end: 4,
          order: 0,
          contentParts: ['parent(', { start: 1, end: 4 }, ')|'],
        },
        { kind: 'Replace', start: 0, end: 4, order: 0, content: 'OUT' },
      ],
      P: [
        {
          kind: 'AppendLeft',
          start: 1,
          end: 1,
          order: 1,
          contentParts: ['P;'],
          mapping: 'AnchorStart',
          copyAtStart: true,
        },
        { kind: 'AppendLeft', start: 1, end: 1, order: 1, content: '' },
      ],
      C: [
        {
          kind: 'AppendLeft',
          start: 4,
          end: 4,
          order: 2,
          contentParts: ['child(', { start: 1, end: 3 }, ')|'],
        },
        { kind: 'Replace', start: 1, end: 3, order: 2, content: 'CH' },
      ],
    };
    try {
      for (const role of schedule) {
        if (role === 'E') session.registerExtractionGroup(0, 0, groups.E);
        else if (role === 'P')
          session.registerExtractionGroup(0, 1, groups.P, { start: 0, end: 4 }, 'scope-prologue');
        else session.registerExtractionGroup(1, 2, groups.C);
      }
      session.finalizeExtractionGroups();
      expect(groups.E[0].groupParent).toBeUndefined();
      expect(groups.P.every(edit => edit.groupParent === 0)).toBe(true);
      expect(groups.C.every(edit => edit.groupParent === 1)).toBe(true);
      const edits = schedule.flatMap(role => groups[role]);
      expect(createEditor(session, edits, 'roles', () => 3).toString()).toBe(
        'OUTparent(P;CHd)|child(bc)|',
      );
    } finally {
      session.close();
    }
  });

test('same source coordinates do not grant ownership to different native nodes', () => {
  const session = sessionWithIntervals([0, 1, 2, 3]);
  const first: EditCommand[] = [{ kind: 'Replace', start: 0, end: 4, content: 'first' }];
  const second: EditCommand[] = [{ kind: 'AppendLeft', start: 0, end: 0, content: 'second' }];
  try {
    session.registerExtractionGroup(0, 0, first, { start: 0, end: 4 });
    session.registerExtractionGroup(1, 1, second, { start: 0, end: 4 }, 'scope-prologue');
    session.finalizeExtractionGroups();
    expect(first[0].groupParent).toBeUndefined();
    expect(second[0].groupParent).toBeUndefined();
  } finally {
    session.close();
  }
});

test('same-node unrelated peer groups are rejected rather than composed', () => {
  const session = sessionWithIntervals([0, 1]);
  const edit = (): EditCommand[] => [{ kind: 'Replace', start: 0, end: 4, content: 'x' }];
  try {
    session.registerExtractionGroup(0, 0, edit());
    expect(() => session.registerExtractionGroup(0, 1, edit())).toThrow('same native owner');
    session.registerExtractionGroup(0, 2, edit(), { start: 0, end: 4 }, 'scope-prologue');
    expect(() =>
      session.registerExtractionGroup(0, 3, edit(), { start: 0, end: 4 }, 'scope-prologue'),
    ).toThrow('same native owner');
    expect(() => session.registerExtractionGroup(0, 0, edit())).toThrow('already registered');
  } finally {
    session.close();
  }
});

test('owner identity roles expire at the phase boundary and reject unknown nodes', () => {
  const session = sessionWithIntervals([0, 1]);
  const edits: EditCommand[] = [{ kind: 'Replace', start: 0, end: 4, content: 'x' }];
  try {
    const previous = session.phaseToken;
    session.registerExtractionGroup(0, 0, edits);
    expect(() => session.registerExtractionGroup(1, 1, edits)).toThrow('unknown extraction owner');
    session.beginPhase();
    expect(() => session.assertActive(previous)).toThrow('phase-ended');
    expect(() => session.registerExtractionGroup(0, 0, edits)).not.toThrow();
  } finally {
    session.close();
  }
  expect(() => session.registerExtractionGroup(0, 1, edits)).toThrow();
});

test('group finalization is linear after sorting and cached until registration changes', () => {
  const count = 4096;
  const session = new NativeTransformSession('x', 'groups.js');
  const intervals = Uint32Array.from({ length: count * 2 }, (_, index) =>
    index % 2 === 0 ? index / 2 : count * 2 - (index - 1) / 2,
  );
  session.traversalIntervals = () => intervals;
  let writes = 0;
  const parents = new Array<number | undefined>(count);
  try {
    for (let nodeId = count - 1; nodeId >= 0; nodeId--) {
      const edit: EditCommand = {
        kind: 'AppendLeft',
        start: 0,
        end: 0,
        content: '',
        set groupParent(parent: number | undefined) {
          writes++;
          parents[nodeId] = parent;
        },
      };
      session.registerExtractionGroup(nodeId, nodeId, [edit]);
    }
    expect(writes).toBe(count);
    session.finalizeExtractionGroups();
    expect(writes).toBe(count * 2);
    expect(parents).toEqual(
      Array.from({ length: count }, (_, id) => (id === 0 ? undefined : id - 1)),
    );
    session.finalizeExtractionGroups();
    expect(writes).toBe(count * 2);
    session.unregisterExtractionGroup(1);
    session.finalizeExtractionGroups();
    expect(parents[2]).toBe(0);
    expect(writes).toBe(count * 3 - 1);
  } finally {
    session.close();
  }
});
