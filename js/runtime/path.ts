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
const ENVIRONMENT_FACTORY_MARKERS = new WeakMap<
  CodeFragment,
  { handle: EnvironmentHandle; parts: CompositeFragment['parts'] }
>();
type InstalledExtractionContext = {
  id: number;
  parameter: string;
  environment: boolean;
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
      unsupported: plan.unsupported ?? null,
      unsupportedWithClosure: plan.closureUnsupported ?? null,
      emit: (
        configuration: Pick<FunctionExtractionOptions, 'closure'> | FunctionEnvironmentOptions = {},
      ) =>
        'mode' in configuration
          ? this.emitEnvironmentExtraction(plan, removeDirectives, configuration)
          : this.emitFunctionExtraction(plan, captures, removeDirectives, configuration),
    }) as FunctionExtractionPlan;
  }

  private emitEnvironmentExtraction(
    plan: ReturnType<NativeTransformSession['functionExtractionPlan']>,
    removeDirectives: readonly string[],
    options: FunctionEnvironmentOptions,
  ): EnvironmentExtractedFunction {
    this.runtime.session.assertActive(this.runtime.phaseToken);
    if (options.mode !== 'environment') throw this.buildCodeFrameError('invalid extraction mode');
    if (plan.environmentUnsupported) throw this.buildCodeFrameError(plan.environmentUnsupported);
    this.runtime.session.validateExtractionClosure(this.id, options.environment.parameter);
    this.runtime.session.reserveInternalUid(options.environment.parameter);
    const parameter = options.environment.parameter;
    const captures = Object.freeze(
      plan.environmentCaptures.map(capture =>
        functionCapture(this.runtime.session, this.id, this.event.scopeId, capture),
      ),
    );
    const parts: (
      | string
      | CodeFragment
      | SourceFragment
      | BindingReferenceFragment
      | CopiedExpression
    )[] = [makePhaseAnchor(this.runtime.session), `(${parameter})=>`];
    const sortedRewrites = [...plan.environment.rewrites].sort(
      (a, b) => a.start - b.start || b.end - a.end,
    );
    let rewriteVersion = -1;
    let composedRewrites = sortedRewrites;
    const sourceRewrites = (mode: 'compose' | 'snapshot') => {
      if (mode === 'snapshot') return sortedRewrites;
      const session = this.runtime.session;
      if (rewriteVersion === session.extractionCopyVersion) return composedRewrites;
      const boundaries = session.extractionCopyBoundaries(this.id);
      const intervals = session.traversalIntervals();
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
    const copy = (start: number, end: number) => {
      if (end <= start) return;
      parts.push(
        makeStructuredCode(this.runtime.session, mode => {
          const target: typeof parts = [];
          const rewrites = sourceRewrites(mode);
          let cursor = start;
          let left = 0,
            right = rewrites.length;
          while (left < right) {
            const mid = (left + right) >>> 1;
            if (rewrites[mid].start < start) left = mid + 1;
            else right = mid;
          }
          for (let index = left; index < rewrites.length && rewrites[index].start < end; index++) {
            const rewrite = rewrites[index];
            if (rewrite.start < cursor || rewrite.end > end) continue;
            if (rewrite.start > cursor)
              target.push(makeSourceFragment(this.runtime.session, cursor, rewrite.start));
            for (const part of rewrite.parts) {
              if (part.text != null) target.push(part.text);
              else if (part.capture != null) target.push(`${parameter}[${part.capture}]`);
              else if (part.start != null && part.end != null)
                target.push(makeSourceFragment(this.runtime.session, part.start, part.end));
              else throw this.buildCodeFrameError('invalid captured reference recipe');
            }
            cursor = rewrite.end;
          }
          if (cursor < end) target.push(makeSourceFragment(this.runtime.session, cursor, end));
          return target;
        }),
      );
    };
    if (plan.strict) parts.push('(function(){"use strict";return ');
    const inferredName = !plan.name ? plan.inferredName : undefined;
    const nameParts: (string | BindingReferenceFragment)[] = plan.inferredNameBinding
      ? [
          '"',
          makeBindingNameReference(
            this.runtime.session,
            plan.inferredNameBinding.scopeId,
            plan.inferredNameBinding.name,
          ),
          '"',
        ]
      : [JSON.stringify(inferredName)];
    if (inferredName != null) parts.push('({[', ...nameParts, ']:');
    parts.push(
      `${plan.async ? 'async ' : ''}${plan.arrow ? '' : `function${plan.generator ? '*' : ''}`}`,
    );
    if (plan.nameRange) {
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
    copy(cursor, plan.body.end);
    parts.push('\n}');
    if (inferredName != null) parts.push('})[', ...nameParts, ']');
    if (plan.strict) parts.push(';})()');
    const code: CompositeFragment = Object.freeze({
      kind: 'composite',
      parts: Object.freeze(parts),
    });
    const expectedCode = realizeContent(this.runtime.session, code);
    let installed = false;
    const claim = () => {
      installed = true;
    };
    const handle: EnvironmentHandle = {
      path: this,
      phase: this.runtime.phaseToken,
      plan,
      expected: expectedCode,
      claimed: () => installed,
      claim,
    };
    ENVIRONMENT_FACTORY_HANDLES.set(code, handle);
    ENVIRONMENT_FACTORY_MARKERS.set(parts[0] as CodeFragment, { handle, parts: code.parts });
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
      installed = true;
    };
    const contexts = extractionContexts(this.runtime.session);
    const entries = contexts.get(this.id) ?? [];
    const captureIndices = new Map<number, Map<string, number>>();
    plan.environmentCaptures.forEach((capture, index) => {
      const names = captureIndices.get(capture.scopeId) ?? new Map<string, number>();
      names.set(capture.name, index);
      captureIndices.set(capture.scopeId, names);
    });
    entries.push({
      id: this.id,
      parameter,
      environment: true,
      captures: captureIndices,
      claimed: () => installed,
    });
    contexts.set(this.id, entries);
    const makeEnvironment = (captureCells?: readonly Code[]): CompositeFragment => {
      this.runtime.session.assertActive(this.runtime.phaseToken);
      if (captureCells && captureCells.length !== captures.length)
        throw this.buildCodeFrameError(
          'environment capture cells must match the extraction capture count',
        );
      for (const cell of captureCells ?? []) validateCodePhase(this.runtime.session, cell);
      const deferred = makeStructuredCode(this.runtime.session, () => {
        const result: typeof parts = [makePhaseAnchor(this.runtime.session), '['];
        captures.forEach((capture, index) => {
          if (index) result.push(',');
          const value = captureCells?.[index] ?? capture.cell;
          const fragment = this.runtime.context.code.template`(${value})`;
          if (typeof fragment === 'string') result.push(fragment);
          else if ('kind' in fragment && fragment.kind === 'composite')
            result.push(...fragment.parts);
          else result.push(fragment);
        });
        result.push(']');
        return result;
      });
      return Object.freeze({ kind: 'composite', parts: Object.freeze([deferred]) });
    };
    const environment = makeEnvironment();
    const instantiate = (factory: Code, options?: { captures?: readonly Code[] }): Code => {
      this.runtime.session.assertActive(this.runtime.phaseToken);
      validateCodePhase(this.runtime.session, factory);
      const home = options?.captures ? makeEnvironment(options.captures) : environment;
      return this.runtime.context.code.template`(${factory})(${home})`;
    };
    const session = this.runtime.session,
      phase = this.runtime.phaseToken;
    return Object.freeze({
      mode: 'environment' as const,
      get environment() {
        session.assertActive(phase);
        return environment;
      },
      instantiate,
      code,
      captures: Object.freeze(captures.map(capture => capture.name)),
      hoist: commit,
    });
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
    if (plan.strict) parts.push('(function(){"use strict";return ');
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
    if (plan.strict) parts.push(';})()');
    const code: CompositeFragment = Object.freeze({
      kind: 'composite',
      parts: Object.freeze(parts),
    });
    const expectedCode = realizeContent(this.runtime.session, code);
    let installed = false;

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
      installed = true;
    };
    return Object.freeze({
      code,
      captures: Object.freeze(captures.map(capture => capture.name)),
      hoist: commit,
    });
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
      factory.claim();
      return;
    }
    if (typeof code === 'string' || (!('kind' in code) && !isProvenanceCode(code)))
      this.#edit('Replace', code);
    else this.#replaceStructured(code);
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
    const plan = session.bindingRenamePlan(name, bindingScopeId);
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
      runtime.edits.push({
        kind: 'Replace',
        start: target.start,
        end: target.end,
        content,
        mapping: 'AnchorBoundaries',
        names: [name],
        owner: runtime.owner,
        order: runtime.nextOrder(),
        [EDIT_OWNER]: runtime.ownerIdentity,
      });
    }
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
