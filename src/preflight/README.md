# Native preflight

This directory executes native transform phases: syntax lowering, type stripping, JSX, React Compiler and Refresh work, optimization, and formatting. The [engine](../engine/README.md) supplies source and a validated [TypeScript plan](../../js/preflight/README.md), and receives output and mappings.

Flow erasure runs before these phases. The native phase works with the syntax supplied by the runtime rather than reclassifying retained source comments.

## Transform order

Some rewrites must run before Oxc's main traversal. TypeScript and legacy decorators may need a language prepass so later rewrites see executable syntax. In-tree class, parameter, iterator, destructuring, and block-scoping passes prepare syntax and bindings for the remaining transforms.

Other repairs must run inside the Oxc traversal because a later transform in that traversal needs to see their output. Keep those fixes in the vendored transformer or compiler; an after-the-fact repair is too late. Their local changes are documented in [Oxc transformer notes](../../vendor/oxc_transformer/NOXCTURNAL.md) and [React Compiler notes](../../vendor/oxc_react_compiler/NOXCTURNAL.md).

Async lowering needs a second traversal when React Refresh replaces a function after its awaits were visited. Refresh stays in the first traversal so it can see JSX. Block scoping may also need another pass when Oxc introduces lexical bindings, such as during TypeScript enum lowering.

Parameter and destructuring rewrites can introduce captured lexical locals inside loops. Settle those captures again before flat block-scoping planning.

Lexical `arguments` captures must retain live reads and writes when a snapshot
would change behavior, including deferred initialization. Assess liveness within
the owning ordinary function.
Keep generated capture templates within their allocator and clone them without
semantic identities.
Leave direct eval to ordinary lowering; eval strings are not rewritten, so
conversion may change their implicit receiver or arguments. Eval in the owning
function still makes explicit arguments captures live.

Keep Refresh signature statements in the original control-flow environment.
Supply a local statement list for adjacent insertions; loop-header initializers
must remain expressions.
Initialize signatures where header, conditional, default, or custom-factory
component expressions are evaluated, retaining a separate signature per definition.
Parameter-default temporaries must be available before the function body starts.
Attach HOC results after their arguments evaluate without moving outer await/yield
across a function boundary.

## Identity during rewriting

Source spans carry mapping provenance. Multiple generated nodes can share a span,
and earlier rewrites can move nodes out of source order. Use `SymbolId` and
`ReferenceId` for renames, `NodeId` for planned mutations and temporary owners,
and AST ancestry for containment and scope boundaries. Source ranges cannot stand
in for these identities, even when they are unique in freshly parsed source.
Do not key transform plans, captures, caches, or mutation targets by spans, or
infer live AST traversal order from source ranges. These rules also apply to
native collectors outside this directory.

Node IDs belong to one semantic snapshot. Every rewrite that changes bindings
invalidates semantic plans built before it; rebuilding semantics can reassign IDs.
Consume plans against the tree they analyzed, retain identity when moving existing
nodes, and rebuild before analyzing new or cloned nodes. Parser-only or locally
constructed nodes may have default IDs: use stable arena identity or traversal
state when semantics are unavailable. Constant folding, for example, memoizes
failed evaluations by arena address because it also runs on parser-only trees.
Arena addresses belong to their allocated tree and cannot survive reparsing.

Reserve helper names before subsequent passes allocate names, and rebuild scope
information before planning more binding-sensitive work. Regressions for structural
bookkeeping should exercise coincident anchors and AST order that differs from
source order, in addition to ordinary parsed inputs.

### Location-based boundaries

`object_spread::JsxOrigins` deliberately classifies source origins across Oxc's
replacement of JSX with calls; it does not select a unique live node. Immutable
visitor text edits and retained-index range queries likewise describe source
coordinates. Keep those coordinate contracts intact.
Spans also remain appropriate for source maps, diagnostics, and slicing immutable
source. Document deliberate origin classification when several generated nodes
can relate to one source construct; it must not select a unique live node.

React Compiler hoisting and capture collection use semantic node identity, AST
ancestry, and identifier traversal order. They retain spans only as source locations;
shared declaration/reference anchors must not suppress a capture.

The vendored Oxc TypeScript enum/namespace passes match redeclarations by the
declaration node IDs retained in Oxc scoping, including when the full node store
is disabled. TypeScript import erasure likewise removes the exact import-specifier
node through the vendored semantic crate, preserving merged runtime declarations.
Its `infer` syntax validation follows the actual conditional extends subtree by
arena identity while semantic IDs are still being assigned.

React Compiler's experimental derived-effect lint identifies setter
uses by owning function, instruction slot, and operand. Its use sets belong to one
immutable HIR snapshot; spans only locate diagnostics. Captured bindings transport
values into functions, while dependency evaluation owns both its array operands
and the loads that produce them.

## Completion and failure

For legacy decorators on class expressions (including member and parameter
decorators), validate input semantics before declining with pristine input.

An intentional compatibility boundary declines without returning partial code or mappings. Invalid input or configuration throws. A failed postcondition after rewriting is fatal: later passes must not continue with a tree that fails the rewrite's postconditions. The [runtime](../../js/runtime/README.md) turns declines into bailouts with the caller's original source.

## Helpers and optimization

Helpers use pinned Babel metadata to choose between runtime imports and generated inline fragments. The loader records the arena addresses of generated external helper objects. These boxed expressions retain their identity across the deferred async traversal and semantic rebuilds for block scoping or dead code elimination, which can reassign reference IDs. Loose-rest completion consumes runtime binding IDs in the original snapshot. Record runtime declarations and injected loader calls by arena address before later rebuilds. Protect helper globals with the live binding graph, including bindings hoisted by block scoping. Empty spans do not identify helpers. Preserve helper identity across passes so generated bindings cannot shadow helper references. Helper insertion follows hashbangs, directives, and safe generated declarations, and remains unmapped. Preamble membership uses arena identity and declaration structure. Generated executable statements such as disposal blocks can call helpers regardless of their source anchors and must follow helper initialization.

When Oxc emits an intrinsic read that would resolve to a local binding, reserve one root alias per intrinsic and use its bound references. Initialize aliases in the unmapped preamble after protecting their ambient names with the same machinery as helper globals. Unshadowed reads remain direct. This avoids an extra tree walk on the ordinary path.

When an embedded helper needs a global shadowed by a program binding, preserve the public export and the observable name of a function or class declaration. Restore a hoisted function's name before user statements execute. Keep a class's original inner name through static initialization and subsequent reassignments of the outer binding. With block scoping enabled, retain the class declaration and restore its name before static initializers can observe it. This preserves the temporal dead zone without introducing a new `let`. Script global properties still follow Babel's binding isolation behavior. A bare script `var` can start with an existing global value. Seed its isolated binding before user statements, excluding hoisted functions and bare `let` declarations identified by their binding patterns across lowering.

[Analysis consumers](../semantic/README.md#analysis-consumers) lists the requirements of each semantic build. Plan block scoping on the latest indexed tree and apply proven hoists and collision-free renames to its own graph before consuming it. Preserve reference IDs when resolution is unchanged. Flat destructuring can register generated temporaries and reads in the same graph. A braced loop can also insert a wrapper and move lexical bindings whose references stay in its body. Rebuild after unmodeled scope changes, read-only writes or other unsupported edits when another pass needs the graph. A direct loop-head guard can replace the affected references after the last indexed consumer. Keep complex guards before capture planning.

When helper protection must rename an identifier, preserve inferred function and class names through property initialization so references still follow later assignments. Expand shorthand assignment targets before renaming them so the original property key survives. Apply name inference to defaults in binding and assignment patterns too.

Direct eval in an escaping closure can capture loop bindings without explicit identifier references. Use the existing per-iteration environment when the header is visible from that closure. When a nested eval captures a loop header and the same region contains an ordinary direct eval, use fresh catch bindings for the iteration so the ordinary eval can still declare variables in its owning function. For classic loops, save writes after user finally blocks and restore them before the update. Separately captured body locals still require function extraction, which can change the scope of sloppy eval declarations. For collisions involving dynamic lookup, preserve the original spelling in catch bindings around the block, labelled loop or shared switch scope. Keep pattern defaults and computed keys in their original evaluation order.

The [helper generator](../../scripts/generate-inline-helpers.mjs) assigns separate bit positions to public Babel helpers and their transitive dependencies. It validates the pinned CommonJS forms, rejects cycles and lazy imports, and generates one factory per dependency in initialization order. Each mask currently fits in 64 bits. Widen the masks before adding a 65th entry to either set.

Within one native transform, Oxc and structural passes contribute inline requests to the same registry. This includes fallback for unavailable runtime helpers. Emit the union of their dependencies once, exporting only requested roots. Standalone implementations can bypass the registry when their dependencies do not overlap. Keep the cache local to this transform and initialize it before any adapter reads its exports. Reuse generated runtime bindings only when the loader is protected. Leave authored dependencies alone.

For operations with different semantics from Babel, define the local helper in [local-helpers.mjs](../../scripts/local-helpers.mjs) and run `pnpm codegen` to derive both output formats and global dependencies. Class and rest-parameter lowering count eligible sites before inserting a shared helper. Keep evaluation of user expressions, receiver-sensitive operations and `new.target` in their original scopes. Check both minified and compressed output on small modules before changing a threshold.

Optimization preserves value-versus-reference semantics, observable bindings, direct `eval`, and `with`. Candidate liveness follows observable roots, including through recursive function groups. Unused primitive-literal initializers can be removed; arbitrary calls, property reads, resource declarations, and destructuring remain conservative. Unreachable tails retain function/var instantiation and lexical TDZs, and false loops retain initializer execution and scope. Module context permits removal of unused script bindings without changing parsing semantics.

Use [alignment tests](../../test/alignment/README.md) for canonical Babel and Hermes comparisons and [compliance tests](../../test/README.md) for execution semantics.

## Preserving module strictness

[Output preparation](../output.rs) automatically materializes module strictness,
independently of selected phases. Native AST emitters call the shared policy
before optimization; text-edit output uses the existing input parse and places
the directive inside output-section factory wrappers. No additional parse pass
or consumer-scheduled phase is required.

Classification includes unadapted `.mjs` files, static imports/exports, TypeScript
`import = require()`, `import.meta`, and top-level `await`/`await using`, while
excluding nested awaits, dynamic imports, and CommonJS `export =`. TypeScript
namespace and ambient-module bodies contribute module declarations as in Babel;
internal import aliases alone do not. Language emitters also recognize synthesized
JSX imports. Flow follows Hermes' value
import/export classification, including value imports with only type specifiers;
`import type` and `export type` alone remain scripts even in `.mjs` files. The
adapted parser context governs module detection while the original filename is
retained for diagnostics and JSX metadata. Explicit directives and
sloppy scripts/CommonJS are preserved.

This is emission policy, independent of parser strictness assumptions and
`optimize.moduleContext`. Native output retains ESM semantics even where Expo's
alternate Babel CommonJS-transform mode deliberately suppresses its directive.

### Language normalization and maps

A pristine selection parse may supply the language pass with its arena and exact counts when the source, grammar and regular expression options match. Selection also checks a narrow syntax allowlist. A positive result skips the TypeScript traversal while preserving semantic validation, module strictness and mapping. Check modifiers as well as child nodes. A default on an identifier parameter still requires lowering.

The post-erasure check can also accept surviving imports and exports, simple arrows and control flow. Only apply that broader check after erasure, since the language pass owns import elision. Preserve the printed input when a synthesized strict directive and an authored directive can share the same origin.

When TypeScript erasure leaves a simple program with no remaining lowering work, finish code generation in the language allocator. Keep the first readable emission as the normalization boundary. Reuse its text for readable output. For compact output, verify that mapped token origins agree in order and translate them through the readable emission's coordinates. Compose both layers with the normal mapping budget. Keep the materialized path for generated module markers, nonempty name tables, source-sensitive syntax, comments or any unproven token correspondence. The function map still comes from the original input.

TypeScript and JavaScript validate exports and declaration merging differently.
Keep the printed JavaScript validation step for CommonJS inputs, export lists, repeated defaults
and merged declarations so diagnostics refer to the normalized source.
Likewise retain the boundary when printing can turn a numeric literal into
an identifier or expose a string expression as a possible directive.

The `semantic_trace` Cargo feature records inclusive stage times in nanoseconds. Language parsing, validation, transformation, strictness, rendering and map composition lie inside the prepass when applicable. Capture planning and application lie inside preflight. Projection, manifest compilation, binding queries, child prefetch and commit may nest inside broader operations. Compare stage counts and durations independently to avoid double counting.
