//! Small, checked updates to an owned binding graph. No operation here
//! refreshes AstNodes. Only consume the graph that produced the plan.
use oxc_semantic::{NodeId, ScopeId, Scoping, SymbolId};
use oxc_span::Span;
use oxc_syntax::scope::ScopeFlags;
use oxc_syntax::symbol::SymbolFlags;
use rustc_hash::FxHashMap;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Effect {
    Surviving,
    Unused,
    Preserved,
    Updated,
    Invalidated,
}

#[cfg(test)]
impl Effect {
    pub(crate) fn needs_build(self) -> bool {
        self == Self::Invalidated
    }
}

/// The caller's collision analysis selects globally unused names, including
/// free references, and rules out captures in descendant scopes. Validate
/// every destination before changing either side of a binding.
pub(crate) fn lower_lexicals(
    graph: &mut Scoping,
    moves: &[(SymbolId, ScopeId)],
    renames: &FxHashMap<SymbolId, String>,
) -> Effect {
    if !renames.is_empty() && graph.root_scope_flags().contains_direct_eval() {
        return Effect::Invalidated;
    }
    for (&id, new) in renames {
        let scope = graph.symbol_scope_id(id);
        if graph.get_binding(scope, graph.symbol_ident(id)) != Some(id)
            || graph.scope_has_binding(scope, new.as_str().into())
            || !graph.symbol_redeclarations(id).is_empty()
        {
            return Effect::Invalidated;
        }
    }
    for &(id, target) in moves {
        let from = graph.symbol_scope_id(id);
        let old = graph.symbol_ident(id);
        let name = renames.get(&id).map_or(old, |s| s.as_str().into());
        if !graph
            .symbol_flags(id)
            .contains(SymbolFlags::BlockScopedVariable)
            || graph.get_binding(from, old) != Some(id)
            || (from != target && graph.scope_has_binding(target, name))
        {
            return Effect::Invalidated;
        }
    }
    for (&id, new) in renames {
        graph.rename_symbol(id, graph.symbol_scope_id(id), new.as_str().into());
    }
    for &(id, target) in moves {
        let from = graph.symbol_scope_id(id);
        if from != target {
            graph.move_binding_by_symbol_id(from, target, id);
        }
        let flags = graph.symbol_flags_mut(id);
        flags.remove(SymbolFlags::BlockScopedVariable | SymbolFlags::ConstVariable);
        flags.insert(SymbolFlags::FunctionScopedVariable);
    }
    Effect::Updated
}

pub(crate) fn reserve_custom_helper_scope_names<'a>(
    scoping: &mut Scoping,
    names: impl IntoIterator<Item = &'a str>,
) {
    let mut missing_names: rustc_hash::FxHashSet<_> = names.into_iter().collect();
    if missing_names.is_empty() {
        return;
    }
    for name in scoping.symbol_names() {
        missing_names.remove(name);
        if missing_names.is_empty() {
            return;
        }
    }
    // Helper fragments are inserted after codegen and therefore are absent from
    // Oxc's collision planning. Reserve their program-scope names in an orphan
    // scope without resolving user references to synthetic AST.
    let helper_scope = scoping.add_scope(
        Some(scoping.root_scope_id()),
        NodeId::DUMMY,
        ScopeFlags::Function,
    );
    for name in missing_names {
        scoping.create_symbol(
            Span::default(),
            name.into(),
            SymbolFlags::FunctionScopedVariable,
            helper_scope,
            NodeId::DUMMY,
        );
    }
}

/// Replace an ordered batch of resolved reads with reads of a fresh, free
/// helper. The old node index is consumed. No consumer can ask for ancestry.
/// The new IDs also keep a pending rename of the old symbol off the callee.
pub(crate) fn replace_reads(
    allocator: &oxc_allocator::Allocator,
    graph: &mut Scoping,
    helper: &str,
    reads: &mut FxHashMap<NodeId, oxc_syntax::reference::ReferenceId>,
) {
    use oxc_syntax::reference::{Reference, ReferenceFlags};
    let mut excluded = oxc_allocator::BitSet::new_in(graph.references_len(), allocator);
    let mut ordered = reads.iter_mut().collect::<Vec<_>>();
    ordered.sort_unstable_by_key(|(node, _)| **node);
    for (_, id) in ordered {
        let original = graph.get_reference(*id);
        debug_assert!(original.symbol_id().is_some() && original.is_read() && !original.is_write());
        let scope = original.scope_id();
        excluded.set_bit(id.index());
        *id = graph.create_reference(Reference::new(NodeId::DUMMY, scope, ReferenceFlags::Read));
        graph.add_root_unresolved_reference(helper.into(), *id);
    }
    graph.retain_resolved_references_excluding(&excluded);
}

#[cfg(test)]
mod tests {
    use super::*;
    use oxc_allocator::Allocator;
    use oxc_parser::Parser;
    use oxc_semantic::SemanticBuilder;
    use oxc_span::SourceType;

    #[test]
    fn rejected_batch_is_atomic_and_cannot_be_replayed() {
        let allocator = Allocator::default();
        let parsed =
            Parser::new(&allocator, "let global; {let a; let b;}", SourceType::mjs()).parse();
        let mut graph = SemanticBuilder::new()
            .build(&parsed.program)
            .semantic
            .into_scoping();
        let root = graph.root_scope_id();
        let block = graph.scope_descendants_from_root().nth(1).unwrap();
        let a = graph.get_binding(block, "a".into()).unwrap();
        let b = graph.get_binding(block, "b".into()).unwrap();
        let moves = [(a, root), (b, root)];
        let mut renames = FxHashMap::default();
        renames.insert(a, "fresh".into());
        renames.insert(b, "global".into());
        assert_eq!(
            lower_lexicals(&mut graph, &moves, &renames),
            Effect::Invalidated
        );
        assert_eq!(graph.get_binding(block, "a".into()), Some(a));
        assert_eq!(graph.symbol_name(a), "a");
        renames.remove(&b);
        assert_eq!(
            lower_lexicals(&mut graph, &moves, &renames),
            Effect::Updated
        );
        assert_eq!(
            lower_lexicals(&mut graph, &moves, &renames),
            Effect::Invalidated
        );
        assert_eq!(graph.get_binding(root, "fresh".into()), Some(a));
    }

    #[test]
    fn reservations_are_idempotent_and_do_not_resolve_authored_reads() {
        let allocator = Allocator::default();
        let parsed = Parser::new(&allocator, "let declared; _helper();", SourceType::mjs()).parse();
        let mut graph = SemanticBuilder::new()
            .build(&parsed.program)
            .semantic
            .into_scoping();
        for _ in 0..2 {
            reserve_custom_helper_scope_names(&mut graph, ["declared", "_helper", "_helper"]);
            assert_eq!(graph.symbols_len(), 2);
            assert_eq!(graph.scopes_len(), 2);
            assert!(graph.get_root_binding("_helper".into()).is_none());
            assert_eq!(graph.root_unresolved_references_ids().flatten().count(), 1);
        }
    }
}
