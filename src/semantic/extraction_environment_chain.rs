//! Optional chains retain one short-circuit boundary even when lexical members
//! become bridge operations. Node identities select operations; source ranges
//! below only assemble mapped operands in their original evaluation context.
use oxc_ast::{
    AstKind,
    ast::{ArrowFunctionBody, ChainElement, ChainExpression, Expression},
};
use oxc_span::{GetSpan, Span};
use oxc_syntax::operator::UnaryOperator;
use rustc_hash::{FxHashMap, FxHashSet};

use super::extraction_environment::{EnvironmentPart as Part, EnvironmentPlan, EnvironmentRewrite};

// Only compiler-authored snippets pass through this slot assembler. Source
// identifiers/property names are emitted as mapped leaves or ordinary text.
fn generated(code: String) -> Vec<Part> {
    let mut parts = Vec::new();
    let mut rest = code.as_str();
    while let Some(start) = rest.find("_extractionChain") {
        let digits = start + "_extractionChain".len();
        let end = digits
            + rest[digits..]
                .bytes()
                .take_while(u8::is_ascii_digit)
                .count();
        assert!(
            end > digits,
            "generated temporary must have an identity suffix"
        );
        if start > 0 {
            parts.push(Part::text(&rest[..start]));
        }
        parts.push(Part {
            temporary: Some(rest[start..end].into()),
            ..Part::default()
        });
        rest = &rest[end..];
    }
    if !rest.is_empty() {
        parts.push(Part::text(rest));
    }
    parts
}

fn mapped(span: Span, utf16: Option<&[u32]>) -> Span {
    utf16.map_or(span, |index| {
        Span::new(index[span.start as usize], index[span.end as usize])
    })
}

#[derive(Clone)]
enum Key {
    Static(String),
    Computed(Span),
    Private(String),
}
#[derive(Clone)]
enum Step {
    Member {
        id: u32,
        key: Key,
        optional: bool,
        super_object: bool,
    },
    Call {
        arguments: Vec<Span>,
        optional: bool,
    },
    NonNull,
}
#[derive(Clone)]
pub(super) struct ChainShape {
    id: u32,
    span: Span,
    base: Span,
    steps: Vec<Step>,
    parameter: bool,
    owner: Option<u32>,
}

impl ChainShape {
    pub(super) fn collect(chain: &ChainExpression<'_>, utf16: Option<&[u32]>) -> Self {
        let mut shape = Self {
            id: chain.node_id.get().index() as u32,
            span: mapped(chain.span, utf16),
            base: mapped(chain.span, utf16),
            steps: Vec::new(),
            parameter: false,
            owner: None,
        };
        match &chain.expression {
            ChainElement::CallExpression(call) => {
                shape.expression(&call.callee, utf16);
                shape.steps.push(Step::Call {
                    arguments: call
                        .arguments
                        .iter()
                        .map(|argument| mapped(argument.span(), utf16))
                        .collect(),
                    optional: call.optional,
                });
            }
            ChainElement::StaticMemberExpression(member) => {
                shape.expression(&member.object, utf16);
                shape.steps.push(Step::Member {
                    id: member.node_id.get().index() as u32,
                    key: Key::Static(member.property.name.to_string()),
                    optional: member.optional,
                    super_object: matches!(member.object, Expression::Super(_)),
                });
            }
            ChainElement::ComputedMemberExpression(member) => {
                shape.expression(&member.object, utf16);
                shape.steps.push(Step::Member {
                    id: member.node_id.get().index() as u32,
                    key: Key::Computed(mapped(member.expression.span(), utf16)),
                    optional: member.optional,
                    super_object: matches!(member.object, Expression::Super(_)),
                });
            }
            ChainElement::PrivateFieldExpression(member) => {
                shape.expression(&member.object, utf16);
                shape.steps.push(Step::Member {
                    id: member.node_id.get().index() as u32,
                    key: Key::Private(member.field.name.to_string()),
                    optional: member.optional,
                    super_object: false,
                });
            }
            ChainElement::TSNonNullExpression(node) => {
                shape.expression(&node.expression, utf16);
                shape.steps.push(Step::NonNull);
            }
        }
        shape
    }

    fn expression(&mut self, expression: &Expression<'_>, utf16: Option<&[u32]>) {
        match expression {
            Expression::CallExpression(call) => {
                self.expression(&call.callee, utf16);
                self.steps.push(Step::Call {
                    arguments: call
                        .arguments
                        .iter()
                        .map(|argument| mapped(argument.span(), utf16))
                        .collect(),
                    optional: call.optional,
                });
            }
            Expression::StaticMemberExpression(member) => {
                self.expression(&member.object, utf16);
                self.steps.push(Step::Member {
                    id: member.node_id.get().index() as u32,
                    key: Key::Static(member.property.name.to_string()),
                    optional: member.optional,
                    super_object: matches!(member.object, Expression::Super(_)),
                });
            }
            Expression::ComputedMemberExpression(member) => {
                self.expression(&member.object, utf16);
                self.steps.push(Step::Member {
                    id: member.node_id.get().index() as u32,
                    key: Key::Computed(mapped(member.expression.span(), utf16)),
                    optional: member.optional,
                    super_object: matches!(member.object, Expression::Super(_)),
                });
            }
            Expression::PrivateFieldExpression(member) => {
                self.expression(&member.object, utf16);
                self.steps.push(Step::Member {
                    id: member.node_id.get().index() as u32,
                    key: Key::Private(member.field.name.to_string()),
                    optional: member.optional,
                    super_object: false,
                });
            }
            Expression::TSNonNullExpression(node) => {
                self.expression(&node.expression, utf16);
                self.steps.push(Step::NonNull);
            }
            // Parentheses and nested chains terminate the current short-circuit
            // boundary; their own recipes compose when this leaf is rendered.
            _ => self.base = mapped(expression.span(), utf16),
        }
    }
}

#[derive(Clone, Copy)]
struct Body {
    span: Span,
    insertion: u32,
    expression: bool,
}
struct FunctionContext {
    id: u32,
    parameter: bool,
}

#[derive(Default)]
pub(super) struct Chains {
    shapes: Vec<ChainShape>,
    member_chains: FxHashMap<u32, Vec<usize>>,
    names: FxHashSet<String>,
    callees: FxHashSet<u32>,
    deletes: FxHashMap<u32, (u32, Span)>,
    parameter_context: Vec<FunctionContext>,
    bodies: FxHashMap<u32, Body>,
    body_order: FxHashMap<u32, usize>,
}

#[cfg(test)]
thread_local! {
    static SHAPES_VISITED: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

impl Chains {
    pub(super) fn memory_usage(&self) -> usize {
        self.shapes.capacity() * std::mem::size_of::<ChainShape>()
            + self
                .shapes
                .iter()
                .map(|shape| {
                    shape.steps.capacity() * std::mem::size_of::<Step>()
                        + shape
                            .steps
                            .iter()
                            .map(|step| match step {
                                Step::Member {
                                    key: Key::Static(name) | Key::Private(name),
                                    ..
                                } => name.capacity(),
                                Step::Call { arguments, .. } => {
                                    arguments.capacity() * std::mem::size_of::<Span>()
                                }
                                _ => 0,
                            })
                            .sum::<usize>()
                })
                .sum::<usize>()
            + self.names.capacity() * std::mem::size_of::<String>()
            + self.names.iter().map(String::capacity).sum::<usize>()
            + self.callees.capacity() * std::mem::size_of::<u32>()
            + self.deletes.capacity() * std::mem::size_of::<(u32, (u32, Span))>()
            + self.parameter_context.capacity() * std::mem::size_of::<FunctionContext>()
            + self.bodies.capacity() * std::mem::size_of::<(u32, Body)>()
            + self.body_order.capacity() * std::mem::size_of::<(u32, usize)>()
            + self.member_chains.capacity() * std::mem::size_of::<(u32, Vec<usize>)>()
            + self
                .member_chains
                .values()
                .map(|indices| indices.capacity() * std::mem::size_of::<usize>())
                .sum::<usize>()
    }
    pub(super) fn reserve(&mut self, name: &str) {
        self.names.insert(name.into());
    }
    pub(super) fn collect(&mut self, chain: &ChainExpression<'_>, utf16: Option<&[u32]>) {
        let mut shape = ChainShape::collect(chain, utf16);
        shape.parameter = self
            .parameter_context
            .last()
            .is_some_and(|context| context.parameter);
        shape.owner = self.parameter_context.last().map(|context| context.id);
        for step in &shape.steps {
            if let Step::Member { id, .. } = step {
                self.member_chains
                    .entry(*id)
                    .or_default()
                    .push(self.shapes.len());
            }
        }
        self.shapes.push(shape);
    }
    pub(super) fn context(&mut self, kind: AstKind<'_>, utf16: Option<&[u32]>) {
        fn chain(expression: &Expression<'_>) -> Option<u32> {
            match super::runtime_inner_expression(expression) {
                Expression::ChainExpression(node) => Some(node.node_id.get().index() as u32),
                _ => None,
            }
        }
        match kind {
            AstKind::Function(function) => {
                let id = function.node_id.get().index() as u32;
                self.parameter_context.push(FunctionContext {
                    id,
                    parameter: false,
                });
                if let Some(body) = function.body.as_deref() {
                    self.bodies.insert(
                        id,
                        Body {
                            span: mapped(body.span, utf16),
                            insertion: mapped(
                                Span::empty(
                                    body.directives
                                        .last()
                                        .map_or(body.span.start + 1, |directive| {
                                            directive.span.end
                                        }),
                                ),
                                utf16,
                            )
                            .start,
                            expression: false,
                        },
                    );
                    self.body_order.insert(id, self.body_order.len());
                }
            }
            AstKind::ArrowFunctionExpression(function) => {
                let id = function.node_id.get().index() as u32;
                self.parameter_context.push(FunctionContext {
                    id,
                    parameter: false,
                });
                let body = match &function.body {
                    ArrowFunctionBody::FunctionBody(body) => Body {
                        span: mapped(body.span, utf16),
                        insertion: mapped(
                            Span::empty(
                                body.directives
                                    .last()
                                    .map_or(body.span.start + 1, |directive| directive.span.end),
                            ),
                            utf16,
                        )
                        .start,
                        expression: false,
                    },
                    _ => Body {
                        span: mapped(function.body.span(), utf16),
                        insertion: 0,
                        expression: true,
                    },
                };
                self.bodies.insert(id, body);
                self.body_order.insert(id, self.body_order.len());
            }
            AstKind::FormalParameters(_) => {
                if let Some(context) = self.parameter_context.last_mut() {
                    context.parameter = true;
                }
            }
            AstKind::ChainExpression(chain) => self.collect(chain, utf16),
            AstKind::CallExpression(call) => {
                if let Some(id) = chain(&call.callee) {
                    self.callees.insert(id);
                }
            }
            AstKind::TaggedTemplateExpression(tag) => {
                if let Some(id) = chain(&tag.tag) {
                    self.callees.insert(id);
                }
            }
            AstKind::UnaryExpression(unary) if unary.operator == UnaryOperator::Delete => {
                if let Some(id) = chain(&unary.argument) {
                    self.deletes.insert(
                        id,
                        (
                            unary.node_id.get().index() as u32,
                            mapped(unary.span, utf16),
                        ),
                    );
                }
            }
            AstKind::BindingIdentifier(node) => self.reserve(node.name.as_str()),
            AstKind::IdentifierReference(node) => self.reserve(node.name.as_str()),
            _ => {}
        }
    }
    pub(super) fn leave(&mut self, kind: AstKind<'_>) {
        match kind {
            AstKind::Function(_) | AstKind::ArrowFunctionExpression(_) => {
                self.parameter_context.pop();
            }
            AstKind::FormalParameters(_) => {
                if let Some(context) = self.parameter_context.last_mut() {
                    context.parameter = false;
                }
            }
            _ => {}
        }
    }
    pub(super) fn finish(&self, function_id: u32, plan: &mut EnvironmentPlan) {
        let mut selected = plan
            .rewrites
            .iter()
            .filter_map(|rewrite| self.member_chains.get(&rewrite.node_id))
            .flatten()
            .copied()
            .collect::<Vec<_>>();
        selected.sort_unstable();
        selected.dedup();
        if selected.is_empty() {
            return;
        }
        let utf16 = None;
        let rewrites: FxHashMap<_, _> = plan
            .rewrites
            .iter()
            .map(|rewrite| (rewrite.node_id, rewrite.clone()))
            .collect();
        let mut renderer = Renderer {
            rewrites: &rewrites,
            names: &self.names,
            allocated: FxHashSet::default(),
            next_temp: 0,
            temps: Vec::new(),
            utf16,
            needs_apply: false,
            bind_final: false,
            delete_final: false,
        };
        let mut chain_rewrites = Vec::new();
        let mut nested_temporaries: FxHashMap<u32, Vec<String>> = FxHashMap::default();
        for selected in selected {
            #[cfg(test)]
            SHAPES_VISITED.with(|count| count.set(count.get() + 1));
            let shape = &self.shapes[selected];
            renderer.bind_final = self.callees.contains(&shape.id);
            renderer.delete_final = self.deletes.contains_key(&shape.id);
            let temp_start = renderer.temps.len();
            let mut parts = renderer.steps(
                shape,
                0,
                Reference {
                    parts: vec![Part::source(shape.base, utf16)],
                    receiver: None,
                },
            );
            if shape.parameter {
                let temps = renderer.temps.split_off(temp_start);
                if !temps.is_empty() {
                    let mut wrapped = generated(format!("(()=>{{let {};return ", temps.join(",")));
                    wrapped.extend(parts);
                    wrapped.push(Part::text("})()"));
                    parts = wrapped;
                }
            } else if let Some(owner) = shape.owner
                && owner != function_id
            {
                nested_temporaries
                    .entry(owner)
                    .or_default()
                    .extend(renderer.temps.split_off(temp_start));
            }
            let offset = |position: u32| utf16.map_or(position, |index| index[position as usize]);
            let (node_id, span) = self
                .deletes
                .get(&shape.id)
                .copied()
                .unwrap_or((shape.id, shape.span));
            chain_rewrites.push(EnvironmentRewrite {
                node_id,
                start: offset(span.start),
                end: offset(span.end),
                parts,
            });
        }
        let mut body_rewrites = Vec::new();
        let mut owners = nested_temporaries
            .keys()
            .filter_map(|owner| self.body_order.get(owner).map(|order| (*order, *owner)))
            .collect::<Vec<_>>();
        owners.sort_unstable();
        for (_, owner) in owners {
            let temps = &nested_temporaries[&owner];
            let body = self.bodies[&owner];
            let (start, end, parts) = if body.expression {
                let mut parts = generated(format!("{{let {};return ", temps.join(",")));
                parts.push(Part::source(body.span, None));
                parts.push(Part::text(";}"));
                (body.span.start, body.span.end, parts)
            } else {
                let mut parts = vec![Part::source(
                    Span::new(body.span.start, body.insertion),
                    None,
                )];
                parts.extend(generated(format!(";let {};", temps.join(","))));
                parts.push(Part::source(Span::new(body.insertion, body.span.end), None));
                (body.span.start, body.span.end, parts)
            };
            body_rewrites.push(EnvironmentRewrite {
                node_id: owner,
                start,
                end,
                parts,
            });
        }
        body_rewrites.extend(chain_rewrites);
        let chain_rewrites = body_rewrites;
        // Structural preorder gives an owning chain precedence over coincident
        // member ranges; those nested templates remain available to source leaves.
        plan.rewrites.splice(0..0, chain_rewrites);
        plan.temporaries.extend(renderer.temps);
        plan.needs_apply |= renderer.needs_apply;
    }
}

struct Reference {
    parts: Vec<Part>,
    receiver: Option<String>,
}
struct Renderer<'a> {
    rewrites: &'a FxHashMap<u32, EnvironmentRewrite>,
    names: &'a FxHashSet<String>,
    allocated: FxHashSet<String>,
    next_temp: usize,
    temps: Vec<String>,
    utf16: Option<&'a [u32]>,
    needs_apply: bool,
    bind_final: bool,
    delete_final: bool,
}
impl Renderer<'_> {
    fn temp(&mut self) -> String {
        loop {
            let index = self.next_temp;
            self.next_temp += 1;
            let name = format!("_extractionChain{index}");
            if !self.names.contains(&name) && self.allocated.insert(name.clone()) {
                self.temps.push(name.clone());
                return name;
            }
        }
    }
    fn arguments(&self, arguments: &[Span]) -> Vec<Part> {
        let mut parts = Vec::new();
        for (index, argument) in arguments.iter().enumerate() {
            if index > 0 {
                parts.push(Part::text(","));
            }
            parts.push(Part::source(*argument, self.utf16));
        }
        parts
    }
    fn steps(&mut self, shape: &ChainShape, index: usize, value: Reference) -> Vec<Part> {
        let Some(step) = shape.steps.get(index) else {
            if self.delete_final {
                let mut parts = vec![Part::text("delete ")];
                parts.extend(value.parts);
                return parts;
            }
            if self.bind_final
                && let Some(receiver) = value.receiver
            {
                self.needs_apply = true;
                let function = self.temp();
                let object = self.temp();
                let arguments = self.temp();
                let mut parts = generated(format!("(({function},{object})=>(...{arguments})=>"));
                parts.push(Part {
                    intrinsic: Some("apply".into()),
                    ..Part::default()
                });
                parts.extend(generated(format!("({function},{object},{arguments}))(")));
                parts.extend(value.parts);
                parts.extend(generated(format!(",{receiver})")));
                return parts;
            }
            return value.parts;
        };
        match step {
            Step::Member {
                id,
                key,
                optional,
                super_object,
            } => {
                let temp = if *super_object {
                    None
                } else {
                    Some(self.temp())
                };
                let mut access = if let Some(rewrite) = self.rewrites.get(id) {
                    if matches!(key, Key::Private(_)) {
                        // Private member templates have one structurally owned
                        // receiver argument; never select it by coincident spans.
                        let mut parts = rewrite.parts.clone();
                        let receiver = parts
                            .iter_mut()
                            .find(|part| part.receiver == Some(true))
                            .expect("private member recipe must identify its receiver");
                        *receiver = Part {
                            temporary: Some(temp.as_ref().unwrap().clone()),
                            ..Part::default()
                        };
                        parts
                    } else {
                        rewrite.parts.clone()
                    }
                } else {
                    let mut parts = vec![temp.as_ref().map_or_else(
                        || Part::text("super"),
                        |name| Part {
                            temporary: Some(name.clone()),
                            ..Part::default()
                        },
                    )];
                    match key {
                        Key::Static(name) => parts.push(Part::text(format!(".{name}"))),
                        Key::Computed(span) => {
                            parts.push(Part::text("["));
                            parts.push(Part::source(*span, self.utf16));
                            parts.push(Part::text("]"));
                        }
                        Key::Private(name) => parts.push(Part::text(format!(".#{name}"))),
                    }
                    parts
                };
                let receiver = if !self.rewrites.contains_key(id)
                    || (matches!(key, Key::Private(_))
                        && self.bind_final
                        && shape.steps[index + 1..]
                            .iter()
                            .all(|step| matches!(step, Step::NonNull)))
                {
                    temp.clone()
                } else {
                    None
                };
                let rest = self.steps(
                    shape,
                    index + 1,
                    Reference {
                        parts: std::mem::take(&mut access),
                        receiver,
                    },
                );
                let Some(temp) = temp else {
                    return rest;
                };
                let mut parts = generated(format!("({temp}="));
                parts.extend(value.parts);
                parts.extend(generated(if *optional {
                    format!(
                        ",{temp}===null||{temp}===void 0?{}:",
                        if self.delete_final { "true" } else { "void 0" }
                    )
                } else {
                    ",".into()
                }));
                parts.extend(rest);
                parts.push(Part::text(")"));
                parts
            }
            Step::Call {
                arguments,
                optional,
            } => {
                let mut call;
                let mut prefix = Vec::new();
                if *optional {
                    let temp = self.temp();
                    prefix.extend(generated(format!("({temp}=")));
                    prefix.extend(value.parts);
                    prefix.extend(generated(format!(
                        ",{temp}===null||{temp}===void 0?{}:",
                        if self.delete_final { "true" } else { "void 0" }
                    )));
                    if let Some(receiver) = value.receiver {
                        self.needs_apply = true;
                        call = vec![Part {
                            intrinsic: Some("apply".into()),
                            ..Part::default()
                        }];
                        call.extend(generated(format!("({temp},{receiver},[")));
                        call.extend(self.arguments(arguments));
                        call.push(Part::text("])"));
                    } else {
                        call = generated(format!("(0,{temp})("));
                        call.extend(self.arguments(arguments));
                        call.push(Part::text(")"));
                    }
                } else {
                    call = value.parts;
                    call.push(Part::text("("));
                    call.extend(self.arguments(arguments));
                    call.push(Part::text(")"));
                }
                prefix.extend(self.steps(
                    shape,
                    index + 1,
                    Reference {
                        parts: call,
                        receiver: None,
                    },
                ));
                if *optional {
                    prefix.push(Part::text(")"));
                }
                prefix
            }
            Step::NonNull => self.steps(shape, index + 1, value),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn temporary_allocation_keeps_advancing_after_nested_owners_take_their_locals() {
        let rewrites = FxHashMap::default();
        let names = (0..10).map(|id| format!("_extractionChain{id}")).collect();
        let mut renderer = Renderer {
            rewrites: &rewrites,
            names: &names,
            allocated: FxHashSet::default(),
            next_temp: 0,
            temps: Vec::new(),
            utf16: None,
            needs_apply: false,
            bind_final: false,
            delete_final: false,
        };
        for id in 10..1010 {
            assert_eq!(renderer.temp(), format!("_extractionChain{id}"));
            renderer.temps.clear();
        }
        assert_eq!(renderer.next_temp, 1010);
    }

    #[test]
    fn independent_plans_visit_only_their_rewritten_chains() {
        const COUNT: u32 = 512;
        let mut chains = Chains::default();
        for id in 0..COUNT {
            chains.shapes.push(ChainShape {
                id,
                span: Span::new(0, 2),
                base: Span::new(0, 1),
                steps: vec![Step::Member {
                    id,
                    key: Key::Static("x".into()),
                    optional: true,
                    super_object: false,
                }],
                parameter: false,
                owner: Some(id),
            });
            chains.member_chains.insert(id, vec![id as usize]);
            chains.reserve(&format!("authored{id}"));
        }
        SHAPES_VISITED.set(0);
        for id in 0..COUNT {
            let mut plan = EnvironmentPlan::default();
            plan.rewrites.push(EnvironmentRewrite {
                node_id: id,
                start: 0,
                end: 2,
                parts: vec![Part::text("value")],
            });
            chains.finish(id, &mut plan);
            assert_eq!(plan.rewrites.len(), 2);
            assert!(!plan.temporaries.is_empty());
        }
        assert_eq!(SHAPES_VISITED.get(), COUNT as usize);
    }
}
