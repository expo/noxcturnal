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

/// Drop a dead root name from helper collision lookup. Scoping uses stable,
/// append-only IDs, so the detached symbol remains a name reservation. Do
/// this only on the surviving-ID path, never for a full-graph consumer.
pub(crate) fn detach_dead_root(graph: &mut Scoping, binding: &oxc_ast::ast::BindingIdentifier<'_>) {
    let id = binding.symbol_id.get().unwrap();
    let root = graph.root_scope_id();
    if graph.symbol_scope_id(id) == root
        && graph.get_resolved_reference_ids(id).is_empty()
        && graph.symbol_redeclarations(id).is_empty()
        && graph.get_root_binding(binding.name) == Some(id)
    {
        graph.remove_binding(root, binding.name);
    }
}

/// Only for names reserved against all bindings and free uses. No indexed
/// consumer may inspect the synthetic declaration before the next build.
pub(crate) fn declare_temp(
    graph: &mut Scoping,
    binding: &oxc_ast::ast::BindingIdentifier<'_>,
    scope: ScopeId,
    kind: oxc_ast::ast::VariableDeclarationKind,
) -> SymbolId {
    use oxc_ast::ast::VariableDeclarationKind as Kind;
    let (owner, flags) = match kind {
        Kind::Var => (
            graph
                .scope_ancestors(scope)
                .find(|&id| graph.scope_flags(id).is_var())
                .unwrap(),
            SymbolFlags::FunctionScopedVariable,
        ),
        Kind::Let => (scope, SymbolFlags::BlockScopedVariable),
        Kind::Const => (
            scope,
            SymbolFlags::BlockScopedVariable | SymbolFlags::ConstVariable,
        ),
        _ => unreachable!("resource bindings are not temporary variables"),
    };
    debug_assert!(binding.symbol_id.get().is_none());
    debug_assert!(graph.find_binding(scope, binding.name).is_none());
    let symbol = graph.create_symbol(binding.span, binding.name, flags, owner, NodeId::DUMMY);
    graph.add_binding(owner, binding.name, symbol);
    binding.symbol_id.set(Some(symbol));
    symbol
}

/// Replace a flat formal with a fresh input and initialize the original
/// bindings in the body. The planner has excluded changes of environment.
pub(crate) fn move_parameter(
    graph: &mut Scoping,
    scope: ScopeId,
    input: &oxc_ast::ast::BindingIdentifier<'_>,
    pattern: &oxc_ast::ast::BindingPattern<'_>,
    value: &oxc_ast::ast::IdentifierReference<'_>,
) {
    let formal = declare_temp(
        graph,
        input,
        scope,
        oxc_ast::ast::VariableDeclarationKind::Var,
    );
    read(graph, value, scope, Some(formal));
    for binding in pattern.get_binding_identifiers() {
        let symbol = binding.symbol_id.get().unwrap();
        debug_assert_eq!(graph.symbol_scope_id(symbol), scope);
        *graph.symbol_flags_mut(symbol) = SymbolFlags::BlockScopedVariable;
    }
}

/// A generated read is either a known fresh local or an unresolved helper.
pub(crate) fn read(
    graph: &mut Scoping,
    id: &oxc_ast::ast::IdentifierReference<'_>,
    scope: ScopeId,
    symbol: Option<SymbolId>,
) {
    use oxc_syntax::reference::{Reference, ReferenceFlags};
    debug_assert_eq!(graph.find_binding(scope, id.name), symbol);
    debug_assert!(id.reference_id.get().is_none());
    let mut reference = Reference::new(NodeId::DUMMY, scope, ReferenceFlags::Read);
    if let Some(symbol) = symbol {
        reference.set_symbol_id(symbol);
    }
    let rid = graph.create_reference(reference);
    if let Some(symbol) = symbol {
        graph.add_resolved_reference(symbol, rid);
    } else {
        graph.add_root_unresolved_reference(id.name, rid);
    }
    id.reference_id.set(Some(rid));
}

/// A braced, synchronous for-of body becomes a sibling arrow. Its child
/// scopes and all uses except the captured header keep their original IDs.
/// The generated dispatch block is the only additional lexical environment.
pub(crate) fn move_capture(
    graph: &mut Scoping,
    old_body: ScopeId,
    statement: &oxc_ast::ast::Statement<'_>,
    helpers: &[oxc_ast::ast::Statement<'_>],
) {
    use oxc_ast::ast::{
        ArrowFunctionBody, AssignmentTarget, Expression, ForStatementLeft, IdentifierReference,
        Statement, VariableDeclarationKind,
    };
    use oxc_ast_visit::Visit;
    use oxc_syntax::reference::{Reference, ReferenceFlags};
    let Statement::ForOfStatement(loop_) = statement else {
        unreachable!()
    };
    let ForStatementLeft::VariableDeclaration(header) = &loop_.left else {
        unreachable!()
    };
    let symbol = header.declarations[0]
        .id
        .get_binding_identifier()
        .unwrap()
        .symbol_id
        .get()
        .unwrap();
    let loop_scope = loop_.scope_id.get().unwrap();
    let parent = graph.scope_parent_id(loop_scope).unwrap();
    let [
        Statement::VariableDeclaration(result),
        Statement::VariableDeclaration(helper),
    ] = helpers
    else {
        unreachable!()
    };
    for decl in [result, helper] {
        declare_temp(
            graph,
            decl.declarations[0].id.get_binding_identifier().unwrap(),
            parent,
            VariableDeclarationKind::Var,
        );
    }
    let Some(Expression::ArrowFunctionExpression(arrow)) = &helper.declarations[0].init else {
        unreachable!()
    };
    let flags = graph.get_new_scope_flags(ScopeFlags::Function | ScopeFlags::Arrow, parent);
    graph.set_scope_parent_id(old_body, Some(parent));
    *graph.scope_flags_mut(old_body) = flags;
    arrow.scope_id.set(Some(old_body));
    let param = arrow.params.items[0]
        .pattern
        .get_binding_identifier()
        .unwrap();
    let shadow = graph.create_symbol(
        param.span,
        param.name,
        SymbolFlags::FunctionScopedVariable,
        old_body,
        NodeId::DUMMY,
    );
    graph.add_binding(old_body, param.name, shadow);
    param.symbol_id.set(Some(shadow));
    // All old uses belong to the extracted body. Remove the first edge so
    // removal is linear, then restore the original reverse-edge order.
    let refs = graph.get_resolved_reference_ids(symbol).to_vec();
    while let Some(&id) = graph.get_resolved_reference_ids(symbol).first() {
        graph.delete_resolved_reference(symbol, id);
    }
    for id in refs {
        graph.get_reference_mut(id).set_symbol_id(shadow);
        graph.add_resolved_reference(shadow, id);
    }
    struct Generated<'g> {
        graph: &'g mut Scoping,
        scope: ScopeId,
    }
    impl<'a> Visit<'a> for Generated<'_> {
        fn visit_identifier_reference(&mut self, id: &IdentifierReference<'a>) {
            let sym = self.graph.find_binding(self.scope, id.name).unwrap();
            read(self.graph, id, self.scope, Some(sym));
        }
        fn visit_assignment_target(&mut self, target: &AssignmentTarget<'a>) {
            let AssignmentTarget::AssignmentTargetIdentifier(id) = target else {
                unreachable!()
            };
            let sym = self.graph.find_binding(self.scope, id.name).unwrap();
            let mut reference = Reference::new(NodeId::DUMMY, self.scope, ReferenceFlags::Write);
            reference.set_symbol_id(sym);
            let rid = self.graph.create_reference(reference);
            self.graph.add_resolved_reference(sym, rid);
            id.reference_id.set(Some(rid));
        }
    }
    let ArrowFunctionBody::FunctionBody(body) = &arrow.body else {
        unreachable!()
    };
    Generated {
        graph,
        scope: old_body,
    }
    .visit_statement(body.statements.last().unwrap());
    let Statement::BlockStatement(dispatch) = &loop_.body else {
        unreachable!()
    };
    let scope = graph.add_scope(
        Some(loop_scope),
        NodeId::DUMMY,
        graph.get_new_scope_flags(ScopeFlags::empty(), loop_scope),
    );
    dispatch.scope_id.set(Some(scope));
    Generated { graph, scope }.visit_statements(&dispatch.body);
}

/// Insert a binding-free block between a loop and its existing braced
/// body. The subtree moves as a unit. All free names continue to resolve.
pub(crate) fn wrap_block(
    graph: &mut Scoping,
    parent: ScopeId,
    child: ScopeId,
    block: &oxc_ast::ast::BlockStatement<'_>,
) -> ScopeId {
    debug_assert_eq!(graph.scope_parent_id(child), Some(parent));
    let flags = graph.get_new_scope_flags(ScopeFlags::empty(), parent);
    let scope = graph.add_scope(Some(parent), NodeId::DUMMY, flags);
    block.scope_id.set(Some(scope));
    graph.set_scope_parent_id(child, Some(scope));
    scope
}

// Compare independent lexical traversal positions, including the
// source scope and access mode of each reference. A symbol ID or a
// reference ID is meaningful only inside its own snapshot.
#[cfg(test)]
pub(crate) fn snapshot(program: &oxc_ast::ast::Program<'_>, scoping: &Scoping) -> Vec<String> {
    use oxc_ast::ast::{BindingIdentifier, IdentifierReference};
    use oxc_ast_visit::Visit;
    use oxc_syntax::reference::ReferenceId;
    #[derive(Default)]
    struct Occurrences {
        scopes: FxHashMap<ScopeId, usize>,
        refs: FxHashMap<ReferenceId, (usize, String)>,
        declarations: FxHashMap<SymbolId, Vec<(usize, String)>>,
        next_declaration: usize,
    }
    impl<'a> Visit<'a> for Occurrences {
        fn enter_scope(&mut self, _: ScopeFlags, id: &std::cell::Cell<Option<ScopeId>>) {
            let i = self.scopes.len();
            assert!(self.scopes.insert(id.get().unwrap(), i).is_none());
        }
        fn visit_identifier_reference(&mut self, id: &IdentifierReference<'a>) {
            let occurrence = self.refs.len();
            assert!(
                self.refs
                    .insert(
                        id.reference_id.get().unwrap(),
                        (occurrence, id.name.to_string())
                    )
                    .is_none()
            );
        }
        fn visit_binding_identifier(&mut self, id: &BindingIdentifier<'a>) {
            self.declarations
                .entry(id.symbol_id.get().unwrap())
                .or_default()
                .push((self.next_declaration, id.name.to_string()));
            self.next_declaration += 1;
        }
    }
    let mut occurrences = Occurrences::default();
    occurrences.visit_program(program);
    let scopes = occurrences.scopes;
    assert_eq!(scopes.len(), scoping.scopes_len());
    let mut rows = Vec::new();
    for (&scope, &i) in &scopes {
        let parent = scoping.scope_parent_id(scope).map(|s| scopes[&s]);
        rows.push(format!(
            "scope {i} {parent:?} {:?}",
            scoping.scope_flags(scope)
        ));
    }
    let mut record = |id: ReferenceId, name: &str, symbol: Option<SymbolId>| {
        let r = scoping.get_reference(id);
        let (position, spelling) = occurrences.refs.remove(&id).unwrap();
        assert_eq!(spelling, name);
        assert_eq!(r.symbol_id(), symbol);
        assert_eq!(scoping.find_binding(r.scope_id(), name.into()), symbol);
        (position, scopes[&r.scope_id()], r.flags())
    };
    for symbol in scoping.symbol_ids() {
        let name = scoping.symbol_name(symbol);
        let owner = scoping.symbol_scope_id(symbol);
        assert_eq!(scoping.get_binding(owner, name.into()), Some(symbol));
        let declarations = occurrences.declarations.remove(&symbol).unwrap();
        assert!(declarations.iter().all(|(_, spelling)| spelling == name));
        let refs = scoping
            .get_resolved_reference_ids(symbol)
            .iter()
            .map(|&id| record(id, name, Some(symbol)))
            .collect::<Vec<_>>();
        rows.push(format!(
            "binding {declarations:?} {name} {} {:?} {refs:?}",
            scopes[&owner],
            scoping.symbol_flags(symbol)
        ));
    }
    for (name, ids) in scoping.root_unresolved_references() {
        let refs = ids
            .iter()
            .map(|&id| record(id, name.as_str(), None))
            .collect::<Vec<_>>();
        rows.push(format!("global {name} {refs:?}"));
    }
    assert!(occurrences.refs.is_empty() && occurrences.declarations.is_empty());
    rows.sort();
    rows
}
#[cfg(test)]
mod tests {
    use super::*;
    use oxc_allocator::Allocator;
    use oxc_parser::Parser;
    use oxc_semantic::SemanticBuilder;
    use oxc_span::SourceType;

    #[test]
    fn oracle_tracks_redeclarations_and_rejects_corrupt_graphs() {
        use oxc_ast::AstKind;
        use oxc_syntax::reference::ReferenceFlags;
        let check = |fault: &str| {
            let allocator = Allocator::default();
            let parsed = Parser::new(
                &allocator,
                "var x; var x; let y; { let x; { sink(x); } } sink(y);",
                SourceType::mjs(),
            )
            .parse();
            let built = SemanticBuilder::new()
                .with_build_nodes(true)
                .build(&parsed.program);
            let mut graph = built.semantic;
            let root = graph.scoping().root_scope_id();
            let y = graph.scoping().get_root_binding("y".into()).unwrap();
            let rid = graph.scoping().get_resolved_reference_ids(y)[0];
            match fault {
                "parent" => {
                    let child = graph
                        .scoping()
                        .scope_descendants_from_root()
                        .last()
                        .unwrap();
                    graph.scoping_mut().set_scope_parent_id(child, Some(root));
                }
                "edge" => graph.scoping_mut().delete_resolved_reference(y, rid),
                "flags" => {
                    *graph.scoping_mut().get_reference_mut(rid).flags_mut() = ReferenceFlags::Write
                }
                "cell" => {
                    let first = graph
                        .nodes()
                        .iter()
                        .find_map(|n| match n.kind() {
                            AstKind::BindingIdentifier(id) => Some(id),
                            _ => None,
                        })
                        .unwrap();
                    first.symbol_id.set(Some(y));
                }
                _ => {}
            }
            snapshot(&parsed.program, graph.scoping())
        };
        let expected = check("");
        assert_eq!(expected, check(""));
        assert!(
            expected
                .iter()
                .any(|row| row.contains(r#"[(0, "x"), (1, "x")]"#))
        );
        assert_ne!(expected, check("flags"));
        for fault in ["parent", "edge", "cell"] {
            assert!(
                std::panic::catch_unwind(|| check(fault)).is_err(),
                "{fault}"
            );
        }
    }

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
