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
#[napi(object)]
pub struct BindingRenameFunctionName {
    pub id: u32,
    pub kind: String,
    pub start: u32,
    pub end: u32,
    pub scope_id: u32,
    pub declaration_scope_id: u32,
    pub arrow: bool,
    pub name: String,
}
#[napi(object)]
pub struct BindingRenameClassName {
    pub id: u32,
    pub start: u32,
    pub end: u32,
    pub name: String,
    pub home: ExtractionClassHome,
}
#[napi(object)]
pub struct NativeBindingRenameNamePlan {
    pub functions: Vec<BindingRenameFunctionName>,
    pub classes: Vec<BindingRenameClassName>,
    pub scope_entry: Option<ExtractionScopeNameEntry>,
}
#[napi(object)]
#[derive(Clone)]
pub struct ExtractionScopeNameEntry {
    pub kind: String,
    pub owner_id: u32,
    pub start: u32,
    pub end: u32,
    pub insertion: u32,
}
#[napi(object)]
#[derive(Clone)]
pub struct ExtractionClassHome {
    pub class_id: u32,
    pub r#static: bool,
    pub class_insertion: u32,
    pub class_name: Option<String>,
    pub class_name_binding: Option<ExtractionCapture>,
    pub class_name_insertion: Option<u32>,
    pub inferred_class_name: Option<String>,
    pub inferred_class_name_binding: Option<ExtractionCapture>,
    pub inferred_class_name_dynamic: bool,
    pub class_contextual_key: Option<ExtractionContextualKey>,
}
#[napi(object)]
#[derive(Clone)]
pub struct ExtractionContextualKey {
    pub owner_id: u32,
    pub owner_kind: String,
    pub object_id: Option<u32>,
    pub key_range: ExtractionRange,
    pub computed: bool,
    pub owner_start: u32,
    pub owner_end: u32,
    pub outer_class_id: Option<u32>,
    pub host: Option<super::extraction_owner_facts::OwnerHost>,
}
impl ExtractionClassHome {
    pub fn memory_usage(&self) -> usize {
        self.class_name.as_ref().map_or(0, String::capacity)
            + self
                .class_name_binding
                .as_ref()
                .map_or(0, |binding| binding.name.capacity())
            + self
                .inferred_class_name
                .as_ref()
                .map_or(0, String::capacity)
            + self
                .inferred_class_name_binding
                .as_ref()
                .map_or(0, |binding| binding.name.capacity())
            + self
                .class_contextual_key
                .as_ref()
                .map_or(0, |key| key.owner_kind.capacity())
    }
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
pub struct ExtractionMethodOwner {
    pub kind: String,
    pub name: Option<String>,
    pub key_range: Option<ExtractionRange>,
    pub method_kind: String,
    pub r#static: bool,
    pub private: bool,
    pub dynamic: bool,
    pub decorated: bool,
    pub active_slot: bool,
    pub class_insertion: Option<u32>,
    pub class_id: Option<u32>,
    pub class_name: Option<String>,
    pub class_name_binding: Option<ExtractionCapture>,
    pub class_name_insertion: Option<u32>,
    pub inferred_class_name: Option<String>,
    pub inferred_class_name_binding: Option<ExtractionCapture>,
    pub inferred_class_name_dynamic: bool,
    pub class_contextual_key: Option<ExtractionContextualKey>,
    pub target_id: u32,
    pub target_type: String,
    pub start: u32,
    pub end: u32,
    pub unsupported: Option<String>,
}
impl ExtractionMethodOwner {
    fn memory_usage(&self) -> usize {
        self.kind.capacity()
            + self.name.as_ref().map_or(0, String::capacity)
            + self.method_kind.capacity()
            + self.target_type.capacity()
            + self.unsupported.as_ref().map_or(0, String::capacity)
            + self.class_name.as_ref().map_or(0, String::capacity)
            + self
                .class_name_binding
                .as_ref()
                .map_or(0, |binding| binding.name.capacity())
            + self
                .inferred_class_name
                .as_ref()
                .map_or(0, String::capacity)
            + self
                .inferred_class_name_binding
                .as_ref()
                .map_or(0, |binding| binding.name.capacity())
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
    pub method_kind: Option<String>,
    pub method_owner: Option<ExtractionMethodOwner>,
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
    pub environment: super::extraction_environment::EnvironmentPlan,
    pub environment_captures: Vec<ExtractionCapture>,
    pub environment_unsupported: Option<String>,
}
pub struct FunctionShape {
    pub plan: NativeFunctionExtraction,
    pub params_id: u32,
    pub self_scope: Option<u32>,
    pub closure_hazard: bool,
    pub has_body: bool,
    arrow: bool,
}
#[derive(Default)]
pub struct ExtractionCollector {
    pub enabled: bool,
    pub scope_name_entries: FxHashMap<u32, ExtractionScopeNameEntry>,
    pub lexical: super::extraction_environment::LexicalEnvironmentCollector,
    pub hosts: super::extraction_owner_facts::OwnerHostCollector,
    pub objects: super::extraction_object_owner::ObjectOwnerCollector,
    pub class_owners: super::extraction_class_owner::ClassOwnerCollector,
    method_owners: FxHashMap<u32, ExtractionMethodOwner>,
    inferred_names: FxHashMap<u32, InferredName>,
    private_names: FxHashSet<String>,
    auto_accessor_initializers: FxHashSet<u32>,
    class_names: FxHashMap<u32, (Option<u32>, InferredName)>,
    pub home_boundaries: FxHashMap<u32, ExtractionClassHome>,
    pub contextual_keys: FxHashMap<u32, ExtractionContextualKey>,
    pub class_homes: FxHashMap<u32, ExtractionClassHome>,
    pub shapes: FxHashMap<u32, FunctionShape>,
    pub direct_eval_owners: FxHashSet<u32>,
    stack: Vec<u32>,
    with_depth: u32,
    classes: Vec<(usize, Vec<String>)>,
}
impl ExtractionCollector {
    pub fn contains_private_name(&self, name: &str) -> bool {
        self.private_names.contains(name)
    }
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
        self.lexical.enter(kind, parent, scoping, utf16);
        self.hosts.enter(kind, utf16);
        self.objects
            .enter(kind, parent, self.hosts.current_host(), utf16);
        self.class_owners
            .enter(kind, parent, self.hosts.current_host(), utf16);
        if let AstKind::PrivateIdentifier(identifier) = kind {
            self.private_names.insert(identifier.name.to_string());
        }
        let offset = |offset: u32| utf16.map_or(offset, |index| index[offset as usize]);
        let range = |span: Span| ExtractionRange {
            start: offset(span.start),
            end: offset(span.end),
        };
        if let AstKind::SwitchStatement(statement) = kind
            && let Some(scope) = statement.scope_id.get()
        {
            self.scope_name_entries.insert(
                scope.index() as u32,
                ExtractionScopeNameEntry {
                    kind: "switch".into(),
                    owner_id: statement.node_id.get().index() as u32,
                    start: offset(statement.span.start),
                    end: offset(statement.span.end),
                    insertion: offset(
                        statement
                            .cases
                            .first()
                            .map_or(statement.span.end - 1, |case| case.span.start),
                    ),
                },
            );
        }
        let contextual = match kind {
            AstKind::ObjectProperty(property)
                if property.computed || extraction_key_name(&property.key).is_none() =>
            {
                Some((
                    property.value.node_id().index() as u32,
                    ExtractionContextualKey {
                        owner_id: property.node_id.get().index() as u32,
                        owner_start: offset(property.span.start),
                        owner_end: offset(property.span.end),
                        owner_kind: "object".into(),
                        object_id: parent.and_then(|parent| {
                            if let AstKind::ObjectExpression(object) = parent {
                                Some(object.node_id.get().index() as u32)
                            } else {
                                None
                            }
                        }),
                        outer_class_id: None,
                        key_range: range(property.key.span()),
                        computed: property.computed,
                        host: self.hosts.current_host(),
                    },
                ))
            }
            AstKind::PropertyDefinition(property)
                if property.computed || extraction_key_name(&property.key).is_none() =>
            {
                property.value.as_ref().map(|value| {
                    (
                        value.node_id().index() as u32,
                        ExtractionContextualKey {
                            owner_id: property.node_id.get().index() as u32,
                            owner_start: offset(property.span.start),
                            owner_end: offset(property.span.end),
                            owner_kind: "class-field".into(),
                            object_id: None,
                            outer_class_id: self
                                .home_boundaries
                                .get(&(value.node_id().index() as u32))
                                .map(|home| home.class_id),
                            key_range: range(property.key.span()),
                            computed: property.computed,
                            host: self.hosts.current_host(),
                        },
                    )
                })
            }
            _ => None,
        };
        if let Some((id, key)) = contextual {
            self.contextual_keys.insert(id, key);
        }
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
            if let Some(key) = self
                .contextual_keys
                .get(&(kind.node_id().index() as u32))
                .cloned()
            {
                self.contextual_keys
                    .insert(expression.node_id().index() as u32, key);
            }
        }
        if let AstKind::Class(class) = kind
            && class.id.is_none()
        {
            let context = self
                .inferred_names
                .get(&(class.node_id.get().index() as u32))
                .cloned()
                .unwrap_or_else(|| {
                    contextual_name(parent, scoping, class.node_id.get().index() as u32)
                });
            // Undecorated anonymous class spans begin at the parser's class
            // token. Decorated classes are an explicit earlier-lowering boundary.
            let insertion = (class.decorators.is_empty()
                && source.get(class.span.start as usize..class.span.start as usize + 5)
                    == Some("class"))
            .then(|| offset(class.span.start + 5));
            self.class_names.insert(
                class.body.node_id.get().index() as u32,
                (insertion, context),
            );
        }
        let key_name = extraction_key_name;
        let method_kind = |kind: oxc_ast::ast::MethodDefinitionKind| match kind {
            oxc_ast::ast::MethodDefinitionKind::Get => "get",
            oxc_ast::ast::MethodDefinitionKind::Set => "set",
            _ => "method",
        };
        if let AstKind::ClassBody(body) = kind {
            let class_identifier = match parent {
                Some(AstKind::Class(class)) => class.id.as_ref(),
                _ => None,
            };
            let class_name = class_identifier.map(|id| id.name.to_string());
            let class_name_binding = class_identifier.and_then(|id| {
                id.symbol_id.get().map(|symbol| ExtractionCapture {
                    name: id.name.to_string(),
                    scope_id: scoping.symbol_scope_id(symbol).index() as u32,
                    read: false,
                    write: false,
                })
            });
            let anonymous = self.class_names.get(&(body.node_id.get().index() as u32));
            let class_contextual_key = parent
                .and_then(|class| self.contextual_keys.get(&(class.node_id().index() as u32)))
                .cloned();
            let home = |r#static: bool| ExtractionClassHome {
                class_id: parent.unwrap().node_id().index() as u32,
                r#static,
                class_insertion: offset(body.span.start + 1),
                class_name: class_name.clone(),
                class_name_binding: class_name_binding.clone(),
                class_name_insertion: anonymous.and_then(|(insertion, _)| *insertion),
                inferred_class_name: anonymous
                    .map(|(_, name)| name.name.clone().unwrap_or_default()),
                inferred_class_name_binding: anonymous.and_then(|(_, name)| name.binding.clone()),
                inferred_class_name_dynamic: anonymous.is_some_and(|(_, name)| name.dynamic),
                class_contextual_key: class_contextual_key.clone(),
            };
            self.class_homes
                .insert(parent.unwrap().node_id().index() as u32, home(false));
            for element in &body.body {
                let boundary = match element {
                    oxc_ast::ast::ClassElement::MethodDefinition(method) => {
                        Some((method.value.node_id.get().index() as u32, method.r#static))
                    }
                    oxc_ast::ast::ClassElement::PropertyDefinition(property) => property
                        .value
                        .as_ref()
                        .map(|value| (value.node_id().index() as u32, property.r#static)),
                    oxc_ast::ast::ClassElement::AccessorProperty(property) => property
                        .value
                        .as_ref()
                        .map(|value| (value.node_id().index() as u32, property.r#static)),
                    oxc_ast::ast::ClassElement::StaticBlock(block) => {
                        Some((block.node_id.get().index() as u32, true))
                    }
                    _ => None,
                };
                if let Some((id, r#static)) = boundary {
                    self.home_boundaries.insert(id, home(r#static));
                }
            }
            let signature_slots: FxHashSet<_> = body
                .body
                .iter()
                .filter_map(|element| {
                    let oxc_ast::ast::ClassElement::MethodDefinition(method) = element else {
                        return None;
                    };
                    if method.value.body.is_some() {
                        return None;
                    }
                    key_name(&method.key).map(|name| {
                        (
                            method.r#static,
                            matches!(method.key, PropertyKey::PrivateIdentifier(_)),
                            method.kind as u8,
                            name,
                        )
                    })
                })
                .collect();
            let decorated_class = matches!(parent,Some(AstKind::Class(class)) if !class.decorators.is_empty())
                || body.body.iter().any(|element| matches!(element,oxc_ast::ast::ClassElement::MethodDefinition(method) if !method.decorators.is_empty()));
            let mut later_slots: FxHashMap<(bool, bool, Option<String>), u8> = FxHashMap::default();
            let mut later_unknown = [false; 4];
            for element in body.body.iter().rev() {
                let oxc_ast::ast::ClassElement::MethodDefinition(method) = element else {
                    continue;
                };
                if method.value.body.is_none() {
                    continue;
                }
                let name = key_name(&method.key);
                let private = matches!(method.key, PropertyKey::PrivateIdentifier(_));
                let method_slot = method_kind(method.kind);
                let erased_signatures = !signature_slots.is_empty()
                    && name.as_ref().is_some_and(|name| {
                        signature_slots.contains(&(
                            method.r#static,
                            private,
                            method.kind as u8,
                            name.clone(),
                        ))
                    });
                let namespace = usize::from(method.r#static) * 2 + usize::from(private);
                let slot_bit = match method_slot {
                    "get" => 2,
                    "set" => 4,
                    _ => 1,
                };
                let slots = later_slots
                    .entry((method.r#static, private, name.clone()))
                    .or_default();
                let active_slot = *slots & if slot_bit == 1 { 7 } else { 1 | slot_bit } == 0;
                let uncertain_later = later_unknown[namespace];
                *slots |= slot_bit;
                later_unknown[namespace] |= name.is_none();
                let unsupported = if method.kind == oxc_ast::ast::MethodDefinitionKind::Constructor
                {
                    Some(
                        "constructor extraction requires an owning derived-constructor transform"
                            .into(),
                    )
                } else if erased_signatures {
                    Some("TypeScript method signatures require the owning Class.installMethods operation".into())
                } else if uncertain_later {
                    Some(
                        "method extraction requires evaluated keys for later computed definitions"
                            .into(),
                    )
                } else if decorated_class {
                    Some("extract decorated classes after native decorator lowering".into())
                } else {
                    None
                };
                self.method_owners.insert(
                    method.node_id.get().index() as u32,
                    ExtractionMethodOwner {
                        class_contextual_key: class_contextual_key.clone(),
                        kind: "class".into(),
                        key_range: None,
                        dynamic: name.is_none(),
                        name,
                        method_kind: method_slot.into(),
                        r#static: method.r#static,
                        private,
                        decorated: !method.decorators.is_empty(),
                        active_slot,
                        class_insertion: Some(offset(body.span.start + 1)),
                        class_id: parent.map(|class| class.node_id().index() as u32),
                        class_name: class_name.clone(),
                        class_name_binding: class_name_binding.clone(),
                        class_name_insertion: anonymous.and_then(|(insertion, _)| *insertion),
                        inferred_class_name: anonymous
                            .map(|(_, name)| name.name.clone().unwrap_or_default()),
                        inferred_class_name_binding: anonymous
                            .and_then(|(_, name)| name.binding.clone()),
                        inferred_class_name_dynamic: anonymous
                            .is_some_and(|(_, name)| name.dynamic),
                        target_id: method.node_id.get().index() as u32,
                        target_type: "MethodDefinition".into(),
                        start: offset(method.span.start),
                        end: offset(method.span.end),
                        unsupported,
                    },
                );
            }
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
            let inferred_name = context.name;
            let inferred_name_binding = context.binding;
            let dynamic_name = context.dynamic;
            let method_kind = match parent {
                Some(AstKind::MethodDefinition(method))
                    if method.value.node_id.get().index() as u32 == id =>
                {
                    Some(
                        match method.kind {
                            oxc_ast::ast::MethodDefinitionKind::Get => "get",
                            oxc_ast::ast::MethodDefinitionKind::Set => "set",
                            _ => "method",
                        }
                        .to_owned(),
                    )
                }
                Some(AstKind::ObjectProperty(property))
                    if property.value.node_id().index() as u32 == id
                        && (property.method
                            || property.kind != oxc_ast::ast::PropertyKind::Init) =>
                {
                    Some(
                        match property.kind {
                            oxc_ast::ast::PropertyKind::Get => "get",
                            oxc_ast::ast::PropertyKind::Set => "set",
                            _ => "method",
                        }
                        .to_owned(),
                    )
                }
                _ => None,
            };
            let method_owner = match parent {
                Some(AstKind::MethodDefinition(method))
                    if method.value.node_id.get().index() as u32 == id =>
                {
                    self.method_owners
                        .get(&(method.node_id.get().index() as u32))
                        .cloned()
                }
                Some(AstKind::ObjectProperty(property)) if method_kind.is_some() => {
                    Some(ExtractionMethodOwner {
                        class_contextual_key: None,
                        kind: "object".into(),
                        key_range: property.computed.then(|| range(property.key.span())),
                        name: inferred_name.clone(),
                        method_kind: method_kind.clone().unwrap(),
                        r#static: false,
                        private: false,
                        dynamic: dynamic_name,
                        decorated: false,
                        active_slot: true,
                        class_insertion: None,
                        class_id: None,
                        class_name: None,
                        class_name_binding: None,
                        class_name_insertion: None,
                        inferred_class_name: None,
                        inferred_class_name_binding: None,
                        inferred_class_name_dynamic: false,
                        target_id: property.node_id.get().index() as u32,
                        target_type: "ObjectProperty".into(),
                        start: offset(property.span.start),
                        end: offset(property.span.end),
                        unsupported: None,
                    })
                }
                _ => None,
            };
            let environment_unsupported=unsupported.clone().or_else(|| {
                matches!(parent,Some(AstKind::MethodDefinition(method)) if method.value.node_id.get().index() as u32==id && method.kind==oxc_ast::ast::MethodDefinitionKind::Constructor)
                    .then(||"constructor extraction requires an owning derived-constructor transform".into())
            });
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
                        inferred_name,
                        inferred_name_binding,
                        method_kind,
                        method_owner,
                        dynamic_name,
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
                        environment_unsupported,
                        unsupported,
                        closure_unsupported: None,
                        environment: Default::default(),
                        environment_captures: Vec::new(),
                    },
                    params_id: params.node_id.get().index() as u32,
                    self_scope,
                    closure_hazard: false,
                    has_body: arrow || body.is_some(),
                    arrow,
                },
            );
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
                self.shapes.get_mut(id).unwrap().plan.unsupported = Some(reason.into());
                if !matches!(kind, AstKind::PrivateIdentifier(_)) {
                    self.shapes
                        .get_mut(id)
                        .unwrap()
                        .plan
                        .environment_unsupported = Some(reason.into());
                }
            }
        }
        let arguments = matches!(kind, AstKind::IdentifierReference(id) if id.name == "arguments");
        let lexical =
            matches!(kind, AstKind::ThisExpression(_) | AstKind::NewTarget(_)) || arguments;
        let super_reference = matches!(kind, AstKind::Super(_));
        if lexical || super_reference {
            for id in self.stack[self.lexical.receiver_boundary_depth()..]
                .iter()
                .rev()
            {
                let shape = self.shapes.get_mut(id).unwrap();
                if shape.arrow || super_reference {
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
        self.lexical.leave(kind);
        self.hosts.leave(kind);
        self.class_owners.leave(kind);
        self.objects.leave(kind);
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
        self.lexical.memory_usage()
            + self.direct_eval_owners.capacity() * std::mem::size_of::<u32>()
            + self.hosts.memory_usage()
            + self.objects.memory_usage()
            + self.class_owners.memory_usage()
            + self.method_owners.capacity() * std::mem::size_of::<(u32, ExtractionMethodOwner)>()
            + self
                .method_owners
                .values()
                .map(ExtractionMethodOwner::memory_usage)
                .sum::<usize>()
            + self.inferred_names.capacity() * std::mem::size_of::<(u32, InferredName)>()
            + self
                .inferred_names
                .values()
                .map(|name| {
                    name.name.as_ref().map_or(0, String::capacity)
                        + name
                            .binding
                            .as_ref()
                            .map_or(0, |binding| binding.name.capacity())
                })
                .sum::<usize>()
            + self.class_names.capacity()
                * std::mem::size_of::<(u32, (Option<u32>, InferredName))>()
            + self
                .class_names
                .values()
                .map(|(_, name)| {
                    name.name.as_ref().map_or(0, String::capacity)
                        + name
                            .binding
                            .as_ref()
                            .map_or(0, |binding| binding.name.capacity())
                })
                .sum::<usize>()
            + self.home_boundaries.capacity() * std::mem::size_of::<(u32, ExtractionClassHome)>()
            + self
                .home_boundaries
                .values()
                .map(ExtractionClassHome::memory_usage)
                .sum::<usize>()
            + self.class_homes.capacity() * std::mem::size_of::<(u32, ExtractionClassHome)>()
            + self
                .class_homes
                .values()
                .map(ExtractionClassHome::memory_usage)
                .sum::<usize>()
            + self.contextual_keys.capacity()
                * std::mem::size_of::<(u32, ExtractionContextualKey)>()
            + self
                .contextual_keys
                .values()
                .map(|key| key.owner_kind.capacity())
                .sum::<usize>()
            + self.scope_name_entries.capacity()
                * std::mem::size_of::<(u32, ExtractionScopeNameEntry)>()
            + self
                .scope_name_entries
                .values()
                .map(|entry| entry.kind.capacity())
                .sum::<usize>()
            + self.private_names.capacity() * std::mem::size_of::<String>()
            + self.auto_accessor_initializers.capacity() * std::mem::size_of::<u32>()
            + self
                .private_names
                .iter()
                .map(String::capacity)
                .sum::<usize>()
            + self.classes.capacity() * std::mem::size_of::<(usize, Vec<String>)>()
            + self
                .classes
                .iter()
                .map(|(_, names)| {
                    names.capacity() * std::mem::size_of::<String>()
                        + names.iter().map(String::capacity).sum::<usize>()
                })
                .sum::<usize>()
            + self.shapes.capacity() * std::mem::size_of::<(u32, FunctionShape)>()
            + self
                .shapes
                .values()
                .map(|shape| {
                    shape.plan.directives.capacity() * std::mem::size_of::<ExtractionDirective>()
                        + shape
                            .plan
                            .directives
                            .iter()
                            .map(|directive| directive.value.capacity())
                            .sum::<usize>()
                        + shape.plan.name.as_ref().map_or(0, String::capacity)
                        + shape
                            .plan
                            .inferred_name
                            .as_ref()
                            .map_or(0, String::capacity)
                        + shape
                            .plan
                            .inferred_name_binding
                            .as_ref()
                            .map_or(0, |binding| binding.name.capacity())
                        + shape.plan.method_kind.as_ref().map_or(0, String::capacity)
                        + shape
                            .plan
                            .method_owner
                            .as_ref()
                            .map_or(0, ExtractionMethodOwner::memory_usage)
                        + shape.plan.unsupported.as_ref().map_or(0, String::capacity)
                        + shape
                            .plan
                            .environment_unsupported
                            .as_ref()
                            .map_or(0, String::capacity)
                })
                .sum::<usize>()
    }
}

#[napi(object)]
#[derive(Clone)]
pub struct NativeClassHomePlan {
    pub id: u32,
    pub insertion: u32,
    pub home: ExtractionClassHome,
}
