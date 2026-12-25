# Semantic facts

This directory derives node, scope, and reference facts from Oxc's semantic analysis. The [engine](../engine/README.md) retains the facts requested by visitor contracts and uses them to answer queries.

Binding and global reference lists share one session-owned link buffer, reserved
from the semantic reference count. Each list preserves traversal order without
allocating a separate vector. References keep their native node and scope IDs;
link offsets only connect storage entries within this immutable snapshot.

Constant evaluation may refuse a fold when it cannot reproduce JavaScript's value exactly, including cases involving lone surrogates or rounding of large numeric literals. Transport must preserve those values across the Rust/JavaScript boundary, including lone surrogates and negative zero.

Adding a visitor-visible fact requires agreement between semantic collection, the generated protocol field, and the visitor declaration. A field's existence in the schema does not mean it has a meaningful value on every node type.

Direct export ownership is collected from declaration names and binding patterns
into a node-ID map. Binding renames use that identity and semantic scope; source
ranges are attached when constructing text edits. Initializer expressions,
parameters, and local declarations do not become exports through source-range
containment. Coordinate-based queries for immutable input remain text operations.

Capture batches use traversal intervals derived from the semantic scope tree to
select enclosing requested functions. Source ranges remain response locations;
they do not determine capture ownership, nesting, or lookup order. Program-binding
filters apply before capture records are materialized.

Shorthand rename roles match the actual binding or assignment target by node ID.
A default initializer can share a property's source anchor without becoming its
target. Shorthand object properties inside defaults retain their own rename role.
Import/export token-sharing checks describe immutable source spelling, rather
than declaration ownership.

Subtree intervals are derived from the retained traversal tape and parent links,
including when some exit carriers are omitted. Neither node-ID numeric order nor
source coordinates determine ancestry. The interval cache belongs to this index.

## Analysis consumers

[Build](analysis.rs) selects validation, enum evaluation and node indexing. The call site owns diagnostics. The native test `builders_stay_in_the_analysis_module` checks direct and renamed imports outside this module. Independent test oracles and the helper formatter build their own graphs. Audit the pinned Oxc and React Compiler builders on upgrades.

| Reason                               | Required facts and refresh boundary                                                                                                                          | Cheaper path and regression coverage                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Validation, Fragment, Binding        | Early errors in the original parse or a contextual fragment                                                                                                  | Unchanged full traversal counts, small arena estimates, exact counting for large unmeasured inputs. See the syntax selection and early error tests in [parsed](../engine/parsed.rs).                                                                                                                                                                                                                                                   |
| Routed, Retained                     | Reference fields need resolution. Scope and semantic parent lookups need indexed nodes. Retained queries own an independent immutable index.                 | Syntax routes validate with counts from the walk. Scalar routes omit the table. The [routed tests](../engine/routed.rs) compare parent filters and index demand.                                                                                                                                                                                                                                                                       |
| Language, Input                      | Checked input, including TypeScript enum evaluation. Language stripping or compiler output can change the program and its environments.                      | Request nodes for active planners. Carry counts through compatible parse transfers. A selection walk can prove that the four native planners have no work on a plain script. Validate that script without building the index. See `counted_input_and_rewrites_do_not_recount_the_ast`.                                                                                                                                                 |
| LoopHeads, Arguments, Captures       | JSX cells, writes, nested captures and lexical arguments transport can add scopes or change reference resolution. Replan dependent loop extractions.         | Block-only bare iterable reads can defer until the final indexed consumer. Independent sibling extractions share a round. See `loop_guard_delays_only_direct_reads_without_captures` and `captured_loop_classifies_all_siblings`.                                                                                                                                                                                                      |
| Classes, Destructuring, BlockScoping | Rewritten functions, loop try/catch, parameter bindings and pattern temporaries can change declarations and ancestry.                                        | Use the last plan's graph. After parameter or iterator lowering, [pattern planning](../preflight/destructuring.rs) collects targets, ancestors and counts from live JavaScript syntax. Reuse [iterator](../preflight/for_of.rs) reservations when complete. TypeScript and JSX use indexed classification. See `mixed_plans_refresh_once_per_structural_edit`.                                                                         |
| Downstream, PostBlock                | Oxc needs fresh bindings after an unmodeled edit. Newly emitted lexical declarations, including enums and resource management, require an indexed post-pass. | [Block scoping](../preflight/block_scoping.rs) applies checked moves and renames immediately on the issuing graph. Flat pattern edits register fresh declarations and reads, including the wrapper scope of braced var loops. Defaults, nested patterns and read-only writes still invalidate the graph. See `flat_pattern_edits_avoid_downstream_reanalysis`. See the independent graph comparison under shared and reversed anchors. |
| Dce                                  | Folding or transformed output can invalidate dependency edges.                                                                                               | Use validation or fresh post-block scoping through folds that preserve references and scopes. DCE detaches unreferenced primitive roots from lookup. The surviving-ID view still requires checking live declarations for merged bindings and removed dependencies. See `fold_reuses_validation_until_a_binding_edit` and `native_only_dce_keeps_current_bindings_and_rebuilds_after_real_edits`.                                       |
| HelperProtection, Recovery           | Helper collisions require reliable live binding IDs. Failed DCE may already have changed ID cells.                                                           | Reserve generated names in an orphan scope. Preserve runtime helper ownership by arena identity across rebuilds. See `helper_protection_reuses_dce_ids_for_surviving_bindings` and the forced-rebuild suites.                                                                                                                                                                                                                          |

[Analysis](analysis.rs) records the graph generation separately from the syntax revision. A successful build supplies complete bindings. A verified edit preserves that capability, a removal can restrict it to surviving IDs, and a structural edit invalidates it. A terminal block plan may explicitly decline graph maintenance if no consumer remains. That shortcut only applies to the transformer handoff. Later requests for complete bindings or surviving IDs must refresh an unmaintained graph. Delayed loop-head plans check both generation and revision. A capacity hint never satisfies a binding request.

One semantic build assigns one generation of IDs. Keep a plan with the semantic value that issued it and consume that value before mutation. [Graph edits](edit.rs) preserve only binding resolution. Every node or ancestor query after a structural edit needs a new traversal. Do not carry raw IDs into a separately analyzed region. Dynamic binding isolation, redeclarations and unsupported mutations take the full refresh path. A new temporary in a live function requires proof of all declaration and use sites. A synthetic helper reservation cannot stand in for a live declaration.

Capacity is independent of validity. Only an unchanged syntax walk can provide exact counts. After edits, previous sizes supply growable estimates. Oxc bypasses its excess-capacity setting with supplied stats, so the shared builder applies headroom explicitly. Enable the `semantic_trace` Cargo feature for per-build reasons, products, counting walks, requested and actual sizes and elapsed nanoseconds. The feature also reports selection, routing, index construction, projection and preflight timings. Operation timings include nested stages. Use a serialized test run to attribute individual events. Default builds do no trace I/O.

For a new consumer, declare its required products in the builder, describe its preservation or invalidation here, and test both the no-work path and a real edit. Check equivalent routed, retained and transferred inputs. Use `pnpm benchmark js/__benchmarks__/semantic-reuse.bench.ts` after a release build. Set `NOXCTURNAL_BENCH_BASELINE` to an absolute native addon path for output comparisons.

### Native planning and the compiler boundary

For plain JavaScript, block scoping, parameter lowering, destructuring and synchronous iteration can finish entirely in preflight. The compiler runs for other selected passes, TypeScript, JSX and forced-rebuild comparisons. Its output normally supplies surviving IDs for emission. DCE needs full resolution and reverse edges. When no compiler is needed, DCE can use the current graph or the latest post-block build. A dependency-changing fold invalidates it.

The counted walk after iterator expansion can also collect live pattern targets and verify simple parameters. A later pattern rewrite invalidates that syntax proof and requires checking the resulting parameters again. Sibling captures and directly nested synchronous for, for-in and for-of loops with simple lexical headers can share a round. Other direct statements in a block move with their siblings in original order. Reserve names in breadth-first order, then move each outer body before lowering its children. Hoisted variables, exits, suspension, dynamic lookup, intervening branches and captured header expressions retain separate rounds. See `straight_nested_captures_share_one_round` and `nested_capture_batches_preserve_header_and_body_dependencies`.

### Incremental edits and fallbacks

[The editor](edit.rs) updates both directions of each new reference and writes the binding and reference cells used by Oxc. It does not construct an index for generated declarations. [Pattern planning](../preflight/destructuring.rs) checks the batch before mutation. The original initializer stays in its scope. A flat object's properties or a flat array's elements and rest binding use one fresh temporary. Generated tails contain only reads. A braced `var` loop can insert an empty lexical scope and reparent the existing body intact. Lexical loop bindings, unbraced bodies, computed keys, direct eval and dynamic lookup take the conservative path. Compare `generated_bindings_and_block_parents_match_reanalysis` with `unsupported_patterns_reject_the_whole_graph_edit`.

The test oracle keeps each declaration of a merged symbol and identifies scopes and occurrences in lexical traversal order, independently of ID allocation order. It checks parents, lookup, spelling, flags, resolved reverse edges and unresolved names before comparing with a separate build. Retained visitor indexes always come from an immutable complete analysis. Detached DCE symbols remain in Oxc's append-only storage and continue to reserve names.

### Vendor boundary

On Oxc upgrades, audit [the transformer compiler adapter](../../vendor/oxc_transformer/src/lib.rs) and [outlined function compilation](../../vendor/oxc_react_compiler/src/react_compiler/entrypoint/program.rs). The adapter builds an indexed input for React Compiler and refreshes successful output with enum evaluation. It requests output nodes when dependency references need matching. The compiler builds a separate program for each queued batch of outlined functions. These vendor-owned analyses are outside the first-party counters and cannot reuse IDs from the caller. No region splice is assumed.
