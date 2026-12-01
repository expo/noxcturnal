import { objectOwnerReplacement } from './extraction-object-owner';
import {
  classMethodInstallation,
  validateClassMethodInstallation,
  objectMethodReplacement,
} from './extraction-method';
import { createClassMethodKeyLog, loggedClassMethodInstallation } from './extraction-class';
import {
  createClassContextualKey,
  createClassFieldContextualKey,
} from './extraction-class-context';
import {
  renameExtractionBinding,
  markFunctionExtractionName,
  functionExtractionNameWrapper,
} from './extraction-hygiene';
import { makeCodeDependency } from './fragments';
import type { NativeExtractionContextualKey } from '../native/binding';
import type {
  FunctionEnvironmentOptions,
  EnvironmentExtractedFunction,
} from '../contracts/visitor';
import {
  makeStructuredCode,
  makeScopedBindingReference,
  makeBindingNameReference,
  validatePhaseAnchor,
} from './fragments';
import type { RuntimeContentPart as EditContentPart } from '../protocol/edit-parts';
import type { InternalEditCommand as EditCommand } from '../protocol/edits';
import type {
  FunctionCapture,
  FunctionExtractionOptions,
  FunctionExtractionPlanOptions,
  FunctionExtractionPlan,
  ExtractedFunction,
} from '../contracts/visitor';
import { makePhaseAnchor, preservesCodeParts } from './fragments';
import type { TraversalEvent } from '../protocol/events';
import type { NodeCache } from './node-cache';
import { native } from '../native/binding';
import { EDIT_OWNER, type OwnedEdit } from './editor';
import { CHILD_ROLES, FIELD_KEY_IDS } from '../generated/event-schema';
import { alias, array } from '../pipeline/route-utils';
import {
  isFragmentList,
  isProvenanceCode,
  makeSourceFragment,
  realizeContent,
  makeBindingReference,
  validateCodePhase,
  makeCopiedExpression,
  expressionCopyTargetId,
  snapshotCopyCode,
  realizedContentText,
  type RealizedContent,
  sourceFragmentBelongsTo,
} from './fragments';
import type {
  ControlFlowCapability,
  NativeEvent,
  NativeFieldKey,
  NodeOfType,
  NodeSummary,
  NodeView,
  QueryResult,
  SourceLocation,
} from '../types';
import {
  NativeTransformError,
  type ChildContract,
  type ChildAccessOptions,
  type Code,
  type CodeFragment,
  type CompositeFragment,
  type DefinedVisitor,
  type NativeBinding,
  type MethodExtractionInstallation,
  type NativeNodePath,
  type NodePathView,
  type NativeScope,
  type PluginContext,
  type SnapshotOptions,
  type SourceFragment,
  type BindingReferenceFragment,
  type ExpressionCopyOptions,
  type CopiedExpression,
} from '../contracts/visitor';
import type { NativeTransformSession } from './session';
import type { RouteCapabilities } from '../pipeline/types';

export type { RouteCapabilities } from '../pipeline/types';

export function childRoleIsDeclared(roles: readonly string[], requestedRole: string): boolean {
  return roles.includes(requestedRole);
}

/** Identifier and static/computed member nodes are the only patterns `matchesPattern` can match. */
function patternField(type: string): 'name' | 'memberPath' | undefined {
  if (type === 'Identifier') return 'name';
  if (type === 'StaticMemberExpression' || type === 'ComputedMemberExpression') return 'memberPath';
  return undefined;
}

export function eventIsSkipped(event: NativeEvent, skipped: SkipState | undefined): boolean {
  if (!skipped) return false;
  const position =
    (event as TraversalEvent).traversalEnd != null
      ? event.sequence
      : skipped.intervals?.[event.id * 2];
  if (position == null) throw new Error('missing structural skip bounds');
  const active = skipped.active;
  if (active) {
    if (position > active.start && position < active.end) return true;
    if (event.side === 'exit' && event.id === active.id) {
      skipped.active = undefined;
      return false;
    }
  }
  const ranges = skipped.ranges;
  while (skipped.cursor < ranges.length && ranges[skipped.cursor].end <= position) {
    skipped.cursor++;
  }
  const range = ranges[skipped.cursor];
  if (!range || position < range.start || position >= range.end) return false;
  skipped.active = range;
  if (position === range.start) return false;
  return true;
}

export type SkipRange = { id: number; start: number; end: number };
export type SkipState = {
  intervals?: Uint32Array;
  ranges: SkipRange[];
  cursor: number;
  active?: SkipRange;
};

export function resetSkippedTraversal(skipped: SkipState | undefined): void {
  if (!skipped) return;
  skipped.cursor = 0;
  skipped.active = undefined;
}

function addSkippedRange(
  state: PathState,
  id: number,
  start: number,
  end: number,
  intervals?: Uint32Array,
): void {
  const skipped = (state.skipped ??= { ranges: [], cursor: 0 });
  if (intervals) skipped.intervals = intervals;
  const ranges = skipped.ranges;
  const last = ranges.at(-1);
  if (!last || last.end <= start) {
    const range = { id, start, end };
    ranges.push(range);
    skipped.active = range;
    skipped.cursor = Math.min(skipped.cursor, ranges.length - 1);
    return;
  }
  if (last.start <= start) {
    // The existing interval owns the earlier traversal root.
    if (end > last.end) last.end = end;
    skipped.active = last;
    skipped.cursor = Math.min(skipped.cursor, ranges.length - 1);
    return;
  }
  let index = ranges.findIndex(range => range.end > start);
  if (index < 0) index = ranges.length;
  let mergedId = id;
  let mergedStart = start;
  let mergedEnd = end;
  let removeEnd = index;
  while (removeEnd < ranges.length && ranges[removeEnd].start < mergedEnd) {
    if (ranges[removeEnd].start < mergedStart) mergedId = ranges[removeEnd].id;
    mergedStart = Math.min(mergedStart, ranges[removeEnd].start);
    mergedEnd = Math.max(mergedEnd, ranges[removeEnd].end);
    removeEnd++;
  }
  const range = { id: mergedId, start: mergedStart, end: mergedEnd };
  ranges.splice(index, removeEnd - index, range);
  skipped.active = range;
  skipped.cursor = Math.min(skipped.cursor, index);
}

export type PathState = { stopped: boolean; skipped?: SkipState };
export type PathRuntime = {
  session: NativeTransformSession;
  phaseToken: object;
  context: PluginContext;
  edits: OwnedEdit[];
  ownerIdentity?: object;
  owner: string;
  nextOrder: () => number;
  state: PathState;
  nested: (target: NativeEvent, visitor: readonly DefinedVisitor<any>[], value: any) => void;
  widen: (target: NativeEvent, types: string[], scopeOnly: boolean) => void;
  parent: (target: NativeEvent, id: number, ancestryDepth: number) => NativeNodePath | null;
  child: (
    target: NativeEvent,
    ancestryDepth: number,
    role: string,
    contract?: ChildContract,
    filter?: boolean,
  ) => NativeNodePath | null;
  children: (
    target: NativeEvent,
    ancestryDepth: number,
    role?: string,
    contract?: ChildContract,
    filter?: boolean,
  ) => NativeNodePath[];
  allowsAncestry: () => boolean;
  allowsScope: () => boolean;
  scopeCache: Map<number, NativeScope> | undefined;
  programScope: NativeScope | undefined;
  pathCache: NodeCache<NativeNodePath> | undefined;
  cacheAncestorPaths: boolean;
  ancestryDepthLimit: number;
  assertControl: (capability: ControlFlowCapability) => void;
  capabilities: RouteCapabilities;
};
function childAccessFilter(options: ChildAccessOptions | undefined): boolean {
  if (options === undefined) return false;
  if (options == null || typeof options.filter !== 'boolean')
    throw new Error('child access requires a boolean filter option');
  return options.filter;
}

export function makePath(
  runtime: PathRuntime,
  event: NativeEvent,
  ancestryDepth = 0,
  deliveredRoute = false,
  children?: Readonly<Record<string, ChildContract>>,
  fields?: readonly NativeFieldKey[],
): NativeNodePath {
  return new NodePathImpl(runtime, event, ancestryDepth, deliveredRoute, children, fields);
}

type EnvironmentHandle = {
  path: NodePathImpl;
  phase: object;
  plan: ReturnType<NativeTransformSession['functionExtractionPlan']>;
  expected: ReturnType<typeof realizeContent>;
  claimed(): boolean;
  claim(): void;
};
const ENVIRONMENT_FACTORY_HANDLES = new WeakMap<CompositeFragment, EnvironmentHandle>();
const METHOD_VALUE_REPLACEMENTS = new WeakMap<CodeFragment, number>();

function containsMethodValueReplacement(value: Code, owner: number): boolean {
  if (typeof value === 'string') return false;
  const identity = 'code' in value ? METHOD_VALUE_REPLACEMENTS.get(value) : undefined;
  if (identity != null && identity !== owner)
    throw new Error('method value replacement belongs to a different property');
  let found = identity != null;
  if ('kind' in value && value.kind === 'composite')
    for (const part of value.parts) found = containsMethodValueReplacement(part, owner) || found;
  return found;
}
const ENVIRONMENT_FACTORY_MARKERS = new WeakMap<
  CodeFragment,
  { handle: EnvironmentHandle; parts: CompositeFragment['parts'] }
>();
const EXTRACTION_SUPER_PROBES = new WeakMap<
  NativeTransformSession,
  { phase: object; name: string; reference?: string; edit?: OwnedEdit; referenceActive?: boolean }
>();
const EXTRACTION_CONTEXT_KEYS = new WeakMap<
  NativeTransformSession,
  { phase: object; names: Map<number, Code> }
>();
const EXTRACTION_ADDITION_ARRAYS = new WeakMap<OwnedEdit, OwnedEdit[]>();
const PENDING_EXTRACTION_CLASS_CONTENTS = new WeakMap<OwnedEdit, Code>();
const PENDING_EXTRACTION_CLASS_EDITS = new WeakMap<
  NativeTransformSession,
  { phase: object; edits: Map<number, OwnedEdit[]> }
>();
function combineExtractionCode(values: readonly Code[]): CompositeFragment {
  const parts: CompositeFragment['parts'][number][] = [];
  for (const value of values) {
    if (typeof value !== 'string' && 'kind' in value && value.kind === 'composite')
      for (const part of value.parts) parts.push(part);
    else parts.push(value);
  }
  return Object.freeze({ kind: 'composite', parts: Object.freeze(parts) });
}
const INSTALLED_EXTRACTION_OWNERS = new WeakMap<
  NativeTransformSession,
  { phase: object; ids: Set<number> }
>();
const ENVIRONMENT_HANDLES = new WeakMap<EnvironmentExtractedFunction, EnvironmentHandle>();
const EXTRACTION_NAME_PROLOGUES = new WeakMap<
  NativeTransformSession,
  { phase: object; owners: Map<number, { insert: OwnedEdit; parts: Code[] }> }
>();
const EXTRACTION_NAME_PRODUCTS = new WeakMap<
  CompositeFragment,
  { path: NodePathImpl; claim(): void }
>();
type NativeExtractionHome = NonNullable<
  ReturnType<NativeTransformSession['functionExtractionPlan']>['environment']['home']
>;
const ANONYMOUS_EXTRACTION_CLASSES = new WeakMap<
  NativeTransformSession,
  { phase: object; names: Map<number, string>; installed: Set<number> }
>();
function anonymousExtractionClassNames(session: NativeTransformSession) {
  let state = ANONYMOUS_EXTRACTION_CLASSES.get(session);
  if (!state || state.phase !== session.phaseToken) {
    state = { phase: session.phaseToken, names: new Map(), installed: new Set() };
    ANONYMOUS_EXTRACTION_CLASSES.set(session, state);
  }
  return state;
}
type InstalledExtractionContext = {
  id: number;
  parameter: string;
  environment: boolean;
  plan: EnvironmentHandle['plan'];
  bridges: Map<number, Map<string, number>>;
  captures: Map<number, Map<string, number>>;
  claimed(): boolean;
};
const EXTRACTION_ENVIRONMENTS = new WeakMap<
  NativeTransformSession,
  {
    phase: object;
    functions: Map<number, InstalledExtractionContext[]>;
  }
>();
function extractionContexts(session: NativeTransformSession) {
  let state = EXTRACTION_ENVIRONMENTS.get(session);
  if (!state || state.phase !== session.phaseToken) {
    state = { phase: session.phaseToken, functions: new Map() };
    EXTRACTION_ENVIRONMENTS.set(session, state);
  }
  return state.functions;
}
function parentExtraction(session: NativeTransformSession, id: number, scopeId: number) {
  const contexts = extractionContexts(session);
  let scope = session.scopeParentId(session.ownedScopeId(id) ?? scopeId);
  while (scope != null) {
    const owner = session.scopeMetadata(scope)?.ownerId;
    if (owner != null && owner !== id) {
      const context = contexts.get(owner)?.find(entry => entry.claimed());
      if (context) return context;
    }
    scope = session.scopeParentId(scope);
  }
  return undefined;
}
function captureReference(
  session: NativeTransformSession,
  id: number,
  scope: number,
  bindingScope: number,
  name: string,
) {
  const plain = makeBindingReference(session, bindingScope, name);
  return makeScopedBindingReference(session, bindingScope, name, () => {
    const parent = parentExtraction(session, id, scope);
    if (parent?.environment) {
      const index = parent.captures.get(bindingScope)?.get(name);
      if (index != null) return [`(0,${parent.parameter}[${index}].value)`];
    }
    return [plain];
  });
}
function captureCell(
  session: NativeTransformSession,
  id: number,
  scope: number,
  bindingScope: number,
  name: string,
  writable: boolean,
): CodeFragment {
  const reference = makeBindingReference(session, bindingScope, name);
  const setter = session.generateInternalUid('captureValue');
  const read = session.generateInternalUid('readCapture');
  const write = writable ? session.generateInternalUid('writeCapture') : undefined;
  return makeStructuredCode(session, mode => {
    const parent = mode === 'compose' ? parentExtraction(session, id, scope) : undefined;
    const index = parent?.environment ? parent.captures.get(bindingScope)?.get(name) : undefined;
    if (index != null) return [`${parent!.parameter}[${index}]`];
    return writable
      ? [
          `((${read},${write})=>({get value(){return ${read}()},set value(${setter}){${write}(${setter})}}))(()=>`,
          reference,
          `,${setter}=>`,
          reference,
          `=${setter})`,
        ]
      : [`((${read})=>({get value(){return ${read}()}}))(()=>`, reference, ')'];
  });
}
function functionCapture(
  session: NativeTransformSession,
  id: number,
  scope: number,
  capture: { scopeId: number; name: string; read: boolean; write: boolean },
): FunctionCapture {
  const reference = captureReference(session, id, scope, capture.scopeId, capture.name);
  const phase = session.phaseToken;
  let cell: CodeFragment | undefined;
  return Object.freeze({
    name: capture.name,
    read: capture.read,
    write: capture.write,
    binding: reference.binding,
    reference,
    get cell() {
      session.assertActive(phase);
      return (cell ??= captureCell(
        session,
        id,
        scope,
        capture.scopeId,
        capture.name,
        capture.write,
      ));
    },
  });
}
function extractionStrictBoundary(
  session: NativeTransformSession,
  text: string,
): string | CodeFragment {
  // Snapshots can leave the output body; only structured commits inherit its
  // strictness guarantee, including inside output-section factory wrappers.
  return session.outputIsStrict
    ? makeStructuredCode(session, mode => (mode === 'compose' ? [] : [text]))
    : text;
}

export class NodePathImpl implements NativeNodePath {
  // Plain properties instead of #private fields: this class is allocated once per
  // route delivery, and private-field initialization is measurably slower in V8.
  private lazyNode: NodeView | undefined = undefined;
  private lazyParent: NodeSummary | null | undefined = undefined;
  private lazyScope: NativeScope | undefined = undefined;
  constructor(
    readonly runtime: PathRuntime,
    readonly event: NativeEvent,
    readonly ancestryDepth: number,
    readonly deliveredRoute = false,
    readonly declaredChildren: Readonly<Record<string, ChildContract>> | undefined = deliveredRoute
      ? runtime.capabilities.children
      : ancestryDepth > 0
        ? runtime.capabilities.ancestorChildren?.[event.type]
        : runtime.capabilities.rootTypes?.includes(event.type)
          ? runtime.capabilities.children
          : runtime.capabilities.fallbackChildren?.[event.type],
    readonly declaredFields: readonly NativeFieldKey[] = deliveredRoute
      ? runtime.capabilities.declaredFields
      : ancestryDepth > 0
        ? (runtime.capabilities.ancestorFields?.[event.type] ?? [])
        : runtime.capabilities.rootTypes?.includes(event.type)
          ? runtime.capabilities.declaredFields
          : (runtime.capabilities.childFields?.[event.type] ?? []),
  ) {
    if (deliveredRoute) runtime.session.rememberDeliveredEvent(event);
  }
  get id(): number {
    return this.event.id;
  }
  get type(): string {
    return this.event.type;
  }
  get start(): number {
    return this.event.start;
  }
  get end(): number {
    return this.event.end;
  }
  get node(): NodeView {
    if (!this.lazyNode) {
      // Scalar capability boundaries are enforced by DerivedNodePath's TypeScript
      // view. The shared phase record may contain another visitor's field union;
      // returning it directly keeps ancestor reads allocation-free at runtime.
      this.lazyNode = this.runtime.session.nodeView(this.event);
    }
    return this.lazyNode;
  }
  get context(): PluginContext {
    return this.runtime.context;
  }
  get parent(): NodeSummary | null {
    this.#assertAncestry();
    return (this.lazyParent ??=
      this.event.parentId == null
        ? null
        : { id: this.event.parentId, type: this.event.parentType! });
  }
  get parentPath(): NativeNodePath | null {
    this.#assertAncestry();
    if (!this.#canReachParent()) return null;
    return this.event.parentId == null
      ? null
      : this.runtime.parent(this.event, this.event.parentId, this.ancestryDepth + 1);
  }
  get scope(): NativeScope {
    if (!this.runtime.allowsScope())
      throw new Error(`${this.runtime.owner}: undeclared scope semantics`);
    if (this.lazyScope) return this.lazyScope;
    const id = this.runtime.session.ownedScopeId(this.event.id) ?? this.event.scopeId;
    return (this.lazyScope = makeScope(this.runtime, id, this.runtime.session.scopeParentId(id)));
  }

  extractFunction(options: FunctionExtractionOptions = {}): ExtractedFunction {
    return this.planFunctionExtraction({ removeDirectives: options.removeDirectives }).emit({
      closure: options.closure,
    });
  }

  private extractionMethodValueReplacement(
    plan: ReturnType<NativeTransformSession['functionExtractionPlan']>,
    value: Code,
  ): Code {
    const session = this.runtime.session;
    session.assertActive(this.runtime.phaseToken);
    validateCodePhase(session, value);
    const owner = plan.methodOwner;
    if (owner?.kind !== 'object' || owner.methodKind !== 'method')
      throw this.buildCodeFrameError('method value replacement requires an ordinary object method');
    const key = owner.keyRange
      ? makeSourceFragment(session, owner.keyRange.start, owner.keyRange.end)
      : this.runtime.context.code.stringLiteral(owner.name!);
    // Computed spelling keeps __proto__ an own data property.
    const anchor = makePhaseAnchor(session);
    METHOD_VALUE_REPLACEMENTS.set(anchor, owner.targetId);
    return this.runtime.context.code.template`${anchor}[${key}]:(${value}\n)`;
  }

  planFunctionExtraction(options: FunctionExtractionPlanOptions = {}): FunctionExtractionPlan {
    this.runtime.session.assertActive(this.runtime.phaseToken);
    if (!this.runtime.capabilities.extraction)
      throw this.buildCodeFrameError('undeclared function extraction capability');
    const plan = this.runtime.session.functionExtractionPlan(this.id);
    const captures: readonly FunctionCapture[] = Object.freeze(
      plan.captureBindings.map(capture =>
        functionCapture(this.runtime.session, this.id, this.event.scopeId, capture),
      ),
    );
    const removeDirectives = Object.freeze([...(options.removeDirectives ?? [])]);
    const environmentCaptures = Object.freeze(
      plan.environmentCaptures.map(capture =>
        functionCapture(this.runtime.session, this.id, this.event.scopeId, capture),
      ),
    );
    return Object.freeze({
      captures,
      binding: plan.nameBinding
        ? makeBindingReference(
            this.runtime.session,
            plan.nameBinding.scopeId,
            plan.nameBinding.name,
          )
        : null,
      environmentCaptures: Object.freeze(
        plan.environmentCaptures.map(capture =>
          functionCapture(this.runtime.session, this.id, this.event.scopeId, capture),
        ),
      ),
      unsupportedWithEnvironment: plan.environmentUnsupported ?? null,
      environmentRequirements: Object.freeze({
        homeObject: plan.environment.needsHomeObject && !plan.environment.home,
        evaluatedName: plan.dynamicName,
      }),
      unsupported:
        plan.unsupported ??
        (plan.captures.length > 0
          ? 'function extraction requires a closure parameter for captured bindings'
          : null),
      unsupportedWithClosure: plan.unsupported ?? plan.closureUnsupported ?? null,
      emit: (
        configuration: Pick<FunctionExtractionOptions, 'closure'> | FunctionEnvironmentOptions = {},
      ) =>
        'mode' in configuration
          ? this.emitEnvironmentExtraction(
              plan,
              environmentCaptures,
              removeDirectives,
              configuration,
            )
          : this.emitFunctionExtraction(plan, captures, removeDirectives, configuration),
    }) as FunctionExtractionPlan;
  }

  private extractionHostDeclaration(host: { id: number } | undefined, code: Code): void {
    if (!host)
      throw this.buildCodeFrameError('extraction environment requires a native declaration host');
    const session = this.runtime.session;
    const scope = session.ownedScopeId(host.id);
    if (scope == null) throw this.buildCodeFrameError('missing extraction declaration host');
    makeScope(this.runtime, scope, session.scopeParentId(scope)).push(code);
  }
  private extractionNamePrologue(
    scopeId: number,
    content: Code,
    entry?: ReturnType<NativeTransformSession['bindingRenameNamePlan']>['scopeEntry'],
  ): void {
    const session = this.runtime.session;
    const metadata = session.scopeMetadata(scopeId),
      scope = makeScope(this.runtime, scopeId, session.scopeParentId(scopeId)),
      owner = entry
        ? { id: entry.ownerId, type: 'SwitchStatement', start: entry.start, end: entry.end }
        : scope.path;
    if (!metadata || !owner || (!entry && metadata.kind !== 0 && metadata.kind !== 6))
      throw this.buildCodeFrameError('function name preservation requires a native scope entry');
    let state = EXTRACTION_NAME_PROLOGUES.get(session);
    if (!state || state.phase !== session.phaseToken) {
      state = { phase: session.phaseToken, owners: new Map() };
      EXTRACTION_NAME_PROLOGUES.set(session, state);
    }
    let transaction = state.owners.get(owner.id);
    if (!transaction) {
      const order = this.runtime.nextOrder();
      const start = entry?.insertion ?? metadata.start;
      const insert: OwnedEdit = {
        kind: 'AppendLeft',
        copyAtStart: owner.type !== 'Program',
        start,
        end: start,
        contentParts: [],
        owner: this.runtime.owner,
        order,
        [EDIT_OWNER]: this.runtime.ownerIdentity,
      };
      const anchor: OwnedEdit = {
        kind: 'AppendLeft',
        start: owner.end,
        end: owner.end,
        content: '',
        owner: this.runtime.owner,
        order,
        [EDIT_OWNER]: this.runtime.ownerIdentity,
      };
      transaction = { insert, parts: [] };
      state.owners.set(owner.id, transaction);
      this.runtime.edits.push(insert, anchor);
      session.registerExtractionGroup(
        owner.id,
        order,
        [insert, anchor],
        { start: owner.start, end: owner.end },
        'scope-prologue',
      );
    }
    transaction.parts.push(content);
    transaction.insert.content = undefined;
    transaction.insert.contentParts = undefined;
    Object.assign(
      transaction.insert,
      realizeContent(
        session,
        transaction.parts,
        entry ? '\ncase (()=>{\n' : '\n;',
        entry ? '\nreturn {};})():\n' : '\n',
      ),
    );
  }
  private renameForExtraction(scope: NativeScope, name: string): string {
    return renameExtractionBinding(
      {
        session: this.runtime.session,
        code: this.runtime.context.code,
        edits: this.runtime.edits,
        owner: this.runtime.owner,
        ownerIdentity: this.runtime.ownerIdentity,
        nextOrder: this.runtime.nextOrder,
        protectReflect: scopeId =>
          this.protectExtractionGlobal(
            'Reflect',
            makeScope(this.runtime, scopeId, this.runtime.session.scopeParentId(scopeId)),
          ),
        prologue: (scopeId, content, entry) => this.extractionNamePrologue(scopeId, content, entry),
        restoreClass: (home, expectedName, displayName) => {
          this.enqueueClassNameRestore(home, expectedName, displayName);
        },
      },
      scope,
      name,
    );
  }
  private protectExtractionGlobal(global: string, start: NativeScope | null): void {
    const session = this.runtime.session,
      seen = new Set<string>();
    for (let scope = start; scope; scope = scope.parent) {
      const names = new Set([global, ...session.bindingNamesWithSpelling(scope.id, global)]);
      for (const name of names) {
        const binding = scope.getBinding(name);
        if (!binding?.scope || binding.ambient || !binding.spaces.includes('value')) continue;
        if (name !== global && binding.scope.id !== scope.id) continue;
        const identity = `${binding.scope.id}:${binding.name}`;
        if (seen.has(identity)) continue;
        seen.add(identity);
        if (session.bindingSpelling(binding.scope.id, binding.name) === global)
          this.renameForExtraction(binding.scope, binding.name);
      }
    }
    session.reserveInternalUid(global);
  }

  private extractionContextName(
    context: NativeExtractionContextualKey,
    allocationId = this.id,
  ): Code {
    const session = this.runtime.session;
    this.validateExtractionContext(context);
    let state = EXTRACTION_CONTEXT_KEYS.get(session);
    if (!state || state.phase !== session.phaseToken) {
      state = { phase: session.phaseToken, names: new Map() };
      EXTRACTION_CONTEXT_KEYS.set(session, state);
    }
    const existing = state.names.get(context.ownerId);
    if (existing) return existing;
    const code = this.runtime.context.code;
    const base = { code, generateUid: (name: string) => session.generateInternalUid(name) };
    const key = makeSourceFragment(session, context.keyRange.start, context.keyRange.end);
    let recipe:
      | ReturnType<typeof createClassContextualKey>
      | ReturnType<typeof createClassFieldContextualKey>;
    let extra: OwnedEdit | undefined;
    const order = this.runtime.nextOrder();
    if (context.ownerKind === 'class-field') {
      if (context.outerClassId == null)
        throw this.buildCodeFrameError('class-field name requires native enclosing class identity');
      const outer = session.classExtractionHomePlan(context.outerClassId);
      if (!outer.home) throw this.buildCodeFrameError('missing enclosing class home');
      const reference = this.extractionClassReference(outer.home, allocationId);
      recipe = createClassFieldContextualKey(key, 'Reflect', {
        ...base,
        classReference: reference,
        generatePrivateUid: name => {
          const uid = session.generateExtractionPrivateUid(allocationId, name);
          session.reserveInternalUid(uid);
          return uid;
        },
      });
      extra = {
        kind: 'AppendLeft',
        copyAtStart: true,
        start: outer.insertion,
        end: outer.insertion,
        ...realizeContent(session, recipe.initialization),
        owner: this.runtime.owner,
        order,
        [EDIT_OWNER]: this.runtime.ownerIdentity,
      };
      PENDING_EXTRACTION_CLASS_CONTENTS.set(extra, recipe.initialization);
      EXTRACTION_ADDITION_ARRAYS.set(extra, this.runtime.edits);
      let pending = PENDING_EXTRACTION_CLASS_EDITS.get(session);
      if (!pending || pending.phase !== session.phaseToken) {
        pending = { phase: session.phaseToken, edits: new Map() };
        PENDING_EXTRACTION_CLASS_EDITS.set(session, pending);
      }
      const additions = pending.edits.get(outer.id) ?? [];
      additions.push(extra);
      pending.edits.set(outer.id, additions);
    } else recipe = createClassContextualKey(key, 'Reflect', base);
    this.extractionHostDeclaration(context.host, recipe.declaration);
    const edit: OwnedEdit = {
      kind: 'Replace',
      start: context.keyRange.start,
      end: context.keyRange.end,
      selfCopy: true,
      ...realizeContent(session, context.computed ? recipe.key : code.template`[${recipe.key}]`),
      owner: this.runtime.owner,
      order,
      [EDIT_OWNER]: this.runtime.ownerIdentity,
    };
    const anchor: OwnedEdit = {
      kind: 'AppendLeft',
      start: context.ownerEnd,
      end: context.ownerEnd,
      content: '',
      owner: this.runtime.owner,
      order,
      [EDIT_OWNER]: this.runtime.ownerIdentity,
    };
    const group = [edit, anchor, ...(extra ? [extra] : [])];
    this.runtime.edits.push(...group);
    session.registerExtractionGroup(context.ownerId, order, group, {
      start: context.ownerStart,
      end: context.ownerEnd,
    });
    state.names.set(context.ownerId, recipe.name);
    return recipe.name;
  }

  private extractionClassReference(home: NativeExtractionHome, allocationId = this.id): Code {
    this.validateExtractionHome(home);
    const session = this.runtime.session;
    const code = this.runtime.context.code;
    if (home.classNameBinding) {
      const binding = home.classNameBinding;
      const name = session.bindingSpelling(binding.scopeId, binding.name);
      const owned = session.ownedScopeId(this.id) ?? this.event.scopeId;
      const access = this.type === 'Class' ? owned : (session.scopeParentId(owned) ?? owned);
      let scope: NativeScope | null =
        home.classId === this.id
          ? null
          : makeScope(this.runtime, access, session.scopeParentId(access));
      const seen = new Set<number>();
      for (; scope; scope = scope.parent) {
        const shadow = scope.getBinding(name);
        if (!shadow?.scope || shadow.scope.id === binding.scopeId || seen.has(shadow.scope.id))
          continue;
        seen.add(shadow.scope.id);
        if (session.bindingSpelling(shadow.scope.id, shadow.name) !== name) continue;
        this.renameForExtraction(shadow.scope, shadow.name);
      }
      return makeBindingReference(session, binding.scopeId, binding.name);
    }
    if (home.classNameInsertion == null)
      throw this.buildCodeFrameError('anonymous class requires native name insertion metadata');
    const state = anonymousExtractionClassNames(session);
    const existing = state.names.get(home.classId);
    if (existing && state.installed.has(home.classId)) return existing;
    const name = existing ?? session.generateInternalUid('extractedClass');
    state.names.set(home.classId, name);
    state.installed.add(home.classId);
    const header: OwnedEdit = {
      kind: 'AppendLeft',
      copyAtStart: true,
      start: home.classNameInsertion,
      end: home.classNameInsertion,
      content: ` ${name}`,
      owner: this.runtime.owner,
      order: this.runtime.nextOrder(),
      [EDIT_OWNER]: this.runtime.ownerIdentity,
    };
    this.runtime.edits.push(header);
    EXTRACTION_ADDITION_ARRAYS.set(header, this.runtime.edits);
    const finalName = home.inferredClassNameDynamic
      ? home.classContextualKey
        ? this.extractionContextName(home.classContextualKey, allocationId)
        : (() => {
            throw this.buildCodeFrameError(
              'anonymous class requires its evaluated contextual name',
            );
          })()
      : home.inferredClassNameBinding
        ? code.template`"${makeBindingNameReference(session, home.inferredClassNameBinding.scopeId, home.inferredClassNameBinding.name)}"`
        : code.stringLiteral(home.inferredClassName ?? '');
    this.enqueueClassNameRestore(home, name, finalName);
    let pending = PENDING_EXTRACTION_CLASS_EDITS.get(session);
    if (!pending || pending.phase !== session.phaseToken) {
      pending = { phase: session.phaseToken, edits: new Map() };
      PENDING_EXTRACTION_CLASS_EDITS.set(session, pending);
    }
    pending.edits.set(home.classId, [...(pending.edits.get(home.classId) ?? []), header]);
    return name;
  }

  private validateExtractionContext(
    context: NativeExtractionContextualKey,
    seen = new Set<number>(),
  ): void {
    const session = this.runtime.session;
    if (!context.host || session.ownedScopeId(context.host.id) == null)
      throw this.buildCodeFrameError('extraction environment requires a native declaration host');
    if (context.ownerKind === 'class-field') {
      if (context.outerClassId == null)
        throw this.buildCodeFrameError('class-field name requires native enclosing class identity');
      const home = session.classExtractionHomePlan(context.outerClassId).home;
      if (!home) throw this.buildCodeFrameError('missing enclosing class home');
      this.validateExtractionHome(home, seen);
    }
  }
  private validateExtractionHome(home: NativeExtractionHome, seen = new Set<number>()): void {
    if (seen.has(home.classId)) throw this.buildCodeFrameError('cyclic native class home');
    seen.add(home.classId);
    if (!home.classNameBinding) {
      if (home.classNameInsertion == null)
        throw this.buildCodeFrameError('anonymous class requires native name insertion metadata');
      if (home.inferredClassNameDynamic) {
        if (!home.classContextualKey)
          throw this.buildCodeFrameError('anonymous class requires its evaluated contextual name');
        this.validateExtractionContext(home.classContextualKey, seen);
      }
    }
    seen.delete(home.classId);
  }

  private enqueueClassNameRestore(
    home: NativeExtractionHome,
    name: string,
    finalName: Code,
  ): OwnedEdit {
    const session = this.runtime.session,
      code = this.runtime.context.code;
    const descriptor = session.generateInternalUid('classNameDescriptor');
    const ownValue = session.generateInternalUid('classNameValue');
    const value = code.template`static {const ${descriptor}=Reflect.getOwnPropertyDescriptor(this,'name'),${ownValue}=${descriptor}&&Reflect.getOwnPropertyDescriptor(${descriptor},'value');if(${ownValue}&&${ownValue}.value===${code.stringLiteral(name)}&&!${descriptor}.writable&&!${descriptor}.enumerable&&${descriptor}.configurable)Reflect.defineProperty(this,'name',{__proto__:null,value:${finalName},configurable:true});}`;
    const edit: OwnedEdit = {
      kind: 'AppendLeft',
      copyAtStart: true,
      start: home.classInsertion,
      end: home.classInsertion,
      ...realizeContent(session, value),
      owner: this.runtime.owner,
      order: this.runtime.nextOrder(),
      [EDIT_OWNER]: this.runtime.ownerIdentity,
    };
    PENDING_EXTRACTION_CLASS_CONTENTS.set(edit, value);
    EXTRACTION_ADDITION_ARRAYS.set(edit, this.runtime.edits);
    let pending = PENDING_EXTRACTION_CLASS_EDITS.get(session);
    if (!pending || pending.phase !== session.phaseToken) {
      pending = { phase: session.phaseToken, edits: new Map() };
      PENDING_EXTRACTION_CLASS_EDITS.set(session, pending);
    }
    const additions = pending.edits.get(home.classId) ?? [];
    additions.push(edit);
    pending.edits.set(home.classId, additions);
    this.runtime.edits.push(edit);
    return edit;
  }

  private emitEnvironmentExtraction(
    plan: ReturnType<NativeTransformSession['functionExtractionPlan']>,
    captures: readonly FunctionCapture[],
    removeDirectives: readonly string[],
    options: FunctionEnvironmentOptions,
  ): EnvironmentExtractedFunction {
    this.runtime.session.assertActive(this.runtime.phaseToken);
    const failure = plan.environmentUnsupported;
    if (failure) throw this.buildCodeFrameError(failure);
    {
      if (options.mode !== 'environment') throw this.buildCodeFrameError('invalid extraction mode');
      this.runtime.session.validateExtractionClosure(this.id, options.environment.parameter);
      this.runtime.session.reserveInternalUid(options.environment.parameter);
    }
    const nameWrapper = functionExtractionNameWrapper(
      this.runtime.session,
      this.id,
      plan.nameBinding ?? plan.inferredNameBinding,
    );
    const parts: (
      | string
      | CodeFragment
      | SourceFragment
      | BindingReferenceFragment
      | CopiedExpression
    )[] = [makePhaseAnchor(this.runtime.session)];
    const parameter = options.environment.parameter;
    const nameParameter =
      plan.dynamicName || plan.methodKind != null
        ? this.runtime.session.generateInternalUid('functionName')
        : undefined;
    const defaultMethodName =
      plan.methodKind === 'get' || plan.methodKind === 'set'
        ? `${plan.methodKind} ${plan.inferredName ?? ''}`
        : (plan.inferredName ?? '');
    const temporaries = new Map<string, string>();
    const temporary = (identity: string) => {
      let name = temporaries.get(identity);
      if (!name) {
        name = this.runtime.session.generateInternalUid('chain');
        temporaries.set(identity, name);
      }
      return name;
    };
    const requiredIntrinsics = new Set(
      plan.environment.bridges
        .flatMap(bridge => [...bridge.parts, ...(bridge.homeParts ?? [])])
        .concat(plan.environment.rewrites.flatMap(rewrite => rewrite.parts))
        .flatMap(part => (part.intrinsic ? [part.intrinsic] : [])),
    );
    const intrinsicNames = [
      'apply',
      'keys',
      'prototype',
      'get',
      'set',
      'typeError',
      'referenceError',
      'superSemantics',
      'superReference',
    ].filter(name => requiredIntrinsics.has(name));
    const intrinsicBase = captures.length + plan.environment.bridges.length;
    const needsReferenceError = requiredIntrinsics.has('referenceError');
    const needsProtection =
      plan.environment.needsApply ||
      plan.environment.needsKeys ||
      plan.environment.needsHomeObject ||
      plan.methodOwner?.kind === 'class' ||
      intrinsicNames.length > 0;
    let activateProbe = () => {};
    const commonDependency = needsProtection
      ? makeCodeDependency(this.runtime.session, () => {
          const owned = this.runtime.session.ownedScopeId(this.id) ?? this.event.scopeId;
          const home = this.runtime.session.scopeParentId(owned);
          for (const global of [
            ...(plan.environment.needsHomeObject ? ['Reflect', 'TypeError'] : ['Reflect']),
            ...(needsReferenceError ? ['ReferenceError'] : []),
          ]) {
            const scope =
              home == null
                ? null
                : makeScope(this.runtime, home, this.runtime.session.scopeParentId(home));
            this.protectExtractionGlobal(global, scope);
          }
          activateProbe();
        })
      : undefined;
    if (commonDependency) parts.push(commonDependency);
    type NativePart = (typeof plan.environment.rewrites)[number]['parts'][number];
    const sortedRewrites = [...plan.environment.rewrites].sort(
      (a, b) => a.start - b.start || b.end - a.end,
    );
    let rewriteVersion = -1;
    let composedRewrites = sortedRewrites;
    const sourceRewrites = (mode: 'compose' | 'snapshot') => {
      if (mode === 'snapshot') return sortedRewrites;
      const session = this.runtime.session;
      if (rewriteVersion === session.extractionCopyVersion) return composedRewrites;
      const boundaries = session.extractionCopyBoundaries(this.id),
        intervals = session.traversalIntervals();
      composedRewrites = sortedRewrites.filter(rewrite => {
        const enter = intervals[rewrite.nodeId * 2],
          exit = intervals[rewrite.nodeId * 2 + 1];
        let left = 0,
          right = boundaries.length;
        while (left < right) {
          const mid = (left + right) >>> 1;
          if (boundaries[mid].enter <= enter) left = mid + 1;
          else right = mid;
        }
        const owner = boundaries[left - 1];
        return !owner || exit > owner.exit;
      });
      rewriteVersion = session.extractionCopyVersion;
      return composedRewrites;
    };
    const renderSection = (
      start: number,
      end: number,
      mode: 'compose' | 'snapshot',
    ): typeof parts => {
      const target: typeof parts = [];
      const rewrites = sourceRewrites(mode);
      const renderParts = (
        target: typeof parts,
        recipe: readonly NativePart[],
        excluded?: object,
      ) => {
        for (const part of recipe) {
          if (part.text != null) target.push(part.text);
          else if (part.temporary != null) target.push(temporary(part.temporary));
          else if (part.capture != null) target.push(`${parameter}[${part.capture}]`);
          else if (part.bridge != null)
            target.push(`${parameter}[${captures.length + part.bridge}]`);
          else if (part.intrinsic && intrinsicNames.includes(part.intrinsic))
            target.push(`${parameter}[${intrinsicBase + intrinsicNames.indexOf(part.intrinsic)}]`);
          else if (part.start != null && part.end != null)
            copyInto(target, part.start, part.end, excluded);
        }
      };
      const copyInto = (target: typeof parts, start: number, end: number, excluded?: object) => {
        let cursor = start;
        let left = 0,
          right = rewrites.length;
        while (left < right) {
          const mid = (left + right) >>> 1;
          if (rewrites[mid].start < start) left = mid + 1;
          else right = mid;
        }
        for (let at = left; at < rewrites.length && rewrites[at].start <= end; at++) {
          const rewrite = rewrites[at];
          if (rewrite === excluded || rewrite.end > end || rewrite.start < cursor) continue;
          if (rewrite.start > cursor)
            target.push(makeSourceFragment(this.runtime.session, cursor, rewrite.start));
          renderParts(target, rewrite.parts, rewrite);
          cursor = rewrite.end;
        }
        if (end > cursor) target.push(makeSourceFragment(this.runtime.session, cursor, end));
      };
      copyInto(target, start, end);
      return target;
    };
    const copy = (start: number, end: number) => {
      parts.push(makeStructuredCode(this.runtime.session, mode => renderSection(start, end, mode)));
    };
    parts.push(
      `(${parameter}${nameParameter ? `,${nameParameter}${!plan.dynamicName && plan.methodKind != null ? `=${JSON.stringify(defaultMethodName)}` : ''}` : ''})=>`,
    );
    if (plan.strict)
      parts.push(
        extractionStrictBoundary(this.runtime.session, '(function(){"use strict";return '),
      );
    if (plan.nameBinding && nameWrapper) parts.push(nameWrapper.prefix);
    const method = plan.methodKind != null;
    const inferredName = !plan.name ? plan.inferredName : undefined;
    const inferredReference =
      inferredName != null && plan.inferredNameBinding
        ? makeBindingNameReference(
            this.runtime.session,
            plan.inferredNameBinding.scopeId,
            plan.inferredNameBinding.name,
          )
        : undefined;
    const inferredKey = () =>
      nameParameter
        ? [nameParameter]
        : inferredReference
          ? ['"', inferredReference, '"']
          : [JSON.stringify(inferredName)];
    const methodName =
      plan.methodKind === 'get' || plan.methodKind === 'set'
        ? `${plan.methodKind} ${plan.inferredName ?? ''}`
        : (plan.inferredName ?? '');
    const methodKey = nameParameter ?? JSON.stringify(methodName);
    if (method)
      parts.push(`({${plan.async ? 'async ' : ''}${plan.generator ? '*' : ''}[${methodKey}]`);
    else {
      if (inferredName != null || nameParameter) parts.push('({[', ...inferredKey(), ']:');
      parts.push(
        `${plan.async ? 'async ' : ''}${plan.arrow ? '' : `function${plan.generator ? '*' : ''}`}`,
      );
    }
    if (!method && plan.nameRange) {
      parts.push(' ');
      copy(plan.nameRange.start, plan.nameRange.end);
    }
    if (plan.typeParameters) copy(plan.typeParameters.start, plan.typeParameters.end);
    parts.push('(');
    copy(plan.params.start, plan.params.end);
    parts.push(')');
    if (plan.returnType) copy(plan.returnType.start, plan.returnType.end);
    parts.push(plan.arrow ? '=>{' : '{');
    let cursor = plan.body.start;
    for (const directive of plan.directives) {
      copy(cursor, directive.start);
      if (!removeDirectives.includes(directive.value)) copy(directive.start, directive.end);
      cursor = directive.end;
    }
    if (plan.environment.temporaries.length)
      parts.push(`\n;let ${plan.environment.temporaries.map(temporary).join(',')};\n`);
    copy(cursor, plan.body.end);
    parts.push('\n}');
    if (method) parts.push(`})[${methodKey}]`);
    else if (inferredName != null || nameParameter) parts.push('})[', ...inferredKey(), ']');
    if (plan.nameBinding && nameWrapper) parts.push(nameWrapper.suffix);
    if (plan.strict) parts.push(extractionStrictBoundary(this.runtime.session, ';})()'));
    const code: CompositeFragment = Object.freeze({
      kind: 'composite',
      parts: Object.freeze(parts),
    });
    const expectedCode = realizeContent(this.runtime.session, code);
    let probe = EXTRACTION_SUPER_PROBES.get(this.runtime.session);
    if (requiredIntrinsics.has('superSemantics') || requiredIntrinsics.has('superReference')) {
      if (!plan.environment.superSemanticsProbe)
        throw this.buildCodeFrameError('missing native super semantics helper');
      if (!probe || probe.phase !== this.runtime.session.phaseToken) {
        probe = {
          phase: this.runtime.session.phaseToken,
          name: this.runtime.session.generateInternalUid('superSemantics'),
        };
        EXTRACTION_SUPER_PROBES.set(this.runtime.session, probe);
      }
      if (requiredIntrinsics.has('superReference') && !probe.reference) {
        if (!plan.environment.superReferenceFactory)
          throw this.buildCodeFrameError('missing native super reference helper');
        probe.reference = this.runtime.session.generateInternalUid('superReference');
      }
      const sharedProbe = probe;
      activateProbe = () => {
        if (!sharedProbe.edit) {
          const before = this.runtime.edits.length;
          this.runtime.context.prependToProgram(
            this.runtime.context.code
              .template`const ${sharedProbe.name}=(${plan.environment.superSemanticsProbe!})(Reflect.getPrototypeOf,Reflect.setPrototypeOf);`,
          );
          sharedProbe.edit = this.runtime.edits[before] as OwnedEdit;
        }
        if (requiredIntrinsics.has('superReference') && !sharedProbe.referenceActive) {
          if (
            !plan.environment.superReferenceFactory ||
            !sharedProbe.edit ||
            sharedProbe.edit.content == null
          )
            throw this.buildCodeFrameError('missing native super reference helper');
          sharedProbe.edit.content += `const ${sharedProbe.reference}=(${plan.environment.superReferenceFactory})(${sharedProbe.name},Reflect.getPrototypeOf,Reflect.get,Reflect.set,Reflect.ownKeys,Reflect.apply,TypeError);`;
          sharedProbe.referenceActive = true;
        }
      };
    }
    const intrinsicValues: Record<string, string> = {
      apply: 'Reflect.apply',
      keys: 'Reflect.ownKeys',
      prototype: 'Reflect.getPrototypeOf',
      get: 'Reflect.get',
      set: 'Reflect.set',
      typeError: 'TypeError',
      referenceError: 'ReferenceError',
      superSemantics: probe?.name ?? '',
      superReference: probe?.reference ?? '',
    };
    const intrinsicLocals = new Map(
      intrinsicNames.map(name => [name, this.runtime.session.generateInternalUid(name)]),
    );
    const makeEnvironment = (
      captureCells?: readonly Code[],
      homeObject?: Code,
      explicitHome = false,
    ): CompositeFragment => {
      if (captureCells && captureCells.length !== captures.length)
        throw this.buildCodeFrameError(
          'environment capture cells must match the extraction capture count',
        );
      const helpers = [...intrinsicLocals.values()];
      const homeName =
        homeObject == null ? undefined : this.runtime.session.generateInternalUid('home');
      if (homeName) helpers.push(homeName);
      const deferred = makeStructuredCode(this.runtime.session, mode => {
        const parent =
          mode === 'compose'
            ? parentExtraction(this.runtime.session, this.id, this.event.scopeId)
            : undefined;
        const parentPlan = parent?.environment ? parent.plan : undefined;
        const parentBridges = plan.environment.bridges.map(bridge =>
          !explicitHome && parentPlan
            ? (parent!.bridges.get(bridge.sourceId)?.get(bridge.sourceRole) ?? -1)
            : -1,
        );
        const environmentParts: typeof parts = [
          makePhaseAnchor(this.runtime.session),
          ...(commonDependency ? [commonDependency] : []),
          ...(helpers.length ? [`((${helpers.join(',')})=>[`] : ['[']),
        ];
        const append = (value: Code) => {
          const code = this.runtime.context.code.template`${value}`;
          if (typeof code === 'string') environmentParts.push(code);
          else if ('kind' in code && code.kind === 'composite')
            environmentParts.push(...code.parts);
          else environmentParts.push(code);
        };
        {
          captures.forEach((capture, index) => {
            if (index) environmentParts.push(',');
            if (captureCells) {
              environmentParts.push('(');
              append(captureCells[index]!);
              environmentParts.push(')');
              return;
            }
            append(capture.cell);
          });
          plan.environment.bridges.forEach((bridge, index) => {
            if (captures.length || index) environmentParts.push(',');
            if (parentBridges[index]! >= 0) {
              environmentParts.push(
                `${parent!.parameter}[${parentPlan!.environmentCaptures.length + parentBridges[index]!}]`,
              );
              return;
            }
            const recipe = homeObject != null && bridge.homeParts ? bridge.homeParts : bridge.parts;
            for (const part of recipe) {
              if (part.text != null) environmentParts.push(part.text);
              else if (part.intrinsic === 'home' && homeName) environmentParts.push(homeName);
              else if (part.intrinsic && intrinsicLocals.has(part.intrinsic))
                environmentParts.push(intrinsicLocals.get(part.intrinsic)!);
              else if (part.start != null && part.end != null)
                environmentParts.push(
                  makeSourceFragment(this.runtime.session, part.start, part.end),
                );
              else throw this.buildCodeFrameError('invalid home environment bridge');
            }
          });
        }
        for (const [index, name] of intrinsicNames.entries()) {
          if (captures.length || plan.environment.bridges.length || index)
            environmentParts.push(',');
          environmentParts.push(intrinsicLocals.get(name)!);
        }
        if (helpers.length) {
          environmentParts.push('])(');
          intrinsicNames.forEach((name, index) => {
            if (index) environmentParts.push(',');
            environmentParts.push(intrinsicValues[name]!);
          });
          if (homeObject != null) {
            if (intrinsicNames.length) environmentParts.push(',');
            environmentParts.push('(');
            if (
              !explicitHome &&
              plan.environment.bridges.every(
                (bridge, index) => !bridge.homeParts || parentBridges[index]! >= 0,
              )
            )
              environmentParts.push('void 0');
            else append(homeObject);
            environmentParts.push(')');
          }
          environmentParts.push(')');
        } else environmentParts.push(']');
        return environmentParts;
      });
      return Object.freeze({ kind: 'composite' as const, parts: Object.freeze([deferred]) });
    };
    const homeFact = !plan.requiresContainer ? plan.environment.home : undefined;
    let inferredHomeObject: Code | undefined;
    if (homeFact) {
      const state = homeFact.classNameBinding
        ? undefined
        : anonymousExtractionClassNames(this.runtime.session);
      const snapshotReference = homeFact.classNameBinding
        ? makeBindingReference(
            this.runtime.session,
            homeFact.classNameBinding.scopeId,
            homeFact.classNameBinding.name,
          )
        : (state!.names.get(homeFact.classId) ??
          this.runtime.session.generateInternalUid('extractedClass'));
      if (state) state.names.set(homeFact.classId, snapshotReference as string);
      let activeReference: Code | undefined;
      const dependency = makeCodeDependency(this.runtime.session, () => {
        activeReference = this.extractionClassReference(homeFact);
      });
      const reference = makeStructuredCode(this.runtime.session, mode => [
        mode === 'compose' ? (activeReference ?? snapshotReference) : snapshotReference,
      ]);
      inferredHomeObject = this.runtime.context.code
        .template`${dependency}${reference}${homeFact.static ? '' : '.prototype'}`;
    }
    const environment = makeEnvironment(undefined, inferredHomeObject);
    let installed = false;
    const claim = () => {
      markFunctionExtractionName(this.runtime.session, this.id);
      installed = true;
    };
    EXTRACTION_NAME_PRODUCTS.set(code, { path: this, claim });
    type Operation = {
      replacement: Code;
      declaration: Code;
      target?: NodePathView;
      placement?: 'start' | 'end';
    };
    const validateOperation = (
      operation: Pick<Operation, 'declaration' | 'placement' | 'target'>,
      internalTarget?: {
        id: number;
        start: number;
        end: number;
      },
    ) => {
      this.runtime.session.assertActive(this.runtime.phaseToken);
      if (
        operation.placement != null &&
        operation.placement !== 'start' &&
        operation.placement !== 'end'
      )
        throw this.buildCodeFrameError('invalid extraction placement');
      if (installed) throw this.buildCodeFrameError('extracted function was already hoisted');
      const target = internalTarget ?? operation.target ?? this;
      if (!internalTarget) {
        if (!(target instanceof NodePathImpl) || target.runtime.session !== this.runtime.session)
          throw this.buildCodeFrameError('extraction target must be a path from the same phase');
        this.runtime.session.assertActive(target.runtime.phaseToken);
      }
      const intervals = this.runtime.session.traversalIntervals();
      if (
        intervals[target.id * 2] > intervals[this.id * 2] ||
        intervals[target.id * 2 + 1] < intervals[this.id * 2 + 1]
      )
        throw this.buildCodeFrameError('extraction target must contain the function');
      if (plan.requiresContainer && target.id === this.id)
        throw this.buildCodeFrameError(
          'method extraction requires its enclosing property or method as the hoist target',
        );
      const realized = realizeContent(this.runtime.session, operation.declaration);
      if (
        !realizedContentText(realized, this.runtime.session.source).includes(
          realizedContentText(expectedCode, this.runtime.session.source),
        ) ||
        !preservesCodeParts(expectedCode, realized)
      )
        throw this.buildCodeFrameError(
          'hoisted declaration must preserve the extracted function fragments',
        );
      return target;
    };
    const commit = (
      operation: Operation,
      internal?: {
        target: {
          id: number;
          start: number;
          end: number;
        };
        initialization?: {
          start: number;
          code: Code;
        };
        header?: {
          start: number;
          code: Code;
        };
      },
    ) => {
      const target = validateOperation(operation, internal?.target);
      const replacement = realizeContent(this.runtime.session, operation.replacement);
      const selfCopy =
        plan.methodOwner?.kind === 'object' &&
        containsMethodValueReplacement(operation.replacement, target.id);
      const before = this.runtime.edits.length;
      if (operation.placement === 'end')
        this.runtime.context.appendToProgram(operation.declaration);
      else this.runtime.context.prependToProgram(operation.declaration);
      const insertion = this.runtime.edits[before];
      if (!insertion) throw this.buildCodeFrameError('missing function extraction insertion');
      const replacementEdit: OwnedEdit = {
        kind: 'Replace',
        start: target.start,
        end: target.end,
        ...replacement,
        selfCopy,
        owner: this.runtime.owner,
        order: insertion.order,
        [EDIT_OWNER]: this.runtime.ownerIdentity,
      };
      this.runtime.edits.push(replacementEdit);
      const grouped: OwnedEdit[] = [insertion as OwnedEdit, replacementEdit];
      for (const addition of [internal?.header, internal?.initialization]) {
        if (!addition) continue;
        const edit: OwnedEdit = {
          kind: 'AppendLeft',
          copyAtStart: true,
          start: addition.start,
          end: addition.start,
          ...realizeContent(this.runtime.session, addition.code),
          owner: this.runtime.owner,
          order: insertion.order,
          [EDIT_OWNER]: this.runtime.ownerIdentity,
        };
        this.runtime.edits.push(edit);
        grouped.push(edit);
      }
      markFunctionExtractionName(this.runtime.session, this.id);
      this.runtime.session.registerExtractionGroup(
        target.id,
        insertion.order!,
        grouped,
        undefined,
        'extraction',
        true,
      );
      installed = true;
    };
    const instantiate = (
      factory: Code,
      configuration?: {
        captures?: readonly Code[];
        homeObject?: Code;
        name?: Code;
      },
    ): Code => {
      this.runtime.session.assertActive(this.runtime.phaseToken);
      if (
        plan.environment.needsHomeObject &&
        !inferredHomeObject &&
        configuration?.homeObject == null
      )
        throw this.buildCodeFrameError(
          'method environments with super require owner-level installation',
        );
      if (plan.dynamicName && configuration?.name == null)
        throw this.buildCodeFrameError(
          'computed function extraction requires its evaluated function name',
        );
      const home = configuration
        ? makeEnvironment(
            configuration.captures,
            configuration.homeObject ?? inferredHomeObject,
            configuration.homeObject != null,
          )
        : environment;
      return configuration?.name == null
        ? this.runtime.context.code.template`(${factory})(${home})`
        : this.runtime.context.code.template`(${factory})(${home},(${configuration.name}))`;
    };
    const methodContext = {
      code: this.runtime.context.code,
      anonymousClass: (owner: { classId?: number; classNameInsertion?: number }) => {
        if (owner.classId == null || owner.classNameInsertion == null)
          throw this.buildCodeFrameError(
            'anonymous class installation requires native owner identity',
          );
        const session = this.runtime.session;
        const state = anonymousExtractionClassNames(session);
        const previous = state.names.get(owner.classId);
        if (previous && state.installed.has(owner.classId)) return { reference: previous };
        const name = previous ?? session.generateInternalUid('extractedClass');
        state.names.set(owner.classId, name);
        state.installed.add(owner.classId);
        return {
          reference: name,
          headerInsertion: { start: owner.classNameInsertion, code: ` ${name}` },
        };
      },
      generatePrivateUid: (name: string) => {
        const uid = this.runtime.session.generateExtractionPrivateUid(this.id, name);
        this.runtime.session.reserveInternalUid(uid);
        return uid;
      },
      generateUid: (name: string) => this.runtime.session.generateInternalUid(name),
      fail: (message: string): never => {
        throw this.buildCodeFrameError(message);
      },
      instantiate: (factory: Code, homeObject?: Code) =>
        instantiate(factory, homeObject == null ? undefined : { homeObject }),
    };
    const extracted = {
      ...{
        mode: 'environment' as const,
        environment,
        instantiate,
        methodReplacement: (factory: Code): Code => {
          this.runtime.session.assertActive(this.runtime.phaseToken);
          if (!plan.methodOwner)
            throw this.buildCodeFrameError('method replacement requires a method extraction');
          if (plan.environment.needsHomeObject)
            throw this.buildCodeFrameError('super methods require owner-level installation');
          return objectMethodReplacement(plan.methodOwner, factory, methodContext);
        },
        installMethod: (operation: {
          factory: Code;
          declaration: Code;
          placement?: 'start' | 'end';
        }): void => {
          this.runtime.session.assertActive(this.runtime.phaseToken);
          const owner = plan.methodOwner;
          if (!owner)
            throw this.buildCodeFrameError('method installation requires a method extraction');
          if (owner.unsupported) throw this.buildCodeFrameError(owner.unsupported);
          validateCodePhase(this.runtime.session, operation.factory);
          validateClassMethodInstallation(owner, message => {
            throw this.buildCodeFrameError(message);
          });
          validateOperation(operation, {
            id: owner.targetId,
            start: owner.start,
            end: owner.end,
          });
          if (owner.private && owner.classId != null) {
            const home = this.runtime.session.classExtractionOwnerPlan(owner.classId).home;
            if (!home) throw this.buildCodeFrameError('missing native private class home');
            this.validateExtractionHome(home);
          }
          if (owner.inferredClassNameDynamic && owner.classContextualKey)
            this.validateExtractionContext(owner.classContextualKey);
          const classReference =
            owner.private && owner.classId != null
              ? this.extractionClassReference(
                  this.runtime.session.classExtractionOwnerPlan(owner.classId).home!,
                  this.id,
                )
              : owner.classNameBinding
                ? makeBindingReference(
                    this.runtime.session,
                    owner.classNameBinding.scopeId,
                    owner.classNameBinding.name,
                  )
                : undefined;
          const inferredClassNameReference =
            owner.inferredClassNameDynamic && owner.classContextualKey
              ? this.extractionContextName(owner.classContextualKey, this.id)
              : owner.inferredClassNameBinding
                ? this.runtime.context.code
                    .template`"${makeBindingNameReference(this.runtime.session, owner.inferredClassNameBinding.scopeId, owner.inferredClassNameBinding.name)}"`
                : undefined;
          const recipe = classMethodInstallation(
            { ...owner, classReference, inferredClassNameReference },
            operation.factory,
            'Reflect',
            methodContext,
          );
          commit(
            {
              replacement: recipe.replacement,
              declaration: operation.declaration,
              placement: operation.placement,
            },
            {
              target: { id: owner.targetId, start: owner.start, end: owner.end },
              initialization: { start: recipe.insertion, code: recipe.initialization },
              header: recipe.headerInsertion,
            },
          );
        },
      },
      code,
      captures: Object.freeze(captures.map(capture => capture.name)),
      methodValueReplacement: (value: Code) => this.extractionMethodValueReplacement(plan, value),
      hoist: commit,
    };
    Object.defineProperty(extracted, 'environment', {
      get: () => {
        this.runtime.session.assertActive(this.runtime.phaseToken);
        if (plan.environment.needsHomeObject && !inferredHomeObject)
          throw this.buildCodeFrameError('supply homeObject through instantiate');
        return environment;
      },
    });
    Object.freeze(extracted);
    const contexts = extractionContexts(this.runtime.session);
    const sameNode = contexts.get(this.id) ?? [];
    const captureIndices = new Map<number, Map<string, number>>();
    plan.environmentCaptures.forEach((capture, index) => {
      const names = captureIndices.get(capture.scopeId) ?? new Map<string, number>();
      names.set(capture.name, index);
      captureIndices.set(capture.scopeId, names);
    });
    const bridgeIndices = new Map<number, Map<string, number>>();
    plan.environment.bridges.forEach((bridge, index) => {
      const roles = bridgeIndices.get(bridge.sourceId) ?? new Map<string, number>();
      roles.set(bridge.sourceRole, index);
      bridgeIndices.set(bridge.sourceId, roles);
    });
    sameNode.push({
      id: this.id,
      parameter,
      environment: true,
      plan,
      captures: captureIndices,
      bridges: bridgeIndices,
      claimed: () => installed,
    });
    contexts.set(this.id, sameNode);
    {
      const handle: EnvironmentHandle = {
        path: this,
        phase: this.runtime.phaseToken,
        plan,
        expected: expectedCode,
        claimed: () => installed,
        claim,
      };
      ENVIRONMENT_HANDLES.set(extracted as EnvironmentExtractedFunction, handle);
      ENVIRONMENT_FACTORY_HANDLES.set(code, handle);
      ENVIRONMENT_FACTORY_MARKERS.set(parts[0] as CodeFragment, { handle, parts: code.parts });
    }
    return extracted;
  }

  private emitFunctionExtraction(
    plan: ReturnType<NativeTransformSession['functionExtractionPlan']>,
    captures: readonly FunctionCapture[],
    removeDirectives: readonly string[],
    options: Pick<FunctionExtractionOptions, 'closure'>,
  ): ExtractedFunction {
    this.runtime.session.assertActive(this.runtime.phaseToken);
    const closure = options.closure;
    if (plan.unsupported) throw this.buildCodeFrameError(plan.unsupported);
    if (closure) {
      if (plan.closureUnsupported) throw this.buildCodeFrameError(plan.closureUnsupported);
      this.runtime.session.validateExtractionClosure(this.id, closure.parameter);
    }
    if (plan.captures.length > 0 && !closure)
      throw this.buildCodeFrameError(
        'function extraction requires a closure parameter for captured bindings',
      );
    const parts: (
      | string
      | CodeFragment
      | SourceFragment
      | BindingReferenceFragment
      | CopiedExpression
    )[] = [makePhaseAnchor(this.runtime.session)];
    const copy = (start: number, end: number) => {
      if (end > start) parts.push(makeSourceFragment(this.runtime.session, start, end));
    };
    const nameWrapper = functionExtractionNameWrapper(
      this.runtime.session,
      this.id,
      plan.nameBinding ?? plan.inferredNameBinding,
    );
    if (nameWrapper) parts.push(nameWrapper.prefix);
    if (plan.strict)
      parts.push(
        extractionStrictBoundary(this.runtime.session, '(function(){"use strict";return '),
      );
    parts.push(
      `${plan.async ? 'async ' : ''}${plan.arrow ? '' : `function${plan.generator ? '*' : ''}`}`,
    );
    if (plan.nameRange) {
      parts.push(' ');
      copy(plan.nameRange.start, plan.nameRange.end);
    }
    if (plan.typeParameters) copy(plan.typeParameters.start, plan.typeParameters.end);
    parts.push('(');
    if (closure) {
      parts.push(closure.parameter);
      if (plan.params.end > plan.params.start) parts.push(',');
    }
    copy(plan.params.start, plan.params.end);
    parts.push(')');
    if (plan.returnType) copy(plan.returnType.start, plan.returnType.end);
    parts.push(plan.arrow ? '=>{' : '{');
    let cursor = plan.body.start;
    for (const directive of plan.directives) {
      copy(cursor, directive.start);
      if (!removeDirectives.includes(directive.value)) copy(directive.start, directive.end);
      cursor = directive.end;
    }
    if (closure && plan.captures.length > 0) {
      parts.push('\n;const [');
      captures.forEach((capture, index) => {
        if (index) parts.push(',');
        parts.push(
          makeBindingReference(
            this.runtime.session,
            plan.captureBindings[index]!.scopeId,
            capture.name,
          ),
        );
      });
      parts.push('] = (');
      const value = closure.value ?? this.runtime.context.code.identifier(closure.parameter);
      const composite = this.runtime.context.code.template`${value}`;
      if (typeof composite !== 'string' && 'kind' in composite && composite.kind === 'composite')
        parts.push(...composite.parts);
      else if (typeof composite === 'string') parts.push(composite);
      else if ('code' in composite) parts.push(composite);
      else parts.push(composite);
      parts.push(');\n');
    }
    copy(cursor, plan.body.end);
    parts.push('\n}');
    if (plan.strict) parts.push(extractionStrictBoundary(this.runtime.session, ';})()'));
    if (nameWrapper) parts.push(nameWrapper.suffix);
    const code: CompositeFragment = Object.freeze({
      kind: 'composite',
      parts: Object.freeze(parts),
    });
    const expectedCode = realizeContent(this.runtime.session, code);
    let installed = false;
    const claim = () => {
      installed = true;
      markFunctionExtractionName(this.runtime.session, this.id);
    };
    EXTRACTION_NAME_PRODUCTS.set(code, { path: this, claim });

    type Operation = {
      replacement: Code;
      declaration: Code;
      target?: NodePathView;
      placement?: 'start' | 'end';
    };
    const validateOperation = (
      operation: Pick<Operation, 'declaration' | 'placement' | 'target'>,
    ) => {
      this.runtime.session.assertActive(this.runtime.phaseToken);
      if (
        operation.placement != null &&
        operation.placement !== 'start' &&
        operation.placement !== 'end'
      )
        throw this.buildCodeFrameError('invalid extraction placement');
      if (installed) throw this.buildCodeFrameError('extracted function was already hoisted');
      const target = operation.target ?? this;
      {
        if (!(target instanceof NodePathImpl) || target.runtime.session !== this.runtime.session)
          throw this.buildCodeFrameError('extraction target must be a path from the same phase');
        this.runtime.session.assertActive(target.runtime.phaseToken);
      }
      const intervals = this.runtime.session.traversalIntervals();
      if (
        intervals[target.id * 2] > intervals[this.id * 2] ||
        intervals[target.id * 2 + 1] < intervals[this.id * 2 + 1]
      )
        throw this.buildCodeFrameError('extraction target must contain the function');
      if (plan.requiresContainer && target.id === this.id)
        throw this.buildCodeFrameError(
          'method extraction requires its enclosing property or method as the hoist target',
        );
      const realized = realizeContent(this.runtime.session, operation.declaration);

      if (
        !realizedContentText(realized, this.runtime.session.source).includes(
          realizedContentText(expectedCode, this.runtime.session.source),
        ) ||
        !preservesCodeParts(expectedCode, realized)
      )
        throw this.buildCodeFrameError(
          'hoisted declaration must preserve the extracted function fragments',
        );
      return target;
    };
    const commit = (operation: Operation) => {
      const target = validateOperation(operation);
      const replacement = realizeContent(this.runtime.session, operation.replacement);
      const selfCopy =
        plan.methodOwner?.kind === 'object' &&
        containsMethodValueReplacement(operation.replacement, target.id);
      const before = this.runtime.edits.length;
      if (operation.placement === 'end')
        this.runtime.context.appendToProgram(operation.declaration);
      else this.runtime.context.prependToProgram(operation.declaration);
      const insertion = this.runtime.edits[before];
      if (!insertion) throw this.buildCodeFrameError('missing function extraction insertion');
      const replacementEdit: OwnedEdit = {
        kind: 'Replace',
        start: target.start,
        end: target.end,
        ...replacement,
        selfCopy,
        owner: this.runtime.owner,
        order: insertion.order,
        [EDIT_OWNER]: this.runtime.ownerIdentity,
      };
      this.runtime.edits.push(replacementEdit);
      const grouped: OwnedEdit[] = [insertion as OwnedEdit, replacementEdit];
      this.runtime.session.registerExtractionGroup(
        target.id,
        insertion.order!,
        grouped,
        undefined,
        'extraction',
        true,
      );
      claim();
    };
    return Object.freeze({
      code,
      captures: Object.freeze(captures.map(capture => capture.name)),
      methodValueReplacement: (value: Code) => this.extractionMethodValueReplacement(plan, value),
      hoist: commit,
    });
  }

  installMethods(options: MethodExtractionInstallation): void {
    const session = this.runtime.session;
    session.assertActive(this.runtime.phaseToken);
    if (!this.runtime.capabilities.extraction)
      throw this.buildCodeFrameError('undeclared function extraction capability');
    if (options.placement != null && options.placement !== 'start' && options.placement !== 'end')
      throw this.buildCodeFrameError('invalid extraction placement');
    if (!options.methods.length && !options.normalize) return;
    let installedOwners = INSTALLED_EXTRACTION_OWNERS.get(session);
    if (!installedOwners || installedOwners.phase !== session.phaseToken) {
      installedOwners = { phase: session.phaseToken, ids: new Set() };
      INSTALLED_EXTRACTION_OWNERS.set(session, installedOwners);
    }
    if (installedOwners.ids.has(this.id))
      throw this.buildCodeFrameError('extraction owner is already installed in this phase');
    const selected = new Map<
      number,
      { entry: MethodExtractionInstallation['methods'][number]; handle: EnvironmentHandle }
    >();
    for (const entry of options.methods) {
      validateCodePhase(session, entry.factory);
      const handle = ENVIRONMENT_HANDLES.get(entry.extracted);
      if (!handle || handle.path.runtime.session !== session || handle.phase !== session.phaseToken)
        throw this.buildCodeFrameError(
          'owner installation requires environment extractions from the same phase',
        );
      if (handle.claimed() || selected.has(handle.path.id))
        throw this.buildCodeFrameError('extracted method is already installed or selected twice');
      const actual = realizeContent(session, entry.declaration);

      if (
        !realizedContentText(actual, session.source).includes(
          realizedContentText(handle.expected, session.source),
        ) ||
        !preservesCodeParts(handle.expected, actual)
      )
        throw this.buildCodeFrameError(
          'hoisted declaration must preserve the extracted function fragments',
        );
      selected.set(handle.path.id, { entry, handle });
    }
    const object = this.type === 'ObjectExpression';
    if (!object && this.type !== 'Class')
      throw this.buildCodeFrameError('installMethods requires an ObjectExpression or Class owner');
    const owner = object
      ? session.objectExtractionOwnerPlan(this.id)
      : session.classExtractionOwnerPlan(this.id);
    if (owner.unsupported) throw this.buildCodeFrameError(owner.unsupported);
    const methods = 'plans' in owner ? owner.plans : owner.methods;
    const classDefinitions =
      'plans' in owner
        ? new Map(owner.methods.map(method => [method.functionId, method]))
        : undefined;
    const byId = new Map(methods.map(method => [method.functionId, method]));
    for (const id of selected.keys())
      if (!byId.has(id))
        throw this.buildCodeFrameError('selected extraction is not a direct method of this owner');
    const requiredHost = !object || owner.suspension;
    if (requiredHost && (!owner.host || session.ownedScopeId(owner.host.id) == null))
      throw this.buildCodeFrameError('owner installation requires a native declaration host');
    if (object) {
      for (const method of methods)
        if (method.plan.environmentUnsupported)
          throw this.buildCodeFrameError(method.plan.environmentUnsupported);
    } else if ('plans' in owner) {
      for (const [id, { handle }] of selected) {
        const method = classDefinitions!.get(id)!;
        if (method.kind === 'constructor')
          throw this.buildCodeFrameError('constructors cannot be installed as ordinary methods');
        if (method.private) {
          const home = session.classExtractionOwnerPlan(handle.plan.methodOwner!.classId!).home;
          if (!home) throw this.buildCodeFrameError('missing native private class home');
          this.validateExtractionHome(home);
          const context = handle.plan.methodOwner!.classContextualKey;
          if (handle.plan.methodOwner!.inferredClassNameDynamic && context)
            this.validateExtractionContext(context);
        }
      }
    }
    // Generated owner operations must use the realm globals rather than authored
    // lexical bindings. All reads/renames use the retained semantic identities.
    const protection = makeCodeDependency(session, () => {
      for (const global of ['Reflect', 'Object', 'TypeError', 'ReferenceError']) {
        const scope: NativeScope | null = makeScope(
          this.runtime,
          this.event.scopeId,
          session.scopeParentId(this.event.scopeId),
        );
        this.protectExtractionGlobal(global, scope);
      }
    });
    const code = this.runtime.context.code;
    const source = (range: { start: number; end: number }): Code =>
      makeSourceFragment(session, range.start, range.end);
    const fail = (message: string): never => {
      throw this.buildCodeFrameError(message);
    };
    const generateUid = (name: string) => session.generateInternalUid(name);
    const products = new Map<number, EnvironmentExtractedFunction>();
    const product = (id: number): EnvironmentExtractedFunction => {
      const chosen = selected.get(id);
      if (chosen) return chosen.entry.extracted;
      const existing = products.get(id);
      if (existing) return existing;
      const method = byId.get(id);
      if (!method) return fail('missing bulk method extraction plan');
      const path = new NodePathImpl(
        this.runtime,
        {
          id,
          sequence: 0,
          side: 'enter',
          type: method.type,
          start: method.start,
          end: method.end,
          scopeId: method.scopeId,
          fields: [],
        },
        0,
      );
      const captures = method.plan.environmentCaptures.map(capture =>
        functionCapture(session, id, method.scopeId, capture),
      );
      const emitted = path.emitEnvironmentExtraction(method.plan, captures, [], {
        mode: 'environment',
        environment: { parameter: generateUid('environment') },
      }) as EnvironmentExtractedFunction;
      products.set(id, emitted);
      return emitted;
    };
    const methodCode = (id: number, homeObject: Code, name: Code): Code => {
      const chosen = selected.get(id);
      const emitted = product(id);
      return emitted.instantiate(chosen?.entry.factory ?? emitted.code, { homeObject, name });
    };
    let replacement: Code;
    let prologue: Code | undefined;
    const pendingClassAdditions: { array: OwnedEdit[]; edit: OwnedEdit }[] = [];
    let pendingClassOwner: number | undefined;
    let host = owner.host;
    if (object && 'properties' in owner) {
      const recipe = objectOwnerReplacement(owner, {
        code,
        source,
        generateUid,
        fail,
        methodCode,
        intrinsics: {
          defineProperty: 'Reflect.defineProperty',
          getOwnPropertyDescriptor: 'Reflect.getOwnPropertyDescriptor',
          ownKeys: 'Reflect.ownKeys',
          toObject: 'Object',
          setPrototypeOf: 'Object.setPrototypeOf',
        },
      });
      replacement = recipe.replacement;
      if (recipe.temporaries?.length) prologue = `let ${recipe.temporaries.join(',')};`;
      host = recipe.host;
    } else if ('plans' in owner) {
      const log = createClassMethodKeyLog(owner.methods, 'Reflect', { code, generateUid, fail });
      prologue = log.declaration;
      const patches: { start: number; end: number; code: Code }[] = [];
      // Erased overload/abstract signatures must leave with the owner rewrite:
      // a computed implementation key no longer matches their parser grouping.
      for (const method of owner.erasedMethods)
        patches.push({ start: method.start, end: method.end, code: '' });
      for (const method of owner.methods) {
        if (!method.private && method.kind !== 'constructor')
          patches.push({ ...method.key, code: log.key(method, source(method.key)) });
      }
      const initializations: Code[] = [];
      for (const [id, { entry, handle }] of selected) {
        const method = classDefinitions!.get(id)!;
        if (method.kind === 'constructor')
          fail('constructors cannot be installed as ordinary methods');
        if (method.private) {
          const methodOwner = handle.plan.methodOwner!;
          const home = session.classExtractionOwnerPlan(methodOwner.classId!).home;
          if (!home) fail('missing native private class home');
          const classReference = this.extractionClassReference(home!, id);
          const inferredClassNameReference =
            methodOwner.inferredClassNameDynamic && methodOwner.classContextualKey
              ? this.extractionContextName(methodOwner.classContextualKey, id)
              : methodOwner.inferredClassNameBinding
                ? code.template`"${makeBindingNameReference(session, methodOwner.inferredClassNameBinding.scopeId, methodOwner.inferredClassNameBinding.name)}"`
                : undefined;
          const privateContext = {
            code,
            generateUid,
            generatePrivateUid: (name: string) => {
              const uid = session.generateExtractionPrivateUid(id, name);
              session.reserveInternalUid(uid);
              return uid;
            },
            fail,
            instantiate: (factory: Code, homeObject?: Code) =>
              entry.extracted.instantiate(factory, { homeObject }),
            anonymousClass: (native: { classId?: number; classNameInsertion?: number }) => {
              if (native.classId == null || native.classNameInsertion == null)
                return fail('anonymous class requires native owner identity');
              const state = anonymousExtractionClassNames(session);
              const previous = state.names.get(native.classId);
              if (previous && state.installed.has(native.classId)) return { reference: previous };
              const name = previous ?? generateUid('extractedClass');
              state.names.set(native.classId, name);
              state.installed.add(native.classId);
              return {
                reference: name,
                headerInsertion: { start: native.classNameInsertion, code: ` ${name}` },
              };
            },
          };
          const recipe = classMethodInstallation(
            { ...methodOwner, classReference, inferredClassNameReference },
            entry.factory,
            'Reflect',
            privateContext,
          );
          patches.push({ start: method.start, end: method.end, code: recipe.replacement });
          if (recipe.headerInsertion)
            patches.push({
              start: recipe.headerInsertion.start,
              end: recipe.headerInsertion.start,
              code: recipe.headerInsertion.code,
            });
          initializations.push(recipe.initialization);
        } else {
          const plan = handle.plan;
          patches.push({ start: plan.body.start, end: plan.body.end, code: '' });
          initializations.push(
            loggedClassMethodInstallation(method, log.owner(method.id), entry.factory, 'Reflect', {
              code,
              generateUid,
              fail,
              instantiate: (factory, homeObject, name) =>
                entry.extracted.instantiate(factory, { homeObject, name }),
            }),
          );
        }
      }
      const pending = PENDING_EXTRACTION_CLASS_EDITS.get(session);
      if (pending?.phase === session.phaseToken) {
        const additions = pending.edits.get(owner.id) ?? [];
        for (const addition of additions) {
          const array = EXTRACTION_ADDITION_ARRAYS.get(addition) ?? this.runtime.edits;
          pendingClassAdditions.push({ array, edit: addition });
          const value = PENDING_EXTRACTION_CLASS_CONTENTS.get(addition) ?? addition.content ?? '';
          patches.push({ start: addition.start, end: addition.end, code: value });
        }
        pendingClassOwner = owner.id;
      }
      patches.push({
        start: owner.insertion,
        end: owner.insertion,
        code: combineExtractionCode(initializations),
      });
      patches.sort((a, b) => a.start - b.start || a.end - b.end);
      let cursor = owner.start;
      const replacements: Code[] = [];
      for (const patch of patches) {
        if (patch.start < cursor) fail('conflicting native class owner recipes');
        replacements.push(source({ start: cursor, end: patch.start }), patch.code);
        cursor = patch.end;
      }
      replacements.push(source({ start: cursor, end: owner.end }));
      replacement = combineExtractionCode(replacements);
    } else return fail('invalid native extraction owner');
    const content = realizeContent(session, code.template`${protection}${replacement}`);
    if (prologue) {
      if (!host) fail('owner installation requires a native declaration host');
      const scopeId =
        session.ownedScopeId(host!.id) ?? (host!.id === this.id ? this.event.scopeId : undefined);
      if (scopeId == null) fail('missing native declaration host scope');
      makeScope(this.runtime, scopeId!, session.scopeParentId(scopeId!)).push(prologue);
    }
    const declarationParts: Code[] = [];
    for (const { entry } of selected.values()) declarationParts.push('\n;', entry.declaration);
    const declarations = combineExtractionCode(declarationParts);
    const before = this.runtime.edits.length;
    if (selected.size) {
      if (options.placement === 'end') this.runtime.context.appendToProgram(declarations);
      else this.runtime.context.prependToProgram(declarations);
    } else
      this.runtime.edits.push({
        kind: 'AppendLeft',
        start: this.start,
        end: this.start,
        content: '',
        owner: this.runtime.owner,
        order: this.runtime.nextOrder(),
        [EDIT_OWNER]: this.runtime.ownerIdentity,
      });
    const insertion = this.runtime.edits[before];
    if (!insertion) fail('missing owner extraction insertion');
    const selfCopy =
      content.contentParts?.some(
        part =>
          typeof part !== 'string' && (!('kind' in part) || part.kind === 'structured-source'),
      ) ?? false;
    const edit: OwnedEdit = {
      kind: 'Replace',
      selfCopy,
      start: this.start,
      end: this.end,
      ...content,
      owner: this.runtime.owner,
      order: insertion!.order,
      [EDIT_OWNER]: this.runtime.ownerIdentity,
    };
    this.runtime.edits.push(edit);
    session.registerExtractionGroup(
      this.id,
      insertion!.order!,
      [insertion!, edit],
      undefined,
      'extraction',
      true,
    );
    for (const { array, edit } of pendingClassAdditions) {
      const index = array.indexOf(edit);
      if (index >= 0) array.splice(index, 1);
    }
    if (pendingClassOwner != null)
      PENDING_EXTRACTION_CLASS_EDITS.get(session)?.edits.delete(pendingClassOwner);
    for (const { handle } of selected.values()) handle.claim();
    for (const emitted of products.values()) ENVIRONMENT_HANDLES.get(emitted)!.claim();
    installedOwners.ids.add(this.id);
  }

  copyExpression(options: ExpressionCopyOptions = {}): CopiedExpression {
    const session = this.runtime.session;
    session.assertActive(this.runtime.phaseToken);
    if (!this.runtime.capabilities.copy)
      throw this.buildCodeFrameError('undeclared expression copy capability');
    const substitutions = options.substitutions ?? [];
    const ids = substitutions.map((entry, replacement) => {
      if ('binding' in entry) {
        const identity = bindingIdentity(entry.binding);
        if (identity.session !== session)
          throw this.buildCodeFrameError('copy substitution binding belongs to a different phase');
        return { scopeId: identity.scopeId, name: identity.name, replacement };
      }
      const target = entry.target;
      if ('kind' in target && target.kind === 'expression-copy-target')
        return { nodeId: expressionCopyTargetId(session, target), replacement };
      if (!(target instanceof NodePathImpl) || target.runtime.session !== session)
        throw this.buildCodeFrameError('copy substitution target belongs to a different phase');
      session.assertActive(target.runtime.phaseToken);
      return { nodeId: target.id, replacement };
    });
    const renames = (options.renames ?? []).map(({ binding, name }) => {
      const identity = bindingIdentity(binding);
      if (identity.session !== session)
        throw this.buildCodeFrameError('copy rename binding belongs to a different phase');
      return { scopeId: identity.scopeId, name: identity.name, replacement: name };
    });
    const replacements = substitutions.map(({ replacement }) =>
      snapshotCopyCode(session, replacement),
    );
    const plan = session.expressionCopyPlan(
      this.id,
      ids,
      renames,
      replacements.map(contentParts => realizedContentText({ contentParts }, session.source)),
    );
    const parts: EditContentPart[] = [];
    for (const part of plan.parts) {
      if (part.substitution != null) parts.push(...replacements[part.substitution]);
      else if (part.text != null) parts.push(part.text);
      else parts.push(Object.freeze({ kind: 'snapshot', start: part.start!, end: part.end! }));
    }
    return makeCopiedExpression(session, parts);
  }

  getSource(): SourceFragment {
    this.runtime.session.assertActive(this.runtime.phaseToken);
    return makeSourceFragment(this.runtime.session, this.event.start, this.event.end);
  }
  withDeclarationName(name: string): CompositeFragment {
    let identifier: CodeFragment;
    try {
      identifier = this.runtime.context.code.identifier(name);
    } catch (cause) {
      throw this.#pluginError(`Invalid declaration identifier: ${name}`, cause);
    }
    const metadata = this.event as NativeEvent & Record<string, unknown>;
    const anchor = metadata.declarationNameAnchor;
    if (
      (this.event.type !== 'Function' && this.event.type !== 'Class') ||
      typeof anchor !== 'number' ||
      anchor < this.event.start ||
      anchor > this.event.end ||
      typeof metadata.declarationNamePrefix !== 'boolean'
    ) {
      throw this.buildCodeFrameError(
        'withDeclarationName only supports anonymous function and class declarations with native metadata',
      );
    }
    const parts: (string | CodeFragment | SourceFragment)[] = [
      makeSourceFragment(this.runtime.session, this.event.start, anchor),
    ];
    if (metadata.declarationNamePrefix) parts.push(' ');
    parts.push(identifier);
    parts.push(makeSourceFragment(this.runtime.session, anchor, this.event.end));
    return Object.freeze({ kind: 'composite', parts: Object.freeze(parts) });
  }
  sourceText(): string {
    return this.runtime.session.source.slice(this.event.start, this.event.end);
  }
  getComments(relation: 'inner') {
    if (
      !this.deliveredRoute ||
      relation !== 'inner' ||
      this.runtime.capabilities.comments !== relation
    ) {
      throw this.#pluginError(
        `undeclared comment relation ${relation} (declare comments: 'inner' on the visitor contract)`,
      );
    }
    return this.event.comments ?? [];
  }
  snapshot(options: SnapshotOptions = {}): Readonly<NodeView> {
    const fields = options.fields;
    let source = this.node as NodeView & Record<string, unknown>;
    if (fields) {
      for (const field of fields)
        if (!FIELD_KEY_IDS.has(field)) throw new Error(`unknown snapshot field ${field}`);
      const inspected = this.runtime.context.inspect([
        { nodeId: this.event.id, fields: fields as NativeFieldKey[] },
      ])[0];
      if (inspected) Object.assign(source, inspected);
    }
    const snapshot: Record<string, unknown> = {
      id: source.id,
      type: source.type,
      start: source.start,
      end: source.end,
      scopeId: source.scopeId,
    };
    if (source.scopeParentId != null) snapshot.scopeParentId = source.scopeParentId;
    for (const field of fields ??
      Object.keys(source).filter(
        key =>
          key !== 'fields' &&
          (!FIELD_KEY_IDS.has(key) || this.declaredFields.includes(key as NativeFieldKey)),
      )) {
      if (!(field in snapshot) && field in source) snapshot[field] = source[field];
    }
    if (options.ancestry === 'none') {
      delete snapshot.parentId;
      delete snapshot.parentType;
      delete snapshot.parentStart;
    }
    if (options.ancestry === 'parent' && this.event.parentId != null) {
      snapshot.parentId = this.event.parentId;
      snapshot.parentType = this.event.parentType;
    }
    return Object.freeze(snapshot) as Readonly<NodeView>;
  }
  getLocation(): SourceLocation {
    return this.runtime.session.sourceLocation(this.event.start, this.event.end);
  }
  is<TType extends string>(type: TType): this is NativeNodePath<NodeOfType<TType>> {
    return type === this.event.type;
  }
  childrenUnchecked(options?: ChildAccessOptions): readonly NativeNodePath[] {
    return this.runtime.children(
      this.event,
      this.ancestryDepth,
      undefined,
      this.declaredChildren?.['*'],
      childAccessFilter(options),
    );
  }
  getChildren(options?: ChildAccessOptions): readonly NativeNodePath[] {
    this.#assertChildRole('*');
    return this.childrenUnchecked(options);
  }
  get(
    key: string,
    options?: ChildAccessOptions,
  ): NativeNodePath | readonly NativeNodePath[] | null {
    this.#assertChildRole(key);
    if (key === '*') return this.childrenUnchecked(options);
    const filter = childAccessFilter(options);
    const declaration = CHILD_ROLES[this.event.type]?.[key];
    if (declaration == null) return null;
    return declaration.list
      ? this.runtime.children(
          this.event,
          this.ancestryDepth,
          key,
          this.declaredChildren?.[key],
          filter,
        )
      : this.runtime.child(
          this.event,
          this.ancestryDepth,
          key,
          this.declaredChildren?.[key],
          filter,
        );
  }
  getChild(key: string, options?: ChildAccessOptions): NativeNodePath | null {
    const value = this.get(key, options);
    if (Array.isArray(value)) throw new Error(`${this.node.type}.${key} is a child list`);
    return value as NativeNodePath | null;
  }
  getChildList(key: string, options?: ChildAccessOptions): readonly NativeNodePath[] {
    const value = this.get(key, options);
    if (value == null && CHILD_ROLES[this.event.type]?.[key] == null) return [];
    if (!Array.isArray(value)) throw new Error(`${this.node.type}.${key} is not a child list`);
    return value;
  }
  matchesPattern(pattern: string, allowPartial = false): boolean {
    const capabilities = this.runtime.capabilities;
    const fields =
      this.ancestryDepth > 0
        ? capabilities.ancestorFields?.[this.type]
        : this.deliveredRoute
          ? capabilities.declaredFields
          : capabilities.childFields?.[this.type];
    // Super, spread elements, and other non-members cannot match. An identifier
    // reached through a memberPath declaration is not a static chain either:
    // `Icon.select({})` and `other({})` share one Expression callee contract.
    const field = patternField(this.type);
    if (field == null) return false;
    if (!fields?.includes(field)) {
      if (field === 'name' && fields?.includes('memberPath')) return false;
      throw this.#pluginError(`matchesPattern requires declared field ${field}`);
    }
    const memberPath = this.node[field];
    // This validates the small pattern contract, never JavaScript source.
    if (pattern.includes('\\'))
      for (let i = 0; i < pattern.length; i++)
        if (pattern[i] === '\\' && pattern[++i] !== '.' && pattern[i] !== '\\') return false;
    if (!pattern.length || typeof memberPath !== 'string') return false;
    return memberPath === pattern || (allowPartial && memberPath.startsWith(`${pattern}.`));
  }
  #assertChildRole(role: string): void {
    const rules =
      this.ancestryDepth === 0
        ? this.runtime.capabilities.childRules
        : this.runtime.capabilities.ancestorChildRules;
    if (
      !(this.declaredChildren
        ? Object.hasOwn(this.declaredChildren, role)
        : childRoleIsDeclared(rules?.[this.event.type] ?? [], role))
    )
      throw new Error(`${this.runtime.owner}: undeclared child role ${this.node.type}.${role}`);
  }
  #assertAncestry(): void {
    if (!this.runtime.allowsAncestry())
      throw new Error(`${this.runtime.owner}: undeclared ancestry access`);
  }
  #canReachParent(): boolean {
    return this.ancestryDepth < this.runtime.ancestryDepthLimit;
  }
  findParent(predicate: (path: NativeNodePath) => boolean): NativeNodePath | null {
    this.#assertAncestryMethod('findParent');
    let parent = this.parentPath;
    while (parent) {
      if (predicate(parent)) return parent;
      parent = parent.parentPath;
    }
    return null;
  }
  find(predicate: (path: NativeNodePath) => boolean): NativeNodePath | null {
    this.#assertAncestryMethod('find');
    let current: NativeNodePath | null = this;
    while (current) {
      if (predicate(current)) return current;
      current = current.parentPath;
    }
    return null;
  }
  getFunctionParent(): NativeNodePath | null {
    this.#assertAncestryMethod('getFunctionParent');
    return this.findParent(parent => alias('Function', parent.node.type));
  }
  getProgramParent(): NativeNodePath | null {
    this.#assertAncestryMethod('getProgramParent');
    return this.findParent(parent => parent.node.type === 'Program');
  }
  #assertAncestryMethod(
    method: 'findParent' | 'find' | 'getFunctionParent' | 'getProgramParent',
  ): void {
    const mode = this.runtime.capabilities.ancestry?.mode;
    const allowed =
      typeof mode === 'number' ||
      (method === 'findParent' || method === 'find'
        ? mode === 'findParent' || mode === 'functionParent' || mode === 'programParent'
        : method === 'getFunctionParent'
          ? mode === 'functionParent' || mode === 'programParent'
          : mode === 'programParent');
    if (!allowed)
      throw new Error(
        `${this.runtime.owner}: ancestry mode ${String(mode)} does not allow ${method}`,
      );
  }
  #edit(kind: EditKind, content?: string | CodeFragment): void {
    if (kind === 'Replace' || kind === 'Remove')
      markFunctionExtractionName(this.runtime.session, this.id);
    this.runtime.session.assertActive(this.runtime.phaseToken);
    this.runtime.edits.push({
      kind,
      start: this.event.start,
      end: this.event.end,
      content: typeof content === 'string' ? content : content?.code,
      mapping: typeof content === 'string' ? 'Sourceless' : mappingPolicy(content?.mapping),
      names:
        typeof content === 'string' ? undefined : content?.names ? [...content.names] : undefined,
      owner: this.runtime.owner,
      order: this.runtime.nextOrder(),
      [EDIT_OWNER]: this.runtime.ownerIdentity,
    });
  }
  /** Lower a provenance-carrying replacement into gap edits around kept source ranges.
   *
   * Source fragments that lie inside the replaced range, in order, survive in place:
   * no edit covers them, so other plugins' edits within those ranges compose instead
   * of conflicting, and their source mappings stay exact. Fragments that cannot be
   * kept (other session, out of range or order) degrade to plain-text copies.
   */
  #replaceStructured(fragment: Exclude<Code, string>): void {
    validateCodePhase(this.runtime.session, fragment);
    const parts = 'kind' in fragment && fragment.kind === 'composite' ? fragment.parts : [fragment];
    const session = this.runtime.session;
    const end = this.event.end;
    let cursor = this.event.start;
    let glue: EditContentPart[] = [];
    let glueHasCopy = false;
    let glueMapping: EditCommand['mapping'] = 'Sourceless';
    let glueNames: string[] = [];
    // All gap edits lowered from one structured replacement share an order. This
    // lets deferred source copies distinguish sibling gaps from unrelated edits
    // while preserving the original ordering against other commands.
    const order = this.runtime.nextOrder();
    const flush = (gapEnd: number) => {
      if (glue.length > 0 || gapEnd > cursor) {
        const shared = {
          kind: 'Replace' as const,
          start: cursor,
          end: gapEnd,
          mapping: glue.length === 0 ? ('Sourceless' as const) : glueMapping,
          names: glueNames.length > 0 ? glueNames : undefined,
          owner: this.runtime.owner,
          order,
          [EDIT_OWNER]: this.runtime.ownerIdentity,
        };
        if (glueHasCopy) this.runtime.edits.push({ ...shared, contentParts: glue });
        else this.runtime.edits.push({ ...shared, content: glue.join('') });
      }
      cursor = gapEnd;
      glue = [];
      glueHasCopy = false;
      glueMapping = 'Sourceless';
      glueNames = [];
    };
    for (const part of parts) {
      if (typeof part === 'string') {
        if (part) glue.push(part);
        continue;
      }
      if ('kind' in part) {
        if (part.kind === 'binding-reference' || part.kind === 'expression-copy') {
          const realized = realizeContent(session, part);
          if (realized.contentParts) glue.push(...realized.contentParts);
          else if (realized.content) glue.push(realized.content);
          glueHasCopy = true;
          continue;
        }
        const sameSession = sourceFragmentBelongsTo(part, session);
        if (sameSession && part.start >= cursor && part.end <= end && part.start <= part.end) {
          flush(part.start);
          cursor = part.end;
        } else if (sameSession) {
          glue.push({ start: part.start, end: part.end });
          glueHasCopy = true;
          if (glueMapping === 'Sourceless') glueMapping = 'AnchorBoundaries';
        } else {
          if (part.text()) glue.push(part.text());
          if (glueMapping === 'Sourceless') glueMapping = 'AnchorBoundaries';
        }
        continue;
      }
      validatePhaseAnchor(session, part);
      if (isProvenanceCode(part)) {
        const realized = realizeContent(session, part);
        if (realized.contentParts) glue.push(...realized.contentParts);
        else if (realized.content) glue.push(realized.content);
        glueHasCopy = true;
        continue;
      }
      if (part.code) glue.push(part.code);
      const policy = mappingPolicy(part.mapping);
      if (policy !== 'Sourceless') glueMapping = policy;
      if (part.names) glueNames.push(...part.names);
    }
    flush(end);
  }

  replaceWith(code: Code): void {
    validateCodePhase(this.runtime.session, code);
    let factory =
      typeof code !== 'string' && 'kind' in code && code.kind === 'composite'
        ? ENVIRONMENT_FACTORY_HANDLES.get(code)
        : undefined;
    if (!factory && typeof code !== 'string' && 'kind' in code && code.kind === 'composite') {
      for (let at = 0; at < code.parts.length; at++) {
        const part = code.parts[at];
        const marker =
          typeof part === 'object' && !('kind' in part)
            ? ENVIRONMENT_FACTORY_MARKERS.get(part)
            : undefined;
        if (!marker) continue;
        if (!marker.parts.every((expected, offset) => code.parts[at + offset] === expected))
          throw this.buildCodeFrameError(
            'factory replacement must preserve the complete extracted factory',
          );
        if (factory && factory !== marker.handle)
          throw this.buildCodeFrameError(
            'factory replacement cannot combine different extracted functions',
          );
        factory = marker.handle;
        at += marker.parts.length - 1;
      }
    }
    if (factory) {
      const session = this.runtime.session;
      if (
        factory.path.runtime.session !== session ||
        factory.phase !== session.phaseToken ||
        factory.path.id !== this.id
      )
        throw this.buildCodeFrameError(
          'extracted factory replacement requires its original function path',
        );
      if (factory.plan.requiresContainer)
        throw this.buildCodeFrameError('method extraction requires owner-level installation');
      if (factory.claimed())
        throw this.buildCodeFrameError('extracted function is already installed');
      const order = this.runtime.nextOrder();
      const content = realizeContent(session, code);
      const edit: OwnedEdit = {
        kind: 'Replace',
        start: this.start,
        end: this.end,
        ...content,
        selfCopy: content.contentParts != null,
        owner: this.runtime.owner,
        order,
        [EDIT_OWNER]: this.runtime.ownerIdentity,
      };
      const anchor: OwnedEdit = {
        kind: 'AppendLeft',
        start: this.start,
        end: this.start,
        content: '',
        owner: this.runtime.owner,
        order,
        [EDIT_OWNER]: this.runtime.ownerIdentity,
      };
      session.registerExtractionGroup(
        this.id,
        order,
        [edit, anchor],
        undefined,
        'extraction',
        true,
      );
      this.runtime.edits.push(edit, anchor);
      markFunctionExtractionName(session, this.id);
      factory.claim();
      return;
    }
    const product =
      typeof code !== 'string' && 'kind' in code && code.kind === 'composite'
        ? EXTRACTION_NAME_PRODUCTS.get(code)
        : undefined;
    const originalProduct =
      product?.path.runtime.session === this.runtime.session && product.path.id === this.id;
    if (originalProduct) markFunctionExtractionName(this.runtime.session, this.id);
    if (typeof code === 'string' || (!('kind' in code) && !isProvenanceCode(code)))
      this.#edit('Replace', code);
    else this.#replaceStructured(code);
    if (originalProduct) product!.claim();
  }
  replaceWithMultiple(code: readonly Code[]): void {
    if (code.some(value => typeof value !== 'string' && isProvenanceCode(value))) {
      const parts: CompositeFragment['parts'][number][] = [];
      code.forEach((value, index) => {
        if (index > 0) parts.push('\n');
        if (typeof value !== 'string' && 'kind' in value && value.kind === 'composite')
          parts.push(...value.parts);
        else parts.push(value);
      });
      this.#replaceStructured({ kind: 'composite', parts });
      return;
    }
    const fragments = code as readonly (string | CodeFragment)[];
    if (fragments.length === 1) {
      const fragment = fragments[0]!;
      this.#edit(
        'Replace',
        typeof fragment === 'string' ? { code: fragment, mapping: 'anchor-boundaries' } : fragment,
      );
      return;
    }
    const first = fragments[0];
    const policy =
      typeof first === 'string' ? 'anchor-boundaries' : (first?.mapping ?? 'sourceless');
    let separate = false;
    for (const value of fragments) {
      if (
        (typeof value === 'string' ? 'anchor-boundaries' : (value.mapping ?? 'sourceless')) !==
          policy ||
        (typeof value !== 'string' && value.names?.length)
      ) {
        separate = true;
        break;
      }
    }
    if (separate) {
      // Keep one ranged replacement for conflicts, with preceding zero-width
      // replacement runs at the same affinity. They form one deduplication unit.
      const order = this.runtime.nextOrder();
      let separatorNeeded = false;
      fragments.forEach((value, index) => {
        if (separatorNeeded)
          this.runtime.edits.push({
            kind: 'Replace',
            start: this.event.start,
            end: this.event.start,
            content: '\n',
            mapping: 'Sourceless',
            owner: this.runtime.owner,
            order,
            [EDIT_OWNER]: this.runtime.ownerIdentity,
          });
        const mapping =
          typeof value === 'string' ? 'AnchorBoundaries' : mappingPolicy(value.mapping);
        const text = typeof value === 'string' ? value : value.code;
        // A sourceless separator can share the preceding sourceless run. Mapped
        // runs retain a separate separator so its provenance stays unmapped.
        const absorbSeparator = mapping === 'Sourceless' && index < fragments.length - 1;
        this.runtime.edits.push({
          kind: 'Replace',
          start: this.event.start,
          end: index === fragments.length - 1 ? this.event.end : this.event.start,
          content: absorbSeparator ? text + '\n' : text,
          mapping,
          names: typeof value === 'string' || !value.names ? undefined : [...value.names],
          owner: this.runtime.owner,
          order,
          [EDIT_OWNER]: this.runtime.ownerIdentity,
        });
        separatorNeeded = !absorbSeparator;
      });
      return;
    }
    this.#edit('Replace', joinFragments(fragments));
  }
  update(code: Code): void {
    this.replaceWith(code);
  }
  overwrite(code: Code): void {
    this.replaceWith(code);
  }
  remove(): void {
    this.#edit('Remove');
  }
  removeDeclarators(declarators: readonly NodePathView[]): void {
    this.runtime.session.assertActive(this.runtime.phaseToken);
    if (!this.runtime.capabilities.declaratorEditing)
      throw this.buildCodeFrameError('undeclared declaratorEditing capability');
    if (this.type !== 'VariableDeclaration')
      throw this.buildCodeFrameError('removeDeclarators requires a VariableDeclaration path');
    const ids = declarators.map(declarator => {
      if (
        !(declarator instanceof NodePathImpl) ||
        declarator.runtime.session !== this.runtime.session
      )
        throw this.buildCodeFrameError(
          'removeDeclarators requires paths from the same phase/session',
        );
      this.runtime.session.assertActive(declarator.runtime.phaseToken);
      if (declarator.type !== 'VariableDeclarator')
        throw this.buildCodeFrameError(
          'removeDeclarators requires direct VariableDeclarator children',
        );
      return declarator.id;
    });
    const ranges = this.runtime.session.removeDeclaratorsPlan(this.id, ids);
    const order = this.runtime.nextOrder();
    for (const range of ranges)
      this.runtime.edits.push({
        kind: range.replacement == null ? 'Remove' : 'Replace',
        start: range.start,
        end: range.end,
        content: range.replacement,
        owner: this.runtime.owner,
        order,
        [EDIT_OWNER]: this.runtime.ownerIdentity,
      });
  }
  #insert(
    kind: EditKind,
    offset: number,
    content: Code | readonly Code[],
    prefix = '',
    suffix = '',
  ): void {
    this.runtime.session.assertActive(this.runtime.phaseToken);
    validateCodePhase(this.runtime.session, content);
    if (
      typeof content === 'string' ||
      (!isFragmentList(content) && !('kind' in content) && !isProvenanceCode(content))
    ) {
      const fragment = typeof content === 'string' ? undefined : content;
      this.runtime.edits.push({
        kind,
        start: offset,
        end: offset,
        content: prefix + (typeof content === 'string' ? content : fragment!.code) + suffix,
        mapping: fragment ? mappingPolicy(fragment.mapping) : undefined,
        names: fragment?.names ? [...fragment.names] : undefined,
        owner: this.runtime.owner,
        order: this.runtime.nextOrder(),
        [EDIT_OWNER]: this.runtime.ownerIdentity,
      });
      return;
    }
    if (
      isFragmentList(content) ||
      (typeof content !== 'string' && 'kind' in content && content.kind === 'composite')
    ) {
      const parts: Code[] = [];
      if (prefix) parts.push(prefix);
      if (isFragmentList(content)) {
        content.forEach((part, index) => {
          if (index > 0) parts.push('\n');
          parts.push(part);
        });
      } else {
        parts.push(...content.parts);
      }
      if (suffix) parts.push(suffix);
      if (kind === 'PrependLeft' || kind === 'PrependRight' || kind === 'Prefix') parts.reverse();
      for (const part of parts) this.#insert(kind, offset, part);
      return;
    }
    this.runtime.edits.push({
      kind,
      start: offset,
      end: offset,
      ...realizeContent(this.runtime.session, content, prefix, suffix),
      owner: this.runtime.owner,
      order: this.runtime.nextOrder(),
      [EDIT_OWNER]: this.runtime.ownerIdentity,
    });
  }
  insertBefore(content: Code): void {
    this.#insert('PrependRight', this.event.start, content);
  }
  insertAfter(content: Code): void {
    this.#insert('AppendLeft', this.event.end, content);
  }
  moveTo(destination: number): void {
    if (destination > this.event.start && destination < this.event.end)
      throw new Error('move destination cannot be inside the moved node');
    this.runtime.edits.push({
      kind: 'Move',
      start: this.event.start,
      end: this.event.end,
      destination,
      owner: this.runtime.owner,
      order: this.runtime.nextOrder(),
      [EDIT_OWNER]: this.runtime.ownerIdentity,
    });
  }
  #bodyOffset(prepend: boolean): number {
    if (this.event.type === 'BlockStatement' || this.event.type === 'FunctionBody')
      return prepend ? this.event.start + 1 : this.event.end - 1;
    const metadata = this.event as NativeEvent & Record<string, unknown>;
    return Number(
      metadata[prepend ? 'bodyStart' : 'bodyEnd'] ?? (prepend ? this.event.start : this.event.end),
    );
  }
  unshiftContainer(key: 'body', code: Code | readonly Code[]): void {
    if (key !== 'body') throw new Error(`Unsupported container: ${key}`);
    this.#insert('AppendRight', this.#bodyOffset(true), code);
  }
  pushContainer(key: 'body', code: Code | readonly Code[]): void {
    if (key !== 'body') throw new Error(`Unsupported container: ${key}`);
    this.#insert('PrependLeft', this.#bodyOffset(false), code);
  }
  addComment(position: 'leading' | 'trailing' | 'inner', content: string, line = false): void {
    // New line terminators can change return/yield/throw and postfix grammar.
    // Inline comments use a single-line block, without requiring hidden ancestry.
    const safeLine =
      line && position === 'leading' && this.runtime.session.startsLine(this.event.start);
    const escaped = content.replace(/\*\//g, '* /').replace(/[\r\n\u2028\u2029]/g, ' ');
    const comment = safeLine ? `//${escaped}\n` : `/*${escaped}*/`;
    if (position === 'leading') this.insertBefore(comment);
    else if (position === 'trailing') this.insertAfter(comment);
    else this.prependToBody(comment);
  }
  buildCodeFrameError(message: string): NativeTransformError {
    return this.#pluginError(message);
  }
  prependToBody(content: Code): void {
    this.unshiftContainer('body', content);
  }
  appendToBody(content: Code): void {
    this.pushContainer('body', content);
  }

  #pluginError(message: string, cause?: unknown): NativeTransformError {
    return new NativeTransformError(
      message,
      [
        {
          code: 'plugin-error',
          message,
          plugin: this.runtime.owner,
          phase: this.runtime.context.phase,
          start: this.event.start,
          end: this.event.end,
        },
      ],
      undefined,
      {
        cause,
        phase: this.runtime.context.phase,
        reason: 'plugin-error',
        loc: this.getLocation().start,
      },
    );
  }
  skip(): void {
    this.runtime.assertControl('skip');
    const event = this.event as TraversalEvent;
    if (event.traversalEnd != null) {
      addSkippedRange(
        this.runtime.state,
        event.id,
        event.traversalStart ?? event.sequence,
        event.traversalEnd,
      );
    } else {
      // Indexed routes, including projected children and ancestors, load their
      // bulk table once on demand, never through per-node native queries.
      const intervals = this.runtime.session.traversalIntervals();
      addSkippedRange(
        this.runtime.state,
        event.id,
        intervals[event.id * 2]!,
        intervals[event.id * 2 + 1]!,
        intervals,
      );
    }
  }
  stop(): void {
    this.runtime.assertControl('stop');
    this.runtime.state.stopped = true;
  }
  traverse<State>(visitors: readonly DefinedVisitor<State>[], state?: State): void {
    this.runtime.assertControl('nested-traverse');
    this.runtime.nested(this.event, visitors, state);
  }
  subscribeWithin(types: string | readonly string[]): void {
    this.runtime.assertControl('dynamic-subscriptions');
    this.runtime.widen(this.event, array(types), false);
  }
  subscribeForScope(types: string | readonly string[]): void {
    this.runtime.assertControl('dynamic-subscriptions');
    this.runtime.widen(this.event, array(types), true);
  }
  unsupported(reason: string): never {
    return this.runtime.context.unsupported(reason);
  }
}

type EditKind = EditCommand['kind'];
function mappingPolicy(value?: CodeFragment['mapping']): EditCommand['mapping'] {
  return (
    {
      sourceless: 'Sourceless',
      'anchor-start': 'AnchorStart',
      'anchor-boundaries': 'AnchorBoundaries',
      identity: 'Identity',
    } as const
  )[value ?? 'sourceless'];
}

type ScopeEdits = {
  exports: Map<number, { positions: Map<string, number>; parts: string[] }>;
  push?: OwnedEdit & { contentParts?: NonNullable<RealizedContent['contentParts']> };
};
// One phase shares an edit list across plugins and route runtimes. Structural
// wrappers and export clauses are keyed by that list so separate plugins cannot
// each emit another wrapper or another `export { ... }` for the same scope.
const scopeEditTransactions = new WeakMap<OwnedEdit[], Map<number, ScopeEdits>>();
function scopeEdits(runtime: PathRuntime, id: number): ScopeEdits {
  let transactions = scopeEditTransactions.get(runtime.edits);
  if (!transactions) scopeEditTransactions.set(runtime.edits, (transactions = new Map()));
  let edits = transactions.get(id);
  if (!edits) transactions.set(id, (edits = { exports: new Map() }));
  return edits;
}
function insertionTarget(
  session: NativeTransformSession,
  scopeId: number,
): {
  id: number;
  metadata: NonNullable<ReturnType<NativeTransformSession['scopeMetadata']>>;
} | null {
  let id = scopeId;
  let metadata = session.scopeMetadata(id);
  // Modes 4 and 5 store the host scope id in the start word.
  if (metadata && (metadata.kind === 4 || metadata.kind === 5)) {
    id = metadata.start;
    metadata = session.scopeMetadata(id);
  }
  if (!metadata || metadata.kind === 3 || metadata.kind === 4 || metadata.kind === 5) return null;
  return { id, metadata };
}

function makeScope(runtime: PathRuntime, id: number, parentId: number | null): NativeScope {
  const cached = runtime.scopeCache?.get(id);
  if (cached) return cached;
  const scope = new ScopeImpl(runtime, id, parentId);
  (runtime.scopeCache ??= new Map()).set(id, scope);
  return scope;
}

class ScopeImpl implements NativeScope {
  // Scope methods historically close over their owner. Keep them bound for
  // destructured calls; parent/path accessors and push can share a prototype.
  private parentScope: NativeScope | undefined = undefined;
  private ownerPath: NativeNodePath | null | undefined = undefined;
  constructor(
    private readonly runtime: PathRuntime,
    readonly id: number,
    readonly parentId: number | null,
  ) {}
  get parent(): NativeScope | null {
    const { runtime, parentId } = this;
    return parentId == null
      ? null
      : (this.parentScope ??= makeScope(
          runtime,
          parentId,
          runtime.session.scopeParentId(parentId),
        ));
  }
  get path(): NativeNodePath | null {
    return this.ownerPath === undefined
      ? (this.ownerPath = scopeOwnerPath(this.runtime, this.id))
      : this.ownerPath;
  }
  hasBinding = (name: string): boolean =>
    this.runtime.session.resolveBindingScope(name, this.id) != null;
  hasGlobal = (name: string): boolean => this.runtime.session.hasGlobal(name);
  getBinding = (name: string): NativeBinding | null => {
    const { runtime, id } = this;
    const session = runtime.session;
    const binding = session.resolveBinding(name, id);
    if (binding) return makeBinding(runtime, binding);
    const references = session.globalBindingReferences(name);
    if (references.length > 0)
      return {
        name,
        global: true,
        reference: null,
        declaration: null,
        declarations: [],
        spaces: [],
        ambient: false,
        importKind: null,
        references,
        path: null,
        scope: null,
      };
    return null;
  };
  getBindings = (names: readonly string[]): NativeBinding[] => {
    const { runtime, id } = this;
    const session = runtime.session;
    const bindings = session.resolveBindings(names, id);
    return bindings.map(binding => makeBinding(runtime, binding));
  };
  getProgramParent = (): NativeScope => {
    const { runtime, id, parentId } = this;
    const session = runtime.session;
    if (runtime.programScope) return runtime.programScope;
    // Follow scope identities without materializing intermediate public views.
    let root = id;
    let parent = parentId;
    while (parent != null) {
      root = parent;
      parent = session.scopeParentId(root);
    }
    return (runtime.programScope = makeScope(runtime, root, null));
  };
  push(content: Code): void {
    const { runtime, id } = this;
    const session = runtime.session;
    const owner = this.path;
    if (!owner) throw new Error(`Cannot find owner path for scope ${id}`);
    const target = insertionTarget(session, id);
    if (!target) throw new Error(`Scope ${id} has no statement insertion body`);
    const { metadata } = target;
    const wrapping = metadata.kind === 1 || metadata.kind === 2;
    const edits = scopeEdits(runtime, target.id);
    const suffix = metadata.kind === 1 ? '\n;\nreturn (' : '\n;\n';
    if (!edits.push) {
      edits.push = {
        kind: 'AppendLeft',
        start: metadata.start,
        end: metadata.start,
        ...realizeContent(session, content, wrapping ? '{\n' : '\n;\n', suffix),
        owner: runtime.owner,
        order: runtime.nextOrder(),
        [EDIT_OWNER]: runtime.ownerIdentity,
      };
      runtime.edits.push(edits.push);
      if (wrapping)
        runtime.edits.push({
          kind: 'AppendLeft',
          start: metadata.end,
          end: metadata.end,
          content: metadata.kind === 1 ? ');}' : '}',
          owner: runtime.owner,
          order: runtime.nextOrder(),
          [EDIT_OWNER]: runtime.ownerIdentity,
        });
      return;
    }
    // Keep a single push in its compact form. On repetition, append to parts
    // without realizing or copying contributions already queued by this phase.
    let parts = edits.push.contentParts;
    if (parts == null) {
      parts = [edits.push.content!.slice(0, -suffix.length)];
      edits.push.content = undefined;
      edits.push.contentParts = parts;
    } else {
      const tail = parts.pop() as string;
      const preceding = tail.slice(0, -suffix.length);
      if (preceding) parts.push(preceding);
    }
    parts.push('\n\n;\n\n');
    const realized = realizeContent(session, content);
    if (realized.content != null) parts.push(realized.content);
    else for (const part of realized.contentParts) parts.push(part);
    parts.push(suffix);
  }
  generateUid = (name?: string): string => this.runtime.session.generateUid(name);
  rename = (name: string, replacement = this.runtime.session.generateUid(name)): string => {
    const { runtime, id } = this;
    const session = runtime.session;
    const bindingScopeId = session.resolveBindingScope(name, id);
    if (bindingScopeId == null) throw new Error(`Cannot rename unbound identifier ${name}`);
    native.validateIdentifier(replacement);
    session.assertRenameTarget(replacement);
    const plan = session.bindingRenamePlan(name, bindingScopeId);
    session.replaceCompilerRenameTargets(bindingScopeId, name);
    const renameTargets: OwnedEdit[] = [];
    session.recordBindingRename(bindingScopeId, name, replacement);
    for (const target of plan.targets) {
      const content =
        target.kind === 1
          ? `${name === '__proto__' ? '["__proto__"]' : name}: ${replacement}`
          : target.kind === 2
            ? `${name} as ${replacement}`
            : target.kind === 3
              ? `${replacement} as ${name}`
              : replacement;
      const edit: OwnedEdit = {
        kind: 'Replace',
        start: target.start,
        end: target.end,
        content,
        mapping: 'AnchorBoundaries',
        names: [name],
        owner: runtime.owner,
        order: runtime.nextOrder(),
        [EDIT_OWNER]: runtime.ownerIdentity,
      };
      runtime.edits.push(edit);
      renameTargets.push(edit);
    }
    session.recordCompilerRenameTargets(bindingScopeId, name, renameTargets, runtime.edits);
    const exportEdits = scopeEdits(runtime, bindingScopeId).exports;
    for (const declaration of plan.exports) {
      let entry = exportEdits.get(declaration.start);
      if (!entry) {
        const parts = ['\nexport { '];
        const positions = new Map<string, number>();
        for (const external of session.bindingRenameExportNames(declaration.start)) {
          if (positions.size > 0) parts.push(', ');
          positions.set(external, parts.length);
          parts.push(external);
        }
        parts.push(' };');
        const edit: OwnedEdit = {
          kind: 'AppendLeft',
          start: declaration.end,
          end: declaration.end,
          contentParts: parts,
          owner: runtime.owner,
          order: runtime.nextOrder(),
          [EDIT_OWNER]: runtime.ownerIdentity,
        };
        entry = { positions, parts };
        exportEdits.set(declaration.start, entry);
        runtime.edits.push(
          {
            kind: 'Replace',
            start: declaration.start,
            end: declaration.start + 6,
            content: '',
            owner: runtime.owner,
            order: runtime.nextOrder(),
            [EDIT_OWNER]: runtime.ownerIdentity,
          },
          edit,
        );
      }
      entry.parts[entry.positions.get(name)!] =
        name === replacement ? name : `${replacement} as ${name}`;
    }
    return replacement;
  };
}

function scopeOwnerPath(runtime: PathRuntime, scopeId: number): NativeNodePath | null {
  const owner = runtime.session.scopeMetadata(scopeId);
  return owner ? pathForId(runtime, owner.ownerId) : null;
}

/** @internal Provenance for operations accepting a binding handle. */
export function bindingIdentity(binding: NativeBinding) {
  return BindingImpl.identity(binding);
}

function makeBinding(
  runtime: PathRuntime,
  binding: QueryResult['bindings'][number],
): NativeBinding {
  return new BindingImpl(runtime, binding);
}

class BindingImpl implements NativeBinding {
  readonly global = false;
  readonly #runtime: PathRuntime;
  readonly #name: string;
  readonly #scopeId: number;
  #identity:
    | {
        session: NativeTransformSession;
        phaseToken: object;
        scopeId: number;
        name: string;
      }
    | undefined;

  static identity(binding: NativeBinding) {
    if (!binding || typeof binding !== 'object' || !(#runtime in binding))
      throw new Error('binding does not belong to a native phase');
    const runtime = binding.#runtime;
    runtime.session.assertActive(runtime.phaseToken);
    return (binding.#identity ??= {
      session: runtime.session,
      phaseToken: runtime.phaseToken,
      scopeId: binding.#scopeId,
      name: binding.#name,
    });
  }

  readonly name: string;
  readonly scopeId: number;
  readonly declaration: NodeSummary | null;
  readonly references: NativeBinding['references'];
  readonly declarations: NativeBinding['declarations'];
  readonly spaces: NativeBinding['spaces'];
  readonly ambient: boolean;
  readonly importKind: NativeBinding['importKind'];
  private lazyPath: NativeNodePath | null | undefined;
  private lazyScope: NativeScope | undefined;
  private lazyReference: BindingReferenceFragment | undefined;

  constructor(runtime: PathRuntime, binding: QueryResult['bindings'][number]) {
    this.#runtime = runtime;
    this.#name = binding.name;
    this.#scopeId = binding.scopeId;
    this.name = binding.name;
    this.scopeId = binding.scopeId;
    this.declaration = binding.declaration;
    this.references = binding.references;
    this.declarations = binding.declarations;
    this.spaces = binding.spaces;
    this.ambient = binding.ambient;
    this.importKind = binding.importKind;
  }

  get path(): NativeNodePath | null {
    return this.lazyPath === undefined
      ? (this.lazyPath = bindingOwnerPath(this.#runtime, this.declaration))
      : this.lazyPath;
  }
  get reference(): BindingReferenceFragment {
    this.#runtime.session.assertActive(this.#runtime.phaseToken);
    return (this.lazyReference ??= makeBindingReference(
      this.#runtime.session,
      this.#scopeId,
      this.#name,
    ));
  }

  get scope(): NativeScope {
    return (this.lazyScope ??= makeScope(
      this.#runtime,
      this.#scopeId,
      this.#runtime.session.scopeParentId(this.#scopeId),
    ));
  }
}

function bindingOwnerPath(
  runtime: PathRuntime,
  declaration: NodeSummary | null,
): NativeNodePath | null {
  let parentId = declaration?.parentId;
  let fallback: NativeNodePath | null =
    declaration == null ? null : pathForId(runtime, declaration.id);
  while (parentId != null) {
    const event = runtime.session.event(parentId);
    if (!event) break;
    const path = makePath(runtime, event);
    fallback = path;
    if (isBindingOwnerType(event.type)) return path;
    parentId = event.parentId;
  }
  return fallback;
}
function pathForId(runtime: PathRuntime, nodeId: number): NativeNodePath | null {
  const event = runtime.session.event(nodeId);
  return event ? makePath(runtime, event) : null;
}
function isBindingOwnerType(type: string): boolean {
  return (
    type === 'VariableDeclarator' ||
    type === 'Function' ||
    type === 'Class' ||
    type === 'ImportSpecifier' ||
    type === 'ImportDefaultSpecifier' ||
    type === 'ImportNamespaceSpecifier' ||
    type === 'FormalParameter' ||
    type === 'FormalParameterRest' ||
    type === 'CatchParameter' ||
    type === 'TSTypeAliasDeclaration' ||
    type === 'TSInterfaceDeclaration' ||
    type === 'TSEnumDeclaration' ||
    type === 'TSModuleDeclaration' ||
    type === 'TSTypeParameter' ||
    type === 'TSImportEqualsDeclaration'
  );
}

function joinFragments(values: readonly (string | CodeFragment)[]): CodeFragment {
  return {
    code: values.map(value => (typeof value === 'string' ? value : value.code)).join('\n'),
    mapping:
      typeof values[0] === 'string' ? 'anchor-boundaries' : (values[0]?.mapping ?? 'sourceless'),
    names: values.flatMap(value => (typeof value === 'string' ? [] : [...(value.names ?? [])])),
  };
}
