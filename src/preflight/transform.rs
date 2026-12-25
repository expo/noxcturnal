use oxc_allocator::{Address, GetAddress, GetAllocator};
use oxc_ast::builder::GetAstBuilder;
use std::collections::VecDeque;
use std::fmt::Write as _;
use std::path::{Path, PathBuf};
use std::rc::Rc;

use crate::semantic::analysis::{Analysis, Build, Change, Demand};
use crate::semantic::edit::Effect;
use crate::semantic::edit::reserve_custom_helper_scope_names;
use crate::syntax::parsed::{OwnedProgram, parse_owned, take_compatible};
use napi::{Error, Result, Status, bindgen_prelude::Buffer};
use napi_derive::napi;
use oxc_allocator::{Allocator, Box as ArenaBox, CloneIn, TakeIn};
use oxc_ast::{
    AstKind,
    ast::{
        Argument, AssignmentPattern, AssignmentTarget, AssignmentTargetPattern,
        AssignmentTargetProperty, AssignmentTargetWithDefault, BindingPattern, CatchClause, Class,
        Decorator, Expression, FormalParameters, IdentifierReference, ImportDeclarationSpecifier,
        MethodDefinition, PrivateInExpression, Program, PropertyKey, RegExpFlags, RegExpLiteral,
        Statement, StaticMemberExpression, StringLiteral, TSTypeParameterInstantiation,
        VariableDeclarator, WithClause,
    },
    builder::AstBuilder,
};
use oxc_ast_visit::{Visit, VisitMut, walk, walk_mut};
use oxc_codegen::{Codegen, CodegenOptions, CommentOptions};
use oxc_parser::Parser;
#[cfg(feature = "react_compiler")]
use oxc_react_compiler::{
    CompilationMode, CompilerTarget, PanicThreshold, PluginOptions as ReactCompilerOptions,
};
use oxc_semantic::Scoping;
#[cfg(test)]
use oxc_semantic::SemanticBuilder;
#[cfg(test)]
use oxc_semantic::SymbolFlags;
use oxc_span::{GetSpan, SourceType, Span};
use oxc_transformer::{
    CompilerAssumptions, HelperLoaderMode, JsxDirectives, JsxOptions, JsxRuntime,
    ReactRefreshOptions, TransformOptions, Transformer,
};
use rustc_hash::{FxHashMap, FxHashSet};

use crate::sourcemap::{DecodedLayer, compose_decoded_layers, pack_decoded_layer};
use crate::syntax::classification::source_type;

use super::block_scoping;
use super::helpers::{
    CustomHelper, CustomHelperRequests, EmissionOptions, InlineRegistry, RuntimeAvailability,
    RuntimeHelperPolicy, SourceNameReservations, compatibility_for_request,
};
use super::object_spread;
use super::optimize;
use super::options::NativePreflightOptions;

struct ExportNamespaceAttribute<'a> {
    source: String,
    exported: String,
    with_clause: Option<ArenaBox<'a, WithClause<'a>>>,
}

fn capture_export_namespace_attributes<'a>(
    allocator: &'a Allocator,
    program: &Program<'a>,
) -> Vec<ExportNamespaceAttribute<'a>> {
    program
        .body
        .iter()
        .filter_map(|statement| {
            let Statement::ExportAllDeclaration(declaration) = statement else {
                return None;
            };
            let exported = declaration.exported.as_ref()?;
            let with_clause = declaration.with_clause.as_ref()?;
            Some(ExportNamespaceAttribute {
                source: declaration.source.value.to_string(),
                exported: exported.name().to_string(),
                with_clause: Some(with_clause.clone_in(allocator)),
            })
        })
        .collect()
}

fn restore_export_namespace_attributes<'a>(
    program: &mut Program<'a>,
    attributes: &mut [ExportNamespaceAttribute<'a>],
) {
    if attributes.is_empty() {
        return;
    }
    let mut pending = FxHashMap::<String, FxHashMap<String, VecDeque<_>>>::default();
    for attribute in attributes {
        pending
            .entry(std::mem::take(&mut attribute.source))
            .or_default()
            .entry(std::mem::take(&mut attribute.exported))
            .or_default()
            .push_back(attribute.with_clause.take());
    }
    for index in 0..program.body.len().saturating_sub(1) {
        let (before, after) = program.body.split_at_mut(index + 1);
        let Statement::ImportDeclaration(import) = &mut before[index] else {
            continue;
        };
        if import.with_clause.is_some() {
            continue;
        }
        let Some(import_specifiers) = import.specifiers.as_ref() else {
            continue;
        };
        let [ImportDeclarationSpecifier::ImportNamespaceSpecifier(namespace)] =
            import_specifiers.as_slice()
        else {
            continue;
        };
        let Statement::ExportNamedDeclaration(export) = &after[0] else {
            continue;
        };
        let [specifier] = export.specifiers.as_slice() else {
            continue;
        };
        if specifier.local.name() != namespace.local.name {
            continue;
        }
        let Some(with_clause) = pending
            .get_mut(import.source.value.as_str())
            .and_then(|exports| exports.get_mut(specifier.exported.name().as_str()))
            .and_then(VecDeque::pop_front)
        else {
            continue;
        };
        import.with_clause = with_clause;
    }
}

struct AsyncIteratorResultValidator<'a, 's> {
    ast: oxc_ast::builder::AstBuilder<'a>,
    iterators: rustc_hash::FxHashSet<oxc_semantic::SymbolId>,
    scoping: &'s Scoping,
    helper: String,
    changed: bool,
}

impl AsyncIteratorResultValidator<'_, '_> {
    fn is_iterator_call(&self, expression: &Expression<'_>) -> bool {
        let Expression::CallExpression(call) = expression else {
            return false;
        };
        let Expression::StaticMemberExpression(member) = &call.callee else {
            return false;
        };
        matches!(member.property.name.as_str(), "next" | "return")
            && matches!(&member.object, Expression::Identifier(identifier) if identifier.reference_id.get().and_then(|id| self.scoping.get_reference(id).symbol_id()).is_some_and(|id| self.iterators.contains(&id)))
    }
}

impl<'a> VisitMut<'a> for AsyncIteratorResultValidator<'a, '_> {
    fn visit_expression(&mut self, expression: &mut Expression<'a>) {
        walk_mut::walk_expression(self, expression);
        let should_wrap = match expression {
            Expression::AwaitExpression(await_expression) => {
                self.is_iterator_call(&await_expression.argument)
            }
            Expression::YieldExpression(yield_expression) => yield_expression
                .argument
                .as_ref()
                .is_some_and(|argument| self.is_iterator_call(argument)),
            _ => false,
        };
        if !should_wrap {
            return;
        }
        let span = expression.span();
        let value = expression.take_in(&self.ast);
        *expression = oxc_ast::ast::Expression::new_call_expression(
            span,
            oxc_ast::ast::Expression::new_identifier(
                span,
                self.ast.allocator().alloc_str(&self.helper),
                self.ast.builder(),
            ),
            None::<ArenaBox<'a, TSTypeParameterInstantiation<'a>>>,
            oxc_allocator::Vec::from_array_in([Argument::from(value)], self.ast.builder()),
            false,
            self.ast.builder(),
        );
        self.changed = true;
    }
}

fn validate_generated_async_iterator_results<'a>(
    allocator: &'a Allocator,
    program: &mut Program<'a>,
    scoping: &Scoping,
    generated_iterators: &[oxc_semantic::SymbolId],
) -> CustomHelperRequests {
    if generated_iterators.is_empty() {
        return CustomHelperRequests::default();
    }
    let helper = reserve_prepass_name("_iteratorResult", &mut super::reserved_names(scoping));
    let mut validator = AsyncIteratorResultValidator {
        ast: oxc_ast::builder::AstBuilder::new(allocator),
        iterators: generated_iterators.iter().copied().collect(),
        scoping,
        helper: helper.clone(),
        changed: false,
    };
    validator.visit_program(program);
    if !validator.changed {
        return CustomHelperRequests::default();
    }
    let mut requests = CustomHelperRequests::default();
    requests.materialize_custom(CustomHelper::IteratorResult, &helper);
    requests
}

#[napi(object)]
pub struct NativeErrorLocation {
    pub line: u32,
    pub column: u32,
}

#[napi(object)]
pub struct NativePreflightResult {
    pub status: String,
    pub changed: bool,
    pub normalized_javascript: bool,
    pub jsx: bool,
    pub reason: Option<String>,
    pub code: Option<String>,
    pub map: Option<Buffer>,
    pub diagnostics: Vec<String>,
    pub error_location: Option<NativeErrorLocation>,
    pub helpers_used: Vec<String>,
    pub function_map: Option<crate::sourcemap::function_map::FunctionMap>,
}

/// State that survives the optional compiler and its fixups. Only a
/// compiler pass can introduce statements before the helper preamble.
#[derive(Default)]
struct CompilerOutput {
    scoping: Scoping,
    input_statements: Option<FxHashSet<Address>>,
    runtime_declarations: FxHashSet<Address>,
    helpers_used: FxHashMap<oxc_transformer::Helper, String>,
    injected_dependency_references: Vec<Address>,
    external_helper_references: Vec<Address>,
    intrinsic_aliases: Vec<(&'static str, String)>,
}

#[derive(Default)]
struct ResidentInput {
    normalized_javascript: bool,
    resident_jsx: Option<bool>,
    parsed: Option<OwnedProgram>,
}

#[cfg(test)]
thread_local! {
    static REFERENCE_PATH: std::cell::Cell<Option<ReferencePath>> = const { std::cell::Cell::new(None) };
    static SEMANTIC_REBUILDS: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

// Independent differential controls keep all other optimizations, including
// compiler selection, unchanged. No environment or option lookup in release.
#[derive(Clone, Copy, PartialEq)]
pub(super) enum ReferencePath {
    Materialize,
    SerialCaptures,
    RebuildBindings,
}

impl ReferencePath {
    pub(super) fn selected(self) -> bool {
        #[cfg(test)]
        if REFERENCE_PATH.get() == Some(self) {
            return true;
        }
        force_semantic_rebuild()
    }
}

pub(super) fn force_semantic_rebuild() -> bool {
    cfg!(debug_assertions)
        && std::env::var_os("NOXCTURNAL_TEST_REBUILD_SEMANTICS").as_deref() == Some("1".as_ref())
}

fn rebuild<'a>(
    analysis: &mut Analysis,
    reason: Build,
    program: &'a Program<'a>,
) -> oxc_semantic::SemanticBuilderReturn<'a> {
    #[cfg(test)]
    SEMANTIC_REBUILDS.set(SEMANTIC_REBUILDS.get() + 1);
    analysis.build(reason, program)
}

pub fn transform(
    source: String,
    filename: String,
    options: NativePreflightOptions,
) -> Result<NativePreflightResult> {
    transform_impl(source, filename, options, true, ResidentInput::default())
}

pub(crate) fn transform_resident(
    source: String,
    filename: String,
    options: NativePreflightOptions,
    normalized_javascript: bool,
    resident_jsx: Option<bool>,
    parsed: Option<OwnedProgram>,
) -> Result<NativePreflightResult> {
    transform_impl(
        source,
        filename,
        options,
        false,
        ResidentInput {
            normalized_javascript,
            resident_jsx,
            parsed,
        },
    )
}

fn transform_impl(
    source: String,
    filename: String,
    options: NativePreflightOptions,
    standalone_identity_map: bool,
    input: ResidentInput,
) -> Result<NativePreflightResult> {
    let mut function_map = None;
    let mut result = transform_with_function_map(
        source,
        filename,
        options,
        standalone_identity_map,
        &mut function_map,
        input,
    )?;
    if result.status == "complete" {
        result.function_map = function_map;
    }
    Ok(result)
}

fn transform_with_function_map(
    mut source: String,
    filename: String,
    mut options: NativePreflightOptions,
    standalone_identity_map: bool,
    function_map: &mut Option<crate::sourcemap::function_map::FunctionMap>,
    input: ResidentInput,
) -> Result<NativePreflightResult> {
    #[cfg(feature = "semantic_trace")]
    let _operation = crate::semantic::analysis::Timing::start("preflight");
    let ResidentInput {
        normalized_javascript,
        resident_jsx,
        parsed: mut pending_parse,
    } = input;
    validate_option_ownership(&options)?;
    let initial_jsx = resident_jsx.unwrap_or_else(|| {
        let filename = filename.to_ascii_lowercase();
        filename.ends_with(".jsx") || filename.ends_with(".tsx")
    });
    if options.react_compiler == Some(true) && !cfg!(feature = "react_compiler") {
        return Ok(unsupported("react-compiler-not-built", [] as [String; 0]));
    }
    let conditional_jsx = options.jsx.as_deref() == Some("automatic-if-present");
    if conditional_jsx {
        options.jsx = Some("automatic".into());
    }
    let helper_mode = options.helpers_mode.as_deref().unwrap_or("runtime");
    let mut runtime_policy = (helper_mode == "runtime")
        .then(|| RuntimeHelperPolicy::parse(options.helpers_version.as_deref()));
    let mut transform_options = compile_options(
        &options,
        runtime_policy
            .as_ref()
            .and_then(|policy| policy.as_ref().ok()),
    )?;
    let mut rewrite_layers = Vec::new();
    let mut jsx_directives = None;
    let mut decorator_helper_requests = CustomHelperRequests::default();
    let focused_object_rest = options.object_rest_spread == Some(true);
    let object_rest_loose = options.object_rest_spread_loose == Some(true);
    let focused_class_features = options.class_properties == Some(true)
        || options.private_methods == Some(true)
        || options.private_property_in_object == Some(true);
    let class_rewrite_selected = options.classes == Some(true) || focused_class_features;
    let regexp_rewrite_selected = options.regexp_unicode == Some(true)
        || options.regexp_unicode_property_escapes == Some(true)
        || options.regexp_dot_all == Some(true)
        || options.regexp_named_capture_groups == Some(true)
        || options.regexp_unicode_sets == Some(true);
    let regexp_ast_selected = options.regexp_unicode_sets != Some(true)
        && (options.regexp_unicode_property_escapes == Some(true)
            || options.regexp_named_capture_groups == Some(true));
    // Whether anything downstream of the language reads it.
    let selects_source_rewrite = options.block_scoping == Some(true)
        || options.classes == Some(true)
        || focused_class_features
        || options.parameters == Some(true)
        || options.for_of == Some(true)
        || options.destructuring == Some(true)
        || focused_object_rest
        || regexp_rewrite_selected;
    // Language prepass.
    //
    // TypeScript describes the dialect a file is written in, not the ES feature
    // level it targets — the same category as Flow, which the JavaScript entry
    // point already erases before any of this runs. Oxc instead fuses it into
    // one traversal with the ES lowerings, and that traversal runs after the
    // rewrites below. Two things follow, and both have cost real bugs: the
    // rewrites have to understand a dialect they do not implement — parameter
    // properties, ambient classes, overload signatures, `declare` fields, a
    // parameter list that only exists as a type — and Oxc's own lowerings land
    // downstream of passes that needed to see them, its `enum` becoming a `let`
    // that block scoping has already walked past.
    //
    // Erasing it first costs one parse and one codegen and saves about as much
    // again on the smaller source the rewrites then read. It is here for the
    // ordering, not for the speed.
    //
    // JSX and React Refresh stay behind. Refresh registers a `const Foo = f()`
    // only when `Foo` is used as a JSX element name, so it has to run while the
    // JSX is still JSX, and it inserts its `_s()` call at the top of a body that
    // the parameter rewrite also writes to — running it early would reverse the
    // two against what Babel emits. The React Compiler reads JSX for the same
    // reason. None of them misread TypeScript, so none of them need to move.
    let mut active_source_type = source_type(&filename, &source)?;
    if options
        .module_filename
        .as_deref()
        .or(options.source_filename.as_deref())
        .is_some_and(|filename| filename.ends_with(".mjs"))
    {
        active_source_type = active_source_type.with_module(true);
    }
    if options.injected_dependencies.as_deref() == Some("import")
        && active_source_type.is_commonjs()
    {
        return Err(Error::new(
            Status::InvalidArg,
            "injectedDependencies import is incompatible with a CommonJS script dialect",
        ));
    }
    let mut output_normalized_javascript = normalized_javascript;
    if normalized_javascript {
        active_source_type = active_source_type
            .with_javascript(true)
            .with_standard(!initial_jsx)
            .with_jsx(initial_jsx);
    }
    if options.typescript.as_deref() == Some("strip") {
        active_source_type = active_source_type.with_typescript(true);
    }
    // JSX handling controls output, not the input grammar. Keep the filename's
    // dialect (or the normalized resident dialect) even when JSX is preserved
    // or lowered, so a TypeScript file does not become TSX between phases.
    let possible_decorators =
        options.legacy_decorators == Some(true) && source.contains('@') && source.contains("class");
    let language_prepass = (active_source_type.is_typescript()
        // Nothing downstream would read the language otherwise: the rewrites do,
        // and so does block scoping, because Oxc's `enum` lowering emits a `let`.
        // `automatic-if-present` is the one conditional phase, and the pipeline
        // requires it to stand alone, so it selects nothing here either.
        && selects_source_rewrite)
        || possible_decorators;
    // Attributed to the phases they belong to, so a prepass does not look free.
    if language_prepass {
        #[cfg(feature = "semantic_trace")]
        let _language = crate::semantic::analysis::Timing::start("language-prepass");
        let mut language_input =
            take_compatible(pending_parse.take(), &source, active_source_type, false)
                .unwrap_or_else(|| {
                    parse_owned(std::mem::take(&mut source), active_source_type, false)
                });
        let mut normalized = None;
        let outcome = language_input.with_dependent_mut(
            |owner, parsed| -> Result<Option<NativePreflightResult>> {
                let language_allocator = &owner.allocator;
                // A file that does not parse is reported by the parse below, with its
                // original spans rather than the prepass's.
                if !parsed.diagnostics.is_empty() {
                    return Ok(None);
                }
                if options.function_map == Some(true) {
                    *function_map = Some(crate::sourcemap::function_map::collect(
                        &owner.source,
                        &filename,
                        &parsed.program,
                    ));
                }
                let input_is_module = crate::output::is_module(
                    &parsed.program,
                    &parsed.module_record,
                    options
                        .module_filename
                        .as_deref()
                        .or(options.source_filename.as_deref())
                        .unwrap_or(&filename),
                );
                let mut program = parsed.program.take_in(&language_allocator);
                let mut expression_decorator = false;
                let has_decorators = if possible_decorators {
                    let mut decorator_detector = DecoratorDetector::default();
                    decorator_detector.visit_program(&program);
                    expression_decorator = decorator_detector.expression_decorator;
                    decorator_detector.found
                } else {
                    false
                };
                if !active_source_type.is_typescript() && !has_decorators {
                    return Ok(None);
                }
                let built = Build::Language.run(&program, owner.counts.get().into());
                if !built.diagnostics.is_empty() {
                    return Ok(None);
                }
                if expression_decorator {
                    return Ok(Some(unsupported(
                        "decorated-class-expression",
                        [] as [String; 0],
                    )));
                }
                let mut language_options = TransformOptions {
                    cwd: transform_options.cwd.clone(),
                    injected_dependencies: transform_options.injected_dependencies,
                    assumptions: CompilerAssumptions {
                        // Oxc's TypeScript pass owns class fields when this is
                        // set and the class-properties plugin is not, lowering
                        // `static x = 1` to `static { this.x = 1 }`. A class
                        // field is an ES feature, so it stays for whoever the
                        // caller selected to lower it — here, the `classes`
                        // rewrite, which does not implement static blocks unless
                        // the caller asked for them.
                        set_public_class_fields: false,
                        ..transform_options.assumptions
                    },
                    jsx: JsxOptions::disable(),
                    // This TypeScript-only prepass requests no helpers, so it
                    // needs no helper loader. Later helper materialization uses
                    // reference identities recorded by the emitting transform,
                    // consumed against that transform's semantic snapshot.
                    ..TransformOptions::default()
                };
                // Preserve the factory bindings needed by the later JSX pass while
                // leaving JSX syntax intact for source rewrites and React tooling.
                // Transformer still applies source directives over these defaults.
                if let Some(pragma) = &transform_options.jsx.pragma {
                    language_options.typescript.jsx_pragma = pragma.clone().into();
                }
                if let Some(pragma) = &transform_options.jsx.pragma_frag {
                    language_options.typescript.jsx_pragma_frag = pragma.clone().into();
                }
                if has_decorators {
                    // NOTE: Decorators use the legacy evaluation model. Lower them
                    // before type and class rewrites so those passes never discard
                    // decorator expressions attached to syntax they consume.
                    language_options.decorator.legacy = true;
                    language_options.helper_loader.mode = HelperLoaderMode::External;
                }
                // Reprinting can drop even enabled comments attached to erased types.
                // Both passes must see the same directives in original source order.
                let directives = Some(JsxDirectives::from_program(
                    &program,
                    &transform_options.jsx,
                ));
                #[cfg(feature = "semantic_trace")]
                let stage = crate::semantic::analysis::Timing::start("language-transform");
                // Selection already visited this exact tree. Even when erasure is
                // unnecessary, keep validation, strictness and both mapping boundaries.
                let plain = !has_decorators
                    && !ReferencePath::Materialize.selected()
                    && owner
                        .structural
                        .get()
                        .is_some_and(|facts| facts.plain_language);
                #[cfg(feature = "semantic_trace")]
                eprintln!("language selection_plain={plain}");
                let scoping = built.semantic.into_scoping();
                // TS permits declaration merging. JS checks the normalized
                // declarations again and reports errors in printed coordinates.
                let merged = scoping.has_symbol_redeclarations();
                let transformed = (!plain).then(|| {
                    Transformer::new(language_allocator, Path::new(&filename), &language_options)
                        .with_jsx_directives(directives.clone())
                        .build_with_scoping(scoping, &mut program)
                });
                #[cfg(feature = "semantic_trace")]
                drop(stage);
                if transformed
                    .as_ref()
                    .is_none_or(|pass| pass.diagnostics.is_empty())
                {
                    jsx_directives = directives;
                    if has_decorators {
                        let transformed = transformed
                            .as_ref()
                            .expect("decorators require the language pass");
                        #[expect(deprecated)]
                        let decorate = transformed
                            .helpers_used
                            .contains_key(&oxc_transformer::Helper::Decorate);
                        #[expect(deprecated)]
                        let decorate_param = transformed
                            .helpers_used
                            .contains_key(&oxc_transformer::Helper::DecorateParam);
                        let mut reserved = super::reserved_names(&transformed.scoping);
                        let decorate_name = reserve_prepass_name("_decorate", &mut reserved);
                        let decorate_param_name =
                            reserve_prepass_name("_decorateParam", &mut reserved);
                        let helper_references = transformed
                            .external_helper_references
                            .iter()
                            .copied()
                            .collect();
                        DecoratorHelperReferenceRewriter {
                            references: &helper_references,
                            allocator: language_allocator,
                            decorate_name: &decorate_name,
                            decorate_param_name: &decorate_param_name,
                        }
                        .visit_program(&mut program);
                        decorator_helper_requests = decorator_helpers(
                            &decorate_name,
                            &decorate_param_name,
                            decorate,
                            decorate_param,
                        );
                    }
                    // Keep the intermediate readable for source-sensitive guards
                    // and for the unminified mapping boundaries.
                    #[cfg(feature = "semantic_trace")]
                    let stage = crate::semantic::analysis::Timing::start("language-strictness");
                    crate::output::materialize_module_strictness(
                        language_allocator,
                        &mut program,
                        input_is_module,
                    );
                    #[cfg(feature = "semantic_trace")]
                    drop(stage);
                    #[cfg(feature = "semantic_trace")]
                    let stage = crate::semantic::analysis::Timing::start("language-print");
                    let (printed, layer) = render_program(
                        &program,
                        &filename,
                        false,
                        options.comments.unwrap_or(true),
                        None,
                    )?;
                    #[cfg(feature = "semantic_trace")]
                    drop(stage);
                    // A language-only result with no remaining lowering work
                    // can be emitted from this arena. Keep normalization's
                    // mapping boundaries even when we omit the second parse.
                    if !has_decorators
                        && !ReferencePath::Materialize.selected()
                        // TypeScript permits module declarations in .cts files
                        // which the CommonJS JavaScript parser must reject.
                        && !active_source_type.is_commonjs()
                        && !merged
                        && layer.names.is_empty()
                        && can_keep_language_tree(&program, &options, plain)
                        && let Some((compact_code, output)) = finish_language(
                            &program,
                            &filename,
                            &layer,
                            options.compact == Some(true),
                        )?
                    {
                        let map = compose_output(&[layer, output])?;
                        let code = compact_code.unwrap_or(printed);
                        return Ok(Some(NativePreflightResult {
                            status: "complete".into(),
                            function_map: None,
                            changed: true,
                            normalized_javascript: true,
                            jsx: active_source_type.is_jsx()
                                && matches!(options.jsx.as_deref(), None | Some("preserve")),
                            reason: None,
                            code: Some(code),
                            map: Some(map.into()),
                            diagnostics: Vec::new(),
                            error_location: None,
                            helpers_used: Vec::new(),
                        }));
                    }
                    normalized = Some(printed);
                    rewrite_layers.push(layer);
                    #[expect(deprecated)]
                    {
                        debug_assert!(
                            has_decorators
                                || transformed
                                    .as_ref()
                                    .is_none_or(|pass| pass.helpers_used.is_empty()),
                            "only the decorator prepass may request language helpers"
                        );
                    }
                    // The strip is selected by the program's source type rather
                    // than by an option, so the intermediate is reclassified for
                    // what it now is — the way the Flow adapter reclassifies its
                    // own output. Left as TypeScript, the strip would run a
                    // second time and, with no JSX pragma left to hold it,
                    // elide the `React` import it had just decided to keep.
                    // `with_typescript(false)` is a no-op — Oxc's `with_*`
                    // setters only ever set — so the language has to be moved to
                    // JavaScript outright. The JSX variant is separate and stays.
                    active_source_type = active_source_type.with_javascript(true);
                    output_normalized_javascript = true;
                }
                Ok(None)
            },
        )?;
        if let Some(result) = outcome {
            return Ok(result);
        }
        source = normalized.unwrap_or_else(|| language_input.into_owner().source);
    }
    let mut final_program = take_compatible(
        pending_parse,
        &source,
        active_source_type,
        regexp_ast_selected,
    )
    .unwrap_or_else(|| {
        parse_owned(
            std::mem::take(&mut source),
            active_source_type,
            regexp_ast_selected,
        )
    });
    drop(source);
    if final_program.has_diagnostics() {
        let parsed = final_program.borrow_dependent();
        if crate::syntax::validation::escaped_regexp_name_boundary(
            &parsed.program,
            &parsed.diagnostics,
        ) {
            crate::syntax::validation::validate_program(
                &parsed.program,
                "native-phase",
                &final_program.borrow_owner().allocator,
            )?;
            return Ok(unsupported("parse-error", &parsed.diagnostics));
        }
        return Err(crate::parse_failure::error(
            &final_program.borrow_owner().source,
            &final_program.borrow_dependent().diagnostics,
            "native-phase",
        ));
    }
    if options.function_map == Some(true) && function_map.is_none() {
        *function_map = Some(final_program.with_dependent(|owner, parsed| {
            crate::sourcemap::function_map::collect(&owner.source, &filename, &parsed.program)
        }));
    }
    // The parser recognizes HTML-style script comments as well as // and /*.
    // Reuse its comment list instead of scanning text (which also matches strings).
    let strip_comments = options.comments == Some(false)
        && !final_program.borrow_dependent().program.comments.is_empty();
    let input_is_module = {
        let parsed = final_program.borrow_dependent();
        crate::output::is_module(
            &parsed.program,
            &parsed.module_record,
            options
                .module_filename
                .as_deref()
                .or(options.source_filename.as_deref())
                .unwrap_or(&filename),
        )
    };
    let conditional_jsx_without_work = conditional_jsx && !selects_source_rewrite && {
        let mut detector = JsxDetector(false);
        detector.visit_program(&final_program.borrow_dependent().program);
        !detector.0
    };
    // The compatible owner is still pristine here. Do not use selection facts
    // after a pass that may introduce patterns, lexical declarations or loops.
    let run_compiler = active_source_type.is_typescript()
        || active_source_type.is_jsx()
        || requires_compiler_pass(&options)
        || force_semantic_rebuild();
    let inactive = final_program
        .borrow_owner()
        .structural
        .get()
        .is_some_and(|syntax| {
            !run_compiler
                && !(syntax.lexical && options.block_scoping == Some(true))
                && !(syntax.parameters && options.parameters == Some(true))
                && !(syntax.iteration && options.for_of == Some(true))
                && !(syntax.patterns && options.destructuring == Some(true))
                && !input_is_module
                && !strip_comments
                && options.compact != Some(true)
                && options.constant_folding != Some(true)
                && options.dead_code_elimination != Some(true)
        });
    let generic_pipeline =
        requires_generic_pipeline(&options) && !conditional_jsx_without_work && !inactive;
    let counts = final_program.borrow_owner().counts.get();
    if !generic_pipeline {
        let inserted_strictness = final_program.with_dependent_mut(|owner, parsed| {
            crate::output::materialize_module_strictness(
                &owner.allocator,
                &mut parsed.program,
                input_is_module,
            )
        });
        let input = &final_program.borrow_dependent().program;
        let validated = if let Some(counts) = counts.filter(|_| !inserted_strictness) {
            crate::syntax::validation::validate_program_with_stats(input, "native-phase", counts)?
        } else {
            crate::syntax::validation::validate_program(
                input,
                "native-phase",
                &final_program.borrow_owner().allocator,
            )?
        };
        let should_render = inserted_strictness
            || options.constant_folding == Some(true)
            || options.dead_code_elimination == Some(true)
            || options.compact == Some(true)
            || strip_comments;
        if !should_render {
            return Ok(identity_result(
                final_program.into_owner().source,
                standalone_identity_map,
                output_normalized_javascript,
                active_source_type.is_jsx(),
            ));
        }
        return final_program.with_program_mut(|_, allocator, mut program| {
            optimize::run(
                allocator,
                &mut program,
                options.constant_folding == Some(true),
                options.dead_code_elimination == Some(true),
                options.optimization_module_context == Some(true),
                Some(validated.scoping),
                &mut Analysis::new(Some(validated.stats)),
            );
            let (code, layer) = render_program(
                &program,
                &filename,
                options.compact.unwrap_or(false),
                options.comments.unwrap_or(true),
                None,
            )?;
            Ok(NativePreflightResult {
                status: "complete".into(),
                function_map: None,
                changed: true,
                normalized_javascript: output_normalized_javascript,
                jsx: active_source_type.is_jsx(),
                reason: None,
                code: Some(code),
                map: Some(layer.pack().into()),
                diagnostics: Vec::new(),
                error_location: None,
                helpers_used: Vec::new(),
            })
        });
    }
    final_program.with_program_mut(|source, allocator, mut program| {
        let (had_object_spread_syntax, object_spread_helper_requests) =
            if options.object_rest_spread == Some(true) && object_rest_loose {
                object_spread::run(
                    allocator,
                    &mut program,
                    object_spread::Options {
                        use_built_ins: options.object_rest_spread_use_built_ins == Some(true),
                        inline_helpers: options.helpers_mode.as_deref() == Some("inline"),
                    },
                )
            } else {
                (false, super::helpers::CustomHelperRequests::default())
            };
        let (had_regexp_syntax, mut structural_custom_helper_requests) = if regexp_rewrite_selected
        {
            match super::regexp::run(
                allocator,
                &mut program,
                source,
                super::regexp::Options {
                    unicode: options.regexp_unicode == Some(true),
                    // Babel's transform-unicode-regex expands Unicode property
                    // escapes as a prerequisite before removing the `u` flag.
                    unicode_properties: options.regexp_unicode == Some(true)
                        || options.regexp_unicode_property_escapes == Some(true),
                    dot_all: options.regexp_dot_all == Some(true),
                    named_groups: options.regexp_named_capture_groups == Some(true),
                    unicode_sets: options.regexp_unicode_sets == Some(true),
                    inline_helpers: options.helpers_mode.as_deref() == Some("inline"),
                },
            ) {
                Ok(result) => result,
                Err(failure) => {
                    return Ok(match failure.disposition {
                        super::regexp::FailureDisposition::Unsupported => {
                            unsupported(failure.reason, [] as [String; 0])
                        }
                        super::regexp::FailureDisposition::Fatal => {
                            fatal(failure.reason, [] as [String; 0])
                        }
                    });
                }
            }
        } else {
            (false, super::helpers::CustomHelperRequests::default())
        };
        structural_custom_helper_requests.prepend(object_spread_helper_requests);
        structural_custom_helper_requests.prepend(decorator_helper_requests);
        if options.classes != Some(true)
            && options.class_properties == Some(true)
            && options.class_properties_loose == Some(true)
        {
            // NOTE: Loose public fields assume the superclass binding is constant.
            // Rewrite static initializer `super` access before the downstream field
            // transform so inherited accessors observe the same receiver semantics.
            super::classes::rewrite_loose_static_field_super(allocator, &mut program);
        }
        let mut detector = PostconditionDetector {
            // NOTE: The focused class pass now owns class-property/private
            // composition, so Oxc's historical fusion guard is unreachable.
            check_regexp: regexp_rewrite_selected,
            // Flat declarators now run after semantic planning. Remaining
            // shapes have already taken the compatibility path.
            check_destructuring: false,
            // Converted ordinary Parameters run after semantic planning below.
            // Remaining arrow/wrapper cases have already taken their temporary
            // compatibility path before this parse.
            check_parameters: false,
            ..PostconditionDetector::default()
        };
        if detector.is_active() {
            detector.visit_program(&program);
        }
        if let Some(reason) = detector.failure_reason(&options) {
            return Ok(fatal(reason, [] as [String; 0]));
        }
        if options.react_refresh == Some(true) {
            super::statements::prepare_refresh(allocator, &mut program);
        }
        let arguments_capture_selected = super::arguments::may_need_capture(source, &options);
        let check_loop_heads = options.block_scoping == Some(true)
            || options.for_of == Some(true)
            || options.destructuring == Some(true)
            || focused_object_rest
            || (options.explicit_resource_management == Some(true) && source.contains("using"))
            || (options.async_generator_functions == Some(true) && source.contains("for"));
        let mut analysis = Analysis::new(counts);
        let indexed = check_loop_heads
            || options.parameters == Some(true)
            || class_rewrite_selected
            || (options.async_functions == Some(true) && arguments_capture_selected);
        let semantic = analysis.build(Build::Input { indexed }, &program);
        if !semantic.diagnostics.is_empty() {
            return Err(crate::parse_failure::error(source, &semantic.diagnostics, "native-phase"));
        }
        let mut delayed_heads = None;
        let semantic = if check_loop_heads
            && let Some(plan) = super::arguments::LoopHeads::prepare(
                &semantic.semantic, &options,
                structural_custom_helper_requests.scope_names())
        {
            if !requires_pipeline_beyond_block_scoping(&options)
                && !force_semantic_rebuild()
                && let Some(reads) = plan.direct_reads(&semantic.semantic)
                && block_scoping::prepare_captured_loop_ast(&mut analysis, &semantic.semantic).is_none()
            {
                plan.reserve_helper(&mut structural_custom_helper_requests);
                delayed_heads = Some((analysis.plan_stamp(), plan, reads));
                semantic
            } else {
                drop(semantic);
                plan.apply(allocator, &mut program, &mut structural_custom_helper_requests);
                analysis.change(Change::Guards, Effect::Invalidated);
                rebuild(&mut analysis, Build::LoopHeads, &program)
            }
        } else {
            semantic
        };
        let arguments_plan = if arguments_capture_selected {
            super::arguments::prepare(&semantic.semantic, &options)
        } else {
            None
        };
        let mut semantic = if let Some(plan) = arguments_plan {
            drop(semantic);
            structural_custom_helper_requests.prepend(super::arguments::run(allocator, &mut program, plan));
            analysis.change(Change::Arguments, Effect::Invalidated);
            analysis.build(Build::Arguments, &program)
        } else {
            semantic
        };
        if !semantic.diagnostics.is_empty() {
            return Ok(fatal("arguments-capture-semantic-error", semantic.diagnostics));
        }
        let mut flat_captures = None;
        if options.block_scoping == Some(true) && delayed_heads.is_none() {
            loop {
                let Some(plan) = block_scoping::prepare_captured_loop_ast(&mut analysis, &semantic.semantic) else {
                    break;
                };
                if !requires_pipeline_beyond_block_scoping(&options)
                    && !ReferencePath::RebuildBindings.selected()
                    && structural_custom_helper_requests.is_empty()
                    && let Some(block) = plan.flat_headers(&semantic.semantic)
                {
                    flat_captures = Some((plan,block));
                    break;
                }
                drop(semantic);
                if let Err(reason) = block_scoping::run_captured_loop_ast(allocator, &mut program, plan, &mut analysis, None) {
                    return Ok(fatal(reason, [] as [String; 0]));
                }
                semantic = rebuild(&mut analysis, Build::Captures, &program);
                if !semantic.diagnostics.is_empty() {
                    return Ok(fatal(
                        "captured-loop-post-rewrite-semantic-error",
                        semantic.diagnostics,
                    ));
                }
            }
        }
        let classes_ast_plan = if class_rewrite_selected {
            match super::classes::prepare_ast(
                &semantic.semantic,
                options.classes == Some(true),
                if options.classes == Some(true) {
                    // NOTE: Class lowering uses spec-style public fields by default.
                    // The direct pass must own fields even when the prerequisite
                    // transform was not separately selected, because no class can
                    // remain after this phase.
                    Some(options.class_properties_loose.unwrap_or(false))
                } else {
                    options
                        .class_properties
                        .filter(|enabled| *enabled)
                        .map_or(Some(true), |_| {
                            Some(options.class_properties_loose.unwrap_or(false))
                        })
                },
                // The class rewrite owns static blocks and both private features
                // whenever it runs. Those option flags cannot turn them off here.
                true,
                Some(true),
                Some(true),
                options.helpers_mode.as_deref() == Some("inline"),
            ) {
                Ok(plan) => Some(plan),
                Err(reason) => return Ok(fatal(reason, [] as [String; 0])),
            }
        } else {
            None
        };
        let (mut semantic, had_classes_ast_syntax, classes_custom_helper_requests) =
            if classes_ast_plan
                .as_ref()
                .is_some_and(|plan| !plan.is_empty())
            {
                drop(semantic);
                let (changed, requests) = match super::classes::run_ast(
                    allocator,
                    &mut program,
                    classes_ast_plan.unwrap(),
                ) {
                    Ok(result) => result,
                    Err(reason) => return Ok(fatal(reason, [] as [String; 0])),
                };
                if !changed {
                    return Ok(fatal("classes-ast-target-missing", [] as [String; 0]));
                }
                analysis.change(Change::Classes, Effect::Invalidated);
                let rebuilt = rebuild(&mut analysis, Build::Classes, &program);
                if !rebuilt.diagnostics.is_empty() {
                    return Ok(fatal(
                        "classes-post-rewrite-semantic-error",
                        rebuilt.diagnostics,
                    ));
                }
                (rebuilt, true, requests)
            } else {
                (
                    semantic,
                    false,
                    super::helpers::CustomHelperRequests::default(),
                )
            };
        // Classes preceded Parameters/ForOf/Destructuring in the text pipeline,
        // so its parsed helper bindings participated in their UID allocation.
        // Regexp ran after all three; keep its structural helper names out until
        // block scoping and the fused transformer below.
        reserve_custom_helper_scope_names(
            semantic.semantic.scoping_mut(),
            classes_custom_helper_requests.scope_names(),
        );
        if class_rewrite_selected && options.classes == Some(true) {
            let mut classes_postcondition = PostconditionDetector {
                check_classes: true,
                ..PostconditionDetector::default()
            };
            classes_postcondition.visit_program(&program);
            if classes_postcondition.classes {
                return Ok(fatal("classes-postcondition-failed", [] as [String; 0]));
            }
        }
        let had_block_scoping_syntax =
            options.block_scoping == Some(true) && block_scoping::has_remaining_syntax(&program);
        let parameters_ast_plan = if options.parameters == Some(true) {
            match super::parameters::prepare_ast(source, &semantic.semantic) {
                Ok(plan) => Some(plan),
                Err(reason) => return Ok(fatal(reason, [] as [String; 0])),
            }
        } else if focused_object_rest {
            match super::parameters::prepare_object_rest(
                source,
                &semantic.semantic,
                object_rest_loose,
            ) {
                Ok(plan) => Some(plan),
                Err(reason) => return Ok(fatal(reason, [] as [String; 0])),
            }
        } else {
            None
        };
        // Empty plans leave the tree and its IDs intact. Reuse that snapshot
        // until a preceding pass actually has work that can introduce bindings.
        let parameters_pending = parameters_ast_plan.as_ref().is_some_and(|plan| !plan.is_empty());
        // Parameter lowering can move loops but never creates a for-of.
        let loops_pending = options.for_of == Some(true) && super::for_of::has_syntax(&semantic.semantic);
        let early_for_of_plan = (loops_pending && !parameters_pending).then(|| {
            super::for_of::prepare(&semantic.semantic, structural_custom_helper_requests.scope_names())
        });
        let early_destructuring_ast_plan = if (options.destructuring == Some(true)
            || focused_object_rest)
            && !parameters_pending && !loops_pending
        {
            match super::destructuring::prepare_ast(
                &semantic.semantic,
                options.helpers_mode.as_deref() == Some("inline"),
                options.destructuring != Some(true),
                object_rest_loose,
            ) {
                Ok(plan) => Some(plan),
                Err(reason) => return Ok(fatal(reason, [] as [String; 0])),
            }
        } else {
            None
        };
        let mut block_plan = if flat_captures.is_none() && had_block_scoping_syntax
            && !had_classes_ast_syntax
            && !parameters_pending
            && !loops_pending
            && early_destructuring_ast_plan.as_ref().is_none_or(super::destructuring::AstPlan::preserves_bindings)
        {
            match block_scoping::prepare_live(
                &analysis,
                &mut semantic.semantic,
                structural_custom_helper_requests
                    .scope_names()
                    .chain(classes_custom_helper_requests.scope_names()),
                |graph| !structural_custom_helper_requests.is_empty()
                    || (!run_compiler && options.dead_code_elimination == Some(true))
                    || needs_downstream_scoping(&options, graph),
            ) {
                Ok(plan) => Some(plan),
                Err(reason) => return Ok(fatal(reason, [] as [String; 0])),
            }
        } else {
            None
        };
        let edit_parameters = parameters_pending
            && !had_block_scoping_syntax
            && !loops_pending
            && !ReferencePath::RebuildBindings.selected()
            && parameters_ast_plan.as_ref().is_some_and(|plan| plan.editable(&semantic.semantic));
        let mut scoping = semantic.semantic.into_scoping();
        if let Some((plan, block)) = flat_captures {
            if let Err(reason) = block_scoping::run_captured_loop_ast(
                allocator, &mut program, plan, &mut analysis, Some(&mut scoping),
            ) {
                return Ok(fatal(reason, [] as [String; 0]));
            }
            let effect = block.update_scoping(&mut scoping);
            block_plan = Some((block,effect));
        }
        if let Some((stamp, plan, reads)) = delayed_heads {
            assert!(analysis.accepts(stamp), "loop guards outlived their planning graph");
            plan.apply_direct(allocator, &mut program, &mut scoping, reads);
            analysis.change(Change::Guards, Effect::Updated);
        }
        let had_parameters_ast_syntax =
            if let Some(plan) = parameters_ast_plan.filter(|plan| !plan.is_empty()) {
                structural_custom_helper_requests.prepend(plan.forward_names.materialize(
                    allocator, &mut program, helper_mode == "inline",
                ));
                if let Some(binding) = &plan.tdz_helper {
                    structural_custom_helper_requests.materialize_custom(CustomHelper::ParameterValue, binding);
                }
                if let Some(binding) = &plan.rest_helper {
                    structural_custom_helper_requests.materialize_custom(CustomHelper::RestArgs, binding);
                }
                match super::parameters::run_with_graph(
                    allocator, &mut program, plan, edit_parameters.then_some(&mut scoping),
                ) {
                    Ok(changed) => changed,
                    Err(reason) => return Ok(fatal(reason, [] as [String; 0])),
                }
            } else {
                false
            };
        #[cfg(feature = "semantic_trace")]
        let iteration_time = crate::semantic::analysis::Timing::start("live-iteration-plan");
        let for_of_plan = if early_for_of_plan.is_some() {
            early_for_of_plan
        } else if loops_pending {
            Some(super::for_of::after_parameters(
                &program,
                &scoping,
                classes_custom_helper_requests
                    .scope_names()
                    .chain(structural_custom_helper_requests.scope_names()),
            ))
        } else {
            None
        };
        #[cfg(feature = "semantic_trace")]
        drop(iteration_time);
        let inline_for_of_helper = helper_mode != "runtime"
            || runtime_policy
                .as_ref()
                .and_then(|policy| policy.as_ref().ok())
                .is_some_and(|policy| {
                    policy.availability("createForOfIteratorHelper") == RuntimeAvailability::Inline
                });
        let mut pattern_names = None;
        let mut patterns_possible = true;
        let had_for_of_syntax = if let Some(mut plan) = for_of_plan.filter(|plan| !plan.is_empty()) {
            if inline_for_of_helper && plan.shadows_helper_globals() {
                return Ok(unsupported(
                    "for-of-inline-helper-shadowed-global",
                    [] as [String; 0],
                ));
            }
            patterns_possible = plan.pattern_names.is_some();
            // Synthetic reservations may include helpers absent from the AST.
            // Preserve exact suffix allocation by collecting live names then.
            if structural_custom_helper_requests.is_empty() {
                pattern_names = plan.pattern_names.take();
            }
            match super::for_of::run(allocator, &mut program, plan, inline_for_of_helper) {
                Ok((changed, requests)) => {
                    structural_custom_helper_requests.prepend(requests);
                    changed
                }
                Err(reason) => return Ok(fatal(reason, [] as [String; 0])),
            }
        } else {
            false
        };
        if had_parameters_ast_syntax {
            analysis.change(
                Change::Parameters,
                if edit_parameters { Effect::Updated } else { Effect::Invalidated },
            );
        }
        if had_for_of_syntax {
            analysis.change(Change::Iteration, Effect::Invalidated);
        }
        let late_patterns = patterns_possible && early_destructuring_ast_plan.is_none()
            && (options.destructuring == Some(true) || focused_object_rest);
        // Type-only bindings and JSX references need Oxc's name classification.
        let live_patterns = late_patterns && !program.source_type.is_typescript()
            && !program.source_type.is_jsx() && !force_semantic_rebuild();
        let mut simple_parameters = false;
        if had_for_of_syntax && !live_patterns {
            let syntax = super::for_of::postconditions(&program);
            if syntax.remaining_loops {
                return Ok(fatal("for-of-postcondition-failed", [] as [String; 0]));
            }
            simple_parameters = syntax.simple_parameters;
            analysis.observe(syntax.counts);
        }
        let mut destructuring_ast_plan = if live_patterns {
            #[cfg(feature = "semantic_trace")]
            let _operation = crate::semantic::analysis::Timing::start("live-pattern-plan");
            match super::destructuring::prepare_live(
                &program, pattern_names, classes_custom_helper_requests.scope_names(),
                super::destructuring::LiveOptions {
                    inline: options.helpers_mode.as_deref() == Some("inline"),
                    only_rest: options.destructuring != Some(true),
                    loose: object_rest_loose,
                    check_loops: had_for_of_syntax,
                },
                (edit_parameters && !analysis.needs(Demand::Bindings)).then_some(&scoping),
            ) {
                Ok((plan, syntax)) => {
                    simple_parameters = syntax.simple_parameters;
                    analysis.observe(syntax.counts);
                    Some(plan)
                }
                Err(reason) => return Ok(fatal(reason, [] as [String; 0])),
            }
        } else if late_patterns {
            let mut semantic = rebuild(&mut analysis, Build::Destructuring, &program);
            if !semantic.diagnostics.is_empty() {
                return Ok(fatal(
                    "pre-destructuring-semantic-error",
                    semantic.diagnostics,
                ));
            }
            reserve_custom_helper_scope_names(
                semantic.semantic.scoping_mut(),
                classes_custom_helper_requests.scope_names(),
            );
            let plan = match super::destructuring::prepare_ast(
                &semantic.semantic,
                options.helpers_mode.as_deref() == Some("inline"),
                options.destructuring != Some(true),
                object_rest_loose,
            ) {
                Ok(plan) => plan,
                Err(reason) => return Ok(fatal(reason, [] as [String; 0])),
            };
            if plan.preserves_bindings() {
                // A delegated initializer wrapper preserves every binding and
                // reference. Use this index before the wrapper is inserted.
                if had_block_scoping_syntax
                    && block_scoping::prepare_captured_loop_ast(&mut analysis, &semantic.semantic).is_none()
                {
                    block_plan = match block_scoping::prepare_live(
                &analysis,
                        &mut semantic.semantic,
                        structural_custom_helper_requests.scope_names()
                            .chain(classes_custom_helper_requests.scope_names()),
                        |_| true,
                    ) {
                        Ok(plan) => Some(plan),
                        Err(reason) => return Ok(fatal(reason, [] as [String; 0])),
                    };
                }
            }
            scoping = semantic.semantic.into_scoping();
            Some(plan)
        } else {
            early_destructuring_ast_plan
        };
        let mut had_destructuring_ast_syntax = false;
        let mut destructuring_custom_helper_requests =
            super::helpers::CustomHelperRequests::default();
        if let Some(plan) = destructuring_ast_plan
            .take()
            .filter(|plan| !plan.is_empty())
        {
            let graph = (!had_block_scoping_syntax && !analysis.needs(Demand::Bindings)
                && !ReferencePath::RebuildBindings.selected()).then_some(&mut scoping);
            let (changed, requests, effect) = {
                match super::destructuring::run_with_graph(allocator, &mut program, plan, graph) {
                    Ok(result) => result,
                    Err(reason) => return Ok(fatal(reason, [] as [String; 0])),
                }
            };
            if changed {
                analysis.change(Change::Patterns, effect);
                had_destructuring_ast_syntax = true;
                destructuring_custom_helper_requests.prepend(requests);
            }
        }
        if options.parameters == Some(true) && (!simple_parameters || had_destructuring_ast_syntax) {
            #[cfg(feature = "semantic_trace")]
            let _operation = crate::semantic::analysis::Timing::start("parameter-postcondition");
            let mut parameters_postcondition = PostconditionDetector {
                check_parameters: true,
                ..PostconditionDetector::default()
            };
            parameters_postcondition.visit_program(&program);
            if parameters_postcondition.parameters {
                return Ok(fatal("parameters-postcondition-failed", [] as [String; 0]));
            }
        }
        let mut origins = BindingOrigins {
            block_scoping: options.block_scoping == Some(true),
            script: !input_is_module && options.optimization_module_context != Some(true),
            ..BindingOrigins::default()
        };
        if had_block_scoping_syntax {
            // Plan block scoping from the AST after Parameters, ForOf, and
            // Destructuring have introduced bindings. The earlier semantic
            // snapshot cannot safely determine collisions or loop ownership.
            let (mut plan, effect) = if let Some(planned) = block_plan {
                planned
            } else {
                // Parameter and destructuring lowering can introduce lexical
                // locals captured by callbacks inside a loop. Settle those new
                // captures before the flat block-scoping plan checks its postcondition.
                let mut semantic = loop {
                    let semantic = rebuild(&mut analysis, Build::BlockScoping, &program);
                    if !semantic.diagnostics.is_empty() {
                        return Ok(fatal(
                            "pre-block-scoping-semantic-error",
                            semantic.diagnostics,
                        ));
                    }
                    let Some(captured) = block_scoping::prepare_captured_loop_ast(&mut analysis, &semantic.semantic) else {
                        break semantic;
                    };
                    drop(semantic);
                    if let Err(reason) = block_scoping::run_captured_loop_ast(allocator, &mut program, captured, &mut analysis, None) {
                        return Ok(fatal(reason, [] as [String; 0]));
                    }
                };
                match block_scoping::prepare_live(
                &analysis,
                    &mut semantic.semantic,
                    structural_custom_helper_requests
                        .scope_names()
                        .chain(destructuring_custom_helper_requests.scope_names())
                        .chain(classes_custom_helper_requests.scope_names()),
                    |_| true,
                ) {
                    Ok(plan) => {
                        // This build already accounts for every preceding rewrite.
                        scoping = semantic.semantic.into_scoping();
                        plan
                    }
                    Err(reason) => return Ok(fatal(reason, [] as [String; 0])),
                }
            };
            if plan.prepare_dynamic_bindings(allocator, &mut program, &mut origins.dynamic) {
                analysis.change(Change::Dynamic, Effect::Invalidated);
            } else {
                analysis.change(Change::Block, effect);
            }
            let (requests, bare_lets) = block_scoping::run(
                allocator,
                &mut program,
                plan,
                options.helpers_mode.as_deref() != Some("runtime"),
            );
            origins.lowered_lets = bare_lets;
            structural_custom_helper_requests.prepend(requests);
        }
        // A native-only phase can defer an invalid graph to the first real
        // consumer. DCE can then share a rebuild with control-flow folding.
        if (run_compiler || !structural_custom_helper_requests.is_empty()
            || !destructuring_custom_helper_requests.is_empty())
            && analysis.needs(Demand::Transformer) {
            #[cfg(test)]
            FUSED_REFRESHES.with(|count| count.set(count.get() + 1));
            // Structural changes such as ForOf's new try/catch scope need
            // a complete graph before handing the program to Oxc.
            let rebuilt = rebuild(&mut analysis, Build::Downstream, &program);
            if !rebuilt.diagnostics.is_empty() {
                return Ok(fatal("post-rewrite-semantic-error", rebuilt.diagnostics));
            }
            scoping = rebuilt.semantic.into_scoping();
        }
        reserve_custom_helper_scope_names(
            &mut scoping,
            structural_custom_helper_requests
                .scope_names()
                .chain(destructuring_custom_helper_requests.scope_names())
                .chain(classes_custom_helper_requests.scope_names()),
        );
        // The native planners own parameters, for-of, destructuring and
        // block scoping. With no compiler plugins or language work there
        // are no injected dependencies, compiler diagnostics or fixups.
        let mut transformed = if run_compiler {
            // Oxc visits React Refresh before async-to-generator on the same expression.
            // Refresh replaces a hook-using async function expression with
            // `_s(<function>, "…")`, so by the time the async visitor exits that
            // expression there is no function left for it to wrap — while the `await`s
            // inside it, visited earlier as descendants, have already become `yield`s.
            // The result is a bare `yield` in a body that is still `async`, which the
            // next parse rejects. Babel avoids this by re-queuing replaced nodes.
            //
            // Refresh has to stay in this pass to see JSX, so separating the two is this
            // pass's problem and not the language prepass's. Deferring async lowering to
            // a second run restores the ordering; the first hands back its updated
            // scoping, so it costs one traversal and no semantic rebuild, and it only
            // happens for the app source that enables Refresh at all.
            let deferred_async = (transform_options.jsx.refresh.is_some()
                && (transform_options.env.es2017.async_to_generator
                    || transform_options.env.es2018.async_generator_functions))
                .then(|| {
                    let mut deferred = TransformOptions {
                        cwd: transform_options.cwd.clone(),
                        injected_dependencies: transform_options.injected_dependencies,
                        assumptions: transform_options.assumptions,
                        jsx: JsxOptions::disable(),
                        ..TransformOptions::default()
                    };
                    deferred.helper_loader = transform_options.helper_loader.clone();
                    deferred.env.es2017.async_to_generator =
                        std::mem::take(&mut transform_options.env.es2017.async_to_generator);
                    deferred.env.es2018.async_generator_functions =
                        std::mem::take(&mut transform_options.env.es2018.async_generator_functions);
                    deferred
                });
            let mut export_namespace_attributes = if options.export_namespace_from == Some(true) {
                capture_export_namespace_attributes(allocator, &program)
            } else {
                Vec::new()
            };
            // Oxc preserves the complete JSX element span on its generated factory
            // call. Fragments have no props to spread; nested elements are collected.
            // Comment directives can select the classic runtime after options are
            // parsed, so record origins before the transform and apply them only when
            // the returned runtime is classic.
            let jsx_origins = object_spread::JsxOrigins::collect(&program);
            let input_statements = program.body.iter().map(GetAddress::address).collect::<FxHashSet<_>>();
            #[cfg(feature = "semantic_trace")]
            let _operation = crate::semantic::analysis::Timing::start("compiler-and-fixups");
            let mut transformed = Transformer::new(
                allocator,
                Path::new(options.source_filename.as_deref().unwrap_or(&filename)),
                &transform_options,
            )
            .with_jsx_directives(jsx_directives)
            .build_with_scoping(scoping, &mut program);
            restore_export_namespace_attributes(&mut program, &mut export_namespace_attributes);
            if let Some(deferred) = deferred_async
                && transformed.diagnostics.is_empty()
            {
                let async_pass = Transformer::new(
                    allocator,
                    Path::new(options.source_filename.as_deref().unwrap_or(&filename)),
                    &deferred,
                )
                .build_with_scoping(transformed.scoping, &mut program);
                transformed
                    .generated_async_iterators
                    .extend(async_pass.generated_async_iterators);
                transformed.diagnostics = async_pass.diagnostics;
                transformed.scoping = async_pass.scoping;
                #[expect(deprecated)]
                transformed.helpers_used.extend(async_pass.helpers_used);
                transformed.intrinsic_aliases.extend(async_pass.intrinsic_aliases);
                transformed.external_helper_references.extend(async_pass.external_helper_references);
                transformed.runtime_helper_bindings.extend(async_pass.runtime_helper_bindings);
                transformed.injected_dependency_references.extend(async_pass.injected_dependency_references);
            }
            if !transformed.generated_async_iterators.is_empty() && transformed.diagnostics.is_empty() {
                let requests = validate_generated_async_iterator_results(
                    allocator,
                    &mut program,
                    &transformed.scoping,
                    &transformed.generated_async_iterators,
                );
                if !requests.is_empty() {
                    structural_custom_helper_requests.prepend(requests);
                }
            }
            if !transformed.diagnostics.is_empty() {
                // This pinned Oxc diagnostic is an explicit compatibility boundary,
                // not malformed TypeScript. Do not hide any accompanying fatal error.
                if transformed.diagnostics.iter().all(|diagnostic| diagnostic.message == "Namespaces exporting non-const are not supported by Oxc. Change to const or see: https://oxc.rs/docs/guide/usage/transformer/typescript.html#partial-namespace-support") {
                    return Ok(unsupported("mutable-namespace-export", transformed.diagnostics));
                }
                let mut failure = located_fatal("transform-error", transformed.diagnostics.into_vec(), source);
                if let Some(location) = failure.error_location.take() {
                    let layers: Vec<_> = rewrite_layers.iter().map(DecodedLayer::pack).collect();
                    failure.error_location = crate::sourcemap::trace_position(
                        &layers,
                        location.line - 1,
                        location.column,
                    )
                    .map_err(|error| {
                        Error::new(
                            Status::GenericFailure,
                            format!("native error location tracing failed: {error:?}"),
                        )
                    })?
                    .map(|(line, column)| NativeErrorLocation { line: line + 1, column });
                }
                return Ok(failure);
            }
            if transform_options.jsx.jsx_plugin && transformed.jsx_runtime == JsxRuntime::Classic {
                let (changed, jsx_helper_requests) = object_spread::run_jsx_props(
                    allocator,
                    &mut program,
                    options.helpers_mode.as_deref() != Some("runtime"),
                    &jsx_origins,
                );
                if changed {
                    structural_custom_helper_requests.prepend(jsx_helper_requests);
                }
            }
            #[expect(deprecated)]
            let rewrites_object_rest_helper = object_rest_loose
                && transformed
                    .helpers_used
                    .iter()
                    .any(|(helper, _)| *helper == oxc_transformer::Helper::ObjectWithoutProperties);
            if rewrites_object_rest_helper {
                ObjectRestLooseCompletionRewriter::new(allocator, &transformed)
                    .visit_program(&mut program);
            }
            if options.private_methods == Some(true) || options.private_property_in_object == Some(true)
            {
                let mut detector = ClassFeaturesUnsupportedDetector {
                    check_private_methods: options.private_methods == Some(true),
                    check_private_in: options.private_property_in_object == Some(true),
                    ..ClassFeaturesUnsupportedDetector::default()
                };
                detector.visit_program(&program);
                if detector.has_unsupported_syntax() {
                    return Ok(fatal(
                        "class-features-postcondition-failed",
                        [] as [String; 0],
                    ));
                }
            }
            analysis.change(Change::Lowering, Effect::Surviving);
            #[expect(deprecated)]
            CompilerOutput {
                scoping: transformed.scoping,
                input_statements: Some(input_statements),
                runtime_declarations: runtime_helper_declarations(&program,&transformed.runtime_helper_bindings),
                helpers_used: transformed.helpers_used,
                injected_dependency_references: transformed.injected_dependency_references,
                external_helper_references: transformed.external_helper_references,
                intrinsic_aliases: transformed.intrinsic_aliases,
            }
        } else {
            CompilerOutput {scoping, ..Default::default()}
        };
        if options.block_scoping == Some(true) && block_scoping::has_remaining_syntax(&program) {
            // The pass above runs before the Oxc transformer, and the transformer
            // lowers TypeScript enums and namespaces into `let` bindings of its own
            // — `enum E {}` becomes `let E = function(E){…}({})`. Babel does not hit
            // this because its TypeScript plugin emits `var`. Rebuilding semantic
            // over the transformed program and running the pass a second time
            // lowers what the transformer introduced, with the same collision
            // planning the first round used. Only files that would otherwise have
            // been rejected here pay for the extra semantic build.
            let mut semantic = rebuild(&mut analysis, Build::PostBlock, &program);
            if !semantic.diagnostics.is_empty() {
                return Ok(fatal(
                    "block-scoping-postcondition-semantic-error",
                    semantic.diagnostics,
                ));
            }
            match block_scoping::prepare_live(&analysis, &mut semantic.semantic, std::iter::empty(), |_| true) {
                Ok((mut plan, effect)) => {
                    transformed.scoping = semantic.semantic.into_scoping();
                    if plan.prepare_dynamic_bindings(allocator, &mut program, &mut origins.dynamic) {
                        analysis.change(Change::Dynamic, Effect::Invalidated);
                    } else {
                        analysis.change(Change::Block, effect);
                    }
                    let (requests, bare_lets) = block_scoping::run(
                        allocator,
                        &mut program,
                        plan,
                        options.helpers_mode.as_deref() != Some("runtime"),
                    );
                    origins.lowered_lets.extend(bare_lets);
                    structural_custom_helper_requests.prepend(requests);
                }
                Err(reason) => return Ok(fatal(reason, [] as [String; 0])),
            }
            if block_scoping::has_remaining_syntax(&program) {
                return Ok(fatal(
                    "block-scoping-postcondition-failed",
                    [] as [String; 0],
                ));
            }
        }
        let inserted_strictness = crate::output::materialize_module_strictness(allocator, &mut program, input_is_module);
        let dce_scoping = optimize::run(
            allocator,
            &mut program,
            options.constant_folding == Some(true),
            options.dead_code_elimination == Some(true),
            options.optimization_module_context == Some(true),
            (!analysis.needs(Demand::Bindings) && !inserted_strictness
                && options.dead_code_elimination == Some(true))
                .then(|| std::mem::take(&mut transformed.scoping)),
            &mut analysis,
        );
        let dce_analysis_failed = options.dead_code_elimination == Some(true) && dce_scoping.is_none();
        if let Some(optimize::SurvivingBindings(scoping)) = dce_scoping {
            // DCE analyzed the tree after the second block-scoping pass.
            transformed.scoping = scoping;
            analysis.change(Change::Removal, Effect::Surviving);
        }
        let helper_requests: Vec<_> = transformed.helpers_used.into_iter().collect();
        let oxc_codegen_only_transform_selected = options.explicit_resource_management
            == Some(true)
            || options.logical_assignment_operators == Some(true)
            || options.optional_chaining == Some(true)
            || options.nullish_coalescing_operator == Some(true)
            || options.export_namespace_from == Some(true)
            || options.optional_catch_binding == Some(true)
            || options.exponentiation_operator == Some(true)
            || options.regexp_sticky == Some(true)
            || (options.class_static_block == Some(true) && options.classes != Some(true))
            || options.object_rest_spread == Some(true)
            || (options.class_properties == Some(true) && options.classes != Some(true))
            || (options.private_methods == Some(true) && options.classes != Some(true))
            || (options.private_property_in_object == Some(true) && options.classes != Some(true));
        if !inserted_strictness
            && rewrite_layers.is_empty()
            && helper_requests.is_empty()
            && !had_block_scoping_syntax
            && !had_object_spread_syntax
            && !had_regexp_syntax
            && !had_classes_ast_syntax
            && !had_for_of_syntax
            && !had_parameters_ast_syntax
            && !had_destructuring_ast_syntax
            && !oxc_codegen_only_transform_selected
            && options.typescript.is_none()
            && options.jsx.is_none()
            && options.react_compiler != Some(true)
            && options.react_refresh != Some(true)
            && options.constant_folding != Some(true)
            && options.dead_code_elimination != Some(true)
            && options.compact != Some(true)
            && !strip_comments
        {
            return Ok(identity_result(
                source.to_owned(),
                standalone_identity_map,
                output_normalized_javascript,
                active_source_type.is_jsx(),
            ));
        }
        let helper_module = options
            .helpers_module_name
            .as_deref()
            .unwrap_or("@babel/runtime");
        let runtime_policy = if helper_mode == "runtime" {
            if helper_module != "@babel/runtime" {
                return Ok(unsupported(
                    &format!("helper-runtime-module-unsupported:{helper_module}"),
                    [] as [String; 0],
                ));
            }
            match runtime_policy.take().expect("runtime policy was prepared") {
                Ok(policy) => Some(policy),
                Err(reason) => return Ok(unsupported(&reason, [] as [String; 0])),
            }
        } else {
            None
        };
        let inject_imports = transform_options.injected_dependencies.unwrap_or(program.source_type.is_module());
        let compact = options.compact.unwrap_or(false);
        let mut requests = classes_custom_helper_requests;
        requests.prepend(destructuring_custom_helper_requests);
        requests.prepend(structural_custom_helper_requests);
        let mut registry = InlineRegistry::default();
        let mut contracts = Vec::with_capacity(helper_requests.len());
        for (helper, _) in &helper_requests {
            let Some(spec) = compatibility_for_request(*helper, object_rest_loose) else {
                return Ok(fatal("helper-missing-contract", [helper.name()]));
            };
            let inline = runtime_policy.as_ref().is_none_or(|policy| {
                policy.availability_for(spec) == RuntimeAvailability::Inline
            });
            if inline {
                registry.include(1 << spec.ordinal);
            }
            contracts.push((spec, inline));
        }
        let oxc_runtime_loader = helper_mode == "runtime"
            && runtime_policy
                .as_ref()
                .is_some_and(RuntimeHelperPolicy::all_generated_available);
        let injected_requires = !transformed.injected_dependency_references.is_empty();
        let has_intrinsics = !transformed.intrinsic_aliases.is_empty();
        let needs_reservations = has_intrinsics || !requests.is_empty() || (!oxc_runtime_loader && !contracts.is_empty())
            || (injected_requires && options.injected_dependencies.as_deref() == Some("require"));
        // Hoisting and renaming change the names available to the shared registry.
        // Also exercise this boundary in debug tests with no natural rebuild.
        let refreshed = force_semantic_rebuild() || (analysis.needs(Demand::Surviving) && needs_reservations);
        if refreshed {
            let rebuilt = rebuild(&mut analysis, Build::HelperProtection, &program);
            if !rebuilt.diagnostics.is_empty() {
                return Ok(fatal("helper-global-semantic-error", rebuilt.diagnostics));
            }
            transformed.scoping = rebuilt.semantic.into_scoping();
        }
        let mut reservations = SourceNameReservations::default();
        if needs_reservations {
            reservations = SourceNameReservations::new(source);
            reservations.include(transformed.scoping.symbol_names().map(str::to_owned));
            reservations.include(transformed.intrinsic_aliases.iter().map(|(_, alias)| alias.clone()));
            reservations.include(requests.scope_names().map(str::to_owned));
        }
        let emission = EmissionOptions {
            policy: runtime_policy.as_ref(),
            compact,
            share_runtime: inject_imports || options.injected_dependencies.as_deref() == Some("require"),
            has_oxc_requests: !contracts.is_empty(),
        };
        let emitted = match requests.emit(registry, &mut reservations, emission) {
            Ok(emitted) => emitted,
            Err(reason) => return Ok(fatal(reason, ["missing inline registry for structural helper"])),
        };
        let mut helper_globals = emitted.globals;
        helper_globals.extend(transformed.intrinsic_aliases.iter().map(|(global, _)| *global));
        let mut helpers_used: Vec<String> = contracts.iter()
            .map(|(spec, _)| spec.oxc_name.to_string())
            .collect();
        helpers_used.extend(emitted.names.into_iter().map(str::to_string));
        helpers_used.sort_unstable();
        helpers_used.dedup();
        let materializes_helpers = (!oxc_runtime_loader && !helper_requests.is_empty())
            || !emitted.fragments.is_empty();
        let protect_require = options.injected_dependencies.as_deref() == Some("require")
            && !inject_imports
            && (injected_requires || (helper_mode == "runtime" && materializes_helpers));
        if protect_require {
            helper_globals.insert("require");
        }
        // If DCE abandoned analysis on diagnostics, the AST may already
        // have new IDs. Recover a checked graph before renaming a collision.
        if !refreshed && dce_analysis_failed
            && has_helper_global_collision(&transformed.scoping, &helper_globals)
        {
            let rebuilt = rebuild(&mut analysis, Build::Recovery, &program);
            if !rebuilt.diagnostics.is_empty() {
                return Ok(fatal("helper-global-semantic-error", rebuilt.diagnostics));
            }
            transformed.scoping = rebuilt.semantic.into_scoping();
        }
        let mut inline_prefix = if has_intrinsics || materializes_helpers || protect_require {
            protect_helper_globals(
                allocator,
                &mut program,
                &helper_globals,
                &mut reservations,
                &transformed.scoping,
                &transformed.injected_dependency_references,
                &origins,
            )
        } else {
            String::new()
        };
        for (global, alias) in transformed.intrinsic_aliases {
            let _ = writeln!(inline_prefix, "var {alias}={global};");
        }
        if materializes_helpers {
            let insertion = program.body.iter().take_while(|statement| {
                transformed.input_statements.as_ref().is_some_and(|inputs| !inputs.contains(&statement.address()))
                    && is_safe_helper_preamble(statement, &transformed.runtime_declarations)
            }).count();
            // Generated fragments are already formatted by our code generator.
            // Keep them opaque, as with Oxc's inline bundle. Runtime module
            // fragments still need parsing to convert requires into imports.
            let custom_inline_prefix = ((!compact || (emitted.embedded && helper_mode == "inline"))
                && (helper_mode == "inline" || !inject_imports)
                && helper_requests.is_empty()
                && insertion == 0)
            .then(|| emitted.fragments.concat());
            let mut declarations = if custom_inline_prefix.is_some() {
                String::new()
            } else {
                emitted.fragments.concat()
            };
            let mut replacements = Vec::new();
            let registry_binding = emitted.registry.as_ref().map(|decl| decl.binding.as_str());
            let fallback = registry_binding.filter(|_| helper_mode == "runtime");
            for (spec, inline) in contracts.into_iter().filter(|_| !oxc_runtime_loader) {
                if inline {
                    replacements.push((spec.oxc_name, None));
                    continue;
                }
                let name = spec.oxc_name.strip_suffix('2').unwrap_or(spec.oxc_name);
                let binding = reservations.reserve(&format!("_{name}"));
                if inject_imports {
                    let _ = write!(
                        declarations,
                        "import {binding} from \"{helper_module}/helpers/{}\";",
                        spec.babel_path
                    );
                } else {
                    let _ = write!(
                        declarations,
                        "var {binding}=require(\"{helper_module}/helpers/{}\");",
                        spec.babel_path
                    );
                }
                replacements.push((spec.oxc_name, Some(binding)));
            }
            // The shared registry must precede any structural aliases, even
            // for mixed runtime fallback where declarations enter the AST.
            let inline_binding = registry_binding.filter(|_| helper_mode == "inline");
            if let Some(decl) = &emitted.registry {
                let (binding, code) = (&decl.binding, &decl.expression);
                if fallback.is_some() && custom_inline_prefix.is_none() {
                    declarations.insert_str(0, &format!("var {binding}={code};"));
                } else {
                    inline_prefix.reserve(binding.len() + code.len() + 7);
                    let _ = writeln!(inline_prefix, "var {binding}={code};");
                }
            }
            if let Some(custom_prefix) = custom_inline_prefix.filter(|source| !source.is_empty()) {
                inline_prefix.push_str(&custom_prefix);
                if !inline_prefix.ends_with('\n') {
                    inline_prefix.push('\n');
                }
            }
            if !declarations.is_empty() {
                let bridge_source = allocator.alloc_str(&declarations);
                let mut parsed_bridge =
                    Parser::new(allocator, bridge_source, active_source_type).parse();
                if !parsed_bridge.diagnostics.is_empty() {
                    return Ok(fatal(
                        "helper-bridge-parse-error",
                        parsed_bridge.diagnostics,
                    ));
                }
                if inject_imports {
                    let mut imports = HelperImportRewriter {
                        allocator,
                        reservations: &mut reservations,
                        imports: Vec::new(),
                    };
                    imports.visit_program(&mut parsed_bridge.program);
                    let import_source = imports
                        .imports
                        .into_iter()
                        .map(|(path, binding)| format!("import {binding} from {path:?};"))
                        .collect::<String>();
                    if !import_source.is_empty() {
                        let imports = Parser::new(
                            allocator,
                            allocator.alloc_str(&import_source),
                            active_source_type,
                        )
                        .parse();
                        let trailing = parsed_bridge.program.body.split_off(0);
                        parsed_bridge.program.body.extend(imports.program.body);
                        parsed_bridge.program.body.extend(trailing);
                    }
                }
                SyntheticSpanZeroer.visit_program(&mut parsed_bridge.program);
                // Preserve safe generated declarations, but initialize helpers before
                // executable replacements such as a disposal `try`. Hashbangs and
                // directives live outside `body`.
                let trailing = program.body.split_off(insertion);
                program.body.extend(parsed_bridge.program.body);
                program.body.extend(trailing);
            }
            let helper_references = transformed.external_helper_references.iter().copied().collect();
            if let Some(binding) = inline_binding {
                InlineHelperRenamer {
                    references: &helper_references,
                    binding: allocator.alloc_str(binding),
                }
                .visit_program(&mut program);
            } else {
                MixedHelperReferenceRewriter {
                    references: &helper_references,
                    allocator,
                    fallback,
                    replacements: &replacements,
                }
                .visit_program(&mut program);
            }
        }
        #[cfg(feature = "semantic_trace")]
        let render_timer = crate::semantic::analysis::Timing::start("final-render");
        let (generated_code, codegen_layer) = render_program(
            &program,
            &filename,
            options.compact.unwrap_or(false),
            options.comments.unwrap_or(true),
            (!inline_prefix.is_empty()).then_some(inline_prefix.as_str()),
        )?;
        #[cfg(feature = "semantic_trace")]
        drop(render_timer);
        rewrite_layers.push(codegen_layer);
        let layer = if rewrite_layers.len() == 1 {
            rewrite_layers.pop().unwrap().pack()
        } else {
            compose_output(&rewrite_layers)?
        };
        Ok(NativePreflightResult {
            status: "complete".into(),
            function_map: None,
            changed: true,
            normalized_javascript: output_normalized_javascript
                || active_source_type.is_typescript(),
            jsx: active_source_type.is_jsx()
                && matches!(options.jsx.as_deref(), None | Some("preserve")),
            reason: None,
            code: Some(generated_code),
            map: Some(layer.into()),
            diagnostics: Vec::new(),
            error_location: None,
            helpers_used,
        })
    })
}

fn compose_output(layers: &[DecodedLayer]) -> Result<Vec<u8>> {
    #[cfg(feature = "semantic_trace")]
    let _composition = crate::semantic::analysis::Timing::start("compose-output");
    compose_decoded_layers(layers).map_err(|error| {
        Error::new(
            Status::GenericFailure,
            match error {
                crate::sourcemap::DecodedMapError::Invalid => {
                    "native rewrite map composition failed"
                }
                crate::sourcemap::DecodedMapError::ResidentLimit => {
                    "native rewrite map composition exceeds its mapping-storage limit"
                }
                crate::sourcemap::DecodedMapError::EncodedLimit => {
                    "native rewrite map composition exceeds its encoded-mappings limit"
                }
            },
        )
    })
}

// Codegen-only second pass. Translate each emitted token through its
// corresponding unminified boundary. Reject changes in token coverage.
fn finish_language(
    program: &Program<'_>,
    filename: &str,
    layer: &DecodedLayer,
    compact: bool,
) -> Result<Option<(Option<String>, DecodedLayer)>> {
    let (code, mut output) = if compact {
        let (code, output) = render_program(program, filename, true, false, None)?;
        (Some(code), output)
    } else {
        (
            None,
            DecodedLayer {
                words: layer.words.clone(),
                names: Vec::new(),
                last_generated_line: layer.last_generated_line,
            },
        )
    };
    if !output.names.is_empty() {
        return Ok(None);
    }
    let mut boundaries = layer
        .words
        .chunks_exact(5)
        .filter(|point| point[2] != u32::MAX);
    for token in output.words.chunks_exact_mut(5) {
        if token[2] == u32::MAX {
            continue;
        }
        let Some(boundary) = boundaries.next() else {
            return Ok(None);
        };
        if token[2..] != boundary[2..] {
            return Ok(None);
        }
        token[2..4].copy_from_slice(&boundary[..2]);
    }
    if boundaries.next().is_some() {
        return Ok(None);
    }
    Ok(Some((code, output)))
}

// Only retain erased trees whose emitted tokens keep original provenance.
// Source-sensitive transforms and syntax synthesized by the language pass
// still require the normalization boundary and its intermediate name table.
fn can_keep_language_tree(
    program: &Program<'_>,
    options: &NativePreflightOptions,
    plain: bool,
) -> bool {
    if options.typescript.as_deref() != Some("strip")
        || options.react_compiler == Some(true)
        || options.react_refresh == Some(true)
        || options.block_scoping == Some(true)
        || options.for_of == Some(true)
        || options.classes == Some(true)
        || options.object_rest_spread == Some(true)
        || options.constant_folding == Some(true)
        || options.dead_code_elimination == Some(true)
        || options.async_functions == Some(true)
        || options.async_generator_functions == Some(true)
        || options.nullish_coalescing_operator == Some(true)
        || options.exponentiation_operator == Some(true)
        || options.explicit_resource_management == Some(true)
        || program.body.is_empty()
        // An appended strict directive shares its origin with the first
        // authored directive. Only the printed input distinguishes them.
        || program.directives.len() > 1
        || !program.comments.is_empty()
        || program.hashbang.is_some()
        || program.source_text.contains('\\')
    {
        return false;
    }
    // Duplicate default exports need the JS module-record check even
    // when they declare no symbols. Named export lists also require JS
    // resolution and are excluded by both syntax checks.
    if program
        .body
        .iter()
        .filter(|s| matches!(s, Statement::ExportDefaultDeclaration(_)))
        .nth(1)
        .is_some()
    {
        return false;
    }
    if plain {
        return true;
    }
    struct Simple(bool);
    impl<'a> Visit<'a> for Simple {
        // Once a statement rules out direct emission the rest of its
        // siblings cannot change the decision. Stop in nested bodies too.
        fn visit_statements(&mut self, statements: &oxc_allocator::Vec<'a, Statement<'a>>) {
            for statement in statements {
                if !self.0 {
                    break;
                }
                self.visit_statement(statement);
            }
        }
        fn visit_expression(&mut self, expression: &Expression<'a>) {
            if self.0 {
                walk::walk_expression(self, expression);
            }
        }
        fn enter_node(&mut self, kind: AstKind<'a>) {
            // Imports may have been elided and exports synthesized. Admit
            // surviving value syntax only after the language pass has run.
            self.0 &= match kind {
                AstKind::ExportDeclaration(_)
                | AstKind::ImportDeclaration(_)
                | AstKind::ImportSpecifier(_)
                | AstKind::ImportDefaultSpecifier(_)
                | AstKind::ImportNamespaceSpecifier(_)
                | AstKind::ArrowFunctionExpression(_)
                | AstKind::BlockStatement(_)
                | AstKind::IfStatement(_)
                | AstKind::ForStatement(_)
                | AstKind::ForOfStatement(_)
                | AstKind::ForInStatement(_)
                | AstKind::WhileStatement(_)
                | AstKind::DoWhileStatement(_)
                | AstKind::BreakStatement(_)
                | AstKind::ContinueStatement(_)
                | AstKind::UpdateExpression(_)
                | AstKind::SequenceExpression(_)
                | AstKind::ThrowStatement(_)
                | AstKind::ComputedMemberExpression(_)
                | AstKind::ArrayExpression(_)
                | AstKind::ParenthesizedExpression(_) => true,
                // Printing can insert parentheses for an argumentless new.
                // A surrounding call or member then maps to a different token.
                AstKind::NewExpression(n) => !n.arguments.is_empty(),
                AstKind::AssignmentExpression(a) => !a.operator.is_logical(),
                _ => crate::syntax::parsed::simple_language_node(kind),
            };
        }
    }
    let mut simple = Simple(true);
    simple.visit_program(program);
    simple.0
}

fn validate_option_ownership(options: &NativePreflightOptions) -> Result<()> {
    let invalid = |message: &str| Error::new(Status::InvalidArg, message.to_owned());
    for (secondary, owner, name) in [
        (
            options.class_properties_loose.is_some(),
            options.class_properties == Some(true),
            "classPropertiesLoose",
        ),
        (
            options.optional_chaining_loose.is_some(),
            options.optional_chaining == Some(true),
            "optionalChainingLoose",
        ),
        (
            options.nullish_coalescing_operator_loose.is_some(),
            options.nullish_coalescing_operator == Some(true),
            "nullishCoalescingOperatorLoose",
        ),
        (
            options.object_rest_spread_loose.is_some()
                || options.object_rest_spread_use_built_ins.is_some(),
            options.object_rest_spread == Some(true),
            "objectRestSpread options",
        ),
    ] {
        if secondary && !owner {
            return Err(invalid(&format!("{name} requires its owning transform")));
        }
    }
    let jsx_secondary = options.jsx_pure.is_some()
        || options.jsx_throw_if_namespace.is_some()
        || options.jsx_import_source.is_some()
        || options.jsx_pragma.is_some()
        || options.jsx_pragma_frag.is_some();
    if jsx_secondary && options.jsx.is_none() {
        return Err(invalid("JSX options require an active JSX mode"));
    }
    let refresh_secondary = options.react_refresh_reg.is_some()
        || options.react_refresh_sig.is_some()
        || options.react_refresh_emit_full_signatures.is_some();
    if refresh_secondary && options.react_refresh != Some(true) {
        return Err(invalid("React Refresh options require reactRefresh"));
    }
    Ok(())
}

// Only the fused Oxc traversal is still pending here. The structural passes
// have their own change flags. Keep whole-program integrations conservative.
fn needs_downstream_scoping(
    options: &NativePreflightOptions,
    semantic: &oxc_semantic::Semantic<'_>,
) -> bool {
    if options.react_compiler == Some(true)
        || options.react_refresh == Some(true)
        || semantic.source_type().is_typescript()
    {
        return true;
    }
    let async_functions = options.async_functions == Some(true);
    let generators = options.async_generator_functions == Some(true);
    if !requires_pipeline_beyond_block_scoping(options) {
        return false;
    }
    semantic.nodes().iter().any(|node| match node.kind() {
        AstKind::Function(f) => {
            f.r#async
                && if f.generator {
                    generators
                } else {
                    async_functions
                }
        }
        AstKind::ArrowFunctionExpression(f) => async_functions && f.r#async,
        AstKind::ForOfStatement(stmt) => generators && stmt.r#await,
        AstKind::JSXElement(_) | AstKind::JSXFragment(_) => options.jsx.is_some(),
        AstKind::VariableDeclaration(decl) => {
            options.explicit_resource_management == Some(true) && decl.kind.is_using()
        }
        AstKind::StaticBlock(_) => options.class_static_block == Some(true),
        AstKind::PropertyDefinition(_) => options.class_properties == Some(true),
        AstKind::MethodDefinition(method) => {
            (options.class_properties == Some(true) || options.private_methods == Some(true))
                && matches!(method.key, PropertyKey::PrivateIdentifier(_))
        }
        AstKind::PrivateInExpression(_) => options.private_property_in_object == Some(true),
        AstKind::AssignmentExpression(expr) => {
            (options.logical_assignment_operators == Some(true) && expr.operator.is_logical())
                || (options.exponentiation_operator == Some(true)
                    && expr.operator == oxc_syntax::operator::AssignmentOperator::Exponential)
        }
        AstKind::BinaryExpression(expr) => {
            options.exponentiation_operator == Some(true)
                && expr.operator == oxc_syntax::operator::BinaryOperator::Exponential
        }
        AstKind::ChainExpression(_) => options.optional_chaining == Some(true),
        AstKind::LogicalExpression(expr) => {
            options.nullish_coalescing_operator == Some(true)
                && expr.operator == oxc_syntax::operator::LogicalOperator::Coalesce
        }
        AstKind::ExportAllDeclaration(export) => {
            options.export_namespace_from == Some(true) && export.exported.is_some()
        }
        AstKind::CatchClause(clause) => {
            options.optional_catch_binding == Some(true) && clause.param.is_none()
        }
        AstKind::ObjectPattern(pattern) => {
            options.object_rest_spread == Some(true) && pattern.rest.is_some()
        }
        AstKind::ObjectAssignmentTarget(target) => {
            options.object_rest_spread == Some(true) && target.rest.is_some()
        }
        AstKind::SpreadElement(_) => {
            options.object_rest_spread == Some(true)
                && matches!(
                    semantic.nodes().parent_kind(node.id()),
                    AstKind::ObjectExpression(_)
                )
        }
        // Named groups and Unicode sets are handled before this traversal.
        // Only syntax selected for Oxc's RegExp rewrite can add a reference.
        AstKind::RegExpLiteral(literal) => {
            let flags = literal.regex.flags;
            (options.regexp_sticky == Some(true) && flags.contains(RegExpFlags::Y))
                || (options.regexp_dot_all == Some(true) && flags.contains(RegExpFlags::S))
                || (options.regexp_unicode == Some(true) && flags.contains(RegExpFlags::U))
                || (options.regexp_unicode_property_escapes == Some(true)
                    && super::regexp::pattern_has_unicode_property(
                        literal.regex.pattern.text.as_str(),
                    ))
        }
        _ => false,
    })
}

fn requires_generic_pipeline(options: &NativePreflightOptions) -> bool {
    options.block_scoping == Some(true) || requires_pipeline_beyond_block_scoping(options)
}

fn requires_pipeline_beyond_block_scoping(options: &NativePreflightOptions) -> bool {
    options.destructuring == Some(true)
        || options.parameters == Some(true)
        || options.for_of == Some(true)
        || requires_compiler_pass(options)
}

// These options can invoke compiler work beyond our four native planners.
fn requires_compiler_pass(options: &NativePreflightOptions) -> bool {
    options.react_compiler == Some(true)
        || options.react_refresh == Some(true)
        || options.typescript.is_some()
        || options.jsx.is_some()
        || [
            options.classes,
            options.legacy_decorators,
            options.explicit_resource_management,
            options.class_static_block,
            options.class_properties,
            options.logical_assignment_operators,
            options.optional_chaining,
            options.nullish_coalescing_operator,
            options.export_namespace_from,
            options.optional_catch_binding,
            options.object_rest_spread,
            options.async_generator_functions,
            options.async_functions,
            options.exponentiation_operator,
            options.private_methods,
            options.private_property_in_object,
            options.regexp_sticky,
            options.regexp_unicode,
            options.regexp_unicode_property_escapes,
            options.regexp_dot_all,
            options.regexp_named_capture_groups,
            options.regexp_unicode_sets,
        ]
        .contains(&Some(true))
}

/// Append one codegen segment, replacing the previous one when both describe the
/// same generated position: codegen order decides which token owns it.
fn push_codegen_segment(words: &mut Vec<u32>, segment: [u32; 5]) {
    if words
        .chunks_exact(5)
        .next_back()
        .is_some_and(|previous| previous[0] == segment[0] && previous[1] == segment[1])
    {
        words.truncate(words.len() - 5);
    }
    words.extend_from_slice(&segment);
}

/// Print a program and pack its map into a decoded layer.
///
/// Inline helper bundles remain opaque generated text to avoid reparsing large
/// Babel bodies. Insert them after hashbangs/directives and shift only subsequent
/// mappings, explicitly marking the helper span as unmapped.
fn render_program(
    program: &Program<'_>,
    filename: &str,
    minify: bool,
    comments: bool,
    prefix: Option<&str>,
) -> Result<(String, DecodedLayer)> {
    debug_assert!(prefix.is_none_or(|prefix| prefix.ends_with('\n')));
    let options = CodegenOptions {
        minify,
        comments: if comments {
            CommentOptions::default()
        } else {
            CommentOptions::disabled()
        },
        source_map_path: Some(PathBuf::from(filename)),
        ..CodegenOptions::default()
    };
    let mut generated = Codegen::new().with_options(options.clone()).build(program);
    let insertion =
        if prefix.is_some() && (program.hashbang.is_some() || !program.directives.is_empty()) {
            let allocator = Allocator::default();
            let last_header = program
                .directives
                .iter()
                .map(|directive| directive.span.end)
                .max()
                .unwrap_or(0);
            let mut header = Parser::new(&allocator, "", program.source_type)
                .parse()
                .program;
            header.span = program.span;
            header.source_text = program.source_text;
            header.comments.extend(
                program
                    .comments
                    .iter()
                    .filter(|comment| comment.span.end <= last_header)
                    .map(|comment| comment.clone_in(&allocator)),
            );
            header.hashbang = program.hashbang.clone_in(&allocator);
            header.directives = program.directives.clone_in(&allocator);
            let header = Codegen::new().with_options(options).build(&header).code;
            if !generated.code.starts_with(&header) {
                return Err(Error::new(
                    Status::GenericFailure,
                    "generated helper header mismatch",
                ));
            }
            header.len()
        } else {
            0
        };
    let header = &generated.code[..insertion];
    let insertion_line = header.bytes().filter(|byte| *byte == b'\n').count() as u32;
    let insertion_column = header
        .rsplit('\n')
        .next()
        .unwrap_or("")
        .encode_utf16()
        .count() as u32;
    let generated_line_offset = prefix.map_or(0, |prefix| {
        prefix.bytes().filter(|byte| *byte == b'\n').count() as u32
    });
    let map = generated.map.ok_or_else(|| {
        Error::new(
            Status::GenericFailure,
            "native preflight map was not emitted",
        )
    })?;
    let names: Vec<Rc<str>> = map.get_names().map(Rc::from).collect();
    let tokens = map.get_tokens();
    let mut words = Vec::with_capacity(tokens.size_hint().0 * 5);
    let emitted_last_line =
        u32::try_from(generated.code.bytes().filter(|byte| *byte == b'\n').count())
            .ok()
            .and_then(|line| line.checked_add(generated_line_offset))
            .ok_or_else(|| {
                Error::new(
                    Status::GenericFailure,
                    "generated output has too many lines",
                )
            })?;
    let mut last_segment_line = None;
    let mut prefix_unmapped = false;
    for token in tokens {
        let after_prefix = prefix.is_some()
            && (token.get_dst_line(), token.get_dst_col()) >= (insertion_line, insertion_column);
        if after_prefix && !prefix_unmapped {
            push_codegen_segment(
                &mut words,
                [insertion_line, insertion_column, u32::MAX, u32::MAX, 0],
            );
            for line in 1..generated_line_offset {
                push_codegen_segment(
                    &mut words,
                    [insertion_line + line, 0, u32::MAX, u32::MAX, 0],
                );
            }
            prefix_unmapped = true;
        }
        let generated_line = token
            .get_dst_line()
            .checked_add(if after_prefix {
                generated_line_offset
            } else {
                0
            })
            .ok_or_else(|| {
                Error::new(Status::GenericFailure, "generated source-map line overflow")
            })?;
        let generated_column = token.get_dst_col()
            - if after_prefix && token.get_dst_line() == insertion_line {
                insertion_column
            } else {
                0
            };
        // Generated punctuation must close the preceding mapped span instead of
        // inheriting its source position. For duplicate positions, the later
        // codegen token is authoritative.
        if token.get_source_id().is_some() {
            push_codegen_segment(
                &mut words,
                [
                    generated_line,
                    generated_column,
                    token.get_src_line(),
                    token.get_src_col(),
                    token.get_name_id().map_or(0, |id| id + 1),
                ],
            );
        } else {
            push_codegen_segment(
                &mut words,
                [generated_line, generated_column, u32::MAX, u32::MAX, 0],
            );
        }
        last_segment_line = Some(generated_line);
    }
    // Codegen normally terminates output with a newline but has no mapped token
    // on the resulting empty line. Retain that line explicitly as unmapped so a
    // later EOF edit cannot interpolate a stale mapping across the boundary.
    if !generated.code.is_empty() && last_segment_line.is_none_or(|line| line < emitted_last_line) {
        push_codegen_segment(&mut words, [emitted_last_line, 0, u32::MAX, u32::MAX, 0]);
    }
    if let Some(prefix) = prefix {
        generated.code.insert_str(insertion, prefix);
    }
    Ok((
        generated.code,
        DecodedLayer {
            words,
            names,
            last_generated_line: emitted_last_line,
        },
    ))
}

fn compile_options(
    options: &NativePreflightOptions,
    runtime_policy: Option<&RuntimeHelperPolicy>,
) -> Result<TransformOptions> {
    let mut compiled = TransformOptions {
        jsx: JsxOptions::disable(),
        ..TransformOptions::default()
    };
    compiled.injected_dependencies = match options.injected_dependencies.as_deref() {
        None => None,
        Some("import") => Some(true),
        Some("require") => Some(false),
        Some(value) => {
            return Err(Error::new(
                Status::InvalidArg,
                format!("Invalid injectedDependencies: {value}"),
            ));
        }
    };
    if options.react_refresh == Some(true) {
        compiled.jsx.refresh = Some(ReactRefreshOptions {
            refresh_reg: options
                .react_refresh_reg
                .clone()
                .unwrap_or_else(|| "$RefreshReg$".into()),
            refresh_sig: options
                .react_refresh_sig
                .clone()
                .unwrap_or_else(|| "$RefreshSig$".into()),
            emit_full_signatures: options.react_refresh_emit_full_signatures.unwrap_or(false),
        });
    }
    #[cfg(feature = "react_compiler")]
    if options.react_compiler == Some(true) {
        let compilation_mode = options
            .react_compiler_compilation_mode
            .as_deref()
            .unwrap_or("infer")
            .parse::<CompilationMode>()
            .map_err(|()| {
                Error::new(Status::InvalidArg, "invalid React Compiler compilationMode")
            })?;
        let panic_threshold = options
            .react_compiler_panic_threshold
            .as_deref()
            .unwrap_or("none")
            .parse::<PanicThreshold>()
            .map_err(|()| {
                Error::new(Status::InvalidArg, "invalid React Compiler panicThreshold")
            })?;
        let target = match options.react_compiler_target.as_deref().unwrap_or("19") {
            value @ ("17" | "18" | "19") => CompilerTarget::Version(value.into()),
            _ => {
                return Err(Error::new(
                    Status::InvalidArg,
                    "invalid React Compiler target",
                ));
            }
        };
        let mut opt_out_directives = vec!["use no memo".into(), "use no forget".into()];
        for directive in options
            .react_compiler_custom_opt_out_directives
            .iter()
            .flatten()
        {
            if !opt_out_directives.contains(directive) {
                opt_out_directives.push(directive.clone());
            }
        }
        let environment = oxc_react_compiler::EnvironmentConfig {
            enable_reset_cache_on_source_file_changes: options
                .react_compiler_enable_reset_cache_on_source_file_changes,
            ..oxc_react_compiler::EnvironmentConfig::default()
        };
        compiled.react_compiler = Some(ReactCompilerOptions {
            injected_dependencies: compiled.injected_dependencies,
            compilation_mode,
            panic_threshold,
            target,
            // Oxc 0.141 treats this list as a replacement despite documenting it
            // as additions. Preserve the upstream defaults in the conformance layer.
            custom_opt_out_directives: Some(opt_out_directives),
            environment,
            ..ReactCompilerOptions::default()
        });
    }
    compiled.env.es2026.explicit_resource_management =
        options.explicit_resource_management == Some(true);
    // Selecting `classes` hands every class to the source-level rewrite, which
    // lowers its fields, static blocks and private members along with it. Oxc's
    // class-feature transforms then have nothing left to visit, and the
    // assumptions that configure them are read by passes that were never meant
    // to act on them — `set_public_class_fields` is what makes Oxc's TypeScript
    // strip lower `static x = 1` into a static block. Neither is selected here.
    let class_features_owned_by_rewrite = options.classes == Some(true);
    compiled.env.es2022.class_static_block =
        options.class_static_block == Some(true) && !class_features_owned_by_rewrite;
    compiled.env.es2021.logical_assignment_operators =
        options.logical_assignment_operators == Some(true);
    compiled.env.es2020.optional_chaining = options.optional_chaining == Some(true);
    compiled.env.es2020.nullish_coalescing_operator =
        options.nullish_coalescing_operator == Some(true);
    compiled.env.es2020.export_namespace_from = options.export_namespace_from == Some(true);
    compiled.env.es2019.optional_catch_binding = options.optional_catch_binding == Some(true);
    compiled.env.es2018.async_generator_functions = options.async_generator_functions == Some(true);
    compiled.env.es2017.async_to_generator = options.async_functions == Some(true);
    compiled.env.es2016.exponentiation_operator = options.exponentiation_operator == Some(true);
    if options.object_rest_spread == Some(true) {
        // Focused passes own ordered patterns and object expressions. Oxc's
        // default/spec pass completes flat rest declarations, assignments, and
        // parameters. Oxc rejects `loose` and `useBuiltIns` at construction time,
        // so keep its options at defaults.
        compiled.env.es2018.object_rest_spread = Some(Default::default());
    }
    // NOTE: Public fields use spec semantics while private fields use the loose
    // representation. The focused class pass owns private syntax, so the
    // historical Babel plugin requirement that every `loose` option agree is
    // neither necessary nor representative of the selected transform semantics.
    if options.class_properties == Some(true) && !class_features_owned_by_rewrite {
        // `ClassProperties::new` already reads `loose` into both
        // `set_public_class_fields` and `private_fields_as_properties`, and only
        // ORs the assumptions of the same name on top
        // (`es2022/class_properties/mod.rs:296,320`). Setting them here would add
        // nothing for this plugin and would put `set_public_class_fields` where
        // Oxc's TypeScript strip can read it — which is the one other place that
        // does, and which lowers class fields of its own accord when it sees it.
        let loose = options.class_properties_loose.unwrap_or(false);
        compiled.env.es2022.class_properties =
            Some(oxc_transformer::ClassPropertiesOptions { loose });
    }
    let mut nullish_loose: Option<bool> = None;
    for (enabled, loose) in [
        (options.optional_chaining, options.optional_chaining_loose),
        (
            options.nullish_coalescing_operator,
            options.nullish_coalescing_operator_loose,
        ),
    ] {
        if enabled == Some(true) {
            let loose = loose.unwrap_or(false);
            if nullish_loose.is_some_and(|selected| selected != loose) {
                return Err(Error::new(
                    Status::InvalidArg,
                    "optionalChaining and nullishCoalescingOperator must use the same loose value",
                ));
            }
            nullish_loose = Some(loose);
        }
    }
    // `no_document_all` is an assumption about the whole program, and the only
    // transforms that read it are optional chaining
    // (`es2020/optional_chaining.rs`) and the optional chain that class
    // properties builds around a private field
    // (`es2022/class_properties/private_field.rs:1626`). Oxc's nullish
    // coalescing does not read it at all, so deriving it from that option's
    // `loose` would leave the nullish output untouched while quietly loosening
    // two transforms the caller did not configure. The validation above already
    // requires the two `loose` values to agree wherever both are selected, so
    // reading only optional chaining's changes nothing when they are.
    if options.optional_chaining == Some(true) {
        compiled.assumptions.no_document_all = options.optional_chaining_loose.unwrap_or(false);
    }
    compiled.env.regexp.sticky_flag = options.regexp_sticky == Some(true);
    compiled.env.regexp.unicode_flag = options.regexp_unicode == Some(true);
    compiled.env.regexp.unicode_property_escapes =
        options.regexp_unicode_property_escapes == Some(true);
    compiled.env.regexp.dot_all_flag = options.regexp_dot_all == Some(true);
    // The focused RegExp pass owns named groups. Oxc's pass also treats escaped
    // `\(?<...>` text as a group candidate, producing a semantic mismatch.
    compiled.env.regexp.named_capture_groups = false;
    // Lookbehind and match indices have no semantics-preserving syntax-only
    // lowering. Selecting either option explicitly retains the native syntax.
    compiled.env.regexp.look_behind_assertions = false;
    compiled.env.regexp.match_indices = false;
    // The focused RegExp pass owns Unicode set notation so unsupported set
    // grammar yields a precise diagnostic instead of surviving postcondition.
    compiled.env.regexp.set_notation = false;
    match options.typescript.as_deref() {
        None => {}
        Some("strip") => {}
        Some(value) => {
            return Err(Error::new(
                Status::InvalidArg,
                format!("invalid native TypeScript transform: {value}"),
            ));
        }
    }
    match options.jsx.as_deref() {
        None | Some("preserve") => {}
        Some(
            mode @ ("classic"
            | "classic-development"
            | "automatic"
            | "automatic-if-present"
            | "automatic-development"),
        ) => {
            let refresh = compiled.jsx.refresh.take();
            compiled.jsx = JsxOptions::enable();
            compiled.jsx.refresh = refresh;
            compiled.jsx.runtime = if matches!(mode, "classic" | "classic-development") {
                JsxRuntime::Classic
            } else {
                JsxRuntime::Automatic
            };
            compiled.jsx.development =
                matches!(mode, "classic-development" | "automatic-development");
            compiled.jsx.pure = options.jsx_pure.unwrap_or(!matches!(
                mode,
                "classic-development" | "automatic-development"
            ));
            compiled.jsx.throw_if_namespace = options.jsx_throw_if_namespace.unwrap_or(true);
            compiled.jsx.import_source = options.jsx_import_source.clone();
            compiled.jsx.pragma = options.jsx_pragma.clone();
            compiled.jsx.pragma_frag = options.jsx_pragma_frag.clone();
            compiled.jsx.conform();
        }
        Some(value) => {
            return Err(Error::new(
                Status::InvalidArg,
                format!("invalid native JSX transform: {value}"),
            ));
        }
    }
    match options.helpers_mode.as_deref().unwrap_or("runtime") {
        "runtime" => {
            let all_available =
                runtime_policy.is_some_and(|policy| policy.all_generated_available());
            compiled.helper_loader.mode = if all_available {
                HelperLoaderMode::Runtime
            } else {
                HelperLoaderMode::External
            };
        }
        "inline" => compiled.helper_loader.mode = HelperLoaderMode::External,
        value => {
            return Err(Error::new(
                Status::InvalidArg,
                format!("invalid native helper mode: {value}"),
            ));
        }
    }
    compiled.helper_loader.module_name = options
        .helpers_module_name
        .clone()
        .unwrap_or_else(|| "@babel/runtime".into())
        .into();
    Ok(compiled)
}

#[derive(Default)]
struct DecoratorDetector {
    found: bool,
    in_expression: bool,
    expression_decorator: bool,
}

struct JsxDetector(bool);

fn reserve_prepass_name(preferred: &str, reserved: &mut FxHashSet<String>) -> String {
    if reserved.insert(preferred.to_owned()) {
        return preferred.to_owned();
    }
    let mut suffix = 2;
    loop {
        let candidate = format!("{preferred}{suffix}");
        if reserved.insert(candidate.clone()) {
            return candidate;
        }
        suffix += 1;
    }
}

fn decorator_helpers(
    decorate_name: &str,
    decorate_param_name: &str,
    decorate: bool,
    decorate_param: bool,
) -> CustomHelperRequests {
    let mut requests = CustomHelperRequests::default();
    if decorate {
        requests.materialize_custom(CustomHelper::LegacyDecorate, decorate_name);
    }
    if decorate_param {
        requests.materialize_custom(CustomHelper::LegacyDecorateParam, decorate_param_name);
    }
    requests
}

struct DecoratorHelperReferenceRewriter<'a, 'n> {
    references: &'n FxHashSet<Address>,
    allocator: &'a Allocator,
    decorate_name: &'n str,
    decorate_param_name: &'n str,
}

impl<'a> VisitMut<'a> for DecoratorHelperReferenceRewriter<'a, '_> {
    fn visit_expression(&mut self, expression: &mut Expression<'a>) {
        let Expression::StaticMemberExpression(member) = expression else {
            walk_mut::walk_expression(self, expression);
            return;
        };
        if !self.references.contains(&member.object.address()) {
            walk_mut::walk_expression(self, expression);
            return;
        }
        let replacement = match member.property.name.as_str() {
            "decorate" => self.decorate_name,
            "decorateParam" => self.decorate_param_name,
            _ => {
                walk_mut::walk_expression(self, expression);
                return;
            }
        };
        *expression = oxc_ast::ast::Expression::new_identifier(
            member.span,
            self.allocator.alloc_str(replacement),
            &AstBuilder::new(self.allocator),
        );
    }
}

impl<'a> Visit<'a> for JsxDetector {
    fn enter_node(&mut self, kind: AstKind<'a>) {
        self.0 |= matches!(kind, AstKind::JSXElement(_) | AstKind::JSXFragment(_));
    }
}

impl<'a> Visit<'a> for DecoratorDetector {
    fn visit_class(&mut self, class: &Class<'a>) {
        let previous = self.in_expression;
        self.in_expression = class.is_expression();
        walk::walk_class(self, class);
        self.in_expression = previous;
    }

    fn visit_decorator(&mut self, decorator: &Decorator<'a>) {
        self.found = true;
        self.expression_decorator |= self.in_expression;
        walk::walk_decorator(self, decorator);
    }
}

#[derive(Default)]
struct PostconditionDetector {
    check_regexp: bool,
    check_classes: bool,
    check_destructuring: bool,
    check_parameters: bool,
    unicode: bool,
    unicode_property: bool,
    dot_all: bool,
    named_capture_groups: bool,
    unicode_sets: bool,
    classes: bool,
    destructuring: bool,
    parameters: bool,
}

impl PostconditionDetector {
    fn is_active(&self) -> bool {
        self.check_regexp || self.check_classes || self.check_destructuring || self.check_parameters
    }

    fn failure_reason(&self, options: &NativePreflightOptions) -> Option<&'static str> {
        if options.regexp_unicode == Some(true) && self.unicode {
            Some("regexp-unicode-postcondition-failed")
        } else if options.regexp_unicode_property_escapes == Some(true) && self.unicode_property {
            Some("regexp-unicode-property-escapes-postcondition-failed")
        } else if options.regexp_dot_all == Some(true) && self.dot_all {
            Some("regexp-dot-all-postcondition-failed")
        } else if options.regexp_named_capture_groups == Some(true) && self.named_capture_groups {
            Some("regexp-named-capture-groups-postcondition-failed")
        } else if options.regexp_unicode_sets == Some(true) && self.unicode_sets {
            Some("regexp-unicode-sets-postcondition-failed")
        } else if self.check_destructuring && self.destructuring {
            Some("destructuring-postcondition-failed")
        } else if self.check_parameters && self.parameters {
            Some("parameters-postcondition-failed")
        } else {
            None
        }
    }
}

impl<'a> Visit<'a> for PostconditionDetector {
    fn visit_reg_exp_literal(&mut self, literal: &RegExpLiteral<'a>) {
        if !self.check_regexp {
            return;
        }
        self.unicode |= literal.regex.flags.contains(RegExpFlags::U);
        self.dot_all |= literal.regex.flags.contains(RegExpFlags::S);
        self.unicode_sets |= literal.regex.flags.contains(RegExpFlags::V);
        let remainder = literal.regex.pattern.text.as_str();
        self.unicode_property |= super::regexp::pattern_has_unicode_property(remainder);
        self.named_capture_groups |= literal
            .regex
            .pattern
            .pattern
            .as_deref()
            .is_some_and(super::regexp::pattern_has_named_group);
        walk::walk_reg_exp_literal(self, literal);
    }

    fn visit_class(&mut self, class: &Class<'a>) {
        if self.check_classes {
            self.classes = true;
            return;
        }
        walk::walk_class(self, class);
    }

    fn visit_variable_declarator(&mut self, declarator: &VariableDeclarator<'a>) {
        self.destructuring |= self.check_destructuring && !declarator.id.is_binding_identifier();
        walk::walk_variable_declarator(self, declarator);
    }

    fn visit_catch_clause(&mut self, clause: &CatchClause<'a>) {
        self.destructuring |= self.check_destructuring
            && clause
                .param
                .as_ref()
                .is_some_and(|param| !param.pattern.is_binding_identifier());
        walk::walk_catch_clause(self, clause);
    }

    fn visit_assignment_target_pattern(&mut self, pattern: &AssignmentTargetPattern<'a>) {
        self.destructuring |= self.check_destructuring;
        walk::walk_assignment_target_pattern(self, pattern);
    }

    fn visit_formal_parameters(&mut self, parameters: &FormalParameters<'a>) {
        use oxc_ecmascript::IsSimpleParameterList;
        if self.check_parameters && !parameters.is_simple_parameter_list() {
            self.parameters = true;
            return;
        }
        walk::walk_formal_parameters(self, parameters);
    }
}

#[derive(Default)]
struct ClassFeaturesUnsupportedDetector {
    private_methods: bool,
    private_in: bool,
    check_private_methods: bool,
    check_private_in: bool,
}

impl ClassFeaturesUnsupportedDetector {
    fn has_unsupported_syntax(&self) -> bool {
        (self.check_private_methods && self.private_methods)
            || (self.check_private_in && self.private_in)
    }
}

impl<'a> Visit<'a> for ClassFeaturesUnsupportedDetector {
    fn visit_method_definition(&mut self, method: &MethodDefinition<'a>) {
        if matches!(method.key, PropertyKey::PrivateIdentifier(_)) {
            self.private_methods = true;
            if !self.check_private_in {
                return;
            }
        }
        walk::walk_method_definition(self, method);
    }

    fn visit_private_in_expression(&mut self, expression: &PrivateInExpression<'a>) {
        self.private_in = true;
        if !self.check_private_methods {
            return;
        }
        walk::walk_private_in_expression(self, expression);
    }
}

// Only generated fragments enter this visitor: user calls to require are untouched.
struct HelperImportRewriter<'a, 'r> {
    allocator: &'a Allocator,
    reservations: &'r mut SourceNameReservations,
    imports: Vec<(String, String)>,
}

impl<'a> VisitMut<'a> for HelperImportRewriter<'a, '_> {
    fn visit_expression(&mut self, expression: &mut Expression<'a>) {
        if let Expression::CallExpression(call) = expression
            && matches!(&call.callee, Expression::Identifier(id) if id.name == "require")
            && call.arguments.len() == 1
            && let Argument::StringLiteral(path) = &call.arguments[0]
            && path.value.starts_with("@babel/runtime/helpers/")
        {
            let binding = if let Some((_, binding)) = self
                .imports
                .iter()
                .find(|(name, _)| name == path.value.as_str())
            {
                binding.clone()
            } else {
                let binding = self.reservations.reserve("_babelHelper");
                self.imports.push((path.value.to_string(), binding.clone()));
                binding
            };
            *expression = oxc_ast::ast::Expression::new_identifier(
                Span::default(),
                self.allocator.alloc_str(&binding),
                &AstBuilder::new(self.allocator),
            );
            return;
        }
        walk_mut::walk_expression(self, expression);
    }
}

fn declaration_modifier(kind: AstKind<'_>) -> Option<bool> {
    Some(match kind {
        AstKind::VariableDeclaration(node) => node.declare,
        AstKind::Function(node) => node.declare,
        AstKind::Class(node) => node.declare,
        AstKind::TSEnumDeclaration(node) => node.declare,
        AstKind::TSNamespaceDeclaration(node) => node.declare,
        AstKind::TSExternalModuleDeclaration(node) => node.declare,
        AstKind::TSInterfaceDeclaration(node) => node.declare,
        AstKind::TSTypeAliasDeclaration(node) => node.declare,
        _ => return None,
    })
}

fn has_helper_global_collision(scoping: &Scoping, globals: &rustc_hash::FxHashSet<&str>) -> bool {
    let bindings = scoping.get_bindings(scoping.root_scope_id());
    globals.iter().any(|name| bindings.contains_key(*name))
}

#[derive(Default)]
struct BindingOrigins {
    block_scoping: bool,
    script: bool,
    dynamic: FxHashSet<Address>,
    lowered_lets: Vec<Address>,
}

// A class declaration creates both the mutable outer binding and the
// immutable self binding. Restore its name before static initialization or,
// for classes without static effects, immediately after the declaration.
fn restore_class_name<'a>(
    ast: &AstBuilder<'a>,
    class: &mut Class<'a>,
    local: &str,
    reservations: &mut SourceNameReservations,
) -> Option<Statement<'a>> {
    use oxc_ast::ast::ClassElement;
    let name = class.id.as_ref()?.name;
    let elements = &mut class.body.body;
    let has_static_init = elements.iter().any(|element| {
        element.is_static_block()
            || (element.r#static() && !matches!(element, ClassElement::MethodDefinition(_)))
    });
    let target = if has_static_init { "this" } else { local };
    // Methods (including computed getters) can override the built-in name.
    // Inspect the descriptor without calling an authored accessor.
    let guard = if elements.iter().any(|element| {
        matches!(element,
        ClassElement::MethodDefinition(method) if method.r#static &&
            (method.computed || method.key.static_name().as_deref() == Some("name")))
    }) {
        format!("Object.getOwnPropertyDescriptor({target},'name').value==='{local}'&&")
    } else {
        String::new()
    };
    let call = format!(
        "{guard}Object.defineProperty({target},'name',{{value:'{name}',configurable:true}})"
    );
    // Match the syntax that survived lowering. A private field can run the
    // restoration on targets where static blocks have already been lowered.
    let source = if !has_static_init {
        format!("{call};")
    } else if elements.iter().any(ClassElement::is_static_block) {
        format!("class C {{ static {{ {call}; }} }}")
    } else {
        let key = reservations.reserve("_className");
        format!("class C {{ static #{key} = {call}; }}")
    };
    let allocator = ast.allocator();
    let mut parsed =
        Parser::new(allocator, allocator.alloc_str(&source), SourceType::cjs()).parse();
    SyntheticSpanZeroer.visit_program(&mut parsed.program);
    let restore = parsed.program.body.pop().expect("class name restoration");
    if let Statement::ClassDeclaration(mut shell) = restore {
        elements.insert(0, shell.body.body.pop().expect("class name initializer"));
        None
    } else {
        Some(restore)
    }
}

/// Keep Babel's free globals free when embedding its module bodies in the source
/// program. Rename only colliding program bindings, preserving reference identity
/// and public export names. Nested source bindings cannot capture root helpers.
fn protect_helper_globals<'a>(
    allocator: &'a Allocator,
    program: &mut Program<'a>,
    globals: &rustc_hash::FxHashSet<&str>,
    reservations: &mut SourceNameReservations,
    scoping: &Scoping,
    generated_references: &[Address],
    origins: &BindingOrigins,
) -> String {
    use oxc_ast::ast::{
        ClassType, ExportDefaultDeclarationKind, FunctionType, VariableDeclarationKind,
    };
    let mut renames = FxHashMap::default();
    if !has_helper_global_collision(scoping, globals) {
        return String::new();
    }
    let bindings = scoping.get_bindings(scoping.root_scope_id());
    // Type erasure and DCE can remove declarations. A surviving var can share
    // a symbol with a removed function, so its flags alone cannot prove that
    // a hoisted function exists when the name restoration runs.
    struct RuntimeBindings<'s> {
        scoping: &'s Scoping,
        symbols: FxHashSet<oxc_semantic::SymbolId>,
        functions: FxHashSet<oxc_semantic::SymbolId>,
        bare_vars: FxHashSet<oxc_semantic::SymbolId>,
        script: bool,
        lowered_lets: FxHashSet<Address>,
        ambient_depth: u32,
    }
    impl<'a> Visit<'a> for RuntimeBindings<'_> {
        fn enter_node(&mut self, kind: AstKind<'a>) {
            if declaration_modifier(kind) == Some(true)
                || matches!(
                    kind,
                    AstKind::TSGlobalDeclaration(_)
                        | AstKind::TSTypeAliasDeclaration(_)
                        | AstKind::TSInterfaceDeclaration(_)
                )
                || matches!(kind, AstKind::Function(node) if node.body.is_none())
            {
                self.ambient_depth += 1;
            }
            if self.ambient_depth != 0 {
                return;
            }
            if let AstKind::VariableDeclarator(decl) = kind
                && self.script
                && decl.init.is_none()
                && let BindingPattern::BindingIdentifier(id) = &decl.id
                && let Some(symbol) = id.symbol_id.get()
                && self.scoping.symbol_scope_id(symbol) == self.scoping.root_scope_id()
                && self
                    .scoping
                    .symbol_flags(symbol)
                    .is_function_scoped_declaration()
                && !self.lowered_lets.contains(&decl.id.address())
            {
                self.bare_vars.insert(symbol);
            }
            if let AstKind::Function(function) = kind
                && function.r#type == FunctionType::FunctionDeclaration
                && let Some(symbol) = function.id.as_ref().and_then(|id| id.symbol_id.get())
            {
                self.functions.insert(symbol);
            }
            if let AstKind::BindingIdentifier(id) = kind
                && let Some(symbol) = id.symbol_id.get()
            {
                let flags = self.scoping.symbol_flags(symbol);
                if flags.is_value() || (flags.is_import() && !flags.is_type_import()) {
                    self.symbols.insert(symbol);
                }
            }
        }
        fn leave_node(&mut self, kind: AstKind<'a>) {
            if declaration_modifier(kind) == Some(true)
                || matches!(
                    kind,
                    AstKind::TSGlobalDeclaration(_)
                        | AstKind::TSTypeAliasDeclaration(_)
                        | AstKind::TSInterfaceDeclaration(_)
                )
                || matches!(kind, AstKind::Function(node) if node.body.is_none())
            {
                self.ambient_depth -= 1;
            }
        }
    }
    let mut runtime = RuntimeBindings {
        scoping,
        symbols: FxHashSet::default(),
        functions: FxHashSet::default(),
        bare_vars: FxHashSet::default(),
        script: origins.script,
        // Index only on an actual script collision. Ordinary block lowering
        // just appends bare binding addresses during its existing traversal.
        lowered_lets: if origins.script {
            origins.lowered_lets.iter().copied().collect()
        } else {
            FxHashSet::default()
        },
        ambient_depth: 0,
    };
    runtime.visit_program(program);
    for name in globals {
        if let Some(symbol) = bindings.get(*name)
            && runtime.symbols.contains(symbol)
        {
            renames.insert(*symbol, reservations.reserve(&format!("_{name}")));
        }
    }
    if renames.is_empty() {
        return String::new();
    }
    if !origins.dynamic.is_empty() {
        block_scoping::preserve_dynamic_bindings(
            allocator,
            program,
            &origins.dynamic,
            &mut renames,
        );
        if renames.is_empty() {
            return String::new();
        }
    }
    // Declarations are hoisted. Restore the configurable name before any
    // authored statement can inspect it, including calls before the definition.
    let mut names = String::new();
    if renames.keys().any(|id| {
        runtime.functions.contains(id)
            || (origins.block_scoping && scoping.symbol_flags(*id).is_class())
    }) {
        if let Some(&id) = bindings.get("Object")
            && runtime.symbols.contains(&id)
        {
            renames
                .entry(id)
                .or_insert_with(|| reservations.reserve("_Object"));
        }
        for (&id, local) in &renames {
            if runtime.functions.contains(&id) {
                let name = scoping.symbol_name(id);
                let _ = writeln!(
                    names,
                    "Object.defineProperty({local},'name',{{value:'{name}',configurable:true}});"
                );
            }
        }
    }
    // A bare script var starts with the existing global property. Seed its
    // isolated binding before user code, even if the declaration comes later.
    for symbol in runtime.bare_vars.difference(&runtime.functions) {
        if let Some(local) = renames.get(symbol) {
            let name = scoping.symbol_name(*symbol);
            let _ = writeln!(
                names,
                "var {local}=typeof {name}==='undefined'?void 0:{name};"
            );
        }
    }
    let mut exports = String::new();
    let ast = AstBuilder::new(allocator);
    let mut after_classes = Vec::new();
    for (index, statement) in program.body.iter_mut().enumerate() {
        if let Statement::ExportDeclaration(export) = statement {
            let declaration = &export.declaration;
            let mut bindings = Vec::new();
            oxc_ecmascript::BoundNames::bound_names(declaration, &mut |id| {
                if let Some(symbol) = id.symbol_id.get() {
                    bindings.push((id.name.to_string(), symbol));
                }
            });
            if bindings.iter().any(|(_, id)| renames.contains_key(id)) {
                for (name, id) in bindings {
                    let local = renames.get(&id).map_or(name.as_str(), String::as_str);
                    let _ = write!(exports, "export {{{local} as {name}}};");
                }
                *statement = export
                    .declaration
                    .take_in(&AstBuilder::new(allocator))
                    .into();
            }
        }
        // A class needs its original inner name during static initialization.
        // Give only the mutable outer binding the collision-free name.
        let (class, default) = match statement {
            Statement::ClassDeclaration(class) => (class, false),
            Statement::ExportDefaultDeclaration(export) => {
                let ExportDefaultDeclarationKind::ClassDeclaration(class) = &mut export.declaration
                else {
                    continue;
                };
                (class, true)
            }
            _ => continue,
        };
        if let Some(symbol) = class.id.as_ref().and_then(|id| id.symbol_id.get())
            && let Some(local) = renames.get(&symbol)
        {
            if default {
                let _ = write!(exports, "export {{{local} as default}};");
            }
            if origins.block_scoping {
                // Keep a declaration for its TDZ without reintroducing let.
                // Default exports must continue to follow outer assignments.
                if let Some(restore) = restore_class_name(&ast, class, local, reservations) {
                    after_classes.push((index, restore));
                }
                if default {
                    *statement =
                        Statement::ClassDeclaration(ArenaBox::new_in(class.take_in(&ast), &ast));
                }
                continue;
            }
            class.r#type = ClassType::ClassExpression;
            *statement = Statement::VariableDeclaration(super::classes::direct_class_variable(
                &ast,
                class.span,
                local,
                VariableDeclarationKind::Let,
                None,
                Expression::ClassExpression(ArenaBox::new_in(class.take_in(&ast), &ast)),
            ));
        }
    }
    for (index, restore) in after_classes.into_iter().rev() {
        program.body.insert(index + 1, restore);
    }
    struct Renamer<'a, 's> {
        allocator: &'a Allocator,
        scoping: &'s Scoping,
        renames: &'s FxHashMap<oxc_semantic::SymbolId, String>,
        generated_references: &'s FxHashSet<Address>,
        inner_class: Option<oxc_semantic::SymbolId>,
    }
    impl<'a> Renamer<'a, '_> {
        fn renames_reference(&self, id: &IdentifierReference<'a>) -> bool {
            id.reference_id
                .get()
                .and_then(|reference| self.scoping.get_reference(reference).symbol_id())
                .is_some_and(|symbol| self.renames.contains_key(&symbol))
        }

        fn binding_default(&self, binding: &BindingPattern<'a>, init: &mut Expression<'a>) {
            if let BindingPattern::BindingIdentifier(id) = binding
                && id
                    .symbol_id
                    .get()
                    .is_some_and(|symbol| self.renames.contains_key(&symbol))
            {
                self.preserve_name(init, id.name.as_str());
            }
        }

        fn assignment_default(&self, target: &AssignmentTarget<'a>, init: &mut Expression<'a>) {
            if let AssignmentTarget::AssignmentTargetIdentifier(id) = target
                && self.renames_reference(id)
            {
                self.preserve_name(init, id.name.as_str());
            }
        }

        // Property initialization performs NamedEvaluation without introducing
        // a self-binding or changing the lexical environment of an arrow.
        fn preserve_name(&self, init: &mut Expression<'a>, name: &'a str) {
            if init
                .get_inner_expression()
                .is_anonymous_function_definition()
            {
                let ast = AstBuilder::new(self.allocator);
                let span = init.span();
                let property = oxc_ast::ast::ObjectPropertyKind::new_object_property(
                    span,
                    oxc_ast::ast::PropertyKind::Init,
                    PropertyKey::new_static_identifier(span, name, ast.builder()),
                    init.take_in(&ast),
                    false,
                    false,
                    false,
                    ast.builder(),
                );
                let object = Expression::new_object_expression(
                    span,
                    oxc_allocator::Vec::from_array_in([property], &ast),
                    ast.builder(),
                );
                *init = Expression::new_static_member_expression(
                    span,
                    object,
                    oxc_ast::ast::IdentifierName::new(span, name, ast.builder()),
                    false,
                    ast.builder(),
                );
            }
        }
    }
    impl<'a> VisitMut<'a> for Renamer<'a, '_> {
        fn visit_class(&mut self, class: &mut Class<'a>) {
            let previous = self.inner_class;
            if class.r#type == ClassType::ClassExpression
                && let Some(id) = class.id.as_ref().and_then(|id| id.symbol_id.get())
                && self.renames.contains_key(&id)
            {
                self.inner_class = Some(id);
            }
            walk_mut::walk_class(self, class);
            self.inner_class = previous;
        }
        fn visit_variable_declarator(&mut self, decl: &mut VariableDeclarator<'a>) {
            if let Some(init) = &mut decl.init {
                self.binding_default(&decl.id, init);
            }
            walk_mut::walk_variable_declarator(self, decl);
        }
        fn visit_assignment_pattern(&mut self, pattern: &mut AssignmentPattern<'a>) {
            self.binding_default(&pattern.left, &mut pattern.right);
            walk_mut::walk_assignment_pattern(self, pattern);
        }
        fn visit_assignment_target_property(
            &mut self,
            property: &mut AssignmentTargetProperty<'a>,
        ) {
            if let AssignmentTargetProperty::AssignmentTargetPropertyIdentifier(shorthand) =
                property
                && self.renames_reference(&shorthand.binding)
            {
                block_scoping::expand_assignment_shorthand(self.allocator, property);
            }
            walk_mut::walk_assignment_target_property(self, property);
        }
        fn visit_assignment_target_with_default(
            &mut self,
            target: &mut AssignmentTargetWithDefault<'a>,
        ) {
            self.assignment_default(&target.binding, &mut target.init);
            walk_mut::walk_assignment_target_with_default(self, target);
        }
        fn visit_assignment_expression(
            &mut self,
            expr: &mut oxc_ast::ast::AssignmentExpression<'a>,
        ) {
            if expr.operator.is_assign() || expr.operator.is_logical() {
                self.assignment_default(&expr.left, &mut expr.right);
            }
            walk_mut::walk_assignment_expression(self, expr);
        }
        fn visit_binding_identifier(&mut self, id: &mut oxc_ast::ast::BindingIdentifier<'a>) {
            if let Some(symbol) = id.symbol_id.get()
                && Some(symbol) != self.inner_class
                && let Some(name) = self.renames.get(&symbol)
            {
                id.name = self.allocator.alloc_str(name).into();
            }
        }
        fn visit_identifier_reference(&mut self, id: &mut IdentifierReference<'a>) {
            if let Some(reference) = id.reference_id.get()
                && !self
                    .generated_references
                    .contains(&AstKind::IdentifierReference(id).address())
                && let Some(symbol) = self.scoping.get_reference(reference).symbol_id()
                && Some(symbol) != self.inner_class
                && let Some(name) = self.renames.get(&symbol)
            {
                id.name = self.allocator.alloc_str(name).into();
            }
        }
    }
    let generated_references = generated_references
        .iter()
        .copied()
        .collect::<FxHashSet<_>>();
    Renamer {
        allocator,
        scoping,
        renames: &renames,
        generated_references: &generated_references,
        inner_class: None,
    }
    .visit_program(program);
    if !exports.is_empty() {
        let parsed =
            Parser::new(allocator, allocator.alloc_str(&exports), SourceType::mjs()).parse();
        program.body.extend(parsed.program.body);
    }
    // Name restoration is fully generated. Emit it in the unmapped preamble
    // after directives instead of parsing and printing these statements again.
    names
}

struct InlineHelperRenamer<'a, 'r> {
    references: &'r FxHashSet<Address>,
    binding: &'a str,
}

// Consume Oxc's symbol IDs before block scoping or DCE can reassign them.
// Imports are always safe. Only generated variable declarations need tracking.
fn runtime_helper_declarations(
    program: &Program<'_>,
    bindings: &[(oxc_transformer::Helper, oxc_semantic::SymbolId)],
) -> FxHashSet<Address> {
    if bindings.is_empty() {
        return FxHashSet::default();
    }
    let symbols = bindings
        .iter()
        .map(|(_, symbol)| *symbol)
        .collect::<FxHashSet<_>>();
    let mut declarations = FxHashSet::default();
    for statement in &program.body {
        let Statement::VariableDeclaration(declaration) = statement else {
            continue;
        };
        for declarator in &declaration.declarations {
            if let oxc_ast::ast::BindingPattern::BindingIdentifier(binding) = &declarator.id
                && binding
                    .symbol_id
                    .get()
                    .is_some_and(|id| symbols.contains(&id))
            {
                declarations.insert(declarator.id.address());
            }
        }
    }
    declarations
}

fn is_safe_helper_preamble(
    statement: &Statement<'_>,
    runtime_declarations: &FxHashSet<Address>,
) -> bool {
    fn constant(expression: &Expression<'_>) -> bool {
        match expression {
            Expression::StringLiteral(_)
            | Expression::NumericLiteral(_)
            | Expression::BooleanLiteral(_)
            | Expression::NullLiteral(_)
            | Expression::BigIntLiteral(_) => true,
            Expression::ArrayExpression(array) => array.elements.iter().all(|element| {
                matches!(element, oxc_ast::ast::ArrayExpressionElement::Elision(_))
                    || element.as_expression().is_some_and(constant)
            }),
            _ => false,
        }
    }
    match statement {
        Statement::ImportDeclaration(_)
        | Statement::FunctionDeclaration(_)
        | Statement::EmptyStatement(_) => true,
        Statement::VariableDeclaration(declaration) => {
            declaration.declarations.iter().all(|declarator| {
                runtime_declarations.contains(&declarator.id.address())
                    || (matches!(
                        declarator.id,
                        oxc_ast::ast::BindingPattern::BindingIdentifier(_)
                    ) && declarator.init.as_ref().is_none_or(constant))
            })
        }
        _ => false,
    }
}

struct ObjectRestLooseCompletionRewriter<'a> {
    allocator: &'a Allocator,
    references: FxHashSet<Address>,
    runtime_bindings: FxHashSet<oxc_semantic::SymbolId>,
}

impl<'a> ObjectRestLooseCompletionRewriter<'a> {
    fn new(allocator: &'a Allocator, transformed: &oxc_transformer::TransformerReturn) -> Self {
        Self {
            allocator,
            references: transformed
                .external_helper_references
                .iter()
                .copied()
                .collect(),
            runtime_bindings: transformed
                .runtime_helper_bindings
                .iter()
                .filter_map(|(helper, symbol)| {
                    (*helper == oxc_transformer::Helper::ObjectWithoutProperties).then_some(*symbol)
                })
                .collect(),
        }
    }

    fn rewrite_source(&self, literal: &mut StringLiteral<'a>) {
        let replacement = format!("{}Loose", literal.value.as_str());
        literal.value = self.allocator.alloc_str(&replacement).into();
        literal.raw = None;
    }
}

impl<'a> VisitMut<'a> for ObjectRestLooseCompletionRewriter<'a> {
    fn visit_import_declaration(&mut self, declaration: &mut oxc_ast::ast::ImportDeclaration<'a>) {
        if declaration.specifiers.iter().flatten().any(|specifier| matches!(
            specifier,
            ImportDeclarationSpecifier::ImportDefaultSpecifier(specifier)
                if specifier.local.symbol_id.get().is_some_and(|id| self.runtime_bindings.contains(&id))
        )) {
            self.rewrite_source(&mut declaration.source);
        }
        walk_mut::walk_import_declaration(self, declaration);
    }

    fn visit_variable_declarator(&mut self, declaration: &mut VariableDeclarator<'a>) {
        if let oxc_ast::ast::BindingPattern::BindingIdentifier(binding) = &declaration.id
            && binding
                .symbol_id
                .get()
                .is_some_and(|id| self.runtime_bindings.contains(&id))
            && let Some(Expression::CallExpression(call)) = &mut declaration.init
            && let Some(Argument::StringLiteral(source)) = call.arguments.first_mut()
        {
            self.rewrite_source(source);
        }
        walk_mut::walk_variable_declarator(self, declaration);
    }

    fn visit_static_member_expression(&mut self, member: &mut StaticMemberExpression<'a>) {
        if member.property.name == "objectWithoutProperties"
            && self.references.contains(&member.object.address())
        {
            member.property.name = self
                .allocator
                .alloc_str("objectWithoutPropertiesLoose")
                .into();
        }
        walk_mut::walk_static_member_expression(self, member);
    }
}

impl<'a> VisitMut<'a> for InlineHelperRenamer<'a, '_> {
    fn visit_static_member_expression(&mut self, member: &mut StaticMemberExpression<'a>) {
        if self.references.contains(&member.object.address())
            && let Expression::Identifier(identifier) = &mut member.object
        {
            identifier.name = self.binding.into();
        }
        walk_mut::walk_static_member_expression(self, member);
    }
}

struct MixedHelperReferenceRewriter<'a, 'n> {
    references: &'n FxHashSet<Address>,
    allocator: &'a Allocator,
    fallback: Option<&'n str>,
    replacements: &'n [(&'static str, Option<String>)],
}

struct SyntheticSpanZeroer;

impl<'a> VisitMut<'a> for SyntheticSpanZeroer {
    fn visit_span(&mut self, span: &mut Span) {
        *span = Span::default();
    }
}

impl<'a> VisitMut<'a> for MixedHelperReferenceRewriter<'a, '_> {
    fn visit_expression(&mut self, expression: &mut Expression<'a>) {
        let Expression::StaticMemberExpression(member) = expression else {
            walk_mut::walk_expression(self, expression);
            return;
        };
        if !self.references.contains(&member.object.address()) {
            walk_mut::walk_expression(self, expression);
            return;
        }
        let Some((_, replacement)) = self
            .replacements
            .iter()
            .find(|(name, _)| *name == member.property.name)
        else {
            walk_mut::walk_expression(self, expression);
            return;
        };
        if let Some(binding) = replacement {
            *expression = oxc_ast::ast::Expression::new_identifier(
                member.span,
                self.allocator.alloc_str(binding),
                &AstBuilder::new(self.allocator),
            );
        } else {
            member.object = oxc_ast::ast::Expression::new_identifier(
                member.object.span(),
                self.allocator
                    .alloc_str(self.fallback.expect("fallback binding exists")),
                &AstBuilder::new(self.allocator),
            );
        }
    }
}

fn unsupported(
    reason: &str,
    diagnostics: impl IntoIterator<Item = impl std::fmt::Display>,
) -> NativePreflightResult {
    NativePreflightResult {
        status: "unsupported".into(),
        function_map: None,
        changed: false,
        normalized_javascript: false,
        jsx: false,
        reason: Some(reason.into()),
        code: None,
        map: None,
        error_location: None,
        diagnostics: diagnostics
            .into_iter()
            .map(|diagnostic| diagnostic.to_string())
            .collect(),
        helpers_used: Vec::new(),
    }
}

/// Report an internal transform failure without exposing any partially rewritten
/// source or source map to the JavaScript boundary.
fn fatal(
    reason: &str,
    diagnostics: impl IntoIterator<Item = impl std::fmt::Display>,
) -> NativePreflightResult {
    NativePreflightResult {
        status: "error".into(),
        function_map: None,
        changed: false,
        normalized_javascript: false,
        jsx: false,
        reason: Some(reason.into()),
        code: None,
        map: None,
        error_location: None,
        diagnostics: diagnostics
            .into_iter()
            .map(|diagnostic| diagnostic.to_string())
            .collect(),
        helpers_used: Vec::new(),
    }
}

fn located_fatal(
    reason: &str,
    diagnostics: Vec<oxc_diagnostics::OxcDiagnostic>,
    source: &str,
) -> NativePreflightResult {
    let error_location = diagnostics.first().and_then(|diagnostic| {
        let label = diagnostic
            .labels
            .iter()
            .find(|label| label.primary())
            .or_else(|| diagnostic.labels.first())?;
        let offset = label.offset() as usize;
        if offset > source.len() || !source.is_char_boundary(offset) {
            return None;
        }
        let prefix = &source[..offset];
        let mut line = 1;
        let mut column = 0;
        let mut chars = prefix.chars().peekable();
        while let Some(character) = chars.next() {
            if character == '\r' {
                if chars.peek() == Some(&'\n') {
                    chars.next();
                }
                line += 1;
                column = 0;
            } else if matches!(character, '\n' | '\u{2028}' | '\u{2029}') {
                line += 1;
                column = 0;
            } else {
                column += character.len_utf16() as u32;
            }
        }
        Some(NativeErrorLocation { line, column })
    });
    let mut result = fatal(reason, diagnostics);
    result.error_location = error_location;
    result
}

fn identity_result(
    source: String,
    include_map: bool,
    normalized_javascript: bool,
    jsx: bool,
) -> NativePreflightResult {
    let map = include_map.then(|| {
        let last_generated_line = source.bytes().filter(|byte| *byte == b'\n').count() as u32;
        let mut words = Vec::with_capacity((last_generated_line as usize + 1) * 5);
        for line in 0..=last_generated_line {
            words.extend_from_slice(&[line, 0, line, 0, 0]);
        }
        pack_decoded_layer(&words, &[] as &[String], last_generated_line).into()
    });
    NativePreflightResult {
        status: "complete".into(),
        function_map: None,
        changed: false,
        normalized_javascript,
        jsx,
        reason: None,
        code: Some(source),
        map,
        diagnostics: Vec::new(),
        error_location: None,
        helpers_used: Vec::new(),
    }
}

#[cfg(test)]
thread_local! {
    static FUSED_REFRESHES: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loop_guard_delays_only_direct_reads_without_captures() {
        use crate::semantic::analysis::TRACE;
        for (source, fallback) in [
            ("for(const x of xs) use(x)", false),
            ("let x; for(const x of x) use(x,x,x)", false),
            ("for(let x in x) use(x)", false),
            ("for(let x of (save(()=>x),xs)) use(x)", true),
            ("for(let x of (x=xs)) use(x)", true),
            ("for(let x of x) save(()=>x)", true),
        ] {
            TRACE.with_borrow_mut(Vec::clear);
            let result = transform(
                source.into(),
                "input.js".into(),
                NativePreflightOptions {
                    block_scoping: Some(true),
                    ..Default::default()
                },
            )
            .unwrap();
            assert_eq!(result.status, "complete", "{source}");
            let events = TRACE.take();
            assert_eq!(
                events.iter().any(|e| e.0 == Build::LoopHeads),
                fallback,
                "{source} {events:?}"
            );
            if !fallback {
                assert!(
                    !events.iter().any(|e| e.0 == Build::Downstream),
                    "{events:?}"
                );
            }
            if source.contains("of x)") || source.contains("in x)") {
                assert!(result.code.unwrap().contains("_loopHead("));
            }
        }
    }

    #[test]
    fn native_only_dce_keeps_current_bindings_and_rebuilds_after_real_edits() {
        use crate::semantic::analysis::{EDITS, TRACE};
        for (source, compiler, expected) in [
            ("{let x=value; sink(x)}", false, vec![]),
            ("var {a,b}=obj; use(a)", false, vec![]),
            (
                "function f(x=1){return x} use(f)",
                false,
                vec![Build::PostBlock],
            ),
            ("const x=1; use(x?.y)", true, vec![Build::Dce]),
            ("use(true ? 1 : missing)", false, vec![Build::Dce]),
        ] {
            TRACE.with_borrow_mut(Vec::clear);
            EDITS.with_borrow_mut(Vec::clear);
            let result = transform(
                source.into(),
                "input.cjs".into(),
                NativePreflightOptions {
                    block_scoping: Some(true),
                    parameters: Some(true),
                    destructuring: Some(true),
                    optional_chaining: Some(compiler),
                    constant_folding: Some(true),
                    dead_code_elimination: Some(true),
                    optimization_module_context: Some(true),
                    ..Default::default()
                },
            )
            .unwrap();
            assert_eq!(result.status, "complete", "{source}");
            let events = TRACE.take();
            assert_eq!(
                EDITS
                    .take()
                    .iter()
                    .any(|(change, _)| *change == Change::Lowering),
                compiler,
                "{source}"
            );
            assert_eq!(
                events.iter().skip(1).map(|e| e.0).collect::<Vec<_>>(),
                expected,
                "{source} {events:?}"
            );
        }
    }

    #[test]
    fn independent_reference_paths_preserve_output_and_mapping_bytes() {
        use ReferencePath::*;
        use std::fmt::Write;
        let compare = |path, source: &str| {
            for compact in [false, true] {
                let run = || {
                    let language = path == Materialize;
                    let result = transform(
                        source.into(),
                        if language { "input.ts" } else { "input.js" }.into(),
                        NativePreflightOptions {
                            typescript: language.then(|| "strip".into()),
                            parameters: Some(true),
                            destructuring: Some(true),
                            optional_chaining: Some(true),
                            block_scoping: Some(path == SerialCaptures),
                            compact: Some(compact),
                            ..Default::default()
                        },
                    )
                    .unwrap();
                    assert_eq!(result.status, "complete", "{source}");
                    (
                        result.code,
                        result.map.map(|m| m.to_vec()),
                        result.helpers_used,
                        result.changed,
                        result.normalized_javascript,
                        result.jsx,
                        result.diagnostics,
                    )
                };
                let actual = run();
                REFERENCE_PATH.set(Some(path));
                let expected = run();
                REFERENCE_PATH.set(None);
                assert_eq!(actual, expected, "{source}");
            }
        };
        for source in [
            "function add(a: number, b: number){return a+b}",
            "export function f(){ 'x' as string; return 1; }",
            "export const value: number = 1e1000;",
            "function f(Infinity: number) {return 1e999}",
            "function f(x: number = 1) {return x}",
            "function f(x=foo()) {return x}",
            "function f(x?:number){return x}",
            "function f(a,b=a){return b}",
            "function f(x:number): number;function f(x=1){return x}",
            "const 𐐀: number = 3; use(𐐀)",
            r#""use asm"; export default function f(){return 123}"#,
            r#""use client"; export function f(){return 123}"#,
            "export type T = string; const x: number = 1;",
            "import type { T } from 'pkg'; export default function f(x:T){return x}",
            "const f = (x: number) => x;",
            "export const f = (x: number) => x + 1;",
            "export function compare(a: number, b: number) { if (a > b) return 1; return 0; }",
            "import { read, unused } from 'lib'; export const result = read(1);",
            "export const f = (x = 2) => x;",
            "export function sum(xs: number[]) { let s = 0; for (const x of xs) s += x; return s; }",
            "const f = <T,>(x:T) => x; export { f };",
            "export default function f(v: number) { while(v > 1) { v--; } return v; }",
            "export default (x: number) => (x + 1) * 2;",
            "export default function total(xs: number[]) { let n=0, s=0; for(const x of xs) ++n, s+=x; return n ? s : 0; }",
            "export function read(x: number) { if (!x) throw new TypeError('missing'); return x; }",
            "export const make = () => new Factory;",
            "export const make = () => new (new X)();",
            "export function read() { return (new X).x; }",
            "export const call = (new X)();",
            "export const wrap = new Foo(new X);",
            "export function f(x:T){ if(!x) throw new Error(); return x(), x; }",
            "function choose(x:T) { return (x(), new Factory(x)); }",
            "const fn = (x:number) => x?.value;",
            "export default function f(a = 1){ const x = a; return x; }",
        ] {
            compare(Materialize, source);
        }
        for source in [
            "function f({x}, [y]){return x?.value + y}",
            "for (let {x} of items) { use(() => x?.value) }",
            "function f({x=1}){return x?.p}",
        ] {
            compare(RebuildBindings, source);
        }
        compare(
            SerialCaptures,
            "for(let i of a)for(let j of b)for(let k of c)save(()=>[i,j,k]); function f(){for(let x of xs)for(let y of ys){save(()=>[x,y]);return x}}",
        );
        for depth in [2, 4, 8, 16, 17] {
            let mut source = String::new();
            let mut names = Vec::new();
            for i in 0..depth {
                names.push(format!("x{i}"));
                write!(
                    source,
                    "for(let x{i} of xs){{if(skip())continue;if(stop())break;"
                )
                .unwrap();
            }
            write!(source, "save(()=>[{}]);", names.join(",")).unwrap();
            source.push_str(&"}".repeat(depth));
            compare(SerialCaptures, &source);
        }
        compare(
            SerialCaptures,
            "for(let i of a)for(let j of b){save(()=>[i,j]);break} outer:for(let x of xs)for(let y of ys){save(()=>[x,y]);break outer}",
        );
    }

    #[test]
    fn language_shortcut_preserves_printed_javascript_errors() {
        for (filename, source) in [
            ("input.ts", "export {missing};"),
            ("input.ts", "let a: number; export {a}; export {a};"),
            ("input.ts", "export default 1; export default 2;"),
            ("input.ts", "export var x; export var x;"),
            ("input.ts", "function x(){} export function x(){}"),
            ("input.ts", "export function x(){} var x;"),
            ("input.cts", "export default function f() {}"),
            ("input.cts", "const z: number = 1; export default z;"),
            ("input.cts", "import {x} from 'm'; x();"),
        ] {
            let run = || {
                transform(
                    source.into(),
                    filename.into(),
                    NativePreflightOptions {
                        typescript: Some("strip".into()),
                        parameters: Some(true),
                        ..Default::default()
                    },
                )
                .err()
                .map(|error| error.reason)
            };
            let actual = run();
            REFERENCE_PATH.set(Some(ReferencePath::Materialize));
            let expected = run();
            REFERENCE_PATH.set(None);
            assert!(expected.is_some(), "{source}");
            assert_eq!(actual, expected, "{source}");
        }
    }

    #[test]
    fn language_only_output_avoids_second_parse() {
        for (source, expected) in [
            ("const x: number = 1;", 0),
            ("export type A = number", 1),
            ("function add(x: number) {return x+1}", 0),
            ("function read({x}: Input) {return x}", 1),
            ("function f(x: number = 1){return x}", 1),
            ("const x = (v: number) => v", 0),
            (
                "export function f(x:number) { if(x) return 1; return 0; }",
                0,
            ),
            ("export const f = (x=1) => x;", 1),
            (
                "export function f(x:T){ if(!x) throw new Error('missing'); return x(), x; }",
                0,
            ),
            ("import {read} from 'lib'; export const x = read(1);", 0),
        ] {
            for compact in [false, true] {
                let before = crate::syntax::parsed::parse_count();
                let result = transform(
                    source.into(),
                    "input.ts".into(),
                    NativePreflightOptions {
                        typescript: Some("strip".into()),
                        parameters: Some(true),
                        compact: Some(compact),
                        ..Default::default()
                    },
                )
                .unwrap();
                assert_eq!(result.status, "complete");
                assert_eq!(
                    crate::syntax::parsed::parse_count() - before,
                    1 + if force_semantic_rebuild() {
                        1
                    } else {
                        expected
                    },
                    "{source}"
                );
            }
        }
    }

    #[test]
    fn parameter_inputs_keep_current_bindings_until_the_compiler() {
        use crate::semantic::analysis::TRACE;
        for (source, refresh) in [
            ("function f({x},[y]){return x?.p+y}", false),
            ("function f({x=1}){return x?.p}", true),
            ("function f({x},y=2){return x?.p+y}", true),
            ("function f({x}){eval('x');return x?.p}", true),
        ] {
            TRACE.with_borrow_mut(Vec::clear);
            let result = transform(
                source.into(),
                "input.js".into(),
                NativePreflightOptions {
                    parameters: Some(true),
                    destructuring: Some(true),
                    optional_chaining: Some(true),
                    ..Default::default()
                },
            )
            .unwrap();
            assert_eq!(result.status, "complete");
            let events = TRACE.take();
            assert_eq!(
                events.iter().any(|e| e.0 == Build::Downstream),
                refresh || force_semantic_rebuild(),
                "{source} {events:?}"
            );
        }
    }

    #[test]
    fn flat_pattern_edits_avoid_downstream_reanalysis() {
        use crate::semantic::analysis::{EDITS, TRACE};
        for (source, refresh) in [
            ("const {x,y}=o; use(x,y)", false),
            ("const [x,...y]=o; use(x,y)", false),
            ("for(var {x} of xs){use(x)}", false),
            ("const {x=1}=o; use(x)", true),
            ("for(let {x} of xs){use(x)}", false),
        ] {
            TRACE.with_borrow_mut(Vec::clear);
            EDITS.with_borrow_mut(Vec::clear);
            let result = transform(
                source.into(),
                "input.js".into(),
                NativePreflightOptions {
                    destructuring: Some(true),
                    ..Default::default()
                },
            )
            .unwrap();
            assert_eq!(result.status, "complete", "{source}");
            let expected = if refresh {
                Effect::Invalidated
            } else {
                Effect::Updated
            };
            assert!(
                EDITS.take().contains(&(Change::Patterns, expected)),
                "{source}"
            );
            assert_eq!(
                TRACE
                    .take()
                    .iter()
                    .any(|event| event.0 == Build::Downstream),
                refresh,
                "{source}"
            );
        }
    }

    #[test]
    fn capture_helpers_preserve_bindings_until_indexed_work_is_required() {
        use crate::semantic::analysis::{EDITS, TRACE};
        for (source, rebuild) in [
            ("for(let x of xs){save(()=>x)}", false),
            ("for(const x of xs){save(()=>x)}", false),
            ("for(let x of xs)save(()=>x)", true),
            ("for(let x of xs){save(()=>x);break}", true),
            ("for(let x of xs){save(()=>x);eval('x')}", true),
            ("let x=1;for(let x of xs){save(()=>x)}", true),
        ] {
            TRACE.with_borrow_mut(Vec::clear);
            EDITS.with_borrow_mut(Vec::clear);
            let result = transform(
                source.into(),
                "input.js".into(),
                NativePreflightOptions {
                    block_scoping: Some(true),
                    dead_code_elimination: Some(true),
                    ..Default::default()
                },
            )
            .unwrap();
            assert_eq!(result.status, "complete", "{source}");
            let expected = rebuild || force_semantic_rebuild();
            let builds = TRACE.take();
            assert_eq!(
                builds.iter().any(|e| e.0 == Build::Captures),
                expected,
                "{source} {builds:?}"
            );
            if !expected {
                assert!(EDITS.take().contains(&(Change::Captures, Effect::Updated)));
                assert!(!builds.iter().any(|e| e.0 == Build::Dce));
            }
        }
    }

    #[test]
    fn nested_capture_batches_preserve_header_and_body_dependencies() {
        use crate::semantic::analysis::TRACE;
        for (source, rounds) in [
            (
                "for(let i=0;i<3;i++){log(i);for(let k in xs)save(()=>[i,k]);for(const v of xs)save(()=>[i,v])}",
                1,
            ),
            ("for(let k in xs)for(let i=0;i<3;i++)save(()=>[k,i])", 1),
            (
                "for(let i=0;test(()=>i);i++)for(let k in xs)save(()=>[i,k])",
                2,
            ),
            (
                "for(let i=0;i<3;i++){for(let k in xs){save(()=>[i,k]);break}}",
                1,
            ),
            (
                "for(let i of xs){if(!i)continue;for(let k of i){save(()=>[i,k]);if(k)break}}",
                1,
            ),
            (
                "outer:for(let i of xs){for(let k of i){save(()=>[i,k]);if(k)break outer}}",
                2,
            ),
            (
                "for(let i=0;i<3;i++)if(test)for(let k in xs)save(()=>[i,k])",
                2,
            ),
        ] {
            TRACE.with_borrow_mut(Vec::clear);
            let result = transform(
                source.into(),
                "input.cjs".into(),
                NativePreflightOptions {
                    block_scoping: Some(true),
                    ..Default::default()
                },
            )
            .unwrap();
            assert_eq!(result.status, "complete");
            let builds = TRACE
                .take()
                .into_iter()
                .filter(|e| e.0 == Build::Captures)
                .count();
            assert_eq!(
                builds,
                if force_semantic_rebuild() { 2 } else { rounds },
                "{source}"
            );
        }
    }

    #[test]
    fn capture_batch_excludes_unrelated_returns_before_between_and_after_loops() {
        use crate::semantic::analysis::TRACE;
        let unrelated = format!(
            "function(){{{}{}{}}}",
            "if(flag){".repeat(40),
            "return;".repeat(300),
            "}".repeat(40)
        );
        let loops = "for(let x of xs)for(let y of x)save(()=>[x,y]);";
        let source = format!("use({unrelated});{loops}use({unrelated});{loops}use({unrelated})");
        TRACE.with_borrow_mut(Vec::clear);
        let result = transform(
            source,
            "input.cjs".into(),
            NativePreflightOptions {
                block_scoping: Some(true),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(result.status, "complete");
        let rounds = TRACE
            .take()
            .iter()
            .filter(|event| event.0 == Build::Captures)
            .count();
        assert_eq!(rounds, if force_semantic_rebuild() { 2 } else { 1 });
    }

    #[test]
    fn straight_nested_captures_share_one_round() {
        use crate::semantic::analysis::TRACE;
        for depth in [1, 2, 4, 8] {
            let names = (0..depth).map(|i| format!("x{i}")).collect::<Vec<_>>();
            let headers = names
                .iter()
                .map(|x| format!("for(let {x} of xs){{"))
                .collect::<String>();
            let body = format!(
                "{headers}save(()=>[{}]);{}",
                names.join(","),
                "}".repeat(depth)
            );
            for siblings in [1, 4] {
                let input = (0..siblings)
                    .map(|i| format!("function f{i}(xs){{{body}}}"))
                    .collect::<String>();
                TRACE.with_borrow_mut(Vec::clear);
                let result = transform(
                    input,
                    "input.cjs".into(),
                    NativePreflightOptions {
                        block_scoping: Some(true),
                        for_of: Some(true),
                        ..Default::default()
                    },
                )
                .unwrap();
                assert_eq!(result.status, "complete");
                let events = TRACE.take();
                assert_eq!(
                    events.iter().filter(|e| e.0 == Build::Captures).count(),
                    if force_semantic_rebuild() { depth } else { 1 },
                    "{siblings} siblings {events:?}"
                );
                assert!(events.iter().skip(1).all(|e| !e.2));
            }
        }
    }

    #[test]
    fn mixed_plans_refresh_once_per_structural_edit() {
        use crate::semantic::analysis::TRACE;
        for (body, expected) in [
            ("for(let item of xs) sink(item)", vec![Build::BlockScoping]),
            (
                "for(let {item} of xs) sink(item)",
                vec![Build::BlockScoping],
            ),
            (
                "const fixed=value; fixed=other",
                vec![Build::BlockScoping, Build::Downstream],
            ),
        ] {
            TRACE.with_borrow_mut(Vec::clear);
            let result = transform(
                format!("function f(xs=[]){{ {body} }}"),
                "input.js".into(),
                NativePreflightOptions {
                    parameters: Some(true),
                    for_of: Some(true),
                    destructuring: Some(true),
                    block_scoping: Some(true),
                    ..Default::default()
                },
            )
            .unwrap();
            assert_eq!(result.status, "complete", "{body}");
            let refreshes = TRACE
                .take()
                .into_iter()
                .skip(1)
                .map(|e| e.0)
                .collect::<Vec<_>>();
            assert_eq!(refreshes, expected, "{body}");
        }
    }

    #[test]
    fn counted_input_and_rewrites_do_not_recount_the_ast() {
        use crate::semantic::analysis::TRACE;
        let source = "function f({x}) {return x}";
        let parsed = parse_owned(
            source.into(),
            source_type("input.cjs", source).unwrap(),
            false,
        );
        parsed
            .borrow_owner()
            .counts
            .set(Some(oxc_semantic::Stats::count(
                &parsed.borrow_dependent().program,
            )));
        TRACE.with_borrow_mut(Vec::clear);
        let result = transform_resident(
            source.into(),
            "input.cjs".into(),
            NativePreflightOptions {
                parameters: Some(true),
                ..Default::default()
            },
            false,
            None,
            Some(parsed),
        )
        .unwrap();
        assert_eq!(result.status, "complete");
        let events = TRACE.take();
        assert_eq!(events[0], (Build::Input { indexed: true }, true, false));
        assert!(events.iter().all(|event| !event.2), "{events:?}");
    }

    #[test]
    fn folded_type_references_do_not_keep_dead_bindings_alive() {
        use crate::semantic::analysis::TRACE;
        for (expr, value, refresh) in [
            ("(1 as typeof dead) + 2", 3, true),
            ("2 + (<typeof dead>1)", 3, true),
            ("+(1 satisfies typeof dead)", 1, true),
            ("+((1 as typeof dead)!) + 2", 3, true),
            ("(1 as number | typeof dead) + 2", 3, true),
            ("(1 as (x: number) => number) + 2", 3, true),
            ("+(1!) + 2", 3, false),
            ("+(1 as number) + 2", 3, false),
            ("2 + (<number>1)", 3, false),
            ("+(1 satisfies 1)", 1, false),
            ("((1 as number | null)!) + 2", 3, false),
            ("((1)) + 2", 3, false),
        ] {
            TRACE.with_borrow_mut(Vec::clear);
            let result = transform(
                format!("function f(){{const dead=7;return {expr}}} globalThis.result=f();"),
                "input.ts".into(),
                NativePreflightOptions {
                    constant_folding: Some(true),
                    dead_code_elimination: Some(true),
                    ..Default::default()
                },
            )
            .unwrap();
            assert_eq!(result.status, "complete");
            let code = result.code.unwrap();
            assert!(code.contains(&format!("return {value}")), "{expr}: {code}");
            assert!(!code.contains("dead"), "{expr}: {code}");
            assert_eq!(
                TRACE.take().iter().any(|event| event.0 == Build::Dce),
                refresh,
                "{expr}"
            );
        }
    }

    #[test]
    fn fold_reuses_validation_until_a_binding_edit() {
        use crate::semantic::analysis::TRACE;
        for (expr, expected) in [
            ("value", false),
            ("1 + 2", false),
            ("true ? 1 : missing", true),
        ] {
            TRACE.with_borrow_mut(Vec::clear);
            let result = transform(
                format!("globalThis.out = {expr};"),
                "input.js".into(),
                NativePreflightOptions {
                    constant_folding: Some(true),
                    dead_code_elimination: Some(true),
                    ..Default::default()
                },
            )
            .unwrap();
            assert_eq!(result.status, "complete");
            let events = TRACE.take();
            assert_eq!(
                events.iter().any(|event| event.0 == Build::Dce),
                expected,
                "{events:?}"
            );
        }
    }

    #[test]
    fn arguments_capture_is_visible_in_analysis_trace() {
        use crate::semantic::analysis::TRACE;
        TRACE.with_borrow_mut(Vec::clear);
        let result = transform(
            "function f(){ const g = (x = arguments[0]) => x; arguments = [7]; return g(); }"
                .into(),
            "input.cjs".into(),
            NativePreflightOptions {
                parameters: Some(true),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(result.status, "complete");
        let events = TRACE.take();
        assert!(
            events.contains(&(Build::Arguments, true, false)),
            "{events:?}"
        );
    }

    fn needs_scoping(source: &str, options: &NativePreflightOptions) -> bool {
        let allocator = Allocator::default();
        let parsed = Parser::new(&allocator, source, SourceType::mjs()).parse();
        assert!(parsed.diagnostics.is_empty());
        let built = SemanticBuilder::new()
            .with_build_nodes(true)
            .build(&parsed.program);
        needs_downstream_scoping(options, &built.semantic)
    }

    #[test]
    fn async_lowering_reuses_hoists_and_renames_but_refreshes_for_new_references() {
        for (blocks, expected) in [
            (
                "{ const x = value; sink(x); } { let y = value; sink(y); }",
                0,
            ),
            ("{ const Promise = value; sink(Promise); }", 0),
            ("{ let x = value; sink(x); } { let x = value; sink(x); }", 0),
            ("{ let x = value; sink(x); } sink(x);", 0),
            ("{ const x = value; x = other; }", 1),
        ] {
            for dce in [false, true] {
                FUSED_REFRESHES.set(0);
                let result = transform(
                    format!("globalThis.f = async () => 42; {blocks}"),
                    "input.js".into(),
                    NativePreflightOptions {
                        block_scoping: Some(true),
                        async_functions: Some(true),
                        helpers_mode: Some("inline".into()),
                        dead_code_elimination: Some(dce),
                        constant_folding: Some(dce),
                        optimization_module_context: Some(true),
                        ..Default::default()
                    },
                )
                .unwrap();
                assert_eq!(result.status, "complete", "{:?}", result.reason);
                assert_eq!(FUSED_REFRESHES.get(), expected, "{blocks}, DCE={dce}");
                if blocks.contains("Promise") {
                    assert!(result.code.unwrap().contains("sink(_Promise)"));
                }
            }
        }
    }

    #[test]
    fn empty_plans_share_the_initial_semantic_tree() {
        for (source, expected) in [
            ("class C { method() {} } const a = [...items]; f(...a);", 0),
            ("export * from 'mod'; const p = /needle/;", 0),
            ("class C { field = value; }", 1),
            ("export * as ns from 'mod';", 1),
            ("sink(value?.field);", 1),
        ] {
            // Only a conflicting outer binding forces a rename.
            for prefix in ["", "let local; "] {
                SEMANTIC_REBUILDS.set(0);
                let options = NativePreflightOptions {
                    block_scoping: Some(true),
                    parameters: Some(true),
                    for_of: Some(true),
                    destructuring: Some(true),
                    object_rest_spread: Some(true),
                    class_properties: Some(true),
                    class_static_block: Some(true),
                    export_namespace_from: Some(true),
                    optional_chaining: Some(true),
                    async_functions: Some(true),
                    ..Default::default()
                };
                let input = format!("{prefix}{{ let local = value; sink(local); }} {source}");
                assert_eq!(
                    usize::from(needs_scoping(&input, &options)),
                    expected,
                    "{input}"
                );
                let result = transform(input, "input.js".into(), options).unwrap();
                assert_eq!(result.status, "complete", "{source}");
                let forced = usize::from(force_semantic_rebuild());
                assert_eq!(SEMANTIC_REBUILDS.get(), forced, "{source}");
            }
        }
    }

    #[test]
    fn object_rest_distinguishes_plain_patterns_from_deferred_oxc_work() {
        for (pattern, expected) in [("{value}", 0), ("{value, ...rest}", 1)] {
            // Only a conflicting outer binding forces a rename.
            for prefix in ["", "let x; "] {
                SEMANTIC_REBUILDS.set(0);
                let options = NativePreflightOptions {
                    block_scoping: Some(true),
                    object_rest_spread: Some(true),
                    ..Default::default()
                };
                let input =
                    format!("const {pattern} = source; {prefix}{{ let x = value; sink(x); }}");
                assert_eq!(
                    usize::from(needs_scoping(&input, &options)),
                    expected,
                    "{input}"
                );
                let result = transform(input, "input.js".into(), options).unwrap();
                assert_eq!(result.status, "complete");
                assert_eq!(
                    SEMANTIC_REBUILDS.get(),
                    usize::from(force_semantic_rebuild()),
                    "{pattern}"
                );
            }
        }
    }

    #[test]
    fn post_transform_block_scoping_retains_its_graph_with_or_without_dce() {
        for dce in [false, true] {
            SEMANTIC_REBUILDS.set(0);
            let result = transform(
                "{ using Promise = disposable; sink(Promise); } globalThis.result = (async () => 42)();".into(),
                "input.js".into(),
                NativePreflightOptions {
                    explicit_resource_management: Some(true),
                    async_functions: Some(true),
                    block_scoping: Some(true),
                    helpers_mode: Some("inline".into()),
                    dead_code_elimination: Some(dce),
                    ..Default::default()
                },
            ).unwrap();
            assert_eq!(result.status, "complete", "{:?}", result.reason);
            // One build plans block scoping for lowered using declarations.
            // DCE's own analysis is outside this preflight refresh counter.
            assert_eq!(
                SEMANTIC_REBUILDS.get(),
                1 + usize::from(force_semantic_rebuild()),
                "DCE enabled = {dce}"
            );
        }
    }

    #[test]
    fn helper_protection_reuses_dce_ids_for_surviving_bindings() {
        for (source, renamed) in [
            (
                "export async function f(Promise) { return Promise; }",
                false,
            ),
            ("const Promise = 0; export const f = async () => 42;", false),
            (
                "const Promise = value; export const f = async () => Promise;",
                true,
            ),
            (
                "if (false) { var dead = 1; } const Promise = value; export const f = async () => Promise;",
                true,
            ),
            (
                "while (false) { var dead = 1; } const Promise = value; export const f = async () => Promise;",
                true,
            ),
        ] {
            for folding in [false, true] {
                SEMANTIC_REBUILDS.set(0);
                let result = transform(
                    source.into(),
                    "input.mjs".into(),
                    NativePreflightOptions {
                        async_functions: Some(true),
                        helpers_mode: Some("inline".into()),
                        dead_code_elimination: Some(true),
                        constant_folding: Some(folding),
                        ..Default::default()
                    },
                )
                .unwrap();
                assert_eq!(result.status, "complete", "{source}");
                let code = result.code.unwrap();
                assert_eq!(code.contains("const _Promise"), renamed, "{code}");
                assert!(!code.contains("const Promise = 0"), "{code}");
                assert!(!code.contains("while (false)"), "{code}");
                assert_eq!(
                    SEMANTIC_REBUILDS.get(),
                    usize::from(force_semantic_rebuild()),
                    "{source}"
                );
            }
        }
    }

    #[test]
    fn scoping_requires_the_selected_class_object_or_export_feature() {
        let mut options = NativePreflightOptions {
            block_scoping: Some(true),
            object_rest_spread: Some(true),
            class_properties: Some(true),
            export_namespace_from: Some(true),
            typescript: Some("strip".into()),
            ..Default::default()
        };
        for source in [
            "const {x} = obj;",
            "({x} = obj);",
            "const [x, ...xs] = items;",
            "[...items]; f(...items); new C(...items);",
            "class C { static method() {} }",
            "class C { static {} }",
            "export * from 'mod';",
        ] {
            assert!(!needs_scoping(source, &options), "{source}");
        }
        for source in [
            "const {x: {...rest}} = obj;",
            "({x, ...rest} = obj);",
            "fn({...obj});",
            "class C { x; }",
            "class C { static #x; }",
            "class C { #method() {} }",
            "export * as ns from 'mod';",
        ] {
            assert!(needs_scoping(source, &options), "{source}");
        }
        options.class_properties = None;
        options.class_static_block = Some(true);
        assert!(needs_scoping("class C { static {} }", &options));
        assert!(!needs_scoping("class C { static x; }", &options));
        options.private_methods = Some(true);
        options.private_property_in_object = Some(true);
        assert!(!needs_scoping("class C { method() {} }", &options));
        assert!(needs_scoping("class C { #method() {} }", &options));
        assert!(needs_scoping(
            "class C { #x; has(o) { return #x in o; } }",
            &options
        ));
    }

    #[test]
    fn class_semantics_are_reused_until_another_rewrite() {
        for (source, expected) in [
            ("class C {} module.exports = C;", 0),
            (
                "class C { m(...args) { return args; } } module.exports = C;",
                1,
            ),
        ] {
            FUSED_REFRESHES.with(|count| count.set(0));
            let result = transform(
                source.into(),
                "fixture.js".into(),
                NativePreflightOptions {
                    classes: Some(true),
                    parameters: (expected != 0).then_some(true),
                    ..NativePreflightOptions::default()
                },
            )
            .unwrap();
            assert_eq!(result.status, "complete", "{:?}", result.reason);
            assert_eq!(FUSED_REFRESHES.with(std::cell::Cell::get), expected);
        }
    }

    #[test]
    fn block_scoping_checks_live_downstream_syntax() {
        let options = NativePreflightOptions {
            block_scoping: Some(true),
            async_functions: Some(true),
            async_generator_functions: Some(true),
            optional_chaining: Some(true),
            ..Default::default()
        };
        for (source, expected) in [
            ("{ let x = value; sink(x); } // async () => 0", false),
            ("{ let x = value; sink(x); } async function f() {}", true),
            ("{ let x = value; sink(x); } const f = async () => 0;", true),
            ("async function* f() {}", true),
            ("for await (const x of xs) {}", true),
            ("{ let x = value; sink(x?.y); }", true),
        ] {
            assert_eq!(needs_scoping(source, &options), expected, "{source}");
        }
    }

    #[test]
    fn regexp_rebuild_requires_a_matching_downstream_transform() {
        let mut options = NativePreflightOptions {
            block_scoping: Some(true),
            async_functions: Some(true),
            ..Default::default()
        };
        let ordinary = "const pattern = /needle/; { let x = value; sink(x); }";
        assert!(!needs_scoping(ordinary, &options));
        assert!(!needs_scoping("/needle/y;", &options));
        options.regexp_sticky = Some(true);
        assert!(needs_scoping("/needle/y;", &options));
        assert!(!needs_scoping("/needle/s;", &options));
        options.regexp_dot_all = Some(true);
        options.regexp_unicode_property_escapes = Some(true);
        assert!(needs_scoping("/./s;", &options));
        assert!(needs_scoping(r"/\p{L}/u;", &options));
        assert!(!needs_scoping("/needle/u;", &options));
        options.regexp_unicode = Some(true);
        assert!(needs_scoping("/needle/u;", &options));
        assert!(!needs_scoping(ordinary, &options));
    }

    #[test]
    fn injected_dependency_policy_is_validated_at_the_native_boundary() {
        for (mode, expected) in [
            (None, None),
            (Some("import"), Some(true)),
            (Some("require"), Some(false)),
        ] {
            let options = NativePreflightOptions {
                injected_dependencies: mode.map(str::to_owned),
                ..Default::default()
            };
            assert_eq!(
                compile_options(&options, None)
                    .unwrap()
                    .injected_dependencies,
                expected
            );
        }
        let invalid = NativePreflightOptions {
            injected_dependencies: Some("auto".into()),
            ..Default::default()
        };
        assert!(compile_options(&invalid, None).is_err());
        let compiler = NativePreflightOptions {
            injected_dependencies: Some("require".into()),
            react_compiler: Some(true),
            ..Default::default()
        };
        assert!(validate_option_ownership(&compiler).is_ok());
        #[cfg(feature = "react_compiler")]
        assert_eq!(
            compile_options(&compiler, None)
                .unwrap()
                .react_compiler
                .unwrap()
                .injected_dependencies,
            Some(false)
        );
    }
    use crate::{
        edit::{EditCommand, EditKind, MappingPolicy, build},
        sourcemap::{compose, compose_layer_chain, render},
    };

    #[test]
    fn generated_helper_ownership_survives_reference_id_reuse() {
        // The authored and generated calls have identical names. Move the
        // generated call in front and make every source location coincide.
        let source = "babelHelpers.asyncToGenerator(7); async () => value;";
        for inline in [false, true] {
            let allocator = Allocator::default();
            let mut parsed = Parser::new(&allocator, source, SourceType::cjs()).parse();
            assert!(parsed.diagnostics.is_empty());
            let built = SemanticBuilder::new().build(&parsed.program);
            let mut options = TransformOptions::default();
            options.helper_loader.mode = HelperLoaderMode::External;
            options.env.es2017.async_to_generator = true;
            let transformed = Transformer::new(&allocator, Path::new("input.js"), &options)
                .build_with_scoping(built.semantic.into_scoping(), &mut parsed.program);
            assert!(transformed.diagnostics.is_empty());
            let references = transformed
                .external_helper_references
                .into_iter()
                .collect::<FxHashSet<_>>();
            assert_eq!(references.len(), 1);

            fn object(program: &Program<'_>, index: usize) -> (Address, oxc_semantic::ReferenceId) {
                let Statement::ExpressionStatement(statement) = &program.body[index] else {
                    panic!()
                };
                let Expression::CallExpression(call) = &statement.expression else {
                    panic!()
                };
                let Expression::StaticMemberExpression(member) = &call.callee else {
                    panic!()
                };
                let Expression::Identifier(id) = &member.object else {
                    panic!()
                };
                (member.object.address(), id.reference_id())
            }
            let (generated, before) = object(&parsed.program, 1);
            assert!(references.contains(&generated));
            parsed.program.body.swap(0, 1);
            SyntheticSpanZeroer.visit_program(&mut parsed.program);
            let rebuilt = SemanticBuilder::new().build(&parsed.program);
            assert!(rebuilt.diagnostics.is_empty());
            let (same_object, after) = object(&parsed.program, 0);
            assert_eq!(same_object, generated);
            assert_ne!(before, after);
            assert_eq!(
                object(&parsed.program, 1).1,
                before,
                "the authored call must reuse the old ID"
            );

            if inline {
                InlineHelperRenamer {
                    references: &references,
                    binding: "owned",
                }
                .visit_program(&mut parsed.program);
            } else {
                MixedHelperReferenceRewriter {
                    references: &references,
                    allocator: &allocator,
                    fallback: None,
                    replacements: &[("asyncToGenerator", Some("owned".into()))],
                }
                .visit_program(&mut parsed.program);
            }
            let code = Codegen::new().build(&parsed.program).code;
            assert!(code.contains("babelHelpers.asyncToGenerator(7)"), "{code}");
            let callee = if inline {
                "owned.asyncToGenerator("
            } else {
                "owned("
            };
            assert!(code.contains(callee), "{code}");
        }
    }

    #[test]
    fn loose_rest_completion_preserves_user_nodes_across_source_anchors() {
        struct ReversedAnchors;
        impl<'a> VisitMut<'a> for ReversedAnchors {
            fn visit_span(&mut self, span: &mut Span) {
                *span = Span::new(1_000 - span.end, 1_000 - span.start);
            }
        }
        let source = r#"
            import userHelper from "@babel/runtime/helpers/objectWithoutProperties";
            const babelHelpers = {objectWithoutProperties: () => 7};
            const userPath = "@babel/runtime/helpers/objectWithoutProperties";
            const {a, ...rest} = input;
            globalThis.result = [babelHelpers.objectWithoutProperties(), userPath, userHelper];
        "#;
        for mode in [HelperLoaderMode::External, HelperLoaderMode::Runtime] {
            for module in [false, true] {
                let source = if module {
                    source
                } else {
                    source.split_once(';').unwrap().1
                };
                let mut expected = None;
                for anchors in ["parsed", "shared", "reversed"] {
                    let allocator = Allocator::default();
                    let source_type = if module {
                        SourceType::mjs()
                    } else {
                        SourceType::cjs()
                    };
                    let mut parsed = Parser::new(&allocator, source, source_type).parse();
                    assert!(parsed.diagnostics.is_empty());
                    match anchors {
                        "shared" => SyntheticSpanZeroer.visit_program(&mut parsed.program),
                        "reversed" => ReversedAnchors.visit_program(&mut parsed.program),
                        _ => {}
                    }
                    let built = SemanticBuilder::new().build(&parsed.program);
                    assert!(built.diagnostics.is_empty());
                    let mut options = TransformOptions::default();
                    options.helper_loader.mode = mode;
                    options.helper_loader.module_name = "@babel/runtime".into();
                    options.env.es2018.object_rest_spread = Some(Default::default());
                    let transformed = Transformer::new(&allocator, Path::new("input.js"), &options)
                        .build_with_scoping(built.semantic.into_scoping(), &mut parsed.program);
                    assert!(transformed.diagnostics.is_empty());
                    #[expect(deprecated)]
                    let requested = transformed
                        .helpers_used
                        .contains_key(&oxc_transformer::Helper::ObjectWithoutProperties);
                    assert!(requested);
                    ObjectRestLooseCompletionRewriter::new(&allocator, &transformed)
                        .visit_program(&mut parsed.program);
                    let code = Codegen::new().build(&parsed.program).code;
                    assert!(
                        code.contains("babelHelpers.objectWithoutProperties()"),
                        "{anchors}: {code}"
                    );
                    assert!(
                        code.contains(
                            "const userPath = \"@babel/runtime/helpers/objectWithoutProperties\""
                        ),
                        "{anchors}: {code}"
                    );
                    assert!(
                        code.contains("objectWithoutPropertiesLoose"),
                        "{anchors}: {code}"
                    );
                    if module {
                        assert!(code.contains("import userHelper from \"@babel/runtime/helpers/objectWithoutProperties\""), "{anchors}: {code}");
                    }
                    if let Some(expected) = &expected {
                        assert_eq!(&code, expected, "{mode:?}, module={module}, {anchors}");
                    } else {
                        expected = Some(code);
                    }
                }
            }
        }
    }

    #[test]
    fn typescript_infer_validation_uses_extends_subtree_ownership() {
        struct Anchors(bool);
        impl<'a> VisitMut<'a> for Anchors {
            fn visit_span(&mut self, span: &mut Span) {
                *span = if self.0 {
                    Span::default()
                } else {
                    Span::new(1_000 - span.end, 1_000 - span.start)
                };
            }
        }
        struct MovedInfer;
        impl<'a> VisitMut<'a> for MovedInfer {
            fn visit_ts_infer_type(&mut self, infer: &mut oxc_ast::ast::TSInferType<'a>) {
                infer.span = Span::default();
                walk_mut::walk_ts_infer_type(self, infer);
            }
        }
        for (source, valid) in [
            ("type X<T> = T extends infer U ? U : never;", true),
            ("type X<T> = T extends string ? infer U : never;", false),
            ("type X<T> = T extends string ? never : infer U;", false),
            ("type X<T> = (infer U) extends T ? true : false;", false),
            ("type X = infer U;", false),
            ("type X<T> = T extends Array<infer U> ? U : never;", true),
            (
                "type X<T> = (T extends infer U ? U : never) extends string ? true : false;",
                true,
            ),
            (
                "type X<T> = T extends (T extends string ? infer U : never) ? U : never;",
                true,
            ),
            (
                "type X<T> = T extends string ? (T extends number ? infer U : never) : never;",
                false,
            ),
        ] {
            for anchors in ["parsed", "shared", "moved", "reversed"] {
                for build_nodes in [false, true] {
                    let allocator = Allocator::default();
                    let mut parsed = Parser::new(&allocator, source, SourceType::ts()).parse();
                    assert!(parsed.diagnostics.is_empty());
                    match anchors {
                        "shared" => Anchors(true).visit_program(&mut parsed.program),
                        "moved" => MovedInfer.visit_program(&mut parsed.program),
                        "reversed" => Anchors(false).visit_program(&mut parsed.program),
                        _ => {}
                    }
                    let checked = SemanticBuilder::new_compiler()
                        .with_build_nodes(build_nodes)
                        .build(&parsed.program);
                    assert_eq!(
                        checked.diagnostics.is_empty(),
                        valid,
                        "{anchors}, build_nodes={build_nodes}: {source}\n{:?}",
                        checked.diagnostics
                    );
                    if !valid {
                        assert_eq!(checked.diagnostics.len(), 1);
                        assert!(checked.diagnostics.iter().all(|diagnostic| {
                            diagnostic.to_string().contains("'infer' declarations")
                        }));
                    }
                }
            }
        }
    }

    #[test]
    fn typescript_import_removal_preserves_surviving_declaration_identity() {
        struct ReversedAnchors;
        impl<'a> VisitMut<'a> for ReversedAnchors {
            fn visit_span(&mut self, span: &mut Span) {
                *span = Span::new(1_000 - span.end, 1_000 - span.start);
            }
        }
        for source in [
            "import type {N} from 'pkg';const N=1;",
            "import {type N} from 'pkg';let N=1;",
            "import type N from 'pkg';const N=1;",
            "import type * as N from 'pkg';const N=1;",
            "import type {N} from 'pkg';var N=1;var N;",
            "const N=1;import type {N} from 'pkg';",
            "import type {N} from 'pkg';function N(){}",
            "function N(){}import type {N} from 'pkg';",
            "import type {N,M} from 'pkg';const N=1;",
        ] {
            for anchors in ["parsed", "shared", "reversed"] {
                for build_nodes in [false, true] {
                    let allocator = Allocator::default();
                    let mut parsed = Parser::new(&allocator, source, SourceType::ts()).parse();
                    assert!(parsed.diagnostics.is_empty());
                    match anchors {
                        "shared" => SyntheticSpanZeroer.visit_program(&mut parsed.program),
                        "reversed" => ReversedAnchors.visit_program(&mut parsed.program),
                        _ => {}
                    }
                    let built = SemanticBuilder::new()
                        .with_build_nodes(build_nodes)
                        .build(&parsed.program);
                    assert!(
                        built.diagnostics.is_empty(),
                        "{source}: {:?}",
                        built.diagnostics
                    );
                    let symbol = built
                        .semantic
                        .scoping()
                        .symbol_ids()
                        .find(|id| built.semantic.scoping().symbol_name(*id) == "N")
                        .unwrap();
                    let surviving = built
                        .semantic
                        .scoping()
                        .symbol_redeclarations(symbol)
                        .iter()
                        .filter(|declaration| {
                            !declaration
                                .flags
                                .intersects(SymbolFlags::Import | SymbolFlags::TypeImport)
                        })
                        .map(|declaration| {
                            (declaration.declaration, declaration.flags, declaration.span)
                        })
                        .collect::<Vec<_>>();
                    assert!(!surviving.is_empty(), "{source}");
                    let flags = surviving
                        .iter()
                        .fold(SymbolFlags::None, |flags, (_, next, _)| flags | *next);
                    let options = TransformOptions::default();
                    let transformed = Transformer::new(&allocator, Path::new("input.ts"), &options)
                        .build_with_scoping(built.semantic.into_scoping(), &mut parsed.program);
                    assert!(transformed.diagnostics.is_empty());
                    assert_eq!(
                        transformed.scoping.symbol_declaration(symbol),
                        surviving[0].0,
                        "declaration: {anchors}, build_nodes={build_nodes}: {source}"
                    );
                    assert_eq!(
                        transformed.scoping.symbol_flags(symbol),
                        flags,
                        "flags: {anchors}, build_nodes={build_nodes}: {source}"
                    );
                    assert_eq!(transformed.scoping.symbol_span(symbol), surviving[0].2);
                    let redeclarations = transformed
                        .scoping
                        .symbol_redeclarations(symbol)
                        .iter()
                        .map(|declaration| {
                            (declaration.declaration, declaration.flags, declaration.span)
                        })
                        .collect::<Vec<_>>();
                    assert_eq!(
                        redeclarations.as_slice(),
                        if surviving.len() > 1 {
                            surviving.as_slice()
                        } else {
                            &[]
                        },
                        "redeclarations: {anchors}, build_nodes={build_nodes}: {source}"
                    );
                    if source.contains("N,M") {
                        assert!(
                            transformed
                                .scoping
                                .get_binding(transformed.scoping.root_scope_id(), "M".into())
                                .is_none()
                        );
                    }
                    let code = Codegen::new().build(&parsed.program).code;
                    assert!(!code.contains("pkg"), "{code}");
                }
            }
        }
    }

    #[test]
    fn typescript_merging_preserves_declaration_identity_across_source_anchors() {
        struct ReversedAnchors;
        impl<'a> VisitMut<'a> for ReversedAnchors {
            fn visit_span(&mut self, span: &mut Span) {
                *span = Span::new(1_000 - span.end, 1_000 - span.start);
            }
        }
        for source in [
            "function f(){enum E{A=1}enum E{B=2}return [E.A,E.B];}",
            "namespace N{export const a=1;}namespace N{export const b=2;}",
            "namespace N{export type T=number;}namespace N{export const b=2;}",
            "enum E{A=1}namespace E{export const b=2;}",
            "function N(){} namespace N{export const b=2;}",
        ] {
            let mut expected_code = None;
            for anchors in ["parsed", "shared", "reversed"] {
                for build_nodes in [false, true] {
                    let allocator = Allocator::default();
                    let mut parsed = Parser::new(&allocator, source, SourceType::ts()).parse();
                    assert!(parsed.diagnostics.is_empty());
                    match anchors {
                        "shared" => SyntheticSpanZeroer.visit_program(&mut parsed.program),
                        "reversed" => ReversedAnchors.visit_program(&mut parsed.program),
                        _ => {}
                    }
                    let built = SemanticBuilder::new()
                        .with_build_nodes(build_nodes)
                        .with_enum_eval(true)
                        .build(&parsed.program);
                    assert!(built.diagnostics.is_empty());
                    let options = TransformOptions::default();
                    let transformed = Transformer::new(&allocator, Path::new("input.ts"), &options)
                        .build_with_scoping(built.semantic.into_scoping(), &mut parsed.program);
                    assert!(transformed.diagnostics.is_empty());
                    let code = Codegen::new().build(&parsed.program).code;
                    assert!(!code.contains("namespace ") && !code.contains("enum "));
                    if let Some(expected) = &expected_code {
                        assert_eq!(
                            &code, expected,
                            "{anchors}, build_nodes={build_nodes}: {source}"
                        );
                    } else {
                        expected_code = Some(code.clone());
                    }
                    let output = Parser::new(&allocator, &code, SourceType::mjs()).parse();
                    assert!(output.diagnostics.is_empty());
                    let checked = SemanticBuilder::new_compiler().build(&output.program);
                    assert!(
                        checked.diagnostics.is_empty(),
                        "{anchors}, build_nodes={build_nodes}: {source}\n{code}\n{:?}",
                        checked.diagnostics
                    );
                }
            }
        }
    }

    #[test]
    fn resource_redeclarations_use_body_ownership_instead_of_source_anchors() {
        struct MovedBindings;
        impl<'a> VisitMut<'a> for MovedBindings {
            fn visit_binding_identifier(&mut self, id: &mut oxc_ast::ast::BindingIdentifier<'a>) {
                id.span = Span::default();
            }
        }
        for source in [
            "function f(){'use strict';using r=null;var read;function read(){return 2;}return read();}",
            "function f(){using r=null;function read(){return 1;}function read(){return 2;}return read();}",
            "function f(){using r=null;{var read;}function read(){return 2;}return read();}",
            "function f(read){using r=null;function read(){return 2;}return read();}",
            "function f(read){using r=null;var read;function read(){return 2;}return read();}",
            "function f(){using r=null;function read(){return 2;}function nested(){var read;}return read();}",
            "function f(){using r=null;function read(){return 2;}const nested=()=>{var read;};return read();}",
            "function f(){using r=null;function read(){return 2;}class C{static{var read;}}return read();}",
        ] {
            let mut expected_code = None;
            for anchors in ["parsed", "moved", "shared"] {
                let allocator = Allocator::default();
                let mut parsed = Parser::new(&allocator, source, SourceType::mjs()).parse();
                assert!(parsed.diagnostics.is_empty());
                match anchors {
                    "moved" => MovedBindings.visit_program(&mut parsed.program),
                    "shared" => SyntheticSpanZeroer.visit_program(&mut parsed.program),
                    _ => {}
                }
                let built = SemanticBuilder::new_compiler().build(&parsed.program);
                assert!(built.diagnostics.is_empty());
                let mut options = TransformOptions::default();
                options.env.es2026.explicit_resource_management = true;
                let transformed = Transformer::new(&allocator, Path::new("input.js"), &options)
                    .build_with_scoping(built.semantic.into_scoping(), &mut parsed.program);
                assert!(transformed.diagnostics.is_empty());
                let code = Codegen::new().build(&parsed.program).code;
                assert!(!code.contains("using r"));
                let output = Parser::new(&allocator, &code, SourceType::mjs()).parse();
                assert!(output.diagnostics.is_empty());
                let checked = SemanticBuilder::new_compiler().build(&output.program);
                assert!(
                    checked.diagnostics.is_empty(),
                    "{anchors}: {source}\n{code}\n{:?}",
                    checked.diagnostics
                );
                if let Some(expected) = &expected_code {
                    assert_eq!(&code, expected, "{anchors}: {source}");
                } else {
                    expected_code = Some(code);
                }
            }
        }
    }

    #[cfg(feature = "react_compiler")]
    #[test]
    fn compiler_hoisting_uses_ast_ownership_with_shared_and_reversed_anchors() {
        struct ReverseAnchors;
        impl<'a> VisitMut<'a> for ReverseAnchors {
            fn visit_span(&mut self, span: &mut Span) {
                *span = Span::new(1_000 - span.end, 1_000 - span.start);
            }
        }
        for body in [
            "()=>later; const later=input; return later;",
            "const read=()=>later; const later=input; return read();",
            "const read=()=>[a,b]; const a=input; const b=input+1; return read();",
            "const read=()=>later; function later(){return input;} return read()();",
            "if(input){const read=()=>later;const later=input;return read();}return 0;",
            "const object={read(){return later;}};const later=input;return object.read();",
        ] {
            let source = format!("export function calculate(input){{{body}}}");
            let mut expected = None;
            for anchors in ["parsed", "shared", "reversed"] {
                let allocator = Allocator::default();
                let mut parsed = Parser::new(&allocator, &source, SourceType::mjs()).parse();
                assert!(parsed.diagnostics.is_empty());
                match anchors {
                    "shared" => SyntheticSpanZeroer.visit_program(&mut parsed.program),
                    "reversed" => ReverseAnchors.visit_program(&mut parsed.program),
                    _ => {}
                }
                let semantic = SemanticBuilder::new()
                    .with_build_nodes(true)
                    .build(&parsed.program)
                    .semantic;
                let options = ReactCompilerOptions {
                    compilation_mode: "all".parse().unwrap(),
                    panic_threshold: "all_errors".parse().unwrap(),
                    environment: oxc_react_compiler::EnvironmentConfig {
                        enable_reset_cache_on_source_file_changes: Some(false),
                        ..oxc_react_compiler::EnvironmentConfig::default()
                    },
                    ..ReactCompilerOptions::default()
                };
                let output = match oxc_react_compiler::compile(
                    &parsed.program,
                    &semantic,
                    &allocator,
                    options,
                ) {
                    oxc_react_compiler::CompileResult::Success {
                        output: Some(output),
                        ..
                    } => output,
                    oxc_react_compiler::CompileResult::Fatal { diagnostics } => {
                        panic!("compilation failed: {anchors}: {source}: {diagnostics:?}")
                    }
                    _ => panic!("no compiled output: {anchors}: {source}"),
                };
                drop(semantic);
                output.transform(&mut parsed.program);
                let code = Codegen::new().build(&parsed.program).code;
                assert!(code.contains("react/compiler-runtime"));
                if let Some(expected) = &expected {
                    assert_eq!(&code, expected, "{anchors}: {source}");
                } else {
                    expected = Some(code);
                }
            }
        }
    }

    #[cfg(feature = "react_compiler")]
    #[test]
    fn compiler_jsx_scope_lookup_ignores_source_anchors() {
        struct ReverseAnchors;
        impl<'a> VisitMut<'a> for ReverseAnchors {
            fn visit_span(&mut self, span: &mut Span) {
                *span = Span::new(1_000 - span.end, 1_000 - span.start);
            }
        }
        for (body, local_tag, parameter_default) in [
            (
                "export function App(input){if(input){const fbs=()=>input;return <fbs/>;}return null;}",
                true,
                false,
            ),
            (
                "import {fbs} from 'fbt';export function App(input){if(input){const fbs=()=>input;return <fbs/>;}return null;}",
                true,
                false,
            ),
            ("export function App(fbs){return <fbs/>;}", true, false),
            (
                "import {fbs} from 'fbt';export function App(input){if(input){return <fbs/>;}return null;}",
                false,
                false,
            ),
            (
                "import {fbs} from 'fbt';export function App(input){if(input){const fbs=()=>input;}return <fbs/>;}",
                false,
                false,
            ),
            (
                "import {fbs} from 'fbt';export function App(value=<fbs/>){var fbs=()=>2;return value;}",
                false,
                true,
            ),
        ] {
            for anchors in ["parsed", "shared", "reversed"] {
                let allocator = Allocator::default();
                let mut parsed =
                    Parser::new(&allocator, body, SourceType::mjs().with_jsx(true)).parse();
                assert!(parsed.diagnostics.is_empty());
                match anchors {
                    "shared" => SyntheticSpanZeroer.visit_program(&mut parsed.program),
                    "reversed" => ReverseAnchors.visit_program(&mut parsed.program),
                    _ => {}
                }
                let semantic = SemanticBuilder::new()
                    .with_build_nodes(true)
                    .build(&parsed.program)
                    .semantic;
                let options = ReactCompilerOptions {
                    compilation_mode: "all".parse().unwrap(),
                    panic_threshold: "all_errors".parse().unwrap(),
                    environment: oxc_react_compiler::EnvironmentConfig {
                        enable_reset_cache_on_source_file_changes: Some(false),
                        ..oxc_react_compiler::EnvironmentConfig::default()
                    },
                    ..ReactCompilerOptions::default()
                };
                let result =
                    oxc_react_compiler::compile(&parsed.program, &semantic, &allocator, options);
                let (fatal, diagnostics) = match result {
                    oxc_react_compiler::CompileResult::Success {
                        output,
                        diagnostics,
                    } => {
                        assert!(output.is_some(), "{anchors}: {body}");
                        (false, diagnostics)
                    }
                    oxc_react_compiler::CompileResult::Fatal { diagnostics } => (true, diagnostics),
                };
                assert_eq!(
                    fatal,
                    local_tag || parameter_default,
                    "{anchors}: {body}: {diagnostics:?}"
                );
                assert_eq!(
                    diagnostics.iter().any(|diagnostic| diagnostic.message
                        == "<fbs> tags should be module-level imports"),
                    local_tag,
                    "{anchors}: {body}: {diagnostics:?}"
                );
                if parameter_default {
                    assert!(diagnostics.iter().any(|diagnostic| {
                        diagnostic.message.contains("cannot be safely reordered")
                    }));
                }
            }
        }
    }

    #[cfg(feature = "react_compiler")]
    #[test]
    fn compiler_derived_effect_lint_counts_ir_uses_instead_of_spans() {
        struct ReverseAnchors;
        impl<'a> VisitMut<'a> for ReverseAnchors {
            fn visit_span(&mut self, span: &mut Span) {
                *span = Span::new(2_000 - span.end, 2_000 - span.start);
            }
        }
        let mut failures = Vec::new();
        for (name, body, expected) in [
            (
                "one effect",
                "useEffect(()=>{setState(value+1);},[value]);return state;",
                1,
            ),
            (
                "setter dependency",
                "useEffect(()=>{setState(value+1);},[value,setState]);return state;",
                1,
            ),
            (
                "two derived calls",
                "useEffect(()=>{setState(value+1);setState(value+2);},[value]);return state;",
                2,
            ),
            (
                "outside handler",
                "const handler=()=>setState(0);useEffect(()=>{setState(value+1);},[value]);return [state,handler];",
                0,
            ),
            (
                "another effect",
                "useEffect(()=>{setState(value+1);},[value]);useEffect(()=>{setState(value+2);},[value]);return state;",
                0,
            ),
            (
                "outside object method",
                "const object={reset(){setState(0);}};useEffect(()=>{setState(value+1);},[value]);return object;",
                0,
            ),
            (
                "setter alias",
                "const update=setState;useEffect(()=>{update(value+1);},[value]);return state;",
                1,
            ),
        ] {
            let source = format!(
                "import {{useState,useEffect}} from 'react';
export function App({{value}}){{
 const [state,setState]=useState(0);
 {body}
}}"
            );
            for anchors in ["parsed", "shared", "reversed"] {
                let allocator = Allocator::default();
                let mut parsed = Parser::new(&allocator, &source, SourceType::mjs()).parse();
                assert!(parsed.diagnostics.is_empty());
                match anchors {
                    "shared" => SyntheticSpanZeroer.visit_program(&mut parsed.program),
                    "reversed" => ReverseAnchors.visit_program(&mut parsed.program),
                    _ => {}
                }
                let semantic = SemanticBuilder::new()
                    .with_build_nodes(true)
                    .build(&parsed.program)
                    .semantic;
                let options = ReactCompilerOptions {
                    compilation_mode: "all".parse().unwrap(),
                    panic_threshold: "all_errors".parse().unwrap(),
                    no_emit: true,
                    environment: oxc_react_compiler::EnvironmentConfig {
                        validate_no_derived_computations_in_effects_exp: true,
                        enable_reset_cache_on_source_file_changes: Some(false),
                        ..oxc_react_compiler::EnvironmentConfig::default()
                    },
                    ..ReactCompilerOptions::default()
                };
                let diagnostics = match oxc_react_compiler::compile(
                    &parsed.program,
                    &semantic,
                    &allocator,
                    options,
                ) {
                    oxc_react_compiler::CompileResult::Success { diagnostics, .. } => diagnostics,
                    oxc_react_compiler::CompileResult::Fatal { diagnostics } => {
                        panic!("{name}, {anchors}: {diagnostics:?}")
                    }
                };
                let count = diagnostics
                    .iter()
                    .filter(|diagnostic| {
                        diagnostic.message
                            == "You might not need an effect. Derive values in render, not effects."
                    })
                    .count();
                if count != expected {
                    failures.push(format!(
                        "{name}, {anchors}: expected {expected}, got {count}: {diagnostics:?}"
                    ));
                }
            }
        }
        assert!(failures.is_empty(), "{}", failures.join("\n"));
    }

    #[test]
    fn fatal_locations_use_utf16_columns_and_javascript_line_breaks() {
        let source = "first\r\n😀 value";
        let start = source.find("value").unwrap() as u32;
        let diagnostic = oxc_diagnostics::OxcDiagnostic::error("Invalid value")
            .with_label(oxc_span::Span::new(start, start + 5));
        let result = located_fatal("transform-error", vec![diagnostic], source);
        let location = result.error_location.unwrap();
        assert_eq!((location.line, location.column), (2, 3));
        assert_eq!(result.diagnostics, ["Invalid value"]);
    }

    #[test]
    fn unlabelled_fatal_diagnostics_have_no_location() {
        let result = located_fatal(
            "transform-error",
            vec![oxc_diagnostics::OxcDiagnostic::error("Invalid value")],
            "source",
        );
        assert!(result.error_location.is_none());
    }

    #[test]
    fn failure_result_constructors_encode_disposition_without_artifacts() {
        let unsupported = unsupported("compatibility-boundary", ["detail"]);
        assert_eq!(unsupported.status, "unsupported");
        assert_eq!(
            unsupported.reason.as_deref(),
            Some("compatibility-boundary")
        );
        assert_eq!(unsupported.diagnostics, ["detail"]);
        assert!(!unsupported.changed);
        assert!(unsupported.code.is_none());
        assert!(unsupported.map.is_none());

        let error = fatal("internal-invariant", ["detail"]);
        assert_eq!(error.status, "error");
        assert_eq!(error.reason.as_deref(), Some("internal-invariant"));
        assert_eq!(error.diagnostics, ["detail"]);
        assert!(!error.changed);
        assert!(error.code.is_none());
        assert!(error.map.is_none());
    }

    fn nested_destructuring(depth: usize) -> String {
        let mut statement = "sink(value);".to_owned();
        for index in (0..depth).rev() {
            statement = format!(
                "const [value{index} = (() => {{ {statement} return value; }})()] = source;"
            );
        }
        statement
    }

    #[test]
    fn structural_helper_reporting_is_mode_independent() {
        for (source, configure) in [
            (
                "const value = {...input};",
                NativePreflightOptions {
                    object_rest_spread: Some(true),
                    ..NativePreflightOptions::default()
                },
            ),
            (
                "const view = <Widget a={1} {...props} />;",
                NativePreflightOptions {
                    jsx: Some("classic".into()),
                    jsx_pragma: Some("React.createElement".into()),
                    ..NativePreflightOptions::default()
                },
            ),
        ] {
            let mut inline_options = configure;
            inline_options.helpers_mode = Some("inline".into());
            let inline = transform(source.into(), "fixture.jsx".into(), inline_options).unwrap();

            let runtime_options = NativePreflightOptions {
                object_rest_spread: source.contains("input").then_some(true),
                jsx: source.contains("Widget").then(|| "classic".into()),
                jsx_pragma: source
                    .contains("Widget")
                    .then(|| "React.createElement".into()),
                helpers_mode: Some("runtime".into()),
                helpers_module_name: Some("@babel/runtime".into()),
                helpers_version: Some("7.29.7".into()),
                ..NativePreflightOptions::default()
            };
            let runtime = transform(source.into(), "fixture.jsx".into(), runtime_options).unwrap();
            assert_eq!(inline.status, "complete", "{:?}", inline.reason);
            assert_eq!(runtime.status, "complete", "{:?}", runtime.reason);
            assert_eq!(inline.helpers_used, runtime.helpers_used);
            assert!(
                !inline.helpers_used.is_empty(),
                "{source}: {:?}",
                inline.code
            );
            if source.contains("Widget") {
                assert!(inline.helpers_used.iter().any(|name| name == "extends"));
            }
        }
    }

    #[test]
    fn preserves_executable_module_strictness() {
        for (source, strict) in [
            ("export function probe(){return this;}", true),
            ("import 'dep';", true),
            ("export {};", true),
            ("const url = import.meta.url;", true),
            ("await work();", true),
            ("async function probe(){await work();}", false),
            ("module.exports = function(){return this;};", false),
            ("function probe(){return this;}", false),
        ] {
            let result = transform(
                source.into(),
                "fixture.js".into(),
                NativePreflightOptions::default(),
            )
            .unwrap();
            assert_eq!(result.status, "complete");
            assert_eq!(
                result.code.unwrap().contains("use strict"),
                strict,
                "{source}"
            );
        }
    }

    #[test]
    fn detects_jsx_from_the_parsed_ast() {
        let allocator = Allocator::default();
        let parsed = Parser::new(
            &allocator,
            "const view = <><Widget /></>;",
            source_type("fixture.jsx", "").unwrap(),
        )
        .parse();
        assert!(parsed.diagnostics.is_empty());
        let mut detector = JsxDetector(false);
        detector.visit_program(&parsed.program);
        assert!(detector.0);
    }

    #[test]
    fn native_layer_composed_with_visitor_layer_preserves_native_boundaries() {
        let result = transform(
            "const value: number = 1;".into(),
            "fixture.ts".into(),
            NativePreflightOptions {
                typescript: Some("strip".into()),
                ..NativePreflightOptions::default()
            },
        )
        .unwrap();
        let code = result.code.unwrap();
        let native_layer = result.map.unwrap();
        let (native_mappings, native_names) =
            compose_layer_chain(&[native_layer.as_ref()]).unwrap();
        let literal = code.find('1').unwrap();
        let pieces = build(
            &code,
            vec![EditCommand {
                kind: EditKind::Replace,
                start: literal as u32,
                end: literal as u32 + 1,
                content: Some("200".into()),
                parts: Vec::new(),
                destination: None,
                mapping: Some(MappingPolicy::AnchorStart),
                names: None,
                order: None,
                group_parent: None,
                group_range: None,
                self_copy: false,
                copy_at_start: false,
            }],
        )
        .unwrap();
        let (_, visitor_mappings, visitor_names) = render(&code, &pieces, "boundary");
        let (_, visitor_layer) = crate::sourcemap::render_decoded(&code, &pieces, "boundary");
        let (composed, names) =
            compose_layer_chain(&[native_layer.as_ref(), visitor_layer.as_slice()]).unwrap();

        let legacy = compose(
            &visitor_mappings,
            &native_mappings,
            visitor_names.len() as u32,
        );
        assert_ne!(composed, legacy);
        let composed_columns = crate::sourcemap::decoded_generated_columns(&composed);
        let legacy_columns = crate::sourcemap::decoded_generated_columns(&legacy);
        assert!(composed_columns[0].contains(&6));
        assert!(!legacy_columns[0].contains(&6));
        let mut expected_names = visitor_names;
        expected_names.extend(native_names);
        assert_eq!(names, expected_names);
    }

    #[test]
    fn codegen_layer_closes_its_trailing_line_before_an_eof_edit() {
        let result = transform(
            "const value: number = 1;".into(),
            "fixture.ts".into(),
            NativePreflightOptions {
                typescript: Some("strip".into()),
                ..NativePreflightOptions::default()
            },
        )
        .unwrap();
        let code = result.code.unwrap();
        assert!(code.ends_with('\n'));
        let native_layer = result.map.unwrap();
        let eof = code.len() as u32;
        let pieces = build(
            &code,
            vec![EditCommand {
                kind: EditKind::Replace,
                start: eof,
                end: eof,
                content: Some("tail".into()),
                parts: Vec::new(),
                destination: None,
                mapping: Some(MappingPolicy::AnchorStart),
                names: None,
                order: None,
                group_parent: None,
                group_range: None,
                self_copy: false,
                copy_at_start: false,
            }],
        )
        .unwrap();
        let (_, eof_layer) = crate::sourcemap::render_decoded(&code, &pieces, "boundary");
        let (mappings, _) =
            compose_layer_chain(&[native_layer.as_ref(), eof_layer.as_slice()]).unwrap();

        assert_eq!(
            mappings
                .split(';')
                .next_back()
                .and_then(|line| line.split(',').next()),
            Some("A")
        );
    }

    #[test]
    fn codegen_segments_retain_unmapped_duplicate_boundaries() {
        let mut words = Vec::new();
        push_codegen_segment(&mut words, [0, 4, 0, 4, 0]);
        push_codegen_segment(&mut words, [0, 4, u32::MAX, u32::MAX, 0]);
        assert_eq!(words, [0, 4, u32::MAX, u32::MAX, 0]);
    }

    #[test]
    fn nested_destructuring_completes_in_one_plan() {
        let result = transform(
            nested_destructuring(12),
            "fixture.js".into(),
            NativePreflightOptions {
                destructuring: Some(true),
                helpers_mode: Some("inline".into()),
                ..NativePreflightOptions::default()
            },
        )
        .unwrap();
        assert_eq!(result.status, "complete", "{:?}", result.reason);
    }

    #[test]
    fn deeply_nested_destructuring_has_no_fixpoint_limit() {
        let result = transform(
            nested_destructuring(128),
            "fixture.js".into(),
            NativePreflightOptions {
                destructuring: Some(true),
                helpers_mode: Some("inline".into()),
                ..NativePreflightOptions::default()
            },
        )
        .unwrap();
        assert_eq!(result.status, "complete", "{:?}", result.reason);
    }

    #[test]
    fn loose_object_rest_does_not_rewrite_user_helper_strings() {
        let marker = "@babel/runtime/helpers/objectWithoutProperties";
        let result = transform(
            format!(
                "const marker = '{marker}'; function read({{ value, ...rest }}) {{ return [marker, rest]; }}"
            ),
            "fixture.js".into(),
            NativePreflightOptions {
                object_rest_spread: Some(true),
                object_rest_spread_loose: Some(true),
                helpers_mode: Some("runtime".into()),
                helpers_module_name: Some("@babel/runtime".into()),
                helpers_version: Some("7.29.7".into()),
                ..NativePreflightOptions::default()
            },
        )
        .unwrap();
        assert_eq!(result.status, "complete");
        let code = result.code.unwrap();
        assert!(code.contains(&format!("marker = \"{marker}\"")), "{code}");
        assert!(
            code.contains("helpers/objectWithoutPropertiesLoose"),
            "{code}"
        );
    }

    #[test]
    fn selected_absent_structural_transforms_are_identity_results() {
        for options in [
            NativePreflightOptions {
                parameters: Some(true),
                ..NativePreflightOptions::default()
            },
            NativePreflightOptions {
                for_of: Some(true),
                ..NativePreflightOptions::default()
            },
            NativePreflightOptions {
                destructuring: Some(true),
                ..NativePreflightOptions::default()
            },
        ] {
            let result =
                transform("const value = source;".into(), "fixture.js".into(), options).unwrap();
            assert_eq!(result.status, "complete", "{:?}", result.reason);
            assert!(!result.changed);
            assert_eq!(result.code.as_deref(), Some("const value = source;"));
        }
    }

    #[test]
    fn empty_structural_destructuring_plan_preserves_unowned_parameter_syntax() {
        let result = transform(
            "function read({ value }) { return value; }".into(),
            "fixture.js".into(),
            NativePreflightOptions {
                destructuring: Some(true),
                ..NativePreflightOptions::default()
            },
        )
        .unwrap();
        assert_eq!(result.status, "complete", "{:?}", result.reason);
        assert!(!result.changed);
        assert_eq!(
            result.code.as_deref(),
            Some("function read({ value }) { return value; }")
        );
    }

    #[test]
    fn language_prepasses_do_not_infer_legacy_helpers_from_user_text() {
        let marker = "@babel/runtime/helpers/objectWithoutProperties";
        let typescript = transform(
            format!("const marker: string = '{marker}'; let value: number = 1;"),
            "fixture.ts".into(),
            NativePreflightOptions {
                typescript: Some("strip".into()),
                block_scoping: Some(true),
                ..NativePreflightOptions::default()
            },
        )
        .unwrap();
        assert_eq!(typescript.status, "complete");
        assert!(typescript.helpers_used.is_empty());
        assert!(typescript.code.unwrap().contains(marker));

        let decorators = transform(
            format!("const marker = '{marker}'; @sealed class Value {{}}"),
            "fixture.js".into(),
            NativePreflightOptions {
                legacy_decorators: Some(true),
                classes: Some(true),
                helpers_mode: Some("inline".into()),
                ..NativePreflightOptions::default()
            },
        )
        .unwrap();
        assert_eq!(decorators.status, "complete", "{:?}", decorators.reason);
        assert!(decorators.code.unwrap().contains(marker));
        assert!(
            decorators
                .helpers_used
                .iter()
                .all(|helper| !helper.contains("objectWithoutProperties"))
        );
    }
}
