import { alias, expandSubscriptions } from '../pipeline/route-utils';
import { compileChildPrefetch } from '../pipeline/child-prefetch';
import { hasAmbiguousChildProjection } from '../pipeline/child-projections';
import { NodeCache } from './node-cache';
import { withRouteHandlers } from './route-handler-pool';
import { CHILD_ROLES } from '../generated/event-schema';
import { createEditor, EDIT_OWNER, type OwnedEdit } from './editor';
import {
  codeFactory,
  identicalRealizedContent,
  makeSourceFragment,
  makeExpressionCopyTarget,
  realizeContent,
  realizedContentText,
  type IntentRegistration,
  type RealizedContent,
} from './fragments';
import {
  eventIsSkipped,
  makePath,
  NodePathImpl,
  resetSkippedTraversal,
  type PathRuntime,
  type PathState,
} from './path';
import { dispatchRoutedEvents, type RoutedEventBatch } from '../protocol/events';
import { packRouteManifest } from '../protocol/manifest';
import type {
  CompiledNestedRoutes,
  CompiledRouteTemplate,
  DispatchRoute,
  PreparedPluginPlan,
  RouteCapabilities,
  ChildPrefetchPlan,
} from '../pipeline/types';
import type {
  ChildContract,
  Code,
  DefinedVisitor,
  Handler,
  NativePlugin,
  NativeNodePath,
  PipelinePhase,
  PluginContext,
} from '../contracts/visitor';
import type { ControlFlowCapability, Diagnostic, NativeEvent, NativeFieldKey } from '../types';
import type { NativeTransformSession } from './session';

export class Bailout extends Error {}

export interface DispatchServices {
  compileNestedVisitor(
    visitor: readonly DefinedVisitor<any>[],
    owner: object,
  ): CompiledNestedRoutes;
  nestedManifest(
    plugin: NativePlugin<any, any>,
    plan: Pick<PreparedPluginPlan, 'fields'> | undefined,
    compiled: CompiledNestedRoutes,
  ): Buffer;
}

type NestedVisitor = readonly DefinedVisitor<any>[];
const CHILD_CONTRACT_ROUTES = new WeakMap<
  ChildContract,
  { routes: string[]; accepted: Map<string, boolean> }
>();
const NO_CHILD_FIELDS: readonly NativeFieldKey[] = [];

interface DispatcherEntry extends PathState {
  context: PluginContext;
  state: any;
  ownerIdentity: object;
  delivered?: Map<readonly Handler<any>[], Set<number>>;
  /** Most entries use one contract; allocate an index only for additional ones. */
  pathRuntime?: PathRuntime;
  /** Path runtimes keyed by the exact route capabilities they enforce. */
  pathRuntimes?: Map<RouteCapabilities, PathRuntime>;
}

// Helpers are shared by every runtime. Per-contract instances retain only their
// owner, permissions, and lazy public views. Those views must retain the runtime
// that enforces their capabilities and attributes their edits.
class RoutedPathRuntime implements PathRuntime {
  readonly phaseToken: object;
  scopeCache: PathRuntime['scopeCache'] = undefined;
  programScope: PathRuntime['programScope'] = undefined;
  pathCache: PathRuntime['pathCache'] = undefined;
  readonly owner: string;
  readonly ownerIdentity: object;
  readonly cacheAncestorPaths: boolean;
  readonly ancestryDepthLimit: number;
  private unwrappedChildren?: WeakMap<ChildContract, NodeCache<NativeEvent>>;
  private ancestorChildFields?: WeakMap<ChildContract, Map<string, readonly NativeFieldKey[]>>;
  constructor(
    readonly session: NativeTransformSession,
    readonly plugin: NativePlugin<any, any>,
    readonly state: DispatcherEntry,
    readonly context: PluginContext,
    readonly edits: OwnedEdit[],
    readonly capabilities: RouteCapabilities,
    readonly nextOrder: () => number,
    readonly nested: (this: RoutedPathRuntime, ...args: Parameters<PathRuntime['nested']>) => void,
    readonly widen: (this: RoutedPathRuntime, ...args: Parameters<PathRuntime['widen']>) => void,
  ) {
    this.owner = plugin.name;
    this.ownerIdentity = state.ownerIdentity;
    this.phaseToken = session.phaseToken;
    this.cacheAncestorPaths = capabilities.cacheAncestorPaths;
    this.ancestryDepthLimit = capabilities.ancestryDepthLimit;
  }
  parent(_target: NativeEvent, parentId: number, ancestryDepth: number) {
    const cached = this.pathCache?.get(parentId);
    if (cached) return cached;
    const parent = this.session.event(parentId);
    if (!parent) return null;
    const path = makePath(this, parent, ancestryDepth);
    if (this.cacheAncestorPaths) (this.pathCache ??= new NodeCache()).set(parentId, path);
    return path;
  }
  child(
    target: NativeEvent,
    ancestryDepth: number,
    role: string,
    contract?: ChildContract,
    filter = false,
  ) {
    const roleId = CHILD_ROLES[target.type]?.[role]?.id;
    if (roleId == null) return null;
    const child = this.unwrapChild(this.session.child(target.id, roleId), contract);
    if (!child || (filter && !this.acceptsChild(target, ancestryDepth, role, child, contract)))
      return null;
    return this.childPath(child, ancestryDepth, contract);
  }
  children(
    target: NativeEvent,
    ancestryDepth: number,
    role?: string,
    contract?: ChildContract,
    filter = false,
  ) {
    const roleId = role == null ? undefined : CHILD_ROLES[target.type]?.[role]?.id;
    const children = this.session
      .children(target.id, roleId)
      .map(child => this.unwrapChild(child, contract))
      .filter((child): child is NativeEvent => child != null)
      .filter(
        child => !filter || this.acceptsChild(target, ancestryDepth, role ?? '*', child, contract),
      );
    const paths = new Array<NativeNodePath>(children.length);
    for (let index = 0; index < children.length; index++) {
      const child = children[index];
      paths[index] = this.childPath(child, ancestryDepth, contract);
    }
    return paths;
  }
  private unwrapChild(
    child: NativeEvent | undefined,
    contract?: ChildContract,
  ): NativeEvent | undefined {
    if (
      child?.type === 'ParenthesizedExpression' &&
      contract &&
      hasAmbiguousChildProjection(contract)
    )
      throw new Error(
        `${this.owner}: ambiguous fallback child projection; use a path with an explicit child contract`,
      );
    if (!contract?.unwrap?.includes('ParenthesizedExpression')) return child;
    if (child?.type !== 'ParenthesizedExpression') return child;
    const projections = (this.unwrappedChildren ??= new WeakMap());
    let terminals = projections.get(contract);
    if (!terminals) projections.set(contract, (terminals = new NodeCache()));
    const expressionRole = CHILD_ROLES.ParenthesizedExpression.expression.id;
    const traversed: number[] = [];
    while (child?.type === 'ParenthesizedExpression') {
      const terminal = terminals.get(child.id);
      if (terminal) {
        child = terminal;
        break;
      }
      traversed.push(child.id);
      child = this.session.child(child.id, expressionRole);
    }
    // Cache input identities and immutable event facts, never path permissions.
    // Recording every intermediate wrapper bounds a whole chain's projection
    // work even when each wrapper is independently delivered as a route root.
    if (child) for (const id of traversed) terminals.set(id, child);
    return child;
  }
  private childPath(child: NativeEvent, depth: number, contract?: ChildContract): NativeNodePath {
    const children =
      contract?.children ??
      (depth > 0
        ? this.capabilities.ancestorChildren?.[child.type]
        : contract
          ? {}
          : this.capabilities.fallbackChildren?.[child.type]);
    let fields = contract?.fields;
    if (depth > 0) {
      const ancestor = this.capabilities.ancestorFields?.[child.type] ?? NO_CHILD_FIELDS;
      if (!contract?.fields?.length) fields = ancestor;
      else if (!ancestor.length) fields = contract.fields;
      else {
        const cache = (this.ancestorChildFields ??= new WeakMap());
        let types = cache.get(contract);
        if (!types) cache.set(contract, (types = new Map()));
        fields = types.get(child.type);
        if (!fields) {
          fields = [...new Set([...ancestor, ...contract.fields])];
          types.set(child.type, fields);
        }
      }
    }
    const cached = depth > 0 ? this.pathCache?.get(child.id) : undefined;
    if (
      cached instanceof NodePathImpl &&
      cached.declaredChildren === children &&
      (fields ?? []).every(field => cached.declaredFields.includes(field))
    )
      return cached;
    const path = makePath(this, child, depth, false, children, fields);
    const ancestorFields = this.capabilities.ancestorFields?.[child.type] ?? [];
    if (
      depth > 0 &&
      this.cacheAncestorPaths &&
      !cached &&
      children === this.capabilities.ancestorChildren?.[child.type] &&
      (fields ?? []).length === ancestorFields.length &&
      (fields ?? []).every(field => ancestorFields.includes(field))
    )
      (this.pathCache ??= new NodeCache()).set(child.id, path);
    return path;
  }
  private acceptsChild(
    target: NativeEvent,
    depth: number,
    role: string,
    child: NativeEvent,
    contract?: ChildContract,
  ): boolean {
    if (contract) {
      let cache = CHILD_CONTRACT_ROUTES.get(contract);
      if (!cache)
        CHILD_CONTRACT_ROUTES.set(
          contract,
          (cache = { routes: contract.route.split('|'), accepted: new Map() }),
        );
      let accepted = cache.accepted.get(child.type);
      if (accepted == null) {
        accepted = cache.routes.some(route => route === child.type || alias(route, child.type));
        cache.accepted.set(child.type, accepted);
      }
      return accepted;
    }
    const rules = depth > 0 ? this.capabilities.ancestorChildTypes : this.capabilities.childTypes;
    const types = rules?.[`${target.type}.${role}`];
    return types == null || types.includes(child.type);
  }
  allowsAncestry() {
    return this.capabilities.ancestry != null;
  }
  allowsScope() {
    return this.capabilities.scope;
  }
  assertControl(capability: ControlFlowCapability): void {
    if (this.capabilities.controlFlow.includes(capability)) return;
    throw new Error(
      `${this.owner}: undeclared control-flow capability ${capability} ` +
        `(declare it on the visitor contract: controlFlow: ['${capability}'])`,
    );
  }
}

interface Dispatcher {
  entries: DispatcherEntry[];
  run(): void;
}

export function createDispatcher(
  session: NativeTransformSession,
  filename: string,
  phase: PipelinePhase,
  activePlugins: readonly NativePlugin<any, any>[],
  plans: ReadonlyMap<NativePlugin<any, any>, PreparedPluginPlan>,
  metadataConflict: string | undefined,
  batch: RoutedEventBatch,
  edits: OwnedEdit[],
  metadata: Record<string, unknown>,
  diagnostics: Diagnostic[],
  cacheEvents: boolean,
  compiledRoutes: readonly CompiledRouteTemplate[],
  dispatchRoutes: readonly DispatchRoute[],
  intents: Map<string, IntentRegistration>,
  services: DispatchServices,
  pluginData: unknown,
): Dispatcher {
  const phaseToken = session.beginPhase();
  let order = 0;
  let stopAll = false;
  let currentSequence = -1;
  let visitorId = 0;
  let visitorIds: WeakMap<object, number> | undefined;
  let activeTraversals: Set<string> | undefined;
  const phaseIdentity = {};
  const entries: DispatcherEntry[] = [];
  if (metadataConflict) throw new Error(metadataConflict);
  for (const plugin of activePlugins) {
    const plan = plans.get(plugin);
    const allowedMetadata = plan?.metadataWrites;
    const allowedQueries = plan?.queryCapabilities;
    const entry: DispatcherEntry = {
      state: undefined,
      ownerIdentity: {},
      stopped: false,
      skipped: undefined,
      context: undefined as unknown as PluginContext,
    };
    const realizeIntentContent = (code: Code): RealizedContent => realizeContent(session, code);
    /** Register `(kind, key)` for this plugin, or return the existing registration
     * when the intent is already claimed with identical realized content. */
    const ensureIntent = (
      kind: string,
      key: string,
      describe: string,
      realized: RealizedContent,
      range?: { start: number; end: number },
    ): IntentRegistration | null => {
      const composite = `${kind}\u0000${key}`;
      const existing = intents.get(composite);
      if (existing) {
        if (
          !(existing.phase === phaseIdentity
            ? identicalRealizedContent(existing.realized, realized)
            : existing.text === realizedContentText(realized, session.source))
        )
          throw Object.assign(
            new Error(
              `${describe} realized different content for ${plugin.name} than for its first registrant ${existing.owner}`,
            ),
            { owners: [plugin.name, existing.owner] },
          );
        return existing;
      }
      intents.set(composite, {
        owner: plugin.name,
        realized,
        phase: phaseIdentity,
        text: realizedContentText(realized, session.source),
        ...range,
      });
      return null;
    };
    const pushRealizedProgramInsertion = (
      kind: 'Prologue' | 'ProgramEnd',
      realized: RealizedContent,
    ): void => {
      edits.push({
        kind,
        // Program placements survive partial source resets.
        start: 0,
        end: session.source.length,
        ...(realized.contentParts
          ? { contentParts: realized.contentParts }
          : { content: realized.content }),
        owner: plugin.name,
        order: order++,
        [EDIT_OWNER]: entry.ownerIdentity,
      });
    };
    const pushProgramInsertion = (kind: 'Prologue' | 'ProgramEnd', code: Code): void =>
      pushRealizedProgramInsertion(kind, realizeIntentContent(code));
    const context: PluginContext = {
      filename,
      phase: phase.name,
      pluginData,
      source: session.source,
      metadata: {
        set(key, value) {
          if (!allowedMetadata?.has(key))
            throw new Error(`${plugin.name}: undeclared metadata key ${key}`);
          // This key needs an own data property instead of the inherited setter.
          if (key === '__proto__')
            Object.defineProperty(metadata, key, {
              value,
              writable: true,
              configurable: true,
              enumerable: true,
            });
          else metadata[key] = value;
        },
        get: key => (Object.hasOwn(metadata, key) ? metadata[key] : undefined),
      },
      query: request => {
        for (const capability in request) {
          if (!Object.hasOwn(request, capability) || allowedQueries?.has(capability)) continue;
          const value = request[capability as keyof typeof request];
          if (value === false || value == null || (Array.isArray(value) && value.length === 0))
            continue;
          throw new Error(`${plugin.name}: undeclared query capability ${capability}`);
        }
        return session.query(request);
      },
      inspect: requests => {
        const plan = plans.get(plugin);
        const requested = new Map<number, Set<import('../types').NativeFieldKey>>();
        for (const request of requests) {
          for (const field of request.fields) {
            if (!plan?.inspectableFields?.has(field))
              throw new Error(`${plugin.name}: undeclared inspection field ${field}`);
            let fields = requested.get(request.nodeId);
            if (!fields) requested.set(request.nodeId, (fields = new Set()));
            fields.add(field);
          }
        }
        const nodes = session.inspect(requests);
        for (const node of nodes) {
          const declared = plan?.inspectionCapabilities?.get(node.type);
          for (const field of requested.get(node.id) ?? [])
            if (!declared?.has(field))
              throw new Error(`${plugin.name}: undeclared inspection field ${node.type}.${field}`);
        }
        return nodes;
      },
      copyTarget: nodeId => {
        session.assertActive(phaseToken);
        if (!plans.get(plugin)?.copy)
          throw new Error(`${plugin.name}: undeclared expression copy capability`);
        return makeExpressionCopyTarget(session, nodeId);
      },
      sourceFragment: (start, end) => {
        session.assertActive(phaseToken);
        if (
          !Number.isInteger(start) ||
          !Number.isInteger(end) ||
          start < 0 ||
          end < start ||
          end > session.source.length
        )
          throw new Error(`${plugin.name}: invalid source fragment range ${start}..${end}`);
        const splitsSurrogate = (offset: number) =>
          offset > 0 &&
          offset < session.source.length &&
          /[\uD800-\uDBFF]/.test(session.source[offset - 1]) &&
          /[\uDC00-\uDFFF]/.test(session.source[offset]);
        if (splitsSurrogate(start) || splitsSurrogate(end))
          throw new Error(`${plugin.name}: source fragment splits a surrogate pair`);
        return makeSourceFragment(session, start, end);
      },
      diagnostic: diagnostic =>
        diagnostics.push({ ...diagnostic, plugin: plugin.name, phase: phase.name }),
      unsupported: reason => {
        throw new Bailout(`${plugin.name}:${reason}`);
      },
      stopAll: () => {
        assertDeclaredControl(plugin, plans.get(plugin), 'stop-all');
        stopAll = true;
      },
      subscribeRemaining: (...types) => {
        assertDeclaredControl(plugin, plans.get(plugin), 'dynamic-subscriptions');
        entry.delivered ??= new Map();
        replayRoutedFollowup(
          plugin,
          entry,
          context,
          expandSubscriptions(types),
          undefined,
          event => event.sequence > currentSequence,
        );
      },
      revisitProgram: (visitors: readonly DefinedVisitor<any>[], state?: unknown) => {
        assertDeclaredControl(plugin, plans.get(plugin), 'dynamic-subscriptions');
        const compiled = services.compileNestedVisitor(visitors, plugin);
        replayCustomRouted(
          session.nextRoutedPacked(services.nestedManifest(plugin, plans.get(plugin), compiled)),
          visitors,
          plugin,
          state,
          context,
          entry.ownerIdentity,
        );
      },
      prependToProgram: code => pushProgramInsertion('Prologue', code),
      appendToProgram: code => pushProgramInsertion('ProgramEnd', code),
      ensureHelper: (key, code) => {
        const realized = realizeIntentContent(code);
        if (ensureIntent('helper', key, `helper ${key}`, realized)) return;
        pushRealizedProgramInsertion('Prologue', realized);
      },
      ensureReplace: (key, start, end, code) => {
        if (!(start >= 0 && end >= start && end <= session.source.length))
          throw new Error(`invalid replacement intent range ${start}..${end}`);
        const realized = realizeIntentContent(code);
        const existing = ensureIntent('replace', key, `replacement intent ${key}`, realized, {
          start,
          end,
        });
        if (existing) {
          // Ranges are phase coordinates: within the registering phase the intent
          // binds one exact range; later phases re-ensure content only.
          if (
            existing.phase === phaseIdentity &&
            (existing.start !== start || existing.end !== end)
          )
            throw Object.assign(
              new Error(
                `replacement intent ${key} targets ${start}..${end} for ${plugin.name} but ${existing.start}..${existing.end} for its first registrant ${existing.owner}`,
              ),
              { owners: [plugin.name, existing.owner] },
            );
          return;
        }
        edits.push({
          kind: 'Replace',
          start,
          end,
          ...(realized.contentParts
            ? { contentParts: realized.contentParts }
            : { content: realized.content }),
          owner: plugin.name,
          order: order++,
          [EDIT_OWNER]: entry.ownerIdentity,
        });
      },
      sourceSlice: (start, end) => {
        if (!(start >= 0 && end >= start && end <= session.source.length))
          throw new Error(`invalid source slice ${start}..${end}`);
        return makeSourceFragment(session, start, end);
      },
      code: codeFactory,
      editor: createEditor(session, edits, plugin.name, () => order++, entry.ownerIdentity),
    };
    entry.context = context;
    entries.push(entry);
  }
  const runtimeFor = (
    plugin: NativePlugin<any, any>,
    entry: DispatcherEntry,
    context: PluginContext,
    capabilities: RouteCapabilities,
  ): PathRuntime => {
    const first = entry.pathRuntime;
    if (!first) {
      return (entry.pathRuntime = createPathRuntime(plugin, entry, context, capabilities));
    }
    if (first.capabilities === capabilities) return first;
    const runtimes = (entry.pathRuntimes ??= new Map());
    let runtime = runtimes.get(capabilities);
    if (!runtime) {
      runtime = createPathRuntime(plugin, entry, context, capabilities);
      runtimes.set(capabilities, runtime);
    }
    return runtime;
  };
  // Dispatcher operations close over traversal state once, then use the calling
  // runtime for plugin ownership and permissions.
  const nextPathOrder = () => order++;
  const nested: RoutedPathRuntime['nested'] = function (target, nested, state) {
    const { plugin, context, state: entry } = this;
    visitorIds ??= new WeakMap();
    activeTraversals ??= new Set();
    let id = visitorIds.get(nested);
    if (id == null) {
      id = visitorId++;
      visitorIds.set(nested, id);
    }
    const key = `${target.id}:${id}`;
    if (activeTraversals.has(key)) throw new Error(`recursive traversal of node ${target.id}`);
    activeTraversals.add(key);
    try {
      const compiled = services.compileNestedVisitor(nested, plugin);
      replayCustomRouted(
        session.nextRoutedPacked(services.nestedManifest(plugin, plans.get(plugin), compiled), {
          id: target.id,
        }),
        nested,
        plugin,
        state,
        context,
        entry.ownerIdentity,
      );
    } finally {
      activeTraversals.delete(key);
    }
  };
  const widen: RoutedPathRuntime['widen'] = function (target, types, scopeOnly) {
    const { plugin, context, state: entry } = this;
    entry.delivered ??= new Map();
    const expanded = expandSubscriptions(types);
    const root = scopeOnly ? undefined : { id: target.id };
    const filter = (candidate: NativeEvent) =>
      candidate.sequence > target.sequence && (!scopeOnly || candidate.scopeId === target.scopeId);
    replayRoutedFollowup(plugin, entry, context, expanded, root, filter);
  };
  const createPathRuntime = (
    plugin: NativePlugin<any, any>,
    entry: DispatcherEntry,
    context: PluginContext,
    capabilities: RouteCapabilities,
  ): PathRuntime =>
    new RoutedPathRuntime(
      session,
      plugin,
      entry,
      context,
      edits,
      capabilities,
      nextPathOrder,
      nested,
      widen,
    );
  const dispatchOne = (
    event: NativeEvent,
    entry: DispatcherEntry,
    runtime: PathRuntime,
    override?: readonly DefinedVisitor<any>[],
    overrideState?: any,
    routedCallbacks: readonly Handler<any>[] = [],
  ) => {
    const deliveryRoutes = override ? undefined : entry.delivered;
    let delivered = deliveryRoutes?.get(routedCallbacks);
    if (deliveryRoutes && !delivered) {
      delivered = new Set();
      deliveryRoutes.set(routedCallbacks, delivered);
    }
    const deliveryKey = delivered ? event.id * 2 + Number(event.side === 'exit') : 0;
    if (delivered?.has(deliveryKey)) return;
    if (entry.stopped || stopAll || eventIsSkipped(event, entry.skipped)) return;
    if (routedCallbacks.length === 0) return;
    const path = makePath(runtime, event, 0, true);
    currentSequence = event.sequence;
    delivered?.add(deliveryKey);
    if (routedCallbacks.length === 1) {
      routedCallbacks[0](path, override ? overrideState : entry.state);
      return;
    }
    for (const callback of routedCallbacks) {
      callback(path, override ? overrideState : entry.state);
    }
  };
  const replayCustomRouted = (
    routedBatch: RoutedEventBatch,
    visitor: NestedVisitor,
    plugin: NativePlugin<any, any>,
    state: any,
    context: PluginContext,
    ownerIdentity: object,
  ) => {
    const compiled = services.compileNestedVisitor(visitor, plugin);
    if (routedBatch.includeParent) session.seedSummaries(routedBatch.parentSummaries);

    session.prefetchRoutedChildren(routedBatch, compiled.childPrefetch);

    const entry: DispatcherEntry = {
      context,
      state,
      ownerIdentity,
      stopped: false,
      skipped: undefined,
    };
    dispatchRoutedEvents(
      routedBatch,
      compiled.callbacks.map((callbacks, index) => {
        const capabilities = compiled.capabilities[index];
        // A replay owns fresh control state, but every delivery of the same
        // contract can share its closures and lazy scope/ancestor caches.
        const runtime = runtimeFor(plugin, entry, context, capabilities);
        return (event: NativeEvent) =>
          dispatchOne(event, entry, runtime, visitor, state, callbacks);
      }),
      event => session.cacheEvent(event),
    );
  };
  const followupRouteCache = new Map<
    string,
    {
      manifest: Buffer;
      routes: readonly CompiledRouteTemplate[];
      childPrefetch: ChildPrefetchPlan | undefined;
    }
  >();
  const replayRoutedFollowup = (
    plugin: NativePlugin<any, any>,
    entry: DispatcherEntry,
    context: PluginContext,
    types: readonly string[],
    root: { id: number } | undefined,
    filter: (event: NativeEvent) => boolean,
  ): void => {
    const pluginIndex = activePlugins.indexOf(plugin);
    const key = `${pluginIndex}:${types.join('|')}`;
    let followup = followupRouteCache.get(key);
    if (!followup) {
      const selected = compiledRoutes.filter(
        route =>
          route.plugin === plugin &&
          types.some(type => type === route.nodeType || alias(type, route.nodeType)),
      );
      const routes = selected.map((route, id) => ({ ...route, id }));
      followup = {
        routes,
        childPrefetch: compileChildPrefetch(
          routes.map(route => [{ pluginId: 0, capabilities: route.capabilities }]),
        ),
        // Scope IDs also serve subscribeForScope's filter. Parent summaries are
        // needed only when this plugin can observe ancestry.
        manifest: packRouteManifest(routes, plans.get(plugin)?.ancestry != null, true),
      };
      followupRouteCache.set(key, followup);
    }
    if (followup.routes.length === 0) return;
    const routed = session.nextRoutedPacked(followup.manifest, root);
    session.prefetchRoutedChildren(routed, followup.childPrefetch);
    resetSkippedTraversal(entry.skipped);
    dispatchRoutedEvents(
      routed,
      followup.routes.map(route => {
        const runtime = runtimeFor(plugin, entry, context, route.capabilities);
        return (event: NativeEvent) => {
          if (filter(event))
            dispatchOne(
              event,
              entry,
              runtime,
              undefined,
              undefined,
              route.callbacks as Handler<any>[],
            );
        };
      }),
    );
  };
  const compileCheckedRoute = (route: (typeof dispatchRoutes)[number]) => {
    const { pluginId, plugin, callbacks, capabilities } = route.members[0];
    const entry = entries[pluginId];
    const runtime = runtimeFor(plugin, entry, entry.context, capabilities);
    return (event: NativeEvent) =>
      dispatchOne(event, entry, runtime, undefined, undefined, callbacks as Handler<any>[]);
  };
  const compileStaticSingleCallbackRoute = (member: {
    entry: DispatcherEntry;
    runtime: PathRuntime;
    callbacks: readonly Handler<any>[];
  }) => {
    const { entry, runtime, callbacks } = member;
    const callback = callbacks[0];
    return (event: NativeEvent) => {
      currentSequence = event.sequence;
      callback(new NodePathImpl(runtime, event, 0, true), entry.state);
    };
  };
  const compileStaticRoute = (route: (typeof dispatchRoutes)[number]) => {
    if (
      !route.fast ||
      route.members.some(
        ({ plugin, capabilities }) => plugin.analyze != null || capabilities.controlFlow.length > 0,
      )
    ) {
      throw new Error('invalid static dispatch route');
    }
    // Fast routes bind their runtimes once at dispatcher creation. Exit groups run
    // members in reverse order to preserve the reverse-exit contract across plugins.
    const members = route.members.map(({ pluginId, plugin, callbacks, capabilities }) => {
      const entry = entries[pluginId];
      const runtime = runtimeFor(plugin, entry, entry.context, capabilities);
      return { entry, runtime, callbacks };
    });
    if (route.side === 'exit') members.reverse();
    if (members.length === 1 && members[0].callbacks.length === 1)
      return compileStaticSingleCallbackRoute(members[0]);
    return (event: NativeEvent) => {
      currentSequence = event.sequence;
      for (const member of members) {
        const path = makePath(member.runtime, event, 0, true);
        for (const callback of member.callbacks) callback(path, member.entry.state);
      }
    };
  };
  return {
    entries,
    run() {
      for (const entry of entries) resetSkippedTraversal(entry.skipped);
      const onEvent = !cacheEvents
        ? undefined
        : batch.staticProjection
          ? (event: NativeEvent) => session.replaceProjectedEvent(event)
          : (event: NativeEvent) => session.cacheEvent(event);
      if (batch.routeDeliveryCount === 0) {
        dispatchRoutedEvents(batch, [], onEvent);
      } else if (dispatchRoutes.length === 1) {
        const route = dispatchRoutes[0];
        dispatchRoutedEvents(
          batch,
          [route.fast ? compileStaticRoute(route) : compileCheckedRoute(route)],
          onEvent,
        );
      } else {
        withRouteHandlers(
          dispatchRoutes,
          route => (route.fast ? compileStaticRoute(route) : compileCheckedRoute(route)),
          handlers => {
            dispatchRoutedEvents(batch, handlers, onEvent);
          },
        );
      }
    },
  };
}

function assertDeclaredControl(
  plugin: Pick<NativePlugin<any, any>, 'name'>,
  plan: PreparedPluginPlan | undefined,
  capability: ControlFlowCapability,
): void {
  if (plan?.controlFlow?.includes(capability)) return;
  throw new Error(`${plugin.name}: undeclared control-flow capability ${capability}`);
}
