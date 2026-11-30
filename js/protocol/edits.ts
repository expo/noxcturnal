import type { RuntimeContentPart } from './edit-parts';
import type { EditCommand } from '../types';
import { MISSING_VALUE, PARTS_TAG, alignToWord } from './constants';

/** Native compound ownership is private to the runtime's immutable edit batch. */
export interface EditOwnership {
  groupParent?: number;
  groupRange?: { start: number; end: number };
  selfCopy?: boolean;
  copyAtStart?: boolean;
}
export type InternalEditCommand = Omit<EditCommand, 'contentParts'> &
  EditOwnership & {
    contentParts?: readonly RuntimeContentPart[];
  };

const EDIT_KINDS: Record<EditCommand['kind'], number> = {
  Replace: 0,
  Remove: 1,
  AppendLeft: 2,
  PrependLeft: 3,
  AppendRight: 4,
  PrependRight: 5,
  AddSourceMapLocation: 6,
  Prefix: 7,
  Prologue: 8,
  Suffix: 9,
  Move: 10,
  ProgramEnd: 11,
};

const EDIT_MAPPINGS: Record<NonNullable<EditCommand['mapping']>, number> = {
  Sourceless: 0,
  AnchorStart: 1,
  AnchorBoundaries: 2,
  Identity: 3,
};

const GROUP_PARENT_FLAG = 0x40000000;
const SELF_COPY_FLAG = 0x20000000;
const GROUP_RANGE_FLAG = 0x10000000;
const COPY_AT_START_FLAG = 0x08000000;

function validateOffset(value: number): void {
  if (value >>> 0 !== value)
    throw new Error(`invalid edit offset ${value}: expected an unsigned 32-bit integer`);
}

type PackedPart = Exclude<
  NonNullable<InternalEditCommand['contentParts']>[number],
  { kind: 'structured-source' }
>;
export function flattenStructuredParts(
  parts: NonNullable<InternalEditCommand['contentParts']>,
  cache: Map<object, readonly PackedPart[]>,
  visiting: Set<object>,
): readonly PackedPart[] {
  const result: PackedPart[] = [];
  for (const part of parts) {
    if (typeof part === 'string' || !('kind' in part) || part.kind !== 'structured-source') {
      result.push(part);
      continue;
    }
    let resolved = cache.get(part);
    if (!resolved) {
      if (visiting.has(part)) throw new Error('cyclic structured source section');
      visiting.add(part);
      resolved = flattenStructuredParts(part.parts, cache, visiting);
      visiting.delete(part);
      cache.set(part, resolved);
    }
    for (const child of resolved) result.push(child);
  }
  return result;
}

export function packEdits(edits: readonly InternalEditCommand[]): Buffer {
  const structuredCache = new Map<object, readonly PackedPart[]>();
  const structuredVisiting = new Set<object>();
  const strings: string[] = [];
  const stringLengths: number[] = [];
  let asciiStrings = true;
  const addString = (value: string): number => {
    strings.push(value);
    const bytes = Buffer.byteLength(value);
    stringLengths.push(bytes);
    asciiStrings &&= bytes === value.length;
    return strings.length - 1;
  };
  const contentWords = new Uint32Array(edits.length);
  const nameIds: number[] = [];
  // Consecutive visitor edits often use the same label. Reuse its slab entry
  // without building a table that would slow down unique labels.
  let previousName: string | undefined;
  let previousNameId = 0;
  const partsData: number[] = [];
  let editWords = 0;
  let partsEntryCount = 0;
  for (let index = 0; index < edits.length; index++) {
    const edit = edits[index];
    const hadStructured =
      edit.contentParts?.some(
        part => typeof part !== 'string' && 'kind' in part && part.kind === 'structured-source',
      ) ?? false;
    const contentParts =
      edit.contentParts == null
        ? undefined
        : flattenStructuredParts(edit.contentParts, structuredCache, structuredVisiting);
    validateOffset(edit.start);
    validateOffset(edit.end);
    if (edit.groupParent != null) validateOffset(edit.groupParent);
    if (edit.groupRange) {
      validateOffset(edit.groupRange.start);
      validateOffset(edit.groupRange.end);
    }
    if (edit.copyAtStart != null && typeof edit.copyAtStart !== 'boolean')
      throw new Error('invalid copy-start affinity flag');
    if (edit.selfCopy != null && typeof edit.selfCopy !== 'boolean')
      throw new Error('invalid owned reconstruction flag');
    if (edit.coordinateSpace != null && edit.coordinateSpace !== 'original')
      throw new Error(
        `edit coordinate space ${edit.coordinateSpace} requires explicit translation before commit`,
      );
    if (edit.kind === 'Move') {
      for (const part of contentParts ?? []) {
        if (typeof part !== 'string' && !('kind' in part)) {
          validateOffset(part.start);
          validateOffset(part.end);
        }
      }
      if (edit.destination != null) validateOffset(edit.destination);
      contentWords[index] = edit.destination ?? MISSING_VALUE;
    } else if (contentParts != null) {
      if (
        (edit.mapping ?? 'Sourceless') === 'Sourceless' &&
        !edit.names?.length &&
        !hadStructured &&
        contentParts.every(part => typeof part === 'string')
      ) {
        // Batched, source-free contributions need one text payload, not a
        // separate native string and generated piece for every contribution.
        contentWords[index] = addString(contentParts.join(''));
      } else {
        contentWords[index] = PARTS_TAG | partsEntryCount++;
        partsData.push(contentParts.length);
        for (const part of contentParts) {
          if (typeof part === 'string') partsData.push(0, addString(part), 0);
          else if ('kind' in part && part.kind === 'binding-reference')
            partsData.push(0, addString(part.text), 0);
          else {
            validateOffset(part.start);
            validateOffset(part.end);
            partsData.push('kind' in part ? 2 : 1, part.start, part.end);
          }
        }
      }
    } else if (edit.content != null) {
      contentWords[index] = addString(edit.content);
    } else {
      contentWords[index] = MISSING_VALUE;
    }
    const names = edit.names;
    if (names?.length) {
      for (const name of names) {
        if (previousName === undefined || name !== previousName) {
          previousNameId = addString(name);
          previousName = name;
        }
        nameIds.push(previousNameId);
      }
    }
    editWords +=
      7 +
      (names?.length ?? 0) +
      (edit.groupParent == null ? 0 : 1) +
      (edit.groupRange == null ? 0 : 2);
  }
  const wordCount = 1 + editWords + partsData.length;
  const slabBytes = stringLengths.reduce((size, length) => size + length, 0);
  const wordsOffset = alignToWord(8 + strings.length * 4 + slabBytes);
  const data = Buffer.allocUnsafe(wordsOffset + wordCount * 4);
  data.writeUInt32LE(strings.length, 0);
  data.writeUInt32LE(wordsOffset, 4);
  for (let index = 0; index < strings.length; index++)
    data.writeUInt32LE(stringLengths[index], 8 + index * 4);
  const slabOffset = 8 + strings.length * 4;
  let stringOffset = slabOffset;
  // ASCII cannot form a surrogate pair across entries. Bound the temporary join
  // to a small slab; large and non-ASCII entries retain independent encoding.
  if (asciiStrings && slabBytes <= Buffer.poolSize)
    data.write(strings.join(''), stringOffset, slabBytes, 'utf8');
  else for (const value of strings) stringOffset += data.write(value, stringOffset, 'utf8');
  data.fill(0, slabOffset + slabBytes, wordsOffset);
  let wordIndex = 0;
  let nameCursor = 0;
  const words = new Uint32Array(wordCount);
  const write = (word: number) => {
    words[wordIndex++] = word;
  };
  write(1 + editWords);
  for (let index = 0; index < edits.length; index++) {
    const edit = edits[index];
    const nameCount = edit.names?.length ?? 0;
    write(
      EDIT_KINDS[edit.kind] |
        (edit.groupParent == null ? 0 : GROUP_PARENT_FLAG) |
        (edit.selfCopy ? SELF_COPY_FLAG : 0) |
        (edit.groupRange == null ? 0 : GROUP_RANGE_FLAG) |
        (edit.copyAtStart ? COPY_AT_START_FLAG : 0),
    );
    write(edit.start);
    write(edit.end);
    write(contentWords[index]);
    write(EDIT_MAPPINGS[edit.mapping ?? 'Sourceless']);
    write(edit.order ?? index);
    write(nameCount);
    for (let name = 0; name < nameCount; name++) write(nameIds[nameCursor++]);
    if (edit.groupParent != null) write(edit.groupParent);
    if (edit.groupRange) {
      write(edit.groupRange.start);
      write(edit.groupRange.end);
    }
  }
  for (const word of partsData) write(word);
  data.set(new Uint8Array(words.buffer, 0, words.byteLength), wordsOffset);
  return data;
}
