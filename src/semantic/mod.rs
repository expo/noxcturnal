mod binding_visibility;
pub(crate) mod constant_eval;
pub(crate) mod declarator_editing;
pub(crate) mod retained_index;
pub(crate) mod value_transport;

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
