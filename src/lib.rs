mod edit;
mod engine;
mod event_types;
mod flow;
mod generated;
mod output;
mod parse_failure;
pub mod preflight;
mod protocol;
mod semantic;
mod sourcemap;
mod syntax;

use napi_derive::napi;

pub use edit::{EditCommand, EditKind, MappingPolicy};
pub use event_types::ParseClassification;
pub use flow::NativeFlowErasure;
pub use sourcemap::function_map::FunctionMap;

#[napi]
pub fn classify(filename: String, source: String) -> ParseClassification {
    syntax::classification::classify_source(&filename, &source)
}

#[napi]
pub fn source_hints(source: String) -> Vec<String> {
    ["process.env", "require", "import", "export"]
        .into_iter()
        .filter(|hint| source.contains(hint))
        .map(str::to_owned)
        .collect()
}

#[napi]
pub fn validate_identifier(name: String) -> napi::Result<()> {
    use oxc_syntax::{identifier::is_identifier_name, keyword::is_reserved_keyword};
    if !is_identifier_name(&name) || is_reserved_keyword(&name) {
        return Err(napi::Error::new(
            napi::Status::InvalidArg,
            format!("Invalid identifier: {name}"),
        ));
    }
    Ok(())
}

#[napi]
pub fn is_identifier_name(name: String) -> bool {
    oxc_syntax::identifier::is_identifier_name(&name)
}

#[napi(object)]
#[derive(Default)]
pub struct BindingIdentifierOptions {
    pub source_type: Option<String>,
    pub strict: Option<bool>,
    pub r#async: Option<bool>,
    pub generator: Option<bool>,
    pub kind: Option<String>,
}

#[napi]
pub fn is_binding_identifier(
    name: String,
    options: BindingIdentifierOptions,
) -> napi::Result<bool> {
    use oxc_allocator::Allocator;
    use oxc_parser::Parser;
    use oxc_span::SourceType;
    let source_type = match options.source_type.as_deref() {
        None | Some("module") => SourceType::mjs(),
        Some("script") => SourceType::cjs(),
        Some(value) => {
            return Err(napi::Error::from_reason(format!(
                "Invalid identifier sourceType: {value}"
            )));
        }
    };
    if !oxc_syntax::identifier::is_identifier_name(&name) {
        return Ok(false);
    }
    let kind = options.kind.as_deref().unwrap_or("parameter");
    if !matches!(kind, "parameter" | "var" | "let" | "const") {
        return Err(napi::Error::from_reason(format!(
            "Invalid binding kind: {kind}"
        )));
    }
    let parameters = if kind == "parameter" {
        name.as_str()
    } else {
        ""
    };
    let body = if kind == "parameter" {
        String::new()
    } else {
        format!("{kind} {name}{};", if kind == "const" { "=0" } else { "" })
    };
    let source = format!(
        "{}{}function{} __noxcturnal__({parameters}) {{{body}}}",
        if options.strict.unwrap_or(false) {
            "\"use strict\";"
        } else {
            ""
        },
        if options.r#async.unwrap_or(false) {
            "async "
        } else {
            ""
        },
        if options.generator.unwrap_or(false) {
            "*"
        } else {
            ""
        },
    );
    let allocator = Allocator::default();
    let parsed = Parser::new(&allocator, &source, source_type).parse();
    if !parsed.diagnostics.is_empty() {
        return Ok(false);
    }
    Ok(crate::semantic::analysis::Build::Binding
        .run(&parsed.program, Default::default())
        .diagnostics
        .is_empty())
}

#[napi]
pub fn original_source_position(
    mappings: String,
    line: u32,
    column: u32,
) -> Option<preflight::transform::NativeErrorLocation> {
    if line == 0 {
        return None;
    }
    sourcemap::trace_input_position(&mappings, line - 1, column).map(|(line, column)| {
        preflight::transform::NativeErrorLocation {
            line: line + 1,
            column,
        }
    })
}

#[napi]
pub fn native_preflight_transform(
    source: String,
    filename: String,
    options: preflight::NativePreflightOptions,
) -> napi::Result<preflight::NativePreflightResult> {
    preflight::transform::transform(source, filename, options)
}

/// Erases the Flow syntax in `source` so the ordinary Oxc path can parse it.
///
/// Reports `unsupported` when built without the `flow_parser` feature, and
/// `bailed` when the rules decline the file; either way the caller falls back
/// to its registered parser adapter.
#[napi]
pub fn native_flow_erase(
    source: String,
    filename: String,
    source_map_mode: Option<String>,
) -> napi::Result<NativeFlowErasure> {
    flow::erase(&source, &filename, source_map_mode.as_deref())
}

#[napi]
pub fn materialize_routed_buffer(
    source: String,
    filename: String,
    manifest: napi::bindgen_prelude::Either<
        napi::bindgen_prelude::Buffer,
        &engine::NativeCompiledManifest,
    >,
    root_start: Option<u32>,
    root_end: Option<u32>,
) -> napi::Result<napi::bindgen_prelude::Buffer> {
    engine::materialize_routed_buffer(&source, &filename, manifest, root_start, root_end)
}

#[napi]
pub fn commit_packed_buffer(
    source: String,
    filename: String,
    data: napi::bindgen_prelude::Buffer,
    source_map_mode: Option<String>,
) -> napi::Result<engine::NativeCommitResult> {
    edit::commit::commit_packed_buffer(&source, &filename, &data, source_map_mode.as_deref())
}

#[napi]
pub fn commit_decoded_buffer(
    source: String,
    filename: String,
    data: napi::bindgen_prelude::Buffer,
    source_map_mode: Option<String>,
) -> napi::Result<engine::NativeDecodedCommit> {
    edit::commit::commit_decoded_buffer(&source, &filename, &data, source_map_mode.as_deref())
}

#[napi]
pub fn compose_decoded_chain(
    layers: Vec<napi::bindgen_prelude::Buffer>,
) -> napi::Result<engine::NativeVlqMap> {
    let layers: Vec<&[u8]> = layers.iter().map(|layer| layer.as_ref()).collect();
    engine::compose_decoded_chain(&layers)
}

#[napi]
pub fn compose_mappings(outer: String, inner: String, outer_name_count: u32) -> String {
    sourcemap::compose(&outer, &inner, outer_name_count)
}

#[napi]
pub fn generate_function_map(source: String, filename: String) -> napi::Result<FunctionMap> {
    sourcemap::function_map::generate(&source, &filename)
}

#[napi]
pub fn validate_expression(code: String, parser_mode: Option<String>) -> napi::Result<()> {
    syntax::fragments::validate_expression(&code, parser_mode.as_deref())
}

#[napi]
pub fn validate_statements(code: String, parser_mode: Option<String>) -> napi::Result<()> {
    syntax::fragments::validate_statements(&code, parser_mode.as_deref())
}

#[napi]
pub fn validate_program(source: String, filename: String) -> napi::Result<()> {
    syntax::validation::validate_source(&source, &filename)
}
