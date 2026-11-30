import type {
  Code,
  CodeFactory,
  CodeFragment,
  CompositeFragment,
  NativeNodePath,
  SourceFragment,
} from '../contracts/visitor';
import { native } from '../native/binding';
import type { NativeTransformSession } from './session';

const SOURCE_FRAGMENT_SESSIONS = new WeakMap<SourceFragment, NativeTransformSession>();

export type RealizedContent =
  | { content: string; contentParts?: undefined }
  | { content?: undefined; contentParts: (string | { start: number; end: number })[] };

export interface IntentRegistration {
  owner: string;
  realized: RealizedContent;
  phase: object;
  /** Registration-time text for comparison across immutable phase sources.
   * Same-phase copies retain structural identity and stay deferred at commit. */
  text: string;
  start?: number;
  end?: number;
}

/** Resolve only requested fragments against their immutable registration source. */
export function realizedContentText(value: RealizedContent, source: string): string {
  if (value.content != null) return value.content;
  const parts = value.contentParts;
  const first = parts[0];
  // A contiguous sequence needs only one slice. Mixed fragments retain the
  // ordinary join, and the deferred edit representation remains unchanged.
  if (first != null && typeof first !== 'string') {
    let end = first.end;
    let index = 1;
    for (; index < parts.length; index++) {
      const next = parts[index];
      if (next === '') continue;
      if (typeof next === 'string' || next.start !== end) break;
      end = next.end;
    }
    if (index === parts.length) return source.slice(first.start, end);
  }
  return parts
    .map(part => (typeof part === 'string' ? part : source.slice(part.start, part.end)))
    .join('');
}

export function identicalRealizedContent(a: RealizedContent, b: RealizedContent): boolean {
  if (a.content != null || b.content != null) return a.content === b.content;
  return identicalContentParts(a.contentParts, b.contentParts);
}

export function makeSourceFragment(
  session: NativeTransformSession,
  start: number,
  end: number,
): SourceFragment {
  const reject = (): never => {
    throw new Error(
      `source fragment ${start}..${end} carries provenance and cannot be used as text; ` +
        'interpolate it with code.template`...` (or pass it to replaceWith) to keep provenance, ' +
        'or call .text() to copy it as plain text',
    );
  };
  const fragment: SourceFragment = Object.freeze({
    kind: 'source',
    start,
    end,
    text: () => session.source.slice(start, end),
    toString: reject,
    [Symbol.toPrimitive]: reject,
  });
  SOURCE_FRAGMENT_SESSIONS.set(fragment, session);
  return fragment;
}

export function sourceFragmentBelongsTo(
  fragment: SourceFragment,
  session: NativeTransformSession,
): boolean {
  return SOURCE_FRAGMENT_SESSIONS.get(fragment) === session;
}

export function realizeContent(
  session: NativeTransformSession,
  value: Code | readonly Code[],
  prefix = '',
  suffix = '',
): RealizedContent {
  if (typeof value === 'string' && !prefix && !suffix) return { content: value };
  const parts: (string | { start: number; end: number })[] = [];
  let hasCopy = false;
  const push = (part: Code): void => {
    if (typeof part === 'string') {
      if (part) parts.push(part);
      return;
    }
    if ('kind' in part) {
      if (part.kind === 'composite') {
        for (const inner of part.parts) push(inner);
        return;
      }
      if (SOURCE_FRAGMENT_SESSIONS.get(part) === session) {
        parts.push({ start: part.start, end: part.end });
        hasCopy = true;
      } else {
        if (part.text()) parts.push(part.text());
      }
      return;
    }
    if (part.code) parts.push(part.code);
  };
  if (prefix) parts.push(prefix);
  if (isFragmentList(value)) {
    value.forEach((part, index) => {
      if (index > 0) parts.push('\n');
      push(part);
    });
  } else {
    push(value);
  }
  if (suffix) parts.push(suffix);
  if (!hasCopy) return { content: parts.join('') };
  const merged: (string | { start: number; end: number })[] = [];
  let strings: string[] = [];
  const flushStrings = (): void => {
    if (strings.length) merged.push(strings.join(''));
    strings = [];
  };
  for (const part of parts) {
    if (typeof part === 'string') strings.push(part);
    else {
      flushStrings();
      merged.push(part);
    }
  }
  flushStrings();
  return { contentParts: merged };
}

export function isProvenanceCode(value: Code): value is SourceFragment | CompositeFragment {
  return typeof value !== 'string' && 'kind' in value;
}

export function containsProvenance(value: Code | NativeNodePath): boolean {
  if (typeof value === 'string') return false;
  if ('getSource' in value) return true;
  if (!('kind' in value)) return false;
  return value.kind === 'source' || value.parts.some(part => containsProvenance(part));
}

export function isFragmentList(value: Code | readonly Code[]): value is readonly Code[] {
  return Array.isArray(value);
}

export const codeFactory: CodeFactory = {
  identifier(name) {
    native.validateIdentifier(name);
    return { code: name, mapping: 'sourceless' };
  },
  moduleExportName(name, kind) {
    if (kind === 'identifier' && !native.isIdentifierName(name))
      throw new Error(`Invalid module export identifier: ${name}`);
    const quoted = kind === 'string' || !native.isIdentifierName(name);
    const code = quoted ? JSON.stringify(name) : name;
    if (quoted) native.validateStatements(`export { __noxcturnal__ as ${code} };`, 'js');
    return { code, mapping: 'sourceless' };
  },
  stringLiteral: value => ({ code: JSON.stringify(value), mapping: 'sourceless' }),
  literal(value) {
    return {
      code:
        typeof value === 'bigint'
          ? `${value}n`
          : value === null
            ? 'null'
            : typeof value === 'string'
              ? JSON.stringify(value)
              : typeof value === 'number'
                ? Object.is(value, -0)
                  ? '(-0)'
                  : Number.isNaN(value)
                    ? '(0/0)'
                    : value === Infinity
                      ? '(1/0)'
                      : value === -Infinity
                        ? '(-1/0)'
                        : String(value)
                : String(value),
      mapping: 'sourceless',
    };
  },
  template(parts, ...values) {
    if (values.some(containsProvenance)) {
      const composite: (string | CodeFragment | SourceFragment)[] = [];
      parts.forEach((part, index) => {
        if (part) composite.push(part);
        if (index >= values.length) return;
        const value = values[index]!;
        const resolved: Code =
          typeof value !== 'string' && 'getSource' in value ? value.getSource() : value;
        if (typeof resolved === 'string' || !('kind' in resolved)) composite.push(resolved);
        else if (resolved.kind === 'source') composite.push(resolved);
        else composite.push(...resolved.parts);
      });
      return { kind: 'composite', parts: composite };
    }
    const chunks: string[] = [];
    for (let index = 0; index < parts.length; index++) {
      chunks.push(parts[index]);
      if (index < values.length) appendSourcelessFragment(chunks, values[index] as Code);
    }
    return {
      code: chunks.join(''),
      mapping: 'sourceless',
    };
  },
  parseExpression(code, parserMode) {
    native.validateExpression(code, parserMode === 'auto' ? undefined : parserMode);
    return { code, mapping: 'anchor-boundaries' };
  },
  parseStatements(code, parserMode) {
    native.validateStatements(code, parserMode === 'auto' ? undefined : parserMode);
    return { code, mapping: 'anchor-boundaries' };
  },
};

function appendSourcelessFragment(chunks: string[], fragment: Code): void {
  if (typeof fragment === 'string') chunks.push(fragment);
  else if ('kind' in fragment && fragment.kind === 'composite') {
    for (const part of fragment.parts) appendSourcelessFragment(chunks, part);
  } else chunks.push((fragment as CodeFragment).code);
}

export function identicalContentParts(
  a: readonly (string | { start: number; end: number })[],
  b: readonly (string | { start: number; end: number })[],
): boolean {
  return (
    a.length === b.length &&
    a.every((part, index) => {
      const other = b[index];
      if (typeof part === 'string' || typeof other === 'string') return part === other;
      return part.start === other.start && part.end === other.end;
    })
  );
}
