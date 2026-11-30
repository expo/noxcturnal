//! Ordered object-literal ownership facts for method installation. Identifiers
//! select owners/properties/functions; ranges only copy immutable operands.
use super::extraction_owner_facts::{OwnerHost as ObjectOwnerHost, OwnerRange as ObjectOwnerRange};
use super::extraction_owner_method_facts::OwnerMethodPlan as ObjectOwnerMethodPlan;
use napi_derive::napi;
use oxc_ast::{
    AstKind,
    ast::{CommentPosition, Expression, ObjectPropertyKind, PropertyKey, PropertyKind},
};
use oxc_span::{GetSpan, Span};
use rustc_hash::FxHashMap;

#[napi(object)]
#[derive(Clone)]
pub struct ObjectOwnerProperty {
    pub id: u32,
    pub kind: String,
    pub computed: bool,
    pub key: Option<String>,
    pub key_range: Option<ObjectOwnerRange>,
    pub value: ObjectOwnerRange,
    pub function_id: Option<u32>,
}
#[napi(object)]
#[derive(Clone)]
pub struct ObjectOwnerPlan {
    pub id: u32,
    pub start: u32,
    pub end: u32,
    pub properties: Vec<ObjectOwnerProperty>,
    pub suspension: bool,
    pub host: Option<ObjectOwnerHost>,
    pub unsupported: Option<String>,
    pub methods: Vec<ObjectOwnerMethodPlan>,
}
#[derive(Default)]
pub struct ObjectOwnerCollector {
    plans: FxHashMap<u32, ObjectOwnerPlan>,
    owners: Vec<(u32, usize)>,
    boundaries: Vec<u32>,
    comments: Vec<(u32, u32, u32)>,
}
impl ObjectOwnerCollector {
    pub fn plan(&self, id: u32) -> Option<ObjectOwnerPlan> {
        self.plans.get(&id).cloned()
    }
    pub fn enter(
        &mut self,
        kind: AstKind<'_>,
        parent: Option<AstKind<'_>>,
        host: Option<ObjectOwnerHost>,
        utf16: Option<&[u32]>,
    ) {
        if let AstKind::Program(program) = kind {
            self.comments = program
                .comments
                .iter()
                .filter(|comment| comment.position == CommentPosition::Leading)
                .map(|comment| (comment.span.start, comment.span.end, comment.attached_to))
                .collect();
            self.comments.sort_unstable_by_key(|comment| comment.2);
        }
        let offset = |position: u32| utf16.map_or(position, |index| index[position as usize]);
        let range = |span: Span| ObjectOwnerRange {
            start: offset(span.start),
            end: offset(span.end),
        };
        let comments = &self.comments;
        let operand = |span: Span| {
            range(Span::new(
                comments[comments.partition_point(|comment| comment.2 < span.start)
                    ..comments.partition_point(|comment| comment.2 <= span.start)]
                    .iter()
                    .filter(|(_, end, _)| *end <= span.start)
                    .map(|(start, _, _)| *start)
                    .min()
                    .unwrap_or(span.start),
                span.end,
            ))
        };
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
        if let AstKind::ObjectExpression(object) = kind {
            let id = object.node_id.get().index() as u32;
            let properties = object
                .properties
                .iter()
                .map(|property| match property {
                    ObjectPropertyKind::SpreadProperty(spread) => ObjectOwnerProperty {
                        id: spread.node_id.get().index() as u32,
                        kind: "spread".into(),
                        computed: false,
                        key: None,
                        key_range: None,
                        value: operand(spread.argument.span()),
                        function_id: None,
                    },
                    ObjectPropertyKind::ObjectProperty(property) => {
                        let key = super::function_extraction::extraction_key_name(&property.key);
                        let kind = match property.kind {
                            PropertyKind::Get => "get",
                            PropertyKind::Set => "set",
                            PropertyKind::Init if property.method => "method",
                            PropertyKind::Init
                                if !property.computed
                                    && !property.shorthand
                                    && key.as_deref() == Some("__proto__") =>
                            {
                                "prototype"
                            }
                            _ => "data",
                        };
                        let function_id = if matches!(kind, "method" | "get" | "set") {
                            match &property.value {
                                Expression::FunctionExpression(function) => {
                                    Some(function.node_id.get().index() as u32)
                                }
                                _ => None,
                            }
                        } else {
                            None
                        };
                        ObjectOwnerProperty {
                            id: property.node_id.get().index() as u32,
                            kind: kind.into(),
                            computed: property.computed,
                            key,
                            key_range: (property.computed
                                || !matches!(property.key, PropertyKey::StaticIdentifier(_)))
                            .then(|| operand(property.key.span())),
                            value: operand(property.value.span()),
                            function_id,
                        }
                    }
                })
                .collect();
            self.plans.insert(
                id,
                ObjectOwnerPlan {
                    id,
                    start: offset(object.span.start),
                    end: offset(object.span.end),
                    properties,
                    suspension: false,
                    host,
                    unsupported: None,
                    methods: Vec::new(),
                },
            );
            self.owners.push((id, self.boundaries.len()));
        }
        let direct_eval = super::is_direct_eval_call(kind);
        for &(owner, boundary) in &self.owners {
            if matches!(
                kind,
                AstKind::AwaitExpression(_) | AstKind::YieldExpression(_)
            ) && boundary == self.boundaries.len()
            {
                self.plans.get_mut(&owner).unwrap().suspension = true;
            }
            if direct_eval || matches!(kind, AstKind::WithStatement(_)) {
                self.plans.get_mut(&owner).unwrap().unsupported = Some(
                    "object owner extraction cannot preserve direct eval or dynamic scope".into(),
                );
            }
        }
    }
    pub fn leave(&mut self, kind: AstKind<'_>) {
        if matches!(kind, AstKind::ObjectExpression(_)) {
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
        self.plans.capacity() * std::mem::size_of::<(u32, ObjectOwnerPlan)>()
            + self
                .plans
                .values()
                .map(|plan| {
                    plan.properties.capacity() * std::mem::size_of::<ObjectOwnerProperty>()
                        + plan
                            .properties
                            .iter()
                            .map(|property| {
                                property.kind.capacity()
                                    + property.key.as_ref().map_or(0, String::capacity)
                            })
                            .sum::<usize>()
                        + plan.unsupported.as_ref().map_or(0, String::capacity)
                })
                .sum::<usize>()
            + self.owners.capacity() * std::mem::size_of::<(u32, usize)>()
            + self.boundaries.capacity() * std::mem::size_of::<u32>()
            + self.comments.capacity() * std::mem::size_of::<(u32, u32, u32)>()
    }
}
