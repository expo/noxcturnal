//! Class definition order and evaluated-key ownership for extraction installers.
use super::extraction_owner_facts::{OwnerHost as ObjectOwnerHost, OwnerRange as ObjectOwnerRange};
use super::extraction_owner_method_facts::OwnerMethodPlan as ObjectOwnerMethodPlan;
use napi_derive::napi;
use oxc_ast::{
    AstKind,
    ast::{ClassElement, MethodDefinitionKind, PropertyKey},
};
use oxc_span::GetSpan;
use rustc_hash::FxHashMap;

#[napi(object)]
#[derive(Clone)]
pub struct ClassOwnerMethod {
    pub id: u32,
    pub function_id: u32,
    pub kind: String,
    pub computed: bool,
    pub private: bool,
    pub r#static: bool,
    pub name: Option<String>,
    pub key: ObjectOwnerRange,
    pub start: u32,
    pub end: u32,
}
#[napi(object)]
#[derive(Clone)]
pub struct ClassOwnerErasedMethod {
    pub id: u32,
    pub start: u32,
    pub end: u32,
}
#[napi(object)]
#[derive(Clone)]
pub struct ClassOwnerPlan {
    pub home: Option<super::function_extraction::ExtractionClassHome>,
    pub contextual_key: Option<super::function_extraction::ExtractionContextualKey>,
    pub id: u32,
    pub start: u32,
    pub end: u32,
    pub insertion: u32,
    pub methods: Vec<ClassOwnerMethod>,
    pub erased_methods: Vec<ClassOwnerErasedMethod>,
    pub host: Option<ObjectOwnerHost>,
    pub suspension: bool,
    pub unsupported: Option<String>,
    pub plans: Vec<ObjectOwnerMethodPlan>,
}
#[derive(Default)]
pub struct ClassOwnerCollector {
    plans: FxHashMap<u32, ClassOwnerPlan>,
    owners: Vec<(u32, usize)>,
    boundaries: Vec<u32>,
}
impl ClassOwnerCollector {
    pub fn plan(&self, id: u32) -> Option<ClassOwnerPlan> {
        self.plans.get(&id).cloned()
    }
    pub fn enter(
        &mut self,
        kind: AstKind<'_>,
        parent: Option<AstKind<'_>>,
        host: Option<ObjectOwnerHost>,
        utf16: Option<&[u32]>,
    ) {
        let offset = |position: u32| utf16.map_or(position, |index| index[position as usize]);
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
        if initializer
            || matches!(
                kind,
                AstKind::Function(_)
                    | AstKind::ArrowFunctionExpression(_)
                    | AstKind::StaticBlock(_)
            )
        {
            self.boundaries.push(kind.node_id().index() as u32);
        }
        if let AstKind::Class(class) = kind {
            let id = class.node_id.get().index() as u32;
            let erased_methods = class
                .body
                .body
                .iter()
                .filter_map(|element| {
                    let ClassElement::MethodDefinition(method) = element else {
                        return None;
                    };
                    method.value.body.is_none().then(|| ClassOwnerErasedMethod {
                        id: method.node_id.get().index() as u32,
                        start: offset(method.span.start),
                        end: offset(method.span.end),
                    })
                })
                .collect();
            let methods = class
                .body
                .body
                .iter()
                .filter_map(|element| {
                    let ClassElement::MethodDefinition(method) = element else {
                        return None;
                    };
                    method.value.body.as_ref()?;
                    let private = matches!(method.key, PropertyKey::PrivateIdentifier(_));
                    Some(ClassOwnerMethod {
                        id: method.node_id.get().index() as u32,
                        function_id: method.value.node_id.get().index() as u32,
                        kind: match method.kind {
                            MethodDefinitionKind::Constructor => "constructor",
                            MethodDefinitionKind::Get => "get",
                            MethodDefinitionKind::Set => "set",
                            MethodDefinitionKind::Method => "method",
                        }
                        .into(),
                        computed: method.computed,
                        private,
                        r#static: method.r#static,
                        name: super::function_extraction::extraction_key_name(&method.key),
                        key: ObjectOwnerRange {
                            start: offset(method.key.span().start),
                            end: offset(method.key.span().end),
                        },
                        start: offset(method.span.start),
                        end: offset(method.span.end),
                    })
                })
                .collect();
            let decorated=!class.decorators.is_empty() || class.body.body.iter().any(|element|matches!(element,ClassElement::MethodDefinition(method) if !method.decorators.is_empty()));
            let unsupported = if decorated {
                Some("extract decorated classes after native decorator lowering".into())
            } else if class
                .body
                .body
                .iter()
                .any(|element| matches!(element, ClassElement::AccessorProperty(_)))
            {
                Some("extract classes after native auto-accessor lowering".into())
            } else {
                None
            };
            self.plans.insert(
                id,
                ClassOwnerPlan {
                    id,
                    start: offset(class.span.start),
                    end: offset(class.span.end),
                    insertion: offset(class.body.span.start + 1),
                    methods,
                    erased_methods,
                    host,
                    suspension: false,
                    unsupported,
                    plans: Vec::new(),
                    contextual_key: None,
                    home: None,
                },
            );
            self.owners.push((id, self.boundaries.len()));
        }
        let eval = super::is_direct_eval_call(kind);
        for &(id, boundary) in &self.owners {
            if matches!(
                kind,
                AstKind::AwaitExpression(_) | AstKind::YieldExpression(_)
            ) && boundary == self.boundaries.len()
            {
                self.plans.get_mut(&id).unwrap().suspension = true;
            }
            if eval || matches!(kind, AstKind::WithStatement(_)) {
                self.plans.get_mut(&id).unwrap().unsupported = Some(
                    "class owner extraction cannot preserve direct eval or dynamic scope".into(),
                );
            }
        }
    }
    pub fn leave(&mut self, kind: AstKind<'_>) {
        if matches!(kind, AstKind::Class(_)) {
            self.owners.pop();
        }
        if self
            .boundaries
            .last()
            .is_some_and(|id| *id == kind.node_id().index() as u32)
        {
            self.boundaries.pop();
        }
    }
    pub fn memory_usage(&self) -> usize {
        self.plans.capacity() * std::mem::size_of::<(u32, ClassOwnerPlan)>()
            + self
                .plans
                .values()
                .map(|plan| {
                    plan.methods.capacity() * std::mem::size_of::<ClassOwnerMethod>()
                        + plan.erased_methods.capacity()
                            * std::mem::size_of::<ClassOwnerErasedMethod>()
                        + plan
                            .methods
                            .iter()
                            .map(|method| {
                                method.kind.capacity()
                                    + method.name.as_ref().map_or(0, String::capacity)
                            })
                            .sum::<usize>()
                        + plan.unsupported.as_ref().map_or(0, String::capacity)
                })
                .sum::<usize>()
            + self.owners.capacity() * std::mem::size_of::<(u32, usize)>()
            + self.boundaries.capacity() * std::mem::size_of::<u32>()
    }
}
