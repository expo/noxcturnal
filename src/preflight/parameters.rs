use super::reserve_generated_name as reserve_name;

use super::arguments::{ArrowNames, CallForwarders};
use oxc_ast::builder::GetAstBuilder;

use oxc_allocator::{Allocator, Box as ArenaBox, CloneIn, TakeIn, Vec as ArenaVec};
use oxc_ast::{
    AstKind,
    ast::{
        Argument, ArrowFunctionExpression, BindingIdentifier, BindingPattern, Class, Directive,
        Expression, FormalParameter, FormalParameterKind, FormalParameterRest, FormalParameters,
        Function, FunctionBody, FunctionType, NumberBase, Program, Statement, TSThisParameter,
        TSTypeAnnotation, TSTypeParameterDeclaration, TSTypeParameterInstantiation,
        VariableDeclarationKind,
    },
    builder::AstBuilder,
};
use oxc_ast_visit::{Visit, VisitMut, walk_mut};
use oxc_parser::Parser;
use oxc_semantic::{NodeId, Semantic};
use oxc_span::SourceType;
use oxc_span::{GetSpan, Span};
use oxc_syntax::operator::{
    AssignmentOperator, BinaryOperator, LogicalOperator, UnaryOperator, UpdateOperator,
};
use rustc_hash::{FxHashMap, FxHashSet};

pub(super) struct AstPlan {
    pub(super) forward_names: ArrowNames,
    pub(super) rest_helper: Option<String>,
    pub(super) tdz_helper: Option<String>,
    guards: ParameterGuards,
    functions: FxHashMap<NodeId, AstFunctionPlan>,
    arrows: FxHashMap<NodeId, AstArrowPlan>,
    hoists: FxHashMap<NodeId, Vec<CaptureAliases>>,
}

impl AstPlan {
    // A flat, counted parameter moves to a let in the very same function
    // scope. Its reads keep their identities. Only the new formal and the
    // generated read require new graph entries.
    pub(super) fn editable(&self, semantic: &Semantic<'_>) -> bool {
        let graph = semantic.scoping();
        self.arrows.is_empty()
            && self.hoists.is_empty()
            && self.tdz_helper.is_none()
            && !semantic.has_with_statement()
            && !graph.root_scope_flags().contains_direct_eval()
            && !semantic.source_type().is_typescript()
            && self.functions.iter().all(|(&id, plan)| {
                let AstKind::Function(f) = semantic.nodes().kind(id) else {
                    return false;
                };
                !plan.wrapper
                    && plan.rest_names.is_none()
                    && plan.inputs.len() == f.params.items.len()
                    && plan.inputs.iter().all(|input| input.snapshot.is_none())
                    && f.params.items.iter().all(|p| {
                        p.initializer.is_none()
                            && (p.pattern.is_binding_identifier()
                                || super::destructuring::flat_binding(&p.pattern))
                            && p.pattern.get_binding_identifiers().iter().all(|binding| {
                                binding.symbol_id.get().is_some_and(|symbol| {
                                    graph.symbol_redeclarations(symbol).is_empty()
                                        && graph.symbol_flags(symbol)
                                            == oxc_semantic::SymbolFlags::FunctionScopedVariable
                                        && Some(graph.symbol_scope_id(symbol)) == f.scope_id.get()
                                })
                            })
                    })
            })
    }
    pub(super) fn is_empty(&self) -> bool {
        self.functions.is_empty() && self.arrows.is_empty() && self.hoists.is_empty()
    }
}

struct ParameterInput {
    formal: String,
    snapshot: Option<String>,
}

struct AstFunctionPlan {
    inputs: Vec<ParameterInput>,
    anchor: Span,
    wrapper: bool,
    wrapper_arguments: Vec<String>,
    captures: CaptureAliases,
    rest_names: Option<RestNames>,
}

struct AstArrowPlan {
    anchor: Span,
    boundary: usize,
    inputs: Vec<ParameterInput>,
    wrapper: bool,
    wrapper_arguments: Vec<String>,
    rest_names: Option<RestNames>,
    captures: CaptureAliases,
    capture_in_place: bool,
    retain_arrow: bool,
    call_args: Option<String>,
}

struct RestNames {
    can_share: bool,
    length: String,
    key: String,
    array: Option<String>,
}

#[derive(Clone, Default)]
struct CaptureAliases {
    this_name: Option<String>,
    deferred_this: bool,
    arguments_name: Option<String>,
    new_target_name: Option<String>,
    this_nodes: FxHashSet<NodeId>,
    arguments_nodes: FxHashSet<NodeId>,
    new_target_nodes: FxHashSet<NodeId>,
}

impl CaptureAliases {
    fn is_empty(&self) -> bool {
        self.this_name.is_none() && self.arguments_name.is_none() && self.new_target_name.is_none()
    }
}

pub(super) fn prepare_ast(source: &str, semantic: &Semantic<'_>) -> Result<AstPlan, &'static str> {
    prepare_selected(source, semantic, false, false)
}

pub(super) fn prepare_object_rest(
    source: &str,
    semantic: &Semantic<'_>,
    object_rest_loose: bool,
) -> Result<AstPlan, &'static str> {
    prepare_selected(source, semantic, true, object_rest_loose)
}

fn prepare_selected(
    source: &str,
    semantic: &Semantic<'_>,
    only_object_rest: bool,
    object_rest_loose: bool,
) -> Result<AstPlan, &'static str> {
    if !semantic.nodes().iter().any(|node| match node.kind() {
        AstKind::Function(function) => {
            function.body.is_some()
                && non_simple(&function.params).is_some()
                && (!only_object_rest || parameters_have_object_rest(&function.params))
        }
        AstKind::ArrowFunctionExpression(arrow) => {
            non_simple(&arrow.params).is_some()
                && (!only_object_rest || parameters_have_object_rest(&arrow.params))
        }
        _ => false,
    }) {
        return Ok(AstPlan {
            forward_names: ArrowNames::default(),
            rest_helper: None,
            tdz_helper: None,
            guards: ParameterGuards::default(),
            functions: FxHashMap::default(),
            arrows: FxHashMap::default(),
            hoists: FxHashMap::default(),
        });
    }
    let scoping = semantic.scoping();
    let mut functions: FxHashMap<NodeId, AstFunctionPlan> = FxHashMap::default();
    let mut arrows: FxHashMap<NodeId, AstArrowPlan> = FxHashMap::default();
    let mut hoists: FxHashMap<NodeId, Vec<CaptureAliases>> = FxHashMap::default();
    let mut reserved = super::reserved_names(scoping);
    let mut guards = ParameterGuards::default();
    let mut planning_nodes = Vec::new();
    let mut needs_lexical_facts = false;
    for (node_id, node) in semantic.nodes().iter_enumerated() {
        match node.kind() {
            AstKind::Function(function)
                if function.body.is_some()
                    && non_simple(&function.params).is_some()
                    && (!only_object_rest || parameters_have_object_rest(&function.params)) =>
            {
                planning_nodes.push(node_id);
                needs_lexical_facts |= function.generator;
            }
            AstKind::ArrowFunctionExpression(arrow)
                if non_simple(&arrow.params).is_some()
                    && (!only_object_rest || parameters_have_object_rest(&arrow.params)) =>
            {
                needs_lexical_facts = true;
            }
            _ => {}
        }
        if needs_lexical_facts {
            break;
        }
    }
    // Only lowered arrows and generator wrappers consume capture facts. Ordinary
    // functions need their parameter/body binding analysis, but no capture walk.
    let (arrow_facts, function_facts, planning_nodes) = if needs_lexical_facts {
        collect_lexical_facts_selected(semantic, only_object_rest)
    } else {
        (FxHashMap::default(), FxHashMap::default(), planning_nodes)
    };
    // A failed indexed write throws in strict code and is silent in sloppy
    // code. Only move the loop to the top level when the modes agree.
    let can_share_rest = |scope| {
        scoping.scope_flags(scope).is_strict_mode() == scoping.root_scope_flags().is_strict_mode()
            && !super::in_with_scope(semantic, scope)
    };
    // Plan functions and arrows in one traversal, sharing one collision set for
    // every generated capture and rest binding.
    for node_id in planning_nodes {
        match semantic.nodes().kind(node_id) {
            AstKind::Function(function) => {
                let Some(body) = &function.body else {
                    continue;
                };
                if !ast_eligible(source, function, body)
                    || (only_object_rest && !parameters_have_object_rest(&function.params))
                {
                    continue;
                }
                let is_accessor = function
                    .scope_id
                    .get()
                    .is_some_and(|scope_id| scoping.scope_flags(scope_id).is_set_accessor());
                let references = ParameterReferenceCollector::collect(
                    &function.params,
                    semantic,
                    &mut guards,
                    &mut reserved,
                );
                let (wrapper, wrapper_arguments) =
                    body_scope_wrapper_plan(&references, body, &function.params);
                // Oxc can lower a single flat rest parameter without moving
                // initializers across parameter/body environments. Keep scope
                // collisions, eval, generators, and ordered parameter lists here.
                if only_object_rest
                    && !object_rest_loose
                    && !wrapper
                    && !function.generator
                    && function.params.rest.is_none()
                    && function.params.items.len() == 1
                    && !guards
                        .bindings
                        .contains_key(&function.params.items[0].node_id.get())
                    && !binds_arguments(&function.params)
                    && !reserved.contains("eval")
                    && super::destructuring::is_simple_object_rest(
                        &function.params.items[0].pattern,
                    )
                {
                    continue;
                }
                let wrapper = wrapper || function.generator;
                let captures = if wrapper && function.generator {
                    plan_function_capture(&function_facts[&node_id], &mut reserved)
                } else {
                    CaptureAliases::default()
                };
                let rest_names = function.params.rest.as_ref().map(|rest| {
                    let array =
                        (!matches!(&rest.rest.argument, BindingPattern::BindingIdentifier(_)))
                            .then(|| reserve_name("_args", &mut reserved));
                    RestNames {
                        can_share: function.scope_id.get().is_some_and(can_share_rest),
                        length: reserve_name("_len", &mut reserved),
                        key: reserve_name("_key", &mut reserved),
                        array,
                    }
                });
                // Setters must retain exactly one formal parameter after lowering.
                let input_count = if is_accessor {
                    1
                } else {
                    function_length(&function.params)
                };
                // A simple signature can alias arguments in sloppy code. Save later
                // inputs before a pattern can write through that alias.
                let inputs = (0..input_count)
                    .map(|index| ParameterInput {
                        formal: reserve_name("_arg", &mut reserved),
                        snapshot: (index >= references.snapshot_from)
                            .then(|| reserve_name("_input", &mut reserved)),
                    })
                    .collect();
                functions.insert(
                    node_id,
                    AstFunctionPlan {
                        inputs,
                        anchor: body.span,
                        wrapper,
                        wrapper_arguments,
                        captures,
                        rest_names,
                    },
                );
            }
            AstKind::ArrowFunctionExpression(arrow) => {
                if non_simple(&arrow.params).is_none()
                    || (only_object_rest && !parameters_have_object_rest(&arrow.params))
                {
                    continue;
                }
                let facts = &arrow_facts[&node_id];
                // An arrow containing lexical `super` cannot become an ordinary
                // function. Retain the arrow while moving its parameter work into
                // the body; this also preserves lexical `this` and `new.target`.
                let retain_arrow = facts.has_super;
                // Only a default or rest needs the actual call arguments. Patterns
                // before that boundary already receive their own named inputs.
                let length = function_length(&arrow.params);
                let call_args = (retain_arrow
                    && (arrow.params.rest.is_some() || length < arrow.params.items.len()))
                .then(|| reserve_name("_callArgs", &mut reserved));
                let capture = if retain_arrow {
                    ArrowCapturePlan {
                        aliases: CaptureAliases::default(),
                        hoist: None,
                        in_place: false,
                    }
                } else {
                    plan_arrow_capture(facts, &mut reserved)
                };
                let boundary = non_simple(&arrow.params).expect("non-simple arrow");
                let references = ParameterReferenceCollector::collect(
                    &arrow.params,
                    semantic,
                    &mut guards,
                    &mut reserved,
                );
                let (wrapper, wrapper_arguments) = arrow.body.as_function_body().map_or_else(
                    || (false, Vec::new()),
                    |body| body_scope_wrapper_plan(&references, body, &arrow.params),
                );
                let rest_names = arrow.params.rest.as_ref().map(|rest| {
                    let array =
                        (!matches!(&rest.rest.argument, BindingPattern::BindingIdentifier(_)))
                            .then(|| reserve_name("_args", &mut reserved));
                    RestNames {
                        can_share: arrow.scope_id.get().is_some_and(can_share_rest),
                        length: reserve_name("_len", &mut reserved),
                        key: reserve_name("_key", &mut reserved),
                        array,
                    }
                });
                if let Some(insertion) = capture.hoist {
                    hoists
                        .entry(insertion)
                        .or_default()
                        .push(capture.aliases.clone());
                }
                arrows.insert(
                    node_id,
                    AstArrowPlan {
                        anchor: arrow.span,
                        boundary,
                        // Arrows retain the simple prefix as real formals.
                        inputs: (boundary..length)
                            .map(|_| ParameterInput {
                                formal: reserve_name("_arg", &mut reserved),
                                snapshot: None,
                            })
                            .collect(),
                        wrapper,
                        wrapper_arguments,
                        rest_names,
                        captures: capture.aliases,
                        capture_in_place: capture.in_place,
                        retain_arrow,
                        call_args,
                    },
                );
            }
            _ => {}
        }
    }
    let rest_count = functions
        .values()
        .filter_map(|p| p.rest_names.as_ref())
        .chain(arrows.values().filter_map(|p| p.rest_names.as_ref()))
        .filter(|rest| rest.can_share)
        .count();
    let rest_helper = (rest_count >= 10).then(|| reserve_name("_restArgs", &mut reserved));
    let forward_names = ArrowNames::prepare(
        semantic,
        arrows
            .iter()
            .filter_map(|(&id, plan)| plan.call_args.is_some().then_some(id)),
        &mut reserved,
    );
    Ok(AstPlan {
        forward_names,
        tdz_helper: (!guards.bindings.is_empty())
            .then(|| reserve_name("_parameterValue", &mut reserved)),
        guards,
        rest_helper,
        functions,
        arrows,
        hoists,
    })
}

#[cfg(test)]
fn run_ast<'a>(
    allocator: &'a Allocator,
    program: &mut Program<'a>,
    plan: AstPlan,
) -> Result<bool, &'static str> {
    run_with_graph(allocator, program, plan, None)
}

pub(super) fn run_with_graph<'a>(
    allocator: &'a Allocator,
    program: &mut Program<'a>,
    plan: AstPlan,
    graph: Option<&mut oxc_semantic::Scoping>,
) -> Result<bool, &'static str> {
    let mut pass = OrdinaryParameterLowerer {
        graph,
        forward_names: plan.forward_names,
        forwarders: CallForwarders::default(),
        rest_helper: plan.rest_helper,
        guards: plan.guards,
        tdz_helper: plan.tdz_helper,
        allocator,
        functions: plan.functions,
        arrows: plan.arrows,
        hoists: plan.hoists,
        changed: false,
        error: None,
    };
    pass.visit_program(program);
    pass.forward_names.capture_field_keys(allocator, program);
    match pass.error {
        Some(error) => Err(error),
        None => Ok(pass.changed),
    }
}

struct OrdinaryParameterLowerer<'a, 'g> {
    graph: Option<&'g mut oxc_semantic::Scoping>,
    forwarders: CallForwarders<'a>,
    forward_names: ArrowNames,
    guards: ParameterGuards,
    tdz_helper: Option<String>,
    rest_helper: Option<String>,
    allocator: &'a Allocator,
    functions: FxHashMap<NodeId, AstFunctionPlan>,
    arrows: FxHashMap<NodeId, AstArrowPlan>,
    hoists: FxHashMap<NodeId, Vec<CaptureAliases>>,
    changed: bool,
    error: Option<&'static str>,
}

impl<'a> OrdinaryParameterLowerer<'a, '_> {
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

    fn number(&self, span: Span, value: usize) -> Expression<'a> {
        oxc_ast::ast::Expression::new_numeric_literal(
            span,
            value as f64,
            None,
            NumberBase::Decimal,
            self.ast().builder(),
        )
    }

    fn arguments_at(&self, args: &str, span: Span, index: Expression<'a>) -> Expression<'a> {
        Expression::from(
            oxc_ast::ast::MemberExpression::new_computed_member_expression(
                span,
                self.id(span, args),
                index,
                false,
                self.ast().builder(),
            ),
        )
    }

    fn arguments_length(&self, args: &str, span: Span) -> Expression<'a> {
        let ast = self.ast();
        Expression::from(
            oxc_ast::ast::MemberExpression::new_static_member_expression(
                span,
                self.id(span, args),
                oxc_ast::ast::IdentifierName::new(span, "length", ast.builder()),
                false,
                ast.builder(),
            ),
        )
    }

    fn undefined(&self, span: Span) -> Expression<'a> {
        super::void_zero(&self.ast(), span)
    }

    fn parameter_value(
        &self,
        args: &str,
        input: Option<&ParameterInput>,
        initializer: Option<Expression<'a>>,
        index: usize,
        anchor: Span,
    ) -> Expression<'a> {
        let ast = self.ast();
        let (argument, present) = if let Some(input) = input {
            (
                self.id(anchor, input.snapshot.as_deref().unwrap_or(&input.formal)),
                None,
            )
        } else {
            let present = oxc_ast::ast::Expression::new_binary_expression(
                anchor,
                self.arguments_length(args, anchor),
                BinaryOperator::GreaterThan,
                self.number(anchor, index),
                ast.builder(),
            );
            (
                self.arguments_at(args, anchor, self.number(anchor, index)),
                Some(present),
            )
        };
        if let Some(initializer) = initializer {
            let defined = oxc_ast::ast::Expression::new_binary_expression(
                anchor,
                argument.clone_in(self.allocator),
                BinaryOperator::StrictInequality,
                self.undefined(anchor),
                ast.builder(),
            );
            let test = if let Some(present) = present {
                Expression::new_logical_expression(
                    anchor,
                    present,
                    LogicalOperator::And,
                    defined,
                    ast.builder(),
                )
            } else {
                // A setter retains its one formal even with a top-level default.
                defined
            };
            oxc_ast::ast::Expression::new_conditional_expression(
                anchor,
                test,
                argument,
                initializer,
                ast.builder(),
            )
        } else if let Some(present) = present {
            Expression::new_conditional_expression(
                anchor,
                present,
                argument,
                self.undefined(anchor),
                ast.builder(),
            )
        } else {
            argument
        }
    }

    fn parameter_statement(
        &self,
        kind: VariableDeclarationKind,
        pattern: BindingPattern<'a>,
        value: Expression<'a>,
        anchor: Span,
    ) -> Statement<'a> {
        let ast = self.ast();
        let declarator = oxc_ast::ast::VariableDeclarator::new(
            anchor,
            pattern,
            None::<ArenaBox<'a, TSTypeAnnotation<'a>>>,
            Some(value),
            false,
            ast.builder(),
        );
        let mut declarations = ArenaVec::new_in(&ast);
        declarations.push(declarator);
        Statement::VariableDeclaration(oxc_ast::ast::VariableDeclaration::boxed(
            anchor,
            kind,
            declarations,
            false,
            ast.builder(),
        ))
    }

    fn rest_statement(
        &self,
        args: &str,
        rest: FormalParameterRest<'a>,
        index: usize,
        names: RestNames,
        anchor: Span,
    ) -> ArenaVec<'a, Statement<'a>> {
        let ast = self.ast();
        let RestNames {
            can_share,
            length: length_name,
            key: key_name,
            array: array_name,
        } = names;
        let kind = self.guards.kind(rest.node_id.get());
        let rest_pattern = rest.rest.argument;

        let target_name = match (&rest_pattern, array_name.as_ref()) {
            (BindingPattern::BindingIdentifier(identifier), None) => identifier.name.to_string(),
            (_, Some(name)) => name.clone(),
            _ => unreachable!("rest planning reserves a temporary for binding patterns"),
        };
        if can_share && let Some(helper) = &self.rest_helper {
            let call = Expression::new_call_expression(
                anchor,
                self.id(anchor, helper),
                None::<ArenaBox<'a, TSTypeParameterInstantiation<'a>>>,
                ArenaVec::from_array_in(
                    [
                        Argument::from(self.id(anchor, args)),
                        Argument::from(self.number(anchor, index)),
                    ],
                    &ast,
                ),
                false,
                ast.builder(),
            );
            let kind = if rest_pattern.is_binding_identifier() {
                VariableDeclarationKind::Var
            } else {
                kind
            };
            let declaration = oxc_ast::ast::VariableDeclarator::new(
                anchor,
                rest_pattern,
                None::<ArenaBox<'a, TSTypeAnnotation<'a>>>,
                Some(call),
                false,
                ast.builder(),
            );
            return ArenaVec::from_array_in(
                [Statement::VariableDeclaration(
                    oxc_ast::ast::VariableDeclaration::boxed(
                        anchor,
                        kind,
                        ArenaVec::from_array_in([declaration], &ast),
                        false,
                        ast.builder(),
                    ),
                )],
                &ast,
            );
        }
        let length = self.id(anchor, &length_name);
        let key = self.id(anchor, &key_name);
        // Rest arrays are created from the current realm's intrinsic Array,
        // independent of any lexical or global binding named `Array`. An array
        // literal preserves that behavior; `new Array(...)` does not.
        let array = oxc_ast::ast::Expression::new_array_expression(
            anchor,
            ArenaVec::new_in(&ast),
            ast.builder(),
        );
        let mut declarations = ArenaVec::new_in(&ast);
        declarations.push(oxc_ast::ast::VariableDeclarator::new(
            anchor,
            oxc_ast::ast::BindingPattern::new_binding_identifier(
                anchor,
                self.allocator.alloc_str(&length_name),
                ast.builder(),
            ),
            None::<ArenaBox<'a, TSTypeAnnotation<'a>>>,
            Some(self.arguments_length(args, anchor)),
            false,
            ast.builder(),
        ));
        declarations.push(oxc_ast::ast::VariableDeclarator::new(
            anchor,
            oxc_ast::ast::BindingPattern::new_binding_identifier(
                anchor,
                self.allocator.alloc_str(&target_name),
                ast.builder(),
            ),
            None::<ArenaBox<'a, TSTypeAnnotation<'a>>>,
            Some(array),
            false,
            ast.builder(),
        ));
        declarations.push(oxc_ast::ast::VariableDeclarator::new(
            anchor,
            oxc_ast::ast::BindingPattern::new_binding_identifier(
                anchor,
                self.allocator.alloc_str(&key_name),
                ast.builder(),
            ),
            None::<ArenaBox<'a, TSTypeAnnotation<'a>>>,
            Some(self.number(anchor, index)),
            false,
            ast.builder(),
        ));
        let init = oxc_ast::ast::ForStatementInit::new_variable_declaration(
            anchor,
            VariableDeclarationKind::Var,
            declarations,
            false,
            ast.builder(),
        );
        let test = oxc_ast::ast::Expression::new_binary_expression(
            anchor,
            key.clone_in(self.allocator),
            BinaryOperator::LessThan,
            length,
            ast.builder(),
        );
        let update_target = oxc_ast::ast::SimpleAssignmentTarget::new_assignment_target_identifier(
            anchor,
            self.allocator.alloc_str(&key_name),
            ast.builder(),
        );
        let update = oxc_ast::ast::Expression::new_update_expression(
            anchor,
            UpdateOperator::Increment,
            false,
            update_target,
            ast.builder(),
        );
        let target_object = self.id(anchor, &target_name);
        let target_index = oxc_ast::ast::Expression::new_binary_expression(
            anchor,
            key.clone_in(self.allocator),
            BinaryOperator::Subtraction,
            self.number(anchor, index),
            ast.builder(),
        );
        let target = oxc_ast::ast::MemberExpression::new_computed_member_expression(
            anchor,
            target_object,
            target_index,
            false,
            ast.builder(),
        );
        let value = self.arguments_at(args, anchor, key);
        let assignment = oxc_ast::ast::Expression::new_assignment_expression(
            anchor,
            AssignmentOperator::Assign,
            target.into(),
            value,
            ast.builder(),
        );
        let body = oxc_ast::ast::Statement::new_block_statement(
            anchor,
            {
                let mut body = ArenaVec::new_in(&ast);
                body.push(oxc_ast::ast::Statement::new_expression_statement(
                    anchor,
                    assignment,
                    ast.builder(),
                ));
                body
            },
            ast.builder(),
        );
        let mut statements = ArenaVec::new_in(&ast);
        statements.push(oxc_ast::ast::Statement::new_for_statement(
            anchor,
            Some(init),
            Some(test),
            Some(update),
            body,
            ast.builder(),
        ));
        if !rest_pattern.is_binding_identifier() {
            statements.push(self.parameter_statement(
                kind,
                rest_pattern,
                self.id(anchor, &target_name),
                anchor,
            ));
        }
        statements
    }

    fn lower_parameters(
        &self,
        args: &str,
        params: &mut FormalParameters<'a>,
        boundary: usize,
        inputs: &[ParameterInput],
        rest_names: Option<RestNames>,
        anchor: Span,
    ) -> Result<ArenaVec<'a, Statement<'a>>, &'static str> {
        let ast = self.ast();
        let total = params.items.len();
        let mut statements = ArenaVec::new_in(&ast);
        // A whole pattern can initialize several bindings at different times.
        // Seed only forward-referenced names. Each actual binding operation
        // overwrites its marker, including midway through destructuring.
        if let Some(helper) = &self.tdz_helper {
            let mut cells = FxHashMap::default();
            let ids = params
                .items
                .iter()
                .map(|p| p.node_id.get())
                .chain(params.rest.iter().map(|r| r.node_id.get()));
            for id in ids {
                let Some(bindings) = self.guards.bindings.get(&id) else {
                    continue;
                };
                for guard in bindings {
                    let marker = guard.marker.as_str();
                    let initial = if guard.cell_references.is_empty() {
                        Expression::new_object_expression(anchor, [], ast.builder())
                    } else {
                        let cell: &'a str = self.allocator.alloc_str(marker);
                        cells.extend(guard.cell_references.iter().map(|&id| (id, cell)));
                        guard.accessor_cell(self.allocator, helper, anchor)
                    };
                    for (name, value) in [
                        (marker, initial),
                        (guard.name.as_str(), self.id(anchor, marker)),
                    ] {
                        let pattern = BindingPattern::new_binding_identifier(
                            anchor,
                            self.allocator.alloc_str(name),
                            ast.builder(),
                        );
                        statements.push(self.parameter_statement(
                            VariableDeclarationKind::Var,
                            pattern,
                            value,
                            anchor,
                        ));
                    }
                }
            }
            if !cells.is_empty() {
                super::arguments::redirect_parameter_references(self.allocator, params, &cells);
            }
        }
        for input in inputs {
            if let Some(name) = &input.snapshot {
                let pattern = BindingPattern::new_binding_identifier(
                    anchor,
                    self.allocator.alloc_str(name),
                    ast.builder(),
                );
                statements.push(self.parameter_statement(
                    VariableDeclarationKind::Let,
                    pattern,
                    self.id(anchor, &input.formal),
                    anchor,
                ));
            }
        }
        for (offset, parameter) in params.items.drain(boundary..).enumerate() {
            let value = self.parameter_value(
                args,
                inputs.get(offset),
                parameter.initializer.map(ArenaBox::unbox),
                boundary + offset,
                anchor,
            );
            statements.push(self.parameter_statement(
                self.guards.kind(parameter.node_id.get()),
                parameter.pattern,
                value,
                anchor,
            ));
        }
        for input in inputs {
            params
                .items
                .push(named_parameter(self.allocator, anchor, &input.formal));
        }
        if let Some(rest) = params.rest.take().map(ArenaBox::unbox) {
            let names = rest_names.ok_or("parameters-rest-names-missing")?;
            statements.extend(self.rest_statement(args, rest, total, names, anchor));
        }
        Ok(statements)
    }

    fn lower_arrow_direct(
        &mut self,
        mut arrow: ArrowFunctionExpression<'a>,
        plan: AstArrowPlan,
    ) -> Result<Expression<'a>, &'static str> {
        let ast = self.ast();
        let mut capture_rewriter = CaptureRewriter {
            allocator: self.allocator,
            aliases: &plan.captures,
        };
        capture_rewriter.visit_formal_parameters(&mut arrow.params);
        capture_rewriter.visit_arrow_function_body(&mut arrow.body);
        let expression_body = arrow.is_expression();
        let mut params = arrow.params.unbox();
        params.kind = FormalParameterKind::FormalParameter;
        let mut prologue = self.lower_parameters(
            plan.call_args.as_deref().unwrap_or("arguments"),
            &mut params,
            plan.boundary,
            &plan.inputs,
            plan.rest_names,
            plan.anchor,
        )?;
        let mut body = match arrow.body {
            oxc_ast::ast::ArrowFunctionBody::FunctionBody(body) => body.unbox(),
            body => oxc_ast::ast::FunctionBody::new(
                body.span(),
                [],
                [oxc_ast::ast::Statement::new_expression_statement(
                    body.span(),
                    body.into_expression(),
                    &ast,
                )],
                &ast,
            ),
        };
        if expression_body {
            let Statement::ExpressionStatement(statement) = body.statements.remove(0) else {
                unreachable!()
            };
            let mut expression = statement.unbox().expression;
            super::clear_leading_pure_annotation(&mut expression);
            prologue.push(oxc_ast::ast::Statement::new_return_statement(
                plan.anchor,
                Some(expression),
                ast.builder(),
            ));
            body.statements = prologue;
        } else if plan.wrapper {
            let directives =
                std::mem::replace(&mut body.directives, ArenaVec::new_in(&self.allocator));
            let statements =
                std::mem::replace(&mut body.statements, ArenaVec::new_in(&self.allocator));
            prologue.push(parse_wrapper_statement(
                self.allocator,
                arrow.r#async,
                false,
                statements,
                directives,
                &plan.wrapper_arguments,
                plan.anchor,
            )?);
            body.statements = prologue;
        } else {
            body.statements.splice(0..0, prologue);
        }
        if plan.retain_arrow {
            params.kind = FormalParameterKind::ArrowFormalParameters;
            let arity = params.items.len();
            if let Some(name) = &plan.call_args {
                params
                    .items
                    .insert(0, named_parameter(self.allocator, plan.anchor, name));
            }
            let invoke = Expression::new_arrow_function_expression(
                plan.anchor,
                arrow.r#async,
                arrow.type_parameters,
                oxc_ast::ast::FormalParameters::boxed(
                    params.span,
                    params.kind,
                    params.items,
                    params.rest,
                    ast.builder(),
                ),
                arrow.return_type,
                oxc_ast::ast::ArrowFunctionBody::FunctionBody(oxc_ast::ast::FunctionBody::boxed(
                    body.span,
                    body.directives,
                    body.statements,
                    ast.builder(),
                )),
                ast.builder(),
            );
            if plan.call_args.is_none() {
                return Ok(invoke);
            }
            let key = self
                .forward_names
                .take(self.allocator, arrow.node_id.get(), plan.anchor)
                .unwrap_or_else(|| {
                    Expression::new_string_literal(plan.anchor, "", None, ast.builder())
                });
            return Ok(self
                .forwarders
                .wrap(self.allocator, plan.anchor, invoke, key, arity));
        }
        let function = oxc_ast::ast::Expression::new_function_expression(
            plan.anchor,
            FunctionType::FunctionExpression,
            None,
            false,
            arrow.r#async,
            false,
            None::<ArenaBox<'a, TSTypeParameterDeclaration<'a>>>,
            None::<ArenaBox<'a, TSThisParameter<'a>>>,
            oxc_ast::ast::FormalParameters::boxed(
                params.span,
                params.kind,
                params.items,
                params.rest,
                ast.builder(),
            ),
            arrow.return_type,
            Some(oxc_ast::ast::FunctionBody::boxed(
                body.span,
                body.directives,
                body.statements,
                ast.builder(),
            )),
            ast.builder(),
        );
        if !plan.capture_in_place {
            return Ok(function);
        }
        let declaration = self.capture_declaration(&plan.captures, plan.anchor)?;
        let mut statements = ArenaVec::new_in(&ast);
        statements.push(declaration);
        statements.push(oxc_ast::ast::Statement::new_return_statement(
            plan.anchor,
            Some(function),
            ast.builder(),
        ));
        let body = oxc_ast::ast::FunctionBody::boxed(
            plan.anchor,
            ArenaVec::new_in(&ast),
            statements,
            ast.builder(),
        );
        let params = oxc_ast::ast::FormalParameters::boxed(
            plan.anchor,
            FormalParameterKind::ArrowFormalParameters,
            ArenaVec::new_in(&ast),
            None::<ArenaBox<'a, FormalParameterRest<'a>>>,
            ast.builder(),
        );
        let wrapper = oxc_ast::ast::Expression::new_arrow_function_expression(
            plan.anchor,
            false,
            None::<ArenaBox<'a, TSTypeParameterDeclaration<'a>>>,
            params,
            None::<ArenaBox<'a, TSTypeAnnotation<'a>>>,
            oxc_ast::ast::ArrowFunctionBody::FunctionBody(body),
            ast.builder(),
        );
        Ok(oxc_ast::ast::Expression::new_call_expression(
            plan.anchor,
            wrapper,
            None::<ArenaBox<'a, TSTypeParameterInstantiation<'a>>>,
            ArenaVec::new_in(&ast),
            false,
            ast.builder(),
        ))
    }

    fn capture_declaration(
        &self,
        aliases: &CaptureAliases,
        anchor: Span,
    ) -> Result<Statement<'a>, &'static str> {
        let ast = self.ast();
        let mut declarations = ArenaVec::new_in(&ast);
        if let Some(name) = &aliases.this_name {
            declarations.push(oxc_ast::ast::VariableDeclarator::new(
                anchor,
                oxc_ast::ast::BindingPattern::new_binding_identifier(
                    anchor,
                    self.allocator.alloc_str(name),
                    ast.builder(),
                ),
                None::<ArenaBox<'a, TSTypeAnnotation<'a>>>,
                Some(if aliases.deferred_this {
                    oxc_ast::ast::Expression::new_arrow_function_expression(
                        anchor,
                        false,
                        None::<ArenaBox<'a, TSTypeParameterDeclaration<'a>>>,
                        oxc_ast::ast::FormalParameters::boxed(
                            anchor,
                            FormalParameterKind::ArrowFormalParameters,
                            ArenaVec::new_in(&ast),
                            None::<ArenaBox<'a, FormalParameterRest<'a>>>,
                            ast.builder(),
                        ),
                        None::<ArenaBox<'a, TSTypeAnnotation<'a>>>,
                        {
                            let mut body = oxc_ast::ast::FunctionBody::boxed(
                                anchor,
                                ArenaVec::new_in(&ast),
                                oxc_allocator::Vec::from_array_in(
                                    [oxc_ast::ast::Statement::new_expression_statement(
                                        anchor,
                                        oxc_ast::ast::Expression::new_this_expression(
                                            anchor,
                                            ast.builder(),
                                        ),
                                        ast.builder(),
                                    )],
                                    ast.builder(),
                                ),
                                ast.builder(),
                            )
                            .unbox();
                            let Statement::ExpressionStatement(statement) =
                                body.statements.remove(0)
                            else {
                                unreachable!("generated concise arrow has one expression")
                            };
                            oxc_ast::ast::ArrowFunctionBody::from(statement.unbox().expression)
                        },
                        ast.builder(),
                    )
                } else {
                    oxc_ast::ast::Expression::new_this_expression(anchor, ast.builder())
                }),
                false,
                ast.builder(),
            ));
        }
        if let Some(name) = &aliases.arguments_name {
            let argument = self.id(anchor, "arguments");
            let test = oxc_ast::ast::Expression::new_binary_expression(
                anchor,
                oxc_ast::ast::Expression::new_unary_expression(
                    anchor,
                    UnaryOperator::Typeof,
                    argument.clone_in(self.allocator),
                    ast.builder(),
                ),
                BinaryOperator::StrictEquality,
                oxc_ast::ast::Expression::new_string_literal(
                    anchor,
                    "undefined",
                    None,
                    ast.builder(),
                ),
                ast.builder(),
            );
            let value = oxc_ast::ast::Expression::new_conditional_expression(
                anchor,
                test,
                self.undefined(anchor),
                argument,
                ast.builder(),
            );
            declarations.push(oxc_ast::ast::VariableDeclarator::new(
                anchor,
                oxc_ast::ast::BindingPattern::new_binding_identifier(
                    anchor,
                    self.allocator.alloc_str(name),
                    ast.builder(),
                ),
                None::<ArenaBox<'a, TSTypeAnnotation<'a>>>,
                Some(value),
                false,
                ast.builder(),
            ));
        }
        if let Some(name) = &aliases.new_target_name {
            declarations.push(oxc_ast::ast::VariableDeclarator::new(
                anchor,
                oxc_ast::ast::BindingPattern::new_binding_identifier(
                    anchor,
                    self.allocator.alloc_str(name),
                    ast.builder(),
                ),
                None::<ArenaBox<'a, TSTypeAnnotation<'a>>>,
                Some(oxc_ast::ast::Expression::new_new_target(
                    anchor,
                    ast.builder(),
                )),
                false,
                ast.builder(),
            ));
        }
        if declarations.is_empty() {
            return Err("parameters-empty-capture-declaration");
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
}

struct CaptureRewriter<'a, 'p> {
    allocator: &'a Allocator,
    aliases: &'p CaptureAliases,
}

impl<'a> VisitMut<'a> for CaptureRewriter<'a, '_> {
    fn visit_expression(&mut self, expression: &mut Expression<'a>) {
        let span = expression.span();
        let key = expression.node_id();
        let name = match expression {
            Expression::ThisExpression(_) if self.aliases.this_nodes.contains(&key) => {
                self.aliases.this_name.as_deref()
            }
            Expression::Identifier(identifier)
                if identifier.name == "arguments"
                    && self.aliases.arguments_nodes.contains(&key) =>
            {
                self.aliases.arguments_name.as_deref()
            }
            Expression::NewTarget(_) if self.aliases.new_target_nodes.contains(&key) => {
                self.aliases.new_target_name.as_deref()
            }
            _ => None,
        };
        if let Some(name) = name {
            {
                let ast = AstBuilder::new(self.allocator);
                let reference = oxc_ast::ast::Expression::new_identifier(
                    span,
                    self.allocator.alloc_str(name),
                    ast.builder(),
                );
                *expression =
                    if self.aliases.deferred_this && self.aliases.this_nodes.contains(&key) {
                        oxc_ast::ast::Expression::new_call_expression(
                            span,
                            reference,
                            None::<ArenaBox<'a, TSTypeParameterInstantiation<'a>>>,
                            ArenaVec::new_in(&ast),
                            false,
                            ast.builder(),
                        )
                    } else {
                        reference
                    };
            }
            return;
        }
        walk_mut::walk_expression(self, expression);
    }
}

impl<'a> VisitMut<'a> for OrdinaryParameterLowerer<'a, '_> {
    fn visit_statements(&mut self, statements: &mut ArenaVec<'a, Statement<'a>>) {
        let mut index = 0;
        while index < statements.len() {
            let node_id = statements[index].node_id();
            if let Some(declarations) = self.hoists.remove(&node_id) {
                let anchor = statements[index].span();
                let ast = self.ast();
                let mut hoisted = ArenaVec::new_in(&ast);
                for aliases in declarations {
                    match self.capture_declaration(&aliases, anchor) {
                        Ok(declaration) => hoisted.push(declaration),
                        Err(error) => {
                            self.error = Some(error);
                            return;
                        }
                    }
                }
                let count = hoisted.len();
                statements.splice(index..index, hoisted);
                index += count;
            }
            self.visit_statement(&mut statements[index]);
            index += 1;
        }
    }

    fn visit_object_property(&mut self, property: &mut oxc_ast::ast::ObjectProperty<'a>) {
        self.forward_names.capture_key(self.allocator, property);
        walk_mut::walk_object_property(self, property);
        if property.shorthand && !matches!(property.value, Expression::Identifier(_)) {
            property.shorthand = false;
        }
    }

    fn visit_assignment_expression(
        &mut self,
        assignment: &mut oxc_ast::ast::AssignmentExpression<'a>,
    ) {
        // A plain assignment checks the destination only after the RHS.
        // Pass the current binding last, leaving the original target in place
        // and avoiding an accessor allocation for ordinary deferred setters.
        if let Some(marker) = self.guards.checks.get(&assignment.node_id.get())
            && let oxc_ast::ast::AssignmentTarget::AssignmentTargetIdentifier(id) = &assignment.left
        {
            let ast = self.ast();
            let span = id.span;
            let name = Expression::new_string_literal(span, id.name, None, ast.builder());
            let mut value = assignment.right.take_in(&ast);
            if value
                .get_inner_expression()
                .is_anonymous_function_definition()
            {
                super::arguments::name_value(&ast, &mut value, name.clone_in(self.allocator));
            }
            assignment.right = Expression::new_call_expression(
                span,
                self.id(
                    span,
                    self.tdz_helper.as_deref().expect("guarded parameter write"),
                ),
                None::<ArenaBox<'a, TSTypeParameterInstantiation<'a>>>,
                [
                    Argument::from(value),
                    Argument::from(name),
                    Argument::from(self.id(span, marker)),
                    Argument::from(self.id(span, id.name.as_str())),
                ],
                false,
                ast.builder(),
            );
        }
        walk_mut::walk_assignment_expression(self, assignment);
    }

    fn visit_expression(&mut self, expression: &mut Expression<'a>) {
        if let Expression::Identifier(id) = expression
            && let Some(marker) = self.guards.checks.get(&id.node_id.get())
        {
            let ast = self.ast();
            let span = id.span;
            let name = Expression::new_string_literal(span, id.name, None, ast.builder());
            *expression = Expression::new_call_expression(
                span,
                self.id(
                    span,
                    self.tdz_helper.as_deref().expect("guarded parameter read"),
                ),
                None::<ArenaBox<'a, TSTypeParameterInstantiation<'a>>>,
                ArenaVec::from_array_in(
                    [
                        Argument::from(expression.take_in(&ast)),
                        Argument::from(name),
                        Argument::from(self.id(span, marker)),
                    ],
                    &ast,
                ),
                false,
                ast.builder(),
            );
            return;
        }
        if let oxc_ast::ast::Expression::ArrowFunctionExpression(arrow) = expression
            && non_simple(&arrow.params).is_some()
            && let Some(plan) = self.arrows.remove(&arrow.node_id.get())
        {
            let ast = self.ast();
            let old = expression.take_in(&ast);
            let oxc_ast::ast::Expression::ArrowFunctionExpression(arrow) = old else {
                unreachable!();
            };
            let replacement = self.lower_arrow_direct(arrow.unbox(), plan);
            match replacement {
                Ok(replacement) => {
                    *expression = replacement;
                    #[cfg(feature = "semantic_trace")]
                    eprintln!("rewrite parameters");
                    self.changed = true;
                    walk_mut::walk_expression(self, expression);
                }
                Err(error) => self.error = Some(error),
            }
            return;
        }
        walk_mut::walk_expression(self, expression);
    }

    fn visit_function(
        &mut self,
        function: &mut Function<'a>,
        flags: oxc_syntax::scope::ScopeFlags,
    ) {
        if non_simple(&function.params).is_some()
            && let Some(plan) = self.functions.remove(&function.node_id.get())
        {
            let Some(body) = &mut function.body else {
                self.error = Some("parameters-body-missing");
                return;
            };
            let mut prologue = match self.lower_parameters(
                "arguments",
                &mut function.params,
                0,
                &plan.inputs,
                plan.rest_names,
                plan.anchor,
            ) {
                Ok(statements) => statements,
                Err(error) => {
                    self.error = Some(error);
                    return;
                }
            };
            if let Some(graph) = self.graph.as_deref_mut() {
                let scope = function.scope_id.get().unwrap();
                for (param, stmt) in function.params.items.iter().zip(&prologue) {
                    let Statement::VariableDeclaration(decl) = stmt else {
                        unreachable!()
                    };
                    let binding = &decl.declarations[0];
                    let Some(Expression::Identifier(read)) = &binding.init else {
                        unreachable!()
                    };
                    crate::semantic::edit::move_parameter(
                        graph,
                        scope,
                        param.pattern.get_binding_identifier().unwrap(),
                        &binding.id,
                        read,
                    );
                }
            }
            if plan.wrapper {
                if !plan.captures.is_empty() {
                    let mut capture_rewriter = CaptureRewriter {
                        allocator: self.allocator,
                        aliases: &plan.captures,
                    };
                    capture_rewriter.visit_function_body(body);
                    match self.capture_declaration(&plan.captures, plan.anchor) {
                        Ok(declaration) => prologue.insert(0, declaration),
                        Err(error) => {
                            self.error = Some(error);
                            return;
                        }
                    }
                }
                let directives =
                    std::mem::replace(&mut body.directives, ArenaVec::new_in(&self.allocator));
                let original =
                    std::mem::replace(&mut body.statements, ArenaVec::new_in(&self.allocator));
                match parse_wrapper_statement(
                    self.allocator,
                    function.r#async,
                    function.generator,
                    original,
                    directives,
                    &plan.wrapper_arguments,
                    plan.anchor,
                ) {
                    Ok(wrapper) => {
                        prologue.push(wrapper);
                        body.statements = prologue;
                        if function.generator {
                            function.generator = false;
                            function.r#async = false;
                        }
                    }
                    Err(error) => {
                        self.error = Some(error);
                        return;
                    }
                }
            } else {
                body.statements.splice(0..0, prologue);
            }
            #[cfg(feature = "semantic_trace")]
            eprintln!("rewrite parameters");
            self.changed = true;
        }
        walk_mut::walk_function(self, function, flags);
    }
}

fn named_parameter<'a>(allocator: &'a Allocator, anchor: Span, name: &str) -> FormalParameter<'a> {
    let ast = AstBuilder::new(allocator);
    FormalParameter::new(
        anchor,
        ArenaVec::new_in(&ast),
        oxc_ast::ast::BindingPattern::new_binding_identifier(
            anchor,
            allocator.alloc_str(name),
            ast.builder(),
        ),
        None::<ArenaBox<'a, TSTypeAnnotation<'a>>>,
        None::<ArenaBox<'a, Expression<'a>>>,
        false,
        None,
        false,
        false,
        ast.builder(),
    )
}

fn parse_wrapper_statement<'a>(
    allocator: &'a Allocator,
    r#async: bool,
    generator: bool,
    statements: ArenaVec<'a, Statement<'a>>,
    directives: ArenaVec<'a, Directive<'a>>,
    wrapper_arguments: &[String],
    enclosing: Span,
) -> Result<Statement<'a>, &'static str> {
    let anchor = Span::new(
        enclosing.start,
        enclosing.start.saturating_add(1).min(enclosing.end),
    );
    let ast = AstBuilder::new(allocator);
    let mut items = ArenaVec::new_in(&ast);
    for name in wrapper_arguments {
        items.push(named_parameter(allocator, anchor, name));
    }
    let params = oxc_ast::ast::FormalParameters::boxed(
        anchor,
        FormalParameterKind::FormalParameter,
        items,
        None::<ArenaBox<'a, FormalParameterRest<'a>>>,
        ast.builder(),
    );
    let body = oxc_ast::ast::FunctionBody::boxed(anchor, directives, statements, ast.builder());
    let function = if generator {
        oxc_ast::ast::Expression::new_function_expression(
            anchor,
            FunctionType::FunctionExpression,
            None,
            generator,
            r#async,
            false,
            None::<ArenaBox<'a, TSTypeParameterDeclaration<'a>>>,
            None::<ArenaBox<'a, TSThisParameter<'a>>>,
            params,
            None::<ArenaBox<'a, TSTypeAnnotation<'a>>>,
            Some(body),
            ast.builder(),
        )
    } else {
        oxc_ast::ast::Expression::new_arrow_function_expression(
            anchor,
            r#async,
            None::<ArenaBox<'a, TSTypeParameterDeclaration<'a>>>,
            params,
            None::<ArenaBox<'a, TSTypeAnnotation<'a>>>,
            oxc_ast::ast::ArrowFunctionBody::FunctionBody(body),
            ast.builder(),
        )
    };
    let call_member = if generator {
        Expression::from(
            oxc_ast::ast::MemberExpression::new_static_member_expression(
                anchor,
                function,
                oxc_ast::ast::IdentifierName::new(anchor, "call", ast.builder()),
                false,
                ast.builder(),
            ),
        )
    } else {
        function
    };
    let mut arguments = ArenaVec::new_in(&ast);
    {
        if generator {
            arguments.push(Argument::from(
                oxc_ast::ast::Expression::new_this_expression(anchor, ast.builder()),
            ));
        }
        for name in wrapper_arguments {
            arguments.push(Argument::from(oxc_ast::ast::Expression::new_identifier(
                anchor,
                allocator.alloc_str(name),
                ast.builder(),
            )));
        }
    }
    let call = oxc_ast::ast::Expression::new_call_expression(
        anchor,
        call_member,
        None::<ArenaBox<'a, TSTypeParameterInstantiation<'a>>>,
        arguments,
        false,
        ast.builder(),
    );
    let result = call;
    Ok(oxc_ast::ast::Statement::new_return_statement(
        anchor,
        Some(result),
        ast.builder(),
    ))
}

fn ast_eligible(source: &str, function: &Function<'_>, _body: &FunctionBody<'_>) -> bool {
    let Some(_) = non_simple(&function.params) else {
        return false;
    };
    let _ = source;
    true
}

#[derive(Default)]
struct ArrowFacts {
    has_super: bool,
    derived_constructor: bool,
    this_nodes: Vec<NodeId>,
    arguments_nodes: Vec<NodeId>,
    new_target_nodes: Vec<NodeId>,
    statement_insertion: Option<NodeId>,
}

#[cfg(test)]
fn collect_lexical_facts(
    semantic: &Semantic<'_>,
) -> (
    FxHashMap<NodeId, ArrowFacts>,
    FxHashMap<NodeId, ArrowFacts>,
    Vec<NodeId>,
) {
    collect_lexical_facts_selected(semantic, false)
}

fn collect_lexical_facts_selected(
    semantic: &Semantic<'_>,
    only_object_rest: bool,
) -> (
    FxHashMap<NodeId, ArrowFacts>,
    FxHashMap<NodeId, ArrowFacts>,
    Vec<NodeId>,
) {
    let mut direct_arrow_facts = FxHashMap::default();
    let mut function_facts = FxHashMap::default();
    let mut planning_nodes = Vec::new();
    let mut active_functions = Vec::<(NodeId, usize)>::new();
    let mut active_arrows = Vec::<NodeId>::new();
    let mut arrow_parents = FxHashMap::<NodeId, Option<NodeId>>::default();
    let mut arrow_order = Vec::new();
    let mut argument_shadows = Vec::<NodeId>::new();
    let mut ancestors = Vec::<NodeId>::new();
    let node_count = semantic.nodes().len();
    let mut statement_insertions = vec![None; node_count];
    let mut class_boundaries = vec![None; node_count];
    let mut derived_contexts = vec![false; node_count];
    for (node_id, node) in semantic.nodes().iter_enumerated() {
        let parent_id = semantic.nodes().parent_id(node_id);
        let parent = semantic.nodes().kind(parent_id);
        // Earlier rewrites can move source-later nodes ahead of source-earlier
        // siblings. Parent IDs, not source offsets, determine when scopes end.
        while ancestors.last().is_some_and(|id| *id != parent_id) {
            let exited = ancestors.pop().unwrap();
            if active_arrows.last() == Some(&exited) {
                active_arrows.pop();
            }
            if active_functions.last().is_some_and(|(id, _)| *id == exited) {
                active_functions.pop();
            }
            if argument_shadows.last() == Some(&exited) {
                argument_shadows.pop();
            }
        }
        ancestors.push(node_id);
        let initializer_boundary = matches!(node.kind(), AstKind::StaticBlock(_))
            || match parent {
                AstKind::PropertyDefinition(property) => property
                    .value
                    .as_ref()
                    .is_some_and(|value| value.node_id() == node_id),
                AstKind::AccessorProperty(property) => property
                    .value
                    .as_ref()
                    .is_some_and(|value| value.node_id() == node_id),
                _ => false,
            };
        let boundary = if initializer_boundary {
            Some(node_id)
        } else {
            class_boundaries[parent_id.index()]
        };
        class_boundaries[node_id.index()] = boundary;
        let derived = if matches!(node.kind(), AstKind::Function(_)) {
            matches!(parent, AstKind::MethodDefinition(method) if method.kind == oxc_ast::ast::MethodDefinitionKind::Constructor)
                && matches!(semantic.nodes().parent_kind(semantic.nodes().parent_id(parent_id)), AstKind::Class(class) if class.heritage.is_some())
        } else if initializer_boundary {
            false
        } else {
            derived_contexts[parent_id.index()]
        };
        derived_contexts[node_id.index()] = derived;
        let statement_insertion = if matches!(node.kind(), AstKind::Program(_)) {
            None
        } else {
            let parent_id = semantic.nodes().parent_id(node_id);
            match semantic.nodes().kind(parent_id) {
                AstKind::ArrowFunctionExpression(arrow) if arrow.is_expression() => None,
                AstKind::FunctionBody(_) => Some(node_id),
                AstKind::Program(_) | AstKind::BlockStatement(_) | AstKind::StaticBlock(_) => {
                    Some(node_id)
                }
                AstKind::SwitchCase(_) => node.kind().is_statement().then_some(node_id),
                AstKind::FormalParameters(_) => None,
                AstKind::PropertyDefinition(_) | AstKind::AccessorProperty(_) => None,
                _ => statement_insertions[parent_id.index()],
            }
        };
        statement_insertions[node_id.index()] = statement_insertion;
        match node.kind() {
            AstKind::Function(function) => {
                if function.body.is_some()
                    && non_simple(&function.params).is_some()
                    && (!only_object_rest || parameters_have_object_rest(&function.params))
                {
                    planning_nodes.push(node_id);
                    function_facts.insert(node_id, ArrowFacts::default());
                }
                active_functions.push((node_id, active_arrows.len()));
                continue;
            }
            AstKind::ArrowFunctionExpression(arrow) => {
                let selected = non_simple(&arrow.params).is_some()
                    && (!only_object_rest || parameters_have_object_rest(&arrow.params));
                if binds_arguments(&arrow.params) {
                    argument_shadows.push(node_id);
                }
                if selected {
                    direct_arrow_facts.insert(
                        node_id,
                        ArrowFacts {
                            statement_insertion,
                            derived_constructor: derived,
                            ..ArrowFacts::default()
                        },
                    );
                    let arrow_base = active_functions
                        .last()
                        .map_or(0, |(_, arrow_base)| *arrow_base);
                    arrow_parents.insert(
                        node_id,
                        (active_arrows.len() > arrow_base).then(|| *active_arrows.last().unwrap()),
                    );
                    arrow_order.push(node_id);
                    planning_nodes.push(node_id);
                    active_arrows.push(node_id);
                }
                continue;
            }
            _ => {}
        }
        let lexical_kind = match node.kind() {
            AstKind::Super(_) => 0,
            AstKind::ThisExpression(_) => 1,
            AstKind::IdentifierReference(identifier) if identifier.name == "arguments" => 2,
            AstKind::NewTarget(_) => 3,
            _ => continue,
        };
        // Class initializer bodies introduce their own receiver/new.target. Computed
        // keys and heritage stay in the enclosing evaluation environment.
        if let Some(arrow_id) = active_arrows.last() {
            if class_boundaries[arrow_id.index()] != boundary {
                continue;
            }
            if lexical_kind == 2
                && let AstKind::IdentifierReference(reference) = node.kind()
                && let Some(symbol) = reference
                    .reference_id
                    .get()
                    .and_then(|id| semantic.scoping().get_reference(id).symbol_id())
                && matches!(semantic.nodes().kind(*arrow_id), AstKind::ArrowFunctionExpression(arrow)
                    if semantic.scoping().scope_ancestors(semantic.scoping().symbol_scope_id(symbol))
                        .any(|scope| Some(scope) == arrow.scope_id.get()))
            {
                continue;
            }
        }
        if lexical_kind == 2 && !argument_shadows.is_empty() {
            continue;
        }
        let arrow_base = active_functions
            .last()
            .map_or(0, |(_, arrow_base)| *arrow_base);
        if active_arrows.len() > arrow_base
            && let Some(arrow_id) = active_arrows.last()
        {
            let arrow_facts = direct_arrow_facts.get_mut(arrow_id).unwrap();
            match lexical_kind {
                0 => arrow_facts.has_super = true,
                1 => arrow_facts.this_nodes.push(node_id),
                2 => arrow_facts.arguments_nodes.push(node_id),
                _ => arrow_facts.new_target_nodes.push(node_id),
            }
        }
        if let Some((function_id, _)) = active_functions.last()
            && class_boundaries[function_id.index()] == boundary
            && let Some(function_facts) = function_facts.get_mut(function_id)
        {
            match lexical_kind {
                2 => function_facts.arguments_nodes.push(node_id),
                3 => function_facts.new_target_nodes.push(node_id),
                _ => {}
            }
        }
    }

    // `super` keeps an arrow lexical. Propagate that requirement outward, then
    // assign every reference list once to the outermost arrow that actually
    // becomes an ordinary function. Nested arrows share that capture.
    for arrow_id in arrow_order.iter().rev() {
        if direct_arrow_facts[arrow_id].has_super
            && let Some(parent) = arrow_parents[arrow_id]
        {
            direct_arrow_facts.get_mut(&parent).unwrap().has_super = true;
        }
    }
    let mut capture_owners = FxHashMap::<NodeId, Option<NodeId>>::default();
    let mut facts = FxHashMap::<NodeId, ArrowFacts>::default();
    for arrow_id in arrow_order.iter().copied() {
        let direct = direct_arrow_facts.remove(&arrow_id).unwrap();
        let owner = if direct.has_super {
            None
        } else {
            arrow_parents[&arrow_id]
                .and_then(|parent| capture_owners[&parent])
                .or(Some(arrow_id))
        };
        capture_owners.insert(arrow_id, owner);
        facts.insert(
            arrow_id,
            ArrowFacts {
                has_super: direct.has_super,
                derived_constructor: direct.derived_constructor,
                statement_insertion: direct.statement_insertion,
                ..ArrowFacts::default()
            },
        );
        if let Some(owner) = owner {
            let aggregate = facts.get_mut(&owner).unwrap();
            aggregate.this_nodes.extend(direct.this_nodes);
            aggregate.arguments_nodes.extend(direct.arguments_nodes);
            aggregate.new_target_nodes.extend(direct.new_target_nodes);
        }
    }
    (facts, function_facts, planning_nodes)
}

fn plan_function_capture(facts: &ArrowFacts, reserved: &mut FxHashSet<String>) -> CaptureAliases {
    let mut aliases = CaptureAliases::default();
    if !facts.arguments_nodes.is_empty() {
        aliases.arguments_name = Some(reserve_name("_arguments", reserved));
        aliases
            .arguments_nodes
            .extend(facts.arguments_nodes.iter().copied());
    }
    if !facts.new_target_nodes.is_empty() {
        aliases.new_target_name = Some(reserve_name("_newtarget", reserved));
        aliases
            .new_target_nodes
            .extend(facts.new_target_nodes.iter().copied());
    }
    aliases
}

struct ArrowCapturePlan {
    aliases: CaptureAliases,
    hoist: Option<NodeId>,
    in_place: bool,
}

fn plan_arrow_capture(facts: &ArrowFacts, reserved: &mut FxHashSet<String>) -> ArrowCapturePlan {
    let mut aliases = CaptureAliases {
        deferred_this: facts.derived_constructor,
        ..CaptureAliases::default()
    };
    if !facts.this_nodes.is_empty() {
        aliases.this_name = Some(reserve_name("_this", reserved));
        aliases.this_nodes.extend(facts.this_nodes.iter().copied());
    }
    if !facts.arguments_nodes.is_empty() {
        aliases.arguments_name = Some(reserve_name("_arguments", reserved));
        aliases
            .arguments_nodes
            .extend(facts.arguments_nodes.iter().copied());
    }
    if !facts.new_target_nodes.is_empty() {
        aliases.new_target_name = Some(reserve_name("_newtarget", reserved));
        aliases
            .new_target_nodes
            .extend(facts.new_target_nodes.iter().copied());
    }
    if aliases.is_empty() {
        return ArrowCapturePlan {
            aliases,
            hoist: None,
            in_place: false,
        };
    }
    match facts.statement_insertion {
        Some(insertion) => ArrowCapturePlan {
            aliases,
            hoist: Some(insertion),
            in_place: false,
        },
        None => ArrowCapturePlan {
            aliases,
            hoist: None,
            in_place: true,
        },
    }
}

// Patterns require rewriting but still count toward Function.length. Only a
// top-level initializer ends the count early; rest is separate from items.
fn function_length(params: &FormalParameters<'_>) -> usize {
    params
        .items
        .iter()
        .take_while(|param| param.initializer.is_none())
        .count()
}

fn non_simple(params: &FormalParameters<'_>) -> Option<usize> {
    params
        .items
        .iter()
        .position(|parameter| {
            parameter.initializer.is_some()
                || !matches!(parameter.pattern, BindingPattern::BindingIdentifier(_))
        })
        .or_else(|| params.rest.as_ref().map(|_| params.items.len()))
}

fn parameter_patterns<'p, 'a>(
    params: &'p FormalParameters<'a>,
) -> impl Iterator<Item = &'p BindingPattern<'a>> {
    params
        .items
        .iter()
        .map(|item| &item.pattern)
        .chain(params.rest.iter().map(|rest| &rest.rest.argument))
}

fn binds_arguments(params: &FormalParameters<'_>) -> bool {
    parameter_patterns(params)
        .any(|pattern| !pattern.all_binding_identifiers(&mut |id| id.name != "arguments"))
}

fn body_scope_wrapper_plan(
    references: &ParameterReferenceCollector<'_>,
    body: &FunctionBody<'_>,
    params: &FormalParameters<'_>,
) -> (bool, Vec<String>) {
    // Semantic analysis merges `var` and function declarations with a
    // same-named non-simple parameter and retains only the parameter's symbol
    // span. Collect body bindings from the AST as well so those declarations
    // still trigger the separate parameter/body environments required by the
    // specification.
    let mut collector = BodyBindingCollector::default();
    collector.visit_function_body(body);
    let body_names = collector.names;
    let mut wrapper_arguments = Vec::new();
    if !body_names.is_empty() {
        for pattern in parameter_patterns(params) {
            pattern.all_binding_identifiers(&mut |id| {
                if body_names.contains(id.name.as_str()) {
                    wrapper_arguments.push(id.name.to_string());
                }
                true
            });
        }
        wrapper_arguments.sort_unstable();
        wrapper_arguments.dedup();
    }
    let initializer_uses_body_name = references.has_eval
        || references
            .names
            .iter()
            .any(|name| body_names.contains(name));
    (
        !wrapper_arguments.is_empty()
            || initializer_uses_body_name
            || body_names.contains("arguments"),
        wrapper_arguments,
    )
}

// Reads in an earlier initializer may be deferred by a closure. Track the
// actual binding and check at execution time, even when a later phase turns
// the parameter declarations into hoisted vars.
#[derive(Default)]
struct ParameterGuards {
    checks: FxHashMap<NodeId, String>,
    bindings: FxHashMap<NodeId, Vec<GuardedBinding>>,
}

struct GuardedBinding {
    name: String,
    marker: String,
    cell_references: Vec<NodeId>,
}

impl GuardedBinding {
    // Compound assignments, updates and patterns can check a binding at
    // different points during evaluation.
    // Accessors let the engine perform GetValue/PutValue at those exact points.
    fn accessor_cell<'a>(
        &self,
        allocator: &'a Allocator,
        helper: &str,
        anchor: Span,
    ) -> Expression<'a> {
        let Self { name, marker, .. } = self;
        let value = if name == "v" { "w" } else { "v" };
        let source = allocator.alloc_str(&format!(
            "((get,set)=>({{get value(){{return get()}},set value(v){{get();set(v)}}}}))(()=>{helper}({name},'{name}',{marker}),{value}=>{name}={value})"
        ));
        let mut cell = Parser::new(allocator, source, SourceType::cjs())
            .parse_expression()
            .expect("generated parameter accessor must parse");
        super::arguments::Anchors(anchor).visit_expression(&mut cell);
        cell
    }
}

impl ParameterGuards {
    fn kind(&self, target: NodeId) -> VariableDeclarationKind {
        if self.bindings.contains_key(&target) {
            VariableDeclarationKind::Var
        } else {
            VariableDeclarationKind::Let
        }
    }
}

#[derive(Default)]
struct ParameterReferenceCollector<'a> {
    names: FxHashSet<&'a str>,
    has_eval: bool,
    snapshot_from: usize,
    track_order: bool,
    order: FxHashMap<NodeId, usize>,
}

impl<'a> ParameterReferenceCollector<'a> {
    fn collect(
        params: &FormalParameters<'a>,
        semantic: &Semantic<'_>,
        guards: &mut ParameterGuards,
        reserved: &mut FxHashSet<String>,
    ) -> Self {
        // With only plain bindings and inert defaults no initializer can
        // invoke a closure before all the parameters have been initialized.
        // Still collect free names for parameter/body scope isolation.
        let track_order = params.rest.is_some()
            || params.items.iter().any(|param| {
                !param.pattern.is_binding_identifier()
                    || param.initializer.as_ref().is_some_and(|init| {
                        let value = init.get_inner_expression();
                        !value.is_literal()
                            && !matches!(
                                value,
                                Expression::ArrowFunctionExpression(_)
                                    | Expression::FunctionExpression(_)
                            )
                    })
            });
        let mut references = Self {
            track_order,
            snapshot_from: params.items.len(),
            ..Self::default()
        };
        for (index, param) in params.items.iter().enumerate() {
            if let Some(initializer) = &param.initializer {
                references.visit_expression(initializer);
            }
            if !track_order {
                continue;
            }
            references.visit_binding_pattern(&param.pattern);
            references.guard_earlier_references(
                &param.pattern,
                param.node_id.get(),
                semantic,
                guards,
                reserved,
            );
            if references.has_eval || references.names.contains("arguments") {
                references.snapshot_from = references.snapshot_from.min(index + 1);
            }
        }
        if let Some(rest) = &params.rest {
            references.visit_formal_parameter_rest(rest);
            references.guard_earlier_references(
                &rest.rest.argument,
                rest.node_id.get(),
                semantic,
                guards,
                reserved,
            );
        }
        references
    }

    fn guard_earlier_references(
        &self,
        pattern: &BindingPattern<'a>,
        target: NodeId,
        semantic: &Semantic<'_>,
        guards: &mut ParameterGuards,
        reserved: &mut FxHashSet<String>,
    ) {
        if self.order.is_empty() {
            return;
        }
        pattern.all_binding_identifiers(&mut |id| {
            if let Some(position) = self.order.get(&id.node_id.get())
                && let Some(symbol) = id.symbol_id.get()
            {
                let mut guard = None;
                for reference in semantic.scoping().get_resolved_references(symbol) {
                    let node = reference.node_id();
                    if !self.order.get(&node).is_some_and(|read| *read < *position) {
                        continue;
                    }
                    let binding = guard.get_or_insert_with(|| GuardedBinding {
                        name: id.name.to_string(),
                        marker: reserve_name("_uninitialized", reserved),
                        cell_references: Vec::new(),
                    });
                    // Tag roots bypass visit_expression and cannot contain
                    // helper calls. A getter checks the live binding even
                    // when a closure renders after initialization.
                    let parent = semantic.nodes().parent_kind(node);
                    if super::arguments::is_jsx_tag_reference(parent) {
                        binding.cell_references.push(node);
                    } else if !reference.is_write() {
                        guards.checks.insert(node, binding.marker.clone());
                    } else if let AstKind::AssignmentExpression(assignment) = parent
                        && assignment.operator.is_assign()
                        && assignment.left.node_id() == node
                    {
                        guards
                            .checks
                            .insert(assignment.node_id.get(), binding.marker.clone());
                    } else {
                        binding.cell_references.push(node);
                    }
                }
                if let Some(binding) = guard {
                    guards.bindings.entry(target).or_default().push(binding);
                }
            }
            true
        });
    }
}

impl<'a> Visit<'a> for ParameterReferenceCollector<'a> {
    fn visit_unary_expression(&mut self, unary: &oxc_ast::ast::UnaryExpression<'a>) {
        // Deleting a binding tests its deletability without reading its value.
        if unary.operator == UnaryOperator::Delete
            && let Expression::Identifier(id) = unary.argument.get_inner_expression()
        {
            // The reference still participates in parameter/body scope isolation.
            self.names.insert(id.name.as_str());
            return;
        }
        self.visit_expression(&unary.argument);
    }

    fn visit_assignment_pattern(&mut self, pattern: &oxc_ast::ast::AssignmentPattern<'a>) {
        // A default expression runs before the binding on its left.
        self.visit_expression(&pattern.right);
        self.visit_binding_pattern(&pattern.left);
    }

    fn visit_binding_identifier(&mut self, id: &BindingIdentifier<'a>) {
        if self.track_order && self.names.contains(id.name.as_str()) {
            self.order.insert(id.node_id.get(), self.order.len());
        }
    }

    fn visit_identifier_reference(&mut self, reference: &oxc_ast::ast::IdentifierReference<'a>) {
        if self.track_order {
            self.order.insert(reference.node_id.get(), self.order.len());
        }
        self.names.insert(reference.name.as_str());
        self.has_eval |= reference.name == "eval";
    }
}

pub(super) fn parameters_have_object_rest(params: &FormalParameters<'_>) -> bool {
    fn has_rest(pattern: &BindingPattern<'_>) -> bool {
        match pattern {
            BindingPattern::ObjectPattern(pattern) => {
                pattern.rest.is_some()
                    || pattern
                        .properties
                        .iter()
                        .any(|property| has_rest(&property.value))
            }
            BindingPattern::ArrayPattern(pattern) => {
                pattern.elements.iter().flatten().any(has_rest)
                    || pattern
                        .rest
                        .as_ref()
                        .is_some_and(|rest| has_rest(&rest.argument))
            }
            BindingPattern::AssignmentPattern(pattern) => has_rest(&pattern.left),
            BindingPattern::BindingIdentifier(_) => false,
        }
    }
    params
        .items
        .iter()
        .any(|parameter| has_rest(&parameter.pattern))
        || params
            .rest
            .as_ref()
            .is_some_and(|rest| has_rest(&rest.rest.argument))
}

#[derive(Default)]
struct BodyBindingCollector<'a> {
    names: FxHashSet<&'a str>,
}

impl<'a> Visit<'a> for BodyBindingCollector<'a> {
    fn visit_binding_identifier(&mut self, identifier: &BindingIdentifier<'a>) {
        self.names.insert(identifier.name.as_str());
    }

    fn visit_function(&mut self, function: &Function<'a>, _flags: oxc_syntax::scope::ScopeFlags) {
        if function.r#type == FunctionType::FunctionDeclaration
            && let Some(identifier) = &function.id
        {
            self.names.insert(identifier.name.as_str());
        }
    }

    fn visit_arrow_function_expression(&mut self, _arrow: &ArrowFunctionExpression<'a>) {}

    fn visit_class(&mut self, class: &Class<'a>) {
        if let Some(identifier) = &class.id {
            self.names.insert(identifier.name.as_str());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use oxc_codegen::Codegen;

    #[test]
    fn moved_formals_and_late_patterns_match_reanalysis() {
        use crate::semantic::edit::{Effect, snapshot};
        for src in [
            "function f({x},y){return ()=>x+y}",
            "function f([a,,b],{x,...y}){return [a,b,x,y]}",
            "function f({x}){function g({x}){return x}return g(x)}",
            "function f(a,{x}){a++;return a+x+free}",
        ] {
            for lower in [false, true] {
                let allocator = Allocator::default();
                let mut program = Parser::new(&allocator, src, SourceType::mjs())
                    .parse()
                    .program;
                let built = oxc_semantic::SemanticBuilder::new()
                    .with_build_nodes(true)
                    .build(&program);
                let plan = prepare_ast(src, &built.semantic).unwrap();
                assert!(plan.editable(&built.semantic), "{src}");
                let mut graph = built.semantic.into_scoping();
                run_with_graph(&allocator, &mut program, plan, Some(&mut graph)).unwrap();
                if lower {
                    let (patterns, _) = super::super::destructuring::prepare_live(
                        &program,
                        None,
                        std::iter::empty(),
                        Default::default(),
                        Some(&graph),
                    )
                    .unwrap();
                    let (_, _, effect) = super::super::destructuring::run_with_graph(
                        &allocator,
                        &mut program,
                        patterns,
                        Some(&mut graph),
                    )
                    .unwrap();
                    assert_eq!(effect, Effect::Updated);
                }
                let incremental = snapshot(&program, &graph);
                let rebuilt = oxc_semantic::SemanticBuilder::new()
                    .with_build_nodes(true)
                    .build(&program);
                assert_eq!(
                    incremental,
                    snapshot(&program, rebuilt.semantic.scoping()),
                    "{src}, lower={lower}"
                );
            }
        }
    }

    #[test]
    fn ordinary_default_parameter_mutates_in_place() {
        let source = "function read(value = 1) { return value; }";
        let allocator = Allocator::default();
        let parsed = Parser::new(&allocator, source, SourceType::default()).parse();
        let mut program = parsed.program;
        let semantic = oxc_semantic::SemanticBuilder::new()
            .with_build_nodes(true)
            .build(&program);
        let plan = prepare_ast(source, &semantic.semantic).unwrap();
        assert_eq!(plan.functions.len(), 1);
        assert!(run_ast(&allocator, &mut program, plan).unwrap());
        assert_eq!(
            Codegen::new().build(&program).code,
            "function read() {\n\tlet value = arguments.length > 0 && arguments[0] !== void 0 ? arguments[0] : 1;\n\treturn value;\n}\n"
        );
    }

    #[test]
    fn ordinary_rest_parameter_mutates_in_place() {
        let source = "function collect(head, ...tail) { return [head, tail]; }";
        let allocator = Allocator::default();
        let parsed = Parser::new(&allocator, source, SourceType::default()).parse();
        let mut program = parsed.program;
        let semantic = oxc_semantic::SemanticBuilder::new()
            .with_build_nodes(true)
            .build(&program);
        let plan = prepare_ast(source, &semantic.semantic).unwrap();
        assert_eq!(plan.functions.len(), 1);
        assert!(run_ast(&allocator, &mut program, plan).unwrap());
        let code = Codegen::new().build(&program).code;
        assert!(code.starts_with("function collect(_arg)"), "{code}");
        assert!(code.contains("let head = _arg;"), "{code}");
        assert!(code.contains("tail = []"), "{code}");
        assert!(code.contains("tail[_key - 1] = arguments[_key]"), "{code}");
    }

    #[test]
    fn ordinary_parameter_scope_wrapper_mutates_in_place() {
        let source = "let body = 2; function read(value = body) { let body = 1; return value; }";
        let allocator = Allocator::default();
        let parsed = Parser::new(&allocator, source, SourceType::default()).parse();
        let mut program = parsed.program;
        let semantic = oxc_semantic::SemanticBuilder::new()
            .with_build_nodes(true)
            .build(&program);
        let plan = prepare_ast(source, &semantic.semantic).unwrap();
        assert_eq!(plan.functions.len(), 1);
        assert!(run_ast(&allocator, &mut program, plan).unwrap());
        let code = Codegen::new().build(&program).code;
        assert!(code.contains("let value = arguments.length"));
        assert!(code.contains("return (() =>"));
        assert!(code.contains("})()"));
    }

    #[test]
    fn no_capture_arrow_parameter_mutates_in_place() {
        let source = "const read = (value = 1, ...rest) => value + rest.length;";
        let allocator = Allocator::default();
        let parsed = Parser::new(&allocator, source, SourceType::default()).parse();
        let mut program = parsed.program;
        let semantic = oxc_semantic::SemanticBuilder::new()
            .with_build_nodes(true)
            .build(&program);
        let plan = prepare_ast(source, &semantic.semantic).unwrap();
        assert_eq!(plan.arrows.len(), 1);
        assert!(run_ast(&allocator, &mut program, plan).unwrap());
        let code = Codegen::new().build(&program).code;
        assert!(code.contains("const read = function()"));
        assert!(code.contains("let value = arguments.length"));
        assert!(code.contains("rest = []"), "{code}");
        assert!(code.contains("return value + rest.length"));
    }

    #[test]
    fn parameter_plans_distinguish_shared_source_anchors() {
        struct SharedAnchors;
        impl<'a> VisitMut<'a> for SharedAnchors {
            fn visit_span(&mut self, span: &mut Span) {
                *span = Span::default();
            }
        }
        let source = "function a(x,y=1){return y;} function b(z=2){return z;} const c=(w,q=3)=>q; const d=(r=4)=>r; function e({x=y},y){} function f({x=y}){}";
        let allocator = Allocator::default();
        let mut parsed = Parser::new(&allocator, source, SourceType::default()).parse();
        SharedAnchors.visit_program(&mut parsed.program);
        let semantic = oxc_semantic::SemanticBuilder::new()
            .with_build_nodes(true)
            .build(&parsed.program);
        let plan = prepare_ast(source, &semantic.semantic).unwrap();
        drop(semantic);
        // Moving nodes must not associate them with a sibling's plan.
        parsed.program.body.swap(0, 1);
        parsed.program.body.swap(2, 3);
        parsed.program.body.swap(4, 5);
        assert!(run_ast(&allocator, &mut parsed.program, plan).unwrap());
        let code = Codegen::new().build(&parsed.program).code;
        assert!(code.contains("function b()"), "{code}");
        assert!(!code.contains("function a()"), "{code}");
        assert_eq!(code.matches("_parameterValue(y,").count(), 1, "{code}");
        assert!(code.contains("let { x = y }"), "{code}");
        for fallback in [" : 1", " : 2", " : 3", " : 4"] {
            assert!(code.contains(fallback), "{code}");
        }
    }

    #[test]
    fn lexical_captures_distinguish_expressions_with_shared_source_anchors() {
        struct SharedAnchors;
        impl<'a> VisitMut<'a> for SharedAnchors {
            fn visit_this_expression(&mut self, expression: &mut oxc_ast::ast::ThisExpression) {
                expression.span = Span::default();
            }
        }

        let source = "function outer(){return (value=1)=>[this.x,function(){return this.x;}];}";
        let allocator = Allocator::default();
        let parsed = Parser::new(&allocator, source, SourceType::default()).parse();
        let mut program = parsed.program;
        SharedAnchors.visit_program(&mut program);
        let semantic = oxc_semantic::SemanticBuilder::new()
            .with_build_nodes(true)
            .build(&program);
        assert!(semantic.diagnostics.is_empty());
        let plan = prepare_ast(source, &semantic.semantic).unwrap();
        assert!(run_ast(&allocator, &mut program, plan).unwrap());
        let code = Codegen::new().build(&program).code;
        assert_eq!(code.matches("_this.x").count(), 1, "{code}");
        assert!(code.contains("return this.x;"), "{code}");
    }

    #[test]
    fn lexical_arrow_captures_mutate_in_place() {
        let source =
            "function outer(){return (value=1)=>this.x+value+arguments.length+new.target;}";
        let allocator = Allocator::default();
        let parsed = Parser::new(&allocator, source, SourceType::default()).parse();
        let mut program = parsed.program;
        let semantic = oxc_semantic::SemanticBuilder::new()
            .with_build_nodes(true)
            .build(&program);
        let plan = prepare_ast(source, &semantic.semantic).unwrap();
        assert_eq!(plan.arrows.len(), 1);
        assert_eq!(plan.hoists.len(), 1);
        assert!(run_ast(&allocator, &mut program, plan).unwrap());
        let code = Codegen::new().build(&program).code;
        assert!(code.contains("var _this = this"));
        assert!(code.contains("_arguments = typeof arguments"));
        assert!(code.contains("_newtarget = new.target"));
        assert!(code.contains("function()"));
        assert!(code.contains("_this.x + value + _arguments.length + _newtarget"));
    }

    #[test]
    fn nested_arrows_share_one_lexical_capture() {
        let source = "function outer(){return (a=1)=>(b=2)=>this.x+a+b;}";
        let allocator = Allocator::default();
        let parsed = Parser::new(&allocator, source, SourceType::default()).parse();
        let mut program = parsed.program;
        let semantic = oxc_semantic::SemanticBuilder::new()
            .with_build_nodes(true)
            .build(&program);
        let plan = prepare_ast(source, &semantic.semantic).unwrap();
        assert_eq!(plan.arrows.len(), 2);
        assert_eq!(plan.hoists.values().map(Vec::len).sum::<usize>(), 1);
        assert!(run_ast(&allocator, &mut program, plan).unwrap());
        let code = Codegen::new().build(&program).code;
        assert_eq!(code.matches(" = this").count(), 1, "{code}");
        assert!(code.contains("_this.x"), "{code}");
    }

    #[test]
    fn lexical_arrow_captures_include_parameter_initializers() {
        let source = "function outer(){return (value=this.x)=>value;}";
        let allocator = Allocator::default();
        let parsed = Parser::new(&allocator, source, SourceType::default()).parse();
        let mut program = parsed.program;
        let semantic = oxc_semantic::SemanticBuilder::new()
            .with_build_nodes(true)
            .build(&program);
        let plan = prepare_ast(source, &semantic.semantic).unwrap();
        assert_eq!(plan.arrows.len(), 1);
        assert_eq!(plan.hoists.len(), 1);
        assert!(run_ast(&allocator, &mut program, plan).unwrap());
        let code = Codegen::new().build(&program).code;
        assert!(code.contains("var _this = this"));
        assert!(code.contains("_this.x"));
    }

    #[test]
    fn sibling_arrow_facts_preserve_all_arrows() {
        let source = (0..128)
            .map(|index| format!("const a{index} = (value = 1) => this.x + value;"))
            .collect::<String>();
        let allocator = Allocator::default();
        let parsed = Parser::new(&allocator, &source, SourceType::default()).parse();
        let semantic = oxc_semantic::SemanticBuilder::new()
            .with_build_nodes(true)
            .build(&parsed.program);
        let (facts, _, _) = collect_lexical_facts(&semantic.semantic);
        assert_eq!(facts.len(), 128);
        assert!(facts.values().all(|facts| facts.this_nodes.len() == 1));
    }

    #[test]
    fn wrapper_planning_uses_parameter_references() {
        let wrapper = |source: &str| {
            let allocator = Allocator::default();
            let parsed = Parser::new(&allocator, source, SourceType::default()).parse();
            let semantic = oxc_semantic::SemanticBuilder::new()
                .with_build_nodes(true)
                .build(&parsed.program);
            let plan = prepare_ast(source, &semantic.semantic).unwrap();
            plan.functions.values().next().unwrap().wrapper
        };
        assert!(!wrapper(
            "function read(value = object.body) { let body = 1; return value; }"
        ));
        assert!(!wrapper(
            "function read(value = 'body') { let body = 1; return value; }"
        ));
        assert!(!wrapper(
            "function read(value = /* body */ 1) { let body = 1; return value; }"
        ));
        assert!(wrapper(
            "function read(value = café) { let café = 1; return value; }"
        ));
        assert!(!wrapper(
            "function read(value = somebody) { let body = 1; return value; }"
        ));
        assert!(wrapper(
            "function read(value = $body) { let $body = 1; return value; }"
        ));
    }

    #[test]
    fn nested_arrow_facts_share_the_outer_capture_without_crossing_functions() {
        let collect = |source: &str| {
            let allocator = Allocator::default();
            let parsed = Parser::new(&allocator, source, SourceType::default()).parse();
            let semantic = oxc_semantic::SemanticBuilder::new()
                .with_build_nodes(true)
                .build(&parsed.program);
            let (facts, _, _) = collect_lexical_facts(&semantic.semantic);
            facts
                .values()
                .map(|facts| {
                    (
                        facts.this_nodes.len(),
                        facts.arguments_nodes.len(),
                        facts.new_target_nodes.len(),
                    )
                })
                .collect::<Vec<_>>()
        };
        let mut nested = collect("const read = (a = 1) => (b = 2) => this;");
        nested.sort_unstable();
        assert_eq!(nested, [(0, 0, 0), (1, 0, 0)]);
        assert_eq!(
            collect("const read = (a = 1) => function () { return this; };"),
            [(0, 0, 0)]
        );
        assert_eq!(
            collect("const read = (arguments = 1) => arguments;"),
            [(0, 0, 0)]
        );
        assert_eq!(
            collect("const read = (value = 1) => (arguments) => arguments;"),
            [(0, 0, 0)]
        );
    }

    #[test]
    fn wrapper_collision_handles_many_bindings_and_initializer_names() {
        let initializer = (0..1_024)
            .map(|index| format!("outside{index}"))
            .collect::<Vec<_>>()
            .join("+");
        let bindings = (0..1_024)
            .map(|index| format!("let body{index}={index};"))
            .collect::<String>();
        let source = format!("function read(value={initializer}){{{bindings}return value;}}");
        let allocator = Allocator::default();
        let parsed = Parser::new(&allocator, &source, SourceType::default()).parse();
        let semantic = oxc_semantic::SemanticBuilder::new()
            .with_build_nodes(true)
            .build(&parsed.program);
        let plan = prepare_ast(&source, &semantic.semantic).unwrap();
        assert_eq!(plan.functions.len(), 1);
    }
}
