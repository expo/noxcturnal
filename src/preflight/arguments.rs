//! Transport a lexical arguments binding when a value snapshot would be unsafe.
//!
//! The reference cell is created at the arrow expression, before parameter or
//! async lowering changes that arrow's implicit arguments environment. Its
//! accessors close over the original binding, including later writes and eval.
use super::helpers::CustomHelperRequests;
use crate::generated::inline_helpers::INLINE_TO_PROPERTY_KEY_HELPER_DESCRIPTOR;
use oxc_allocator::{Allocator, CloneIn, GetAllocator, TakeIn};
use oxc_ast::{AstKind, ast::*, builder::AstBuilder};
use oxc_ast_visit::{VisitMut, walk_mut};
use oxc_parser::Parser;
use oxc_semantic::{NodeId, Semantic};
use oxc_span::{GetSpan, SourceType, Span};
use oxc_syntax::{
    operator::{AssignmentOperator, UnaryOperator},
    reference::ReferenceId,
};
use rustc_hash::{FxHashMap, FxHashSet};

use super::options::NativePreflightOptions;

pub(super) struct Plan {
    groups: FxHashMap<NodeId, FxHashSet<NodeId>>,
    reserved: FxHashSet<String>,
    names: ArrowNames,
    inline_helpers: bool,
}

// Both lexical arguments transport and super forwarding replace an arrow
// expression with a call. Preserve NamedEvaluation at that original site.
#[derive(Default)]
pub(super) struct ArrowNames {
    names: FxHashMap<NodeId, InferredName>,
    keys: FxHashMap<NodeId, String>,
    key_helper: String,
}

enum InferredName {
    Static(String),
    Key(String),
}

fn selected_arrow(arrow: &ArrowFunctionExpression<'_>, options: &NativePreflightOptions) -> bool {
    let parameters = options.parameters == Some(true)
        || (options.object_rest_spread == Some(true)
            && super::parameters::parameters_have_object_rest(&arrow.params));
    (parameters
        && (arrow.params.rest.is_some()
            || arrow.params.items.iter().any(|p| {
                p.initializer.is_some()
                    || !matches!(p.pattern, BindingPattern::BindingIdentifier(_))
            })))
        || (options.async_functions == Some(true) && arrow.r#async)
}

/// Conservative hint for explicit arguments captures and their optional async
/// node store. Escapes can spell the identifier, so keep them.
/// This controls optional analysis storage, never node or binding identity.
pub(super) fn may_need_capture(source: &str, options: &NativePreflightOptions) -> bool {
    selected(options) && (source.contains("arguments") || source.contains('\\'))
}

fn selected(options: &NativePreflightOptions) -> bool {
    options.parameters == Some(true)
        || options.object_rest_spread == Some(true)
        || options.async_functions == Some(true)
}

fn references_named<'s>(
    semantic: &'s Semantic<'_>,
    name: &'s str,
) -> impl Iterator<Item = ReferenceId> + 's {
    let scoping = semantic.scoping();
    scoping
        .root_unresolved_references()
        .get(name)
        .into_iter()
        .flatten()
        .copied()
        .chain(
            scoping
                .symbol_ids()
                .filter(move |symbol| scoping.symbol_name(*symbol) == name)
                .flat_map(|symbol| scoping.get_resolved_reference_ids(symbol).iter().copied()),
        )
}

fn direct_evals<'s>(semantic: &'s Semantic<'_>) -> impl Iterator<Item = NodeId> + 's {
    references_named(semantic, "eval")
        .filter_map(|id| {
            let id = semantic.scoping().get_reference(id).node_id();
            let parent = semantic.nodes().ancestor_ids(id).find(|id| !matches!(
                semantic.nodes().kind(*id), AstKind::ParenthesizedExpression(_)))?;
            let AstKind::CallExpression(call) = semantic.nodes().kind(parent) else { return None; };
            (!call.optional && matches!(call.callee.get_inner_expression(), Expression::Identifier(id) if id.name == "eval"))
                .then_some(parent)
        })
}

pub(super) fn prepare(semantic: &Semantic<'_>, options: &NativePreflightOptions) -> Option<Plan> {
    let nodes = semantic.nodes();
    let scoping = semantic.scoping();
    if !selected(options) {
        return None;
    }
    let mut references = references_named(semantic, "arguments").peekable();
    references.peek()?;
    // Implicit arguments bindings can change only through writes/eval in their
    // own ordinary-function environment. An unrelated function must not force
    // reference cells throughout the file. Explicit arguments symbols always
    // use live transport (including deferred lexical initialization).
    let provider = |id| {
        nodes
            .ancestor_ids(id)
            .find(|id| matches!(nodes.kind(*id), AstKind::Function(_)))
    };
    let live: FxHashSet<_> = scoping
        .root_unresolved_references()
        .get("arguments")
        .into_iter()
        .flatten()
        .filter_map(|id| {
            let reference = scoping.get_reference(*id);
            reference.is_write().then(|| provider(reference.node_id()))
        })
        .chain(direct_evals(semantic).map(provider))
        .collect();
    let mut groups: FxHashMap<NodeId, FxHashSet<NodeId>> = FxHashMap::default();
    for reference_id in references {
        let reference = scoping.get_reference(reference_id);
        let id = reference.node_id();
        let declaration = reference
            .symbol_id()
            .map(|symbol| scoping.symbol_declaration(symbol));
        let mut owner = None;
        let mut provider_is_program = true;
        for ancestor in nodes.ancestor_ids(id) {
            if matches!(nodes.kind(ancestor), AstKind::Function(_)) {
                provider_is_program = false;
                break;
            }
            if matches!(nodes.kind(ancestor), AstKind::ArrowFunctionExpression(arrow) if selected_arrow(arrow, options))
            {
                if declaration.is_some_and(|decl| {
                    decl == ancestor || nodes.ancestor_ids(decl).any(|id| id == ancestor)
                }) {
                    break;
                }
                owner = Some(ancestor);
            }
        }
        let Some(owner) = owner else {
            continue;
        };
        let crosses_evaluation_boundary = nodes
            .ancestor_ids(owner)
            .take_while(|ancestor| {
                !matches!(
                    nodes.kind(*ancestor),
                    AstKind::Program(_)
                        | AstKind::FunctionBody(_)
                        | AstKind::BlockStatement(_)
                        | AstKind::StaticBlock(_)
                        | AstKind::SwitchCase(_)
                )
            })
            .any(|ancestor| {
                matches!(
                    nodes.kind(ancestor),
                    AstKind::WithStatement(_)
                        | AstKind::ForStatement(_)
                        | AstKind::ForOfStatement(_)
                        | AstKind::ForInStatement(_)
                        | AstKind::WhileStatement(_)
                        | AstKind::DoWhileStatement(_)
                        | AstKind::IfStatement(_)
                        | AstKind::ConditionalExpression(_)
                        | AstKind::LogicalExpression(_)
                        | AstKind::SequenceExpression(_)
                        | AstKind::FormalParameter(_)
                )
            });
        if declaration.is_some()
            || live.contains(&provider(id))
            || provider_is_program
            || crosses_evaluation_boundary
        {
            groups.entry(owner).or_default().insert(id);
        }
    }
    if groups.is_empty() {
        return None;
    }
    let mut reserved = super::reserved_names(scoping);
    let names = ArrowNames::prepare(semantic, groups.keys().copied(), &mut reserved);
    Some(Plan {
        groups,
        reserved,
        names,
        inline_helpers: options.helpers_mode.as_deref() == Some("inline"),
    })
}

impl ArrowNames {
    pub(super) fn prepare(
        semantic: &Semantic<'_>,
        ids: impl Iterator<Item = NodeId>,
        reserved: &mut FxHashSet<String>,
    ) -> Self {
        let nodes = semantic.nodes();
        let mut keys = FxHashMap::default();
        let mut names = FxHashMap::default();
        // Computed names must use the same normalized key as the original property.
        // Save only the primitive key; coercing a raw object twice can run user code.
        for id in ids {
            let Some(parent) = nodes
                .ancestor_ids(id)
                .find(|id| !matches!(nodes.kind(*id), AstKind::ParenthesizedExpression(_)))
            else {
                continue;
            };
            if let AstKind::ObjectProperty(property) = nodes.kind(parent)
                && property.computed
                && property.key.static_name().is_none()
            {
                let key = super::reserve_generated_name("_argumentsKey", reserved);
                names.insert(id, InferredName::Key(key.clone()));
                keys.insert(parent, key);
                continue;
            }
            let name = match nodes.kind(parent) {
                AstKind::VariableDeclarator(decl) => decl
                    .id
                    .get_binding_identifier()
                    .map(|id| id.name.to_string()),
                AstKind::AssignmentExpression(assign) => match &assign.left {
                    AssignmentTarget::AssignmentTargetIdentifier(id) => Some(id.name.to_string()),
                    _ => None,
                },
                AstKind::ObjectProperty(property) if !property.method => property
                    .key
                    .static_name()
                    .filter(|name| property.computed || name != "__proto__")
                    .map(|name| name.into_owned()),
                AstKind::FormalParameter(parameter) => parameter
                    .pattern
                    .get_binding_identifier()
                    .map(|id| id.name.to_string()),
                AstKind::AssignmentPattern(pattern) => pattern
                    .left
                    .get_binding_identifier()
                    .map(|id| id.name.to_string()),
                AstKind::AssignmentTargetWithDefault(pattern) => match &pattern.binding {
                    AssignmentTarget::AssignmentTargetIdentifier(id) => Some(id.name.to_string()),
                    _ => None,
                },
                AstKind::AssignmentTargetPropertyIdentifier(property) => {
                    Some(property.binding.name.to_string())
                }
                AstKind::PropertyDefinition(property) => match &property.key {
                    PropertyKey::PrivateIdentifier(id) => Some(format!("#{}", id.name)),
                    key => key.static_name().map(|name| name.into_owned()),
                },
                AstKind::ExportDefaultDeclaration(_) => Some("default".into()),

                _ => None,
            };
            if let Some(name) = name {
                names.insert(id, InferredName::Static(name));
            }
        }
        let key_helper = if keys.is_empty() {
            String::new()
        } else {
            super::reserve_generated_name("_toPropertyKey", reserved)
        };
        Self {
            names,
            keys,
            key_helper,
        }
    }

    pub(super) fn materialize<'a>(
        &self,
        allocator: &'a Allocator,
        program: &mut Program<'a>,
        inline_helpers: bool,
    ) -> CustomHelperRequests {
        let mut requests = CustomHelperRequests::default();
        if !self.keys.is_empty() {
            requests.materialize_generated(
                &INLINE_TO_PROPERTY_KEY_HELPER_DESCRIPTOR,
                inline_helpers,
                &[("_toPropertyKey", &self.key_helper)],
            );
            let mut declarations: Vec<_> = self.keys.values().cloned().collect();
            declarations.sort();
            let source = allocator.alloc_str(&format!("var {};", declarations.join(",")));
            let mut parsed = Parser::new(allocator, source, SourceType::cjs()).parse();
            assert!(parsed.diagnostics.is_empty());
            let mut declaration = parsed.program.body.remove(0);
            Anchors(Span::new(0, 0)).visit_statement(&mut declaration);
            program.body.insert(0, declaration);
        }
        requests
    }

    pub(super) fn capture_key<'a>(
        &mut self,
        allocator: &'a Allocator,
        property: &mut ObjectProperty<'a>,
    ) {
        if let Some(key) = self.keys.remove(&property.node_id.get()) {
            let ast = AstBuilder::new(allocator);
            let span = property.key.span();
            let original = property.key.take_in(&ast).into_expression();
            let normalized = Expression::new_call_expression(
                span,
                Expression::new_identifier(span, allocator.alloc_str(&self.key_helper), &ast),
                None::<oxc_allocator::Box<'a, TSTypeParameterInstantiation<'a>>>,
                [Argument::from(original)],
                false,
                &ast,
            );
            property.key = PropertyKey::from(Expression::new_assignment_expression(
                span,
                AssignmentOperator::Assign,
                AssignmentTarget::new_assignment_target_identifier(
                    span,
                    allocator.alloc_str(&key),
                    &ast,
                ),
                normalized,
                &ast,
            ));
        }
    }

    pub(super) fn take<'a>(
        &mut self,
        allocator: &'a Allocator,
        id: NodeId,
        span: Span,
    ) -> Option<Expression<'a>> {
        let name = self.names.remove(&id)?;
        let ast = AstBuilder::new(allocator);
        let key = match name {
            InferredName::Static(name) => {
                Expression::new_string_literal(span, allocator.alloc_str(&name), None, &ast)
            }
            InferredName::Key(name) => {
                Expression::new_identifier(span, allocator.alloc_str(&name), &ast)
            }
        };
        Some(key)
    }
}

pub(super) fn run<'a>(
    allocator: &'a Allocator,
    program: &mut Program<'a>,
    plan: Plan,
) -> CustomHelperRequests {
    let requests = plan
        .names
        .materialize(allocator, program, plan.inline_helpers);
    Capture {
        allocator,
        groups: plan.groups,
        reserved: plan.reserved,
        names: plan.names,

        templates: FxHashMap::default(),
    }
    .visit_program(program);
    requests
}

#[derive(Default)]
pub(super) struct CallForwarders<'a> {
    templates: FxHashMap<(usize, bool), Expression<'a>>,
}

impl<'a> CallForwarders<'a> {
    /// A concise method supplies its own arguments without making the result
    /// constructible. Keep the original arrow outside the method so super, this,
    /// new.target and authored arguments still resolve in the enclosing scope.
    /// Returning directly also forwards an async arrow's original promise.
    pub(super) fn wrap(
        &mut self,
        allocator: &'a Allocator,
        span: Span,
        invoke: Expression<'a>,
        key: Expression<'a>,
        arity: usize,
    ) -> Expression<'a> {
        let is_async =
            matches!(&invoke, Expression::ArrowFunctionExpression(arrow) if arrow.r#async);
        let template = self.templates.entry((arity, is_async)).or_insert_with(|| {
            let params = (0..arity)
                .map(|index| format!("a{index}"))
                .collect::<Vec<_>>()
                .join(",");
            let comma = if arity == 0 { "" } else { "," };
            let method = format!("({{[key]({params}){{return invoke(arguments{comma}{params})}}}})[key]");
            // An async method would adopt the promise and delay fulfillment.
            // Keep the direct return and give the method the invoke arrow's
            // prototype. Use a literal so a local Object cannot shadow us.
            let factory = if is_async {
                format!("((invoke,key)=>{{const O=({{}}).constructor,fn={method},proto=O.getPrototypeOf(invoke);if(typeof O.setPrototypeOf==='function')O.setPrototypeOf(fn,proto);else if('__proto__' in fn)fn.__proto__=proto;return fn}})")
            } else {
                format!("((invoke,key)=>{method})")
            };
            let source = allocator.alloc_str(&factory);
            Parser::new(allocator, source, SourceType::cjs())
                .parse_expression()
                .expect("generated parameter forwarder must parse")
        });
        // Only the generated factory is cloned. Keep user nodes in their
        // original semantic snapshot for subsequent nested arrow lowering.
        let mut factory = template.clone_in(allocator);
        Anchors(Span::new(span.start, span.start)).visit_expression(&mut factory);
        let ast = AstBuilder::new(allocator);
        Expression::new_call_expression(
            span,
            factory,
            None::<oxc_allocator::Box<'a, TSTypeParameterInstantiation<'a>>>,
            [Argument::from(invoke), Argument::from(key)],
            false,
            &ast,
        )
    }
}

pub(super) struct Anchors(pub(super) Span);
impl VisitMut<'_> for Anchors {
    fn visit_span(&mut self, span: &mut Span) {
        *span = self.0;
    }
}

struct Capture<'a> {
    allocator: &'a Allocator,
    groups: FxHashMap<NodeId, FxHashSet<NodeId>>,
    reserved: FxHashSet<String>,
    names: ArrowNames,
    templates: FxHashMap<u8, Expression<'a>>,
}
impl<'a> VisitMut<'a> for Capture<'a> {
    fn visit_object_property(&mut self, property: &mut ObjectProperty<'a>) {
        self.names.capture_key(self.allocator, property);
        walk_mut::walk_object_property(self, property);
    }

    fn visit_expression(&mut self, expression: &mut Expression<'a>) {
        let original_id = expression.node_id();
        let Some(references) = self.groups.remove(&original_id) else {
            walk_mut::walk_expression(self, expression);
            return;
        };
        let ast = AstBuilder::new(self.allocator);
        let name = super::reserve_generated_name("_argumentsRef", &mut self.reserved);
        let cell: &'a str = self.allocator.alloc_str(&name);
        let mut rewriter = References {
            ast: AstBuilder::new(self.allocator),
            loop_helper: None,
            lookup: |id: NodeId| references.contains(&id).then_some(cell),
            writes: false,
            deletes: false,
            types: false,
        };
        rewriter.visit_expression(expression);
        let operations = u8::from(rewriter.writes)
            | (u8::from(rewriter.types) << 1)
            | (u8::from(rewriter.deletes) << 2);
        let writes = rewriter.writes;
        let types = rewriter.types;
        let deletes = rewriter.deletes;
        walk_mut::walk_expression(self, expression);
        // Parse each operation shape once per allocator. Generated templates
        // have no semantic IDs; clones receive the current expression's anchors.
        let template = self.templates.entry(operations).or_insert_with(|| {
            // Allocate only the operations the original references use. Lexical
            // arrows transport arguments; accessor methods have their own binding.
            let mut parameters = vec!["get"];
            let mut arguments = vec!["() => arguments"];
            let mut properties = vec!["get value(){return get()}"];
            if writes {
                parameters.push("set");
                arguments.push("v => arguments = v");
                properties.push("set value(v){set(v)}");
            }
            if types {
                parameters.push("type");
                arguments.push("() => typeof arguments");
                properties.push("type");
            }
            if deletes {
                parameters.push("del");
                arguments.push("() => delete arguments");
                properties.push("del");
            }
            let source = self.allocator.alloc_str(&format!(
                "((capture) => null)((({}) => ({{{}}}))({}))",
                parameters.join(","),
                properties.join(","),
                arguments.join(",")
            ));
            let parsed = Parser::new(self.allocator, source, SourceType::cjs()).parse();
            assert!(
                parsed.diagnostics.is_empty(),
                "generated arguments capture must parse"
            );
            let mut body = parsed.program.body;
            let Statement::ExpressionStatement(statement) = body.remove(0) else {
                unreachable!()
            };
            statement.unbox().expression
        });
        let mut wrapper = template.clone_in(self.allocator);
        // New nodes have no semantic IDs yet. Give them mapping provenance only;
        // the caller rebuilds semantics before another identity-sensitive pass.
        Anchors(Span::new(expression.span().start, expression.span().start))
            .visit_expression(&mut wrapper);
        let Expression::CallExpression(call) = &mut wrapper else {
            unreachable!()
        };
        let Expression::ArrowFunctionExpression(factory) = call.callee.get_inner_expression_mut()
        else {
            unreachable!()
        };
        let BindingPattern::BindingIdentifier(binding) = &mut factory.params.items[0].pattern
        else {
            unreachable!()
        };
        binding.name = self.allocator.alloc_str(&name).into();
        let mut value = expression.take_in(&ast);
        if let Some(key) = self.names.take(self.allocator, original_id, value.span()) {
            name_value(&ast, &mut value, key);
        }
        factory.body = ArrowFunctionBody::from(value);
        *expression = wrapper;
    }
}

// Property initialization performs NamedEvaluation before class static
// elements run, without introducing a self-binding. The key must already
// be normalized and safe to read twice.
pub(super) fn name_value<'a>(
    ast: &AstBuilder<'a>,
    value: &mut Expression<'a>,
    key: Expression<'a>,
) {
    let span = value.span();
    let object = Expression::new_object_expression(
        span,
        [ObjectPropertyKind::new_object_property(
            span,
            PropertyKind::Init,
            PropertyKey::from(key.clone_in(ast.allocator())),
            value.take_in(ast),
            false,
            false,
            true,
            ast,
        )],
        ast,
    );
    *value = Expression::new_computed_member_expression(span, object, key, false, ast);
}

// ForIn/OfHeadEvaluation creates a separate, never initialized environment.
// Identify references before any pass moves the declaration into the body.
// An accessor preserves GetValue/PutValue timing even for deferred writes.
#[derive(Default)]
pub(super) struct LoopHeads {
    references: FxHashMap<NodeId, String>,
    helper: String,
}

impl LoopHeads {
    pub(super) fn prepare<'s>(
        semantic: &Semantic<'_>,
        options: &NativePreflightOptions,
        helpers: impl Iterator<Item = &'s str>,
    ) -> Option<Self> {
        let mut plan = Self::default();
        // Each for-in/of owns a scope. Skip empty scopes and avoid a
        // second scan of the full AST on files without lexical loop heads.
        let scoping = semantic.scoping();
        for (scope, bindings) in scoping.iter_bindings() {
            if bindings.is_empty() {
                continue;
            }
            let (left, right, lower_loop) = match semantic.nodes().kind(scoping.get_node_id(scope))
            {
                AstKind::ForOfStatement(stmt) => (
                    &stmt.left,
                    &stmt.right,
                    if stmt.r#await {
                        options.async_generator_functions == Some(true)
                    } else {
                        options.for_of == Some(true)
                    },
                ),
                AstKind::ForInStatement(stmt) => (&stmt.left, &stmt.right, false),
                _ => continue,
            };
            let ForStatementLeft::VariableDeclaration(decl) = left else {
                continue;
            };
            // In `for (let x of xs)` there is no reason to walk references
            // in the body when the bare iterable resolves outside the head.
            if let Expression::Identifier(id) = right
                && !bindings.contains_key(&id.name)
            {
                continue;
            }
            if lower_loop
                || options.block_scoping == Some(true)
                || (options.explicit_resource_management == Some(true) && decl.kind.is_using())
                || decl.declarations.iter().any(|item| {
                    (options.destructuring == Some(true)
                        && !matches!(item.id, BindingPattern::BindingIdentifier(_)))
                        || (options.object_rest_spread == Some(true)
                            && super::destructuring::binding_has_object_rest(&item.id))
                })
            {
                plan.collect(semantic, decl, right);
            }
        }
        if plan.references.is_empty() {
            return None;
        }
        let mut reserved = super::reserved_names(semantic.scoping());
        reserved.extend(helpers.map(str::to_owned));
        plan.reserve(&mut reserved);
        Some(plan)
    }

    fn collect(
        &mut self,
        semantic: &Semantic<'_>,
        decl: &VariableDeclaration<'_>,
        right: &Expression<'_>,
    ) {
        if decl.kind == VariableDeclarationKind::Var {
            return;
        }
        let nodes = semantic.nodes();
        let owner = nodes.parent_id(decl.node_id.get());
        oxc_ecmascript::BoundNames::bound_names(decl, &mut |binding| {
            let Some(symbol) = binding.symbol_id.get() else {
                return;
            };
            for reference in semantic.scoping().get_resolved_references(symbol) {
                let id = reference.node_id();
                if id == right.node_id()
                    || nodes
                        .ancestor_ids(id)
                        .take_while(|&parent| parent != owner)
                        .any(|parent| parent == right.node_id())
                {
                    self.references.insert(id, binding.name.to_string());
                }
            }
        });
    }

    fn reserve(&mut self, reserved: &mut FxHashSet<String>) {
        if !self.references.is_empty() {
            self.helper = super::reserve_generated_name("_loopHead", reserved);
        }
    }

    pub(super) fn apply<'a>(
        &self,
        allocator: &'a Allocator,
        program: &mut Program<'a>,
        requests: &mut CustomHelperRequests,
    ) {
        if self.references.is_empty() {
            return;
        }
        requests.materialize_custom(super::helpers::CustomHelper::LoopHead, &self.helper);
        References {
            ast: AstBuilder::new(allocator),
            loop_helper: Some(allocator.alloc_str(&self.helper)),
            lookup: |id: NodeId| {
                self.references
                    .get(&id)
                    .map(|name| allocator.alloc_str(name) as &str)
            },
            writes: false,
            deletes: false,
            types: false,
        }
        .visit_program(program);
    }
}

/// Route assignment, update and destructuring targets through a setter, keeping
/// the original target evaluation order and shorthand property keys.
pub(super) fn redirect_parameter_writes<'a>(
    allocator: &'a Allocator,
    params: &mut FormalParameters<'a>,
    writes: &FxHashMap<NodeId, &'a str>,
) {
    References {
        ast: AstBuilder::new(allocator),
        loop_helper: None,
        lookup: |id: NodeId| writes.get(&id).copied(),
        writes: false,
        deletes: false,
        types: false,
    }
    .visit_formal_parameters(params);
}

struct References<'a, F> {
    ast: AstBuilder<'a>,
    lookup: F,
    loop_helper: Option<&'a str>,
    writes: bool,
    deletes: bool,
    types: bool,
}
impl<'a, F: Fn(NodeId) -> Option<&'a str>> References<'a, F> {
    fn member(&self, span: Span, cell: &'a str, property: &str) -> MemberExpression<'a> {
        let object = if let Some(helper) = self.loop_helper {
            Expression::new_call_expression(
                span,
                Expression::new_identifier(span, helper, &self.ast),
                None::<oxc_allocator::Box<'a, TSTypeParameterInstantiation<'a>>>,
                [Argument::from(Expression::new_string_literal(
                    span, cell, None, &self.ast,
                ))],
                false,
                &self.ast,
            )
        } else {
            Expression::new_identifier(span, cell, &self.ast)
        };
        MemberExpression::new_static_member_expression(
            span,
            object,
            IdentifierName::new(span, self.ast.allocator().alloc_str(property), &self.ast),
            false,
            &self.ast,
        )
    }
    fn call(&self, span: Span, cell: &'a str, property: &str) -> Expression<'a> {
        Expression::new_call_expression(
            span,
            Expression::from(self.member(span, cell, property)),
            None::<oxc_allocator::Box<'a, TSTypeParameterInstantiation<'a>>>,
            [],
            false,
            &self.ast,
        )
    }
    fn preserve_assignment_name(&self, target: &AssignmentTarget<'a>, value: &mut Expression<'a>) {
        if let AssignmentTarget::AssignmentTargetIdentifier(id) = target
            && (self.lookup)(id.node_id.get()).is_some()
            && value
                .get_inner_expression()
                .is_anonymous_function_definition()
        {
            let key = Expression::new_string_literal(id.span, id.name, None, &self.ast);
            name_value(&self.ast, value, key);
        }
    }

    fn selected(&self, expression: &Expression<'a>) -> Option<&'a str> {
        let Expression::Identifier(id) = expression else {
            return None;
        };
        (self.lookup)(id.node_id.get())
    }
    fn value(&self, span: Span, cell: &'a str) -> Expression<'a> {
        Expression::from(self.member(span, cell, "value"))
    }
}
impl<'a, F: Fn(NodeId) -> Option<&'a str>> VisitMut<'a> for References<'a, F> {
    fn visit_expression(&mut self, expression: &mut Expression<'a>) {
        if let Some(cell) = self.selected(expression) {
            *expression = self.value(expression.span(), cell);
            return;
        }
        if let Expression::UnaryExpression(unary) = expression
            && let Some(cell) = self.selected(unary.argument.get_inner_expression())
        {
            match unary.operator {
                UnaryOperator::Typeof => {
                    self.types = true;
                    *expression = self.call(unary.span, cell, "type");
                    return;
                }
                UnaryOperator::Delete => {
                    self.deletes = true;
                    *expression = self.call(unary.span, cell, "del");
                    return;
                }
                _ => {}
            }
        }
        walk_mut::walk_expression(self, expression);
    }
    fn visit_call_expression(&mut self, call: &mut CallExpression<'a>) {
        if let Some(cell) = self.selected(call.callee.get_inner_expression()) {
            call.callee = Expression::new_sequence_expression(
                call.callee.span(),
                [
                    Expression::new_numeric_literal(
                        call.span,
                        0.0,
                        None,
                        NumberBase::Decimal,
                        &self.ast,
                    ),
                    self.value(call.callee.span(), cell),
                ],
                &self.ast,
            );
        }
        walk_mut::walk_call_expression(self, call);
    }
    fn visit_tagged_template_expression(&mut self, tag: &mut TaggedTemplateExpression<'a>) {
        if let Some(cell) = self.selected(tag.tag.get_inner_expression()) {
            tag.tag = Expression::new_sequence_expression(
                tag.tag.span(),
                [
                    Expression::new_numeric_literal(
                        tag.span,
                        0.0,
                        None,
                        NumberBase::Decimal,
                        &self.ast,
                    ),
                    self.value(tag.tag.span(), cell),
                ],
                &self.ast,
            );
        }
        walk_mut::walk_tagged_template_expression(self, tag);
    }
    fn visit_assignment_expression(&mut self, assignment: &mut AssignmentExpression<'a>) {
        if assignment.operator.is_assign() || assignment.operator.is_logical() {
            self.preserve_assignment_name(&assignment.left, &mut assignment.right);
        }
        walk_mut::walk_assignment_expression(self, assignment);
    }

    fn visit_assignment_target_with_default(
        &mut self,
        target: &mut AssignmentTargetWithDefault<'a>,
    ) {
        self.preserve_assignment_name(&target.binding, &mut target.init);
        walk_mut::walk_assignment_target_with_default(self, target);
    }

    fn visit_assignment_target(&mut self, target: &mut AssignmentTarget<'a>) {
        if let AssignmentTarget::AssignmentTargetIdentifier(id) = target
            && let Some(cell) = (self.lookup)(id.node_id.get())
        {
            self.writes = true;
            *target = AssignmentTarget::from(self.member(id.span, cell, "value"));
            return;
        }
        walk_mut::walk_assignment_target(self, target);
    }
    fn visit_simple_assignment_target(&mut self, target: &mut SimpleAssignmentTarget<'a>) {
        if let SimpleAssignmentTarget::AssignmentTargetIdentifier(id) = target
            && let Some(cell) = (self.lookup)(id.node_id.get())
        {
            self.writes = true;
            *target = SimpleAssignmentTarget::from(self.member(id.span, cell, "value"));
            return;
        }
        walk_mut::walk_simple_assignment_target(self, target);
    }
    fn visit_assignment_target_property(&mut self, property: &mut AssignmentTargetProperty<'a>) {
        if let AssignmentTargetProperty::AssignmentTargetPropertyIdentifier(shorthand) = property
            && (self.lookup)(shorthand.binding.node_id.get()).is_some()
        {
            super::block_scoping::expand_assignment_shorthand(self.ast.allocator(), property);
        }
        walk_mut::walk_assignment_target_property(self, property);
    }
    fn visit_object_property(&mut self, property: &mut ObjectProperty<'a>) {
        walk_mut::walk_object_property(self, property);
        if property.shorthand && !matches!(property.value, Expression::Identifier(_)) {
            property.shorthand = false;
        }
    }
}
