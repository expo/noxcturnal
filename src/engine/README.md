# Engine

See [analysis consumers](../semantic/README.md#analysis-consumers) for count reuse, resolution and node-index requirements across routing and retained sessions.

The engine manages native state while the [TypeScript runtime](../../js/runtime/README.md) schedules phases. It keeps source, parsed data, and map layers in Rust to avoid copying them across the boundary after every operation.

Native phases run through [preflight](../preflight/README.md); visitor changes go through the [edit commit](../edit/README.md). Both paths contribute to the same final source and composed map. An all-native pipeline can execute in one call.

A session retains the facts requested by the phase's visitor contracts. It supports queries and later traversals without requiring a separate native call to discover each node's context. Collection must remain opt-in.

A successful observation can leave allocation counts on the immutable parse owner. Subsequent observations, retained materialization and compatible native handoffs use those counts while building their own bindings. Syntax selection also records lexical declarations, non-simple parameters, synchronous iteration and patterns. Only the exact compatible parse can use those facts to skip inactive planners. Direct parses and incompatible handoffs use ordinary planning.

Initial collection completes before derived query indexes are built. Collectors
write node facts and traversal records directly, without invalidating empty
query caches for every node.

The input parse can serve selection and function-map collection before it is consumed by traversal or validation. Syntax selection also counts nodes, scopes, symbols, and references for semantic allocation, avoiding another counting traversal of the same immutable tree. Do not reuse consumed session or parsed-program handles.

Reuse indexes only when the source and requested facts still match. A no-edit phase can retain its index, while changes that invalidate bindings require new semantic analysis. Source-map failures remain fatal even when code generation succeeded.

Path-owned traversals select exact retained subtrees by node ID and tape interval.
The separate source-range routing API keeps its coordinate-filtering contract;
identical spans can include multiple nodes there. Nested traversal and
`subscribeWithin` must use the node-root route, including its own enter/exit events.

Child hydration selects roots from the routed tape using a source-independent
per-route demand plan compiled by TypeScript. Native selection uses retained node
and parent identities, never source spans, and skips scalar/comment payloads.
The first hydration fuses selection with child packing. Sessions with existing
child caches return root IDs so JavaScript can filter already hydrated parents.

Output assembly reads strictness intent from the already-owned input parse before
materialization consumes it. Visitor commits share the edit layer's output
assembler for strict directives, helpers, program preambles and epilogues, and
wrapper sections. Placement follows the edited body's syntax. Its map layers
become resident together only after every stage succeeds.

Retained constant queries use a node-to-value offset table only when requested.
A missing offset means the evaluator produced no value. Numeric values retain
their JavaScript number until the first text query, then reuse the formatted
spelling. The cache preserves negative zero and nonfinite values. Both the
syntax and semantic collectors share the same transport encoding.
