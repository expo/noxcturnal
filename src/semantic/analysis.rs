//! One construction policy for first-party analysis. Capacity information is
//! independent of binding validity and may survive a rewrite of the same tree.
use oxc_ast::{AstKind, ast::Program};
use oxc_semantic::{SemanticBuilder, SemanticBuilderReturn, Stats};

// Track nested instrumented spans separately on each transform thread.
#[cfg(feature = "semantic_trace")]
thread_local! {
    static CHILD_NS: std::cell::RefCell<Vec<u128>> = const { std::cell::RefCell::new(Vec::new()) };
}

#[cfg(feature = "semantic_trace")]
fn charge_parent(ns: u128) {
    CHILD_NS.with_borrow_mut(|stack| {
        if let Some(parent) = stack.last_mut() {
            *parent += ns;
        }
    });
}

#[cfg(feature = "semantic_trace")]
pub(crate) struct Timing(&'static str, std::time::Instant);
#[cfg(feature = "semantic_trace")]
impl Timing {
    pub(crate) fn start(name: &'static str) -> Self {
        CHILD_NS.with_borrow_mut(|stack| stack.push(0));
        Self(name, std::time::Instant::now())
    }
}
#[cfg(feature = "semantic_trace")]
impl Drop for Timing {
    fn drop(&mut self) {
        use std::io::Write;
        let elapsed = self.1.elapsed().as_nanos();
        let children = CHILD_NS.with_borrow_mut(|stack| stack.pop().unwrap());
        charge_parent(elapsed);
        let _ = writeln!(
            std::io::stderr().lock(),
            "timing {} ns={elapsed} exclusive_ns={}",
            self.0,
            elapsed.saturating_sub(children)
        );
    }
}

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

// Apply the same growth allowance whether the initial count came from
// the parser, Oxc or the preceding graph. Node storage grows independently.
const GRAPH_HEADROOM: f64 = 0.25;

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
            Retained | LoopHeads | Arguments | Captures | Classes | Destructuring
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
                | Destructuring
                | BlockScoping
                | Downstream
        );
        let mut builder = SemanticBuilder::new()
            .with_check_syntax_error(checked)
            .with_build_nodes(nodes)
            .with_enum_eval(enums);
        let excess = if enums || self == PostBlock {
            GRAPH_HEADROOM
        } else {
            0.0
        };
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
        let requested = match capacity {
            Capacity::Count => None,
            Capacity::Counted(stats) => Some(stats.increase_by(excess)),
            Capacity::Estimate(stats) => Some(stats),
        };
        #[cfg(feature = "semantic_trace")]
        let start = std::time::Instant::now();
        let result = builder.build(program);
        #[cfg(feature = "semantic_trace")]
        {
            use std::io::Write;
            let elapsed = start.elapsed();
            charge_parent(elapsed.as_nanos());
            let actual = result.semantic.stats();
            let _ = writeln!(
                std::io::stderr().lock(),
                "semantic {self:?} nodes={nodes} checked={checked} enums={enums} requested={requested:?} count={} actual={actual:?} ns={}",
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

/// Binding consumers can use the complete graph. Helper protection only
/// needs IDs attached to surviving syntax. No edit preserves an AstNodes index.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Demand {
    // The terminal block planner may prove that Oxc has no graph work.
    Transformer,
    Bindings,
    Surviving,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Change {
    Arguments,
    Captures,
    Classes,
    Guards,
    Parameters,
    Iteration,
    Patterns,
    Block,
    Dynamic,
    Lowering,
    Folding,
    Removal,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
enum Resolution {
    #[default]
    Missing,
    Current,
    Surviving,
    // A terminal planner proved no consumer needs the edited graph.
    Unused,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct PlanStamp {
    owner: u64,
    generation: u64,
    revision: u64,
}

/// One owner per program. A rebuild can replace IDs without changing syntax.
/// Conversely, a verified edit changes syntax without replacing surviving IDs.
#[derive(Default)]
pub(crate) struct Analysis {
    owner: std::cell::OnceCell<u64>,
    // A negative capture scan is reusable only on this exact revision.
    pub(crate) captures_clear: bool,
    previous: Option<Stats>,
    generation: u64,
    revision: u64,
    resolution: Resolution,
}

#[cfg(test)]
thread_local! {
    pub(crate) static EDITS:std::cell::RefCell<Vec<(Change,super::edit::Effect)>>=const{std::cell::RefCell::new(Vec::new())};
}

impl Analysis {
    pub(crate) fn new(previous: Option<Stats>) -> Self {
        Self {
            previous,
            ..Self::default()
        }
    }

    pub(crate) fn plan_stamp(&self) -> PlanStamp {
        // Issue an identity only when work is actually deferred. Identical
        // generations on independently parsed trees are not interchangeable.
        static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
        PlanStamp {
            owner: *self
                .owner
                .get_or_init(|| NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed)),
            generation: self.generation,
            revision: self.revision,
        }
    }

    pub(crate) fn accepts(&self, stamp: PlanStamp) -> bool {
        self.plan_stamp() == stamp && self.resolution == Resolution::Current
    }

    pub(crate) fn change(&mut self, reason: Change, effect: super::edit::Effect) {
        use super::edit::Effect;
        self.captures_clear = false;
        self.revision += 1;
        self.resolution = match effect {
            Effect::Invalidated => Resolution::Missing,
            Effect::Unused => Resolution::Unused,
            Effect::Surviving => Resolution::Surviving,
            Effect::Preserved | Effect::Updated => self.resolution,
        };
        #[cfg(test)]
        EDITS.with_borrow_mut(|events| events.push((reason, effect)));
        #[cfg(feature = "semantic_trace")]
        eprintln!(
            "edit {reason:?} effect={effect:?} generation={} revision={} resolution={:?}",
            self.generation, self.revision, self.resolution
        );
        let _ = reason;
    }

    pub(crate) fn needs(&self, demand: Demand) -> bool {
        match self.resolution {
            Resolution::Current => false,
            Resolution::Surviving => demand != Demand::Surviving,
            Resolution::Missing => true,
            Resolution::Unused => demand != Demand::Transformer,
        }
    }

    pub(crate) fn observe(&mut self, stats: Stats) {
        self.previous = Some(stats);
    }

    pub(crate) fn build<'a>(
        &mut self,
        reason: Build,
        program: &'a Program<'a>,
    ) -> SemanticBuilderReturn<'a> {
        let capacity = self.previous.map_or(Capacity::Count, |stats| {
            let mut estimate = stats.increase_by(GRAPH_HEADROOM);
            estimate.nodes = stats.nodes.saturating_add(stats.nodes / 8);
            Capacity::Estimate(estimate)
        });
        self.captures_clear = false;
        self.generation += 1;
        let result = reason.run(program, capacity);
        self.resolution = if result.diagnostics.is_empty() {
            Resolution::Current
        } else {
            Resolution::Missing
        };
        #[cfg(feature = "semantic_trace")]
        eprintln!(
            "graph {reason:?} generation={} revision={}",
            self.generation, self.revision
        );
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
    fn builders_stay_in_the_analysis_module() {
        fn audit(dir: &std::path::Path) {
            for entry in std::fs::read_dir(dir).unwrap() {
                let path = entry.unwrap().path();
                if path.is_dir() {
                    if !path.ends_with("src/bin") {
                        audit(&path);
                    }
                    continue;
                }
                if path.extension().is_none_or(|ext| ext != "rs")
                    || path.ends_with("semantic/analysis.rs")
                {
                    continue;
                }
                let source = std::fs::read_to_string(&path).unwrap();
                // Test modules contain independent, deliberately unoptimized
                // oracles. Check imports too, including renamed imports.
                let mut in_test = false;
                let mut test_attribute = false;
                for (i, line) in source.lines().enumerate() {
                    if in_test {
                        if line == "}" {
                            in_test = false;
                        }
                        continue;
                    }
                    if test_attribute {
                        test_attribute = false;
                        if line.starts_with("mod ") {
                            in_test = true;
                            continue;
                        }
                        if line.starts_with("use ") {
                            continue;
                        }
                    }
                    test_attribute = line == "#[cfg(test)]";
                    let code = line.split("//").next().unwrap();
                    assert!(
                        !code
                            .split(|c: char| !c.is_alphanumeric() && c != '_')
                            .any(|word| word == "SemanticBuilder"),
                        "Construct production semantics via analysis::Build at {}:{}",
                        path.display(),
                        i + 1
                    );
                }
            }
        }
        audit(&std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src"));
    }
    #[test]
    fn generation_changes_even_on_an_identical_tree() {
        use super::super::edit::Effect;
        let allocator = Allocator::default();
        let parsed = Parser::new(&allocator, "let value = source", SourceType::mjs()).parse();
        let mut analysis = Analysis::default();
        drop(analysis.build(Build::BlockScoping, &parsed.program));
        let stamp = analysis.plan_stamp();
        let mut other = Analysis::default();
        drop(other.build(Build::BlockScoping, &parsed.program));
        assert!(!other.accepts(stamp));
        analysis.change(Change::Block, Effect::Updated);
        assert!(!analysis.accepts(stamp));
        assert!(!analysis.needs(Demand::Bindings));
        let stamp = analysis.plan_stamp();
        drop(analysis.build(Build::BlockScoping, &parsed.program));
        assert!(!analysis.accepts(stamp));
        analysis.change(Change::Block, Effect::Unused);
        assert!(!analysis.needs(Demand::Transformer));
        assert!(analysis.needs(Demand::Bindings));
        assert!(analysis.needs(Demand::Surviving));
        analysis.change(Change::Iteration, Effect::Invalidated);
        analysis.change(Change::Patterns, Effect::Preserved);
        assert!(analysis.needs(Demand::Bindings));
        drop(analysis.build(Build::BlockScoping, &parsed.program));
        assert!(!analysis.accepts(stamp));
        analysis.change(Change::Removal, Effect::Surviving);
        assert!(!analysis.needs(Demand::Surviving));
        assert!(analysis.needs(Demand::Bindings));
    }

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
