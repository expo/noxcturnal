# noxcturnal

## 0.2.5

### Patch Changes

- Preserve function length when lowering destructured parameters, including object rest, so libraries can recognize two-argument comparators. Read these inputs directly from named parameters to avoid unnecessary `arguments` lookups, by [@kitten](https://github.com/kitten) (See [#142](https://github.com/expo/noxcturnal/pull/142))
- Use the caller's arguments for defaults and rest parameters on arrows that retain lexical `super`, including calls to a parent constructor, by [@kitten](https://github.com/kitten) (See [#142](https://github.com/expo/noxcturnal/pull/142))
- Reduce repeated parsing and semantic analysis for simple TypeScript output, nested captured loops and flat destructuring. Preserve async iteration inside captured loop bodies, by [@kitten](https://github.com/kitten) (See [#144](https://github.com/expo/noxcturnal/pull/144))
- Preserve `ReferenceError` when a parameter default reads a later binding before it has been initialized, including when block scoping runs in a separate phase, by [@kitten](https://github.com/kitten) (See [#142](https://github.com/expo/noxcturnal/pull/142))
- Honor JSX directives and `@refresh reset` across TypeScript and legacy decorator lowering, including when output comments are disabled, by [@kitten](https://github.com/kitten) (See [#140](https://github.com/expo/noxcturnal/pull/140))
- Reduce memory usage for plugins that query constant values by storing only available constants and formatting numbers on demand, by [@kitten](https://github.com/kitten) (See [#143](https://github.com/expo/noxcturnal/pull/143))
- Speed up native transforms by reusing semantic analysis across passes and updating bindings incrementally. Skip the compiler when native transforms can handle the entire JavaScript input, by [@kitten](https://github.com/kitten) (See [#143](https://github.com/expo/noxcturnal/pull/143))
- Reuse nested identifier visitor plans across changing name lists and decode repeated read-only projections once per compatible session, by [@kitten](https://github.com/kitten) (See [#144](https://github.com/expo/noxcturnal/pull/144))

## 0.2.4

### Patch Changes

- ⚠️ Fix generated Babel helper calls that could reference an undefined `babelHelpers` global or use the wrong argument after block scoping or dead code elimination. Preserve user-defined bindings when async functions, JSX, and other transforms inject helpers or `require` calls in the same phase, by [@kitten](https://github.com/kitten) (See [#136](https://github.com/expo/noxcturnal/pull/136))
- Keep local bindings from capturing generated reads of built-ins during exponentiation, regular expression, private class member and TypeScript enum lowering. Preserve the initial values of script globals and the initialization timing of class declarations when isolating generated code. Fix captured loop initializers with direct eval and preserve anonymous class names and dynamic lookups in lowered switches, by [@kitten](https://github.com/kitten) (See [#138](https://github.com/expo/noxcturnal/pull/138))
- Reduce generated JavaScript size by sharing repeated class and rest-parameter operations and emitting only the inline Babel helpers each file needs. Preserve the constructor prototype for classes that extend `null`. Fix helper name collisions, respect the requested dependency format for `for...of`, and prevent a native abort when lowering static blocks with anonymous field initializers, by [@kitten](https://github.com/kitten) (See [#135](https://github.com/expo/noxcturnal/pull/135))

## 0.2.3

### Patch Changes

- ⚠️ Fix a native abort when block scoping and class static block lowering both run on a static block that writes to a `const` binding, a private method, or a getter-only private accessor. The write still throws a `TypeError` at runtime, by [@gabrieldonadel](https://github.com/gabrieldonadel) (See [#133](https://github.com/expo/noxcturnal/pull/133))

## 0.2.2

### Patch Changes

- Accept dotfile and extensionless diagnostic filenames with explicit parser overrides. Restrict syntax-extension replacement to the basename so dotted directories and Windows paths remain intact, while preserving original diagnostic locations.
  Keep explicit TypeScript parsing from accidentally selecting declaration-file syntax for ambiguous diagnostic filenames, by [@kitten](https://github.com/kitten) (See [#131](https://github.com/expo/noxcturnal/pull/131))

## 0.2.1

### Patch Changes

- Reuse a read-only scalar observer's parse in an immediately following native phase when source text and parser settings match. Transfer ownership without retaining semantic indexes, and reparse normally after incompatible language prepasses or parser options, by [@kitten](https://github.com/kitten) (See [#127](https://github.com/expo/noxcturnal/pull/127))
- Avoid retaining a node index for scalar semantic visitor fields and predicates when no indexed capabilities or later-phase reuse require it. Preserve scope-aware matching, original diagnostic locations, and source/function maps using the existing transient semantic routing path, by [@kitten](https://github.com/kitten) (See [#126](https://github.com/expo/noxcturnal/pull/126))

## 0.2.0

### Minor Changes

- Add opt-in atomic declarator removal with native identity validation, comment and punctuation ownership, and syntax-safe cleanup of statement, export, and loop declarations, by [@kitten](https://github.com/kitten) (See [#113](https://github.com/expo/noxcturnal/pull/113))
- Install extracted class methods and accessors through scalar and bulk owner operations, preserving private brands, computed keys, duplicate slots, callable metadata and initialization order, by [@kitten](https://github.com/kitten) (See [#118](https://github.com/expo/noxcturnal/pull/118))
- Query the bindings declared by a structural node using declarationId, with native pattern ownership, stable binding order and reference filtering. Invalid IDs and declaration wrappers are rejected explicitly, by [@kitten](https://github.com/kitten) (See [#108](https://github.com/expo/noxcturnal/pull/108))
- Expose syntactic `declare` modifiers on JavaScript and TypeScript declarations, the parenthesized expression child, and namespace or external-module identifier children. Plugins can inspect these constructs without reading source text, by [@kitten](https://github.com/kitten) (See [#105](https://github.com/expo/noxcturnal/pull/105))
- Declare retained inspection fields by route and enforce each plugin's permissions for inspection and snapshots, including cached nodes and identity-only reads, by [@kitten](https://github.com/kitten) (See [#109](https://github.com/expo/noxcturnal/pull/109))
- Add explicit child-route filtering with { filter: true }, preserving complete structural children and source-compatible deprecated overloads when options are omitted. Returned child paths retain their own nested contracts and ancestor permissions, by [@kitten](https://github.com/kitten) (See [#103](https://github.com/expo/noxcturnal/pull/103))
- Add native snapshot function extraction plans with explicit capture transport and atomic hoist placement, by [@kitten](https://github.com/kitten) (See [#115](https://github.com/expo/noxcturnal/pull/115))
- Add injectedDependencies to choose import or require syntax for generated helpers, automatic JSX runtimes, and React Compiler dependencies while preserving authored module declarations, by [@kitten](https://github.com/kitten) (See [#101](https://github.com/expo/noxcturnal/pull/101))
- Add opt-in isolated expression-copy recipes with identity-based substitutions and renames, immutable source snapshots, comment ownership and phase-safe opaque targets, by [@kitten](https://github.com/kitten) (See [#112](https://github.com/expo/noxcturnal/pull/112))
- Preserve lexical receivers, arguments, new.target, private names, super references, optional chains and contextual names when extracting functions through live environments, by [@kitten](https://github.com/kitten) (See [#117](https://github.com/expo/noxcturnal/pull/117))
- Add live capture environments that preserve callable signatures, defaults, arguments, recursion and capture writes, by [@kitten](https://github.com/kitten) (See [#116](https://github.com/expo/noxcturnal/pull/116))
- Install and normalize extracted object methods while preserving home objects, prototype setters, property spreads, evaluated keys and descriptor order, by [@kitten](https://github.com/kitten) (See [#119](https://github.com/expo/noxcturnal/pull/119))
- Add extracted.methodValueReplacement(value) for hoisting ordinary object methods to arbitrary references while preserving computed-key evaluation, same-phase edits, and own-property semantics for **proto**, by [@kitten](https://github.com/kitten) (See [#125](https://github.com/expo/noxcturnal/pull/125))
- Add context.sourceFragment for validated UTF-16 source slices and phase-owned binding.reference code that follows deferred same-phase renames while preserving canonical binding identity, by [@kitten](https://github.com/kitten) (See [#111](https://github.com/expo/noxcturnal/pull/111))
- Expose binding declarations, semantic spaces, effective import kinds and ambient status with accurate declaration-owner paths, including scope-only visitors and TypeScript type-only import-equals declarations, by [@kitten](https://github.com/kitten) (See [#107](https://github.com/expo/noxcturnal/pull/107))
- Export shared NodePathView and ScopedNodePath types for helpers accepting capability-narrowed visitor paths.
  Resolve child-contract roles through concrete node types so specialized and heterogeneous routes retain their supported roles, by [@kitten](https://github.com/kitten) (See [#102](https://github.com/expo/noxcturnal/pull/102))
- Preserve identifier versus string syntax for export names. Add `code.moduleExportName`, `isIdentifierName`, and context-aware `isBindingIdentifier` helpers so plugins can generate names without source parsing or handwritten reserved-word tables, by [@kitten](https://github.com/kitten) (See [#106](https://github.com/expo/noxcturnal/pull/106))
- Allow child contracts to unwrap parentheses before filtering while preserving the inner node's identity, ancestry, and nested permissions. Cache transparent projections and reject ambiguous fallback contracts, by [@kitten](https://github.com/kitten) (See [#110](https://github.com/expo/noxcturnal/pull/110))

### Patch Changes

- Restore complete declared ancestry after an earlier read-only phase cached a node projection without parent links, by [@kitten](https://github.com/kitten) (See [#121](https://github.com/expo/noxcturnal/pull/121))
- Make extraction-plan rejection fields describe their complete emission mode: closure transport includes shared snapshot restrictions, and no-transport emission reports when captures require a closure, by [@kitten](https://github.com/kitten) (See [#123](https://github.com/expo/noxcturnal/pull/123))
- Avoid redundant strict IIFEs when extracted code is committed into an output body already guaranteed strict. Preserve strict wrappers in standalone text snapshots and when extracting strict functions into sloppy programs, by [@kitten](https://github.com/kitten) (See [#122](https://github.com/expo/noxcturnal/pull/122))
- Recognize parenthesized direct `eval` calls in semantic scope flags while keeping optional and sequence calls indirect, by [@kitten](https://github.com/kitten) (See [#100](https://github.com/expo/noxcturnal/pull/100))
- Preserve shorthand `__proto__` as an own data property when renaming its binding, by [@kitten](https://github.com/kitten) (See [#99](https://github.com/expo/noxcturnal/pull/99))

## 0.1.14

### Patch Changes

- Improve dead-code elimination for unreachable branches, recursive functions, and unused declarations, by [@kitten](https://github.com/kitten) (See [#96](https://github.com/expo/noxcturnal/pull/96))

## 0.1.13

### Patch Changes

- Compose strict directives, helpers, and program preambles and epilogues against the edited body so whole-program and prologue replacements do not consume their insertion anchors. Preserve wrapper scope, safe statement boundaries, deduplication, and source-map provenance while keeping positional edit conflicts fatal, by [@kitten](https://github.com/kitten) (See [#94](https://github.com/expo/noxcturnal/pull/94))

## 0.1.12

### Patch Changes

- Automatically preserve module strictness in emitted output, independently of selected transforms or plugins, including empty and visitor-only pipelines. Retain explicit directives and sloppy script/CommonJS behavior, with native handling for TypeScript and Flow module syntax, by [@kitten](https://github.com/kitten) (See [#92](https://github.com/expo/noxcturnal/pull/92))

## 0.1.11

### Patch Changes

- Avoid file-wide live arguments capture and repeated Refresh body scans. Skip irrelevant capture analysis, reuse generated capture templates, and omit unused capture callbacks, by [@kitten](https://github.com/kitten) (See [#88](https://github.com/expo/noxcturnal/pull/88))
- Keep captured-loop helpers inside braceless enclosing loops and conditionals, preserving outer bindings and labeled control flow, by [@kitten](https://github.com/kitten) (See [#88](https://github.com/expo/noxcturnal/pull/88))
- Hydrate retained child graphs in one native batch and keep packed child edges in JavaScript, reducing indices and allocations for structural visitor access, by [@kitten](https://github.com/kitten) (See [#82](https://github.com/expo/noxcturnal/pull/82))
- Share compiled child-demand plans across files and select and hydrate child roots natively, avoiding temporary JavaScript event replay during prefetch, by [@kitten](https://github.com/kitten) (See [#86](https://github.com/expo/noxcturnal/pull/86))
- Add composable native visitor selectors for field predicates and immediate parent/child relationships, including indexed list children. Existing route-name visitors remain supported. Match conditions filter delivery before callback payloads and child prefetch without granting data access, by [@kitten](https://github.com/kitten) (See [#90](https://github.com/expo/noxcturnal/pull/90))
- Return a pristine compatibility bailout for unsupported decorated class expressions instead of reporting successful output with decorators left in JavaScript. Invalid input still throws, by [@kitten](https://github.com/kitten) (See [#88](https://github.com/expo/noxcturnal/pull/88))
- Terminate lowered Flow enum declarations so following statements cannot merge with their runtime initializer, by [@kitten](https://github.com/kitten) (See [#88](https://github.com/expo/noxcturnal/pull/88))
- Preserve lexical arguments placement and live binding reads and writes in parameter, object-rest parameter, and async arrow lowering, by [@kitten](https://github.com/kitten) (See [#88](https://github.com/expo/noxcturnal/pull/88))
- Reduce native materialization work by reusing syntax-selection AST counts, resolving child roles only when requested, skipping initial cache invalidation, and collecting binding references in shared storage, by [@kitten](https://github.com/kitten) (See [#81](https://github.com/expo/noxcturnal/pull/81))
- Recognize parenthesized static callee roots in `calleePath` and `calleeGlobal` fields and predicates, consistent with static member paths. Child selectors continue to follow immediate AST relationships, by [@kitten](https://github.com/kitten) (See [#91](https://github.com/expo/noxcturnal/pull/91))
- Compile phase permissions, plugin order, and artifact requirements once, and lazily bind visitor handlers while sharing runtime helpers across files, by [@kitten](https://github.com/kitten) (See [#84](https://github.com/expo/noxcturnal/pull/84))
- Evaluate custom React Refresh factories at component creation and keep generated HOC temporaries inside parameter defaults, preserving local factory bindings and independent signatures across calls, by [@kitten](https://github.com/kitten) (See [#89](https://github.com/expo/noxcturnal/pull/89))
- Keep React Refresh signatures inside single control-flow bodies and attach signatures in for initializers without native insertion failures or changing inferred function names, by [@kitten](https://github.com/kitten) (See [#88](https://github.com/expo/noxcturnal/pull/88))
- Remove obsolete event-driven child-cache seeding now that child hydration uses native packed graphs exclusively, by [@kitten](https://github.com/kitten) (See [#87](https://github.com/expo/noxcturnal/pull/87))
- Reuse route-handler scratch state across synchronous transforms, while isolating reentrant transforms and clearing per-file bindings on every exit, by [@kitten](https://github.com/kitten) (See [#85](https://github.com/expo/noxcturnal/pull/85))
- Reduce scope and binding lookup allocations by sharing immutable facts, compacting visibility and ownership transport, and avoiding reference hydration for presence checks, by [@kitten](https://github.com/kitten) (See [#83](https://github.com/expo/noxcturnal/pull/83))
- Reuse compiled native routing manifests across files for immutable prepared plans while preserving fresh validation of raw buffers and independent session lifetimes, by [@kitten](https://github.com/kitten) (See [#79](https://github.com/expo/noxcturnal/pull/79))
- Reduce source-map rendering work at edit commits and when mapping relocated source fragments, preserving map-only changes and Unicode positions, by [@kitten](https://github.com/kitten) (See [#77](https://github.com/expo/noxcturnal/pull/77))
- Reduce visitor replay allocations with sparse node caches, depth-bounded exit tracking, shared nested replay state, and leaner retained event packing, by [@kitten](https://github.com/kitten) (See [#78](https://github.com/expo/noxcturnal/pull/78))

## 0.1.10

### Patch Changes

- ⚠️ Fix legacy class default exports and preserve bindings, captures, temporary owners, and helper initialization when native transforms reuse source locations, by [@kitten](https://github.com/kitten) (See [#70](https://github.com/expo/noxcturnal/pull/70))
- Preserve merged TypeScript declarations and validate infer types and resource redeclarations using AST ownership instead of source locations, by [@kitten](https://github.com/kitten) (See [#71](https://github.com/expo/noxcturnal/pull/71))
- ⚠️ Fix React Compiler hoisting, JSX binding resolution, and derived-effect validation for nodes that share source locations, by [@kitten](https://github.com/kitten) (See [#73](https://github.com/expo/noxcturnal/pull/73))
- Preserve export ownership, capture queries, shorthand renames, and member facts for nodes that share source locations, by [@kitten](https://github.com/kitten) (See [#74](https://github.com/expo/noxcturnal/pull/74))
- Keep path.skip(), path.traverse(), and subscribeWithin() within their owning AST subtrees when source locations coincide, without retaining an index for skip-only visitors, by [@kitten](https://github.com/kitten) (See [#75](https://github.com/expo/noxcturnal/pull/75))

## 0.1.9

### Patch Changes

- ⚠️ Fix named capture group lowering rejecting valid regular expressions containing numeric backreferences or legacy octal escapes in strict mode, by [@kitten](https://github.com/kitten) (See [#67](https://github.com/expo/noxcturnal/pull/67))

## 0.1.8

### Patch Changes

- Remove the unused `TransformOptions.preflight` option. Native configuration belongs on `PipelinePhase.native`, by [@kitten](https://github.com/kitten) (See [#65](https://github.com/expo/noxcturnal/pull/65))

## 0.1.7

### Patch Changes

- Include filenames, source locations, and Babel-style code frames in native transform errors. Trace error locations through earlier transform phases so Metro can identify the input file and line.
  Resolve diagnostic filenames against the new `projectRoot` transform option, defaulting to the current working directory, by [@kitten](https://github.com/kitten) (See [#60](https://github.com/expo/noxcturnal/pull/60))
- Expose the original caller filename consistently to plugin hooks and visitors, preserving its extension and relative form when parser overrides or adapters select a different input dialect, by [@kitten](https://github.com/kitten) (See [#61](https://github.com/expo/noxcturnal/pull/61))

## 0.1.6

### Patch Changes

- Differentiate output and input `jsx` settings, forcing `.ts` to not enable input JSX grammar, which would otherwise interpret it as `.tsx`, by [@kitten](https://github.com/kitten) (See [#58](https://github.com/expo/noxcturnal/pull/58))

## 0.1.5

### Patch Changes

- Add licence file, by [@kitten](https://github.com/kitten) (See [`6744c9e`](https://github.com/expo/noxcturnal/commit/6744c9efaec6a675714f411a23f1c9721da2fc84))

## 0.1.4

### Patch Changes

- Remove unreachable `var` initializers when folding constant `if` conditions while preserving hoisted bindings. This prevents dependencies referenced only by unreachable initializers from being retained after block-scoping transforms, including when lowering and optimization run in the same phase, by [@kitten](https://github.com/kitten) (See [#54](https://github.com/expo/noxcturnal/pull/54))

## 0.1.3

### Patch Changes

- Improve nested traversal performance by bounding scans to the requested source range instead of scanning the entire file for every query. Use compact, linear-time indexes to reduce setup cost and memory while preserving visitor order, enter/exit events, ancestor hydration, and dynamic subscriptions, by [@kitten](https://github.com/kitten) (See [#41](https://github.com/expo/noxcturnal/pull/41))
- Include only referenced strings in retained child, inspection, and node-query responses. Sparse and empty requests no longer copy the full session string dictionary, while preserving scalar values and Unicode transport, by [@kitten](https://github.com/kitten) (See [#44](https://github.com/expo/noxcturnal/pull/44))
- Preserve syntax error classification for native parse failures across JavaScript realms, including Jest and VM contexts. Invalid input now throws `TransformSyntaxError` with its error code, location, filename, and code frame in these environments, by [@kitten](https://github.com/kitten) (See [#39](https://github.com/expo/noxcturnal/pull/39))
- Add `contract.syntax.anyOf` so plugins can require actual syntax before retaining native data or hydrating children. Share the input parse with active visitors, recheck applicability after source changes, and skip child hydration for plugins rejected during analysis, by [@kitten](https://github.com/kitten) (See [#47](https://github.com/expo/noxcturnal/pull/47))
- Improve function-map generation performance by interning frame names and reusing integer IDs at mapping boundaries. Infer callee names directly from the AST so anonymous IIFE bodies cannot become names, and correctly handle parentheses, comments, and escaped string member keys, by [@kitten](https://github.com/kitten) (See [#42](https://github.com/expo/noxcturnal/pull/42))
- Index retained nodes by type and calls by callee on demand, and batch multi-callee queries into one native request. Repeated selective queries avoid scanning unrelated records while preserving result order and call filters, by [@kitten](https://github.com/kitten) (See [#49](https://github.com/expo/noxcturnal/pull/49))
- Generate unique names directly from retained native identifier indexes, avoiding an extra parse, source copy, or module-wide inventory build. Cache suffix searches for repeated hints while preserving collision checks, generated name sequences, and standalone lazy parsing, by [@kitten](https://github.com/kitten) (See [#48](https://github.com/expo/noxcturnal/pull/48))
- Update the embedded Hermes parser and expand native Flow support, including readonly properties, variance, async components, and records. Preserve detailed Flow fallback diagnostics, by [@kitten](https://github.com/kitten) (See [#37](https://github.com/expo/noxcturnal/pull/37))
- Add `optimize.moduleContext` to remove unused top-level functions in module pipelines without changing parser semantics, by [@kitten](https://github.com/kitten) (See [#40](https://github.com/expo/noxcturnal/pull/40))
- Reuse the input parse when generating function maps instead of parsing the same source again. Collect maps before visitor edits and native language lowering, preserve original input coordinates across later phases, and skip collection when function maps are disabled, by [@kitten](https://github.com/kitten) (See [#52](https://github.com/expo/noxcturnal/pull/52))
- Avoid allocating duplicate strings when replaying retained visitor routes. Reuse existing dictionary entries for repeated field values, ancestor data, and comments while preserving string IDs and visitor output, by [@kitten](https://github.com/kitten) (See [#51](https://github.com/expo/noxcturnal/pull/51))
- Reuse retained indexes across compatible phases that emit no edits, even when those phases are allowed to edit. Bound lookahead by phase count and the protocol route limit while retaining the fields, children, ancestry, scope, and query capabilities needed by later phases, by [@kitten](https://github.com/kitten) (See [#46](https://github.com/expo/noxcturnal/pull/46))
- Fetch child data in batches for nodes matched by visitors instead of fetching it for every node of the same type. Follow declared child roles and required ancestors, including during nested traversal, and preserve caching for parents with no children, by [@kitten](https://github.com/kitten) (See [#43](https://github.com/expo/noxcturnal/pull/43))
- Fetch binding details only for requested names instead of loading every binding in each scope. Batch uncached lookups into one native request and reuse cached results while preserving shadowing and read/write information, by [@kitten](https://github.com/kitten) (See [#50](https://github.com/expo/noxcturnal/pull/50))
- Upgrade the Oxc parser, semantic analysis, code generator, transformer, and vendored React Compiler. Fix string enum mappings and coercion, private optional-chain receivers, resource disposal in catch/finally and classic for loops, and several React Compiler miscompilations. Preserve source-change memo cache resets and visitor contracts while adopting the newer AST, by [@kitten](https://github.com/kitten) (See [#53](https://github.com/expo/noxcturnal/pull/53))

## 0.1.2

### Patch Changes

- ⚠️ Fix async lowering to preserve transform selection, for-await labels, method parameter rejection timing and bindings, strictness, lexical captures, and super references. Iterator-result validation now follows generated bindings instead of source-name prefixes. Pin these repairs in a repository-owned Oxc transformer patch, by [@kitten](https://github.com/kitten) (See [#23](https://github.com/expo/noxcturnal/pull/23))
- Preserve logical-assignment receivers across private getter effects and regexp allocations. Allocate private temporaries without capturing external bindings, and finish selected nullish lowering in the same phase as private logical assignment, by [@kitten](https://github.com/kitten) (See [#20](https://github.com/expo/noxcturnal/pull/20))
- Preserve React Compiler diagnostic thresholds and continue later transforms exactly once, retaining helpers and Refresh registrations. Honor escaped directive boundaries and source-file memo-cache invalidation. Fix Refresh signatures for generated nodes and lexical blocks, reset comments, and complete configured callback paths, by [@kitten](https://github.com/kitten) (See [#27](https://github.com/expo/noxcturnal/pull/27))
- Remove the optional `maxNativeMemoryBytes` and `maxFollowUpBatches` transform settings and their session enforcement. Native sessions continue to close at phase and transform lifecycle boundaries, by [@kitten](https://github.com/kitten) (See [#10](https://github.com/expo/noxcturnal/pull/10))
- Preserve optional-chain method receivers across mutation, keep parameter temporaries local to each invocation, and honor grouped delete/call references and mandatory operations. Calling the result of an optional call no longer supplies an unrelated receiver, by [@kitten](https://github.com/kitten) (See [#21](https://github.com/expo/noxcturnal/pull/21))
- Repair public scope rename, UID allocation, scope ownership, and declaration insertion. Generated names account for decoded identifier escapes, valid Unicode rename targets are accepted, and every declaration and reference in a binding is renamed without rewriting property keys or module interfaces. Owned scopes stay distinct from containing scopes, scope parents come from the scope parent table, and global binding references include their semantic flags. Scope insertion uses retained scope coordinates instead of optional body fields, wraps concise arrows and unbraced loop bodies once, and keeps class and switch insertions on a statement list that can actually host them, by [@kitten](https://github.com/kitten) (See [#31](https://github.com/expo/noxcturnal/pull/31))
- ⚠️ Fix class lowering to preserve private identities, initialization and lexical environments, computed keys, optional calls, and strict super references across assignments and suspension. Correct TypeScript parameter-property initialization after conditional or try-wrapped super calls, by [@kitten](https://github.com/kitten) (See [#17](https://github.com/expo/noxcturnal/pull/17))
- Validate invalid input consistently across native, visitor, optimization, and empty pipelines, reporting typed syntax errors with source locations. Preserve pristine bailouts for unsupported mutable namespace exports and the documented Flow and escaped-regexp-name parser boundaries.
  Align filename/declaration classification, leading Flow comment recognition, adapter output grammar, missing selected-adapter errors, and read-only source hints. Fragment factories now enforce one complete expression and reject self-contained early errors while allowing unresolved enclosing bindings.
  Scope-free and empty pipelines now perform lightweight early-error validation without retaining an AST-node index; this adds validation work to routes that previously accepted invalid source, by [@kitten](https://github.com/kitten) (See [#28](https://github.com/expo/noxcturnal/pull/28))
- Preserve labeled exits and static-block environments when extracting captured loops. Avoid decoding external generator return values as internal loop records, reserve external names during block-scoping lowering, and resolve private writes in the correct class environment, by [@kitten](https://github.com/kitten) (See [#5](https://github.com/expo/noxcturnal/pull/5))
- Preserve numeric fragment values, including negative zero and nonfinite numbers, and keep every part of a composite template. Editor replacements follow global and sticky regular expressions, advance a Unicode empty match by a code point, and expand an empty named-capture token. A leading line comment that would split return, throw, or yield from its operand is inserted as a block comment; a line comment stays a line comment only when the operand already begins a line. Program insertion keeps a directive or unterminated statement from attaching to the new statement, adding an empty statement when that is what preserves the split. Raw editor text is still inserted unchanged. Invalid edit offsets are rejected before encoding, and each edit string is encoded on its own so surrogate halves cannot merge across entries, by [@kitten](https://github.com/kitten) (See [#32](https://github.com/expo/noxcturnal/pull/32))
- Lower for-of loops with Babel's standard createForOfIteratorHelper in inline and runtime modes. Preserve complete label chains and collision-free generated bindings while removing custom iterator dispatch, validation, and Symbol-binding rewrites. Adopt Babel's iterator lookup and cleanup semantics; inline helpers bail out with pristine input when root bindings shadow required globals, by [@kitten](https://github.com/kitten) (See [#6](https://github.com/expo/noxcturnal/pull/6))
- ⚠️ Fix legacy decorator ordering and accessor parameter metadata, and lower decorators on rest parameters. Keep private member expressions in their declaring class while preserving class replacement and constructor decoration. Generate valid, collision-free auto-accessor backing fields and retain the original static storage across class replacement and repeated class evaluations, by [@kitten](https://github.com/kitten) (See [#22](https://github.com/expo/noxcturnal/pull/22))
- ⚠️ Fix block-scoping transforms hanging on function-local bindings in loop headers and iterables.
  Preserve captured loop bindings across initializers, conditions, updates, and `finally` blocks, including `const` assignment errors, function-scoped `var` declarations, and enclosing `arguments` references in generators. Avoid unnecessary loop helpers and retain safe iteration-local declarations to preserve generated-code performance, by [@kitten](https://github.com/kitten) (See [#3](https://github.com/expo/noxcturnal/pull/3))
- `path.matchesPattern()` returns false for nodes that are not a static or computed member chain. That includes a `super()` callee, a spread argument, and an identifier reached through a `memberPath` declaration such as an `Expression` callee. Identifiers still require a declared `name` to match their own name, and static or computed members still require a declared `memberPath`. Calling it without the declaration that applies to that node throws, by [@kitten](https://github.com/kitten) (See [#36](https://github.com/expo/noxcturnal/pull/36))
- Preserve plugin cleanup failures and clean every prepared state once, including unsupported-input bailouts. Keep editor and metadata ownership separate for same-name plugin definitions, store special metadata keys as own properties, and compare keyed intents against their registration source and phase occurrence. Reject duplicate plugin definitions within one phase before lifecycle hooks run; reuse across phases remains supported, by [@kitten](https://github.com/kitten) (See [#34](https://github.com/expo/noxcturnal/pull/34))
- Preserve regexp token contexts, scoped flags, Unicode atom boundaries, case-folded set operations, string alternatives, and named capture metadata during lowering. Correct property/class complements and surrogate membership while retaining documented parser and Babel-helper compatibility boundaries, by [@kitten](https://github.com/kitten) (See [#8](https://github.com/expo/noxcturnal/pull/8))
- Load the published ESM entry by defining `require` and `__dirname` from `import.meta.url` before native initialization. CommonJS loading is unchanged. A missing colocated addon still falls back to the optional native package, and a missing package still throws, by [@kitten](https://github.com/kitten) (See [#11](https://github.com/expo/noxcturnal/pull/11))
- Preserve parameter environments, generator initialization timing and destructuring order. Unify object-rest lowering across option modes, preserve loop-head scopes and binding kinds, keep static-block temporaries local, and copy array rest values without invoking source slice or species hooks, by [@kitten](https://github.com/kitten) (See [#14](https://github.com/expo/noxcturnal/pull/14))
- Preserve JavaScript values as they cross native transport. Constant fields, queries, and direct and retained predicates carry an explicit kind, so negative zero, non-finite numbers, null, and numeric-looking strings stay distinct. Lone surrogates and other strings Rust UTF-8 cannot hold use a NUL-prefixed JSON form; ordinary strings pass through unchanged. Query globals and plugin metadata keep `__proto__` as an own enumerable data property, by [@kitten](https://github.com/kitten) (See [#35](https://github.com/expo/noxcturnal/pull/35))
- Preserve custom JSX factory and fragment imports through TypeScript prepasses, remove unused forward alias dependencies without evaluating their modules, and retain enum initializer effects during downstream tree shaking, by [@kitten](https://github.com/kitten) (See [#24](https://github.com/expo/noxcturnal/pull/24))
- Honor `comments: false` for HTML-style JavaScript comments in scripts, including native transform phases that would otherwise return unchanged input, by [@kitten](https://github.com/kitten) (See [#12](https://github.com/expo/noxcturnal/pull/12))
- Honor JSX configuration and Babel comment directive precedence, reject invalid pragmas and conflicting runtime settings, and accept escaped identifier paths. Match Babel text normalization and classic literal-spread prototypes. Preserve original development filenames and JavaScript source locations, omit unsafe automatic fragment receiver metadata, and infer index-file component names from their directory, by [@kitten](https://github.com/kitten) (See [#26](https://github.com/expo/noxcturnal/pull/26))
- Preserve references, function names, hoisted bindings, script globals, eval visibility, and dynamic writes during optimization. Correct JavaScript number formatting and exponentiation special values, and leave isolated-surrogate string expressions unfolded rather than misinterpreting their encoded representation, by [@kitten](https://github.com/kitten) (See [#7](https://github.com/expo/noxcturnal/pull/7))
- Preserve strict object spread semantics when `useBuiltIns` is enabled. Restrict classic JSX props completion to calls originating from JSX elements, so composed transforms cannot apply assignment semantics to ordinary object arguments, by [@kitten](https://github.com/kitten) (See [#9](https://github.com/expo/noxcturnal/pull/9))
- ⚠️ Fix visitor planning and dispatch so nested contracts retain their declared data, aggregate aliases classify function/class instances, widening delivers each matching route once, and skip/stop apply across a plugin's routes. Preserve nested plugin ownership and snapshot ancestry exclusions.
  Keep cache keys distinct for signed zero, nonfinite values, sparse arrays, and plugin query contracts; options rebinding uses the frozen definition. Mutable query requests refresh cached facts and each plugin must declare its query categories. Unknown enabled native options now throw.
  Match static member chains using declared native facts: request `memberPath` for members or `name` for identifiers, including child contracts. Literal dots and backslashes in property names are escaped in `memberPath` strings, leaving ordinary dotted paths unchanged. Matching without the required declaration now throws.
  Reduce member matching, query permission checks, and cache-key encoding overhead while preserving the declared contracts and mutable-request checks.
  Remove JavaScript source parsing and its prefix caches. Native AST predicates share member prefixes; explicit full-path fields retain their output-size cost. Gather validation allocation statistics during scope-free collection, and reuse the checked semantic graph for DCE-only native phases.
  Move source classification, adapter hints, locations, editor searches and whitespace operations, and insertion boundaries to Rust. Generate UIDs from decoded native AST identifier names, ignoring comment/string text and reserving names for the immutable session. Identifier validation also uses Oxc. Editor regex searches execute natively with ECMAScript syntax and UTF-16 offsets, by [@kitten](https://github.com/kitten) (See [#29](https://github.com/expo/noxcturnal/pull/29))
- Preserve sparse source-map anchors, unmapped regions, original symbol names, and explicit fragment mapping policies when composing transforms. Correct visitor locations, function-map frames, and declaration metadata for all JavaScript line terminators and Unicode header trivia, by [@kitten](https://github.com/kitten) (See [#33](https://github.com/expo/noxcturnal/pull/33))
- Preserve exponentiation assignment receivers across computed-key effects and isolate generated temporaries during recursive parameter default evaluation. Keep RegExp property keys as a single object during coercion, by [@kitten](https://github.com/kitten) (See [#19](https://github.com/expo/noxcturnal/pull/19))
- Preserve helper bindings and intrinsic dependencies, emit adapter imports in ES modules, and retain directives, hashbangs, and source maps when inserting inline helpers. Avoid compiler aborts for overlapping helper aliases and reserve escaped identifiers and external references correctly, by [@kitten](https://github.com/kitten) (See [#13](https://github.com/expo/noxcturnal/pull/13))
- Preserve valid function/var redeclarations when lowering resource scopes, and keep TypeScript enum initialization in module evaluation order around resource disposal, by [@kitten](https://github.com/kitten) (See [#25](https://github.com/expo/noxcturnal/pull/25))

## 0.1.1

### Patch Changes

- Initial Release, by [@kitten](https://github.com/kitten) (See [`b630862`](https://github.com/expo/noxcturnal/commit/b630862edaced53404b230f25fa48a48cb1c5df1))
