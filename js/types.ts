import type {
  NativeFieldKey,
  NativeNodeFields,
  NativeNodeType,
  NativeRouteTypes,
} from './generated/event-schema';

export type { NativeFieldKey, NativeNodeType } from './generated/event-schema';
/** Alias route names, derived from the generated expansion table. */
export type NativeVisitorAlias = Extract<keyof NativeRouteTypes, string>;
export type NativeVisitorRoute = NativeNodeType | NativeVisitorAlias;
export type ScalarValue = string | number | boolean | null;
/** A declarative native match operation, typed by the field's wire value. */
/** A predicate value supplied when a plugin is bound, not when it is defined.
 *
 * Declared with `parameter(name)` inside a visitor contract and resolved by
 * `plugin.withParameters(values)`. Binding happens once per configuration, so the
 * bound plugin's plan is fixed by its identity and never depends on the file being
 * transformed. An unresolved parameter is a contract error, not a wildcard. */
export interface PredicateParameter {
  readonly parameter: string;
}

export type ScalarPredicate<V extends ScalarValue = ScalarValue> =
  | { equals: V | PredicateParameter }
  | { oneOf: readonly V[] | PredicateParameter }
  | { present: boolean };
export type ControlFlowCapability =
  | 'skip'
  | 'stop'
  | 'stop-all'
  | 'nested-traverse'
  | 'dynamic-subscriptions';
export type NodeId = number;
export type ScopeId = number;
export type SourceMapMode = 'line' | 'boundary' | 'character';
export type MappingPolicy = 'Sourceless' | 'AnchorStart' | 'AnchorBoundaries' | 'Identity';
export type EditEffect =
  | 'none'
  | 'text-only'
  | 'expression-shape'
  | 'bindings'
  | 'module-structure'
  | 'whole-program';
export type CoordinateSpace = 'original' | 'current' | 'generated';
export type EditKind =
  | 'Replace'
  | 'Remove'
  | 'AppendLeft'
  | 'PrependLeft'
  | 'AppendRight'
  | 'PrependRight'
  | 'AddSourceMapLocation'
  // Output sections: prefix and suffix content assembles around the body instead of
  // competing with body edits in insertion-affinity order. Program placements use
  // the edited body's prologue and final statement, in first-call order.
  | 'Prefix'
  | 'Prologue'
  | 'ProgramEnd'
  | 'Suffix'
  // Relocation: the range leaves its place and its original-backed pieces render at
  // `destination` with every contained edit applied.
  | 'Move';

/** @internal A generated identifier whose spelling is resolved when packing phase edits. */
export interface DeferredIdentifierPart {
  readonly kind: 'binding-reference';
  readonly scopeId: number;
  readonly name: string;
  readonly text: string;
}
export interface SnapshotSourcePart {
  readonly kind: 'snapshot';
  readonly start: number;
  readonly end: number;
}
export type EditContentPart =
  | string
  | { start: number; end: number }
  | DeferredIdentifierPart
  | SnapshotSourcePart;

export interface EditCommand {
  kind: EditKind;
  start: number;
  end: number;
  content?: string;
  /** Deferred content: literal text and source-range copies realized at commit
   * against the same phase's edits. Mutually exclusive with `content`. */
  contentParts?: readonly EditContentPart[];
  /** Relocation target for `Move` edits. */
  destination?: number;
  mapping?: MappingPolicy;
  owner?: string;
  order?: number;
  names?: string[];
  /** Coordinate system used by the edit. Existing callers default to `original`. */
  coordinateSpace?: CoordinateSpace;
}

export interface NativeEvent {
  sequence: number;
  side: 'enter' | 'exit';
  id: NodeId;
  type: string;
  start: number;
  end: number;
  parentId?: NodeId;
  parentType?: string;
  scopeId: ScopeId;
  scopeParentId?: ScopeId;
  fields: { key: string; value: string | number | boolean }[];
  comments?: readonly NativeComment[];
}

/** A parsed input comment. Ranges include delimiters; value omits them. */
export interface NativeComment {
  readonly kind: 'line' | 'block';
  readonly value: string;
  readonly start: number;
  readonly end: number;
}

export interface EventBatch {
  events: NativeEvent[];
  nodeCount: number;
  emittedCount: number;
}

export interface NodeView {
  readonly id: NodeId;
  readonly type: string;
  readonly start: number;
  readonly end: number;
  readonly scopeId: ScopeId;
  readonly scopeParentId?: ScopeId;
  readonly parentId?: NodeId;
  readonly parentType?: string;
  readonly parentStart?: number;
  /** Scalar fields requested dynamically through a plugin plan are present as `unknown`. */
  readonly [field: string]: unknown;
}

/** Typed node views for every concrete node type with generated field data. */
export type NativeNodeMap = {
  [K in Extract<keyof NativeNodeFields, string>]: NodeView & {
    readonly type: K;
  } & NativeNodeFields[K];
};
export type KnownNodeType = keyof NativeNodeMap;
export type NodeOfType<T extends string> = T extends KnownNodeType
  ? NativeNodeMap[T]
  : NodeView & { readonly type: T };

export interface NodeSummary {
  id: NodeId;
  type: string;
  start?: number;
  end?: number;
  parentId?: NodeId;
  parentType?: string;
  parentStart?: number;
}
export interface SemanticReferenceView extends NodeView {
  readonly type: 'Identifier';
  readonly read: boolean;
  readonly write: boolean;
  readonly memberWrite: boolean;
}
export interface SourceLocation {
  start: Position;
  end: Position;
}
export interface Position {
  line: number;
  column: number;
}
export interface NativeVlqMap {
  mappings: string;
  names: string[];
}
export interface FunctionMap {
  names: string[];
  mappings: string;
}
export interface Diagnostic {
  code: string;
  message: string;
  plugin?: string;
  phase?: string;
  start?: number;
  end?: number;
}
export interface ParseClassification {
  syntax: 'js' | 'jsx' | 'ts' | 'tsx' | 'dts' | 'flow' | 'unknown';
  supported: boolean;
  reason: string;
}

export interface NativeTransformResult {
  status: 'complete';
  code: string;
  map: NativeVlqMap;
  functionMap: FunctionMap | null;
  metadata: Record<string, unknown>;
  diagnostics: Diagnostic[];
}
export interface NativeBailoutResult {
  status: 'bailout';
  reason: string;
  source: string;
  diagnostics: Diagnostic[];
}
export type TransformResult = NativeTransformResult | NativeBailoutResult;

export interface QueryRequest {
  globals?: { name: string; references?: boolean }[];
  imports?: boolean;
  exports?: boolean;
  constants?: NodeId[];
  calls?: { callee: string; globalOnly?: boolean; staticArguments?: boolean }[];
  captures?: { functionId: NodeId; programBindings?: boolean }[];
  bindings?: {
    name?: string;
    scopeId?: ScopeId;
    reads?: boolean;
    writes?: boolean;
    declarationId?: NodeId;
  }[];
}
export interface QueryResult {
  globals: Record<string, { references: NodeSummary[] }>;
  imports: NodeView[];
  exports: NodeView[];
  constants: Record<number, string | number | boolean | null>;
  calls: Record<string, NodeView[]>;
  captures: Record<number, NodeView[]>;
  bindings: {
    name: string;
    scopeId: ScopeId;
    declaration: NodeSummary | null;
    /** All binding identifiers for a merged/redeclared symbol, in AST order. */
    declarations: readonly NodeSummary[];
    /** Semantic spaces of the local symbol; imports use their local value/type classification. */
    spaces: readonly ('value' | 'type' | 'namespace')[];
    /** True when every declaration is in an explicitly ambient context. */
    ambient: boolean;
    /** Effective declaration/specifier import kind, or null for other bindings. */
    importKind: 'value' | 'type' | null;
    references: SemanticReferenceView[];
  }[];
}
export interface InspectRequest {
  nodeId: NodeId;
  fields: readonly NativeFieldKey[];
}

/**
 * Per-file lifecycle settings returned by `prepare()`. Route requirements live on
 * typed visitor contracts; context requirements live on the plugin contract.
 */

export interface TransformOptions {
  /** Base directory for absolute diagnostic filenames. Defaults to process.cwd(). */
  projectRoot?: string;
  sourceMapMode?: SourceMapMode;
  parser?: 'auto' | 'js' | 'jsx' | 'ts' | 'tsx' | 'dts';
  allowBroadVisitors?: boolean;
  inputSourceMap?: NativeVlqMap & { sources?: string[]; sourcesContent?: (string | null)[] };
  parserAdapter?: string;
  /** Collect function ranges from the pristine input for consumers that symbolicate first. */
  functionMap?: boolean;
  /**
   * Consumer-owned, per-transform data exposed to plugin preparation,
   * lifecycle hooks, and visitor contexts. This is deliberately excluded from
   * Noxcturnal's serializable cache keys; plugins own any configuration keys
   * derived from it.
   */
  pluginData?: unknown;
}

export interface ParserAdapter {
  /** Stable implementation identity used in transform cache keys. */
  name: string;
  version: string;
  /** Serializable configuration that affects emitted code or mappings. */
  options?: unknown;
  supports(route: ParseClassification): boolean;
  compile(source: string, filename: string, options: TransformOptions): ParserAdapterResult;
}

export type ParserAdapterResult =
  | {
      status: 'complete';
      code: string;
      map: NativeVlqMap;
      /** Plain syntax emitted for the normal native pipeline. */
      syntax: 'js' | 'jsx';
      metadata?: Record<string, unknown>;
    }
  | { status: 'unsupported'; reason: string; diagnostics?: Diagnostic[] };
