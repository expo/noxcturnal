//! One construction policy for first-party analysis. Capacity information is
//! independent of binding validity and may survive a rewrite of the same tree.
use oxc_ast::{AstKind, ast::Program};
use oxc_semantic::{SemanticBuilder, SemanticBuilderReturn, Stats};

#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub(crate) enum Build {
    Validation,
    Fragment,
    Binding,
    Routed { indexed: bool },
    Retained,
    Language,
    Input { indexed: bool },
    LoopHeads,
    Arguments,
    Captures,
    Classes,
    Iteration,
    Destructuring,
    BlockScoping,
    Downstream,
    PostBlock,
    Dce,
    HelperProtection,
    Recovery,
}

#[derive(Clone, Copy, Default)]
pub(crate) enum Capacity {
    #[default]
    Count,
    Counted(Stats),
    Estimate(Stats),
}

impl From<Option<Stats>> for Capacity {
    fn from(stats: Option<Stats>) -> Self {
        stats.map_or(Self::Count, Self::Counted)
    }
}

#[cfg(test)]
thread_local! {
    pub(crate) static TRACE: std::cell::RefCell<Vec<(Build, bool, bool)>> = const {std::cell::RefCell::new(Vec::new())};
}

impl Build {
    pub(crate) fn run<'a>(
        self,
        program: &'a Program<'a>,
        capacity: Capacity,
    ) -> SemanticBuilderReturn<'a> {
        use Build::*;
        let checked = matches!(
            self,
            Validation
                | Fragment
                | Binding
                | Routed { .. }
                | Retained
                | Language
                | Input { .. }
                | Arguments
        );
        let nodes = match self {
            Input { indexed } | Routed { indexed } => indexed,
            Retained | LoopHeads | Arguments | Captures | Classes | Iteration | Destructuring
            | BlockScoping | PostBlock => true,
            _ => false,
        };
        let enums = matches!(
            self,
            Language
                | Input { .. }
                | LoopHeads
                | Arguments
                | Captures
                | Classes
                | Iteration
                | Destructuring
                | BlockScoping
                | Downstream
        );
        let mut builder = SemanticBuilder::new()
            .with_check_syntax_error(checked)
            .with_build_nodes(nodes)
            .with_enum_eval(enums);
        let excess = if enums || self == PostBlock { 2.0 } else { 0.0 };
        match capacity {
            Capacity::Count => builder = builder.with_excess_capacity(excess),
            Capacity::Counted(stats) => builder = builder.with_stats(stats.increase_by(excess)),
            Capacity::Estimate(stats) => builder = builder.with_stats(stats),
        }
        #[cfg(test)]
        TRACE.with_borrow_mut(|events| {
            events.push((self, nodes, matches!(capacity, Capacity::Count)))
        });
        #[cfg(feature = "semantic_trace")]
        let start = std::time::Instant::now();
        let result = builder.build(program);
        #[cfg(feature = "semantic_trace")]
        {
            use std::io::Write;
            let elapsed = start.elapsed();
            let actual = result.semantic.stats();
            let _ = writeln!(
                std::io::stderr().lock(),
                "semantic {self:?} nodes={nodes} count={} actual={actual:?} ns={}",
                matches!(capacity, Capacity::Count),
                elapsed.as_nanos()
            );
        }
        #[cfg(debug_assertions)]
        if let Capacity::Counted(stats) = capacity
            && result.diagnostics.is_empty()
        {
            stats.assert_accurate(result.semantic.stats());
        }
        result
    }
}

/// Hints for successive snapshots of one program. No graph or AST references
/// are retained. Edited trees can grow beyond these estimates.
#[derive(Default)]
pub(crate) struct Analysis {
    previous: Option<Stats>,
}

impl Analysis {
    pub(crate) fn new(previous: Option<Stats>) -> Self {
        Self { previous }
    }

    pub(crate) fn build<'a>(
        &mut self,
        reason: Build,
        program: &'a Program<'a>,
    ) -> SemanticBuilderReturn<'a> {
        let capacity = self.previous.map_or(Capacity::Count, |stats| {
            let mut estimate = stats.increase_by(0.25);
            estimate.nodes = stats.nodes.saturating_add(stats.nodes / 8);
            Capacity::Estimate(estimate)
        });
        let result = reason.run(program, capacity);
        self.previous = Some(result.semantic.stats());
        result
    }
}

/// Collect Oxc allocation counts as part of an existing full syntax walk.
/// The caller already counts nodes for routing or syntax selection.
#[derive(Default)]
pub(crate) struct Counts(Stats);

impl Counts {
    pub(crate) fn scope(&mut self) {
        self.0.scopes += 1;
    }
    pub(crate) fn enum_member(&mut self) {
        self.0.symbols += 1;
    }
    pub(crate) fn node(&mut self, kind: AstKind<'_>) {
        match kind {
            AstKind::BindingIdentifier(_) => self.0.symbols += 1,
            AstKind::IdentifierReference(_) => self.0.references += 1,
            _ => {}
        }
    }
    pub(crate) fn finish(&self, nodes: u32) -> Stats {
        Stats { nodes, ..self.0 }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use oxc_allocator::Allocator;
    use oxc_parser::Parser;
    use oxc_span::SourceType;

    #[test]
    fn capacity_is_never_a_bound_or_a_validation_result() {
        for src in [
            "let x; let x;",
            "var x; var x; function f(a) { return () => a + x + missing }",
        ] {
            let allocator = Allocator::default();
            let parsed = Parser::new(&allocator, src, SourceType::mjs()).parse();
            let inspect = |capacity| {
                let built = Build::Input { indexed: true }.run(&parsed.program, capacity);
                let s = built.semantic.stats();
                (
                    s.nodes,
                    s.scopes,
                    s.symbols,
                    s.references,
                    built.diagnostics.len(),
                )
            };
            let base = inspect(Capacity::Count);
            for hint in [Stats::default(), Stats::new(500, 500, 500, 500)] {
                assert_eq!(base, inspect(Capacity::Estimate(hint)));
            }
        }
    }
}
