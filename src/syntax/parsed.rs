use oxc_allocator::{Allocator, TakeIn};
use oxc_ast::{AstKind, ast::Program};
use oxc_parser::{ParseOptions, Parser};
use oxc_span::SourceType;
use self_cell::self_cell;

/// Negative facts are valid only on the exact parse visited by selection.
/// Direct parses have no summary and follow normal preflight planning.
#[derive(Clone, Copy, Default)]
pub(crate) struct StructuralSyntax {
    pub(crate) lexical: bool,
    pub(crate) parameters: bool,
    pub(crate) iteration: bool,
    pub(crate) patterns: bool,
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
