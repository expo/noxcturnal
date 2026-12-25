pub(crate) mod analysis;
mod binding_visibility;
pub(crate) mod constant_eval;
pub(crate) mod declarator_editing;
pub(crate) mod edit;
pub(crate) mod retained_index;
pub(crate) mod value_transport;

pub(crate) mod function_extraction;

/// Erased syntax wrappers preserve the expression's runtime reference semantics.
pub(crate) fn runtime_inner_expression<'a, 'b>(
    mut expression: &'b oxc_ast::ast::Expression<'a>,
) -> &'b oxc_ast::ast::Expression<'a> {
    use oxc_ast::ast::Expression;
    loop {
        expression = match expression {
            Expression::ParenthesizedExpression(node) => &node.expression,
            Expression::TSAsExpression(node) => &node.expression,
            Expression::TSSatisfiesExpression(node) => &node.expression,
            Expression::TSNonNullExpression(node) => &node.expression,
            Expression::TSTypeAssertion(node) => &node.expression,
            Expression::TSInstantiationExpression(node) => &node.expression,
            _ => return expression,
        };
    }
}

pub(crate) fn is_direct_eval_call(kind: oxc_ast::AstKind<'_>) -> bool {
    matches!(kind, oxc_ast::AstKind::CallExpression(call)
        if !call.optional && runtime_inner_expression(&call.callee).is_specific_id("eval"))
}

pub(crate) mod extraction_environment;

mod extraction_environment_chain;
pub(crate) mod extraction_owner_facts;
mod extraction_super_semantics;

pub(crate) mod extraction_class_owner;
pub(crate) mod extraction_owner_method_facts;

pub(crate) mod extraction_object_owner;

#[cfg(test)]
mod direct_eval_tests {
    #[test]
    fn parentheses_preserve_direct_eval_scope_flags() {
        for (expression, direct) in [
            ("eval('x')", true),
            ("(eval)('x')", true),
            ("((eval))('x')", true),
            ("(0, eval)('x')", false),
            ("eval?.('x')", false),
        ] {
            let allocator = oxc_allocator::Allocator::default();
            let parsed =
                oxc_parser::Parser::new(&allocator, expression, oxc_span::SourceType::mjs())
                    .parse();
            assert!(parsed.diagnostics.is_empty());
            let semantic = oxc_semantic::SemanticBuilder::new().build(&parsed.program);
            assert!(semantic.diagnostics.is_empty());
            let scoping = semantic.semantic.scoping();
            assert_eq!(
                scoping
                    .scope_flags(scoping.root_scope_id())
                    .contains_direct_eval(),
                direct,
                "{expression}"
            );
        }
    }
}
