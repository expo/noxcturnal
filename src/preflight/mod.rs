//! Facade for the planned native preflight phase.

mod arguments;
mod block_scoping;
mod classes;
mod destructuring;
#[cfg(test)]
mod failure_inventory;
mod for_of;
pub mod helpers;
mod object_spread;
mod optimize;
pub mod options;
mod parameters;
mod regexp;
mod statements;
pub mod transform;

pub use options::NativePreflightOptions;
pub use transform::NativePreflightResult;

use oxc_ast::ast::{Expression, NumberBase};
use oxc_ast::builder::{AstBuilder, GetAstBuilder};
use oxc_span::Span;
use oxc_syntax::operator::UnaryOperator;
use rustc_hash::FxHashSet;

/// A with environment can intercept generated references even inside a
/// nested function. Its properties are absent from the static symbol table.
fn in_with_scope(semantic: &oxc_semantic::Semantic<'_>, scope: oxc_semantic::ScopeId) -> bool {
    if !semantic.has_with_statement() {
        return false;
    }
    let scoping = semantic.scoping();
    scoping.scope_ancestors(scope).any(|id| {
        scoping
            .scope_flags(id)
            .contains(oxc_syntax::scope::ScopeFlags::With)
    })
}

/// A generated binding can shadow a free reference just as easily as it
/// can collide with a declaration. Reserve both before choosing any names.
fn reserved_names(scoping: &oxc_semantic::Scoping) -> FxHashSet<String> {
    reserved_names_with_global_prefix(scoping, "")
}

fn reserved_names_with_global_prefix(
    scoping: &oxc_semantic::Scoping,
    prefix: &str,
) -> FxHashSet<String> {
    scoping
        .symbol_names()
        .chain(
            scoping
                .root_unresolved_references()
                .keys()
                .map(|name| name.as_str())
                .filter(|name| name.starts_with(prefix)),
        )
        .map(str::to_owned)
        .collect()
}

pub(super) trait NameReservations {
    fn contains(&self, name: &str) -> bool;
    fn insert(&mut self, name: String) -> bool;
    fn len(&self) -> usize;
}

impl NameReservations for FxHashSet<String> {
    fn contains(&self, name: &str) -> bool {
        self.contains(name)
    }
    fn insert(&mut self, name: String) -> bool {
        self.insert(name)
    }
    fn len(&self) -> usize {
        self.len()
    }
}

pub(super) fn reserve_generated_name(base: &str, used: &mut impl NameReservations) -> String {
    if used.insert(base.to_owned()) {
        return base.to_owned();
    }
    for suffix in used.len().max(2).. {
        let candidate = format!("{base}{suffix}");
        if used.insert(candidate.clone()) {
            return candidate;
        }
    }
    unreachable!()
}

pub(super) fn void_zero<'a>(ast: &AstBuilder<'a>, span: Span) -> Expression<'a> {
    Expression::new_unary_expression(
        span,
        UnaryOperator::Void,
        Expression::new_numeric_literal(span, 0.0, None, NumberBase::Decimal, ast.builder()),
        ast.builder(),
    )
}

fn clear_leading_pure_annotation(expression: &mut Expression<'_>) {
    match expression {
        Expression::CallExpression(call) => call.pure = false,
        Expression::NewExpression(new) => new.pure = false,
        Expression::ParenthesizedExpression(parenthesized) => {
            clear_leading_pure_annotation(&mut parenthesized.expression);
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use oxc_allocator::Allocator;
    use oxc_parser::Parser;
    use oxc_semantic::SemanticBuilder;
    use oxc_span::SourceType;

    #[test]
    fn with_summary_tracks_statements_independently_of_node_storage() {
        for build_nodes in [false, true] {
            for (source, expected) in [
                (
                    "function f(...xs) { return { with: 'with (x) {}' }; }",
                    false,
                ),
                ("function f() { with (obj) { return () => value; } }", true),
            ] {
                let allocator = Allocator::default();
                let parsed = Parser::new(&allocator, source, SourceType::cjs()).parse();
                assert!(parsed.diagnostics.is_empty());
                let result = SemanticBuilder::new()
                    .with_build_nodes(build_nodes)
                    .build(&parsed.program);
                assert_eq!(result.semantic.has_with_statement(), expected);
            }
        }
    }
}
