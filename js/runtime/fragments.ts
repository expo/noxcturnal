import type {
  Code,
  CodeFactory,
  CodeFragment,
  CompositeFragment,
  NativeNodePath,
  SourceFragment,
  BindingReferenceFragment,
  CopiedExpression,
  ExpressionCopyTarget,
} from '../contracts/visitor';
import type { DeferredIdentifierPart } from '../types';
import type {
  RuntimeContentPart as EditContentPart,
  DeferredStructuredPart,
} from '../protocol/edit-parts';
import { native } from '../native/binding';
import type { NativeTransformSession } from './session';

const STRUCTURED_CODE = new WeakMap<
  CodeFragment,
  {
    session: NativeTransformSession;
    phase: object;
    resolve: (mode: 'compose' | 'snapshot') => readonly Code[];
    part: DeferredStructuredPart;
    preserveSnapshot?: boolean;
  }
>();
function structuredSequence(parts: readonly Code[]): Code {
  const content: (string | Exclude<Code, string | { kind: 'composite' }>)[] = [];
  for (const part of parts) {
    if (typeof part !== 'string' && 'kind' in part && part.kind === 'composite')
      for (const child of part.parts) content.push(child);
    else content.push(part);
  }
  return { kind: 'composite', parts: content };
}
/** Internal source recipe: preserve ownership until every same-phase edit is registered. */
export function makeStructuredCode(
  session: NativeTransformSession,
  resolve: (mode: 'compose' | 'snapshot') => readonly Code[],
): CodeFragment {
  const phase = session.phaseToken;
  let rendering = false;
  const text = () => {
    session.assertActive(phase);
    if (rendering) throw new Error('cyclic structured code');
    rendering = true;
    try {
      return realizedContentText(
        realizeContent(session, structuredSequence(resolve('snapshot'))),
        session.source,
      );
    } finally {
      rendering = false;
    }
  };
  const part: DeferredStructuredPart = Object.freeze({
    kind: 'structured-source',
    get parts() {
      session.assertActive(phase);
      const value = realizeContent(session, structuredSequence(resolve('compose')));
      return value.contentParts ?? [value.content];
    },
    get text() {
      return text();
    },
  });
  const fragment: CodeFragment = Object.freeze({
    get code() {
      return text();
    },
    mapping: 'sourceless',
  });
  STRUCTURED_CODE.set(fragment, { session, phase, resolve, part });
  return fragment;
}
const PHASE_ANCHORS = new WeakMap<
  CodeFragment,
  { session: NativeTransformSession; phase: object }
>();
/** Carry a phase-owned auxiliary effect through templates and isolated copies. */
export function makeCodeDependency(
  session: NativeTransformSession,
  activate: () => void,
): CodeFragment {
  session.registerCodeDependency();
  const fragment = makeStructuredCode(session, () => []);
  const recipe = STRUCTURED_CODE.get(fragment)!;
  const phase = session.phaseToken;
  let activated = false;
  const part: DeferredStructuredPart = Object.freeze({
    kind: 'structured-source',
    parts: [],
    text: '',
    activate() {
      session.assertActive(phase);
      if (activated) return;
      activate();
      activated = true;
    },
  });
  STRUCTURED_CODE.set(fragment, { ...recipe, part, preserveSnapshot: true });
  return fragment;
}
export function makePhaseAnchor(session: NativeTransformSession): CodeFragment {
  const phase = session.phaseToken;
  const fragment: CodeFragment = Object.freeze({
    get code() {
      session.assertActive(phase);
      return '';
    },
    mapping: 'sourceless',
  });
  PHASE_ANCHORS.set(fragment, { session, phase });
  return fragment;
}
export function validatePhaseAnchor(session: NativeTransformSession, fragment: CodeFragment): void {
  const owner = PHASE_ANCHORS.get(fragment) ?? STRUCTURED_CODE.get(fragment);
  if (!owner) return;
  if (owner.session !== session) throw new Error('phase fragment belongs to a different transform');
  session.assertActive(owner.phase);
}
const SCOPED_BINDING_CODE = new WeakMap<BindingReferenceFragment, CodeFragment>();
const BINDING_CODE_FRAGMENTS = new WeakSet<BindingReferenceFragment>();
const BINDING_CODE_PARTS = new WeakMap<BindingReferenceFragment, DeferredIdentifierPart>();
const BINDING_NAME_PARTS = new WeakMap<
  NativeTransformSession,
  { phase: object; scopes: Map<number, Map<string, DeferredIdentifierPart>> }
>();
const BINDING_NAME_FRAGMENTS = new WeakSet<BindingReferenceFragment>();
const BINDING_FRAGMENT_SESSIONS = new WeakMap<BindingReferenceFragment, NativeTransformSession>();
const BINDING_FRAGMENT_PHASES = new WeakMap<BindingReferenceFragment, object>();
const SOURCE_FRAGMENT_PHASES = new WeakMap<SourceFragment, object>();
const BINDING_PARTS = new WeakMap<
  NativeTransformSession,
  { phase: object; scopes: Map<number, Map<string, DeferredIdentifierPart>> }
>();

export function makeScopedBindingReference(
  session: NativeTransformSession,
  scopeId: number,
  name: string,
  resolveCompose: () => readonly Code[],
): BindingReferenceFragment {
  const reference = makeBindingReference(session, scopeId, name);
  const plain = makeBindingReference(session, scopeId, name);
  SCOPED_BINDING_CODE.set(
    reference,
    makeStructuredCode(session, mode => (mode === 'snapshot' ? [plain] : resolveCompose())),
  );
  return reference;
}

export function makeBindingReference(
  session: NativeTransformSession,
  scopeId: number,
  name: string,
  displayName = false,
  code?: () => string,
): BindingReferenceFragment {
  const token = session.phaseToken;
  const reject = (): never => {
    throw new Error('binding reference carries semantic identity; use code.template or .text()');
  };
  const fragment: BindingReferenceFragment = Object.freeze({
    kind: 'binding-reference',
    binding: Object.freeze({ scopeId, name }),
    text() {
      session.assertActive(token);
      return code
        ? code()
        : displayName
          ? session.bindingDisplayName(scopeId, name)
          : session.bindingSpelling(scopeId, name);
    },
    toString: reject,
    [Symbol.toPrimitive]: reject,
  });
  if (code) BINDING_CODE_FRAGMENTS.add(fragment);
  BINDING_FRAGMENT_SESSIONS.set(fragment, session);
  BINDING_FRAGMENT_PHASES.set(fragment, token);
  return fragment;
}

export function validateCodePhase(
  session: NativeTransformSession,
  value: Code | readonly Code[],
): void {
  const visiting = new Set<object>();
  const visit = (part: Code): void => {
    if (typeof part === 'string') return;
    if (!('kind' in part)) {
      validatePhaseAnchor(session, part);
      return;
    }
    if (visiting.has(part)) throw new Error('cyclic code fragment');
    visiting.add(part);
    if (part.kind === 'composite') for (const child of part.parts) visit(child);
    else if (part.kind === 'expression-copy') {
      const owner = EXPRESSION_COPIES.get(part);
      if (!owner || owner.session !== session)
        throw new Error('expression copy belongs to a different phase');
      session.assertActive(owner.phase);
    } else if (part.kind === 'binding-reference') {
      if (BINDING_FRAGMENT_SESSIONS.get(part) !== session)
        throw new Error('binding reference belongs to a different phase');
      session.assertActive(BINDING_FRAGMENT_PHASES.get(part));
    } else if (SOURCE_FRAGMENT_SESSIONS.get(part) === session)
      session.assertActive(SOURCE_FRAGMENT_PHASES.get(part));
    visiting.delete(part);
  };
  if (isFragmentList(value)) for (const part of value) visit(part);
  else visit(value);
}

const SOURCE_FRAGMENT_SESSIONS = new WeakMap<SourceFragment, NativeTransformSession>();

const EXPRESSION_COPIES = new WeakMap<
  CopiedExpression,
  { session: NativeTransformSession; phase: object; parts: readonly EditContentPart[] }
>();
const COPY_TARGETS = new WeakMap<
  ExpressionCopyTarget,
  { session: NativeTransformSession; phase: object; nodeId: number }
>();
export function makeExpressionCopyTarget(
  session: NativeTransformSession,
  nodeId: number,
): ExpressionCopyTarget {
  if (!Number.isInteger(nodeId) || nodeId < 0 || nodeId > 0xffffffff)
    throw new Error('invalid expression-copy node ID');
  const target = Object.freeze({ kind: 'expression-copy-target' as const }) as ExpressionCopyTarget;
  COPY_TARGETS.set(target, { session, phase: session.phaseToken, nodeId });
  return target;
}
export function expressionCopyTargetId(
  session: NativeTransformSession,
  target: ExpressionCopyTarget,
): number {
  const value = COPY_TARGETS.get(target);
  if (!value || value.session !== session) throw new Error('foreign expression-copy target');
  session.assertActive(value.phase);
  return value.nodeId;
}

export type RealizedContent =
  | { content: string; contentParts?: undefined }
  | { content?: undefined; contentParts: EditContentPart[] };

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
  if (first != null && typeof first !== 'string' && !('kind' in first)) {
    let end = first.end;
    let index = 1;
    for (; index < parts.length; index++) {
      const next = parts[index];
      if (next === '') continue;
      if (typeof next === 'string' || 'kind' in next || next.start !== end) break;
      end = next.end;
    }
    if (index === parts.length) return source.slice(first.start, end);
  }
  return parts
    .map(part =>
      typeof part === 'string'
        ? part
        : 'kind' in part && part.kind === 'binding-reference'
          ? part.text
          : 'kind' in part && part.kind === 'structured-source'
            ? part.text
            : source.slice(part.start, part.end),
    )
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
  SOURCE_FRAGMENT_PHASES.set(fragment, session.phaseToken);
  return fragment;
}

export function sourceFragmentBelongsTo(
  fragment: SourceFragment,
  session: NativeTransformSession,
): boolean {
  return SOURCE_FRAGMENT_SESSIONS.get(fragment) === session;
}

export function makeCopiedExpression(
  session: NativeTransformSession,
  parts: EditContentPart[],
): CopiedExpression {
  const reject = (): never => {
    throw new Error('expression copy is opaque; interpolate it with code.template');
  };
  const value = Object.freeze({
    kind: 'expression-copy' as const,
    toString: reject,
    [Symbol.toPrimitive]: reject,
  }) as unknown as CopiedExpression;
  EXPRESSION_COPIES.set(value, { session, phase: session.phaseToken, parts: Object.freeze(parts) });
  return value;
}

/** Freeze replacements against input provenance, never the phase's queued edits/aliases. */
export function snapshotCopyCode(session: NativeTransformSession, value: Code): EditContentPart[] {
  const parts: EditContentPart[] = [];
  const visiting = new Set<object>();
  const append = (value: Code): void => {
    if (typeof value === 'string') {
      parts.push(value);
      return;
    }
    if (visiting.has(value)) throw new Error('cyclic expression-copy replacement');
    visiting.add(value);
    if (!('kind' in value)) {
      validatePhaseAnchor(session, value);
      const recipe = STRUCTURED_CODE.get(value);
      if (recipe?.preserveSnapshot) parts.push(recipe.part);
      else if (recipe) for (const child of recipe.resolve('snapshot')) append(child);
      else parts.push(value.code);
    } else if (value.kind === 'composite') {
      for (const part of value.parts) append(part);
    } else if (value.kind === 'expression-copy') {
      const copy = EXPRESSION_COPIES.get(value);
      if (!copy || copy.session !== session) throw new Error('foreign expression-copy replacement');
      session.assertActive(copy.phase);
      parts.push(...copy.parts);
    } else if (value.kind === 'source') {
      if (SOURCE_FRAGMENT_SESSIONS.get(value) !== session)
        throw new Error('foreign source replacement');
      session.assertActive(SOURCE_FRAGMENT_PHASES.get(value));
      parts.push(Object.freeze({ kind: 'snapshot', start: value.start, end: value.end }));
    } else {
      if (BINDING_FRAGMENT_SESSIONS.get(value) !== session)
        throw new Error('foreign binding replacement');
      session.assertActive(BINDING_FRAGMENT_PHASES.get(value));
      parts.push(
        BINDING_NAME_FRAGMENTS.has(value) || BINDING_CODE_FRAGMENTS.has(value)
          ? value.text()
          : value.binding.name,
      );
    }
    visiting.delete(value);
  };
  append(value);
  return parts;
}

export function realizeContent(
  session: NativeTransformSession,
  value: Code | readonly Code[],
  prefix = '',
  suffix = '',
): RealizedContent {
  if (typeof value === 'string' && !prefix && !suffix) return { content: value };
  validateCodePhase(session, value);
  const parts: EditContentPart[] = [];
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
      if (part.kind === 'expression-copy') {
        const copy = EXPRESSION_COPIES.get(part)!;
        parts.push(...copy.parts);
        hasCopy = true;
        return;
      }
      if (part.kind === 'binding-reference') {
        const scoped = SCOPED_BINDING_CODE.get(part);
        if (scoped) {
          push(scoped);
          return;
        }
        if (BINDING_CODE_FRAGMENTS.has(part)) {
          let deferred = BINDING_CODE_PARTS.get(part);
          if (!deferred) {
            deferred = Object.freeze({
              kind: 'binding-reference' as const,
              scopeId: part.binding.scopeId,
              name: part.binding.name,
              get text() {
                return part.text();
              },
            });
            BINDING_CODE_PARTS.set(part, deferred);
          }
          parts.push(deferred);
          hasCopy = true;
          return;
        }
        const table = BINDING_NAME_FRAGMENTS.has(part) ? BINDING_NAME_PARTS : BINDING_PARTS;
        let cache = table.get(session);
        if (!cache || cache.phase !== session.phaseToken) {
          cache = { phase: session.phaseToken, scopes: new Map() };
          table.set(session, cache);
        }
        let names = cache.scopes.get(part.binding.scopeId);
        if (!names) cache.scopes.set(part.binding.scopeId, (names = new Map()));
        let deferred = names.get(part.binding.name);
        if (!deferred) {
          deferred = Object.freeze({
            kind: 'binding-reference',
            scopeId: part.binding.scopeId,
            name: part.binding.name,
            get text() {
              return part.text();
            },
          });
          names.set(part.binding.name, deferred);
        }
        parts.push(deferred);
        hasCopy = true;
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
    validatePhaseAnchor(session, part);
    const structured = STRUCTURED_CODE.get(part);
    if (structured) {
      parts.push(structured.part);
      hasCopy = true;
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
  const merged: EditContentPart[] = [];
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

export function isProvenanceCode(value: Code): boolean {
  return typeof value !== 'string' && ('kind' in value || STRUCTURED_CODE.has(value));
}

export function containsProvenance(value: Code | NativeNodePath): boolean {
  if (typeof value === 'string') return false;
  if ('getSource' in value) return true;
  if (!('kind' in value)) return PHASE_ANCHORS.has(value) || STRUCTURED_CODE.has(value);
  return value.kind !== 'composite' || value.parts.some(part => containsProvenance(part));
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
      const composite: CompositeFragment['parts'][number][] = [];
      parts.forEach((part, index) => {
        if (part) composite.push(part);
        if (index >= values.length) return;
        const value = values[index]!;
        const resolved: Code =
          typeof value !== 'string' && 'getSource' in value ? value.getSource() : value;
        if (typeof resolved === 'string' || !('kind' in resolved)) composite.push(resolved);
        else if (resolved.kind !== 'composite') composite.push(resolved);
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
  a: readonly EditContentPart[],
  b: readonly EditContentPart[],
): boolean {
  return (
    a.length === b.length &&
    a.every((part, index) => {
      const other = b[index];
      if (typeof part === 'string' || typeof other === 'string') return part === other;
      if ('kind' in part || 'kind' in other) {
        if (
          'kind' in part &&
          part.kind === 'snapshot' &&
          'kind' in other &&
          other.kind === 'snapshot'
        )
          return part.start === other.start && part.end === other.end;
        return part === other;
      }
      return part.start === other.start && part.end === other.end;
    })
  );
}

export function preservesCodeParts(expected: RealizedContent, actual: RealizedContent): boolean {
  const parts = actual.contentParts ?? [];
  return (expected.contentParts ?? []).every(part => {
    if (typeof part === 'string') return true;
    if ('kind' in part) return part.kind !== 'structured-source' || parts.includes(part);
    return parts.some(
      copy =>
        typeof copy !== 'string' &&
        !('kind' in copy) &&
        copy.start === part.start &&
        copy.end === part.end,
    );
  });
}

export function makeBindingNameReference(
  session: NativeTransformSession,
  scopeId: number,
  name: string,
): BindingReferenceFragment {
  const fragment = makeBindingReference(session, scopeId, name, true);
  BINDING_NAME_FRAGMENTS.add(fragment);
  return fragment;
}

export function makeBindingNameCode(
  session: NativeTransformSession,
  scopeId: number,
  name: string,
  code: () => string,
): BindingReferenceFragment {
  const fragment = makeBindingReference(session, scopeId, name, false, code);
  return fragment;
}
