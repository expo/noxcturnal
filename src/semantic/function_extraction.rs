//! Retained extraction syntax and lexical hazards, collected in the semantic walk.
use napi_derive::napi;
use oxc_ast::{
    AstKind,
    ast::{ArrowFunctionBody, FunctionBody, PropertyKey},
};
use oxc_semantic::Scoping;
use oxc_span::{GetSpan, Span};
use rustc_hash::{FxHashMap, FxHashSet};

#[napi(object)]
#[derive(Clone)]
pub struct ExtractionRange {
    pub start: u32,
    pub end: u32,
}
#[napi(object)]
#[derive(Clone)]
pub struct ExtractionDirective {
    pub start: u32,
    pub end: u32,
    pub value: String,
}
#[napi(object)]
#[derive(Clone)]
pub struct ExtractionCapture {
    pub name: String,
    pub scope_id: u32,
    pub read: bool,
    pub write: bool,
}
#[derive(Clone, Default)]
struct InferredName {
    name: Option<String>,
    binding: Option<ExtractionCapture>,
    dynamic: bool,
}
pub(crate) fn extraction_key_name(key: &PropertyKey<'_>) -> Option<String> {
    match key {
        PropertyKey::PrivateIdentifier(key) => Some(format!("#{}", key.name)),
        PropertyKey::NumericLiteral(literal) => {
            use oxc_syntax::number::ToJsString;
            Some(if literal.value == 0.0 {
                "0".into()
            } else {
                literal.value.to_js_string()
            })
        }
        PropertyKey::StringLiteral(literal) if literal.lone_surrogates => None,
        PropertyKey::TemplateLiteral(literal)
            if literal.quasis.iter().any(|quasi| quasi.lone_surrogates) =>
        {
            None
        }
        PropertyKey::StaticIdentifier(_)
        | PropertyKey::StringLiteral(_)
        | PropertyKey::BigIntLiteral(_)
        | PropertyKey::NullLiteral(_)
        | PropertyKey::TemplateLiteral(_) => key.static_name().map(|name| name.into_owned()),
        _ => None,
    }
}
fn contextual_name(parent: Option<AstKind<'_>>, scoping: &Scoping, node_id: u32) -> InferredName {
    let matches = |id: oxc_syntax::node::NodeId| id.index() as u32 == node_id;
    let eligible = match parent {
        Some(AstKind::MethodDefinition(node)) => matches(node.value.node_id.get()),
        Some(AstKind::ObjectProperty(node)) => {
            matches(node.value.node_id())
                && !(!node.computed
                    && !node.shorthand
                    && !node.method
                    && node.kind == oxc_ast::ast::PropertyKind::Init
                    && extraction_key_name(&node.key).as_deref() == Some("__proto__"))
        }
        Some(AstKind::PropertyDefinition(node)) => node
            .value
            .as_ref()
            .is_some_and(|value| matches(value.node_id())),
        Some(AstKind::VariableDeclarator(node)) => node
            .init
            .as_ref()
            .is_some_and(|value| matches(value.node_id())),
        Some(AstKind::AssignmentPattern(node)) => matches(node.right.node_id()),
        Some(AstKind::AssignmentExpression(node)) => {
            matches(node.right.node_id())
                && (node.operator.is_assign() || node.operator.is_logical())
        }
        Some(AstKind::AssignmentTargetWithDefault(node)) => matches(node.init.node_id()),
        Some(AstKind::AssignmentTargetPropertyIdentifier(node)) => node
            .init
            .as_ref()
            .is_some_and(|value| matches(value.node_id())),
        _ => true,
    };
    if !eligible {
        return InferredName::default();
    }
    let property_name = extraction_key_name;
    let name = match parent {
        Some(AstKind::MethodDefinition(node)) => property_name(&node.key),
        Some(AstKind::ObjectProperty(node)) => property_name(&node.key),
        Some(AstKind::PropertyDefinition(node)) => property_name(&node.key),
        Some(AstKind::VariableDeclarator(node)) => node
            .id
            .get_binding_identifier()
            .map(|id| id.name.to_string()),
        Some(AstKind::AssignmentPattern(node)) => node
            .left
            .get_binding_identifier()
            .map(|id| id.name.to_string()),
        Some(AstKind::ExportDefaultDeclaration(_)) => Some("default".into()),
        Some(AstKind::AssignmentExpression(node)) => match &node.left {
            oxc_ast::ast::AssignmentTarget::AssignmentTargetIdentifier(id) => {
                Some(id.name.to_string())
            }
            _ => None,
        },
        Some(AstKind::AssignmentTargetWithDefault(node)) => match &node.binding {
            oxc_ast::ast::AssignmentTarget::AssignmentTargetIdentifier(id) => {
                Some(id.name.to_string())
            }
            _ => None,
        },
        Some(AstKind::AssignmentTargetPropertyIdentifier(node)) => {
            Some(node.binding.name.to_string())
        }
        _ => None,
    };
    let binding = match parent {
        Some(AstKind::VariableDeclarator(node)) => node.id.get_binding_identifier(),
        Some(AstKind::AssignmentPattern(node)) => node.left.get_binding_identifier(),
        _ => None,
    }
    .and_then(|id| {
        id.symbol_id.get().map(|symbol| ExtractionCapture {
            name: id.name.to_string(),
            scope_id: scoping.symbol_scope_id(symbol).index() as u32,
            read: false,
            write: false,
        })
    })
    .or_else(|| match parent {
        Some(AstKind::AssignmentExpression(node)) => match &node.left {
            oxc_ast::ast::AssignmentTarget::AssignmentTargetIdentifier(id) => id
                .reference_id
                .get()
                .and_then(|reference| scoping.get_reference(reference).symbol_id())
                .map(|symbol| ExtractionCapture {
                    name: id.name.to_string(),
                    scope_id: scoping.symbol_scope_id(symbol).index() as u32,
                    read: false,
                    write: false,
                }),
            _ => None,
        },
        Some(AstKind::AssignmentTargetWithDefault(node)) => match &node.binding {
            oxc_ast::ast::AssignmentTarget::AssignmentTargetIdentifier(id) => id
                .reference_id
                .get()
                .and_then(|reference| scoping.get_reference(reference).symbol_id())
                .map(|symbol| ExtractionCapture {
                    name: id.name.to_string(),
                    scope_id: scoping.symbol_scope_id(symbol).index() as u32,
                    read: false,
                    write: false,
                }),
            _ => None,
        },
        Some(AstKind::AssignmentTargetPropertyIdentifier(node)) => node
            .binding
            .reference_id
            .get()
            .and_then(|reference| scoping.get_reference(reference).symbol_id())
            .map(|symbol| ExtractionCapture {
                name: node.binding.name.to_string(),
                scope_id: scoping.symbol_scope_id(symbol).index() as u32,
                read: false,
                write: false,
            }),
        _ => None,
    });
    let dynamic = name.is_none()
        && matches!(
            parent,
            Some(
                AstKind::MethodDefinition(_)
                    | AstKind::ObjectProperty(_)
                    | AstKind::PropertyDefinition(_)
            )
        );
    InferredName {
        name,
        binding,
        dynamic,
    }
}
#[napi(object)]
#[derive(Clone)]
pub struct NativeFunctionExtraction {
    pub params: ExtractionRange,
    pub body: ExtractionRange,
    pub type_parameters: Option<ExtractionRange>,
    pub return_type: Option<ExtractionRange>,
    pub directives: Vec<ExtractionDirective>,
    pub name: Option<String>,
    pub name_binding: Option<ExtractionCapture>,
    pub inferred_name: Option<String>,
    pub inferred_name_binding: Option<ExtractionCapture>,
    pub dynamic_name: bool,
    pub name_range: Option<ExtractionRange>,
    pub requires_container: bool,
    pub r#async: bool,
    pub generator: bool,
    pub arrow: bool,
    pub strict: bool,
    pub captures: Vec<String>,
    pub capture_bindings: Vec<ExtractionCapture>,
    pub unsupported: Option<String>,
    pub closure_unsupported: Option<String>,
    pub environment_captures: Vec<ExtractionCapture>,
    pub environment_unsupported: Option<String>,
    pub environment: super::extraction_environment::EnvironmentPlan,
}
pub struct FunctionShape {
    pub plan: NativeFunctionExtraction,
    pub params_id: u32,
    pub self_scope: Option<u32>,
    pub closure_hazard: bool,
    arrow: bool,
}
#[derive(Default)]
pub struct ExtractionCollector {
    pub enabled: bool,
    pub shapes: FxHashMap<u32, FunctionShape>,
    pub direct_eval_owners: FxHashSet<u32>,
    inferred_names: FxHashMap<u32, InferredName>,
    stack: Vec<u32>,
    receiver_boundaries: Vec<(u32, usize)>,
    auto_accessor_initializers: FxHashSet<u32>,
    with_depth: u32,
    classes: Vec<(usize, Vec<String>)>,
}
impl ExtractionCollector {
    pub fn enter(
        &mut self,
        kind: AstKind<'_>,
        parent: Option<AstKind<'_>>,
        scoping: &Scoping,
        source: &str,
        utf16: Option<&[u32]>,
    ) {
        self.enabled = true;
        if let AstKind::AccessorProperty(property) = kind
            && let Some(value) = &property.value
        {
            self.auto_accessor_initializers
                .insert(super::runtime_inner_expression(value).node_id().index() as u32);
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
            self.receiver_boundaries
                .push((kind.node_id().index() as u32, self.stack.len()));
        }

        let offset = |offset: u32| utf16.map_or(offset, |index| index[offset as usize]);
        let range = |span: Span| ExtractionRange {
            start: offset(span.start),
            end: offset(span.end),
        };
        let wrapped = match kind {
            AstKind::ParenthesizedExpression(node) => Some(&node.expression),
            AstKind::TSAsExpression(node) => Some(&node.expression),
            AstKind::TSSatisfiesExpression(node) => Some(&node.expression),
            AstKind::TSNonNullExpression(node) => Some(&node.expression),
            AstKind::TSTypeAssertion(node) => Some(&node.expression),
            AstKind::TSInstantiationExpression(node) => Some(&node.expression),
            _ => None,
        };
        if let Some(expression) = wrapped {
            let context = self
                .inferred_names
                .get(&(kind.node_id().index() as u32))
                .cloned()
                .unwrap_or_else(|| contextual_name(parent, scoping, kind.node_id().index() as u32));
            self.inferred_names
                .insert(expression.node_id().index() as u32, context);
        }
        let function = match kind {
            AstKind::Function(node) => Some((
                &node.params,
                node.body.as_deref(),
                node.type_parameters.as_ref().map(|v| v.span()),
                node.return_type.as_ref().map(|v| v.span()),
                node.id.as_ref().map(|id| id.name.to_string()),
                node.id
                    .as_ref()
                    .and_then(|id| id.symbol_id.get())
                    .map(|id| scoping.symbol_scope_id(id).index() as u32),
                node.r#async,
                node.generator,
                node.scope_id.get(),
                false,
                node.this_param.is_some(),
            )),
            AstKind::ArrowFunctionExpression(node) => Some((
                &node.params,
                match &node.body {
                    ArrowFunctionBody::FunctionBody(body) => Some(&**body),
                    _ => None,
                },
                node.type_parameters.as_ref().map(|v| v.span()),
                node.return_type.as_ref().map(|v| v.span()),
                None,
                None,
                node.r#async,
                false,
                node.scope_id.get(),
                true,
                false,
            )),
            _ => None,
        };
        if let Some((
            params,
            body,
            types,
            returns,
            name,
            self_scope,
            r#async,
            generator,
            scope,
            arrow,
            this_param,
        )) = function
        {
            let id = kind.node_id().index() as u32;
            let mut params_span = params.span;
            if source.as_bytes().get(params_span.start as usize) == Some(&b'(') {
                params_span.start += 1;
                params_span.end -= 1;
            }
            let body_span = body.map_or(Span::new(0, 0), |body: &FunctionBody<'_>| {
                Span::new(body.span.start + 1, body.span.end - 1)
            });
            let unsupported = if body.is_none() {
                Some("extraction requires a function with a block body".into())
            } else if self.auto_accessor_initializers.contains(&id) {
                Some(
                    "extract auto-accessor initializers after native auto-accessor lowering".into(),
                )
            } else if this_param {
                Some("extraction does not support TypeScript this parameters".into())
            } else if self.with_depth > 0 {
                Some("extraction cannot preserve a with environment".into())
            } else {
                None
            };
            let context = self
                .inferred_names
                .get(&id)
                .cloned()
                .unwrap_or_else(|| contextual_name(parent, scoping, id));
            let name_binding =
                name.as_ref()
                    .zip(self_scope)
                    .map(|(name, scope_id)| ExtractionCapture {
                        name: name.clone(),
                        scope_id,
                        read: false,
                        write: false,
                    });
            self.shapes.insert(
                id,
                FunctionShape {
                    plan: NativeFunctionExtraction {
                        params: range(params_span),
                        body: range(body_span),
                        type_parameters: types.map(range),
                        return_type: returns.map(range),
                        directives: body
                            .into_iter()
                            .flat_map(|body| body.directives.iter())
                            .map(|directive| ExtractionDirective {
                                start: offset(directive.span.start),
                                end: offset(directive.span.end),
                                value: directive.directive.to_string(),
                            })
                            .collect(),
                        name,
                        name_binding,
                        inferred_name: context.name,
                        inferred_name_binding: context.binding,
                        dynamic_name: context.dynamic,
                        name_range: match kind {
                            AstKind::Function(node) => node.id.as_ref().map(|id| range(id.span)),
                            _ => None,
                        },
                        requires_container: match parent {
                            Some(AstKind::MethodDefinition(method)) => {
                                method.value.node_id.get().index() as u32 == id
                            }
                            Some(AstKind::ObjectProperty(property)) => {
                                property.value.node_id().index() as u32 == id
                                    && (property.method
                                        || property.kind != oxc_ast::ast::PropertyKind::Init)
                            }
                            _ => false,
                        },
                        r#async,
                        generator,
                        arrow,
                        strict: scope.is_some_and(|id| scoping.scope_flags(id).is_strict_mode()),
                        captures: Vec::new(),
                        capture_bindings: Vec::new(),
                        environment_unsupported: unsupported.clone(),
                        environment_captures: Vec::new(),
                        environment: Default::default(),
                        unsupported,
                        closure_unsupported: None,
                    },
                    params_id: params.node_id.get().index() as u32,
                    self_scope,
                    closure_hazard: false,
                    arrow,
                },
            );
            if self.shapes[&id].plan.requires_container || self.shapes[&id].plan.dynamic_name {
                self.shapes
                    .get_mut(&id)
                    .unwrap()
                    .plan
                    .environment_unsupported =
                    Some("method environments require owner extraction support".into());
            }
            self.stack.push(id);
        }
        if matches!(kind, AstKind::WithStatement(_)) {
            self.with_depth += 1;
        }
        if let AstKind::ClassBody(body) = kind {
            // Heritage/decorators use the enclosing private environment; this
            // class's private names become visible only inside its body.
            let names = body
                .body
                .iter()
                .filter_map(|element| match element.property_key() {
                    Some(PropertyKey::PrivateIdentifier(key)) => Some(key.name.to_string()),
                    _ => None,
                })
                .collect();
            self.classes.push((self.stack.len(), names));
        }
        let eval = super::is_direct_eval_call(kind);
        if eval {
            // Semantic DirectEval flags propagate to Program, including calls in
            // unrelated functions. Retain the actual lexical owner instead.
            self.direct_eval_owners
                .insert(self.stack.last().copied().unwrap_or(0));
        }
        if eval
            || matches!(
                kind,
                AstKind::WithStatement(_) | AstKind::PrivateIdentifier(_)
            )
        {
            let reason = if eval {
                "extraction cannot preserve direct eval"
            } else {
                "extraction cannot preserve private names or dynamic scope"
            };
            let first = if let AstKind::PrivateIdentifier(identifier) = kind {
                self.classes
                    .iter()
                    .rev()
                    .find(|(_, names)| names.iter().any(|name| name == identifier.name.as_str()))
                    .map_or(0, |(depth, _)| *depth)
            } else {
                0
            };
            for id in &self.stack[first..] {
                let plan = &mut self.shapes.get_mut(id).unwrap().plan;
                plan.unsupported = Some(reason.into());
                plan.environment_unsupported = Some(reason.into());
            }
        }
        let arguments = matches!(kind, AstKind::IdentifierReference(id) if id.name == "arguments");
        let lexical =
            matches!(kind, AstKind::ThisExpression(_) | AstKind::NewTarget(_)) || arguments;
        let super_reference = matches!(kind, AstKind::Super(_));
        if lexical || super_reference {
            for id in self.stack[self
                .receiver_boundaries
                .last()
                .map_or(0, |(_, depth)| *depth)..]
                .iter()
                .rev()
            {
                let shape = self.shapes.get_mut(id).unwrap();
                if shape.arrow || super_reference {
                    shape.plan.environment_unsupported =
                        Some("lexical extraction requires a later capability bridge".into());
                    shape.plan.unsupported = Some(
                        "extraction cannot preserve lexical this, arguments, new.target, or super"
                            .into(),
                    );
                }
                if arguments {
                    shape.closure_hazard = true;
                }
                if !shape.arrow {
                    break;
                }
            }
        }
    }
    pub fn leave(&mut self, kind: AstKind<'_>) {
        if self
            .receiver_boundaries
            .last()
            .is_some_and(|(id, _)| *id == kind.node_id().index() as u32)
        {
            self.receiver_boundaries.pop();
        }
        if matches!(
            kind,
            AstKind::Function(_) | AstKind::ArrowFunctionExpression(_)
        ) {
            self.stack.pop();
        }
        if matches!(kind, AstKind::WithStatement(_)) {
            self.with_depth -= 1;
        }
        if matches!(kind, AstKind::ClassBody(_)) {
            self.classes.pop();
        }
    }
    pub fn memory_usage(&self) -> usize {
        let string = |value: &Option<String>| value.as_ref().map_or(0, String::capacity);
        self.inferred_names.capacity() * std::mem::size_of::<(u32, InferredName)>()
            + self.inferred_names.values().map(|name| string(&name.name) + name.binding.as_ref().map_or(0, |binding| binding.name.capacity())).sum::<usize>()
            + self.shapes.capacity() * std::mem::size_of::<(u32, FunctionShape)>()
            + self
                .shapes
                .values()
                .map(|shape| {
                    let plan = &shape.plan;
                    plan.directives.capacity() * std::mem::size_of::<ExtractionDirective>()
                        + plan
                            .directives
                            .iter()
                            .map(|directive| directive.value.capacity())
                            .sum::<usize>()
                        + plan.captures.capacity() * std::mem::size_of::<String>()
                        + plan.captures.iter().map(String::capacity).sum::<usize>()
                        + plan.capture_bindings.capacity()
                            * std::mem::size_of::<ExtractionCapture>()
                        + plan
                            .capture_bindings
                            .iter()
                            .map(|capture| capture.name.capacity())
                            .sum::<usize>()
                        + string(&plan.name)
                        + string(&plan.unsupported)
                        + string(&plan.closure_unsupported)
                        + string(&plan.inferred_name)
                        + string(&plan.environment_unsupported)
                        + plan.inferred_name_binding.as_ref().map_or(0, |binding| binding.name.capacity())
                        + plan.environment_captures.capacity() * std::mem::size_of::<ExtractionCapture>()
                        + plan.environment_captures.iter().map(|capture| capture.name.capacity()).sum::<usize>()
                        + plan.environment.rewrites.capacity() * std::mem::size_of::<super::extraction_environment::EnvironmentRewrite>()
                        + plan.environment.rewrites.iter().map(|rewrite| rewrite.parts.capacity() * std::mem::size_of::<super::extraction_environment::EnvironmentPart>() + rewrite.parts.iter().map(|part| string(&part.text)).sum::<usize>()).sum::<usize>()
                        + plan
                            .name_binding
                            .as_ref()
                            .map_or(0, |binding| binding.name.capacity())
                })
                .sum::<usize>()
            + self.stack.capacity() * std::mem::size_of::<u32>()
            + self.receiver_boundaries.capacity() * std::mem::size_of::<(u32, usize)>()
            + self.auto_accessor_initializers.capacity() * std::mem::size_of::<u32>()
            + self.direct_eval_owners.capacity() * std::mem::size_of::<u32>()
            + self.classes.capacity() * std::mem::size_of::<(usize, Vec<String>)>()
            + self
                .classes
                .iter()
                .map(|(_, names)| {
                    names.capacity() * std::mem::size_of::<String>()
                        + names.iter().map(String::capacity).sum::<usize>()
                })
                .sum::<usize>()
    }
}
