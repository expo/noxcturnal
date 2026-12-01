import type {
  NativeConcreteChildRoles,
  NativeNodeFields,
  NativeRouteFields,
  NativeRoutePredicates,
  NativeRouteTypes,
} from '../generated/event-schema';
import { native } from '../native/binding';
import type {
  ControlFlowCapability,
  Diagnostic,
  EditEffect,
  InspectRequest,
  NativeFieldKey,
  NativeComment,
  NativeNodeType,
  NativeVisitorRoute,
  NodeOfType,
  NodeSummary,
  NodeView,
  QueryRequest,
  QueryResult,
  ScalarPredicate,
  ScalarValue,
  SemanticReferenceView,
  SourceLocation,
  TransformOptions,
} from '../types';

export class NativeTransformError extends Error {
  readonly code = 'NOXCTURNAL_TRANSFORM_ERROR' as const;
  readonly cause?: unknown;
  readonly #summary: string;
  readonly #details: string[];
  filename?: string;
  loc?: { line: number; column: number };

  constructor(
    message: string,
    readonly diagnostics: Diagnostic[],
    /** Owning plugin names of a conflict, structured for fallback telemetry. */
    readonly owners?: readonly string[],
    options?: {
      cause?: unknown;
      phase?: string;
      reason?: string;
      loc?: { line: number; column: number };
    },
  ) {
    const details = [...new Set(diagnostics.map(diagnostic => diagnostic.message.trim()))].filter(
      detail => detail.length > 0 && detail !== message.trim(),
    );
    super(details.length === 0 ? message : `${message}\n\n${details.join('\n')}`);
    this.name = 'NativeTransformError';
    this.#summary = message;
    this.#details = details;
    if (options && 'cause' in options) this.cause = options.cause;
    this.phase = options?.phase;
    this.reason = options?.reason;
    this.loc = options?.loc;
  }

  /** @internal Attach caller source information once, without replacing the thrown error. */
  setSourceContext(filename: string, source: string): this {
    if (this.filename != null) return this;
    const previousMessage = this.message;
    const previousStack = this.stack;
    this.filename = filename;
    const location = this.loc;
    let frame: string | undefined;
    if (location != null) {
      const { codeFrameColumns } =
        require('@babel/code-frame') as typeof import('@babel/code-frame');
      frame = codeFrameColumns(
        source,
        {
          start: { line: location.line, column: location.column + 1 },
        },
        { highlightCode: true },
      );
    }
    const detail = this.#details.length === 0 ? this.#summary : this.#details.join('\n');
    this.message = `${filename}: ${detail}${location == null ? '' : ` (${location.line}:${location.column})\n\n${frame}`}${this.#details.length === 0 ? '' : `\n\n${this.#summary}`}`;
    if (previousStack != null) {
      this.stack = previousStack.replace(
        `${this.name}: ${previousMessage}`,
        () => `${this.name}: ${this.message}`,
      );
    }
    return this;
  }

  readonly phase?: string;
  readonly reason?: string;
}

export interface PrepareContext {
  /** Original caller filename, preserving its extension and relative form. */
  readonly filename: string;
  readonly options: TransformOptions;
  readonly parser: ReturnType<typeof native.classify>;
  readonly sourceHints: ReadonlySet<string>;
  readonly pluginData: unknown;
}

export interface NativeScope {
  readonly id: number;
  readonly parentId: number | null;
  readonly parent: NativeScope | null;
  readonly path: NativeNodePath | null;
  hasBinding(name: string): boolean;
  hasGlobal(name: string): boolean;
  getBinding(name: string): NativeBinding | null;
  getBindings(names: readonly string[]): NativeBinding[];
  getProgramParent(): NativeScope;
  push(content: Code): void;
  generateUid(name?: string): string;
  rename(name: string, replacement?: string): string;
}

export interface NativeBinding {
  readonly name: string;
  /** Phase-bound generated identifier; null for an unbound global. */
  readonly reference: BindingReferenceFragment | null;
  readonly global: boolean;
  readonly scopeId?: number;
  readonly declaration: NodeSummary | null;
  readonly declarations: readonly NodeSummary[];
  readonly spaces: readonly ('value' | 'type' | 'namespace')[];
  readonly ambient: boolean;
  readonly importKind: 'value' | 'type' | null;

  readonly references: readonly SemanticReferenceView[];
  readonly path: NativeNodePath | null;
  readonly scope: NativeScope | null;
}

export interface PluginContext {
  /** Original caller filename, preserving its extension and relative form. */
  readonly filename: string;
  readonly phase: string;
  readonly pluginData: unknown;
  readonly source: string;
  readonly metadata: MetadataWriter;
  query(request: QueryRequest): QueryResult;
  inspect(requests: readonly InspectRequest[]): NodeView[];
  /** Make a phase-owned recipe target from a current-phase node ID. */
  copyTarget(nodeId: number): ExpressionCopyTarget;
  /** A validated UTF-16 slice of this phase's immutable source, retaining provenance. */
  sourceFragment(start: number, end: number): SourceFragment;
  diagnostic(diagnostic: Omit<Diagnostic, 'plugin' | 'phase'>): void;
  unsupported(reason: string): never;
  stopAll(): void;
  subscribeRemaining(...types: string[]): void;
  /** Revisit the program with visitors whose handlers require no state. */
  revisitProgram(visitors: readonly DefinedVisitor<unknown>[]): void;
  /** Revisit the program with stateful visitors; their state is mandatory. */
  revisitProgram<State>(visitors: readonly DefinedVisitor<State>[], state: State): void;
  /**
   * Insert statements after the edited Program's shebang, leading comments, and directive
   * prologue. Insertions join the body stream in first-call order, inside output
   * wrappers created with `editor.prepend()` and `editor.append()`.
   */
  prependToProgram(code: Code): void;
  /**
   * Insert statements after the final edited Program statement and before its trailing
   * comments and output suffixes created with `editor.append()`.
   */
  appendToProgram(code: Code): void;
  /**
   * Insert a helper at the end of the directive prologue, once per transform.
   *
   * The registry lives on the transform, so re-ensuring a key in a later phase is a
   * no-op — including across plugins when they deliberately share a key. Ensuring the
   * same key with different realized content is a loud error naming both owners.
   * Helpers land one per line in first-ensure order. Keys are namespaced by
   * convention (`pluginName/helper`) unless deliberately shared.
   */
  ensureHelper(key: string, code: Code): void;
  /**
   * Replace a range under a keyed, idempotent intent, once per transform.
   *
   * The registry lives on the transform: re-ensuring a key with identical realized
   * content — from any plugin, or from a later phase — is a no-op, so plugins that
   * deliberately share a key claim the same tokens through one edit owned by the
   * first registrant. The same key with divergent realized content (or a different
   * range in the same phase) is a loud error naming both owners. Distinct keys on
   * overlapping ranges stay ordinary overlap conflicts.
   */
  ensureReplace(key: string, start: number, end: number, code: Code): void;
  /** A provenance-carrying fragment of the current phase's source. */
  sourceSlice(start: number, end: number): SourceFragment;
  readonly code: CodeFactory;
  readonly editor: NativeEditor;
}

/**
 * Edits to the current phase's source.
 *
 * Replacing a range (`update`, `overwrite`, `replace`, `replaceAll`) maps the new text
 * to the start of the range it replaced. Inserting text (`append*`, `prepend*`) leaves
 * it unmapped, because it replaces nothing. Pass `sourceless` to `overwrite` for a
 * range replacement whose text has no counterpart in the input, such as a module
 * rewritten into a generated proxy.
 */
export interface NativeEditor {
  append(content: string): void;
  prepend(content: string): void;
  appendLeft(offset: number, content: string): void;
  prependLeft(offset: number, content: string): void;
  appendRight(offset: number, content: string): void;
  prependRight(offset: number, content: string): void;
  update(start: number, end: number, content: string): void;
  /** Replace a range, choosing how the new text maps. Defaults to `anchor-start`. */
  overwrite(start: number, end: number, content: string, mapping?: CodeFragment['mapping']): void;
  remove(start: number, end: number): void;
  move(start: number, end: number, destination: number): void;
  /** Reset owned source edits in a range. A full-program reset also removes owned program placements. */
  reset(start: number, end: number): void;
  indent(prefix?: string): void;
  trim(): void;
  trimStart(): void;
  trimEnd(): void;
  addSourceMapLocation(offset: number): void;
  hasChanged(): boolean;
  replace(
    search: string | RegExp,
    replacement: string | ((match: string, ...groups: string[]) => string),
  ): void;
  replaceAll(
    search: string | RegExp,
    replacement: string | ((match: string, ...groups: string[]) => string),
  ): void;
  slice(start?: number, end?: number): string;
  toString(): string;
  isEmpty(): boolean;
}
export interface CodeFragment {
  code: string;
  mapping: 'sourceless' | 'anchor-start' | 'anchor-boundaries' | 'identity';
  names?: readonly string[];
}
/**
 * A provenance-carrying slice of the current phase's source.
 *
 * Returned by `path.getSource()`. Replacements built from source fragments keep the
 * referenced ranges original-source-backed, so edits from other plugins inside those
 * ranges compose instead of conflicting, and source maps stay exact. Coercing a
 * fragment to a string throws: copying source text without provenance is the explicit
 * escape hatch `path.sourceText()` / `fragment.text()`.
 */
export interface SourceFragment {
  readonly kind: 'source';
  readonly start: number;
  readonly end: number;
  /** Copy the slice as plain text, deliberately discarding provenance. */
  text(): string;
}
/** A phase-local reference to one native binding. Its spelling follows semantic renames. */
export interface BindingReferenceFragment {
  readonly kind: 'binding-reference';
  readonly binding: { readonly scopeId: number; readonly name: string };
  /** Snapshot the current spelling, deliberately discarding binding identity. */
  text(): string;
}
/** An opaque, phase-bound expression snapshot with an explicit native recipe. */
declare const expressionCopyBrand: unique symbol;
declare const expressionCopyTargetBrand: unique symbol;
export interface CopiedExpression {
  readonly kind: 'expression-copy';
  readonly [expressionCopyBrand]: true;
}
export interface ExpressionCopyTarget {
  readonly kind: 'expression-copy-target';
  readonly [expressionCopyTargetBrand]: true;
}
export interface ExpressionCopyOptions {
  substitutions?: readonly (
    | { target: NodePathView | ExpressionCopyTarget; replacement: Code }
    | { binding: NativeBinding; replacement: Code }
  )[];
  renames?: readonly { binding: NativeBinding; name: string }[];
}
/** Template output mixing literal text, code fragments, and source fragments. */
export interface CompositeFragment {
  readonly kind: 'composite';
  readonly parts: readonly (
    | string
    | CodeFragment
    | SourceFragment
    | BindingReferenceFragment
    | CopiedExpression
  )[];
}
/** Any value accepted where replacement content is expected. */
export type Code =
  | string
  | CodeFragment
  | SourceFragment
  | BindingReferenceFragment
  | CopiedExpression
  | CompositeFragment;
export interface BindingIdentifierOptions {
  /** Binding production to validate; defaults to a formal parameter. */
  kind?: 'parameter' | 'var' | 'let' | 'const';
  /** Defaults to module. Module bindings are always strict. */
  sourceType?: 'script' | 'module';
  strict?: boolean;
  async?: boolean;
  generator?: boolean;
}

/** Identity and source access shared by typed and unrestricted paths. */
export interface NodePathView<Node = ContractNodeBase> {
  readonly id: number;
  readonly type: string;
  readonly start: number;
  readonly end: number;
  readonly node: Node;
  readonly context: PluginContext;
  getSource(): SourceFragment;
  sourceText(): string;
  getLocation(): SourceLocation;
}

export type ScopedNodePath<Node = ContractNodeBase> = NodePathView<Node> & {
  readonly scope: NativeScope;
};

export interface FunctionExtractionOptions {
  /** Remove only these directive statements; keep the remaining directive prologue. */
  removeDirectives?: readonly string[];
  /** Captures become locals initialized from this explicit closure value. */
  closure?: { parameter: string; value?: Code };
}
export interface FunctionExtractionPlanOptions {
  removeDirectives?: readonly string[];
}
export interface FunctionCapture {
  readonly name: string;
  readonly read: boolean;
  readonly write: boolean;
  readonly binding: { readonly scopeId: number; readonly name: string };
  /** Read-valued home-site transport for snapshot captures. */
  readonly reference: BindingReferenceFragment;
  readonly cell: CodeFragment;
}
export interface FunctionExtractionPlan {
  /** Declaration name in its outer scope; a named expression's self-binding. */
  readonly binding: BindingReferenceFragment | null;
  readonly captures: readonly FunctionCapture[];
  /** Structural rejection reason for emit() without a closure transport. */
  readonly unsupported: string | null;
  /** Complete structural rejection reason for emit({ closure }), given valid options. */
  readonly unsupportedWithClosure: string | null;
  readonly environmentCaptures: readonly FunctionCapture[];
  readonly environmentRequirements: {
    readonly homeObject: boolean;
    readonly evaluatedName: boolean;
  };
  /** Structural rejection reason for environment emission, given valid options. */
  readonly unsupportedWithEnvironment: string | null;
  emit(options: FunctionEnvironmentOptions): EnvironmentExtractedFunction;
  emit(options?: Pick<FunctionExtractionOptions, 'closure'>): ExtractedFunction;
}
export interface ExtractedFunction {
  readonly code: CompositeFragment;
  readonly captures: readonly string[];
  /** Property syntax for an ordinary object method with its original key and an arbitrary value.
   * Use as the replacement when hoisting with target set to the enclosing property.
   * Rejects accessors and class methods; does not instantiate an extraction environment.
   */
  methodValueReplacement(value: Code): Code;
  /** Commit the replacement and program insertion as one native structured operation. */
  hoist(options: {
    replacement: Code;
    declaration: Code;
    /** Replace this enclosing node instead of the function itself (required for methods). */
    target?: NodePathView;
    placement?: 'start' | 'end';
  }): void;
}

export interface MethodExtractionInstallation {
  /** Normalize all object methods before a later extraction phase. */
  normalize?: boolean;
  methods: readonly { extracted: EnvironmentExtractedFunction; factory: Code; declaration: Code }[];
  placement?: 'start' | 'end';
}

export interface FunctionEnvironmentOptions {
  mode: 'environment';
  environment: { parameter: string };
}
export interface EnvironmentExtractedFunction extends ExtractedFunction {
  methodReplacement(factory: Code): Code;
  installMethod(options: { factory: Code; declaration: Code; placement?: 'start' | 'end' }): void;
  readonly mode: 'environment';
  readonly environment: CompositeFragment;
  instantiate(
    factory: Code,
    options?: { captures?: readonly Code[]; homeObject?: Code; name?: Code },
  ): Code;
}
export interface CodeFactory {
  identifier(name: string): CodeFragment;
  /** Print a ModuleExportName; an explicit string kind preserves quoted syntax. */
  moduleExportName(name: string, kind?: 'identifier' | 'string'): CodeFragment;
  stringLiteral(value: string): CodeFragment;
  literal(value: string | number | boolean | bigint | null): CodeFragment;
  template(parts: TemplateStringsArray, ...values: readonly (Code | NativeNodePath)[]): Code;
  parseExpression(code: string, parserMode?: TransformOptions['parser']): CodeFragment;
  parseStatements(code: string, parserMode?: TransformOptions['parser']): CodeFragment;
}
export interface MetadataWriter {
  set(key: string, value: unknown): void;
  get(key: string): unknown;
}
export type TransformDecision<Analysis = unknown> =
  | { status: 'irrelevant' }
  | { status: 'supported'; analysis: Analysis }
  | { status: 'unsupported'; reason: string; location?: SourceLocation };

/** Enable filtering by the declared child route. */
export interface ChildAccessOptions {
  readonly filter: true;
}

export interface NativeNodePath<T extends NodeView = NodeView> extends NodePathView<T> {
  copyExpression(options?: ExpressionCopyOptions): CopiedExpression;
  /** Atomically remove direct declarators, preserving the owning statement or loop grammar. */
  removeDeclarators(
    declarators: readonly NodePathView<
      ContractNodeBase & { readonly type: 'VariableDeclarator' }
    >[],
  ): void;

  installMethods(options: MethodExtractionInstallation): void;
  planFunctionExtraction(options?: FunctionExtractionPlanOptions): FunctionExtractionPlan;
  extractFunction(options?: FunctionExtractionOptions): ExtractedFunction;
  readonly id: number;
  readonly type: string;
  readonly start: number;
  readonly end: number;
  readonly node: T;
  readonly parent: NodeSummary | null;
  readonly parentPath: NativeNodePath | null;
  readonly scope: NativeScope;
  readonly context: PluginContext;
  getSource(): SourceFragment;
  /** Return this anonymous function/class declaration with a generated binding name.
   * The visitor must request declarationNameAnchor and declarationNamePrefix in its
   * route contract. */
  withDeclarationName(name: string): CompositeFragment;
  /** The node's source as plain text, without provenance. */
  sourceText(): string;
  getComments(relation: 'inner'): readonly NativeComment[];
  snapshot(options?: SnapshotOptions): Readonly<T>;
  getLocation(): SourceLocation;
  is<TType extends NativeNodeType>(type: TType): this is NativeNodePath<NodeOfType<TType>>;
  get(key: string, options: ChildAccessOptions): NativeNodePath | readonly NativeNodePath[] | null;
  /** @deprecated Pass { filter: true } to filter by the declared child route. */
  get(key: string): NativeNodePath | readonly NativeNodePath[] | null;
  getChild(key: string, options: ChildAccessOptions): NativeNodePath | null;
  /** @deprecated Pass { filter: true } to filter by the declared child route. */
  getChild(key: string): NativeNodePath | null;
  getChildList(key: string, options: ChildAccessOptions): readonly NativeNodePath[];
  /** @deprecated Pass { filter: true } to filter by the declared child route. */
  getChildList(key: string): readonly NativeNodePath[];
  getChildren(options: ChildAccessOptions): readonly NativeNodePath[];
  /** @deprecated Pass { filter: true } to filter by the declared child route. */
  getChildren(): readonly NativeNodePath[];
  /** Match a static member chain. Dots separate properties; escape literal dots
   * and backslashes within a property with a backslash. Ordinary dotted paths
   * keep their spelling. Declare fields: ['memberPath'] for static or computed
   * members or ['name'] for identifiers. An identifier under a memberPath
   * declaration, and any other node, returns false. Matching never parses
   * source text. */
  matchesPattern(pattern: string, allowPartial?: boolean): boolean;
  findParent(predicate: (path: NativeNodePath) => boolean): NativeNodePath | null;
  find(predicate: (path: NativeNodePath) => boolean): NativeNodePath | null;
  getFunctionParent(): NativeNodePath | null;
  getProgramParent(): NativeNodePath | null;
  replaceWith(code: Code): void;
  replaceWithMultiple(code: readonly Code[]): void;
  update(code: Code): void;
  overwrite(code: Code): void;
  remove(): void;
  insertBefore(code: Code): void;
  insertAfter(code: Code): void;
  /** Relocate this node's source range: contained edits from any plugin apply
   * inside the moved content wherever it lands. */
  moveTo(destination: number): void;
  unshiftContainer(key: 'body', code: Code | readonly Code[]): void;
  pushContainer(key: 'body', code: Code | readonly Code[]): void;
  addComment(position: 'leading' | 'trailing' | 'inner', content: string, line?: boolean): void;
  buildCodeFrameError(message: string): NativeTransformError;
  prependToBody(code: Code): void;
  appendToBody(code: Code): void;
  skip(): void;
  stop(): void;
  /** Traverse with visitors whose handlers require no state. */
  traverse(visitors: readonly DefinedVisitor<unknown>[]): void;
  /** Traverse with stateful visitors; the state they require is mandatory. */
  traverse<State>(visitors: readonly DefinedVisitor<State>[], state: State): void;
  subscribeWithin(types: NativeVisitorRoute | readonly NativeVisitorRoute[]): void;
  subscribeForScope(types: NativeVisitorRoute | readonly NativeVisitorRoute[]): void;
  unsupported(reason: string): never;
}

export interface SnapshotOptions {
  fields?: readonly string[];
  ancestry?: 'none' | 'parent';
}

/** Internal callback shape after normalization; typing happens at `defineVisitor`. */
export type Handler<State, Node extends NodeView = NodeView> = (
  path: NativeNodePath<Node>,
  state: State,
) => void;

// ---------------------------------------------------------------------------
// Typed per-visitor contracts: the contract lives beside the callback that uses
// it, the callback's path type is derived from the contract, and the compiled
// native route manifest is generated from the same normalized object.
// ---------------------------------------------------------------------------

export type AncestryCapability =
  | 'parent'
  | 'findParent'
  | 'functionParent'
  | 'programParent'
  | number;

/** A visitor route: one route name or a `|`-joined composite. */
export type VisitorRouteSpec = NativeVisitorRoute | `${NativeVisitorRoute}|${string}`;

/** The segments of a composite route, as a union. */
type RouteSegments<Route extends string> = Route extends `${infer Head}|${infer Rest}`
  ? Head | RouteSegments<Rest>
  : Route;

/** Compile-time mirror of `concreteRouteTypes`: every composite segment must be a
 * route name. Valid specs resolve to `unknown` (an identity intersection); invalid
 * segments resolve to an explanatory literal the compiler surfaces. */
type ValidRouteSpec<Route extends string> = Route extends `${infer Head}|${infer Rest}`
  ? Head extends NativeVisitorRoute
    ? ValidRouteSpec<Rest>
    : `Unknown route segment '${Head}'`
  : Route extends NativeVisitorRoute
    ? unknown
    : `Unknown route segment '${Route}'`;

/** The concrete node types one route segment can deliver. */
type SegmentNodeTypes<Segment extends string> = Segment extends keyof NativeRouteTypes
  ? NativeRouteTypes[Segment]
  : Extract<Segment, NativeNodeType>;

/** The concrete node types a route (or composite) can deliver. */
type RouteNodeTypes<Route extends string> = SegmentNodeTypes<RouteSegments<Route>>;

/** A segment's field row: explicit route rows cover aliases and specializations;
 * concrete carriers resolve straight to their generated node row. */
type SegmentFieldsRow<Segment extends string> = Segment extends keyof NativeRouteFields
  ? NativeRouteFields[Segment]
  : Segment extends keyof NativeNodeFields
    ? NativeNodeFields[Segment]
    : {};

/** Payload fields declarable for a route: any field some concrete type in the
 * expansion emits (union semantics, matching how the native side realizes them). */
type DeclaredFieldKey<Route extends string> =
  RouteSegments<Route> extends infer Segment
    ? Segment extends string
      ? Extract<keyof SegmentFieldsRow<Segment>, NativeFieldKey>
      : never
    : never;

/** A segment's predicate row. Concrete carriers derive it from their node row:
 * the schema validates that predicate fields and typed fields coincide, and
 * predicates ignore emission optionality (a missing field simply never matches). */
type SegmentPredicateRow<Segment extends string> = Segment extends keyof NativeRoutePredicates
  ? NativeRoutePredicates[Segment]
  : Segment extends keyof NativeNodeFields
    ? { [K in keyof NativeNodeFields[Segment]]-?: Exclude<NativeNodeFields[Segment][K], undefined> }
    : {};
/** Union of the segments' predicate rows; `keyof` over it intersects the keys,
 * mirroring the runtime rule that a predicate must hold for every concrete type. */
type RoutePredicateRows<Route extends string> = SegmentPredicateRow<RouteSegments<Route>>;
type RoutePredicateKeys<Route extends string> = keyof RoutePredicateRows<Route> & string;

/** Native match predicates declarable for a route, typed by the field's wire
 * value. Routes whose expansion shares no predicate fields accept none. */
export type RouteWhere<Route extends string> = {
  readonly [K in RoutePredicateKeys<Route>]?: ScalarPredicate<
    Extract<RoutePredicateRows<Route>[K], ScalarValue>
  >;
};

type SegmentChildRow<Segment extends string> =
  SegmentNodeTypes<Segment> extends infer Concrete
    ? Concrete extends keyof NativeConcreteChildRoles
      ? NativeConcreteChildRoles[Concrete]
      : {}
    : never;
type RouteChildRows<Route extends string> = SegmentChildRow<RouteSegments<Route>>;
/** Child roles declarable for a composite route are the union of roles on its
 * compatible variants. Runtime preparation attaches each role only to concrete
 * parents that actually expose it. */
type ChildRoleNamesOf<Row> = Row extends object ? keyof Row & string : never;
type RouteChildRoleNames<Route extends string> = ChildRoleNamesOf<RouteChildRows<Route>>;
/** The concrete node types a role may deliver across the route's segments. */
type RouteChildTypes<Route extends string, Role extends string> =
  RouteChildRows<Route> extends infer Row
    ? Row extends object
      ? Role extends keyof Row
        ? Row[Role] extends { readonly child: infer Child }
          ? Child
          : never
        : never
      : never
    : never;
type RouteChildIsList<Route extends string, Role extends string> =
  RouteChildRows<Route> extends infer Row
    ? Row extends object
      ? Role extends keyof Row
        ? Row[Role] extends { readonly list: infer IsList }
          ? IsList
          : never
        : never
      : never
    : never;

/** A native match condition. Related nodes are inspected without granting callback
 * access to their data. All conditions are conjunctive; list children match any
 * element unless an explicit zero-based index is supplied. */
export interface VisitorSelector<Route extends VisitorRouteSpec = VisitorRouteSpec> {
  readonly route: Route;
  readonly where?: RouteWhere<Route>;
  readonly parent?: VisitorSelector;
  readonly children?: Readonly<Record<string, ChildSelector>>;
}

export interface ChildSelector extends VisitorSelector {
  /** Only valid on list roles. Counts AST children in the generated role order. */
  readonly index?: number;
}

type ValidateSelector<Route extends string, Selector> = {
  readonly where?: RouteWhere<Route> &
    (Selector extends { where: infer Where }
      ? {
          readonly [K in keyof Where]: K extends RoutePredicateKeys<Route>
            ? RouteWhere<Route>[K]
            : never;
        }
      : unknown);
} & (Selector extends { parent: infer Parent }
  ? { readonly parent: ValidateSelectorEntry<Parent> }
  : unknown) &
  (Selector extends { children: infer Children }
    ? {
        readonly children: {
          readonly [Role in keyof Children]: Role extends RouteChildRoleNames<Route>
            ? ValidateSelectorChild<Route, Role & string, Children[Role]>
            : `Unknown child role '${Role & string}' for route '${Route}'`;
        };
      }
    : unknown);

type ValidateSelectorChild<Route extends string, Role extends string, Entry> = Entry extends {
  route: infer R extends string;
}
  ? [RouteNodeTypes<R>] extends [RouteChildTypes<Route, Role>]
    ? ValidateSelectorEntry<Entry, true> &
        (Entry extends { index: number }
          ? RouteChildIsList<Route, Role> extends true
            ? unknown
            : { readonly index: never }
          : unknown)
    : `Child role '${Role}' cannot deliver '${R}'`
  : never;

type ValidateSelectorEntry<Entry, AllowIndex extends boolean = false> = Entry extends {
  route: infer R extends string;
}
  ? { readonly route: R & ValidRouteSpec<R> } & ValidateSelector<R, Entry> & {
        readonly [
          K in Exclude<
            keyof Entry,
            'route' | 'where' | 'parent' | 'children' | (AllowIndex extends true ? 'index' : never)
          >
        ]: never;
      }
  : never;

/** Normalized immutable selector stored beside a visitor's hydration contract. */
export interface StoredVisitorSelector {
  readonly route: VisitorRouteSpec;
  readonly where?: Readonly<Partial<Record<string, ScalarPredicate>>>;
  readonly parent?: StoredVisitorSelector;
  readonly children?: Readonly<Record<string, StoredVisitorSelector & { readonly index?: number }>>;
}

const SELECTOR_KEYS = new Set(['route', 'where', 'parent', 'children', 'index']);

function freezeSelector(
  selector: StoredVisitorSelector & { readonly index?: number },
  depth = 0,
  allowIndex = false,
): StoredVisitorSelector {
  if (depth >= 8) throw new Error('visitor selectors exceed the supported depth');
  if (selector == null || typeof selector !== 'object' || typeof selector.route !== 'string')
    throw new Error('visitor selector requires a route');
  for (const key of Object.keys(selector)) {
    if (!SELECTOR_KEYS.has(key)) throw new Error(`unknown visitor selector key ${key}`);
  }
  if ('index' in selector && !allowIndex)
    throw new Error('selector index is only valid on a list child');
  const where =
    selector.where == null
      ? undefined
      : Object.freeze(
          Object.fromEntries(
            Object.entries(selector.where).map(([field, predicate]) => {
              if (predicate == null) return [field, predicate];
              const copy = { ...predicate };
              if ('oneOf' in copy && Array.isArray(copy.oneOf))
                copy.oneOf = Object.freeze([...copy.oneOf]);
              return [field, Object.freeze(copy)];
            }),
          ),
        );
  return Object.freeze({
    route: selector.route,
    where,
    ...(selector.index === undefined ? {} : { index: selector.index }),
    parent: selector.parent == null ? undefined : freezeSelector(selector.parent, depth + 1),
    children:
      selector.children == null
        ? undefined
        : Object.freeze(
            Object.fromEntries(
              Object.entries(selector.children).map(([role, child]) => [
                role,
                freezeSelector(child!, depth + 1, true),
              ]),
            ),
          ),
  });
}

/** One declared child role: the expected route and the fields its paths carry. */
export interface ChildContract {
  route: VisitorRouteSpec;
  fields?: readonly NativeFieldKey[];
  /** Follow only these transparent expression wrappers before route filtering. */
  unwrap?: readonly 'ParenthesizedExpression'[];
  /** Nested declarations are preserved recursively on every returned child path.
   * Named entries authorize named access; `*` authorizes enumeration only. */
  children?: Readonly<Record<string, ChildContract>>;
}

/** Ancestor routes reuse the ordinary field/child contract language. Runtime
 * predicates are deliberately absent: hydration must be determined statically. */
export type AncestorRouteContract<Route extends VisitorRouteSpec = VisitorRouteSpec> = {
  fields?: readonly DeclaredFieldKey<Route>[];
  children?: Readonly<Partial<Record<RouteChildRoleNames<Route> | '*', ChildContract>>>;
};

export type AncestorRouteMap = Readonly<
  Partial<Record<VisitorRouteSpec, AncestorRouteContract<any>>>
>;

export interface AncestryContract<Routes extends AncestorRouteMap = {}> {
  mode: AncestryCapability;
  routes?: Routes;
}

export interface VisitorContract<
  Route extends VisitorRouteSpec = VisitorRouteSpec,
  Routes extends AncestorRouteMap = {},
> {
  /** Scalar payload fields transferred to the callback's `path.node`. */
  fields?: readonly DeclaredFieldKey<Route>[];
  /** Parsed comment relations transferred with this route. */
  comments?: 'inner';
  /** Native match predicates. Match-only fields are not callback-visible. */
  where?: RouteWhere<Route>;
  scope?: boolean;
  copy?: boolean;
  /** Retain native declaration-list deletion plans. */
  declaratorEditing?: boolean;
  extraction?: boolean;
  ancestry?: AncestryContract<Routes>;
  children?: Readonly<Partial<Record<RouteChildRoleNames<Route> | '*', ChildContract>>>;
  controlFlow?: readonly ControlFlowCapability[];
  /** Typed visitors this handler may run via `path.traverse`; their payload and
   * predicate fields join the phase plan so the retained index can serve them. */
  nested?: readonly DefinedVisitor<any>[];
}

/** Deep contract validation applied in `defineVisitor`'s signature: child roles
 * must exist on the route, a role's declared route must stay within what the role
 * delivers, and child fields must be declarable for the child's route. Valid
 * contracts resolve to identity; violations surface an explanatory literal. */
type ValidateContract<Route extends string, Contract> = Contract extends {
  children: infer Children;
}
  ? { readonly children: ValidateChildren<Route, Children> } & ValidateAncestry<Contract>
  : ValidateAncestry<Contract>;
type ValidateAncestry<Contract> = Contract extends {
  ancestry: { routes: infer Routes };
}
  ? { readonly ancestry: { readonly routes: ValidateAncestorRoutes<Routes> } }
  : unknown;
type ValidateAncestorRoutes<Routes> = {
  readonly [Route in keyof Routes]: Route extends string
    ? ValidRouteSpec<Route> extends string
      ? ValidRouteSpec<Route>
      : Routes[Route] extends { where: unknown }
        ? 'Ancestry routes cannot declare where predicates'
        : ValidateAncestorRouteShape<Route, Routes[Route]>
    : 'Ancestry route keys must be strings';
};
type ValidateAncestorRouteShape<Route extends string, Entry> = {
  readonly fields?: readonly DeclaredFieldKey<Route>[];
} & (Entry extends { children: infer Children }
  ? { readonly children: ValidateChildren<Route, Children> }
  : unknown);
type ValidateChildren<Route extends string, Children> = {
  readonly [Role in keyof Children]: ValidateChildEntry<Route, Role & string, Children[Role]>;
};
type ValidateChildEntry<Route extends string, Role extends string, Entry> = Role extends '*'
  ? Entry extends { route: infer ChildRoute extends string }
    ? ValidRouteSpec<ChildRoute> extends string
      ? ValidRouteSpec<ChildRoute>
      : ValidateChildShape<ChildRoute, Entry>
    : never
  : Role extends RouteChildRoleNames<Route>
    ? Entry extends { route: infer ChildRoute extends string }
      ? ValidRouteSpec<ChildRoute> extends string
        ? ValidRouteSpec<ChildRoute>
        : [RouteNodeTypes<ChildRoute>] extends [RouteChildTypes<Route, Role>]
          ? ValidateChildShape<ChildRoute, Entry>
          : `Child role '${Role}' of route '${Route}' cannot deliver route '${ChildRoute}'`
      : never
    : `Unknown child role '${Role}' for route '${Route}'`;
type ValidateChildShape<ChildRoute extends string, Entry> = {
  readonly fields?: readonly DeclaredFieldKey<ChildRoute>[];
  readonly unwrap?: readonly 'ParenthesizedExpression'[];
} & (Entry extends { children: infer Grandchildren }
  ? { readonly children: ValidateChildren<ChildRoute, Grandchildren> }
  : unknown);

/** Base identity always present in routed records. */
export interface ContractNodeBase {
  readonly id: number;
  readonly type: string;
  readonly start: number;
  readonly end: number;
}

/** The callback-visible node: base identity, the segment's concrete `type`
 * literal(s), and the declared payload fields with generated value types.
 * Composite routes produce a union discriminated by `type`. */
export type ContractNode<Route extends VisitorRouteSpec, Fields extends string> =
  RouteSegments<Route> extends infer Segment
    ? Segment extends string
      ? ContractNodeBase & { readonly type: SegmentNodeTypes<Segment> } & Pick<
            SegmentFieldsRow<Segment>,
            Extract<Fields, keyof SegmentFieldsRow<Segment>>
          >
      : never
    : never;

/** The `type` literal(s) a path's node can carry, `string` when unknown. */
type PathNodeTypeOf<Node> = Node extends { readonly type: infer T extends string } ? T : string;
type PathIsTypes<Node> =
  string extends PathNodeTypeOf<Node> ? NativeNodeType : PathNodeTypeOf<Node>;
/** Narrow a (possibly union) node to the members whose `type` covers `T`. */
type NarrowNodeByType<Node, T extends string> = Node extends {
  readonly type: infer U extends string;
}
  ? string extends U
    ? NodeOfType<T>
    : T extends U
      ? Node & { readonly type: T }
      : never
  : never;

/** The always-available path surface: identity, source access, edits, diagnostics. */
export interface ContractPathBase<Node, IsNode = Node> extends NodePathView<Node> {
  readonly id: number;
  readonly type: PathNodeTypeOf<Node>;
  readonly start: number;
  readonly end: number;
  readonly node: Node;
  readonly context: PluginContext;
  getSource(): SourceFragment;
  withDeclarationName(name: string): CompositeFragment;
  sourceText(): string;
  snapshot(options?: SnapshotOptions): Readonly<Node>;
  getLocation(): SourceLocation;
  is<TType extends PathIsTypes<IsNode>>(
    type: TType,
  ): this is this & { readonly type: TType; readonly node: NarrowNodeByType<Node, TType> };
  /** Match a static member chain. Dots separate properties; escape literal dots
   * and backslashes within a property with a backslash. Ordinary dotted paths
   * keep their spelling. Declare fields: ['memberPath'] for static or computed
   * members or ['name'] for identifiers. An identifier under a memberPath
   * declaration, and any other node, returns false. Matching never parses
   * source text. */
  matchesPattern(pattern: string, allowPartial?: boolean): boolean;
  replaceWith(code: Code): void;
  replaceWithMultiple(code: readonly Code[]): void;
  update(code: Code): void;
  overwrite(code: Code): void;
  remove(): void;
  insertBefore(code: Code): void;
  insertAfter(code: Code): void;
  moveTo(destination: number): void;
  unshiftContainer(key: 'body', code: Code | readonly Code[]): void;
  pushContainer(key: 'body', code: Code | readonly Code[]): void;
  prependToBody(code: Code): void;
  appendToBody(code: Code): void;
  addComment(position: 'leading' | 'trailing' | 'inner', content: string, line?: boolean): void;
  buildCodeFrameError(message: string): NativeTransformError;
  unsupported(reason: string): never;
}

/**
 * A path derived from a typed visitor's path — ancestors reached through
 * `parentPath`/`findParent`/`getFunctionParent`/`getProgramParent`. Derived paths
 * share the owning route's runtime, so they carry exactly the owner's declared
 * capabilities and a generic node view rather than a child contract's payload.
 */
type AncestryRoutesOf<Owner> = Owner extends {
  ancestry: { routes: infer Routes };
}
  ? Routes extends object
    ? Routes
    : {}
  : {};
type DeclaredAncestorNodeTypes<Owner> = {
  [Route in keyof AncestryRoutesOf<Owner> & string]: RouteNodeTypes<Route>;
}[keyof AncestryRoutesOf<Owner> & string];
type DeclaredAncestorFields<Owner, Type extends NativeNodeType> = {
  [Route in keyof AncestryRoutesOf<Owner> & string]: Type extends RouteNodeTypes<Route>
    ? AncestryRoutesOf<Owner>[Route] extends {
        fields: readonly (infer Field extends string)[];
      }
      ? Field
      : never
    : never;
}[keyof AncestryRoutesOf<Owner> & string];
/** Build one variant per concrete node type. This unions payloads from overlapping
 * aliases and concrete routes before adding the discriminant, so narrowing an
 * ancestor never leaves two incompatible variants with the same `type`. */
type DeclaredAncestorNode<Owner> = {
  [Type in DeclaredAncestorNodeTypes<Owner>]: ContractNode<
    Type,
    DeclaredAncestorFields<Owner, Type>
  >;
}[DeclaredAncestorNodeTypes<Owner>];
type AncestorNode<Owner> = [DeclaredAncestorNode<Owner>] extends [never]
  ? ContractNodeBase & { readonly type: NativeNodeType }
  :
      | DeclaredAncestorNode<Owner>
      | (ContractNodeBase & {
          readonly type: Exclude<NativeNodeType, PathNodeTypeOf<DeclaredAncestorNode<Owner>>>;
        });

export type DerivedNodePath<Owner> = ContractPathBase<AncestorNode<Owner>> &
  ScopePart<Owner> &
  CopyPart<Owner> &
  DeclaratorEditingPart<Owner> &
  ExtractionPart<Owner> &
  DerivedAncestryPart<Owner> &
  AncestorChildrenPart<Owner> &
  ControlPart<Owner>;

interface ParentAccess<Owner> {
  readonly parent: NodeSummary | null;
  readonly parentPath: DerivedNodePath<Owner> | null;
}
interface FindParentAccess<Owner> {
  findParent(predicate: (path: DerivedNodePath<Owner>) => boolean): DerivedNodePath<Owner> | null;
  find(predicate: (path: DerivedNodePath<Owner>) => boolean): DerivedNodePath<Owner> | null;
}
interface FunctionParentAccess<Owner> {
  getFunctionParent(): DerivedNodePath<Owner> | null;
}
interface ProgramParentAccess<Owner> {
  getProgramParent(): DerivedNodePath<Owner> | null;
}
interface NestedTraverseAccess {
  /** Traverse with visitors whose handlers require no state. */
  traverse(visitors: readonly DefinedVisitor<unknown>[]): void;
  /** Traverse with stateful visitors; the state they require is mandatory. */
  traverse<State>(visitors: readonly DefinedVisitor<State>[], state: State): void;
}
interface SubscribeAccess {
  subscribeWithin(types: NativeVisitorRoute | readonly NativeVisitorRoute[]): void;
  subscribeForScope(types: NativeVisitorRoute | readonly NativeVisitorRoute[]): void;
}

type ScopePart<Contract> = Contract extends { scope: true } ? { readonly scope: NativeScope } : {};
type AncestryPart<Contract> = Contract extends { ancestry: { mode: infer Mode } }
  ? Mode extends 'parent'
    ? ParentAccess<Contract>
    : Mode extends 'findParent'
      ? ParentAccess<Contract> & FindParentAccess<Contract>
      : Mode extends 'functionParent'
        ? ParentAccess<Contract> & FindParentAccess<Contract> & FunctionParentAccess<Contract>
        : Mode extends 'programParent' | number
          ? ParentAccess<Contract> &
              FindParentAccess<Contract> &
              FunctionParentAccess<Contract> &
              ProgramParentAccess<Contract>
          : {}
  : {};
type DerivedAncestryPart<Contract> = Contract extends { ancestry: { mode: infer Mode } }
  ? Mode extends 'parent'
    ? { readonly parent: NodeSummary | null }
    : AncestryPart<Contract>
  : {};
type DeclaredAncestorChildren<Owner> = {
  [Route in keyof AncestryRoutesOf<Owner> & string]: AncestryRoutesOf<Owner>[Route] extends {
    children: infer Children;
  }
    ? Children
    : never;
}[keyof AncestryRoutesOf<Owner> & string];
type AncestorChildRoles<Owner> =
  DeclaredAncestorChildren<Owner> extends infer Children
    ? Children extends object
      ? keyof Children & string
      : never
    : never;
type AncestorChildEntry<Owner, Role extends string> =
  DeclaredAncestorChildren<Owner> extends infer Children
    ? Children extends object
      ? Role extends keyof Children
        ? NonNullable<Children[Role]> extends ChildContract
          ? NonNullable<Children[Role]>
          : never
        : never
      : never
    : never;
type AncestorChildPathOf<C extends ChildContract, Owner> = ChildPathOf<C, Owner> &
  AncestorChildrenPart<Owner>;
type AncestorChildPathsByRole<Owner> = {
  [Role in AncestorChildRoles<Owner>]: AncestorChildPathOf<AncestorChildEntry<Owner, Role>, Owner>;
};
type AncestorChildrenPart<Owner> = [DeclaredAncestorChildren<Owner>] extends [never]
  ? {}
  : {
      getChild<Role extends AncestorChildRoles<Owner>>(
        role: Role,
        options: ChildAccessOptions,
      ): AncestorChildPathsByRole<Owner>[Role] | null;
      /** @deprecated Pass { filter: true } to filter by the declared child route. */
      getChild<Role extends AncestorChildRoles<Owner>>(
        role: Role,
      ): AncestorChildPathsByRole<Owner>[Role] | null;
      getChildList<Role extends AncestorChildRoles<Owner>>(
        role: Role,
        options: ChildAccessOptions,
      ): readonly AncestorChildPathsByRole<Owner>[Role][];
      /** @deprecated Pass { filter: true } to filter by the declared child route. */
      getChildList<Role extends AncestorChildRoles<Owner>>(
        role: Role,
      ): readonly AncestorChildPathsByRole<Owner>[Role][];
      get<Role extends AncestorChildRoles<Owner>>(
        role: Role,
        options: ChildAccessOptions,
      ):
        | AncestorChildPathsByRole<Owner>[Role]
        | readonly AncestorChildPathsByRole<Owner>[Role][]
        | null;
      /** @deprecated Pass { filter: true } to filter by the declared child route. */
      get<Role extends AncestorChildRoles<Owner>>(
        role: Role,
      ):
        | AncestorChildPathsByRole<Owner>[Role]
        | readonly AncestorChildPathsByRole<Owner>[Role][]
        | null;
    };
type ControlPart<Contract> = Contract extends { controlFlow: readonly (infer C extends string)[] }
  ? ('skip' extends C ? { skip(): void } : {}) &
      ('stop' extends C ? { stop(): void } : {}) &
      ('nested-traverse' extends C ? NestedTraverseAccess : {}) &
      ('dynamic-subscriptions' extends C ? SubscribeAccess : {})
  : {};
type ExtractionPart<Contract> = Contract extends { extraction: true }
  ? Pick<NativeNodePath, 'planFunctionExtraction' | 'extractFunction' | 'installMethods'>
  : {};
type CopyPart<Contract> = Contract extends { copy: true }
  ? { copyExpression(options?: ExpressionCopyOptions): CopiedExpression }
  : {};
type CommentsPart<Contract> = Contract extends { comments: 'inner' }
  ? { getComments(relation: 'inner'): readonly NativeComment[] }
  : {};
type ChildFieldsOf<C> = C extends { fields: readonly (infer F extends string)[] } ? F : never;
/** Child paths share the visitor's runtime, so they inherit its scope, ancestry,
 * and control-flow capabilities, and expose their own declared child chains. */
type ChildPathOf<C extends ChildContract, Owner> = ContractPathBase<
  ContractNode<C['route'], ChildFieldsOf<C>>
> &
  ScopePart<Owner> &
  CopyPart<Owner> &
  DeclaratorEditingPart<Owner> &
  ExtractionPart<Owner> &
  AncestryPart<Owner> &
  ControlPart<Owner> &
  ChildrenPart<C['route'], C, Owner>;
type DeclaredRoleNames<Children> = Exclude<Extract<keyof Children, string>, '*'>;
/** Declared roles steered to `getChild`/`getChildList` by generated cardinality;
 * roles with mixed cardinality across a composite keep only `get`. */
type SingleChildRoles<Route extends string, Children> = {
  [Role in DeclaredRoleNames<Children>]: [RouteChildIsList<Route, Role>] extends [false]
    ? Role
    : never;
}[DeclaredRoleNames<Children>];
type ListChildRoles<Route extends string, Children> = {
  [Role in DeclaredRoleNames<Children>]: [RouteChildIsList<Route, Role>] extends [true]
    ? Role
    : never;
}[DeclaredRoleNames<Children>];
type ChildPathsByRole<
  Children extends Readonly<Record<string, ChildContract | undefined>>,
  Owner,
> = {
  [Role in DeclaredRoleNames<Children>]: ChildPathOf<NonNullable<Children[Role]>, Owner>;
};
type ChildrenPart<Route extends string, Contract, Owner> = Contract extends {
  children: infer Children extends Readonly<Record<string, ChildContract | undefined>>;
}
  ? {
      getChild<Role extends SingleChildRoles<Route, Children>>(
        role: Role,
        options: ChildAccessOptions,
      ): ChildPathsByRole<Children, Owner>[Role] | null;
      /** @deprecated Pass { filter: true } to filter by the declared child route. */
      getChild<Role extends SingleChildRoles<Route, Children>>(
        role: Role,
      ): ChildPathsByRole<Children, Owner>[Role] | null;
      getChildList<Role extends ListChildRoles<Route, Children>>(
        role: Role,
        options: ChildAccessOptions,
      ): readonly ChildPathsByRole<Children, Owner>[Role][];
      /** @deprecated Pass { filter: true } to filter by the declared child route. */
      getChildList<Role extends ListChildRoles<Route, Children>>(
        role: Role,
      ): readonly ChildPathsByRole<Children, Owner>[Role][];
      get<Role extends DeclaredRoleNames<Children>>(
        role: Role,
        options: ChildAccessOptions,
      ):
        | ChildPathsByRole<Children, Owner>[Role]
        | readonly ChildPathsByRole<Children, Owner>[Role][]
        | null;
      /** @deprecated Pass { filter: true } to filter by the declared child route. */
      get<Role extends DeclaredRoleNames<Children>>(
        role: Role,
      ):
        | ChildPathsByRole<Children, Owner>[Role]
        | readonly ChildPathsByRole<Children, Owner>[Role][]
        | null;
    } & ('*' extends keyof Children
      ? {
          getChildren(
            options: ChildAccessOptions,
          ): readonly ChildPathOf<NonNullable<Children['*']>, Owner>[];
          /** @deprecated Pass { filter: true } to filter by the declared child route. */
          getChildren(): readonly ChildPathOf<NonNullable<Children['*']>, Owner>[];
        }
      : {})
  : {};

type ContractFieldsOf<Contract> = Contract extends { fields: readonly (infer F extends string)[] }
  ? F
  : never;

type DeclaratorEditingPart<Contract> = Contract extends { declaratorEditing: true }
  ? Pick<NativeNodePath, 'removeDeclarators'>
  : {};

/** The capability-narrowed path a typed visitor callback receives. */
export type ContractPath<
  Route extends VisitorRouteSpec,
  Contract extends VisitorContract<Route>,
> = ContractPathBase<ContractNode<Route, ContractFieldsOf<Contract>>> &
  ScopePart<Contract> &
  CopyPart<Contract> &
  ExtractionPart<Contract> &
  AncestryPart<Contract> &
  ChildrenPart<Route, Contract, Contract> &
  DeclaratorEditingPart<Contract> &
  CommentsPart<Contract> &
  ControlPart<Contract>;

export type TypedVisitorHandler<
  Route extends VisitorRouteSpec,
  Contract extends VisitorContract<Route>,
  State,
> =
  | ((path: ContractPath<Route, Contract>, state: State) => void)
  | {
      enter?(path: ContractPath<Route, Contract>, state: State): void;
      exit?(path: ContractPath<Route, Contract>, state: State): void;
    };

/** Normalized, route-erased runtime shape of one typed visitor. */
export interface DefinedVisitor<in State = unknown> {
  readonly route: VisitorRouteSpec;
  readonly contract: StoredVisitorContract;
  readonly selector?: StoredVisitorSelector;
  readonly enter: ((path: never, state: State) => void) | undefined;
  readonly exit: ((path: never, state: State) => void) | undefined;
}

/** The contract as stored: normalized, frozen, identity-stable per visitor. */
export interface StoredVisitorContract {
  readonly fields: readonly NativeFieldKey[];
  readonly comments: 'inner' | undefined;
  readonly where: Readonly<Partial<Record<string, ScalarPredicate>>> | undefined;

  readonly scope: boolean;
  readonly copy?: boolean;
  readonly declaratorEditing?: boolean;
  readonly extraction?: boolean;
  readonly ancestry:
    | Readonly<{
        mode: AncestryCapability;
        routes: Readonly<
          Record<
            string,
            {
              readonly fields: readonly NativeFieldKey[];
              readonly children: Readonly<Record<string, ChildContract>> | undefined;
            }
          >
        >;
      }>
    | undefined;
  readonly children: Readonly<Record<string, ChildContract>> | undefined;
  readonly controlFlow: readonly ControlFlowCapability[];
  readonly nested: readonly DefinedVisitor<any>[];
}

const MAX_CHILD_CONTRACT_DEPTH = 8;

function freezeChildContracts(
  children: Readonly<Partial<Record<string, ChildContract>>> | undefined,
  depth = 0,
): Readonly<Record<string, ChildContract>> | undefined {
  if (children == null) return undefined;
  if (depth >= MAX_CHILD_CONTRACT_DEPTH)
    throw new Error('child contracts exceed the supported depth');
  return Object.freeze(
    Object.fromEntries(
      Object.entries(children).flatMap(([role, child]) =>
        child == null
          ? []
          : [
              [
                role,
                Object.freeze({
                  route: child.route,
                  fields: Object.freeze([...(child.fields ?? [])]),
                  unwrap: child.unwrap == null ? undefined : Object.freeze([...child.unwrap]),
                  children: freezeChildContracts(child.children, depth + 1),
                }),
              ],
            ],
      ),
    ),
  );
}

function freezeAncestry(
  ancestry: AncestryContract<AncestorRouteMap> | undefined,
): StoredVisitorContract['ancestry'] {
  if (ancestry == null) return undefined;
  const mode = ancestry.mode;
  if (typeof mode === 'number' && (!Number.isSafeInteger(mode) || mode <= 0))
    throw new Error('ancestry mode must be a positive integer');
  if (
    typeof mode !== 'number' &&
    mode !== 'parent' &&
    mode !== 'findParent' &&
    mode !== 'functionParent' &&
    mode !== 'programParent'
  )
    throw new Error(`unknown ancestry mode ${String(mode)}`);
  return Object.freeze({
    mode,
    routes: Object.freeze(
      Object.fromEntries(
        Object.entries(ancestry.routes ?? {}).flatMap(([route, contract]) =>
          contract == null
            ? []
            : 'where' in contract
              ? (() => {
                  throw new Error('ancestry routes cannot declare where predicates');
                })()
              : [
                  [
                    route,
                    Object.freeze({
                      fields: Object.freeze([...(contract.fields ?? [])]),
                      children: freezeChildContracts(contract.children),
                    }),
                  ],
                ],
        ),
      ),
    ),
  });
}

/**
 * Define a typed visitor: the contract beside the callback that uses it.
 *
 * The route is an explicit generic anchor; the contract narrows the callback's
 * path (declared payload fields on `node`, capability-gated scope/ancestry/
 * children/control-flow methods); state is typed by annotating the handler's
 * second parameter. Definitions are frozen data consumed at plugin compile time —
 * no wrapper runs per event.
 */
export function defineVisitor<
  Route extends VisitorRouteSpec,
  const Contract extends VisitorContract<Route>,
  State = unknown,
  const Selector extends VisitorSelector = VisitorSelector,
>(
  routeOrSelector:
    | (Route & ValidRouteSpec<Route>)
    | (Selector & { readonly route: Route } & ValidateSelectorEntry<Selector>),
  contract: Contract & ValidateContract<Route, Contract>,
  handler: TypedVisitorHandler<Route, Contract, State>,
): DefinedVisitor<State> {
  const selector =
    typeof routeOrSelector === 'string' ? undefined : freezeSelector(routeOrSelector);
  const route = typeof routeOrSelector === 'string' ? routeOrSelector : routeOrSelector.route;
  if (typeof route !== 'string' || route.length === 0)
    throw new Error('defineVisitor requires a route name');
  const callable = typeof handler === 'function' ? { enter: handler } : handler;
  if (contract.comments != null && contract.comments !== 'inner')
    throw new Error(`defineVisitor(${route}) supports only the inner comment relation`);
  if (callable.enter == null && callable.exit == null)
    throw new Error(`defineVisitor(${route}) requires an enter or exit handler`);
  const stored: StoredVisitorContract = Object.freeze({
    fields: Object.freeze([...((contract.fields as readonly NativeFieldKey[] | undefined) ?? [])]),
    comments: contract.comments,
    where: contract.where == null ? undefined : Object.freeze({ ...contract.where }),
    scope: contract.scope === true,
    copy: contract.copy === true,
    declaratorEditing: contract.declaratorEditing === true,
    extraction: contract.extraction === true,
    ancestry: freezeAncestry(contract.ancestry as AncestryContract<AncestorRouteMap> | undefined),
    children: freezeChildContracts(contract.children),
    controlFlow: Object.freeze([...(contract.controlFlow ?? [])]),
    nested: Object.freeze([...(contract.nested ?? [])]),
  });
  return Object.freeze({
    route,
    selector,
    contract: stored,
    enter: callable.enter as DefinedVisitor<State>['enter'],
    exit: callable.exit as DefinedVisitor<State>['exit'],
  });
}

/** Concrete AST kinds, plus function modifiers needed by compatibility repairs. */
export type SyntaxFeature = NativeNodeType | 'AsyncFunction' | 'GeneratorFunction';

/**
 * Plugin-level requirements and typings for `context`: syntax applicability,
 * metadata ownership, and semantic queries. The visitor contract types the path;
 * the plugin contract types the context.
 */
export interface PluginContract {
  /** Run this plugin only when at least one feature occurs in the current phase
   * input. Rejected plugins skip every lifecycle hook and contribute no retained
   * data. Comments and string contents do not count as syntax. */
  syntax?: { readonly anyOf: readonly SyntaxFeature[] };
  metadata?: { writes?: readonly string[]; reads?: readonly string[] };
  /** Opt in to query categories. Nonempty array requests enable that category
   * for dynamically chosen selectors; true enables imports/exports. A sibling's
   * declarations never authorize this plugin's queries. */
  queries?: readonly QueryRequest[];
  /** Retain fields for context.inspect without subscribing to those nodes. */
  inspection?: Readonly<{ [Route in NativeVisitorRoute]?: readonly DeclaredFieldKey<Route>[] }>;
}

type ContractMetadataWrites<Contract> = Contract extends {
  metadata: { writes: readonly (infer Writes extends string)[] };
}
  ? Writes
  : string;
type ContractMetadataReads<Contract> = Contract extends {
  metadata: { reads: readonly (infer Reads extends string)[] };
}
  ? Reads
  : string;

export interface ContractMetadataWriter<Writes extends string, Reads extends string> {
  set(key: Writes, value: unknown): void;
  get(key: Reads): unknown;
}

/** `PluginContext` with metadata keys narrowed by the plugin contract. */
export type PluginContextFor<Contract extends PluginContract> = Omit<PluginContext, 'metadata'> & {
  readonly metadata: ContractMetadataWriter<
    ContractMetadataWrites<Contract>,
    ContractMetadataReads<Contract> | ContractMetadataWrites<Contract>
  >;
};

/**
 * A reusable transform unit.
 *
 * `prepare` declares the native data required for the current file. Lifecycle
 * hooks and visitors then operate on that prepared snapshot, while edits stay
 * buffered until the containing phase completes.
 */
export interface NativePlugin<
  State = unknown,
  Options = unknown,
  Analysis = unknown,
  Contract extends PluginContract = PluginContract,
> {
  name: string;
  options?: Options;
  /** Plugin-level context requirements: metadata ownership and queries. */
  contract?: Contract;
  createState?(context: PrepareContext): State;
  pre?(context: PluginContextFor<Contract>, state: State): void;
  analyze?(context: PluginContextFor<Contract>, state: State): TransformDecision<Analysis> | void;
  apply?(context: PluginContextFor<Contract>, analysis: Analysis, state: State): void;
  /** Typed per-visitor contracts created with `defineVisitor`. */
  visitors?: readonly DefinedVisitor<State>[];
  post?(context: PluginContextFor<Contract>, state: State): void;
  cleanup?(reason: 'complete' | 'bailout' | 'error', state: State): void;
  /** Conservative effect of this plugin's editor and native actions. */
  editEffect?: EditEffect;
}
export type NativePluginDefinition<
  State = unknown,
  Options = unknown,
  Analysis = unknown,
  Contract extends PluginContract = PluginContract,
> = NativePlugin<State, Options, Analysis, Contract>;
export interface DefinedNativePlugin<
  State = unknown,
  Options = unknown,
  Analysis = unknown,
  Contract extends PluginContract = PluginContract,
> extends NativePlugin<State, Options, Analysis, Contract> {
  withOptions(options: Options): DefinedNativePlugin<State, Options, Analysis, Contract>;
  /** Resolve the predicate parameters declared by this plugin's visitor contracts.
   *
   * Interned on the values, so binding the same configuration twice returns the
   * same plugin and its compiled routes stay keyed by identity. */
  withParameters(
    values: Readonly<Record<string, ScalarValue | readonly ScalarValue[]>>,
  ): DefinedNativePlugin<State, Options, Analysis, Contract>;
}

/**
 * A group of plugins that observe one immutable parse of the source.
 *
 * Edits from every plugin in the phase are committed together. A following
 * phase sees the committed source through a new native parse.
 */
export interface PipelinePhase {
  name: string;
  /** JavaScript visitor plugins, mutually exclusive with `native`. Each definition
   * occurs at most once per phase; definitions may be reused in later phases. */
  plugins?: readonly NativePlugin<any, any>[];
  /** Fused parse/transform/codegen phase executed entirely in Rust. */
  native?: import('../preflight/types').PreflightPlan;
  editEffect?: EditEffect;
  requiresPrintedInput?: boolean;
  requiresFreshSemantics?: boolean;
  requiresRealizedMap?: boolean;
}

export interface CompiledPhasePlan {
  name: string;
  editEffect: EditEffect;
  requiresPrintedInput: boolean;
  requiresFreshSemantics: boolean;
  requiresRealizedMap: boolean;
  /** Closed bit set of derived artifacts declared before per-file routing. */
  artifactDemand: import('../pipeline/artifacts').ArtifactDemand;
}

/** An immutable, reusable transform configuration. */
export interface NativePipeline {
  phases: readonly PipelinePhase[];
}
export type NativePipelineDefinition = NativePipeline;
