use super::{NameReservations, reserve_generated_name as reserve};

use crate::semantic::edit::{self, Effect};
use oxc_allocator::{
    Address, Allocator, Box as ArenaBox, CloneIn, GetAddress, TakeIn, Vec as ArenaVec,
};
use oxc_ast::builder::GetAstBuilder;
use oxc_ast::{
    AstKind,
    ast::{
        Argument, ArrayExpressionElement, AssignmentTarget, AssignmentTargetMaybeDefault,
        AssignmentTargetProperty, BindingPattern, Expression, ForStatementLeft, FunctionBody,
        NumberBase, Program, PropertyKey, Statement, TSTypeAnnotation,
        TSTypeParameterInstantiation, VariableDeclaration, VariableDeclarationKind,
        VariableDeclarator,
    },
    builder::AstBuilder,
};
use oxc_ast_visit::{Visit, VisitMut, walk_mut};
#[cfg(test)]
use oxc_parser::Parser;
use oxc_semantic::{ScopeId, Scoping, Semantic};
#[cfg(test)]
use oxc_span::SourceType;
use oxc_span::{GetSpan, Span};
use oxc_syntax::operator::{AssignmentOperator, BinaryOperator};
use rustc_hash::{FxHashMap, FxHashSet};

use crate::generated::inline_helpers::{
    INLINE_DESTRUCTURING_ALL_HELPER_DESCRIPTOR, INLINE_DESTRUCTURING_ITER_HELPER_DESCRIPTOR,
    INLINE_DESTRUCTURING_LOOSE_REST_HELPER_DESCRIPTOR,
    INLINE_DESTRUCTURING_OBJECT_HELPER_DESCRIPTOR, INLINE_DESTRUCTURING_REST_HELPER_DESCRIPTOR,
    INLINE_EXTENDS_HELPER_DESCRIPTOR, INLINE_TO_PROPERTY_KEY_HELPER_DESCRIPTOR,
};
use crate::preflight::helpers::CustomHelperRequests;

#[derive(Default)]
pub(super) struct AstPlan {
    declarations: FxHashMap<Address, AstDeclaratorPlan>,
    oxc_declarations: FxHashSet<Address>,
    catches: FxHashMap<Address, AstCatchPlan>,
    assignments: FxHashMap<Address, AstAssignmentPlan>,
    loop_assignments: FxHashMap<Address, AstAssignmentPlan>,
    temporary_declarations: FxHashMap<Owner, Vec<String>>,
    helper_requests: CustomHelperRequests,
    helper_names: HelperNames,
    base_reserved: FxHashSet<String>,
    planned_allocations: FxHashMap<String, usize>,
}

impl AstPlan {
    pub(super) fn is_empty(&self) -> bool {
        self.oxc_declarations.is_empty() && self.preserves_bindings()
    }

    // Declarations delegated to Oxc only wrap an identifier initializer in
    // (0, source). This preserves the binding and reference nodes used by
    // block scoping. The actual rest lowering still runs in the fused pass.
    pub(super) fn preserves_bindings(&self) -> bool {
        self.declarations.is_empty()
            && self.catches.is_empty()
            && self.assignments.is_empty()
            && self.loop_assignments.is_empty()
            && self.temporary_declarations.is_empty()
    }
}

struct AstDeclaratorPlan {
    scope: Option<ScopeId>,
    root: String,
    anchor: Span,
    reservation_checkpoint: usize,
}

struct AstCatchPlan {
    caught: String,
    anchor: Span,
    reservation_checkpoint: usize,
}

struct AstAssignmentPlan {
    root: String,
    anchor: Span,
    reservation_checkpoint: usize,
}

struct PlanningReservations {
    names: FxHashSet<String>,
    base: FxHashSet<String>,
    allocations: Vec<String>,
}

impl PlanningReservations {
    fn new(base: FxHashSet<String>) -> Self {
        Self {
            names: FxHashSet::default(),
            base,
            allocations: Vec::new(),
        }
    }

    fn checkpoint(&self) -> usize {
        self.allocations.len()
    }
}

impl NameReservations for PlanningReservations {
    fn contains(&self, name: &str) -> bool {
        self.base.contains(name) || self.names.contains(name)
    }

    fn insert(&mut self, name: String) -> bool {
        if self.base.contains(&name) || !self.names.insert(name.clone()) {
            return false;
        }
        self.allocations.push(name);
        true
    }

    fn len(&self) -> usize {
        self.base.len() + self.names.len()
    }
}

struct SnapshotReservations<'a> {
    base: &'a FxHashSet<String>,
    planned: &'a FxHashMap<String, usize>,
    checkpoint: usize,
    local: FxHashSet<String>,
}

impl NameReservations for SnapshotReservations<'_> {
    fn contains(&self, name: &str) -> bool {
        self.base.contains(name)
            || self
                .planned
                .get(name)
                .is_some_and(|index| *index < self.checkpoint)
            || self.local.contains(name)
    }

    fn insert(&mut self, name: String) -> bool {
        if self.contains(&name) {
            false
        } else {
            self.local.insert(name)
        }
    }

    fn len(&self) -> usize {
        self.base.len() + self.checkpoint + self.local.len()
    }
}

pub(super) fn is_simple_object_rest(pattern: &BindingPattern<'_>) -> bool {
    matches!(pattern, BindingPattern::ObjectPattern(pattern)
        if pattern.rest.as_ref().is_some_and(|rest| rest.argument.is_binding_identifier())
            && pattern.properties.iter().all(|property| !property.computed && property.value.is_binding_identifier()))
}

// The program may move between planning and mutation. Other owners and
// selected targets are arena boxes that survive statement list edits.
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
enum Owner {
    Program,
    Boxed(Address),
}

#[derive(Default)]
struct Candidates<'a> {
    focused: Vec<(AstKind<'a>, Option<Owner>)>,
    delegated: FxHashSet<Address>,
}

fn simple_assignment(assignment: &oxc_ast::ast::AssignmentExpression<'_>) -> bool {
    let AssignmentTarget::ObjectAssignmentTarget(pattern) = &assignment.left else {
        return false;
    };
    if !pattern
        .rest
        .as_ref()
        .is_some_and(|rest| matches!(rest.target, AssignmentTarget::AssignmentTargetIdentifier(_)))
        || !pattern.properties.iter().all(|property| match property {
            AssignmentTargetProperty::AssignmentTargetPropertyIdentifier(property) => {
                property.init.is_none()
            }
            AssignmentTargetProperty::AssignmentTargetPropertyProperty(property) => {
                !property.computed
                    && matches!(
                        property.binding,
                        AssignmentTargetMaybeDefault::AssignmentTargetIdentifier(_)
                    )
            }
        })
    {
        return false;
    }
    true
}

impl<'a> Candidates<'a> {
    fn consider(
        &mut self,
        kind: AstKind<'a>,
        mut parents: impl Iterator<Item = AstKind<'a>> + Clone,
        only_object_rest: bool,
        loose: bool,
    ) {
        let selected = match kind {
            AstKind::VariableDeclarator(declarator) => {
                !declarator.id.is_binding_identifier()
                    && (!only_object_rest || binding_has_object_rest(&declarator.id))
            }
            AstKind::CatchClause(clause) => clause.param.as_ref().is_some_and(|param| {
                !param.pattern.is_binding_identifier()
                    && (!only_object_rest || binding_has_object_rest(&param.pattern))
            }),
            AstKind::AssignmentExpression(assignment) => {
                assignment.left.is_assignment_target_pattern()
                    && (!only_object_rest || assignment_has_object_rest(&assignment.left))
            }
            AstKind::ForOfStatement(statement) => {
                statement.left.as_assignment_target().is_some_and(|target| {
                    target.is_assignment_target_pattern()
                        && (!only_object_rest || assignment_has_object_rest(target))
                })
            }
            AstKind::ForInStatement(statement) => {
                statement.left.as_assignment_target().is_some_and(|target| {
                    target.is_assignment_target_pattern()
                        && (!only_object_rest || assignment_has_object_rest(target))
                })
            }
            _ => false,
        };

        if !selected {
            return;
        }
        let delegate = only_object_rest && !loose;
        let owner = match kind {
            AstKind::VariableDeclarator(d) => {
                if d.init.is_none()
                    && !parents.clone().any(|p| {
                        matches!(p, AstKind::ForOfStatement(_) | AstKind::ForInStatement(_))
                    })
                {
                    return;
                }
                if delegate
                    && d.init.is_some()
                    && is_simple_object_rest(&d.id)
                    && matches!(parents.next(),Some(AstKind::VariableDeclaration(decl)) if decl.declarations.len()==1)
                    && !matches!(
                        parents.next(),
                        Some(
                            AstKind::ExportNamedDeclaration(_)
                                | AstKind::ForStatement(_)
                                | AstKind::ForOfStatement(_)
                                | AstKind::ForInStatement(_)
                        )
                    )
                {
                    self.delegated.insert(d.id.address());
                    return;
                }
                None
            }
            AstKind::CatchClause(_) => None,
            _ => {
                // A field or parameter initializer can use an enclosing
                // temporary but cannot delegate insertion to Oxc.
                let mut can_delegate = delegate
                    && matches!(kind,AstKind::AssignmentExpression(a) if simple_assignment(a));
                let mut child = kind;
                let owner = loop {
                    let parent = parents.next().expect("assignment in a program");
                    match parent {
                        AstKind::Program(_) => break Owner::Program,
                        AstKind::StaticBlock(_) | AstKind::FunctionBody(_) => {
                            break Owner::Boxed(parent.address());
                        }
                        AstKind::ArrowFunctionExpression(arrow)
                            if arrow.is_expression()
                                && !matches!(child, AstKind::FormalParameters(_)) =>
                        {
                            can_delegate = false;
                            break Owner::Boxed(parent.address());
                        }
                        AstKind::FormalParameters(_)
                        | AstKind::Function(_)
                        | AstKind::ArrowFunctionExpression(_)
                        | AstKind::PropertyDefinition(_)
                        | AstKind::AccessorProperty(_) => can_delegate = false,
                        _ => {}
                    }
                    child = parent;
                };
                if can_delegate {
                    return;
                }
                Some(owner)
            }
        };
        self.focused.push((kind, owner));
    }
}

pub(super) fn flat_binding(pattern: &BindingPattern<'_>) -> bool {
    match pattern {
        BindingPattern::ObjectPattern(pattern) => {
            pattern
                .properties
                .iter()
                .all(|prop| !prop.computed && prop.value.is_binding_identifier())
                && pattern
                    .rest
                    .as_ref()
                    .is_none_or(|rest| rest.argument.is_binding_identifier())
        }
        BindingPattern::ArrayPattern(pattern) => {
            pattern
                .elements
                .iter()
                .flatten()
                .all(BindingPattern::is_binding_identifier)
                && pattern
                    .rest
                    .as_ref()
                    .is_none_or(|rest| rest.argument.is_binding_identifier())
        }
        _ => false,
    }
}

fn editable_declarator(semantic: &Semantic<'_>, kind: AstKind<'_>) -> bool {
    let nodes = semantic.nodes();
    let AstKind::VariableDeclarator(d) = kind else {
        return false;
    };
    // Each tail initializer must consist exclusively of generated reads,
    // member accesses, literals and helper calls. Only the first initializer
    // may contain user code, and it stays in its original scope.
    let flat = flat_binding(&d.id);
    if !flat {
        return false;
    }
    let id = d.node_id.get();
    let AstKind::VariableDeclaration(decl) = nodes.parent_kind(id) else {
        return false;
    };
    if decl.kind.is_using() {
        return false;
    }
    if d.init.is_some() {
        return true;
    }
    let body = match nodes.parent_kind(nodes.parent_id(id)) {
        AstKind::ForOfStatement(stmt) => &stmt.body,
        AstKind::ForInStatement(stmt) => &stmt.body,
        _ => return false,
    };
    let Statement::BlockStatement(block) = body else {
        return false;
    };
    let Some(scope) = block.scope_id.get() else {
        return false;
    };
    let graph = semantic.scoping();
    let parent = nodes.get_node(id).scope_id();
    if graph.scope_parent_id(scope) != Some(parent) {
        return false;
    }
    // A lexical head becomes a declaration inside the wrapper. Only move
    // bindings whose uses all stay below that wrapper. In particular the
    // iterable and closures created by it must retain their TDZ environment.
    decl.kind.is_var()
        || d.id.get_binding_identifiers().iter().all(|id| {
            id.symbol_id.get().is_some_and(|symbol| {
                graph.symbol_scope_id(symbol) == parent
                    && graph.symbol_redeclarations(symbol).is_empty()
                    && graph.get_resolved_reference_ids(symbol).iter().all(|&rid| {
                        graph
                            .scope_ancestors(graph.get_reference(rid).scope_id())
                            .any(|s| s == scope)
                    })
            })
        })
}

pub(super) fn prepare_ast(
    semantic: &Semantic<'_>,
    inline_helpers: bool,
    only_object_rest: bool,
    object_rest_loose: bool,
) -> Result<AstPlan, &'static str> {
    let nodes = semantic.nodes();
    let mut candidates = Candidates::default();
    for (id, node) in nodes.iter_enumerated() {
        candidates.consider(
            node.kind(),
            nodes.ancestors(id).map(|n| n.kind()),
            only_object_rest,
            object_rest_loose,
        );
    }
    // Validate the entire batch before touching a cell. Defaults, nested patterns,
    // computed keys and iterable references can move references or scopes.
    let editable = !semantic.has_with_statement()
        && !semantic.scoping().root_scope_flags().contains_direct_eval()
        && !semantic.source_type().is_typescript()
        && candidates
            .focused
            .iter()
            .all(|&(kind, _)| editable_declarator(semantic, kind));
    allocate(
        candidates,
        || super::reserved_names(semantic.scoping()),
        inline_helpers,
        object_rest_loose,
        |d| editable.then(|| nodes.get_node(d.node_id.get()).scope_id()),
    )
}

#[derive(Default)]
pub(super) struct LiveOptions {
    pub inline: bool,
    pub only_rest: bool,
    pub loose: bool,
    pub check_loops: bool,
}

/// An edited tree no longer has usable node IDs. Collect only the structural
/// facts needed by the planner and verify iterator lowering on the same walk.
pub(super) fn prepare_live<'s>(
    program: &Program<'_>,
    names: Option<FxHashSet<String>>,
    helpers: impl Iterator<Item = &'s str>,
    LiveOptions {
        inline,
        only_rest,
        loose,
        check_loops,
    }: LiveOptions,
    graph: Option<&Scoping>,
) -> Result<(AstPlan, super::for_of::ExpandedSyntax), &'static str> {
    #[derive(Default)]
    struct Inputs<'a> {
        candidates: Candidates<'a>,
        parents: Vec<AstKind<'a>>,
        names: Option<FxHashSet<&'a str>>,
        only_rest: bool,
        loose: bool,
    }
    impl<'a> Visit<'a> for Inputs<'a> {
        fn enter_node(&mut self, kind: AstKind<'a>) {
            match kind {
                AstKind::IdentifierReference(id) => {
                    if let Some(names) = &mut self.names {
                        names.insert(id.name.as_str());
                    }
                }
                AstKind::BindingIdentifier(id) => {
                    if let Some(names) = &mut self.names {
                        names.insert(id.name.as_str());
                    }
                }
                _ => {
                    self.candidates.consider(
                        kind,
                        self.parents.iter().rev().copied(),
                        self.only_rest,
                        self.loose,
                    );
                }
            }
            self.parents.push(kind);
        }
        fn leave_node(&mut self, _: AstKind<'a>) {
            self.parents.pop();
        }
    }
    let mut inputs = Inputs {
        names: names.is_none().then(FxHashSet::default),
        only_rest,
        loose,
        ..Inputs::default()
    };
    let syntax = super::for_of::inspect_expansion(program, &mut inputs);
    if check_loops && syntax.remaining_loops {
        return Err("for-of-postcondition-failed");
    }
    // Live planning has no node index. Only lexical declarations identify
    // their immediate scope through the binding itself. Reject the entire
    // batch if any target needs a different kind of graph edit.
    let graph = graph.filter(|_| {
        inputs.candidates.focused.iter().all(|(kind, _)| {
            matches!(kind, AstKind::VariableDeclarator(d) if d.init.is_some() && flat_binding(&d.id))
        })
    });
    let plan = allocate(
        inputs.candidates,
        || {
            names.unwrap_or_else(|| {
                inputs
                    .names
                    .unwrap()
                    .into_iter()
                    .map(str::to_owned)
                    .chain(helpers.map(str::to_owned))
                    .collect()
            })
        },
        inline,
        loose,
        |d| {
            let g = graph?;
            let symbol = d.id.get_binding_identifiers().first()?.symbol_id.get()?;
            g.symbol_flags(symbol)
                .contains(oxc_semantic::SymbolFlags::BlockScopedVariable)
                .then(|| g.symbol_scope_id(symbol))
        },
    )?;
    Ok((plan, syntax))
}

fn allocate(
    candidates: Candidates<'_>,
    names: impl FnOnce() -> FxHashSet<String>,
    inline_helpers: bool,
    object_rest_loose: bool,
    scope_for: impl Fn(&VariableDeclarator<'_>) -> Option<ScopeId>,
) -> Result<AstPlan, &'static str> {
    let Candidates {
        focused,
        delegated: oxc_declarations,
    } = candidates;
    if focused.is_empty() {
        return Ok(AstPlan {
            oxc_declarations,
            ..Default::default()
        });
    }
    let mut reserved = PlanningReservations::new(names());
    let mut helper_names = HelperNames {
        iter: reserve("_toArray", &mut reserved),
        all: reserve("_toConsumableArray", &mut reserved),
        object: reserve("_objectDestructuringEmpty", &mut reserved),
        object_runtime: reserve("_objectDestructuringEmpty2", &mut reserved),
        rest: reserve("_objectWithoutProperties", &mut reserved),
        copy: String::new(),
        property_key: String::new(),
    };
    let mut declarations: FxHashMap<Address, AstDeclaratorPlan> = FxHashMap::default();
    let mut catches = FxHashMap::default();
    let mut assignments = FxHashMap::default();
    let mut loop_assignments = FxHashMap::default();
    let mut temporary_declarations: FxHashMap<Owner, Vec<String>> = FxHashMap::default();
    let mut helper_usage = HelperUsage::default();
    // Preserve source order while planning only selected patterns against one
    // temporary-name set; unrelated semantic nodes need no further visits.
    for (kind, owner) in focused {
        let node_id = kind.address();
        match kind {
            AstKind::VariableDeclarator(declarator) => {
                // Preserve the live initializer expression rather than recovering it
                // from its span. Earlier structural passes may have moved or generated
                // it, in which case its source coordinates intentionally no longer
                // describe text in the original input.
                let root = reserve("_ref", &mut reserved);
                let reservation_checkpoint = reserved.checkpoint();
                plan_binding_names(&declarator.id, &mut reserved, &mut helper_usage);
                // Binding patterns live in the arena: their address survives
                // declaration moves and distinguishes generated patterns whose
                // source spans coincide, without serializing their structure.
                declarations.insert(
                    declarator.id.address(),
                    AstDeclaratorPlan {
                        scope: scope_for(declarator),
                        root,
                        anchor: declarator.span,
                        reservation_checkpoint,
                    },
                );
            }
            AstKind::CatchClause(clause) => {
                let Some(param) = &clause.param else {
                    continue;
                };
                let caught = reserve("_caught", &mut reserved);
                let reservation_checkpoint = reserved.checkpoint();
                plan_binding_names(&param.pattern, &mut reserved, &mut helper_usage);
                catches.insert(
                    node_id,
                    AstCatchPlan {
                        caught,
                        anchor: param.span,
                        reservation_checkpoint,
                    },
                );
            }
            AstKind::AssignmentExpression(assignment) => {
                let before = reserved.checkpoint();
                let root = reserve("_ref", &mut reserved);
                let reservation_checkpoint = reserved.checkpoint();
                plan_assignment_names(&assignment.left, &mut reserved, &mut helper_usage);
                assignments.insert(
                    node_id,
                    AstAssignmentPlan {
                        root,
                        anchor: assignment.span,
                        reservation_checkpoint,
                    },
                );
                let scope_id = owner.expect("assignment owner");
                temporary_declarations
                    .entry(scope_id)
                    .or_default()
                    .extend(reserved.allocations[before..].iter().cloned());
            }
            kind @ (AstKind::ForOfStatement(_) | AstKind::ForInStatement(_)) => {
                let left = match kind {
                    AstKind::ForOfStatement(statement) => &statement.left,
                    AstKind::ForInStatement(statement) => &statement.left,
                    _ => unreachable!(),
                };
                let Some(target) = left.as_assignment_target() else {
                    continue;
                };
                let before = reserved.checkpoint();
                let root = reserve("_ref", &mut reserved);
                let reservation_checkpoint = reserved.checkpoint();
                plan_assignment_names(target, &mut reserved, &mut helper_usage);
                loop_assignments.insert(
                    node_id,
                    AstAssignmentPlan {
                        root,
                        anchor: left.span(),
                        reservation_checkpoint,
                    },
                );
                let scope_id = owner.expect("assignment owner");
                temporary_declarations
                    .entry(scope_id)
                    .or_default()
                    .extend(reserved.allocations[before..].iter().cloned());
            }
            _ => {}
        }
    }
    if helper_usage.property_key {
        helper_names.property_key = reserve("_toPropertyKey", &mut reserved);
    }
    let mut helper_requests = CustomHelperRequests::default();
    if helper_usage.iter {
        helper_requests.materialize_generated(
            &INLINE_DESTRUCTURING_ITER_HELPER_DESCRIPTOR,
            inline_helpers,
            &[("_slicedToArray", &helper_names.iter)],
        );
    }
    if helper_usage.all {
        helper_requests.materialize_generated(
            &INLINE_DESTRUCTURING_ALL_HELPER_DESCRIPTOR,
            inline_helpers,
            &[("_toConsumableArray", &helper_names.all)],
        );
    }
    if helper_usage.object {
        helper_requests.materialize_generated(
            &INLINE_DESTRUCTURING_OBJECT_HELPER_DESCRIPTOR,
            inline_helpers,
            &[
                ("_objectDestructuringEmpty", &helper_names.object),
                ("_objectDestructuringEmpty2", &helper_names.object_runtime),
            ],
        );
    }
    if helper_usage.copy {
        helper_names.copy = reserve("_extends", &mut reserved);
        helper_requests.materialize_generated(
            &INLINE_EXTENDS_HELPER_DESCRIPTOR,
            inline_helpers,
            &[("_extends", &helper_names.copy)],
        );
    }
    if helper_usage.rest {
        let descriptor = if object_rest_loose {
            &INLINE_DESTRUCTURING_LOOSE_REST_HELPER_DESCRIPTOR
        } else {
            &INLINE_DESTRUCTURING_REST_HELPER_DESCRIPTOR
        };
        helper_requests.materialize_generated(
            descriptor,
            inline_helpers,
            &[("_objectWithoutProperties", &helper_names.rest)],
        );
        if helper_usage.property_key {
            helper_requests.materialize_generated(
                &INLINE_TO_PROPERTY_KEY_HELPER_DESCRIPTOR,
                inline_helpers,
                &[("_toPropertyKey", &helper_names.property_key)],
            );
        }
    }
    let planned_allocations = reserved
        .allocations
        .into_iter()
        .enumerate()
        .map(|(index, name)| (name, index))
        .collect();
    Ok(AstPlan {
        declarations,
        oxc_declarations,
        catches,
        assignments,
        loop_assignments,
        temporary_declarations,
        helper_requests,
        helper_names,
        base_reserved: reserved.base,
        planned_allocations,
    })
}

#[cfg(test)]
fn run_ast<'a>(
    allocator: &'a Allocator,
    program: &mut Program<'a>,
    plan: AstPlan,
) -> Result<(bool, CustomHelperRequests), &'static str> {
    run_with_graph(allocator, program, plan, None).map(|(changed, requests, _)| (changed, requests))
}

pub(super) fn run_with_graph<'a>(
    allocator: &'a Allocator,
    program: &mut Program<'a>,
    plan: AstPlan,
    graph: Option<&mut Scoping>,
) -> Result<(bool, CustomHelperRequests, Effect), &'static str> {
    let graph = graph.filter(|_| {
        !plan.declarations.is_empty() && plan.declarations.values().all(|plan| plan.scope.is_some())
    });
    let effect = if plan.preserves_bindings() {
        Effect::Preserved
    } else if graph.is_some() {
        Effect::Updated
    } else {
        Effect::Invalidated
    };
    let mut pass = DestructuringDeclaratorLowerer {
        graph,
        allocator,
        declarations: plan.declarations,
        oxc_declarations: plan.oxc_declarations,
        catches: plan.catches,
        assignments: plan.assignments,
        loop_assignments: plan.loop_assignments,
        temporary_declarations: plan.temporary_declarations,
        helper_names: plan.helper_names,
        base_reserved: plan.base_reserved,
        planned_allocations: plan.planned_allocations,
        changed: false,
        error: None,
    };
    pass.visit_program(program);
    if let Some(error) = pass.error {
        return Err(error);
    }
    Ok((pass.changed, plan.helper_requests, effect))
}

struct DestructuringDeclaratorLowerer<'a, 'g> {
    graph: Option<&'g mut Scoping>,
    allocator: &'a Allocator,
    declarations: FxHashMap<Address, AstDeclaratorPlan>,
    oxc_declarations: FxHashSet<Address>,
    catches: FxHashMap<Address, AstCatchPlan>,
    assignments: FxHashMap<Address, AstAssignmentPlan>,
    loop_assignments: FxHashMap<Address, AstAssignmentPlan>,
    temporary_declarations: FxHashMap<Owner, Vec<String>>,
    helper_names: HelperNames,
    base_reserved: FxHashSet<String>,
    planned_allocations: FxHashMap<String, usize>,
    changed: bool,
    error: Option<&'static str>,
}

/// Leave the original initializer untouched. Only walk the generated tail
/// of a flat pattern, including calls for rest and skipped array slots.
fn register_pattern(
    graph: &mut Scoping,
    scope: ScopeId,
    kind: VariableDeclarationKind,
    decls: &[VariableDeclarator<'_>],
    source: Option<oxc_semantic::SymbolId>,
) {
    let (temp, bindings) = decls.split_first().unwrap();
    let symbol = edit::declare_temp(
        graph,
        temp.id.get_binding_identifier().unwrap(),
        scope,
        kind,
    );
    let Some(Expression::CallExpression(call)) = &temp.init else {
        unreachable!()
    };
    let Expression::Identifier(helper) = &call.callee else {
        unreachable!()
    };
    edit::read(graph, helper, scope, None);
    if let Some(source) = source {
        let Argument::Identifier(id) = &call.arguments[0] else {
            unreachable!()
        };
        edit::read(graph, id, scope, Some(source));
    }
    struct Reads<'g> {
        graph: &'g mut Scoping,
        scope: ScopeId,
        temp: oxc_semantic::SymbolId,
    }
    impl<'a> Visit<'a> for Reads<'_> {
        fn visit_identifier_reference(&mut self, id: &oxc_ast::ast::IdentifierReference<'a>) {
            let local =
                (self.graph.symbol_name(self.temp) == id.name.as_str()).then_some(self.temp);
            edit::read(self.graph, id, self.scope, local);
        }
    }
    let mut reads = Reads {
        graph,
        scope,
        temp: symbol,
    };
    for binding in bindings {
        reads.visit_expression(binding.init.as_ref().unwrap());
    }
}

impl<'a> DestructuringDeclaratorLowerer<'a, '_> {
    fn ast(&self) -> AstBuilder<'a> {
        AstBuilder::new(self.allocator)
    }

    fn id(&self, span: Span, name: &str) -> Expression<'a> {
        oxc_ast::ast::Expression::new_identifier(
            span,
            self.allocator.alloc_str(name),
            self.ast().builder(),
        )
    }

    fn declarator(
        &self,
        span: Span,
        _kind: VariableDeclarationKind,
        name: &str,
        init: Option<Expression<'a>>,
    ) -> VariableDeclarator<'a> {
        let ast = self.ast();
        oxc_ast::ast::VariableDeclarator::new(
            span,
            oxc_ast::ast::BindingPattern::new_binding_identifier(
                span,
                self.allocator.alloc_str(name),
                ast.builder(),
            ),
            None::<ArenaBox<'a, TSTypeAnnotation<'a>>>,
            init,
            false,
            ast.builder(),
        )
    }

    fn call(
        &self,
        span: Span,
        callee: &str,
        values: impl IntoIterator<Item = Expression<'a>>,
    ) -> Expression<'a> {
        let ast = self.ast();
        let mut arguments = ArenaVec::new_in(&ast);
        arguments.extend(values.into_iter().map(Argument::from));
        oxc_ast::ast::Expression::new_call_expression(
            span,
            self.id(span, callee),
            None::<ArenaBox<'a, TSTypeParameterInstantiation<'a>>>,
            arguments,
            false,
            ast.builder(),
        )
    }

    fn computed(&self, span: Span, object: Expression<'a>, key: Expression<'a>) -> Expression<'a> {
        Expression::from(
            oxc_ast::ast::MemberExpression::new_computed_member_expression(
                span,
                object,
                key,
                false,
                self.ast().builder(),
            ),
        )
    }

    fn member(&self, span: Span, object: Expression<'a>, property: &str) -> Expression<'a> {
        let ast = self.ast();
        Expression::from(
            oxc_ast::ast::MemberExpression::new_static_member_expression(
                span,
                object,
                oxc_ast::ast::IdentifierName::new(
                    span,
                    self.allocator.alloc_str(property),
                    ast.builder(),
                ),
                false,
                ast.builder(),
            ),
        )
    }

    fn number(&self, span: Span, value: usize) -> Expression<'a> {
        oxc_ast::ast::Expression::new_numeric_literal(
            span,
            value as f64,
            None,
            NumberBase::Decimal,
            self.ast().builder(),
        )
    }

    fn undefined(&self, span: Span) -> Expression<'a> {
        super::void_zero(&self.ast(), span)
    }

    fn default_value(&self, span: Span, temp: &str, fallback: Expression<'a>) -> Expression<'a> {
        let ast = self.ast();
        let test = oxc_ast::ast::Expression::new_binary_expression(
            span,
            self.id(span, temp),
            BinaryOperator::StrictEquality,
            self.undefined(span),
            ast.builder(),
        );
        oxc_ast::ast::Expression::new_conditional_expression(
            span,
            test,
            fallback,
            self.id(span, temp),
            ast.builder(),
        )
    }

    fn assign(
        &self,
        span: Span,
        target: AssignmentTarget<'a>,
        value: Expression<'a>,
    ) -> Expression<'a> {
        oxc_ast::ast::Expression::new_assignment_expression(
            span,
            AssignmentOperator::Assign,
            target,
            value,
            self.ast().builder(),
        )
    }

    fn assign_name(&self, span: Span, name: &str, value: Expression<'a>) -> Expression<'a> {
        let target = oxc_ast::ast::SimpleAssignmentTarget::new_assignment_target_identifier(
            span,
            self.allocator.alloc_str(name),
            self.ast().builder(),
        );
        self.assign(span, target.into(), value)
    }

    fn call_method(
        &self,
        span: Span,
        object: Expression<'a>,
        method: &str,
        values: impl IntoIterator<Item = Expression<'a>>,
    ) -> Expression<'a> {
        let ast = self.ast();
        let mut arguments = ArenaVec::new_in(&ast);
        arguments.extend(values.into_iter().map(Argument::from));
        oxc_ast::ast::Expression::new_call_expression(
            span,
            self.member(span, object, method),
            None::<ArenaBox<'a, TSTypeParameterInstantiation<'a>>>,
            arguments,
            false,
            ast.builder(),
        )
    }

    fn lower_assignment_maybe(
        &self,
        target: AssignmentTargetMaybeDefault<'a>,
        value: Expression<'a>,
        anchor: Span,
        output: &mut ArenaVec<'a, Expression<'a>>,
        reserved: &mut impl NameReservations,
    ) -> Result<(), &'static str> {
        match target {
            AssignmentTargetMaybeDefault::AssignmentTargetWithDefault(default) => {
                let default = default.unbox();
                let temp = reserve("_value", reserved);
                output.push(self.assign_name(anchor, &temp, value));
                let value = self.default_value(anchor, &temp, default.init);
                self.lower_assignment(default.binding, value, anchor, output, reserved)
            }
            target => self.lower_assignment(
                AssignmentTarget::try_from(target)
                    .map_err(|_| "destructuring-assignment-target-conversion")?,
                value,
                anchor,
                output,
                reserved,
            ),
        }
    }

    fn lower_assignment(
        &self,
        target: AssignmentTarget<'a>,
        value: Expression<'a>,
        anchor: Span,
        output: &mut ArenaVec<'a, Expression<'a>>,
        reserved: &mut impl NameReservations,
    ) -> Result<(), &'static str> {
        match target {
            AssignmentTarget::ArrayAssignmentTarget(pattern) => {
                let pattern = pattern.unbox();
                let array = reserve("_arr", reserved);
                let element_count = pattern.elements.len();
                let converted = if pattern.rest.is_some() {
                    self.call(anchor, &self.helper_names.all, [value])
                } else {
                    self.call(
                        anchor,
                        &self.helper_names.iter,
                        [value, self.number(anchor, element_count)],
                    )
                };
                output.push(self.assign_name(anchor, &array, converted));
                for (index, element) in pattern.elements.into_iter().enumerate() {
                    if let Some(element) = element {
                        let value = self.computed(
                            anchor,
                            self.id(anchor, &array),
                            self.number(anchor, index),
                        );
                        self.lower_assignment_maybe(element, value, anchor, output, reserved)?;
                    }
                }
                if let Some(rest) = pattern.rest {
                    let value = if element_count == 0 {
                        // The rest conversion already returns a fresh plain array.
                        self.id(anchor, &array)
                    } else {
                        self.call_method(
                            anchor,
                            self.id(anchor, &array),
                            "slice",
                            [self.number(anchor, element_count)],
                        )
                    };
                    self.lower_assignment(rest.unbox().target, value, anchor, output, reserved)?;
                }
            }
            AssignmentTarget::ObjectAssignmentTarget(pattern) => {
                let pattern = pattern.unbox();
                let has_rest = pattern.rest.is_some();
                let object = reserve("_obj", reserved);
                let converted = self.call(anchor, &self.helper_names.object, [value]);
                output.push(self.assign_name(anchor, &object, converted));
                let ast = self.ast();
                let mut excluded = ArenaVec::<ArrayExpressionElement<'a>>::new_in(&ast);
                for property in pattern.properties {
                    match property {
                        AssignmentTargetProperty::AssignmentTargetPropertyIdentifier(property) => {
                            let property = property.unbox();
                            let name = property.binding.name;
                            let access =
                                self.member(anchor, self.id(anchor, &object), name.as_str());
                            excluded.push(ArrayExpressionElement::from(
                                oxc_ast::ast::Expression::new_string_literal(
                                    anchor,
                                    name,
                                    None,
                                    ast.builder(),
                                ),
                            ));
                            let target = AssignmentTarget::from(
                                oxc_ast::ast::SimpleAssignmentTarget::new_assignment_target_identifier(
                                    anchor, name, ast.builder()),
                            );
                            if let Some(init) = property.init {
                                let temp = reserve("_value", reserved);
                                output.push(self.assign_name(anchor, &temp, access));
                                output.push(self.assign(
                                    anchor,
                                    target,
                                    self.default_value(anchor, &temp, init),
                                ));
                            } else {
                                output.push(self.assign(anchor, target, access));
                            }
                        }
                        AssignmentTargetProperty::AssignmentTargetPropertyProperty(property) => {
                            let property = property.unbox();
                            let (access, exclusion) = if property.computed {
                                let key = reserve("_key", reserved);
                                let mut key_expression = Expression::try_from(property.name)
                                    .map_err(|_| "destructuring-computed-key-not-expression")?;
                                if has_rest {
                                    key_expression = self.call(
                                        anchor,
                                        &self.helper_names.property_key,
                                        [key_expression],
                                    );
                                }
                                output.push(self.assign_name(anchor, &key, key_expression));
                                (
                                    self.computed(
                                        anchor,
                                        self.id(anchor, &object),
                                        self.id(anchor, &key),
                                    ),
                                    self.id(anchor, &key),
                                )
                            } else {
                                self.static_access_ast(anchor, &object, property.name)?
                            };
                            excluded.push(ArrayExpressionElement::from(exclusion));
                            self.lower_assignment_maybe(
                                property.binding,
                                access,
                                anchor,
                                output,
                                reserved,
                            )?;
                        }
                    }
                }
                if let Some(rest) = pattern.rest {
                    let value = self.object_rest(anchor, &object, excluded);
                    self.lower_assignment(rest.unbox().target, value, anchor, output, reserved)?;
                }
            }
            target => output.push(self.assign(anchor, target, value)),
        }
        Ok(())
    }

    fn lower_binding(
        &self,
        pattern: BindingPattern<'a>,
        value: Expression<'a>,
        kind: VariableDeclarationKind,
        anchor: Span,
        output: &mut ArenaVec<'a, VariableDeclarator<'a>>,
        reserved: &mut impl NameReservations,
    ) -> Result<(), &'static str> {
        match pattern {
            BindingPattern::BindingIdentifier(identifier) => {
                let ast = self.ast();
                output.push(oxc_ast::ast::VariableDeclarator::new(
                    anchor,
                    BindingPattern::BindingIdentifier(identifier),
                    None::<ArenaBox<'a, TSTypeAnnotation<'a>>>,
                    Some(value),
                    false,
                    ast.builder(),
                ));
            }
            BindingPattern::AssignmentPattern(pattern) => {
                let pattern = pattern.unbox();
                let temp = reserve("_value", reserved);
                output.push(self.declarator(anchor, kind, &temp, Some(value)));
                let value = self.default_value(anchor, &temp, pattern.right);
                self.lower_binding(pattern.left, value, kind, anchor, output, reserved)?;
            }
            BindingPattern::ArrayPattern(pattern) => {
                let pattern = pattern.unbox();
                let array = reserve("_arr", reserved);
                let element_count = pattern.elements.len();
                let converted = if pattern.rest.is_some() {
                    self.call(anchor, &self.helper_names.all, [value])
                } else {
                    self.call(
                        anchor,
                        &self.helper_names.iter,
                        [value, self.number(anchor, element_count)],
                    )
                };
                output.push(self.declarator(anchor, kind, &array, Some(converted)));
                for (index, element) in pattern.elements.into_iter().enumerate() {
                    if let Some(element) = element {
                        let value = self.computed(
                            anchor,
                            self.id(anchor, &array),
                            self.number(anchor, index),
                        );
                        self.lower_binding(element, value, kind, anchor, output, reserved)?;
                    }
                }
                if let Some(rest) = pattern.rest {
                    let value = if element_count == 0 {
                        // The rest conversion already returns a fresh plain array.
                        self.id(anchor, &array)
                    } else {
                        self.call_method(
                            anchor,
                            self.id(anchor, &array),
                            "slice",
                            [self.number(anchor, element_count)],
                        )
                    };
                    self.lower_binding(
                        rest.unbox().argument,
                        value,
                        kind,
                        anchor,
                        output,
                        reserved,
                    )?;
                }
            }
            BindingPattern::ObjectPattern(pattern) => {
                let pattern = pattern.unbox();
                let has_rest = pattern.rest.is_some();
                let object = reserve("_obj", reserved);
                let converted = self.call(anchor, &self.helper_names.object, [value]);
                output.push(self.declarator(anchor, kind, &object, Some(converted)));
                let ast = self.ast();
                let mut excluded = ArenaVec::<ArrayExpressionElement<'a>>::new_in(&ast);
                for property in pattern.properties {
                    let (access, exclusion) = if property.computed {
                        let key = reserve("_key", reserved);
                        let mut key_expression = Expression::try_from(property.key)
                            .map_err(|_| "destructuring-computed-key-not-expression")?;
                        if has_rest {
                            key_expression = self.call(
                                anchor,
                                &self.helper_names.property_key,
                                [key_expression],
                            );
                        }
                        output.push(self.declarator(anchor, kind, &key, Some(key_expression)));
                        (
                            self.computed(anchor, self.id(anchor, &object), self.id(anchor, &key)),
                            self.id(anchor, &key),
                        )
                    } else {
                        self.static_access_ast(anchor, &object, property.key)?
                    };
                    excluded.push(ArrayExpressionElement::from(exclusion));
                    self.lower_binding(property.value, access, kind, anchor, output, reserved)?;
                }
                if let Some(rest) = pattern.rest {
                    let value = self.object_rest(anchor, &object, excluded);
                    self.lower_binding(
                        rest.unbox().argument,
                        value,
                        kind,
                        anchor,
                        output,
                        reserved,
                    )?;
                }
            }
        }
        Ok(())
    }

    fn object_rest(
        &self,
        anchor: Span,
        object: &str,
        excluded: ArenaVec<'a, ArrayExpressionElement<'a>>,
    ) -> Expression<'a> {
        let ast = self.ast();
        if excluded.is_empty() {
            // Empty exclusions are a copy operation. Babel's general rest helper
            // enumerates strings and symbols separately; extends uses the native
            // assign path and therefore takes one key snapshot before getters run.
            self.call(
                anchor,
                &self.helper_names.copy,
                [
                    oxc_ast::ast::Expression::new_object_expression(
                        anchor,
                        ArenaVec::new_in(&ast),
                        ast.builder(),
                    ),
                    self.id(anchor, object),
                ],
            )
        } else {
            self.call(
                anchor,
                &self.helper_names.rest,
                [
                    self.id(anchor, object),
                    oxc_ast::ast::Expression::new_array_expression(anchor, excluded, ast.builder()),
                ],
            )
        }
    }

    fn static_access_ast(
        &self,
        span: Span,
        object: &str,
        key: PropertyKey<'a>,
    ) -> Result<(Expression<'a>, Expression<'a>), &'static str> {
        match key {
            PropertyKey::StaticIdentifier(identifier) => {
                let name = identifier.name;
                Ok((
                    self.member(span, self.id(span, object), name.as_str()),
                    oxc_ast::ast::Expression::new_string_literal(
                        span,
                        name,
                        None,
                        self.ast().builder(),
                    ),
                ))
            }
            key => {
                let expression = Expression::try_from(key)
                    .map_err(|_| "destructuring-property-key-not-expression")?;
                let exclusion = match &expression {
                    Expression::NumericLiteral(_) | Expression::BigIntLiteral(_) => {
                        oxc_ast::ast::Expression::new_binary_expression(
                            span,
                            oxc_ast::ast::Expression::new_string_literal(
                                span,
                                "",
                                None,
                                self.ast().builder(),
                            ),
                            BinaryOperator::Addition,
                            expression.clone_in(self.allocator),
                            self.ast().builder(),
                        )
                    }
                    _ => expression.clone_in(self.allocator),
                };
                Ok((
                    self.computed(span, self.id(span, object), expression),
                    exclusion,
                ))
            }
        }
    }
}

impl<'a> DestructuringDeclaratorLowerer<'a, '_> {
    fn lower_loop_head(
        &mut self,
        node_id: Address,
        left: &mut ForStatementLeft<'a>,
        body: &mut Statement<'a>,
    ) {
        if let Some(plan) = self.loop_assignments.remove(&node_id) {
            let ast = self.ast();
            let old_left = (*left).take_in(&ast);
            let target = match AssignmentTarget::try_from(old_left) {
                Ok(target) => target,
                Err(_) => {
                    self.error = Some("destructuring-loop-target-missing");
                    return;
                }
            };
            (*left) = oxc_ast::ast::SimpleAssignmentTarget::new_assignment_target_identifier(
                plan.anchor,
                self.allocator.alloc_str(&plan.root),
                ast.builder(),
            )
            .into();
            let mut expressions = ArenaVec::new_in(&ast);
            let mut reserved = SnapshotReservations {
                base: &self.base_reserved,
                planned: &self.planned_allocations,
                checkpoint: plan.reservation_checkpoint,
                local: FxHashSet::default(),
            };
            if let Err(error) = self.lower_assignment(
                target,
                self.id(plan.anchor, &plan.root),
                plan.anchor,
                &mut expressions,
                &mut reserved,
            ) {
                self.error = Some(error);
                return;
            }
            let binding = oxc_ast::ast::Statement::new_expression_statement(
                plan.anchor,
                oxc_ast::ast::Expression::new_sequence_expression(
                    plan.anchor,
                    expressions,
                    ast.builder(),
                ),
                ast.builder(),
            );
            let old_body = body.take_in(&ast);
            {
                *body = oxc_ast::ast::Statement::new_block_statement(
                    plan.anchor,
                    oxc_allocator::Vec::from_array_in([binding, old_body], ast.builder()),
                    ast.builder(),
                );
            }
            #[cfg(feature = "semantic_trace")]
            eprintln!("rewrite destructuring");
            self.changed = true;
            return;
        }

        let ForStatementLeft::VariableDeclaration(declaration) = &mut (*left) else {
            return;
        };
        let declaration_kind = declaration.kind;
        let Some(declarator) = declaration.declarations.first_mut() else {
            return;
        };
        if declarator.id.is_binding_identifier() {
            return;
        }

        let Some(plan) = self.declarations.remove(&declarator.id.address()) else {
            return;
        };

        let ast = self.ast();
        let old = declarator.take_in(&ast);
        debug_assert!(
            old.init.is_none(),
            "loop-head declarators have no initializer"
        );
        *declarator = self.declarator(plan.anchor, declaration_kind, &plan.root, None);

        let mut lowered = ArenaVec::new_in(&ast);
        let mut reserved = SnapshotReservations {
            base: &self.base_reserved,
            planned: &self.planned_allocations,
            checkpoint: plan.reservation_checkpoint,
            local: FxHashSet::default(),
        };
        if let Err(error) = self.lower_binding(
            old.id,
            self.id(plan.anchor, &plan.root),
            declaration_kind,
            plan.anchor,
            &mut lowered,
            &mut reserved,
        ) {
            self.error = Some(error);
            return;
        }
        let binding = Statement::VariableDeclaration(oxc_ast::ast::VariableDeclaration::boxed(
            plan.anchor,
            declaration_kind,
            lowered,
            false,
            ast.builder(),
        ));
        let old_body = body.take_in(&ast);
        {
            // Keep an existing block nested. Its lexical environment is the
            // original loop-body environment; destructuring computed keys are
            // evaluated before entering it and therefore must not observe the
            // TDZ of same-named `let`/`const` declarations in that body.
            *body = oxc_ast::ast::Statement::new_block_statement(
                plan.anchor,
                oxc_allocator::Vec::from_array_in([binding, old_body], ast.builder()),
                ast.builder(),
            );
        }
        if let Some(graph) = self.graph.as_deref_mut() {
            let parent = plan.scope.unwrap();
            let root = edit::declare_temp(
                graph,
                declarator.id.get_binding_identifier().unwrap(),
                parent,
                declaration_kind,
            );
            let Statement::BlockStatement(wrapper) = body else {
                unreachable!()
            };
            let Statement::BlockStatement(old) = &wrapper.body[1] else {
                unreachable!()
            };
            let scope = edit::wrap_block(graph, parent, old.scope_id.get().unwrap(), wrapper);
            let Statement::VariableDeclaration(bindings) = &wrapper.body[0] else {
                unreachable!()
            };
            if !declaration_kind.is_var() {
                for d in bindings.declarations.iter().skip(1) {
                    let id =
                        d.id.get_binding_identifier()
                            .unwrap()
                            .symbol_id
                            .get()
                            .unwrap();
                    graph.move_binding_by_symbol_id(parent, scope, id);
                }
            }
            register_pattern(
                graph,
                scope,
                declaration_kind,
                &bindings.declarations,
                Some(root),
            );
        }
        #[cfg(feature = "semantic_trace")]
        eprintln!("rewrite destructuring");
        self.changed = true;
    }
}

impl<'a> VisitMut<'a> for DestructuringDeclaratorLowerer<'a, '_> {
    fn visit_program(&mut self, program: &mut Program<'a>) {
        if let Some(names) = self.temporary_declarations.remove(&Owner::Program) {
            match parse_var_declaration(self.allocator, &names, program.span) {
                Ok(declaration) => program.body.insert(0, declaration),
                Err(error) => {
                    self.error = Some(error);
                    return;
                }
            }
        }
        walk_mut::walk_program(self, program);
    }

    fn visit_static_block(&mut self, block: &mut oxc_ast::ast::StaticBlock<'a>) {
        if let Some(names) = self
            .temporary_declarations
            .remove(&Owner::Boxed(AstKind::StaticBlock(block).address()))
        {
            match parse_var_declaration(self.allocator, &names, block.span) {
                Ok(declaration) => block.body.insert(0, declaration),
                Err(error) => {
                    self.error = Some(error);
                    return;
                }
            }
        }
        walk_mut::walk_static_block(self, block);
    }

    fn visit_variable_declaration(&mut self, declaration: &mut VariableDeclaration<'a>) {
        let mut index = 0;
        while index < declaration.declarations.len() {
            if declaration.declarations[index].id.is_binding_identifier() {
                index += 1;
                continue;
            }
            if self
                .oxc_declarations
                .remove(&declaration.declarations[index].id.address())
            {
                let ast = self.ast();
                let init = declaration.declarations[index]
                    .init
                    .as_mut()
                    .expect("initialized Oxc rest declaration");
                // Oxc reuses identifier sources. Force a snapshot so getters
                // cannot redirect the rest copy by reassigning that identifier.
                if matches!(init, Expression::Identifier(_)) {
                    let original = init.take_in(&ast);
                    let mut expressions = ArenaVec::new_in(&ast);
                    expressions.push(self.number(declaration.span, 0));
                    expressions.push(original);
                    *init = oxc_ast::ast::Expression::new_sequence_expression(
                        declaration.span,
                        expressions,
                        ast.builder(),
                    );
                }
                index += 1;
                continue;
            }
            let Some(plan) = self
                .declarations
                .remove(&declaration.declarations[index].id.address())
            else {
                index += 1;
                continue;
            };
            let ast = self.ast();
            let old = declaration.declarations[index].take_in(&ast);
            let Some(mut init) = old.init else {
                self.error = Some("destructuring-generated-initializer-missing");
                return;
            };
            super::clear_leading_pure_annotation(&mut init);
            let mut replacements = ArenaVec::new_in(&ast);
            let mut reserved = SnapshotReservations {
                base: &self.base_reserved,
                planned: &self.planned_allocations,
                checkpoint: plan.reservation_checkpoint,
                local: FxHashSet::default(),
            };
            // Pattern lowering consumes its source once and creates its own
            // object/array temporary; an extra root alias is unnecessary here.
            if let Err(error) = self.lower_binding(
                old.id,
                init,
                declaration.kind,
                plan.anchor,
                &mut replacements,
                &mut reserved,
            ) {
                self.error = Some(error);
                return;
            }
            if let Some(graph) = self.graph.as_deref_mut() {
                register_pattern(
                    graph,
                    plan.scope.unwrap(),
                    declaration.kind,
                    &replacements,
                    None,
                );
            }
            let count = replacements.len();
            declaration.declarations.splice(index..=index, replacements);
            index += count;
            #[cfg(feature = "semantic_trace")]
            eprintln!("rewrite destructuring");
            self.changed = true;
        }
        walk_mut::walk_variable_declaration(self, declaration);
    }

    fn visit_for_of_statement(&mut self, statement: &mut oxc_ast::ast::ForOfStatement<'a>) {
        self.lower_loop_head(
            AstKind::ForOfStatement(statement).address(),
            &mut statement.left,
            &mut statement.body,
        );
        walk_mut::walk_for_of_statement(self, statement);
    }

    fn visit_for_in_statement(&mut self, statement: &mut oxc_ast::ast::ForInStatement<'a>) {
        self.lower_loop_head(
            AstKind::ForInStatement(statement).address(),
            &mut statement.left,
            &mut statement.body,
        );
        walk_mut::walk_for_in_statement(self, statement);
    }

    fn visit_catch_clause(&mut self, clause: &mut oxc_ast::ast::CatchClause<'a>) {
        if let Some(plan) = self.catches.remove(&AstKind::CatchClause(clause).address()) {
            let Some(old_param) = clause.param.take() else {
                self.error = Some("destructuring-catch-parameter-missing");
                return;
            };
            let ast = self.ast();
            let param = oxc_ast::ast::CatchParameter::new(
                plan.anchor,
                oxc_ast::ast::BindingPattern::new_binding_identifier(
                    plan.anchor,
                    self.allocator.alloc_str(&plan.caught),
                    ast.builder(),
                ),
                None::<ArenaBox<'a, TSTypeAnnotation<'a>>>,
                ast.builder(),
            );
            let mut declarators = ArenaVec::new_in(&ast);
            let mut reserved = SnapshotReservations {
                base: &self.base_reserved,
                planned: &self.planned_allocations,
                checkpoint: plan.reservation_checkpoint,
                local: FxHashSet::default(),
            };
            if let Err(error) = self.lower_binding(
                old_param.pattern,
                self.id(plan.anchor, &plan.caught),
                VariableDeclarationKind::Let,
                plan.anchor,
                &mut declarators,
                &mut reserved,
            ) {
                self.error = Some(error);
                return;
            }
            let declaration =
                Statement::VariableDeclaration(oxc_ast::ast::VariableDeclaration::boxed(
                    plan.anchor,
                    VariableDeclarationKind::Let,
                    declarators,
                    false,
                    ast.builder(),
                ));
            clause.param = Some(param);
            clause.body.body.insert(0, declaration);
            #[cfg(feature = "semantic_trace")]
            eprintln!("rewrite destructuring");
            self.changed = true;
        }
        walk_mut::walk_catch_clause(self, clause);
    }

    fn visit_arrow_function_expression(
        &mut self,
        arrow: &mut oxc_ast::ast::ArrowFunctionExpression<'a>,
    ) {
        if arrow.is_expression()
            && let Some(names) = self.temporary_declarations.remove(&Owner::Boxed(
                AstKind::ArrowFunctionExpression(arrow).address(),
            ))
        {
            let ast = self.ast();
            let span = arrow.body.span();
            let expression = arrow.body.take_in(&ast).into_expression();
            let declaration = match parse_var_declaration(self.allocator, &names, span) {
                Ok(declaration) => declaration,
                Err(error) => {
                    self.error = Some(error);
                    return;
                }
            };
            arrow.body = oxc_ast::ast::ArrowFunctionBody::FunctionBody(FunctionBody::boxed(
                span,
                [],
                [
                    declaration,
                    Statement::new_return_statement(span, Some(expression), &ast),
                ],
                &ast,
            ));
        }
        walk_mut::walk_arrow_function_expression(self, arrow);
    }

    fn visit_function_body(&mut self, body: &mut FunctionBody<'a>) {
        if let Some(names) = self
            .temporary_declarations
            .remove(&Owner::Boxed(AstKind::FunctionBody(body).address()))
        {
            match parse_var_declaration(self.allocator, &names, body.span) {
                Ok(declaration) => body.statements.insert(0, declaration),
                Err(error) => {
                    self.error = Some(error);
                    return;
                }
            }
        }
        walk_mut::walk_function_body(self, body);
    }

    fn visit_expression(&mut self, expression: &mut Expression<'a>) {
        walk_mut::walk_expression(self, expression);
        let Expression::AssignmentExpression(assignment) = expression else {
            return;
        };
        let Some(plan) = self.assignments.remove(&assignment.address()) else {
            return;
        };
        let ast = self.ast();
        let old = expression.take_in(&ast);
        let Expression::AssignmentExpression(assignment) = old else {
            unreachable!();
        };
        let assignment = assignment.unbox();
        let mut expressions = ArenaVec::new_in(&ast);
        expressions.push(self.assign_name(plan.anchor, &plan.root, assignment.right));
        let mut reserved = SnapshotReservations {
            base: &self.base_reserved,
            planned: &self.planned_allocations,
            checkpoint: plan.reservation_checkpoint,
            local: FxHashSet::default(),
        };
        if let Err(error) = self.lower_assignment(
            assignment.left,
            self.id(plan.anchor, &plan.root),
            plan.anchor,
            &mut expressions,
            &mut reserved,
        ) {
            self.error = Some(error);
            return;
        }
        expressions.push(self.id(plan.anchor, &plan.root));
        {
            *expression = oxc_ast::ast::Expression::new_sequence_expression(
                plan.anchor,
                expressions,
                ast.builder(),
            );
        }
        #[cfg(feature = "semantic_trace")]
        eprintln!("rewrite destructuring");
        self.changed = true;
    }
}

fn parse_var_declaration<'a>(
    allocator: &'a Allocator,
    names: &[String],
    anchor: Span,
) -> Result<Statement<'a>, &'static str> {
    if names.is_empty() {
        return Err("destructuring-temporary-declaration-empty");
    }
    let ast = AstBuilder::new(allocator);
    let mut declarations = ArenaVec::with_capacity_in(names.len(), &allocator);
    for name in names {
        declarations.push(oxc_ast::ast::VariableDeclarator::new(
            anchor,
            oxc_ast::ast::BindingPattern::new_binding_identifier(
                anchor,
                allocator.alloc_str(name),
                ast.builder(),
            ),
            None::<ArenaBox<'a, TSTypeAnnotation<'a>>>,
            None,
            false,
            ast.builder(),
        ));
    }
    Ok(Statement::VariableDeclaration(
        oxc_ast::ast::VariableDeclaration::boxed(
            anchor,
            VariableDeclarationKind::Var,
            declarations,
            false,
            ast.builder(),
        ),
    ))
}

#[derive(Default)]
struct HelperNames {
    iter: String,
    all: String,
    object: String,
    object_runtime: String,
    rest: String,
    copy: String,
    property_key: String,
}

#[derive(Default)]
struct HelperUsage {
    iter: bool,
    all: bool,
    object: bool,
    rest: bool,
    copy: bool,
    property_key: bool,
}

fn plan_binding_names(
    pattern: &BindingPattern<'_>,
    reserved: &mut impl NameReservations,
    helpers: &mut HelperUsage,
) {
    match pattern {
        BindingPattern::BindingIdentifier(_) => {}
        BindingPattern::AssignmentPattern(pattern) => {
            reserve("_value", reserved);
            plan_binding_names(&pattern.left, reserved, helpers);
        }
        BindingPattern::ArrayPattern(pattern) => {
            helpers.iter |= pattern.rest.is_none();
            helpers.all |= pattern.rest.is_some();
            reserve("_arr", reserved);
            for element in pattern.elements.iter().flatten() {
                plan_binding_names(element, reserved, helpers);
            }
            if let Some(rest) = &pattern.rest {
                plan_binding_names(&rest.argument, reserved, helpers);
            }
        }
        BindingPattern::ObjectPattern(pattern) => {
            helpers.object = true;
            if pattern.rest.is_some() && pattern.properties.iter().any(|property| property.computed)
            {
                helpers.property_key = true;
            }
            reserve("_obj", reserved);
            for property in &pattern.properties {
                if property.computed {
                    reserve("_key", reserved);
                }
                plan_binding_names(&property.value, reserved, helpers);
            }
            if let Some(rest) = &pattern.rest {
                if pattern.properties.is_empty() {
                    helpers.copy = true;
                } else {
                    helpers.rest = true;
                }
                plan_binding_names(&rest.argument, reserved, helpers);
            }
        }
    }
}

fn plan_assignment_names(
    target: &AssignmentTarget<'_>,
    reserved: &mut impl NameReservations,
    helpers: &mut HelperUsage,
) {
    match target {
        AssignmentTarget::ArrayAssignmentTarget(pattern) => {
            helpers.iter |= pattern.rest.is_none();
            helpers.all |= pattern.rest.is_some();
            reserve("_arr", reserved);
            for element in pattern.elements.iter().flatten() {
                plan_assignment_maybe_names(element, reserved, helpers);
            }
            if let Some(rest) = &pattern.rest {
                plan_assignment_names(&rest.target, reserved, helpers);
            }
        }
        AssignmentTarget::ObjectAssignmentTarget(pattern) => {
            helpers.object = true;
            if pattern.rest.is_some()
                && pattern.properties.iter().any(|property| {
                    matches!(property, AssignmentTargetProperty::AssignmentTargetPropertyProperty(property) if property.computed)
                })
            {
                helpers.property_key = true;
            }
            reserve("_obj", reserved);
            for property in &pattern.properties {
                match property {
                    AssignmentTargetProperty::AssignmentTargetPropertyIdentifier(property) => {
                        if property.init.is_some() {
                            reserve("_value", reserved);
                        }
                    }
                    AssignmentTargetProperty::AssignmentTargetPropertyProperty(property) => {
                        if property.computed {
                            reserve("_key", reserved);
                        }
                        plan_assignment_maybe_names(&property.binding, reserved, helpers);
                    }
                }
            }
            if let Some(rest) = &pattern.rest {
                if pattern.properties.is_empty() {
                    helpers.copy = true;
                } else {
                    helpers.rest = true;
                }
                plan_assignment_names(&rest.target, reserved, helpers);
            }
        }
        _ => {}
    }
}

fn plan_assignment_maybe_names(
    target: &AssignmentTargetMaybeDefault<'_>,
    reserved: &mut impl NameReservations,
    helpers: &mut HelperUsage,
) {
    match target {
        AssignmentTargetMaybeDefault::AssignmentTargetWithDefault(default) => {
            reserve("_value", reserved);
            plan_assignment_names(&default.binding, reserved, helpers);
        }
        target => plan_assignment_names(target.to_assignment_target(), reserved, helpers),
    }
}

pub(super) fn binding_has_object_rest(pattern: &BindingPattern<'_>) -> bool {
    match pattern {
        BindingPattern::ObjectPattern(pattern) => {
            pattern.rest.is_some()
                || pattern
                    .properties
                    .iter()
                    .any(|property| binding_has_object_rest(&property.value))
        }
        BindingPattern::ArrayPattern(pattern) => {
            pattern
                .elements
                .iter()
                .flatten()
                .any(binding_has_object_rest)
                || pattern
                    .rest
                    .as_ref()
                    .is_some_and(|rest| binding_has_object_rest(&rest.argument))
        }
        BindingPattern::AssignmentPattern(pattern) => binding_has_object_rest(&pattern.left),
        BindingPattern::BindingIdentifier(_) => false,
    }
}

fn assignment_has_object_rest(target: &oxc_ast::ast::AssignmentTarget<'_>) -> bool {
    use oxc_ast::ast::{AssignmentTarget, AssignmentTargetProperty};
    match target {
        AssignmentTarget::ObjectAssignmentTarget(pattern) => {
            pattern.rest.is_some()
                || pattern.properties.iter().any(|property| match property {
                    AssignmentTargetProperty::AssignmentTargetPropertyIdentifier(_) => false,
                    AssignmentTargetProperty::AssignmentTargetPropertyProperty(property) => {
                        assignment_maybe_has_object_rest(&property.binding)
                    }
                })
        }
        AssignmentTarget::ArrayAssignmentTarget(pattern) => {
            pattern
                .elements
                .iter()
                .flatten()
                .any(assignment_maybe_has_object_rest)
                || pattern
                    .rest
                    .as_ref()
                    .is_some_and(|rest| assignment_has_object_rest(&rest.target))
        }
        _ => false,
    }
}

fn assignment_maybe_has_object_rest(
    target: &oxc_ast::ast::AssignmentTargetMaybeDefault<'_>,
) -> bool {
    use oxc_ast::ast::AssignmentTargetMaybeDefault;
    match target {
        AssignmentTargetMaybeDefault::AssignmentTargetWithDefault(default) => {
            assignment_has_object_rest(&default.binding)
        }
        _ => assignment_has_object_rest(target.to_assignment_target()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use oxc_codegen::Codegen;
    use oxc_semantic::SemanticBuilder;

    #[test]
    fn live_and_indexed_planners_agree_without_node_cells() {
        for src in [
            "let {a,b:[c]}=items;try{}catch({a}){sink(a)}",
            "var a; const f=x=>({a}=x); class C{static {({a}=obj)}}",
            "let a,rest; function f(x=({a,...rest}=source)){for({a} of items) sink(a)}",
            "let _ref,_obj; export const {a,...rest}=source; const f=()=>({a,...rest}=value)",
            "function f(){for(let [a] of xs) {try{use(a)}catch([e]){sink(e)}}}",
        ] {
            for (only, loose) in [(false, false), (true, false), (true, true)] {
                let lower = |indexed| {
                    let allocator = Allocator::default();
                    let mut parsed = Parser::new(&allocator, src, SourceType::mjs()).parse();
                    assert!(parsed.diagnostics.is_empty());
                    let plan = if indexed {
                        let built = SemanticBuilder::new()
                            .with_build_nodes(true)
                            .build(&parsed.program);
                        prepare_ast(&built.semantic, true, only, loose).unwrap()
                    } else {
                        prepare_live(
                            &parsed.program,
                            None,
                            std::iter::empty(),
                            LiveOptions {
                                inline: true,
                                only_rest: only,
                                loose,
                                check_loops: false,
                            },
                            None,
                        )
                        .unwrap()
                        .0
                    };
                    let (changed, requests) =
                        run_ast(&allocator, &mut parsed.program, plan).unwrap();
                    (
                        changed,
                        Codegen::new().build(&parsed.program).code,
                        requests
                            .scope_names()
                            .map(str::to_owned)
                            .collect::<Vec<_>>(),
                    )
                };
                assert_eq!(lower(true), lower(false), "{src}");
            }
        }
    }

    #[test]
    fn assignment_catch_and_loop_plans_distinguish_shared_source_anchors() {
        struct SharedAnchors;
        impl<'a> VisitMut<'a> for SharedAnchors {
            fn visit_span(&mut self, span: &mut Span) {
                *span = Span::default();
            }
        }
        for (source, expected) in [
            (
                "var a,b; ({a}=first); ({b}=second);",
                ["a = _obj.a", "b = _obj"],
            ),
            (
                "try {} catch ({a}) { use(a); } try {} catch ({b}) { use(b); }",
                ["a = _obj.a", "b = _obj"],
            ),
            (
                "var a,b; for ({a} in first) use(a); for ({b} of second) use(b);",
                ["a = _obj.a", "b = _obj"],
            ),
        ] {
            let allocator = Allocator::default();
            let mut parsed = Parser::new(&allocator, source, SourceType::default()).parse();
            SharedAnchors.visit_program(&mut parsed.program);
            let semantic = SemanticBuilder::new()
                .with_build_nodes(true)
                .build(&parsed.program);
            assert!(semantic.diagnostics.is_empty());
            let plan = prepare_ast(&semantic.semantic, true, false, false).unwrap();
            assert_eq!(
                plan.assignments.len() + plan.catches.len() + plan.loop_assignments.len(),
                2,
                "{source}"
            );
            drop(semantic);
            assert!(run_ast(&allocator, &mut parsed.program, plan).unwrap().0);
            let code = Codegen::new().build(&parsed.program).code;
            for expected in expected {
                assert!(code.contains(expected), "{code}");
            }
            assert!(!code.contains("{ a }"), "{code}");
            assert!(!code.contains("{ b }"), "{code}");
        }
    }

    #[test]
    fn flat_array_declarator_mutates_in_place() {
        let source = "let [first, second] = input;";
        let allocator = Allocator::default();
        let parsed = Parser::new(&allocator, source, SourceType::default()).parse();
        let mut program = parsed.program;
        let semantic = SemanticBuilder::new()
            .with_build_nodes(true)
            .build(&program);
        let plan = prepare_ast(&semantic.semantic, false, false, false).unwrap();
        assert_eq!(plan.declarations.len(), 1);
        let (changed, requests) = run_ast(&allocator, &mut program, plan).unwrap();
        assert!(changed);
        let runtime_policy =
            crate::preflight::helpers::RuntimeHelperPolicy::parse(Some("7.29.7")).unwrap();
        let emitted = requests
            .emit(
                Default::default(),
                &mut Default::default(),
                crate::preflight::helpers::EmissionOptions {
                    policy: Some(&runtime_policy),
                    ..Default::default()
                },
            )
            .unwrap();
        assert!(emitted.names.contains("slicedToArray"));
        assert!(
            emitted
                .fragments
                .concat()
                .contains("require(\"@babel/runtime/helpers/slicedToArray\")")
        );
        let code = Codegen::new().build(&program).code;
        assert!(code.contains("let _arr = _toArray(input"));
        assert!(code.contains("first = _arr[0]"));
        assert!(code.contains("second = _arr[1]"));
        assert!(!code.contains("[first, second]"));
    }

    #[test]
    fn flat_object_declarator_mutates_in_place() {
        let source = "const { value } = input;";
        let allocator = Allocator::default();
        let parsed = Parser::new(&allocator, source, SourceType::default()).parse();
        let mut program = parsed.program;
        let semantic = SemanticBuilder::new()
            .with_build_nodes(true)
            .build(&program);
        let plan = prepare_ast(&semantic.semantic, false, false, false).unwrap();
        let (changed, _) = run_ast(&allocator, &mut program, plan).unwrap();
        assert!(changed);
        let code = Codegen::new().build(&program).code;
        assert!(code.contains("objectDestructuringEmpty"));
        assert!(code.contains("value = _obj.value"));
        assert!(!code.contains("{ value } = input"));
    }

    #[test]
    fn focused_object_rest_requests_the_loose_helper() {
        let source = "var { value, ...rest } = input;";
        let allocator = Allocator::default();
        let parsed = Parser::new(&allocator, source, SourceType::default()).parse();
        let mut program = parsed.program;
        let semantic = SemanticBuilder::new()
            .with_build_nodes(true)
            .build(&program);
        let plan = prepare_ast(&semantic.semantic, false, true, true).unwrap();
        let (changed, requests) = run_ast(&allocator, &mut program, plan).unwrap();
        assert!(changed);
        let runtime_policy =
            crate::preflight::helpers::RuntimeHelperPolicy::parse(Some("7.29.7")).unwrap();
        let emitted = requests
            .emit(
                Default::default(),
                &mut Default::default(),
                crate::preflight::helpers::EmissionOptions {
                    policy: Some(&runtime_policy),
                    ..Default::default()
                },
            )
            .unwrap();
        assert!(emitted.names.contains("objectWithoutPropertiesLoose"));
        assert!(!emitted.names.contains("objectWithoutProperties"));
        assert!(
            emitted
                .fragments
                .concat()
                .contains("require(\"@babel/runtime/helpers/objectWithoutPropertiesLoose\")")
        );
    }

    #[test]
    fn catch_binding_mutates_in_place() {
        let source = "try { work() } catch ({ message }) { use(message) }";
        let allocator = Allocator::default();
        let parsed = Parser::new(&allocator, source, SourceType::default()).parse();
        let mut program = parsed.program;
        let semantic = SemanticBuilder::new()
            .with_build_nodes(true)
            .build(&program);
        let plan = prepare_ast(&semantic.semantic, false, false, false).unwrap();
        let (changed, _) = run_ast(&allocator, &mut program, plan).unwrap();
        assert!(changed);
        let code = Codegen::new().build(&program).code;
        assert!(code.contains("catch (_caught)"));
        assert!(code.contains("message = _obj.message"));
        assert!(!code.contains("catch ({"));
    }

    #[test]
    fn assignment_pattern_mutates_in_place() {
        let source = "var first, rest; var result = ([first, ...rest] = input);";
        let allocator = Allocator::default();
        let parsed = Parser::new(&allocator, source, SourceType::default()).parse();
        let mut program = parsed.program;
        let semantic = SemanticBuilder::new()
            .with_build_nodes(true)
            .build(&program);
        let plan = prepare_ast(&semantic.semantic, false, false, false).unwrap();
        let (changed, _) = run_ast(&allocator, &mut program, plan).unwrap();
        assert!(changed);
        let code = Codegen::new().build(&program).code;
        assert!(code.contains("first = _arr[0]"));
        assert!(code.contains("rest = _arr.slice(1)"));
        assert!(!code.contains("[first, ...rest] ="));
    }

    #[test]
    fn reservation_planning_allocates_only_generated_names() {
        let source = (0..128)
            .map(|index| format!("const [a{index}, b{index}] = values{index};"))
            .collect::<String>();
        let allocator = Allocator::default();
        let parsed = Parser::new(&allocator, &source, SourceType::default()).parse();
        let semantic = oxc_semantic::SemanticBuilder::new()
            .with_build_nodes(true)
            .build(&parsed.program);
        let plan = prepare_ast(&semantic.semantic, true, false, false).unwrap();
        assert_eq!(plan.declarations.len(), 128);
    }

    #[test]
    fn generated_bindings_and_block_parents_match_reanalysis() {
        for source in [
            "const {a,b:c}=input; sink(a,c)",
            "const [first,,third,...rest]=input; sink(first,third,rest)",
            "var {...copy}=input; use(copy)",
            "const {'a':a,1:b,...rest}=o;use(a,b,rest)",
            "for(var [first,...rest] of input){use(first,rest)}",
            "for (let {x} of xs) { use(x) }",
            "for (const [x,...rest] of xs) { save(()=>[x,rest]); }",
            "for (let {x} of items) { for(const {y} of x){save(()=>[x,y]);} }",
            "for (let {x} in obj) { let x=1; use(x); }",
            "function f(source){ let _obj; { var {x}=source; const {y}=source; sink(x,y,_obj); } }",
            "for (var {item} of items) { let local=item; sink(local); }",
            "function f(o){for(var {x} in o){use(x)}}",
            "var {a}=o; function f(){const {a}=p; return ()=>a} sink(a)",
            "const {a}=source, [b,,...c]=a; sink(a,b,c)",
            "function f(items){ for(var {x} of items){ for(var [y] of x){save(()=>[x,y])} } }",
            "try { run() } catch(e) { const {x}=e; sink(x) }",
            "function f(a){const [x]=arguments;return [x,a,new.target]}",
            "import {data} from 'm'; const {x}=data; export {x}",
        ] {
            let allocator = Allocator::default();
            let mut parsed = Parser::new(&allocator, source, SourceType::mjs()).parse();
            let built = SemanticBuilder::new()
                .with_build_nodes(true)
                .build(&parsed.program);
            let plan = prepare_ast(&built.semantic, false, false, false).unwrap();
            let mut graph = built.semantic.into_scoping();
            let (_, _, effect) =
                run_with_graph(&allocator, &mut parsed.program, plan, Some(&mut graph)).unwrap();
            assert_eq!(effect, Effect::Updated, "{source}");
            let actual = edit::snapshot(&parsed.program, &graph);
            let printed = Codegen::new().build(&parsed.program).code;
            let fresh = Parser::new(&allocator, &printed, SourceType::mjs()).parse();
            assert!(fresh.diagnostics.is_empty(), "{printed}");
            let rebuilt = SemanticBuilder::new().build(&fresh.program);
            assert_eq!(
                actual,
                edit::snapshot(&fresh.program, rebuilt.semantic.scoping()),
                "{printed}"
            );
        }
    }

    #[test]
    fn unsupported_patterns_reject_the_whole_graph_edit() {
        for source in [
            "for (let {x} of x) { use(x) }",
            "for (let {x} of make(()=>x)) { use(x) }",
            "for (var {x} of xs) use(x)",
            "const {a}=o,{b=1}=p;",
            "var {[key]:x}=o;",
            "const [[a]]=matrix;",
            "let [a,b=f()]=array;",
            "var {x}=o;eval('x');",
        ] {
            let allocator = Allocator::default();
            let mut parsed = Parser::new(&allocator, source, SourceType::mjs()).parse();
            let built = SemanticBuilder::new()
                .with_build_nodes(true)
                .build(&parsed.program);
            let plan = prepare_ast(&built.semantic, false, false, false).unwrap();
            let mut graph = built.semantic.into_scoping();
            let count = graph.symbols_len();
            let (_, _, effect) =
                run_with_graph(&allocator, &mut parsed.program, plan, Some(&mut graph)).unwrap();
            assert_eq!(effect, Effect::Invalidated, "{source}");
            assert_eq!(graph.symbols_len(), count);
        }
    }
}
