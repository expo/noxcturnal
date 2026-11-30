//! Home-environment capabilities for functions that move out of lexical classes.
//! Semantic node/class ancestry selects rewrites; ranges only assemble mapped code.
use napi_derive::napi;
use oxc_ast::{
    AstKind,
    ast::{Expression, PropertyKey},
};
use oxc_semantic::Scoping;
use oxc_span::{GetSpan, Span};
use rustc_hash::{FxHashMap, FxHashSet};

#[napi(object)]
#[derive(Clone, Default)]
pub struct EnvironmentPart {
    pub text: Option<String>,
    pub start: Option<u32>,
    pub end: Option<u32>,
    pub capture: Option<u32>,
    pub bridge: Option<u32>,
    pub intrinsic: Option<String>,
    pub receiver: Option<bool>,
    pub temporary: Option<String>,
}
impl EnvironmentPart {
    pub(super) fn text(value: impl Into<String>) -> Self {
        Self {
            text: Some(value.into()),
            ..Self::default()
        }
    }
    pub(super) fn bridge(index: usize) -> Self {
        Self {
            bridge: Some(index as u32),
            ..Self::default()
        }
    }
    pub(super) fn source(span: Span, utf16: Option<&[u32]>) -> Self {
        let offset = |position: u32| utf16.map_or(position, |index| index[position as usize]);
        Self {
            start: Some(offset(span.start)),
            end: Some(offset(span.end)),
            ..Self::default()
        }
    }
}
fn bridge_parts(code: &str) -> Vec<EnvironmentPart> {
    let mut result = Vec::new();
    let mut rest = code;
    loop {
        let next = [
            ("Reflect.apply", "apply"),
            ("Reflect.ownKeys", "keys"),
            ("Reflect.getPrototypeOf", "prototype"),
            ("Reflect.get", "get"),
            ("Reflect.set", "set"),
            ("__NOX_HOME__", "home"),
            ("__NOX_SUPER_SEMANTICS__", "superSemantics"),
            ("__NOX_SUPER_REFERENCE__", "superReference"),
            ("__NOX_TYPE_ERROR__", "typeError"),
            ("__NOX_REFERENCE_ERROR__", "referenceError"),
        ]
        .into_iter()
        .filter_map(|(text, kind)| rest.find(text).map(|index| (index, text, kind)))
        .min_by_key(|item| item.0);
        let Some((index, text, kind)) = next else {
            result.push(EnvironmentPart::text(rest));
            break;
        };
        result.push(EnvironmentPart::text(&rest[..index]));
        result.push(EnvironmentPart {
            intrinsic: Some(kind.into()),
            ..EnvironmentPart::default()
        });
        rest = &rest[index + text.len()..];
    }
    result
}
#[napi(object)]
#[derive(Clone)]
pub struct EnvironmentRewrite {
    pub node_id: u32,
    pub start: u32,
    pub end: u32,
    pub parts: Vec<EnvironmentPart>,
}
#[napi(object)]
#[derive(Clone)]
pub struct EnvironmentBridge {
    pub source_id: u32,
    pub source_role: String,
    pub parts: Vec<EnvironmentPart>,
    pub home_parts: Option<Vec<EnvironmentPart>>,
}
#[napi(object)]
#[derive(Clone, Default)]
pub struct EnvironmentPlan {
    pub rewrites: Vec<EnvironmentRewrite>,
    pub temporaries: Vec<String>,
    pub bridges: Vec<EnvironmentBridge>,
    pub needs_apply: bool,
    pub needs_keys: bool,
    pub needs_home_object: bool,
    pub super_semantics_probe: Option<String>,
    pub super_reference_factory: Option<String>,
    pub unsupported: Option<String>,
    pub home: Option<super::function_extraction::ExtractionClassHome>,
}
#[derive(Default)]
pub struct LexicalEnvironmentCollector {
    plans: FxHashMap<u32, EnvironmentPlan>,
    functions: Vec<(u32, bool)>,
    classes: Vec<(usize, Vec<String>)>,
    boundaries: Vec<(u32, usize)>,
    callees: FxHashSet<u32>,
    strict: FxHashSet<u32>,
    super_deletes: FxHashMap<u32, (u32, Span)>,
    chains: super::extraction_environment_chain::Chains,
}
struct EnvironmentOperation {
    ids: Vec<u32>,
    node_id: u32,
    span: Span,
    apply: bool,
    home: bool,
}
impl LexicalEnvironmentCollector {
    pub fn memory_usage(&self) -> usize {
        fn parts(parts: &Vec<EnvironmentPart>) -> usize {
            parts.capacity() * std::mem::size_of::<EnvironmentPart>()
                + parts
                    .iter()
                    .map(|part| {
                        part.text.as_ref().map_or(0, String::capacity)
                            + part.intrinsic.as_ref().map_or(0, String::capacity)
                            + part.temporary.as_ref().map_or(0, String::capacity)
                    })
                    .sum::<usize>()
        }
        self.plans.capacity() * std::mem::size_of::<(u32, EnvironmentPlan)>()
            + self
                .plans
                .values()
                .map(|plan| {
                    plan.rewrites.capacity() * std::mem::size_of::<EnvironmentRewrite>()
                        + plan
                            .rewrites
                            .iter()
                            .map(|rewrite| parts(&rewrite.parts))
                            .sum::<usize>()
                        + plan.bridges.capacity() * std::mem::size_of::<EnvironmentBridge>()
                        + plan
                            .bridges
                            .iter()
                            .map(|bridge| {
                                parts(&bridge.parts)
                                    + bridge.home_parts.as_ref().map_or(0, parts)
                                    + bridge.source_role.capacity()
                            })
                            .sum::<usize>()
                        + plan.temporaries.capacity() * std::mem::size_of::<String>()
                        + plan.temporaries.iter().map(String::capacity).sum::<usize>()
                        + plan.unsupported.as_ref().map_or(0, String::capacity)
                        + plan
                            .super_semantics_probe
                            .as_ref()
                            .map_or(0, String::capacity)
                        + plan
                            .super_reference_factory
                            .as_ref()
                            .map_or(0, String::capacity)
                })
                .sum::<usize>()
            + self.functions.capacity() * std::mem::size_of::<(u32, bool)>()
            + self.classes.capacity() * std::mem::size_of::<(usize, Vec<String>)>()
            + self
                .classes
                .iter()
                .map(|(_, names)| {
                    names.capacity() * std::mem::size_of::<String>()
                        + names.iter().map(String::capacity).sum::<usize>()
                })
                .sum::<usize>()
            + self.boundaries.capacity() * std::mem::size_of::<(u32, usize)>()
            + self.callees.capacity() * std::mem::size_of::<u32>()
            + self.strict.capacity() * std::mem::size_of::<u32>()
            + self.super_deletes.capacity() * std::mem::size_of::<(u32, (u32, Span))>()
            + self.chains.memory_usage()
    }
    pub fn plan(&self, id: u32) -> EnvironmentPlan {
        self.plans.get(&id).cloned().unwrap_or_default()
    }
    pub fn finalize(&self, id: u32, plan: &mut EnvironmentPlan) {
        self.chains.finish(id, plan);
    }
    pub(super) fn receiver_boundary_depth(&self) -> usize {
        self.boundaries.last().map_or(0, |(_, depth)| *depth)
    }
    fn lexical_functions(&self) -> Vec<u32> {
        self.functions[self.receiver_boundary_depth()..]
            .iter()
            .rev()
            .take_while(|(_, arrow)| *arrow)
            .map(|(id, _)| *id)
            .collect()
    }
    fn home_functions(&self) -> Vec<u32> {
        let mut result = Vec::new();
        for &(id, arrow) in self.functions[self.receiver_boundary_depth()..]
            .iter()
            .rev()
        {
            result.push(id);
            if !arrow {
                break;
            }
        }
        result
    }
    fn add(
        &mut self,
        operation: EnvironmentOperation,
        bridge: Vec<EnvironmentPart>,
        args: Vec<EnvironmentPart>,
        suffix: &str,
        utf16: Option<&[u32]>,
    ) {
        let EnvironmentOperation {
            ids,
            node_id,
            span,
            apply,
            home,
        } = operation;
        let offset = |position: u32| utf16.map_or(position, |index| index[position as usize]);
        for id in ids {
            let plan = self.plans.entry(id).or_default();
            let index = plan.bridges.len();
            plan.bridges.push(EnvironmentBridge {
                source_id: node_id,
                source_role: "operation".into(),
                parts: bridge.clone(),
                home_parts: None,
            });
            let mut parts = vec![
                EnvironmentPart::text("("),
                EnvironmentPart::bridge(index),
                EnvironmentPart::text("("),
            ];
            parts.extend(args.clone());
            parts.push(EnvironmentPart::text(format!("){suffix})")));
            plan.rewrites.push(EnvironmentRewrite {
                node_id,
                start: offset(span.start),
                end: offset(span.end),
                parts,
            });
            plan.needs_apply |= apply;
            plan.needs_home_object |= home;
            plan.needs_keys |= home;
        }
    }
    pub fn enter(
        &mut self,
        kind: AstKind<'_>,
        parent: Option<AstKind<'_>>,
        scoping: &Scoping,
        utf16: Option<&[u32]>,
    ) {
        self.chains.context(kind, utf16);
        if let AstKind::UnaryExpression(unary) = kind
            && unary.operator == oxc_syntax::operator::UnaryOperator::Delete
        {
            let expression = unary.argument.get_inner_expression();
            let member = match expression {
                Expression::StaticMemberExpression(member)
                    if matches!(member.object, Expression::Super(_)) =>
                {
                    Some(member.node_id.get().index() as u32)
                }
                Expression::ComputedMemberExpression(member)
                    if matches!(member.object, Expression::Super(_)) =>
                {
                    Some(member.node_id.get().index() as u32)
                }
                _ => None,
            };
            if let Some(member) = member {
                self.super_deletes
                    .insert(member, (unary.node_id.get().index() as u32, unary.span));
            }
        }
        let scope = match kind {
            AstKind::Function(function) => function.scope_id.get(),
            AstKind::ArrowFunctionExpression(function) => function.scope_id.get(),
            _ => None,
        };
        if scope.is_some_and(|scope| scoping.scope_flags(scope).is_strict_mode()) {
            self.strict.insert(kind.node_id().index() as u32);
        }

        let initializer = match parent {
            Some(AstKind::PropertyDefinition(property)) => property
                .value
                .as_ref()
                .is_some_and(|value| value.node_id() == kind.node_id()),
            Some(AstKind::AccessorProperty(property)) => property
                .value
                .as_ref()
                .is_some_and(|value| value.node_id() == kind.node_id()),
            _ => false,
        };
        if initializer || matches!(kind, AstKind::StaticBlock(_)) {
            self.boundaries
                .push((kind.node_id().index() as u32, self.functions.len()));
        }
        let callee = match kind {
            AstKind::CallExpression(call) => Some(&call.callee),
            AstKind::TaggedTemplateExpression(tag) => Some(&tag.tag),
            _ => None,
        };
        if let Some(expression) = callee {
            let expression = super::runtime_inner_expression(expression);
            self.callees.insert(expression.node_id().index() as u32);
        }
        match kind {
            AstKind::Function(node) => {
                let id = node.node_id.get().index() as u32;
                if matches!(parent,Some(AstKind::MethodDefinition(method)) if method.kind==oxc_ast::ast::MethodDefinitionKind::Constructor)
                {
                    self.plans.entry(id).or_default().unsupported=Some("constructors require class initialization semantics and cannot be extracted as ordinary functions".into());
                }
                self.functions.push((id, false));
            }
            AstKind::ArrowFunctionExpression(node) => self
                .functions
                .push((node.node_id.get().index() as u32, true)),
            AstKind::ClassBody(body) => {
                let names = body
                    .body
                    .iter()
                    .filter_map(|element| match element.property_key() {
                        Some(PropertyKey::PrivateIdentifier(id)) => Some(id.name.to_string()),
                        _ => None,
                    })
                    .collect();
                self.classes.push((self.functions.len(), names));
            }
            _ => {}
        }
        match kind {
            AstKind::ThisExpression(node) => self.add(
                EnvironmentOperation {
                    ids: self.lexical_functions(),
                    node_id: node.node_id.get().index() as u32,
                    span: node.span,
                    apply: false,
                    home: false,
                },
                vec![EnvironmentPart::text("()=>this")],
                vec![],
                "",
                utf16,
            ),
            AstKind::NewTarget(node) => self.add(
                EnvironmentOperation {
                    ids: self.lexical_functions(),
                    node_id: node.node_id.get().index() as u32,
                    span: node.span,
                    apply: false,
                    home: false,
                },
                vec![EnvironmentPart::text("()=>new.target")],
                vec![],
                "",
                utf16,
            ),
            AstKind::IdentifierReference(node)
                if node.name == "arguments"
                    && node
                        .reference_id
                        .get()
                        .is_some_and(|id| scoping.get_reference(id).symbol_id().is_none()) =>
            {
                // A getter delays access until the original reference, including TDZ.
                let ids = self.lexical_functions();
                for id in ids {
                    let plan = self.plans.entry(id).or_default();
                    let index = plan.bridges.len();
                    let write = node
                        .reference_id
                        .get()
                        .is_some_and(|reference| scoping.get_reference(reference).is_write());
                    let bridge = if write {
                        "(()=>{const get=()=>arguments,set=v=>arguments=v;return {get value(){return get()},set value(v){set(v)}}})()"
                    } else {
                        "(()=>{const get=()=>arguments;return {get value(){return get()}}})()"
                    };
                    plan.bridges.push(EnvironmentBridge {
                        parts: vec![EnvironmentPart::text(bridge)],
                        source_id: node.node_id.get().index() as u32,
                        source_role: "operation".into(),
                        home_parts: None,
                    });
                    let source = EnvironmentPart::source(node.span, utf16);
                    plan.rewrites.push(EnvironmentRewrite {
                        node_id: node.node_id.get().index() as u32,
                        start: source.start.unwrap(),
                        end: source.end.unwrap(),
                        parts: vec![
                            EnvironmentPart::bridge(index),
                            EnvironmentPart::text(".value"),
                        ],
                    });
                }
            }
            AstKind::Super(node) if self.callees.contains(&(node.node_id.get().index() as u32)) => {
                for id in self.home_functions() {
                    let plan = self.plans.entry(id).or_default();
                    let index = plan.bridges.len();
                    plan.bridges.push(EnvironmentBridge {
                        parts: vec![EnvironmentPart::text("(...a)=>super(...a)")],
                        source_id: node.node_id.get().index() as u32,
                        source_role: "operation".into(),
                        home_parts: None,
                    });
                    let source = EnvironmentPart::source(node.span, utf16);
                    plan.rewrites.push(EnvironmentRewrite {
                        node_id: node.node_id.get().index() as u32,
                        start: source.start.unwrap(),
                        end: source.end.unwrap(),
                        parts: vec![EnvironmentPart::bridge(index)],
                    });
                    plan.needs_home_object = true;
                }
            }
            AstKind::PrivateFieldExpression(node) => {
                let first = self
                    .classes
                    .iter()
                    .rev()
                    .find(|(_, names)| names.iter().any(|name| name == node.field.name.as_str()))
                    .map_or(0, |(depth, _)| *depth);
                let ids = self.functions[first..].iter().map(|(id, _)| *id).collect();
                let called = self.callees.contains(&(node.node_id.get().index() as u32));
                let field = node.field.name.as_str();
                let call = if called {
                    format!(
                        ",get call(){{const f=r.#{field};return f===null||f===void 0?f:(...a)=>Reflect.apply(f,r,a)}}"
                    )
                } else {
                    String::new()
                };
                let bridge = format!(
                    "r=>{}({{get value(){{return r.#{field}}},set value(v){{r.#{field}=v}}{call}}})",
                    if node.optional {
                        "r===null||r===void 0?null:"
                    } else {
                        ""
                    }
                );
                let mut receiver = EnvironmentPart::source(node.object.span(), utf16);
                receiver.receiver = Some(true);
                self.add(
                    EnvironmentOperation {
                        ids,
                        node_id: node.node_id.get().index() as u32,
                        span: node.span,
                        apply: called,
                        home: false,
                    },
                    bridge_parts(&bridge),
                    vec![receiver],
                    if called {
                        if node.optional { "?.call" } else { ".call" }
                    } else if node.optional {
                        "?.value"
                    } else {
                        ".value"
                    },
                    utf16,
                );
            }
            AstKind::PrivateInExpression(node) => {
                let first = self
                    .classes
                    .iter()
                    .rev()
                    .find(|(_, names)| names.iter().any(|name| name == node.left.name.as_str()))
                    .map_or(0, |(depth, _)| *depth);
                let ids = self.functions[first..].iter().map(|(id, _)| *id).collect();
                self.add(
                    EnvironmentOperation {
                        ids,
                        node_id: node.node_id.get().index() as u32,
                        span: node.span,
                        apply: false,
                        home: false,
                    },
                    vec![EnvironmentPart::text(format!(
                        "r=>#{} in r",
                        node.left.name
                    ))],
                    vec![EnvironmentPart::source(node.right.span(), utf16)],
                    "",
                    utf16,
                );
            }
            AstKind::StaticMemberExpression(node)
                if matches!(node.object, Expression::Super(_)) =>
            {
                self.super_member(
                    kind,
                    node.span,
                    vec![EnvironmentPart::text(format!("'{}'", node.property.name))],
                    utf16,
                );
            }
            AstKind::ComputedMemberExpression(node)
                if matches!(node.object, Expression::Super(_)) =>
            {
                self.super_member(
                    kind,
                    node.span,
                    vec![EnvironmentPart::source(node.expression.span(), utf16)],
                    utf16,
                );
            }
            _ => {}
        }
    }
    fn super_member(
        &mut self,
        kind: AstKind<'_>,
        span: Span,
        key: Vec<EnvironmentPart>,
        utf16: Option<&[u32]>,
    ) {
        if let Some((node_id, span)) = self
            .super_deletes
            .get(&(kind.node_id().index() as u32))
            .copied()
        {
            for id in self.home_functions() {
                let arrow = self
                    .functions
                    .iter()
                    .find(|(node, _)| *node == id)
                    .is_some_and(|(_, arrow)| *arrow);
                let mut args = if arrow {
                    let plan = self.plans.entry(id).or_default();
                    let index = plan.bridges.len();
                    plan.bridges.push(EnvironmentBridge {
                        parts: vec![EnvironmentPart::text("()=>this")],
                        source_id: node_id,
                        source_role: "receiver".into(),
                        home_parts: None,
                    });
                    vec![EnvironmentPart::bridge(index), EnvironmentPart::text("()")]
                } else {
                    vec![EnvironmentPart::text("this")]
                };
                args.push(EnvironmentPart::text(")(("));
                args.extend(key.clone());
                args.push(EnvironmentPart::text(")"));
                self.add(EnvironmentOperation{ids:vec![id],node_id,span,apply:false,home:false},bridge_parts("receiver=>k=>{if(__NOX_SUPER_SEMANTICS__.eagerKey)Reflect.ownKeys({[k]:0});throw new __NOX_REFERENCE_ERROR__(\"Unsupported reference to 'super'\")}"),args,"",utf16);
                self.plans.get_mut(&id).unwrap().super_semantics_probe =
                    Some(super::extraction_super_semantics::PROBE.into());
            }
            return;
        }
        let called = self.callees.contains(&(kind.node_id().index() as u32));
        let strict = self
            .functions
            .last()
            .is_some_and(|(id, _)| self.strict.contains(id));
        let default_call = if called {
            ",get call(){const f=get();return f===null||f===void 0?f:(...a)=>Reflect.apply(f,receiver,a)}"
        } else {
            ""
        };
        let setter = if strict {
            "v=>{'use strict';super[k]=v}"
        } else {
            "v=>super[k]=v"
        };
        let default = format!(
            "receiver=>k=>{{const get=()=>super[k],set={setter};return {{get value(){{return get()}},set value(v){{set(v)}}{default_call}}}}}"
        );

        for id in self.home_functions() {
            let explicit = super::extraction_super_semantics::shared_reference(strict);
            let arrow = self
                .functions
                .iter()
                .find(|(node, _)| *node == id)
                .is_some_and(|(_, arrow)| *arrow);
            let receiver = if arrow {
                let plan = self.plans.entry(id).or_default();
                let index = plan.bridges.len();
                plan.bridges.push(EnvironmentBridge {
                    parts: vec![EnvironmentPart::text("()=>this")],
                    source_id: kind.node_id().index() as u32,
                    source_role: "receiver".into(),
                    home_parts: None,
                });
                vec![EnvironmentPart::bridge(index), EnvironmentPart::text("()")]
            } else {
                vec![EnvironmentPart::text("this")]
            };
            let mut args = receiver;
            args.push(EnvironmentPart::text(")(("));
            args.extend(key.clone());
            args.push(EnvironmentPart::text(")"));
            self.add(
                EnvironmentOperation {
                    ids: vec![id],
                    node_id: kind.node_id().index() as u32,
                    span,
                    apply: called,
                    home: true,
                },
                bridge_parts(&default),
                args,
                if called { ".call" } else { ".value" },
                utf16,
            );
            self.plans
                .get_mut(&id)
                .unwrap()
                .bridges
                .last_mut()
                .unwrap()
                .home_parts = Some(bridge_parts(&explicit));
            self.plans.get_mut(&id).unwrap().super_semantics_probe =
                Some(super::extraction_super_semantics::PROBE.into());
            self.plans.get_mut(&id).unwrap().super_reference_factory =
                Some(super::extraction_super_semantics::FACTORY.into());
        }
    }
    pub fn leave(&mut self, kind: AstKind<'_>) {
        self.chains.leave(kind);
        if self
            .boundaries
            .last()
            .is_some_and(|(id, _)| *id == kind.node_id().index() as u32)
        {
            self.boundaries.pop();
        }
        match kind {
            AstKind::Function(_) | AstKind::ArrowFunctionExpression(_) => {
                self.functions.pop();
            }
            AstKind::ClassBody(_) => {
                self.classes.pop();
            }
            _ => {}
        }
    }
}
