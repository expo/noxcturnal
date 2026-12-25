use oxc_allocator::{Allocator, TakeIn};
use oxc_ast::{AstKind, ast::Program};
use oxc_parser::{ParseOptions, Parser};
use oxc_span::SourceType;
use self_cell::self_cell;

/// Negative facts are valid only on the exact parse visited by selection.
/// Direct parses have no summary and follow normal preflight planning.
#[derive(Clone, Copy, Default)]
pub(crate) struct StructuralSyntax {
    pub(crate) plain_language: bool,
    pub(crate) lexical: bool,
    pub(crate) parameters: bool,
    pub(crate) iteration: bool,
    pub(crate) patterns: bool,
}

/// Positive proof shared by selection and post-erasure emission. Some TS
/// modifiers have no child node. Empty exports can be synthesized by the
/// eraser, and default initializers live on the formal itself.
pub(crate) fn simple_language_node(kind: AstKind<'_>) -> bool {
    use oxc_ecmascript::IsSimpleParameterList;
    match kind {
        // Erasure can make a string statement look like a directive. The
        // readable printer also changes overflowing literals into identifiers.
        AstKind::ExpressionStatement(s) => !s.expression.without_parentheses().is_string_literal(),
        AstKind::NumericLiteral(n) => n.value.is_finite(),
        AstKind::VariableDeclaration(d) => !d.declare,
        AstKind::VariableDeclarator(d) => !d.definite,
        AstKind::Function(f) => !f.declare && f.body.is_some() && f.this_param.is_none(),
        AstKind::FormalParameters(p) => p.is_simple_parameter_list(),
        AstKind::FormalParameter(p) => {
            !p.optional && p.accessibility.is_none() && !p.readonly && !p.r#override
        }
        _ => matches!(
            kind,
            AstKind::Program(_)
                | AstKind::Directive(_)
                | AstKind::ExportDefaultDeclaration(_)
                | AstKind::FunctionBody(_)
                | AstKind::BindingIdentifier(_)
                | AstKind::ReturnStatement(_)
                | AstKind::BinaryExpression(_)
                | AstKind::LogicalExpression(_)
                | AstKind::UnaryExpression(_)
                | AstKind::ConditionalExpression(_)
                | AstKind::CallExpression(_)
                | AstKind::IdentifierReference(_)
                | AstKind::StaticMemberExpression(_)
                | AstKind::IdentifierName(_)
                | AstKind::BooleanLiteral(_)
                | AstKind::StringLiteral(_)
                | AstKind::NullLiteral(_)
        ),
    }
}

pub(crate) fn is_destructuring(kind: AstKind<'_>) -> bool {
    matches!(
        kind,
        AstKind::ObjectPattern(_)
            | AstKind::ArrayPattern(_)
            | AstKind::ObjectAssignmentTarget(_)
            | AstKind::ArrayAssignmentTarget(_)
    )
}

pub(crate) fn is_sync_for_of(kind: AstKind<'_>) -> bool {
    matches!(kind, AstKind::ForOfStatement(statement) if !statement.r#await)
}

pub(crate) struct ParseOwner {
    pub(crate) structural: std::cell::Cell<Option<StructuralSyntax>>,
    pub(crate) allocator: Allocator,
    pub(crate) counts: std::cell::Cell<Option<oxc_semantic::Stats>>,
    pub(crate) source: String,
    source_type: SourceType,
    parse_regular_expression: bool,
}

type ParsedProgram<'a> = oxc_parser::ParserReturn<'a>;

self_cell! {
    pub(crate) struct OwnedProgram {
        owner: ParseOwner,

        #[covariant]
        dependent: ParsedProgram,
    }
}

#[cfg(test)]
thread_local! { static PARSE_COUNT: std::cell::Cell<usize> = const { std::cell::Cell::new(0) }; }

#[cfg(test)]
pub(crate) fn parse_count() -> usize {
    PARSE_COUNT.with(|count| count.get())
}

pub(crate) fn parse_owned(
    source: String,
    source_type: SourceType,
    parse_regular_expression: bool,
) -> OwnedProgram {
    #[cfg(feature = "semantic_trace")]
    let _timing = crate::semantic::analysis::Timing::start("parse-owned");
    #[cfg(test)]
    PARSE_COUNT.with(|count| count.set(count.get() + 1));
    OwnedProgram::new(
        ParseOwner {
            allocator: Allocator::default(),
            counts: std::cell::Cell::new(None),
            structural: std::cell::Cell::new(None),
            source,
            source_type,
            parse_regular_expression,
        },
        move |owner| {
            Parser::new(&owner.allocator, &owner.source, owner.source_type)
                .with_options(ParseOptions {
                    parse_regular_expression,
                    ..ParseOptions::default()
                })
                .parse()
        },
    )
}

impl OwnedProgram {
    pub(crate) fn has_diagnostics(&self) -> bool {
        !self.borrow_dependent().diagnostics.is_empty()
    }

    pub(crate) fn with_program_mut<R>(
        &mut self,
        use_program: impl for<'a> FnOnce(&'a str, &'a Allocator, Program<'a>) -> R,
    ) -> R {
        self.with_dependent_mut(|owner, parsed| {
            let program = parsed.program.take_in(&&owner.allocator);
            use_program(&owner.source, &owner.allocator, program)
        })
    }
}

pub(crate) fn take_compatible(
    parsed: Option<OwnedProgram>,
    source: &str,
    source_type: SourceType,
    parse_regular_expression: bool,
) -> Option<OwnedProgram> {
    let parsed = parsed?;
    let owner = parsed.borrow_owner();
    (owner.source == source
        && owner.source_type == source_type
        && owner.parse_regular_expression == parse_regular_expression)
        .then_some(parsed)
}
