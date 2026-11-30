//! Isolated expression-copy recipes selected by semantic identities.
use super::{ABSENT_ID, RetainedIndex, SemanticReference};
use crate::generated::event_schema::{alias_matches, ast_kind_protocol_id, node_type_name};
use napi::{Error, Result, Status};
use napi_derive::napi;
use oxc_allocator::GetAddress;
use oxc_ast::AstKind;
use rustc_hash::{FxHashMap, FxHashSet};

#[napi(object)]
pub struct NativeExpressionCopyRename {
    pub scope_id: u32,
    pub name: String,
    pub replacement: String,
}
#[napi(object)]
pub struct NativeExpressionCopySubstitution {
    pub node_id: Option<u32>,
    pub scope_id: Option<u32>,
    pub name: Option<String>,
    pub replacement: u32,
}
#[napi(object)]
pub struct NativeExpressionCopyPart {
    pub start: Option<u32>,
    pub end: Option<u32>,
    pub text: Option<String>,
    pub substitution: Option<u32>,
}
#[napi(object)]
pub struct NativeExpressionCopyPlan {
    pub parts: Vec<NativeExpressionCopyPart>,
}
fn invalid(message: &str) -> Error {
    Error::new(Status::InvalidArg, message)
}
impl RetainedIndex {
    /// Reference selection follows native subtree identity, including nodes with
    /// coincident source spans. Unrelated occurrences are indexed once per phase.
    fn copy_references(&self, root: u32, binding: (u32, u32)) -> &[SemanticReference] {
        let index = self.copy_reference_index.get_or_init(|| {
            let mut ordered = FxHashMap::default();
            for (&key, binding) in &self.bindings {
                ordered.insert(
                    key,
                    binding
                        .references
                        .iter(&self.reference_links)
                        .cloned()
                        .collect::<Vec<_>>(),
                );
            }
            for (&name, references) in &self.globals {
                ordered.insert(
                    (ABSENT_ID, name),
                    references
                        .iter(&self.reference_links)
                        .cloned()
                        .collect::<Vec<_>>(),
                );
            }
            for references in ordered.values_mut() {
                references.sort_unstable_by_key(|reference| {
                    self.subtree_range(reference.node_id()).start
                });
            }
            ordered
        });
        let Some(references) = index.get(&binding) else {
            return &[];
        };
        let range = self.subtree_range(root);
        let start = references.partition_point(|reference| {
            self.subtree_range(reference.node_id()).start < range.start
        });
        let end = references
            .partition_point(|reference| self.subtree_range(reference.node_id()).start < range.end);
        &references[start..end]
    }

    pub(crate) fn record_copy_expression(
        &mut self,
        kind: AstKind<'_>,
        parent: Option<AstKind<'_>>,
    ) {
        if let AstKind::IdentifierReference(reference) = kind {
            let name = self.intern_identifier_name(reference.name.as_str());
            self.copy_reference_names
                .insert(kind.node_id().index() as u32, name);
        }
        let nodes = self.copy_expressions.get_or_insert_with(FxHashMap::default);
        let name = node_type_name(ast_kind_protocol_id(kind)).unwrap_or("");
        let parent_name = parent
            .and_then(|parent| node_type_name(ast_kind_protocol_id(parent)))
            .unwrap_or("");
        let expression = match kind {
            AstKind::BindingIdentifier(_) | AstKind::IdentifierName(_) | AstKind::Super(_) => false,
            AstKind::IdentifierReference(_)
                if (parent_name.starts_with("TS")
                    && !matches!(
                        parent_name,
                        "TSAsExpression"
                            | "TSNonNullExpression"
                            | "TSSatisfiesExpression"
                            | "TSInstantiationExpression"
                            | "TSTypeAssertion"
                    ))
                    || (parent_name.starts_with("JSX")
                        && parent_name != "JSXExpressionContainer") =>
            {
                false
            }
            AstKind::Function(function) => {
                function.is_expression()
                    && !matches!(parent, Some(AstKind::MethodDefinition(_)))
                    && !matches!(parent, Some(AstKind::ObjectProperty(property)) if property.method)
            }
            AstKind::Class(class) => class.is_expression(),
            _ => alias_matches("Expression", name),
        };
        if expression {
            let pure = matches!(kind,AstKind::CallExpression(call) if call.pure)
                || matches!(kind,AstKind::NewExpression(call) if call.pure);
            let writable = match parent {
                Some(AstKind::AssignmentExpression(parent)) => {
                    parent.left.address() == kind.address()
                }
                Some(AstKind::UpdateExpression(parent)) => {
                    parent.argument.address() == kind.address()
                }
                Some(AstKind::AssignmentTargetWithDefault(parent)) => {
                    parent.binding.address() == kind.address()
                }
                Some(AstKind::AssignmentTargetPropertyProperty(parent)) => {
                    parent.binding.address() == kind.address()
                }
                Some(AstKind::AssignmentTargetRest(parent)) => {
                    parent.target.address() == kind.address()
                }
                Some(
                    AstKind::ArrayAssignmentTarget(_)
                    | AstKind::AssignmentTargetPropertyIdentifier(_),
                ) => true,
                Some(AstKind::ForInStatement(parent)) => parent.left.address() == kind.address(),
                Some(AstKind::ForOfStatement(parent)) => parent.left.address() == kind.address(),
                _ => false,
            };
            nodes.insert(
                kind.node_id().index() as u32,
                u8::from(pure) | (u8::from(writable) << 1),
            );
        }
    }
    fn copy_contains(&self, parent: u32, child: u32) -> bool {
        child < self.len() as u32
            && self
                .subtree_range(parent)
                .contains(&self.subtree_range(child).start)
    }
    fn copy_scope_contains(scope_parents: &[u32], ancestor: u32, mut scope: u32) -> bool {
        loop {
            if scope == ancestor {
                return true;
            }
            let Some(&parent) = scope_parents.get(scope as usize) else {
                return false;
            };
            if parent == ABSENT_ID {
                return false;
            }
            scope = parent;
        }
    }
    // Parser attachment boundaries and AST parent links select leading comments.
    // A trailing comment on a previous statement never becomes a copy prefix.
    fn copy_leading_comments(&self, id: u32) -> Vec<&super::RetainedComment> {
        let start = self.starts[id as usize];
        let pure = self
            .copy_expressions
            .as_ref()
            .and_then(|nodes| nodes.get(&id))
            .copied()
            .unwrap_or(0)
            & 1
            != 0;
        let same_start_parent = self.parent_id(id).is_some_and(|parent| {
            self.starts[parent as usize] == start
                && self
                    .copy_expressions
                    .as_ref()
                    .is_some_and(|nodes| nodes.contains_key(&parent))
        });
        let mut boundaries = vec![start];
        let mut current = id;
        while let Some(parent) = self.parent_id(current) {
            if self.type_id(parent).and_then(node_type_name) != Some("ParenthesizedExpression") {
                break;
            }
            boundaries.push(self.starts[parent as usize]);
            current = parent;
        }
        let comments = self.comments.as_deref().unwrap_or_default();
        let index = self.copy_comment_index.get_or_init(|| {
            let mut index: rustc_hash::FxHashMap<u32, Vec<usize>> =
                rustc_hash::FxHashMap::default();
            for (position, comment) in comments
                .iter()
                .enumerate()
                .filter(|(_, comment)| comment.leading)
            {
                index.entry(comment.attached_to).or_default().push(position);
            }
            index
        });
        let mut selected = boundaries
            .iter()
            .filter_map(|boundary| index.get(boundary))
            .flatten()
            .copied()
            .collect::<Vec<_>>();
        selected.sort_unstable();
        selected.dedup();
        selected
            .into_iter()
            .map(|position| &comments[position])
            .filter(|comment| {
                comment.end <= start && (!same_start_parent || (pure && comment.pure))
            })
            .collect()
    }
    pub fn expression_copy_plan(
        &self,
        _source: &str,
        scope_parents: &[u32],
        root: u32,
        requests: Vec<NativeExpressionCopySubstitution>,
        renames: Vec<NativeExpressionCopyRename>,
    ) -> Result<NativeExpressionCopyPlan> {
        if !self
            .copy_expressions
            .as_ref()
            .is_some_and(|nodes| nodes.contains_key(&root))
        {
            return Err(invalid(
                "copyExpression requires an expression node and declared copy capability",
            ));
        }
        let mut substitutions = Vec::<(u32, u32)>::new();
        let mut substituted_bindings = FxHashSet::default();
        for request in requests {
            if let Some(id) = request.node_id {
                if request.scope_id.is_some() || request.name.is_some() {
                    return Err(invalid("ambiguous copy substitution"));
                }
                substitutions.push((id, request.replacement));
            } else {
                let (Some(scope), Some(name)) = (request.scope_id, request.name) else {
                    return Err(invalid("invalid binding substitution"));
                };
                let Some(&name_id) = self.name_ids.get(name.as_str()) else {
                    return Err(invalid("unknown copy substitution binding"));
                };
                if !substituted_bindings.insert((scope, name_id)) {
                    return Err(invalid("duplicate copy substitution binding"));
                }
                if !self.bindings.contains_key(&(scope, name_id)) {
                    return Err(invalid("unknown copy substitution binding"));
                }
                for reference in self.copy_references(root, (scope, name_id)) {
                    if reference.write() {
                        return Err(invalid(
                            "binding substitution cannot replace assignment targets",
                        ));
                    }
                    if reference.read() {
                        substitutions.push((reference.node_id(), request.replacement));
                    }
                }
            }
        }
        let mut targets = FxHashSet::default();
        for &(id, _) in &substitutions {
            if !self.copy_contains(root, id) {
                return Err(invalid(
                    "copy substitution target is outside the expression",
                ));
            }
            if !self.copy_expressions.as_ref().unwrap().contains_key(&id) {
                return Err(invalid("copy substitution target is not an expression"));
            }
            if self
                .copy_expressions
                .as_ref()
                .unwrap()
                .get(&id)
                .is_some_and(|flags| flags & 2 != 0)
            {
                return Err(invalid(
                    "copy substitution cannot replace assignment targets",
                ));
            }
            let parent = self.parent_type(id).unwrap_or_default();
            if (parent.starts_with("JSX") && parent != "JSXExpressionContainer")
                || parent == "ExportSpecifier"
                || parent == "TSTypeReference"
                || parent == "TSQualifiedName"
            {
                return Err(invalid(
                    "copy substitution reference context is not an expression",
                ));
            }
            if !targets.insert(id) {
                return Err(invalid("duplicate copy substitution target"));
            }
        }
        substitutions.sort_by_key(|&(id, _)| self.subtree_range(id).start);
        for pair in substitutions.windows(2) {
            if self.copy_contains(pair[0].0, pair[1].0) {
                return Err(invalid(
                    "conflicting ancestor/descendant copy substitutions",
                ));
            }
        }
        let target_intervals = substitutions
            .iter()
            .map(|&(id, _)| self.subtree_range(id))
            .collect::<Vec<_>>();
        let is_substituted = |id| {
            let entry = self.subtree_range(id).start;
            let at = target_intervals.partition_point(|range| range.start <= entry);
            at > 0 && target_intervals[at - 1].contains(&entry)
        };
        let root_start = self.starts[root as usize];
        let root_end = self.ends[root as usize];
        // Identity chooses edits; coordinates only assemble immutable source pieces.
        let mut edits: Vec<(u32, u32, Vec<NativeExpressionCopyPart>)> = substitutions
            .iter()
            .map(|&(id, replacement)| {
                let start = self.starts[id as usize];
                let prefix = if self.rename_kinds.get(&id) == Some(&1) {
                    // Shorthand keys retain the original spelling while only the
                    // selected value reference is replaced.
                    let key = self
                        .copy_reference_names
                        .get(&id)
                        .map(|&name| self.names[name as usize].as_ref())
                        .unwrap_or("");
                    if key == "__proto__" {
                        "[\"__proto__\"]: (".into()
                    } else {
                        format!("{key}: (")
                    }
                } else {
                    "(".into()
                };
                (
                    start,
                    self.ends[id as usize],
                    vec![
                        NativeExpressionCopyPart {
                            start: None,
                            end: None,
                            text: Some(prefix),
                            substitution: None,
                        },
                        NativeExpressionCopyPart {
                            start: None,
                            end: None,
                            text: None,
                            substitution: Some(replacement),
                        },
                        NativeExpressionCopyPart {
                            start: None,
                            end: None,
                            text: Some("\n)".into()),
                            substitution: None,
                        },
                    ],
                )
            })
            .collect();
        for &(id, _) in &substitutions {
            for comment in self.copy_leading_comments(id) {
                if comment.start >= root_start {
                    edits.push((comment.start, comment.end, Vec::new()));
                }
            }
        }
        let planned_renames = renames
            .iter()
            .filter_map(|rename| {
                self.name_ids
                    .get(rename.name.as_str())
                    .map(|&name| ((rename.scope_id, name), rename.replacement.clone()))
            })
            .collect::<FxHashMap<_, _>>();
        let mut renamed = FxHashSet::default();
        let mut introduced = FxHashSet::default();
        for rename in renames {
            let Some(&name_id) = self.name_ids.get(rename.name.as_str()) else {
                return Err(invalid("unknown copy rename binding"));
            };
            let key = (rename.scope_id, name_id);
            let Some(binding) = self.bindings.get(&key) else {
                return Err(invalid("unknown copy rename binding"));
            };
            if !renamed.insert(key) {
                return Err(invalid("duplicate copy rename binding"));
            }
            if !crate::is_binding_identifier(rename.replacement.clone(), Default::default())? {
                return Err(invalid("invalid copy rename identifier"));
            }
            let ids = self
                .binding_declarations(binding)
                .chain(
                    self.copy_references(root, key)
                        .iter()
                        .map(|reference| reference.node_id()),
                )
                .filter(|&id| self.copy_contains(root, id))
                .collect::<Vec<_>>();
            if ids.is_empty() {
                return Err(invalid(
                    "copy rename binding has no occurrences in expression",
                ));
            }
            let declared_inside = self
                .binding_declarations(binding)
                .any(|id| self.copy_contains(root, id));
            if declared_inside && !introduced.insert((rename.scope_id, rename.replacement.clone()))
            {
                return Err(invalid("copy renames introduce colliding declarations"));
            }
            if let Some(&replacement_id) = self.name_ids.get(rename.replacement.as_str()) {
                for &id in &ids {
                    let mut scope = self.scope_ids[id as usize];
                    loop {
                        if self.bindings.contains_key(&(scope, replacement_id))
                            && (scope, replacement_id) != key
                            && !planned_renames
                                .get(&(scope, replacement_id))
                                .is_some_and(|next| next != &rename.replacement)
                        {
                            return Err(invalid(
                                "copy rename would capture or collide with another binding",
                            ));
                        }
                        let Some(&parent) = scope_parents.get(scope as usize) else {
                            break;
                        };
                        if parent == ABSENT_ID {
                            break;
                        }
                        scope = parent;
                    }
                }
                if declared_inside {
                    // Only same-name ancestor bindings can have references
                    // captured by this declaration. Do not scan unrelated symbols.
                    let mut ancestor = Some(rename.scope_id);
                    while let Some(scope) = ancestor {
                        if replacement_id != name_id
                            && !planned_renames.contains_key(&(scope, replacement_id))
                            && self
                                .copy_references(root, (scope, replacement_id))
                                .iter()
                                .any(|reference| {
                                    self.copy_contains(root, reference.node_id())
                                        && Self::copy_scope_contains(
                                            scope_parents,
                                            rename.scope_id,
                                            reference.scope_id,
                                        )
                                })
                        {
                            return Err(invalid("copy rename would capture an existing reference"));
                        }
                        ancestor = scope_parents
                            .get(scope as usize)
                            .copied()
                            .filter(|parent| *parent != ABSENT_ID);
                    }
                }
                if self
                    .copy_references(root, (ABSENT_ID, replacement_id))
                    .iter()
                    .any(|reference| {
                        Self::copy_scope_contains(
                            scope_parents,
                            rename.scope_id,
                            reference.scope_id,
                        )
                    })
                {
                    return Err(invalid("copy rename would capture a global reference"));
                }
            }
            for id in ids {
                if is_substituted(id) {
                    continue;
                }
                if rename
                    .replacement
                    .starts_with(|character: char| character.is_ascii_lowercase())
                    && matches!(
                        self.parent_type(id).as_deref(),
                        Some("JSXOpeningElement" | "JSXClosingElement")
                    )
                {
                    return Err(invalid(
                        "copy rename cannot turn a JSX component into an intrinsic element",
                    ));
                }
                let text = match self.rename_kinds.get(&id).copied().unwrap_or(0) {
                    1 if rename.name == "__proto__" => {
                        format!("[\"__proto__\"]: {}", rename.replacement)
                    }
                    1 => format!("{}: {}", rename.name, rename.replacement),
                    2 => format!("{} as {}", rename.name, rename.replacement),
                    3 => format!("{} as {}", rename.replacement, rename.name),
                    _ => rename.replacement.clone(),
                };
                edits.push((
                    self.starts[id as usize],
                    self.ends[id as usize],
                    vec![NativeExpressionCopyPart {
                        start: None,
                        end: None,
                        text: Some(text),
                        substitution: None,
                    }],
                ));
            }
        }
        edits.sort_by_key(|&(start, end, _)| (start, end));
        let mut parts = vec![NativeExpressionCopyPart {
            start: None,
            end: None,
            text: Some("(".into()),
            substitution: None,
        }];
        if !targets.contains(&root) {
            for comment in self.copy_leading_comments(root) {
                parts.push(NativeExpressionCopyPart {
                    start: Some(comment.start),
                    end: Some(comment.end),
                    text: None,
                    substitution: None,
                });
                parts.push(NativeExpressionCopyPart {
                    start: None,
                    end: None,
                    text: Some("\n".into()),
                    substitution: None,
                });
            }
        }
        let mut cursor = root_start;
        for (start, end, part) in edits {
            if start < cursor || end > root_end {
                return Err(invalid("ambiguous overlapping copy recipe origins"));
            }
            if cursor < start {
                parts.push(NativeExpressionCopyPart {
                    start: Some(cursor),
                    end: Some(start),
                    text: None,
                    substitution: None,
                });
            }
            parts.extend(part);
            cursor = end;
        }
        if cursor < root_end {
            parts.push(NativeExpressionCopyPart {
                start: Some(cursor),
                end: Some(root_end),
                text: None,
                substitution: None,
            });
        }
        parts.push(NativeExpressionCopyPart {
            start: None,
            end: None,
            text: Some("\n)".into()),
            substitution: None,
        });
        Ok(NativeExpressionCopyPlan { parts })
    }
}

#[cfg(test)]
mod tests {
    use super::super::{BindingRecord, ReferenceList, SemanticReference};
    use super::*;
    use crate::generated::event_schema::node_type_id;
    use oxc_syntax::symbol::SymbolFlags;
    #[test]
    fn leading_comment_queries_share_an_attachment_index_and_reset_with_comments() {
        let mut index = RetainedIndex::with_node_count(1, None, false, false);
        index.record(
            0,
            node_type_id("Identifier").unwrap(),
            20000,
            20001,
            None,
            0,
        );
        index.set_comments(
            (0..10000)
                .map(|slot| super::super::RetainedComment {
                    block: true,
                    value: slot.to_string(),
                    start: slot * 2,
                    end: slot * 2 + 1,
                    attached_to: slot * 2 + 2,
                    leading: true,
                    pure: false,
                })
                .collect(),
        );
        assert!(index.copy_comment_index.get().is_none());
        for _ in 0..128 {
            let comments = index.copy_leading_comments(0);
            assert_eq!(comments.len(), 1);
            assert_eq!(comments[0].value, "9999");
        }
        assert_eq!(index.copy_comment_index.get().unwrap().len(), 10000);
        index.set_comments(Vec::new());
        assert!(index.copy_comment_index.get().is_none());
        assert!(index.copy_leading_comments(0).is_empty());
    }

    #[test]
    fn many_copies_share_reference_slices_selected_by_native_identity() {
        const COUNT: u32 = 512;
        let mut index =
            RetainedIndex::with_node_count((COUNT * 2 + 1) as usize, None, false, false);
        let name = index.intern_name("shared");
        let mut references = ReferenceList::default();
        index.record(0, 0, 0, 1, None, 0);
        index.record_enter(0);
        for slot in 0..COUNT {
            let root = slot * 2 + 1;
            let reference = root + 1;
            // Every copy has the same source origin. Only traversal identity
            // distinguishes the reference slices; spans cannot select them.
            index.record(root, 0, 0, 1, Some(0), slot + 1);
            index.record(reference, 0, 0, 1, Some(root), slot + 1);
            index.record_enter(root);
            index.record_enter(reference);
            index.record_exit(reference);
            index.record_exit(root);
            references.push(
                SemanticReference::new(reference, slot + 1, true, false, false),
                &mut index.reference_links,
            );
        }
        index.record_exit(0);
        index.bindings.insert(
            (0, name),
            BindingRecord {
                flags: SymbolFlags::empty(),
                declaration_id: ABSENT_ID,
                redeclarations_id: ABSENT_ID,
                references,
            },
        );
        for slot in 0..COUNT {
            let selected = index.copy_references(slot * 2 + 1, (0, name));
            assert_eq!(selected.len(), 1);
            assert_eq!(selected[0].node_id(), slot * 2 + 2);
        }
        let cached = &index.copy_reference_index.get().unwrap()[&(0, name)];
        assert_eq!(cached.len(), COUNT as usize);
        assert_eq!(
            index.copy_references(1, (0, name)).as_ptr(),
            cached.as_ptr()
        );
    }

    #[test]
    fn recipes_select_semantic_nodes_and_bindings_with_coincident_origins() {
        let mut index = RetainedIndex::with_node_count(4, None, false, false);
        for (id, kind, start, end, parent) in [
            (0, "Program", 0, 3, None),
            (1, "ObjectExpression", 0, 3, Some(0)),
            (2, "Identifier", 1, 2, Some(1)),
            (3, "Identifier", 1, 2, Some(1)),
        ] {
            index.record(id, node_type_id(kind).unwrap(), start, end, parent, 0);
        }
        for id in [0, 1, 2] {
            index.record_enter(id);
        }
        index.record_exit(2);
        index.record_enter(3);
        index.record_exit(3);
        index.record_exit(1);
        index.record_exit(0);
        index.copy_expressions = Some([1, 2, 3].into_iter().map(|id| (id, 0)).collect());
        for (name, id) in [("x", 2), ("y", 3)] {
            let name = index.intern_identifier_name(name);
            let mut binding = BindingRecord {
                flags: SymbolFlags::FunctionScopedVariable,
                declaration_id: ABSENT_ID,
                redeclarations_id: ABSENT_ID,
                references: ReferenceList::default(),
            };
            binding.references.push(
                SemanticReference::new(id, 0, true, false, false),
                &mut index.reference_links,
            );
            index.bindings.insert((0, name), binding);
        }
        let plan = index
            .expression_copy_plan(
                "{x}",
                &[ABSENT_ID],
                1,
                Vec::new(),
                vec![NativeExpressionCopyRename {
                    scope_id: 0,
                    name: "x".into(),
                    replacement: "renamed".into(),
                }],
            )
            .unwrap();
        assert_eq!(
            plan.parts
                .iter()
                .filter(|part| part.text.as_deref() == Some("renamed"))
                .count(),
            1
        );
        let error = index
            .expression_copy_plan(
                "{x}",
                &[ABSENT_ID],
                1,
                vec![
                    NativeExpressionCopySubstitution {
                        node_id: Some(2),
                        scope_id: None,
                        name: None,
                        replacement: 0,
                    },
                    NativeExpressionCopySubstitution {
                        node_id: Some(3),
                        scope_id: None,
                        name: None,
                        replacement: 1,
                    },
                ],
                Vec::new(),
            )
            .err()
            .unwrap();
        // Distinct semantic siblings were not mistaken for duplicate IDs or an
        // ancestor relationship. Their shared text origins cannot be assembled.
        assert!(
            error
                .reason
                .contains("ambiguous overlapping copy recipe origins")
        );
    }
}
