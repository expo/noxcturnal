use std::cell::Cell;

use crate::syntax::parsed::{
    OwnedProgram, StructuralSyntax, is_destructuring, is_sync_for_of, parse_owned,
};
use napi::{
    Error, Result, Status,
    bindgen_prelude::{Buffer, Either},
};
use napi_derive::napi;
use oxc_ast::{AstKind, ast::TSEnumMemberName};
use oxc_ast_visit::{Visit, walk};
use oxc_ecmascript::IsSimpleParameterList;
#[cfg(test)]
use oxc_semantic::Stats;
use oxc_syntax::scope::{ScopeFlags, ScopeId};

use crate::generated::event_schema::{NODE_TYPE_COUNT, ast_kind_protocol_id, node_type_name};
use crate::syntax::{classification::source_type, validation::validate_program};

use super::manifest::ResolvedManifest;
use super::{NativeCompiledManifest, collect::materialize_program, session::NativeIndexedSession};

struct SyntaxFacts {
    // Protocol node IDs are one-based; reserve slot zero as well.
    types: [bool; NODE_TYPE_COUNT + 1],
    structural: StructuralSyntax,
    async_function: bool,
    generator_function: bool,
    stats: crate::semantic::analysis::Counts,
    nodes: u32,
}

impl<'a> Visit<'a> for SyntaxFacts {
    fn enter_node(&mut self, kind: AstKind<'a>) {
        self.types[ast_kind_protocol_id(kind) as usize] = true;
        self.nodes += 1;
        self.stats.node(kind);
        if self.structural.plain_language {
            self.structural.plain_language = crate::syntax::parsed::simple_language_node(kind);
        }
        match kind {
            AstKind::VariableDeclaration(decl) => {
                self.structural.lexical |= decl.kind.is_lexical();
            }
            AstKind::FormalParameters(params) => {
                self.structural.parameters |= !params.is_simple_parameter_list();
            }
            _ if is_sync_for_of(kind) => self.structural.iteration = true,
            _ if is_destructuring(kind) => self.structural.patterns = true,
            AstKind::Function(function) => {
                self.async_function |= function.r#async;
                self.generator_function |= function.generator;
            }
            AstKind::ArrowFunctionExpression(function) => {
                self.async_function |= function.r#async;
            }
            _ => {}
        }
    }

    fn enter_scope(&mut self, _: ScopeFlags, _: &Cell<Option<ScopeId>>) {
        self.stats.scope();
    }

    fn visit_ts_enum_member_name(&mut self, name: &TSEnumMemberName<'a>) {
        self.stats.enum_member();
        walk::walk_ts_enum_member_name(self, name);
    }
}

/// Own the input parse while JavaScript selects the applicable plugin contracts.
/// Materialization consumes this owner, so selection never requires a second parse.
#[napi]
pub struct NativeParsedSource {
    parsed: Option<OwnedProgram>,
    filename: String,
    module_filename: Option<String>,
}

#[napi]
impl NativeParsedSource {
    #[napi(constructor)]
    pub fn new(source: String, filename: String, module_filename: Option<String>) -> Result<Self> {
        let mut source_type = source_type(&filename, &source)?;
        if module_filename
            .as_deref()
            .is_some_and(|filename| filename.ends_with(".mjs"))
        {
            source_type = source_type.with_module(true);
        }
        let parsed = parse_owned(source, source_type, false);
        if !parsed.borrow_dependent().diagnostics.is_empty() {
            return Err(crate::parse_failure::error(
                &parsed.borrow_owner().source,
                &parsed.borrow_dependent().diagnostics,
                "indexed-session",
            ));
        }
        Ok(Self {
            parsed: Some(parsed),
            filename,
            module_filename,
        })
    }

    /// Output policy uses the already-owned parse, independently of selected phases.
    #[napi]
    pub fn needs_strict_output(&self) -> Result<bool> {
        let parsed = self.parsed.as_ref().ok_or_else(consumed)?;
        Ok(parsed.with_dependent(|_owner, parsed| {
            crate::output::needs_strict_output(
                &parsed.program,
                &parsed.module_record,
                self.module_filename.as_deref().unwrap_or(&self.filename),
            )
        }))
    }

    #[napi]
    pub fn function_map(&self) -> Result<crate::sourcemap::function_map::FunctionMap> {
        let parsed = self.parsed.as_ref().ok_or_else(consumed)?;
        Ok(parsed.with_dependent(|owner, parsed| {
            crate::sourcemap::function_map::collect(&owner.source, &self.filename, &parsed.program)
        }))
    }

    #[napi]
    pub fn syntax_facts(&self) -> Result<Vec<String>> {
        let parsed = self.parsed.as_ref().ok_or_else(consumed)?;
        #[cfg(feature = "semantic_trace")]
        let _operation = crate::semantic::analysis::Timing::start("selection");
        let mut facts = SyntaxFacts {
            types: [false; NODE_TYPE_COUNT + 1],
            structural: StructuralSyntax {
                plain_language: parsed
                    .borrow_dependent()
                    .program
                    .source_type
                    .is_typescript(),
                ..Default::default()
            },
            async_function: false,
            generator_function: false,
            stats: Default::default(),
            nodes: 0,
        };
        facts.visit_program(&parsed.borrow_dependent().program);
        parsed
            .borrow_owner()
            .counts
            .set(Some(facts.stats.finish(facts.nodes)));
        parsed.borrow_owner().structural.set(Some(facts.structural));
        let mut names = facts
            .types
            .iter()
            .enumerate()
            .filter_map(|(id, present)| {
                present
                    .then(|| node_type_name(id as u32).map(str::to_owned))
                    .flatten()
            })
            .collect::<Vec<_>>();
        if facts.async_function {
            names.push("AsyncFunction".into());
        }
        if facts.generator_function {
            names.push("GeneratorFunction".into());
        }
        Ok(names)
    }

    #[napi]
    pub fn materialize(
        &mut self,
        retention_manifest: Either<Buffer, &NativeCompiledManifest>,
        initial_route_manifest: Either<Buffer, &NativeCompiledManifest>,
    ) -> Result<NativeIndexedSession> {
        let parsed = self.parsed.take().ok_or_else(consumed)?;
        let retention_manifest = ResolvedManifest::new(retention_manifest)?;
        let initial_route_manifest = ResolvedManifest::new(initial_route_manifest)?;
        let parts = parsed.with_dependent(|owner, parsed| {
            materialize_program(
                &owner.source,
                &owner.allocator,
                &parsed.program,
                Some(retention_manifest.compiled()),
                Some(initial_route_manifest.compiled()),
                true,
                owner.counts.get(),
            )
        })?;
        Ok(NativeIndexedSession::from_parts(
            parsed.into_owner().source,
            self.filename.clone(),
            Some(initial_route_manifest.key()),
            parts,
        ))
    }

    #[napi]
    pub fn materialize_routed(
        &mut self,
        manifest: Either<Buffer, &NativeCompiledManifest>,
    ) -> Result<Buffer> {
        let manifest = ResolvedManifest::new(manifest)?;
        let parsed = self.parsed.take().ok_or_else(consumed)?;
        project_routed(&parsed, manifest.compiled())
    }

    /// Borrow the pristine parse for a scalar observer immediately before native work.
    #[napi]
    pub fn observe_routed(
        &self,
        manifest: Either<Buffer, &NativeCompiledManifest>,
    ) -> Result<Buffer> {
        let manifest = ResolvedManifest::new(manifest)?;
        let parsed = self.parsed.as_ref().ok_or_else(consumed)?;
        project_routed(parsed, manifest.compiled())
    }

    /// A file with no applicable plugins still needs all ordinary early-error checks.
    #[napi]
    pub fn validate(&mut self) -> Result<()> {
        let parsed = self.parsed.take().ok_or_else(consumed)?;
        parsed.with_dependent(|owner, parsed| {
            if let Some(stats) = owner.counts.get() {
                crate::syntax::validation::validate_program_with_stats(
                    &parsed.program,
                    "indexed-session",
                    stats,
                )
                .map(|_| ())
            } else {
                validate_program(&parsed.program, "indexed-session", &owner.allocator).map(|_| ())
            }
        })
    }

    #[napi]
    pub fn close(&mut self) {
        self.parsed = None;
    }
}

impl NativeParsedSource {
    pub(super) fn take_program(&mut self) -> Result<OwnedProgram> {
        self.parsed.take().ok_or_else(consumed)
    }
}

fn project_routed(
    parsed: &OwnedProgram,
    manifest: &crate::protocol::manifest::CompiledManifest,
) -> Result<Buffer> {
    parsed.with_dependent(|owner, parsed| {
        super::routed::materialize_routed_program(
            &owner.source,
            &owner.allocator,
            &parsed.program,
            manifest,
            None,
            &owner.counts,
        )
    })
}

fn consumed() -> Error {
    Error::new(Status::GenericFailure, "parsed-source-consumed")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn facts(source: &str) -> Vec<String> {
        NativeParsedSource::new(source.into(), "input.js".into(), None)
            .unwrap()
            .syntax_facts()
            .unwrap()
    }

    #[test]
    fn selection_proves_plain_language_only_for_unmodified_syntax() {
        for (source, plain) in [
            ("function f(x) { return x + 1 }", true),
            ("export default function f(x) {return x}", true),
            ("function f(x?) {}", false),
            ("function f(x = 0) {}", false),
            ("function f(this: Foo) {}", false),
            ("declare const x: number;", false),
            ("let x!: number;", false),
            ("function f<T>() {}", false),
            ("export type A = string;", false),
            ("import type { T } from 't';", false),
            ("export {};", false),
            ("export { missing };", false),
            ("const x = 1e1000;", false),
            ("@dec class C {}", false),
            ("const x = f<string>();", false),
        ] {
            let parsed = NativeParsedSource::new(source.into(), "fixture.ts".into(), None).unwrap();
            parsed.syntax_facts().unwrap();
            assert_eq!(
                parsed
                    .parsed
                    .as_ref()
                    .unwrap()
                    .borrow_owner()
                    .structural
                    .get()
                    .unwrap()
                    .plain_language,
                plain,
                "{source}"
            );
        }
    }

    #[test]
    fn selected_native_plans_skip_only_proven_absent_work() {
        use crate::preflight::{NativePreflightOptions, transform::transform_resident};
        use crate::semantic::analysis::{Build, TRACE};
        for (source, active) in [
            ("function f(x){var y=x;return y}", false),
            ("function f(x=1){return x}", true),
            ("var f=(...xs)=>xs", true),
            ("const value=source", true),
            ("var {a}=o", true),
            ("var a; [a]=xs", true),
            ("for(var x of xs) use(x)", true),
            ("let x;let x", true),
        ] {
            let run = |selected| {
                let mut parsed =
                    NativeParsedSource::new(source.into(), "input.cjs".into(), None).unwrap();
                if selected {
                    parsed.syntax_facts().unwrap();
                }
                TRACE.with_borrow_mut(Vec::clear);
                let result = transform_resident(
                    source.into(),
                    "input.cjs".into(),
                    NativePreflightOptions {
                        parameters: Some(true),
                        block_scoping: Some(true),
                        destructuring: Some(true),
                        for_of: Some(true),
                        ..Default::default()
                    },
                    false,
                    None,
                    Some(parsed.take_program().unwrap()),
                );
                let events = TRACE.take();
                assert_eq!(
                    events[0].0,
                    if active || !selected {
                        Build::Input { indexed: true }
                    } else {
                        Build::Validation
                    },
                    "{source}"
                );
                result
                    .map(|r| (r.status, r.code, r.helpers_used, r.reason))
                    .map_err(|e| e.to_string())
            };
            assert_eq!(run(true), run(false), "{source}");
        }
    }

    #[test]
    fn syntax_features_ignore_comments_literals_and_property_names() {
        let facts = facts(
            "// async class super\nconst text='async function* fake(){}'; const obj={async:1,super:2,class:3}; function ordinary(){}",
        );
        assert!(facts.iter().any(|fact| fact == "Function"));
        for absent in ["AsyncFunction", "GeneratorFunction", "Super", "Class"] {
            assert!(!facts.iter().any(|fact| fact == absent));
        }
    }

    #[test]
    fn syntax_features_include_nested_methods_and_async_arrows() {
        let facts =
            facts("const 雪=async()=>1; class C extends B { async *method(){yield super.value} }");
        for present in ["AsyncFunction", "GeneratorFunction", "Super", "Class"] {
            assert!(facts.iter().any(|fact| fact == present));
        }
    }

    #[test]
    fn syntax_features_include_the_highest_protocol_node_id() {
        let facts = NativeParsedSource::new("type Unknown = (?);".into(), "input.ts".into(), None)
            .unwrap()
            .syntax_facts()
            .unwrap();
        assert!(facts.iter().any(|fact| fact == "JSDocUnknownType"));
    }

    #[test]
    fn syntax_selection_reuses_exact_semantic_allocation_counts() {
        for (filename, source) in [
            (
                "input.js",
                "function outer(value = () => unknown) { try { return value(); } catch ({message}) { return message; } }",
            ),
            (
                "input.js",
                "var repeated; var repeated; class C extends Base { #value = 1; static { const local = 2; } method() { return this.#value; } }",
            ),
            (
                "input.ts",
                "interface I<T> { value: T } type Mapper<T> = T extends infer U ? U : never; enum E { First, Second = 2 } namespace N { export const value = E.First; }",
            ),
            (
                "input.tsx",
                "const View = <T,>(value: T) => <Widget value={value} />;",
            ),
        ] {
            let mut parsed = NativeParsedSource::new(source.into(), filename.into(), None).unwrap();
            let expected =
                Stats::count(&parsed.parsed.as_ref().unwrap().borrow_dependent().program);
            let initial_facts = parsed.syntax_facts().unwrap();
            assert_eq!(parsed.syntax_facts().unwrap(), initial_facts);
            let actual = parsed
                .parsed
                .as_ref()
                .unwrap()
                .borrow_owner()
                .counts
                .get()
                .unwrap();
            assert_eq!(
                (
                    actual.nodes,
                    actual.scopes,
                    actual.symbols,
                    actual.references
                ),
                (
                    expected.nodes,
                    expected.scopes,
                    expected.symbols,
                    expected.references
                ),
                "{filename}: {source}",
            );
            // The same cached counts feed ordinary early-error validation;
            // successful validation still consumes exactly this parse.
            parsed.validate().unwrap();
            assert!(parsed.syntax_facts().is_err());
        }
    }

    #[test]
    fn cached_syntax_counts_do_not_skip_early_errors() {
        let mut parsed = NativeParsedSource::new(
            "let duplicate; let duplicate;".into(),
            "input.js".into(),
            None,
        )
        .unwrap();
        parsed.syntax_facts().unwrap();
        assert!(parsed.validate().is_err());
        assert!(parsed.syntax_facts().is_err());
        parsed.close();
        parsed.close();
    }

    #[test]
    fn validation_consumes_the_parse_and_close_is_idempotent() {
        let mut parsed =
            NativeParsedSource::new("const value=1;".into(), "input.js".into(), None).unwrap();
        parsed.validate().unwrap();
        assert!(parsed.syntax_facts().is_err());
        parsed.close();
        parsed.close();
    }
}
