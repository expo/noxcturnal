use napi::bindgen_prelude::Buffer;
use napi_derive::napi;
use oxc_ast::AstKind;
use oxc_semantic::{AstNodes, Scoping};
use oxc_span::GetSpan;
use oxc_syntax::symbol::SymbolFlags;
use rustc_hash::{FxHashMap, FxHashSet};
#[cfg(test)]
use std::cell::Cell;
use std::cell::OnceCell;

use super::value_transport::{TransportConstant, constant};
use crate::generated::event_schema::{
    child_role_parent_has_roles, child_role_projects_formal_parameters, node_type_id,
    node_type_name,
};
use crate::protocol::manifest::ChildRoleMask;

#[path = "declaration_index.rs"]
mod declaration_index;
use declaration_index::DeclarationBindingIndex;

/// Most AST nodes have no constant. Store only an offset for each node and
/// allocate payloads in traversal order, independently of semantic ID order.
struct ConstantIndex {
    offsets: Vec<u32>,
    values: Vec<TransportConstant>,
}

struct RenameNameCandidate {
    id: u32,
    class: bool,
    explicit: bool,
}
type RenameNameIndex = FxHashMap<(u32, u32), Vec<RenameNameCandidate>>;

// RetainedIndex member:
// rename_name_index: OnceCell<RenameNameIndex>,
// Initialize once; take() on record semantics, binding/global changes and reset.
// Include indexed candidate capacities in memory_usage, as in validated reference.

type CopyReferenceIndex = FxHashMap<(u32, u32), Vec<SemanticReference>>;
#[path = "expression_copy.rs"]
mod expression_copy;
pub use expression_copy::{
    NativeExpressionCopyPlan, NativeExpressionCopyRename, NativeExpressionCopySubstitution,
};

pub const ABSENT_ID: u32 = u32::MAX;

#[cfg(test)]
thread_local! {
    static CAPTURE_BATCH_ANALYSES: Cell<usize> = const { Cell::new(0) };
    static CAPTURE_RECORDS_MATERIALIZED: Cell<usize> = const { Cell::new(0) };
}

/// Compact, session-owned structural facts keyed by Oxc node ID.
///
/// Scope ancestry is stored once per scope by the owning session. Parent type is
/// derived through `type_ids[parent_id]`; neither fact is duplicated per node.
#[derive(Default)]
pub struct RetainedIndex {
    rename_name_index: OnceCell<RenameNameIndex>,
    extraction_reference_roles: FxHashMap<u32, (u8, u32)>,
    pub extraction: super::function_extraction::ExtractionCollector,
    copy_expressions: Option<FxHashMap<u32, u8>>,
    copy_reference_names: FxHashMap<u32, u32>,
    copy_reference_index: OnceCell<CopyReferenceIndex>,
    copy_comment_index: OnceCell<FxHashMap<u32, Vec<usize>>>,
    pub(crate) declarator_editing: super::declarator_editing::DeclaratorEditingIndex,
    type_ids: Vec<u32>,
    node_type_index: OnceCell<FxHashMap<u32, Vec<u32>>>,
    call_name_index: OnceCell<FxHashMap<u32, Vec<u32>>>,
    starts: Vec<u32>,
    ends: Vec<u32>,
    parent_ids: Vec<u32>,
    scope_ids: Vec<u32>,
    traversal_records: Vec<u32>,
    traversal_ranges: OnceCell<TraversalRanges>,
    traversal_sequences: OnceCell<TraversalSequences>,
    subtree_ranges: OnceCell<Vec<(u32, u32)>>,
    pending_child_edges: Option<Vec<ChildEdge>>,
    child_offsets: Option<Vec<u32>>,
    child_edges: Vec<ChildEdge>,
    child_role_mask_by_parent_type: Vec<ChildRoleMask>,
    // Property/label names and references without semantic IDs supplement the
    // existing semantic name dictionary. Bits distinguish actual identifiers
    // from static call arguments sharing that dictionary.
    uid_identifiers: Option<FxHashSet<String>>,
    identifier_name_bits: Vec<u64>,
    names: Vec<Rc<str>>,
    name_ids: FxHashMap<Rc<str>, u32>,
    bindings: FxHashMap<(u32, u32), BindingRecord>,
    ambient_declarations: FxHashSet<u32>,
    declaration_bindings_index: OnceCell<DeclarationBindingIndex>,
    redeclarations: Vec<Vec<u32>>,
    globals: FxHashMap<u32, ReferenceList>,
    reference_links: Vec<ReferenceLink>,
    constants: Option<ConstantIndex>,
    calls: Vec<CallRecord>,
    scalar_field_ranges: Option<Vec<(u32, u32)>>,
    scalar_fields: Vec<RetainedField>,
    scalar_strings: Vec<String>,
    comments: Option<Vec<RetainedComment>>,
    scope_metadata: Vec<[u32; 5]>,
    rename_kinds: FxHashMap<u32, u32>,
    declaration_exports: FxHashMap<u32, u32>,
    rename_exports: OnceCell<Box<FxHashMap<u32, Vec<u32>>>>,
}

#[derive(Default)]
struct TraversalSequences {
    blocks: Vec<TraversalSequenceBlock>,
    exits_by_type: FxHashMap<u32, Vec<u32>>,
}

struct TraversalSequenceBlock {
    before: u32,
    enters: u32,
}

const TRAVERSAL_BLOCK_SIZE: usize = u32::BITS as usize;

/// A tape block cannot contain a matching span if every start is too early or
/// every end is too late. Aggregate those bounds in a tree so source order and
/// unique spans are not required. Leaves summarize small, contiguous blocks;
/// their exact records are inspected only when the aggregate cannot rule them out.
struct TraversalRanges {
    bounds: Vec<(u32, u32)>,
    leaves: usize,
}

impl TraversalRanges {
    fn new(index: &RetainedIndex) -> Self {
        let leaves = index
            .traversal_records
            .len()
            .div_ceil(TRAVERSAL_BLOCK_SIZE)
            .next_power_of_two();
        let mut bounds = vec![(0, u32::MAX); leaves * 2];
        for (block, records) in index
            .traversal_records
            .chunks(TRAVERSAL_BLOCK_SIZE)
            .enumerate()
        {
            let bound = &mut bounds[leaves + block];
            for &record in records {
                let id = record & 0x7fff_ffff;
                bound.0 = bound.0.max(index.start(id));
                bound.1 = bound.1.min(index.end(id));
            }
        }
        for node in (1..leaves).rev() {
            bounds[node] = (
                bounds[node * 2].0.max(bounds[node * 2 + 1].0),
                bounds[node * 2].1.min(bounds[node * 2 + 1].1),
            );
        }
        Self { bounds, leaves }
    }

    fn find<const REVERSE: bool>(
        &self,
        index: &RetainedIndex,
        node: usize,
        start: u32,
        end: u32,
    ) -> Option<usize> {
        let (max_start, min_end) = self.bounds[node];
        if max_start < start || min_end > end {
            return None;
        }
        if node < self.leaves {
            let first = node * 2 + usize::from(REVERSE);
            let second = node * 2 + usize::from(!REVERSE);
            return self
                .find::<REVERSE>(index, first, start, end)
                .or_else(|| self.find::<REVERSE>(index, second, start, end));
        }
        let first = (node - self.leaves) * TRAVERSAL_BLOCK_SIZE;
        let last = (first + TRAVERSAL_BLOCK_SIZE).min(index.traversal_records.len());
        let matches = |&offset: &usize| {
            let id = index.traversal_records[offset] & 0x7fff_ffff;
            index.start(id) >= start && index.end(id) <= end
        };
        if REVERSE {
            (first..last).rev().find(matches)
        } else {
            (first..last).find(matches)
        }
    }
}

#[derive(Clone, Copy)]
struct ChildEdge {
    parent_id: u32,
    child_id: u32,
    role_id: u32,
}

pub(crate) struct RetainedComment {
    pub(crate) block: bool,
    pub(crate) value: String,
    pub(crate) start: u32,
    pub(crate) end: u32,
    pub(crate) leading: bool,
    pub(crate) attached_to: u32,
    pub(crate) pure: bool,
}

#[derive(Clone)]
struct SemanticReference {
    node_id_and_flags: u32,
    scope_id: u32,
}

const REFERENCE_READ: u32 = 1 << 31;
const REFERENCE_WRITE: u32 = 1 << 30;
const REFERENCE_MEMBER_WRITE: u32 = 1 << 29;
const REFERENCE_NODE_MASK: u32 = REFERENCE_MEMBER_WRITE - 1;

impl SemanticReference {
    fn new(node_id: u32, scope_id: u32, read: bool, write: bool, member_write: bool) -> Self {
        debug_assert_eq!(node_id & !REFERENCE_NODE_MASK, 0);
        Self {
            node_id_and_flags: node_id
                | if read { REFERENCE_READ } else { 0 }
                | if write { REFERENCE_WRITE } else { 0 }
                | if member_write {
                    REFERENCE_MEMBER_WRITE
                } else {
                    0
                },
            scope_id,
        }
    }

    fn node_id(&self) -> u32 {
        self.node_id_and_flags & REFERENCE_NODE_MASK
    }

    fn read(&self) -> bool {
        self.node_id_and_flags & REFERENCE_READ != 0
    }

    fn write(&self) -> bool {
        self.node_id_and_flags & REFERENCE_WRITE != 0
    }

    fn member_write(&self) -> bool {
        self.node_id_and_flags & REFERENCE_MEMBER_WRITE != 0
    }
}

struct ReferenceLink {
    reference: SemanticReference,
    next: u32,
}

#[derive(Clone, Copy)]
struct ReferenceList {
    head: u32,
    tail: u32,
    count: u32,
}

impl Default for ReferenceList {
    fn default() -> Self {
        Self {
            head: ABSENT_ID,
            tail: ABSENT_ID,
            count: 0,
        }
    }
}

impl ReferenceList {
    fn push(&mut self, reference: SemanticReference, links: &mut Vec<ReferenceLink>) {
        let id = links.len() as u32;
        links.push(ReferenceLink {
            reference,
            next: ABSENT_ID,
        });
        if self.count == 0 {
            self.head = id;
        } else {
            links[self.tail as usize].next = id;
        }
        self.tail = id;
        self.count += 1;
    }

    fn iter(self, links: &[ReferenceLink]) -> References<'_> {
        References {
            links,
            next: self.head,
            remaining: self.count as usize,
        }
    }
}

struct References<'a> {
    links: &'a [ReferenceLink],
    next: u32,
    remaining: usize,
}

impl<'a> Iterator for References<'a> {
    type Item = &'a SemanticReference;

    fn next(&mut self) -> Option<Self::Item> {
        if self.remaining == 0 {
            return None;
        }
        let link = &self.links[self.next as usize];
        self.next = link.next;
        self.remaining -= 1;
        Some(&link.reference)
    }

    fn size_hint(&self) -> (usize, Option<usize>) {
        (self.remaining, Some(self.remaining))
    }
}

impl ExactSizeIterator for References<'_> {}
impl std::iter::FusedIterator for References<'_> {}

struct BindingRecord {
    flags: SymbolFlags,
    // Latest declaration and optional side-table index, both using ABSENT_ID.
    declaration_id: u32,
    redeclarations_id: u32,
    references: ReferenceList,
}

struct CallRecord {
    node_id: u32,
    callee_name_id_and_global: u32,
    static_argument_id: u32,
}

const CALL_GLOBAL: u32 = 1 << 31;
const CALL_NAME_MASK: u32 = CALL_GLOBAL - 1;

impl CallRecord {
    fn callee_name_id(&self) -> u32 {
        self.callee_name_id_and_global & CALL_NAME_MASK
    }

    fn callee_global(&self) -> bool {
        self.callee_name_id_and_global & CALL_GLOBAL != 0
    }
}

pub(crate) struct RetainedField {
    pub(crate) key_id: u32,
    pub(crate) value: u32,
}

#[derive(Clone, Copy)]
pub(crate) enum RetainedFieldValue {
    Packed(u32),
    String(u32),
}

#[napi(object)]
pub struct NativeSemanticReference {
    pub id: u32,
    pub start: u32,
    pub end: u32,
    pub scope_id: u32,
    pub parent_id: Option<u32>,
    pub parent_type: Option<String>,
    pub parent_start: Option<u32>,
    pub read: bool,
    pub write: bool,
    pub member_write: bool,
}

#[napi(object)]
pub struct NativeBindingFact {
    pub name: String,
    pub scope_id: u32,
    pub declaration_id: Option<u32>,
    pub declaration_start: Option<u32>,
    pub declaration_end: Option<u32>,
    pub declaration_parent_id: Option<u32>,
    pub references: Vec<NativeSemanticReference>,
    pub spaces: Vec<String>,
    pub ambient: bool,
    pub import_kind: Option<String>,
    pub declarations: Vec<NativeBindingDeclaration>,
}

#[napi(object)]
pub struct NativeBindingDeclaration {
    pub id: u32,
    pub start: u32,
    pub end: u32,
    pub parent_id: Option<u32>,
}

#[napi(object)]
pub struct NativeRenameTarget {
    pub start: u32,
    pub end: u32,
    pub kind: u32,
}
#[napi(object)]
pub struct NativeRenameExport {
    pub start: u32,
    pub end: u32,
}
#[napi(object)]
pub struct NativeRenamePlan {
    pub targets: Vec<NativeRenameTarget>,
    pub exports: Vec<NativeRenameExport>,
}

#[napi(object)]
pub struct NativeCaptureReference {
    pub id: u32,
    pub start: u32,
    pub end: u32,
    pub scope_id: u32,
    pub binding_scope_id: u32,
    pub parent_id: Option<u32>,
    pub parent_type: Option<String>,
    pub name: String,
    pub read: bool,
    pub write: bool,
}

#[napi(object)]
pub struct NativeCaptureGroup {
    pub function_id: u32,
    pub references: Vec<NativeCaptureReference>,
}

#[napi(object)]
pub struct NativeConstantFact {
    pub id: u32,
    pub kind: String,
    pub value: String,
}

#[napi(object)]
pub struct NativeCallFact {
    pub id: u32,
    pub start: u32,
    pub end: u32,
    pub scope_id: u32,
    pub callee_name: String,
    pub callee_global: bool,
    pub static_argument: Option<String>,
}

impl RetainedIndex {
    pub(crate) fn set_comments(&mut self, comments: Vec<RetainedComment>) {
        self.comments = Some(comments);
        self.copy_comment_index.take();
    }

    pub(crate) fn inner_comments(
        &self,
        start: u32,
        end: u32,
    ) -> impl Iterator<Item = &RetainedComment> {
        self.comments
            .as_deref()
            .unwrap_or_default()
            .iter()
            .skip_while(move |comment| comment.start < start)
            .take_while(move |comment| comment.end <= end)
    }
    pub fn has_scalar_fields(&self) -> bool {
        self.scalar_field_ranges.is_some()
    }

    pub fn with_node_count(
        node_count: usize,
        child_role_mask_by_parent_type: Option<&[ChildRoleMask]>,
        retain_constants: bool,
        retain_scalar_fields: bool,
    ) -> Self {
        #[cfg(feature = "semantic_trace")]
        eprintln!(
            "retained nodes={node_count} constants={retain_constants} scalars={retain_scalar_fields}"
        );
        Self {
            rename_name_index: OnceCell::new(),
            extraction: Default::default(),
            extraction_reference_roles: Default::default(),
            copy_expressions: None,
            copy_reference_names: FxHashMap::default(),
            copy_reference_index: OnceCell::new(),
            copy_comment_index: OnceCell::new(),
            declarator_editing: super::declarator_editing::DeclaratorEditingIndex::default(),
            type_ids: vec![ABSENT_ID; node_count],
            node_type_index: OnceCell::new(),
            call_name_index: OnceCell::new(),
            starts: vec![0; node_count],
            ends: vec![0; node_count],
            parent_ids: vec![ABSENT_ID; node_count],
            scope_ids: vec![0; node_count],
            traversal_records: Vec::new(),
            traversal_ranges: OnceCell::new(),
            traversal_sequences: OnceCell::new(),
            subtree_ranges: OnceCell::new(),
            pending_child_edges: child_role_mask_by_parent_type.map(|_| Vec::new()),
            child_offsets: None,
            child_edges: Vec::new(),
            child_role_mask_by_parent_type: child_role_mask_by_parent_type
                .map(<[ChildRoleMask]>::to_vec)
                .unwrap_or_default(),
            uid_identifiers: None,
            identifier_name_bits: Vec::new(),
            names: Vec::new(),
            name_ids: FxHashMap::default(),
            bindings: FxHashMap::default(),
            ambient_declarations: FxHashSet::default(),
            declaration_bindings_index: OnceCell::new(),
            redeclarations: Vec::new(),
            globals: FxHashMap::default(),
            reference_links: Vec::new(),
            constants: retain_constants.then(|| ConstantIndex {
                offsets: vec![ABSENT_ID; node_count],
                values: Vec::new(),
            }),
            calls: Vec::new(),
            scalar_field_ranges: retain_scalar_fields.then(|| vec![(0, 0); node_count]),
            scalar_fields: Vec::new(),
            scalar_strings: Vec::new(),
            comments: None,
            scope_metadata: Vec::new(),
            rename_kinds: FxHashMap::default(),
            declaration_exports: FxHashMap::default(),
            rename_exports: OnceCell::new(),
        }
    }

    pub(crate) fn has_uid_identifiers(&self) -> bool {
        self.uid_identifiers.is_some()
    }

    pub(crate) fn contains_uid_identifier(&self, name: &str) -> bool {
        self.name_ids.get(name).is_some_and(|&id| {
            self.identifier_name_bits
                .get(id as usize / 64)
                .is_some_and(|bits| bits & (1 << (id % 64)) != 0)
        }) || self
            .uid_identifiers
            .as_ref()
            .is_some_and(|names| names.contains(name))
    }

    #[cfg(test)]
    pub(crate) fn uid_identifier_names(&self) -> FxHashSet<String> {
        self.names
            .iter()
            .filter(|name| self.contains_uid_identifier(name))
            .map(|name| name.to_string())
            .chain(
                self.uid_identifiers
                    .iter()
                    .flat_map(|names| names.iter().cloned()),
            )
            .collect()
    }

    /// Counts from a previous traversal are capacity hints. Only live entries
    /// determine the length and IDs of a syntax-only index.
    pub(crate) fn reserve_syntax_nodes(&mut self, count: usize) {
        self.type_ids.reserve_exact(count);
        self.starts.reserve_exact(count);
        self.ends.reserve_exact(count);
        self.parent_ids.reserve_exact(count);
        self.scope_ids.reserve_exact(count);
        if let Some(values) = &mut self.constants {
            values.offsets.reserve_exact(count);
        }
        if let Some(values) = &mut self.scalar_field_ranges {
            values.reserve_exact(count);
        }
    }

    pub(crate) fn reserve_reference_count(&mut self, reference_count: usize) {
        self.reference_links.reserve_exact(reference_count);
    }

    pub fn record_semantics(
        &mut self,
        kind: AstKind<'_>,
        scoping: &Scoping,
        node_id: u32,
        node_scope_id: u32,
        retain_identifiers: bool,
        member_write: bool,
    ) {
        self.record_constant(kind, node_id);
        if !retain_identifiers {
            return;
        }
        let names = self.uid_identifiers.get_or_insert_with(FxHashSet::default);
        let name = match kind {
            AstKind::IdentifierReference(node) if node.reference_id.get().is_none() => {
                Some(node.name.as_str())
            }
            AstKind::IdentifierName(node) => Some(node.name.as_str()),
            AstKind::LabelIdentifier(node) => Some(node.name.as_str()),
            _ => None,
        };
        if let Some(name) = name
            && !names.contains(name)
        {
            names.insert(name.to_owned());
        }
        match kind {
            AstKind::BindingIdentifier(identifier) => {
                let name_id = self.intern_identifier_name(identifier.name.as_str());
                let scope_id = identifier
                    .symbol_id
                    .get()
                    .map_or(node_scope_id, |symbol_id| {
                        scoping.symbol_scope_id(symbol_id).index() as u32
                    });
                let binding =
                    self.bindings
                        .entry((scope_id, name_id))
                        .or_insert_with(|| BindingRecord {
                            flags: SymbolFlags::empty(),
                            declaration_id: ABSENT_ID,
                            redeclarations_id: ABSENT_ID,
                            references: ReferenceList::default(),
                        });
                if binding.declaration_id != ABSENT_ID {
                    if binding.redeclarations_id == ABSENT_ID {
                        binding.redeclarations_id = self.redeclarations.len() as u32;
                        self.redeclarations.push(Vec::new());
                    }
                    self.redeclarations[binding.redeclarations_id as usize]
                        .push(binding.declaration_id);
                }
                binding.declaration_id = node_id;
                if let Some(symbol_id) = identifier.symbol_id.get() {
                    binding.flags = scoping.symbol_flags(symbol_id);
                }
            }
            AstKind::IdentifierReference(identifier) => {
                let Some(reference_id) = identifier.reference_id.get() else {
                    return;
                };
                let reference = scoping.get_reference(reference_id);
                let semantic_reference = SemanticReference::new(
                    node_id,
                    node_scope_id,
                    reference.is_read(),
                    reference.is_write(),
                    member_write,
                );
                let name_id = self.intern_identifier_name(identifier.name.as_str());
                if let Some(symbol_id) = reference.symbol_id() {
                    let binding_scope_id = scoping.symbol_scope_id(symbol_id).index() as u32;
                    self.bindings
                        .entry((binding_scope_id, name_id))
                        .or_insert_with(|| BindingRecord {
                            flags: SymbolFlags::empty(),
                            declaration_id: ABSENT_ID,
                            redeclarations_id: ABSENT_ID,
                            references: ReferenceList::default(),
                        })
                        .references
                        .push(semantic_reference, &mut self.reference_links);
                } else {
                    self.globals
                        .entry(name_id)
                        .or_default()
                        .push(semantic_reference, &mut self.reference_links);
                }
            }
            _ => {}
        }
    }

    pub fn record_ambient_declaration(&mut self, node_id: u32) {
        self.ambient_declarations.insert(node_id);
    }

    /// Select direct declaration bindings through structural pattern edges only.
    /// Initializers, nested bodies, and coincident source spans cannot add names.
    pub fn declaration_bindings(
        &self,
        declaration_id: u32,
        reads: bool,
        writes: bool,
    ) -> Vec<NativeBindingFact> {
        let index = self
            .declaration_bindings_index
            .get_or_init(|| DeclarationBindingIndex::new(self));
        let mut seen = FxHashSet::default();
        index
            .select(self, declaration_id)
            .iter()
            .filter(|&&(scope, name, _)| seen.insert((scope, name)))
            .map(|&(scope, name, id)| {
                let mut fact =
                    self.binding_fact(scope, name, &self.bindings[&(scope, name)], reads, writes);
                fact.declaration_id = Some(id);
                fact.declaration_start = Some(self.starts[id as usize]);
                fact.declaration_end = Some(self.ends[id as usize]);
                fact.declaration_parent_id = self.parent_id(id);
                fact
            })
            .collect()
    }

    pub fn record_rename_roles(&mut self, kind: AstKind<'_>, nodes: &AstNodes<'_>) {
        if !self.extraction.shapes.is_empty()
            && let AstKind::IdentifierReference(_) = kind
        {
            let mut expression = kind;
            let mut parent = nodes.parent_kind(expression.node_id());
            while matches!(
                parent,
                AstKind::ParenthesizedExpression(_)
                    | AstKind::TSAsExpression(_)
                    | AstKind::TSNonNullExpression(_)
                    | AstKind::TSSatisfiesExpression(_)
                    | AstKind::TSTypeAssertion(_)
                    | AstKind::TSInstantiationExpression(_)
            ) {
                expression = parent;
                parent = nodes.parent_kind(expression.node_id());
            }
            let call = match parent {
                AstKind::CallExpression(call) => call.callee.node_id() == expression.node_id(),
                AstKind::TaggedTemplateExpression(tag) => tag.tag.node_id() == expression.node_id(),
                _ => false,
            };
            if call {
                self.extraction_reference_roles
                    .insert(kind.node_id().index() as u32, (1, 0));
            }
            if let AstKind::UnaryExpression(unary) = parent
                && unary.operator == oxc_syntax::operator::UnaryOperator::Delete
            {
                self.extraction_reference_roles.insert(
                    kind.node_id().index() as u32,
                    (2, parent.node_id().index() as u32),
                );
            }
        }
        if let AstKind::ExportDeclaration(export) = kind {
            let export_id = kind.node_id().index() as u32;
            // Register only names actually declared by this export. Initializer
            // expressions, function parameters/bodies, and class bodies do not
            // contribute exported bindings, even with coincident source anchors.
            match &export.declaration {
                oxc_ast::ast::Declaration::VariableDeclaration(declaration) => {
                    for declarator in &declaration.declarations {
                        declarator.id.all_binding_identifiers(&mut |identifier| {
                            self.declaration_exports
                                .insert(identifier.node_id.get().index() as u32, export_id);
                            true
                        });
                    }
                }
                declaration => {
                    if let Some(identifier) = declaration.id() {
                        self.declaration_exports
                            .insert(identifier.node_id.get().index() as u32, export_id);
                    }
                }
            }
            return;
        }
        if !matches!(
            kind,
            AstKind::BindingIdentifier(_) | AstKind::IdentifierReference(_)
        ) {
            return;
        }
        let mut parent = nodes.parent_kind(kind.node_id());
        if matches!(parent, AstKind::AssignmentPattern(_)) {
            parent = nodes.parent_kind(parent.node_id());
        }
        let role = match parent {
            AstKind::BindingProperty(property)
                if property.shorthand
                    && property
                        .value
                        .get_binding_identifier()
                        .is_some_and(|binding| binding.node_id() == kind.node_id()) =>
            {
                1
            }
            AstKind::ObjectProperty(property) if property.shorthand => 1,
            AstKind::AssignmentTargetPropertyIdentifier(property)
                if property.binding.node_id() == kind.node_id() =>
            {
                1
            }
            AstKind::ImportSpecifier(specifier)
                if specifier.imported.span() == specifier.local.span =>
            {
                2
            }
            AstKind::ExportSpecifier(specifier)
                if specifier.local.span() == specifier.exported.span() =>
            {
                3
            }
            _ => 0,
        };
        if role != 0 {
            self.rename_kinds
                .insert(kind.node_id().index() as u32, role);
        }
    }

    fn binding_declarations<'a>(
        &'a self,
        binding: &'a BindingRecord,
    ) -> impl Iterator<Item = u32> + 'a {
        // The representative stays inline. Allocate extra storage only for
        // actual redeclarations, preserving source order and the latest public
        // declaration without a vector allocation for every binding.
        self.redeclarations
            .get(binding.redeclarations_id as usize)
            .map_or(&[][..], Vec::as_slice)
            .iter()
            .copied()
            .chain((binding.declaration_id != ABSENT_ID).then_some(binding.declaration_id))
    }

    pub fn rename_plan(&self, name: &str, scope_id: u32) -> NativeRenamePlan {
        let Some(binding) = self
            .name_ids
            .get(name)
            .and_then(|id| self.bindings.get(&(scope_id, *id)))
        else {
            return NativeRenamePlan {
                targets: Vec::new(),
                exports: Vec::new(),
            };
        };
        let targets = self
            .binding_declarations(binding)
            .chain(
                binding
                    .references
                    .iter(&self.reference_links)
                    .map(SemanticReference::node_id),
            )
            .map(|id| NativeRenameTarget {
                start: self.starts[id as usize],
                end: self.ends[id as usize],
                kind: self.rename_kinds.get(&id).copied().unwrap_or(0),
            })
            .collect();
        let mut export_ids = self
            .binding_declarations(binding)
            .filter_map(|id| self.export_for_declaration(scope_id, id))
            .collect::<Vec<_>>();
        export_ids.dedup();
        let exports = export_ids
            .into_iter()
            .map(|id| NativeRenameExport {
                start: self.starts[id as usize],
                end: self.ends[id as usize],
            })
            .collect();
        NativeRenamePlan { targets, exports }
    }

    fn export_for_declaration(&self, scope: u32, declaration: u32) -> Option<u32> {
        let &export = self.declaration_exports.get(&declaration)?;
        (self.scope_ids[export as usize] == scope).then_some(export)
    }

    pub fn rename_export_names(&self, start: u32) -> Vec<String> {
        // Build names only when a declaration is actually rewritten. Ordinary
        // binding renames in an export-heavy module do not need this index.
        self.rename_exports
            .get_or_init(|| {
                let mut exports: FxHashMap<u32, Vec<u32>> = FxHashMap::default();
                for (&(scope, name), binding) in &self.bindings {
                    let mut previous = None;
                    for declaration in self.binding_declarations(binding) {
                        let Some(id) = self.export_for_declaration(scope, declaration) else {
                            continue;
                        };
                        if previous == Some(id) {
                            continue;
                        }
                        previous = Some(id);
                        exports
                            .entry(self.starts[id as usize])
                            .or_default()
                            .push(name);
                    }
                }
                for names in exports.values_mut() {
                    names.sort_unstable_by(|a, b| {
                        self.names[*a as usize].cmp(&self.names[*b as usize])
                    });
                }
                Box::new(exports)
            })
            .get(&start)
            .into_iter()
            .flatten()
            .map(|name| self.names[*name as usize].to_string())
            .collect()
    }

    pub fn record_constant(&mut self, kind: AstKind<'_>, node_id: u32) {
        if let Some(constants) = &mut self.constants
            && let Some(value) = constant(kind)
        {
            constants.offsets[node_id as usize] = constants.values.len() as u32;
            constants.values.push(value);
        }
    }

    pub fn binding_facts(
        &self,
        name: Option<&str>,
        scope_id: Option<u32>,
        reads: bool,
        writes: bool,
    ) -> Vec<NativeBindingFact> {
        let requested_name_id = name.and_then(|name| self.name_ids.get(name).copied());
        if name.is_some() && requested_name_id.is_none() {
            return Vec::new();
        }
        if let (Some(scope_id), Some(name_id)) = (scope_id, requested_name_id) {
            return self
                .bindings
                .get(&(scope_id, name_id))
                .map(|binding| self.binding_fact(scope_id, name_id, binding, reads, writes))
                .into_iter()
                .collect();
        }
        self.bindings
            .iter()
            .filter(|((candidate_scope_id, candidate_name_id), _)| {
                scope_id.is_none_or(|scope_id| scope_id == *candidate_scope_id)
                    && requested_name_id.is_none_or(|name_id| name_id == *candidate_name_id)
            })
            .map(|(&(scope_id, name_id), binding)| {
                self.binding_fact(scope_id, name_id, binding, reads, writes)
            })
            .collect()
    }

    /// Compact lexical visibility ranges for local JavaScript binding resolution.
    pub fn binding_index_buffer(&self, scope_parents: &[u32]) -> Buffer {
        super::binding_visibility::encode(&self.names, self.bindings.keys().copied(), scope_parents)
    }

    fn binding_fact(
        &self,
        scope_id: u32,
        name_id: u32,
        binding: &BindingRecord,
        reads: bool,
        writes: bool,
    ) -> NativeBindingFact {
        let declaration = (binding.declaration_id != ABSENT_ID).then(|| {
            let node_id = binding.declaration_id;
            (
                node_id,
                self.starts[node_id as usize],
                self.ends[node_id as usize],
            )
        });
        NativeBindingFact {
            spaces: [
                (
                    binding
                        .flags
                        .intersects(SymbolFlags::Value | SymbolFlags::Import),
                    "value",
                ),
                (
                    binding
                        .flags
                        .intersects(SymbolFlags::Type | SymbolFlags::TypeImport),
                    "type",
                ),
                (
                    binding.flags.intersects(SymbolFlags::Namespace),
                    "namespace",
                ),
            ]
            .into_iter()
            .filter(|(present, _)| *present)
            .map(|(_, space)| space.to_owned())
            .collect(),
            ambient: binding.declaration_id != ABSENT_ID
                && self
                    .binding_declarations(binding)
                    .all(|id| self.ambient_declarations.contains(&id)),
            import_kind: binding.flags.is_import().then(|| {
                if binding.flags.is_type_import() {
                    "type"
                } else {
                    "value"
                }
                .to_owned()
            }),
            declarations: self
                .binding_declarations(binding)
                .map(|id| NativeBindingDeclaration {
                    id,
                    start: self.starts[id as usize],
                    end: self.ends[id as usize],
                    parent_id: self.parent_id(id),
                })
                .collect(),
            name: self.names[name_id as usize].as_ref().to_owned(),
            scope_id,
            declaration_id: declaration.map(|value| value.0),
            declaration_start: declaration.map(|value| value.1),
            declaration_end: declaration.map(|value| value.2),
            declaration_parent_id: declaration.and_then(|value| {
                let parent_id = self.parent_ids[value.0 as usize];
                (parent_id != ABSENT_ID).then_some(parent_id)
            }),
            references: binding
                .references
                .iter(&self.reference_links)
                .filter(|reference| (!reads || reference.read()) && (!writes || reference.write()))
                .map(|reference| self.native_reference(reference))
                .collect(),
        }
    }

    /// Global queries expose only node ids and spans. Avoid constructing binding
    /// metadata (including allocated parent names) that the caller discards.
    pub fn global_references(&self, name: &str) -> impl ExactSizeIterator<Item = (u32, u32, u32)> {
        self.name_ids
            .get(name)
            .and_then(|name_id| self.globals.get(name_id))
            .copied()
            .unwrap_or_default()
            .iter(&self.reference_links)
            .map(|reference| {
                let id = reference.node_id();
                (id, self.starts[id as usize], self.ends[id as usize])
            })
    }

    pub fn global_binding_references_buffer(&self, name: &str) -> Buffer {
        let references = self
            .name_ids
            .get(name)
            .and_then(|name_id| self.globals.get(name_id))
            .copied()
            .unwrap_or_default()
            .iter(&self.reference_links);
        // Eight little-endian u32 words per reference. Parent type uses the
        // generated node type id; absent parent fields use ABSENT_ID.
        let mut words = crate::protocol::routed::PackedWords::with_capacity(references.len() * 32);
        for reference in references {
            let id = reference.node_id();
            let parent = self.parent_id(id);
            let flags = u32::from(reference.read())
                | (u32::from(reference.write()) << 1)
                | (u32::from(reference.member_write()) << 2);
            words.extend([
                id,
                self.starts[id as usize],
                self.ends[id as usize],
                reference.scope_id,
                parent.unwrap_or(ABSENT_ID),
                parent.map_or(ABSENT_ID, |id| self.type_ids[id as usize]),
                parent.map_or(ABSENT_ID, |id| self.starts[id as usize]),
                flags,
            ]);
        }
        words.into_bytes().into()
    }

    pub fn binding_rename_name_plan(
        &self,
        scope_id: u32,
        name: &str,
    ) -> Option<super::function_extraction::NativeBindingRenameNamePlan> {
        use super::function_extraction::{
            BindingRenameClassName, BindingRenameFunctionName, NativeBindingRenameNamePlan,
        };
        let name_id = *self.name_ids.get(name)?;
        if !self.extraction.enabled || !self.bindings.contains_key(&(scope_id, name_id)) {
            return None;
        }
        let index = self.rename_name_index.get_or_init(|| {
            let mut index: RenameNameIndex = FxHashMap::default();
            let mut add = |scope, name: &str, candidate| {
                if let Some(&name) = self.name_ids.get(name) {
                    index.entry((scope, name)).or_default().push(candidate);
                }
            };
            for (&id, shape) in &self.extraction.shapes {
                if !shape.has_body {
                    continue;
                }
                if let (Some(scope), Some(name)) = (shape.self_scope, shape.plan.name.as_deref()) {
                    add(
                        scope,
                        name,
                        RenameNameCandidate {
                            id,
                            class: false,
                            explicit: true,
                        },
                    );
                } else if shape.plan.name.is_none()
                    && let Some(binding) = &shape.plan.inferred_name_binding
                {
                    add(
                        binding.scope_id,
                        &binding.name,
                        RenameNameCandidate {
                            id,
                            class: false,
                            explicit: false,
                        },
                    );
                }
            }
            for (&id, home) in &self.extraction.class_homes {
                if let Some(binding) = &home.class_name_binding {
                    add(
                        binding.scope_id,
                        &binding.name,
                        RenameNameCandidate {
                            id,
                            class: true,
                            explicit: true,
                        },
                    );
                }
                if home.class_name.is_none()
                    && let Some(binding) = &home.inferred_class_name_binding
                {
                    add(
                        binding.scope_id,
                        &binding.name,
                        RenameNameCandidate {
                            id,
                            class: true,
                            explicit: false,
                        },
                    );
                }
            }
            for candidates in index.values_mut() {
                candidates.sort_unstable_by_key(|candidate| {
                    (candidate.class, candidate.id, !candidate.explicit)
                });
                candidates.dedup_by_key(|candidate| (candidate.class, candidate.id));
            }
            index
        });
        let mut functions = Vec::new();
        let mut classes = Vec::new();
        for candidate in index.get(&(scope_id, name_id)).into_iter().flatten() {
            let id = candidate.id;
            if candidate.class {
                let home = &self.extraction.class_homes[&id];
                classes.push(BindingRenameClassName {
                    id,
                    start: self.starts[id as usize],
                    end: self.ends[id as usize],
                    name: if candidate.explicit {
                        home.class_name.clone().unwrap_or_default()
                    } else {
                        home.inferred_class_name.clone().unwrap_or_default()
                    },
                    home: home.clone(),
                });
            } else {
                let shape = &self.extraction.shapes[&id];
                let declaration =
                    candidate.explicit && shape.self_scope != Some(self.scope_ids[id as usize]);
                functions.push(BindingRenameFunctionName {
                    id,
                    kind: if declaration {
                        "declaration"
                    } else {
                        "expression"
                    }
                    .into(),
                    start: self.starts[id as usize],
                    end: self.ends[id as usize],
                    scope_id: self.scope_ids[id as usize],
                    declaration_scope_id: scope_id,
                    arrow: shape.plan.arrow,
                    name: if candidate.explicit {
                        shape.plan.name.clone().unwrap()
                    } else {
                        shape.plan.inferred_name.clone().unwrap_or_default()
                    },
                });
            }
        }
        functions.sort_unstable_by_key(|function| function.id);
        classes.sort_unstable_by_key(|class| class.id);
        Some(NativeBindingRenameNamePlan {
            functions,
            classes,
            scope_entry: self.extraction.scope_name_entries.get(&scope_id).cloned(),
        })
    }
    pub fn extraction_method_plans(
        &self,
        ids: &[u32],
        scope_parents: &[u32],
    ) -> Option<Vec<super::extraction_owner_method_facts::OwnerMethodPlan>> {
        if ids
            .iter()
            .any(|id| !self.extraction.shapes.contains_key(id))
        {
            return None;
        }
        let mut references: FxHashMap<_, _> = self
            .captures_batch(ids, &vec![Some(false); ids.len()], scope_parents)
            .into_iter()
            .map(|group| (group.function_id, group.references))
            .collect();
        ids.iter()
            .map(|&id| {
                let plan = self.function_extraction_with_references(
                    id,
                    scope_parents,
                    references.remove(&id)?,
                )?;
                Some(super::extraction_owner_method_facts::OwnerMethodPlan {
                    function_id: id,
                    start: self.starts[id as usize],
                    end: self.ends[id as usize],
                    scope_id: self.scope_ids[id as usize],
                    r#type: node_type_name(self.type_ids[id as usize])?.to_owned(),
                    arrow: plan.arrow,
                    plan,
                })
            })
            .collect()
    }
    pub fn function_extraction(
        &self,
        id: u32,
        scope_parents: &[u32],
    ) -> Option<super::function_extraction::NativeFunctionExtraction> {
        if !self.extraction.shapes.contains_key(&id) {
            return None;
        }
        let references = self
            .captures_batch(&[id], &[None], scope_parents)
            .into_iter()
            .flat_map(|group| group.references)
            .collect();
        self.function_extraction_with_references(id, scope_parents, references)
    }
    fn function_extraction_with_references(
        &self,
        id: u32,
        scope_parents: &[u32],
        references: Vec<NativeCaptureReference>,
    ) -> Option<super::function_extraction::NativeFunctionExtraction> {
        let shape = self.extraction.shapes.get(&id)?;
        let mut plan = shape.plan.clone();
        if !self.extraction.direct_eval_owners.is_empty() {
            let mut ancestor = id;
            loop {
                if self.extraction.direct_eval_owners.contains(&ancestor) {
                    let reason = "extraction cannot preserve a direct eval environment".to_owned();
                    plan.unsupported = Some(reason.clone());
                    plan.environment_unsupported = Some(reason);
                    break;
                }
                ancestor = self.parent_ids[ancestor as usize];
                if ancestor == ABSENT_ID {
                    break;
                }
            }
        }
        plan.environment = self.extraction.lexical.plan(id);
        if plan.environment.needs_home_object {
            let mut current = id;
            loop {
                if let Some(home) = self.extraction.home_boundaries.get(&current) {
                    plan.environment.home = Some(home.clone());
                    break;
                }
                if current != id
                    && self
                        .extraction
                        .shapes
                        .get(&current)
                        .is_some_and(|shape| !shape.plan.arrow)
                {
                    break;
                }
                let parent = self.parent_ids[current as usize];
                if parent == ABSENT_ID {
                    break;
                }
                current = parent;
            }
        }
        if plan.environment.unsupported.is_some() {
            plan.environment_unsupported = plan.environment.unsupported.clone();
        }
        let mut environment_references = Vec::new();
        for reference in &references {
            let is_self = plan.name.as_deref() == Some(reference.name.as_str())
                && shape.self_scope == Some(reference.binding_scope_id);
            if scope_parents[reference.binding_scope_id as usize] == ABSENT_ID && !is_self {
                continue;
            }
            if !reference.read && !reference.write {
                plan.environment_unsupported =
                    Some("extraction cannot preserve references to outer type bindings".into());
                continue;
            }
            plan.environment_captures
                .push(super::function_extraction::ExtractionCapture {
                    name: reference.name.clone(),
                    scope_id: reference.binding_scope_id,
                    read: reference.read,
                    write: reference.write,
                });
            environment_references.push(reference);
        }
        plan.environment_captures
            .sort_unstable_by(|a, b| a.name.cmp(&b.name).then(a.scope_id.cmp(&b.scope_id)));
        plan.environment_captures.dedup_by(|a, b| {
            if a.name == b.name && a.scope_id == b.scope_id {
                b.read |= a.read;
                b.write |= a.write;
                true
            } else {
                false
            }
        });
        let capture_indices: FxHashMap<_, _> = plan
            .environment_captures
            .iter()
            .enumerate()
            .map(|(index, capture)| {
                (
                    (
                        capture.scope_id,
                        *self.name_ids.get(capture.name.as_str()).unwrap(),
                    ),
                    index,
                )
            })
            .collect();
        for reference in environment_references {
            use super::extraction_environment::{EnvironmentPart, EnvironmentRewrite};
            let index = capture_indices[&(
                reference.binding_scope_id,
                *self.name_ids.get(reference.name.as_str()).unwrap(),
            )];
            let role = self.extraction_reference_roles.get(&reference.id).copied();
            let mut parts = Vec::new();
            let text = |value: String| EnvironmentPart {
                text: Some(value),
                ..Default::default()
            };
            if self.rename_kinds.get(&reference.id) == Some(&1) {
                parts.push(text(if reference.name == "__proto__" {
                    "[\"__proto__\"]:".into()
                } else {
                    format!("{}:", reference.name)
                }));
            }
            if role.is_some_and(|(role, _)| role == 1) {
                parts.push(text("(0,".into()));
            }
            parts.push(EnvironmentPart {
                capture: Some(index as u32),
                ..Default::default()
            });
            parts.push(text(
                if role.is_some_and(|(role, _)| role == 1) {
                    ".value)"
                } else {
                    ".value"
                }
                .into(),
            ));
            let (start, end) = if let Some((2, owner)) = role {
                parts = vec![text("false".into())];
                (self.starts[owner as usize], self.ends[owner as usize])
            } else {
                (reference.start, reference.end)
            };
            plan.environment.rewrites.push(EnvironmentRewrite {
                node_id: reference.id,
                start,
                end,
                parts,
            });
        }
        if let Some(binding) = plan
            .name
            .as_deref()
            .and_then(|name| self.name_ids.get(name))
            .and_then(|name| {
                shape
                    .self_scope
                    .and_then(|scope| self.bindings.get(&(scope, *name)))
            })
        {
            let body = self.subtree_range(id);
            let referenced_inside = binding
                .references
                .iter(&self.reference_links)
                .any(|reference| body.contains(&self.subtree_range(reference.node_id()).start));
            if referenced_inside {
                plan.closure_unsupported = Some(
                    "extraction cannot preserve self references when adding a closure parameter"
                        .into(),
                );
            }
            if referenced_inside
                && shape.self_scope != Some(self.scope_ids[id as usize])
                && binding
                    .references
                    .iter(&self.reference_links)
                    .any(|reference| reference.write())
            {
                plan.unsupported =
                    Some("extraction cannot preserve a reassigned declaration name".into());
            }
        }
        let parameters = self.subtree_range(shape.params_id);
        for reference in references
            .into_iter()
            .filter(|reference| scope_parents[reference.binding_scope_id as usize] != ABSENT_ID)
        {
            if !reference.read && !reference.write {
                plan.unsupported =
                    Some("extraction cannot preserve references to outer type bindings".into());
                continue;
            }
            if plan.name.as_deref() == Some(reference.name.as_str())
                && shape.self_scope == Some(reference.binding_scope_id)
            {
                continue;
            }
            if parameters.contains(&self.subtree_range(reference.id).start) {
                plan.unsupported =
                    Some("extraction cannot initialize captures before parameter defaults".into());
            }
            if reference.write {
                plan.unsupported =
                    Some("snapshot extraction does not support writes to captured bindings".into());
            }
            plan.capture_bindings
                .push(super::function_extraction::ExtractionCapture {
                    name: reference.name.clone(),
                    scope_id: reference.binding_scope_id,
                    read: reference.read,
                    write: reference.write,
                });
            plan.captures.push(reference.name);
        }
        plan.captures.sort();
        plan.captures.dedup();
        plan.capture_bindings
            .sort_unstable_by(|a, b| a.name.cmp(&b.name).then(a.scope_id.cmp(&b.scope_id)));
        plan.capture_bindings.dedup_by(|a, b| {
            if a.name == b.name && a.scope_id == b.scope_id {
                b.read |= a.read;
                b.write |= a.write;
                true
            } else {
                false
            }
        });
        for name in &plan.captures {
            if !crate::is_binding_identifier(
                name.clone(),
                crate::BindingIdentifierOptions {
                    source_type: Some("script".into()),
                    strict: Some(plan.strict),
                    r#async: Some(plan.r#async),
                    generator: Some(plan.generator),
                    kind: Some("const".into()),
                },
            )
            .unwrap_or(false)
            {
                plan.unsupported = Some(
                    "captured binding cannot be declared in the extracted function context".into(),
                );
            }
        }
        if shape.closure_hazard {
            plan.closure_unsupported =
                Some("adding a closure parameter would change arguments".into());
        }
        self.extraction.lexical.finalize(id, &mut plan.environment);
        Some(plan)
    }

    pub fn captures_batch(
        &self,
        function_ids: &[u32],
        program_bindings: &[Option<bool>],
        scope_parents: &[u32],
    ) -> Vec<NativeCaptureGroup> {
        if function_ids.is_empty() {
            return Vec::new();
        }
        #[cfg(test)]
        CAPTURE_BATCH_ANALYSES.with(|counter| counter.set(counter.get() + 1));
        struct RequestedFunction {
            id: u32,
            scope_entry: u32,
            scope_exit: u32,
            scope_id: u32,
            program_scope_id: u32,
            program_bindings: Option<bool>,
            parent: Option<usize>,
            references: Vec<NativeCaptureReference>,
        }

        // These intervals encode the scope tree, never source coordinates. Moved
        // references and generated functions can have shared or unrelated anchors.
        let (scope_entries, scope_exits) = scope_intervals(scope_parents);
        let mut functions = function_ids
            .iter()
            .copied()
            .zip(program_bindings.iter().copied())
            .filter_map(|(id, program_bindings)| {
                let index = id as usize;
                let scope_id = *self.scope_ids.get(index)?;
                let mut program_scope_id = scope_id;
                while let Some(&parent) = scope_parents.get(program_scope_id as usize) {
                    if parent == ABSENT_ID {
                        break;
                    }
                    program_scope_id = parent;
                }
                Some(RequestedFunction {
                    id,
                    scope_entry: *scope_entries.get(scope_id as usize)?,
                    scope_exit: *scope_exits.get(scope_id as usize)?,
                    scope_id,
                    program_scope_id,
                    program_bindings,
                    parent: None,
                    references: Vec::new(),
                })
            })
            .collect::<Vec<_>>();
        functions.sort_unstable_by_key(|function| {
            (function.scope_entry, u32::MAX - function.scope_exit)
        });
        let mut stack = Vec::<usize>::new();
        for index in 0..functions.len() {
            while stack
                .last()
                .is_some_and(|parent| functions[*parent].scope_exit < functions[index].scope_exit)
            {
                stack.pop();
            }
            functions[index].parent = stack.last().copied();
            stack.push(index);
        }

        let contains_scope = |ancestor: u32, child: u32| {
            let ancestor = ancestor as usize;
            let child_entry = scope_entries[child as usize];
            scope_entries[ancestor] <= child_entry && child_entry < scope_exits[ancestor]
        };

        for (&(binding_scope_id, name_id), binding) in &self.bindings {
            for reference in binding.references.iter(&self.reference_links) {
                let node_id = reference.node_id();
                let start = self.starts[node_id as usize];
                let end = self.ends[node_id as usize];
                let reference_entry = scope_entries[reference.scope_id as usize];
                let insertion =
                    functions.partition_point(|function| function.scope_entry <= reference_entry);
                let mut candidate = insertion.checked_sub(1);
                while let Some(index) = candidate {
                    let function_scope_id = functions[index].scope_id;
                    candidate = functions[index].parent;
                    if function_scope_id != binding_scope_id
                        && contains_scope(function_scope_id, reference.scope_id)
                        && !contains_scope(function_scope_id, binding_scope_id)
                        && functions[index]
                            .program_bindings
                            .is_none_or(|program_bindings| {
                                program_bindings
                                    == (binding_scope_id == functions[index].program_scope_id)
                            })
                    {
                        #[cfg(test)]
                        CAPTURE_RECORDS_MATERIALIZED.with(|count| count.set(count.get() + 1));
                        functions[index].references.push(NativeCaptureReference {
                            id: node_id,
                            start,
                            end,
                            scope_id: reference.scope_id,
                            binding_scope_id,
                            parent_id: self.parent_id(node_id),
                            parent_type: self.parent_type(node_id),
                            name: self.names[name_id as usize].as_ref().to_owned(),
                            read: reference.read(),
                            write: reference.write(),
                        });
                    }
                }
            }
        }

        functions
            .into_iter()
            .map(|function| NativeCaptureGroup {
                function_id: function.id,
                references: function.references,
            })
            .collect()
    }

    pub fn constant_facts(&mut self, node_ids: &[u32]) -> Vec<NativeConstantFact> {
        let Some(constants) = &mut self.constants else {
            return Vec::new();
        };
        node_ids
            .iter()
            .filter_map(|&id| {
                let offset = *constants.offsets.get(id as usize)?;
                let value = constants.values.get_mut(offset as usize)?;
                Some(NativeConstantFact {
                    id,
                    kind: value.kind().to_owned(),
                    value: value.query_encoded(),
                })
            })
            .collect()
    }

    pub fn record_call(
        &mut self,
        node_id: u32,
        callee_name: &str,
        callee_global: bool,
        static_argument: Option<&str>,
    ) {
        self.call_name_index.take();
        let callee_name_id = self.intern_name(callee_name);
        debug_assert_eq!(callee_name_id & !CALL_NAME_MASK, 0);
        let static_argument_id = static_argument
            .map(|value| self.intern_name(value))
            .unwrap_or(ABSENT_ID);
        self.calls.push(CallRecord {
            node_id,
            callee_name_id_and_global: callee_name_id | if callee_global { CALL_GLOBAL } else { 0 },
            static_argument_id,
        });
    }

    pub fn record_packed_fields(&mut self, node_id: u32, words: &[u32]) {
        let Some(ranges) = &mut self.scalar_field_ranges else {
            return;
        };
        let start = self.scalar_fields.len() as u32;
        for pair in words.chunks_exact(2) {
            self.scalar_fields.push(RetainedField {
                key_id: pair[0],
                value: pair[1],
            });
        }
        ranges[node_id as usize] = (start, (words.len() / 2) as u32);
    }

    pub(crate) fn finish_collection(&mut self, ids: FxHashMap<String, u32>) {
        self.finalize_child_edges();
        // Collection is the only phase that appends values. Formatting a
        // requested number updates its slot without moving any offsets.
        if let Some(constants) = &mut self.constants {
            constants.values.shrink_to_fit();
        }
        let mut strings = vec![String::new(); ids.len()];
        for (value, id) in ids {
            strings[id as usize] = value;
        }
        self.scalar_strings = strings;
    }

    pub fn packed_events_buffer(&self, node_ids: &[u32], scope_parents: &[u32]) -> Buffer {
        let mut words = Vec::<u32>::new();
        // Response-local IDs keep sparse and empty queries independent of the
        // session dictionary size. Borrow strings instead of cloning dictionary entries.
        let mut string_ids = FxHashMap::<u32, u32>::default();
        // Dense responses can use direct lookup without hashing every field.
        // Bound initialization by the selection size so sparse queries never
        // regain work proportional to an unrelated session dictionary.
        let mut dense_string_ids = (self.scalar_strings.len() <= node_ids.len().saturating_mul(4)
            && !node_ids.is_empty())
        .then(|| vec![ABSENT_ID; self.scalar_strings.len()]);
        let mut strings = Vec::new();
        for &node_id in node_ids {
            let index = node_id as usize;
            let parent_id = self.parent_ids[index];
            let parent_type_id = if parent_id == ABSENT_ID {
                ABSENT_ID
            } else {
                self.type_ids[parent_id as usize]
            };
            let scope_id = self.scope_ids[index];
            let fields = self.scalar_fields_for(node_id);
            words.extend([
                node_id,
                node_id,
                self.type_ids[index],
                self.starts[index],
                self.ends[index],
                parent_id,
                parent_type_id,
                scope_id,
                scope_parents
                    .get(scope_id as usize)
                    .copied()
                    .unwrap_or(ABSENT_ID),
                fields.len() as u32,
            ]);
            for field in fields {
                words.push(field.key_id);
                let value = if field.value & 0xc000_0000 == 0 {
                    let next = strings.len() as u32;
                    if let Some(ids) = &mut dense_string_ids {
                        let id = &mut ids[field.value as usize];
                        if *id == ABSENT_ID {
                            strings.push(&self.scalar_strings[field.value as usize]);
                            *id = next;
                        }
                        *id
                    } else {
                        *string_ids.entry(field.value).or_insert_with(|| {
                            strings.push(&self.scalar_strings[field.value as usize]);
                            next
                        })
                    }
                } else {
                    field.value
                };
                words.push(value);
            }
        }
        let strings_size: usize = strings
            .iter()
            .map(|value| 4 + value.len() + (4 - value.len() % 4) % 4)
            .sum();
        let words_offset = 16 + strings_size;
        let mut output = Vec::with_capacity(words_offset + words.len() * 4);
        for word in [
            self.len() as u32 | 0xc000_0000,
            node_ids.len() as u32,
            strings.len() as u32,
            words_offset as u32,
        ] {
            output.extend_from_slice(&word.to_le_bytes());
        }
        for value in strings {
            output.extend_from_slice(&(value.len() as u32).to_le_bytes());
            output.extend_from_slice(value.as_bytes());
            output.resize(output.len().next_multiple_of(4), 0);
        }
        for word in words {
            output.extend_from_slice(&word.to_le_bytes());
        }
        output.into()
    }

    pub fn call_facts(
        &self,
        callee_name: &str,
        global_only: bool,
        static_arguments: bool,
    ) -> Vec<NativeCallFact> {
        let Some(&callee_name_id) = self.name_ids.get(callee_name) else {
            return Vec::new();
        };
        let index = self.call_name_index.get_or_init(|| {
            let mut index: FxHashMap<u32, Vec<u32>> = FxHashMap::default();
            for (position, call) in self.calls.iter().enumerate() {
                index
                    .entry(call.callee_name_id())
                    .or_default()
                    .push(position as u32);
            }
            index
        });
        index
            .get(&callee_name_id)
            .into_iter()
            .flatten()
            .map(|&position| &self.calls[position as usize])
            .filter(|call| {
                (!global_only || call.callee_global())
                    && (!static_arguments || call.static_argument_id != ABSENT_ID)
            })
            .map(|call| NativeCallFact {
                id: call.node_id,
                start: self.starts[call.node_id as usize],
                end: self.ends[call.node_id as usize],
                scope_id: self.scope_ids[call.node_id as usize],
                callee_name: self.names[call.callee_name_id() as usize]
                    .as_ref()
                    .to_owned(),
                callee_global: call.callee_global(),
                static_argument: (call.static_argument_id != ABSENT_ID).then(|| {
                    self.names[call.static_argument_id as usize]
                        .as_ref()
                        .to_owned()
                }),
            })
            .collect()
    }

    fn native_reference(&self, reference: &SemanticReference) -> NativeSemanticReference {
        let node_id = reference.node_id();
        NativeSemanticReference {
            id: node_id,
            start: self.starts[node_id as usize],
            end: self.ends[node_id as usize],
            scope_id: reference.scope_id,
            parent_id: self.parent_id(node_id),
            parent_type: self.parent_type(node_id),
            parent_start: self
                .parent_id(node_id)
                .map(|parent_id| self.starts[parent_id as usize]),
            read: reference.read(),
            write: reference.write(),
            member_write: reference.member_write(),
        }
    }

    pub fn parent_id(&self, node_id: u32) -> Option<u32> {
        let parent_id = self.parent_ids[node_id as usize];
        (parent_id != ABSENT_ID).then_some(parent_id)
    }

    fn parent_type(&self, node_id: u32) -> Option<String> {
        self.parent_id(node_id)
            .and_then(|parent_id| node_type_name(self.type_ids[parent_id as usize]))
            .map(str::to_owned)
    }

    fn intern_name(&mut self, name: &str) -> u32 {
        if let Some(name_id) = self.name_ids.get(name) {
            return *name_id;
        }
        let name_id = self.names.len() as u32;
        let name: Rc<str> = Rc::from(name);
        self.names.push(Rc::clone(&name));
        self.name_ids.insert(name, name_id);
        name_id
    }

    fn intern_identifier_name(&mut self, name: &str) -> u32 {
        let id = self.intern_name(name);
        let word = id as usize / 64;
        if word >= self.identifier_name_bits.len() {
            self.identifier_name_bits.resize(word + 1, 0);
        }
        self.identifier_name_bits[word] |= 1 << (id % 64);
        id
    }

    #[cfg(test)]
    pub fn record(
        &mut self,
        node_id: u32,
        type_id: u32,
        start: u32,
        end: u32,
        parent_id: Option<u32>,
        scope_id: u32,
    ) {
        self.traversal_ranges.take();
        self.traversal_sequences.take();
        self.subtree_ranges.take();
        self.node_type_index.take();
        self.copy_reference_index.take();
        self.rename_name_index.take();
        self.declaration_bindings_index.take();
        self.collect_node(node_id, type_id, start, end, parent_id, scope_id);
    }

    /// Syntax collection assigns dense IDs in traversal order. Semantic
    /// collection writes existing IDs into an already sized index instead.
    pub(crate) fn push_syntax_node(
        &mut self,
        type_id: u32,
        start: u32,
        end: u32,
        parent_id: Option<u32>,
    ) {
        debug_assert!(self.node_type_index.get().is_none());
        self.type_ids.push(type_id);
        self.starts.push(start);
        self.ends.push(end);
        self.parent_ids.push(parent_id.unwrap_or(ABSENT_ID));
        self.scope_ids.push(0);
        if let Some(values) = &mut self.constants {
            values.offsets.push(ABSENT_ID);
        }
        if let Some(values) = &mut self.scalar_field_ranges {
            values.push((0, 0));
        }
    }

    /// Initial collection precedes all derived queries; mutation uses `record`.
    pub(crate) fn collect_node(
        &mut self,
        node_id: u32,
        type_id: u32,
        start: u32,
        end: u32,
        parent_id: Option<u32>,
        scope_id: u32,
    ) {
        debug_assert!(self.node_type_index.get().is_none());
        debug_assert!(self.traversal_ranges.get().is_none());
        debug_assert!(self.traversal_sequences.get().is_none());
        debug_assert!(self.subtree_ranges.get().is_none());
        let index = node_id as usize;
        if index >= self.type_ids.len() {
            let new_len = index + 1;
            self.type_ids.resize(new_len, ABSENT_ID);
            self.starts.resize(new_len, 0);
            self.ends.resize(new_len, 0);
            self.parent_ids.resize(new_len, ABSENT_ID);
            self.scope_ids.resize(new_len, 0);
            if let Some(values) = &mut self.constants {
                values.offsets.resize(new_len, ABSENT_ID);
            }
            if let Some(values) = &mut self.scalar_field_ranges {
                values.resize(new_len, (0, 0));
            }
        }
        self.type_ids[index] = type_id;
        self.starts[index] = start;
        self.ends[index] = end;
        self.parent_ids[index] = parent_id.unwrap_or(ABSENT_ID);
        self.scope_ids[index] = scope_id;
    }

    pub(crate) fn record_child_edge(
        &mut self,
        node_id: u32,
        parent_id: Option<u32>,
        child_role_id: impl FnOnce() -> Option<u32>,
    ) {
        let (Some(parent_id), Some(pending)) = (parent_id, &mut self.pending_child_edges) else {
            return;
        };
        let parent = parent_id as usize;
        let parent_type_id = self.type_ids[parent];
        let Some(mask) = self
            .child_role_mask_by_parent_type
            .get(parent_type_id as usize)
        else {
            return;
        };
        if !mask.requests_children() {
            return;
        }
        let retained_role_id = match child_role_id() {
            Some(role_id) if mask.wildcard || mask.role_ids.contains(&role_id) => role_id,
            None if mask.wildcard && !child_role_parent_has_roles(parent_type_id) => 0,
            _ => return,
        };
        pending.push(ChildEdge {
            parent_id,
            child_id: node_id,
            role_id: retained_role_id,
        });
    }

    pub(crate) fn finalize_child_edges(&mut self) {
        let Some(mut pending) = self.pending_child_edges.take() else {
            return;
        };
        let formal_parameters_type = node_type_id("FormalParameters").expect("generated node type");
        let parameter_projections = pending
            .iter()
            .filter(|edge| {
                child_role_projects_formal_parameters(edge.role_id)
                    && self.type_ids[edge.child_id as usize] == formal_parameters_type
            })
            .map(|edge| (edge.child_id, (edge.parent_id, edge.role_id)))
            .collect::<FxHashMap<_, _>>();
        let mut projected = Vec::new();
        if !parameter_projections.is_empty() {
            for child in &pending {
                if let Some(&(parent_id, role_id)) = parameter_projections.get(&child.parent_id) {
                    projected.push(ChildEdge {
                        parent_id,
                        child_id: child.child_id,
                        role_id,
                    });
                }
            }
        }
        pending.retain(|edge| {
            !child_role_projects_formal_parameters(edge.role_id)
                || self.type_ids[edge.child_id as usize] != formal_parameters_type
        });
        pending.extend(projected);
        let mut offsets = vec![0_u32; self.type_ids.len() + 1];
        for edge in &pending {
            offsets[edge.parent_id as usize + 1] += 1;
        }
        for index in 1..offsets.len() {
            offsets[index] += offsets[index - 1];
        }
        let mut cursors = offsets[..self.type_ids.len()].to_vec();
        let mut edges = vec![
            ChildEdge {
                parent_id: 0,
                child_id: 0,
                role_id: 0,
            };
            pending.len()
        ];
        for edge in pending {
            let cursor = &mut cursors[edge.parent_id as usize];
            edges[*cursor as usize] = edge;
            *cursor += 1;
        }
        self.child_offsets = Some(offsets);
        self.child_edges = edges;
    }

    #[cfg(test)]
    pub fn record_enter(&mut self, node_id: u32) {
        self.traversal_ranges.take();
        self.traversal_sequences.take();
        self.subtree_ranges.take();
        self.copy_reference_index.take();
        self.rename_name_index.take();
        self.collect_enter(node_id);
    }

    pub(crate) fn collect_enter(&mut self, node_id: u32) {
        debug_assert!(self.traversal_ranges.get().is_none());
        debug_assert!(self.traversal_sequences.get().is_none());
        debug_assert!(self.subtree_ranges.get().is_none());
        self.traversal_records.push(node_id);
    }

    #[cfg(test)]
    pub fn record_exit(&mut self, node_id: u32) {
        self.traversal_ranges.take();
        self.traversal_sequences.take();
        self.subtree_ranges.take();
        self.copy_reference_index.take();
        self.rename_name_index.take();
        self.collect_exit(node_id);
    }

    pub(crate) fn collect_exit(&mut self, node_id: u32) {
        debug_assert!(self.traversal_ranges.get().is_none());
        debug_assert!(self.traversal_sequences.get().is_none());
        debug_assert!(self.subtree_ranges.get().is_none());
        self.traversal_records.push(node_id | 0x8000_0000);
    }

    pub fn len(&self) -> usize {
        self.type_ids.len()
    }

    pub fn type_id(&self, node_id: u32) -> Option<u32> {
        self.type_ids
            .get(node_id as usize)
            .copied()
            .filter(|type_id| *type_id != ABSENT_ID)
    }

    pub fn start(&self, node_id: u32) -> u32 {
        self.starts[node_id as usize]
    }

    pub fn end(&self, node_id: u32) -> u32 {
        self.ends[node_id as usize]
    }

    pub fn scope_id(&self, node_id: u32) -> u32 {
        self.scope_ids[node_id as usize]
    }

    /// Exact tape intervals follow node ancestry, independently of source coordinates.
    /// Some routes omit exit carriers, so parent links close those subtrees on the
    /// next enter or retained ancestor exit. IDs need not encode traversal order.
    fn subtree_ranges(&self) -> &[(u32, u32)] {
        self.subtree_ranges.get_or_init(|| {
            let mut ranges = vec![(0, 0); self.len()];
            let mut stack = Vec::<u32>::new();
            for (offset, &record) in self.traversal_records.iter().enumerate() {
                let id = record & 0x7fff_ffff;
                let offset = offset as u32;
                if record & 0x8000_0000 == 0 {
                    let parent = self.parent_id(id);
                    while stack.last().copied() != parent {
                        let Some(closed) = stack.pop() else { break };
                        ranges[closed as usize].1 = offset;
                    }
                    ranges[id as usize].0 = offset;
                    stack.push(id);
                } else {
                    while let Some(closed) = stack.pop() {
                        ranges[closed as usize].1 = offset + u32::from(closed == id);
                        if closed == id {
                            break;
                        }
                    }
                }
            }
            for id in stack {
                ranges[id as usize].1 = self.traversal_records.len() as u32;
            }
            ranges
        })
    }

    pub fn subtree_range(&self, node_id: u32) -> std::ops::Range<usize> {
        self.subtree_ranges()
            .get(node_id as usize)
            .map_or(0..0, |&(start, end)| start as usize..end as usize)
    }

    pub fn traversal_intervals_buffer(&self) -> Buffer {
        let mut bytes = Vec::with_capacity(self.len() * 8);
        for &(start, end) in self.subtree_ranges() {
            bytes.extend_from_slice(&start.to_le_bytes());
            bytes.extend_from_slice(&end.to_le_bytes());
        }
        bytes.into()
    }

    pub fn traversal_records(&self) -> &[u32] {
        &self.traversal_records
    }

    /// Locate the smallest tape interval containing every matching span. The
    /// lazy block hierarchy takes O(N) time to build and less than one byte per
    /// tape record (apart from rounding small indexes). Searches skip blocks
    /// whose bounds exclude the query, without sorting or scanning its interior.
    /// Adversarially interleaved spans can still require O(N) search work when
    /// block bounds are inconclusive. The route writer applies the exact span
    /// predicate within the resulting interval.
    pub fn traversal_range(&self, start: u32, end: u32) -> std::ops::Range<usize> {
        if start > end || self.traversal_records.is_empty() {
            return 0..0;
        }
        let ranges = self
            .traversal_ranges
            .get_or_init(|| TraversalRanges::new(self));
        let Some(first) = ranges.find::<false>(self, 1, start, end) else {
            return 0..0;
        };
        let last = ranges
            .find::<true>(self, 1, start, end)
            .expect("forward search found a matching record");
        first..last + 1
    }

    /// Match the full-tape sequence numbering for the active manifest, whose
    /// exit routes determine which exit carriers advance the sequence. A prefix
    /// and enter bitset per block give O(1) enter counts without a per-record
    /// prefix array; each enabled exit type adds one binary search.
    pub fn traversal_sequence_before(
        &self,
        offset: usize,
        exit_types: impl Iterator<Item = u32>,
    ) -> u32 {
        let sequences = self.traversal_sequences.get_or_init(|| {
            let mut sequences = TraversalSequences::default();
            let mut enters = 0;
            for (block_id, records) in self
                .traversal_records
                .chunks(TRAVERSAL_BLOCK_SIZE)
                .enumerate()
            {
                let mut block = TraversalSequenceBlock {
                    before: enters,
                    enters: 0,
                };
                for (bit, &record) in records.iter().enumerate() {
                    if let Some(type_id) = self.type_id(record & 0x7fff_ffff) {
                        if record & 0x8000_0000 == 0 {
                            block.enters |= 1 << bit;
                        } else {
                            sequences
                                .exits_by_type
                                .entry(type_id)
                                .or_default()
                                .push((block_id * TRAVERSAL_BLOCK_SIZE + bit) as u32);
                        }
                    }
                }
                enters += block.enters.count_ones();
                sequences.blocks.push(block);
            }
            if self
                .traversal_records
                .len()
                .is_multiple_of(TRAVERSAL_BLOCK_SIZE)
            {
                sequences.blocks.push(TraversalSequenceBlock {
                    before: enters,
                    enters: 0,
                });
            }
            sequences
        });
        let block = &sequences.blocks[offset / TRAVERSAL_BLOCK_SIZE];
        let preceding_bits = (1u32 << (offset % TRAVERSAL_BLOCK_SIZE)) - 1;
        block.before
            + (block.enters & preceding_bits).count_ones()
            + exit_types
                .map(|type_id| {
                    sequences.exits_by_type.get(&type_id).map_or(0, |offsets| {
                        offsets.partition_point(|&exit| (exit as usize) < offset) as u32
                    })
                })
                .sum::<u32>()
    }

    pub(crate) fn scalar_field(&self, node_id: u32, key_id: u32) -> Option<RetainedFieldValue> {
        self.scalar_fields(node_id)
            .find(|&(key, _)| key == key_id)
            .map(|(_, value)| value)
    }

    pub(crate) fn scalar_string(&self, id: u32) -> Option<&str> {
        self.scalar_strings.get(id as usize).map(String::as_str)
    }

    fn scalar_fields_for(&self, node_id: u32) -> &[RetainedField] {
        let Some(&(start, length)) = self
            .scalar_field_ranges
            .as_ref()
            .and_then(|ranges| ranges.get(node_id as usize))
        else {
            return &[];
        };
        &self.scalar_fields[start as usize..(start + length) as usize]
    }

    pub(crate) fn scalar_fields(
        &self,
        node_id: u32,
    ) -> impl Iterator<Item = (u32, RetainedFieldValue)> + '_ {
        self.scalar_fields_for(node_id).iter().map(|field| {
            let value = if field.value & 0xc000_0000 == 0 {
                RetainedFieldValue::String(field.value)
            } else {
                RetainedFieldValue::Packed(field.value)
            };
            (field.key_id, value)
        })
    }

    fn write_summary(&self, node_id: u32, scope_parents: &[u32], output: &mut Vec<u8>) {
        let index = node_id as usize;
        let Some(&type_id) = self.type_ids.get(index) else {
            return;
        };
        let parent_id = self.parent_ids[index];
        let parent_type_id = if parent_id == ABSENT_ID {
            ABSENT_ID
        } else {
            self.type_ids[parent_id as usize]
        };
        let scope_id = self.scope_ids[index];
        let scope_parent_id = scope_parents
            .get(scope_id as usize)
            .copied()
            .unwrap_or(ABSENT_ID);
        for word in [
            type_id,
            self.starts[index],
            self.ends[index],
            parent_id,
            parent_type_id,
            scope_id,
            scope_parent_id,
        ] {
            output.extend_from_slice(&word.to_le_bytes());
        }
    }

    pub fn summary_buffer(&self, node_id: u32, scope_parents: &[u32]) -> Buffer {
        let mut output = Vec::with_capacity(7 * 4);
        self.write_summary(node_id, scope_parents, &mut output);
        output.into()
    }

    /// Eight-word `[id, type, start, end, parentId, parentTypeId, scopeId, scopeParentId]`
    /// entries for the given nodes, used as the routed envelope's ancestor sidecar.
    pub fn parent_summary_words(&self, node_ids: &[u32], scope_parents: &[u32]) -> Vec<u32> {
        let mut words = Vec::with_capacity(node_ids.len() * 8);
        for &node_id in node_ids {
            let index = node_id as usize;
            let Some(&type_id) = self.type_ids.get(index) else {
                continue;
            };
            let parent_id = self.parent_ids[index];
            let scope_id = self.scope_ids[index];
            words.extend([
                node_id,
                type_id,
                self.starts[index],
                self.ends[index],
                parent_id,
                if parent_id == ABSENT_ID {
                    ABSENT_ID
                } else {
                    self.type_ids[parent_id as usize]
                },
                scope_id,
                scope_parents
                    .get(scope_id as usize)
                    .copied()
                    .unwrap_or(ABSENT_ID),
            ]);
        }
        words
    }

    fn child_edge_slice(&self, parent_id: u32) -> &[ChildEdge] {
        let Some(offsets) = self.child_offsets.as_ref() else {
            return &[];
        };
        let Some(&start) = offsets.get(parent_id as usize) else {
            return &[];
        };
        let Some(&end) = offsets.get(parent_id as usize + 1) else {
            return &[];
        };
        &self.child_edges[start as usize..end as usize]
    }

    pub fn children(&self, parent_id: u32) -> Children<'_> {
        Children {
            edges: self.child_edge_slice(parent_id).iter(),
        }
    }

    pub(crate) fn child_edges(&self, parent_id: u32) -> impl Iterator<Item = (u32, u32)> + '_ {
        self.child_edge_slice(parent_id)
            .iter()
            .map(|edge| (edge.child_id, edge.role_id))
    }

    pub(crate) fn retains_children(&self, node_id: u32) -> bool {
        self.type_id(node_id)
            .and_then(|type_id| self.child_role_mask_by_parent_type.get(type_id as usize))
            .is_some_and(ChildRoleMask::requests_children)
    }

    /// Build only on demand; selected buckets contain IDs, never duplicate facts.
    /// Sorting the union preserves the original ascending-node-ID query order.
    pub fn node_ids_of_types(&self, type_ids: &FxHashSet<u32>) -> impl Iterator<Item = u32> {
        let mut selected = Vec::new();
        if !type_ids.is_empty() {
            let index = self.node_type_index.get_or_init(|| {
                let mut index: FxHashMap<u32, Vec<u32>> = FxHashMap::default();
                for (id, &type_id) in self.type_ids.iter().enumerate() {
                    if type_id != ABSENT_ID {
                        index.entry(type_id).or_default().push(id as u32);
                    }
                }
                index
            });
            for type_id in type_ids {
                if let Some(ids) = index.get(type_id) {
                    selected.extend_from_slice(ids);
                }
            }
            if type_ids.len() > 1 {
                selected.sort_unstable();
            }
        }
        selected.into_iter()
    }

    /// Owned scopes and insertion coordinates are semantic facts, independent of
    /// optional scalar fields on routed events.
    ///
    /// Modes: statement list `0`, concise-arrow expression `1`, unbraced loop
    /// statement `2`, no statement body `3`, class delegate `4`, switch delegate
    /// `5`, function-like list `6`. Delegate records store the host scope id in
    /// the start word. Class insertion stops at the nearest statement list;
    /// switch insertion stops at the enclosing function, static block, or
    /// program, matching Babel's block and function parents. A statement before
    /// the first `case`, or inside a class body, is not a statement list.
    pub fn record_scopes(
        &mut self,
        scoping: &Scoping,
        nodes: &AstNodes<'_>,
        utf16: Option<&[u32]>,
    ) {
        use oxc_ast::ast::Statement;
        let offset = |byte: u32| utf16.map_or(byte, |index| index[byte as usize]);
        let mut records = vec![[0, 0, 0, 3, 0]; scoping.scopes_len()];
        let mut parents = vec![u32::MAX; scoping.scopes_len()];
        for scope in scoping.scope_descendants_from_root() {
            let index = scope.index();
            parents[index] = scoping
                .scope_parent_id(scope)
                .map_or(u32::MAX, |parent| parent.index() as u32);
            let owner = scoping.get_node_id(scope);
            let kind = nodes.get_node(owner).kind();
            let mut insertion = None;
            let mut mode = 0;
            let mut public_scope = scope;
            let mut statement = None;
            match kind {
                AstKind::Program(program) => {
                    let start = program
                        .directives
                        .last()
                        .map(|directive| directive.span.end)
                        .or_else(|| program.hashbang.as_ref().map(|hashbang| hashbang.span.end))
                        .unwrap_or(program.span.start);
                    insertion = Some((start, program.span.end));
                    mode = 6;
                }
                AstKind::Function(function) => {
                    if let Some(body) = &function.body {
                        insertion = Some((
                            body.directives
                                .last()
                                .map_or(body.span.start + 1, |directive| directive.span.end),
                            body.span.end - 1,
                        ));
                        mode = 6;
                    }
                }
                AstKind::ArrowFunctionExpression(function) => {
                    let body = &function.body;
                    let inset = u32::from(!function.is_expression());
                    let start = body
                        .as_function_body()
                        .and_then(|body| body.directives.last())
                        .map_or(body.span().start + inset, |directive| directive.span.end);
                    insertion = Some((start, body.span().end - inset));
                    mode = if function.is_expression() { 1 } else { 6 };
                }
                AstKind::BlockStatement(block) => {
                    insertion = Some((block.span.start + 1, block.span.end - 1));
                }
                AstKind::StaticBlock(block) => {
                    insertion = Some((
                        block
                            .body
                            .first()
                            .map_or(block.span.end - 1, |statement| statement.span().start),
                        block.span.end - 1,
                    ));
                    mode = 6;
                }
                AstKind::CatchClause(catch) => {
                    // Oxc associates simple catch symbols with the body scope.
                    public_scope = catch.body.scope_id.get().unwrap_or(scope);
                    insertion = Some((catch.body.span.start + 1, catch.body.span.end - 1));
                }
                AstKind::ForStatement(node) => statement = Some(&node.body),
                AstKind::ForInStatement(node) => statement = Some(&node.body),
                AstKind::ForOfStatement(node) => statement = Some(&node.body),
                AstKind::Class(_) => mode = 4,
                AstKind::SwitchStatement(_) => mode = 5,
                _ => {}
            }
            if let Some(body) = statement {
                let span = body.span();
                if matches!(body, Statement::BlockStatement(_)) {
                    insertion = Some((span.start + 1, span.end - 1));
                } else {
                    insertion = Some((span.start, span.end));
                    mode = 2;
                }
            }
            let (start, end) = if let Some(span) = insertion {
                span
            } else if mode == 4 || mode == 5 {
                (0, 0)
            } else {
                mode = 3;
                (0, 0)
            };
            records[index] = [
                owner.index() as u32,
                offset(start),
                offset(end),
                mode,
                public_scope.index() as u32,
            ];
        }
        for index in 0..records.len() {
            let mode = records[index][3];
            if mode != 4 && mode != 5 {
                continue;
            }
            if let Some(host) = statement_host(&records, &parents, parents[index], mode == 5) {
                records[index][1] = host as u32;
            } else {
                records[index][3] = 3;
            }
        }
        self.scope_metadata = records;
    }

    pub fn scope_metadata_buffer(&self) -> Buffer {
        // Transfer a compact integer lookup instead of rebuilding a JS Map.
        // Scope records remain in scope-ID order; ownership uses exact node IDs.
        const MULTIPLIER: u32 = 0x9e37_79b1;
        let count = self.scope_metadata.len();
        let capacity = count.max(1).next_power_of_two() * 2;
        let mask = (capacity - 1) as u32;
        let shift = mask.leading_zeros();
        let owner_offset = 12 + count * 16;
        let mut bytes = vec![0xff; owner_offset + capacity * 8];
        for (index, word) in [count as u32, mask, MULTIPLIER].into_iter().enumerate() {
            bytes[index * 4..index * 4 + 4].copy_from_slice(&word.to_le_bytes());
        }
        for (index, record) in self.scope_metadata.iter().enumerate() {
            for (field, word) in record[..4].iter().enumerate() {
                let offset = 12 + index * 16 + field * 4;
                bytes[offset..offset + 4].copy_from_slice(&word.to_le_bytes());
            }
            let owner = record[0];
            let mut slot = owner.wrapping_mul(MULTIPLIER) >> shift;
            loop {
                let offset = owner_offset + slot as usize * 8;
                let key = u32::from_le_bytes(bytes[offset..offset + 4].try_into().unwrap());
                if key == ABSENT_ID || key == owner {
                    bytes[offset..offset + 4].copy_from_slice(&owner.to_le_bytes());
                    bytes[offset + 4..offset + 8].copy_from_slice(&record[4].to_le_bytes());
                    break;
                }
                slot = (slot + 1) & mask;
            }
        }
        bytes.into()
    }

    pub fn memory_usage(&self) -> usize {
        fn query_index_bytes(index: &FxHashMap<u32, Vec<u32>>) -> usize {
            index.capacity() * size_of::<(u32, Vec<u32>)>()
                + index
                    .values()
                    .map(|ids| ids.capacity() * size_of::<u32>())
                    .sum::<usize>()
        }
        self.extraction.memory_usage()
            + self.extraction_reference_roles.capacity() * size_of::<(u32, (u8, u32))>()
            + self.node_type_index.get().map_or(0, query_index_bytes)
            + self.call_name_index.get().map_or(0, query_index_bytes)
            + self.uid_identifiers.as_ref().map_or(0, |names| {
                names.capacity() * size_of::<String>()
                    + names.iter().map(String::capacity).sum::<usize>()
            })
            + self.identifier_name_bits.capacity() * size_of::<u64>()
            + self.rename_exports.get().map_or(0, |exports| {
                size_of::<FxHashMap<u32, Vec<u32>>>()
                    + exports.capacity() * size_of::<(u32, Vec<u32>)>()
                    + exports
                        .values()
                        .map(|ids| ids.capacity() * size_of::<u32>())
                        .sum::<usize>()
            })
            + self.rename_kinds.capacity() * size_of::<(u32, u32)>()
            + self.declaration_exports.capacity() * size_of::<(u32, u32)>()
            + self.scope_metadata.capacity() * size_of::<[u32; 5]>()
            + self.type_ids.capacity() * size_of::<u32>()
            + self.starts.capacity() * size_of::<u32>()
            + self.ends.capacity() * size_of::<u32>()
            + self.parent_ids.capacity() * size_of::<u32>()
            + self.scope_ids.capacity() * size_of::<u32>()
            + self.traversal_records.capacity() * size_of::<u32>()
            + self
                .subtree_ranges
                .get()
                .map_or(0, |ranges| ranges.capacity() * size_of::<(u32, u32)>())
            + self.traversal_ranges.get().map_or(0, |ranges| {
                ranges.bounds.capacity() * size_of::<(u32, u32)>()
            })
            + self.traversal_sequences.get().map_or(0, |sequences| {
                sequences.blocks.capacity() * size_of::<TraversalSequenceBlock>()
                    + sequences.exits_by_type.capacity() * size_of::<(u32, Vec<u32>)>()
                    + sequences
                        .exits_by_type
                        .values()
                        .map(|offsets| offsets.capacity() * size_of::<u32>())
                        .sum::<usize>()
            })
            + self
                .pending_child_edges
                .as_ref()
                .map_or(0, |edges| edges.capacity() * size_of::<ChildEdge>())
            + self
                .child_offsets
                .as_ref()
                .map_or(0, |offsets| offsets.capacity() * size_of::<u32>())
            + self.child_edges.capacity() * size_of::<ChildEdge>()
            + self.child_role_mask_by_parent_type.capacity() * size_of::<ChildRoleMask>()
            + self
                .child_role_mask_by_parent_type
                .iter()
                .map(|mask| mask.role_ids.capacity() * size_of::<u32>())
                .sum::<usize>()
            + self.names.capacity() * size_of::<Rc<str>>()
            + self.names.iter().map(|name| name.len()).sum::<usize>()
            + self.name_ids.capacity() * size_of::<(Rc<str>, u32)>()
            + self.bindings.capacity() * size_of::<((u32, u32), BindingRecord)>()
            + self
                .copy_expressions
                .as_ref()
                .map_or(0, |x| x.capacity() * size_of::<(u32, u8)>())
            + self.rename_name_index.get().map_or(0, |index| {
                index.capacity() * size_of::<((u32, u32), Vec<RenameNameCandidate>)>()
                    + index
                        .values()
                        .map(|items| items.capacity() * size_of::<RenameNameCandidate>())
                        .sum::<usize>()
            })
            + self.copy_reference_names.capacity() * size_of::<(u32, u32)>()
            + self.copy_reference_index.get().map_or(0, |x| {
                x.capacity() * size_of::<((u32, u32), Vec<SemanticReference>)>()
                    + x.values()
                        .map(|v| v.capacity() * size_of::<SemanticReference>())
                        .sum::<usize>()
            })
            + self.copy_comment_index.get().map_or(0, |x| {
                x.capacity() * size_of::<(u32, Vec<usize>)>()
                    + x.values()
                        .map(|v| v.capacity() * size_of::<usize>())
                        .sum::<usize>()
            })
            + self.declarator_editing.memory_usage()
            + self.ambient_declarations.capacity() * size_of::<u32>()
            + self
                .declaration_bindings_index
                .get()
                .map_or(0, DeclarationBindingIndex::memory_usage)
            + self.reference_links.capacity() * size_of::<ReferenceLink>()
            + self.redeclarations.capacity() * size_of::<Vec<u32>>()
            + self
                .redeclarations
                .iter()
                .map(|ids| ids.capacity() * size_of::<u32>())
                .sum::<usize>()
            + self.globals.capacity() * size_of::<(u32, ReferenceList)>()
            + self.constants.as_ref().map_or(0, |constants| {
                constants.offsets.capacity() * size_of::<u32>()
                    + constants.values.capacity() * size_of::<TransportConstant>()
                    + constants
                        .values
                        .iter()
                        .map(TransportConstant::allocated_bytes)
                        .sum::<usize>()
            })
            + self.calls.capacity() * size_of::<CallRecord>()
            + self.scalar_strings.capacity() * size_of::<String>()
            + self
                .scalar_strings
                .iter()
                .map(String::capacity)
                .sum::<usize>()
            + self
                .scalar_field_ranges
                .as_ref()
                .map_or(0, |ranges| ranges.capacity() * size_of::<(u32, u32)>())
            + self.scalar_fields.capacity() * size_of::<RetainedField>()
    }

    pub(crate) fn child_edge_count(&self) -> u32 {
        self.child_edges.len() as u32
    }

    pub(crate) fn scalar_field_count(&self) -> u32 {
        self.scalar_fields.len() as u32
    }

    pub(crate) fn scalar_string_count(&self) -> u32 {
        self.scalar_strings.len() as u32
    }

    pub fn clear(&mut self) {
        *self = Self::default();
    }
}

/// Class and switch scopes have no statement list of their own. `switch` walks
/// to the nearest function-like list or concise arrow; other delegates stop at
/// the nearest scope that can host statements, and a switch on that walk uses
/// the switch rule.
fn statement_host(
    records: &[[u32; 5]],
    parents: &[u32],
    mut current: u32,
    switch: bool,
) -> Option<usize> {
    let mut guard = 0;
    while current != u32::MAX {
        guard += 1;
        if guard > records.len() {
            return None;
        }
        let index = current as usize;
        let mode = records.get(index).map_or(3, |record| record[3]);
        // A switch walk skips blocks and nested switches until a function-like
        // list or concise arrow. Other walks stop at the first real statement host.
        if switch && (mode == 6 || mode == 1) {
            return Some(index);
        }
        if !switch && mode == 5 {
            let parent = parents.get(index).copied().unwrap_or(u32::MAX);
            return statement_host(records, parents, parent, true);
        }
        if !switch && mode != 4 && mode != 3 {
            return Some(index);
        }
        current = parents.get(index).copied().unwrap_or(u32::MAX);
    }
    None
}

fn scope_intervals(scope_parents: &[u32]) -> (Vec<u32>, Vec<u32>) {
    let mut children = vec![Vec::new(); scope_parents.len()];
    let mut roots = Vec::new();
    for (scope, &parent) in scope_parents.iter().enumerate() {
        if parent == ABSENT_ID {
            roots.push(scope);
        } else {
            children[parent as usize].push(scope);
        }
    }
    let mut entries = vec![0; scope_parents.len()];
    let mut exits = vec![0; scope_parents.len()];
    let mut clock = 0;
    let mut stack = roots
        .into_iter()
        .rev()
        .map(|scope| (scope, false))
        .collect::<Vec<_>>();
    while let Some((scope, exiting)) = stack.pop() {
        if exiting {
            exits[scope] = clock;
            continue;
        }
        entries[scope] = clock;
        clock += 1;
        stack.push((scope, true));
        stack.extend(children[scope].iter().rev().map(|&child| (child, false)));
    }
    (entries, exits)
}

pub struct Children<'a> {
    edges: std::slice::Iter<'a, ChildEdge>,
}

impl Iterator for Children<'_> {
    type Item = u32;

    fn next(&mut self) -> Option<Self::Item> {
        self.edges.next().map(|edge| edge.child_id)
    }
}
use std::rc::Rc;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::syntax::source_text::UidAllocator;

    #[test]
    fn extraction_capture_ownership_ignores_shared_identifier_spans_and_program_order() {
        use oxc_ast_visit::{Visit, VisitMut};
        use oxc_span::{SourceType, Span};
        struct SharedSpans;
        impl<'a> VisitMut<'a> for SharedSpans {
            fn visit_binding_identifier(&mut self, node: &mut oxc_ast::ast::BindingIdentifier<'a>) {
                node.span = Span::new(0, 0);
            }
            fn visit_identifier_reference(
                &mut self,
                node: &mut oxc_ast::ast::IdentifierReference<'a>,
            ) {
                node.span = Span::new(0, 0);
            }
        }
        struct Collect<'a> {
            index: RetainedIndex,
            nodes: &'a AstNodes<'a>,
            scoping: &'a Scoping,
            source: &'a str,
        }
        impl<'a> Visit<'a> for Collect<'a> {
            fn enter_node(&mut self, kind: AstKind<'a>) {
                let id = kind.node_id();
                let scope = match kind {
                    AstKind::Function(node) => node.scope_id.get().unwrap(),
                    AstKind::ArrowFunctionExpression(node) => node.scope_id.get().unwrap(),
                    _ => self.nodes.get_node(id).scope_id(),
                }
                .index() as u32;
                self.index.record(
                    id.index() as u32,
                    crate::generated::event_schema::ast_kind_protocol_id(kind),
                    kind.span().start,
                    kind.span().end,
                    (id.index() != 0).then(|| self.nodes.parent_id(id).index() as u32),
                    scope,
                );
                self.index.collect_enter(id.index() as u32);
                self.index.record_semantics(
                    kind,
                    self.scoping,
                    id.index() as u32,
                    scope,
                    true,
                    false,
                );
                self.index.extraction.enter(
                    kind,
                    (id.index() != 0).then(|| self.nodes.parent_kind(id)),
                    self.scoping,
                    self.source,
                    None,
                );
            }
            fn leave_node(&mut self, kind: AstKind<'a>) {
                self.index.extraction.leave(kind);
            }
        }
        let source = "function first(x){return ()=>{return x;};} function second(y){return ()=>{return y;};}";
        for shared in [false, true] {
            let allocator = oxc_allocator::Allocator::default();
            let mut parsed = oxc_parser::Parser::new(&allocator, source, SourceType::mjs()).parse();
            if shared {
                SharedSpans.visit_program(&mut parsed.program);
                parsed.program.body.reverse();
            }
            let built = oxc_semantic::SemanticBuilder::new()
                .with_build_nodes(true)
                .build(&parsed.program);
            assert!(built.diagnostics.is_empty());
            let semantic = built.semantic;
            let mut collector = Collect {
                index: RetainedIndex::with_node_count(semantic.nodes().len(), None, false, false),
                nodes: semantic.nodes(),
                scoping: semantic.scoping(),
                source,
            };
            collector.visit_program(&parsed.program);
            let parents = semantic
                .scoping()
                .scope_descendants_from_root()
                .map(|id| {
                    semantic
                        .scoping()
                        .scope_parent_id(id)
                        .map_or(ABSENT_ID, |id| id.index() as u32)
                })
                .collect::<Vec<_>>();
            let mut captures = collector
                .index
                .extraction
                .shapes
                .iter()
                .filter(|(_, shape)| shape.plan.arrow)
                .map(|(&id, _)| {
                    collector
                        .index
                        .function_extraction(id, &parents)
                        .unwrap()
                        .captures
                })
                .collect::<Vec<_>>();
            captures.sort();
            assert_eq!(captures, [vec!["x".to_owned()], vec!["y".to_owned()]]);
            let ids = collector
                .index
                .extraction
                .shapes
                .iter()
                .filter_map(|(&id, shape)| shape.plan.arrow.then_some(id))
                .collect::<Vec<_>>();
            CAPTURE_BATCH_ANALYSES.with(|counter| counter.set(0));
            let bulk = collector
                .index
                .extraction_method_plans(&ids, &parents)
                .unwrap();
            assert_eq!(CAPTURE_BATCH_ANALYSES.with(Cell::get), 1);
            let mut bulk_captures = bulk
                .into_iter()
                .map(|method| method.plan.captures)
                .collect::<Vec<_>>();
            bulk_captures.sort();
            assert_eq!(bulk_captures, captures);
        }
    }

    #[test]
    fn lexical_capture_ownership_ignores_shared_identifier_spans_and_program_order() {
        use oxc_ast_visit::{Visit, VisitMut};
        use oxc_span::{SourceType, Span};
        struct SharedSpans;
        impl<'a> VisitMut<'a> for SharedSpans {
            fn visit_binding_identifier(&mut self, node: &mut oxc_ast::ast::BindingIdentifier<'a>) {
                node.span = Span::new(0, 0);
            }
            fn visit_identifier_reference(
                &mut self,
                node: &mut oxc_ast::ast::IdentifierReference<'a>,
            ) {
                node.span = Span::new(0, 0);
            }
        }
        struct Collect<'a> {
            index: RetainedIndex,
            nodes: &'a AstNodes<'a>,
            scoping: &'a Scoping,
            source: &'a str,
        }
        impl<'a> Visit<'a> for Collect<'a> {
            fn enter_node(&mut self, kind: AstKind<'a>) {
                let id = kind.node_id();
                let scope = match kind {
                    AstKind::Function(node) => node.scope_id.get().unwrap(),
                    AstKind::ArrowFunctionExpression(node) => node.scope_id.get().unwrap(),
                    _ => self.nodes.get_node(id).scope_id(),
                }
                .index() as u32;
                self.index.record(
                    id.index() as u32,
                    crate::generated::event_schema::ast_kind_protocol_id(kind),
                    kind.span().start,
                    kind.span().end,
                    (id.index() != 0).then(|| self.nodes.parent_id(id).index() as u32),
                    scope,
                );
                self.index.collect_enter(id.index() as u32);
                self.index.record_semantics(
                    kind,
                    self.scoping,
                    id.index() as u32,
                    scope,
                    true,
                    false,
                );
                self.index.extraction.enter(
                    kind,
                    (id.index() != 0).then(|| self.nodes.parent_kind(id)),
                    self.scoping,
                    self.source,
                    None,
                );
            }
            fn leave_node(&mut self, kind: AstKind<'a>) {
                self.index.extraction.leave(kind);
            }
        }
        let source = "function first(x){return ()=>{return x;};} function second(y){return ()=>{return y;};}";
        for shared in [false, true] {
            let allocator = oxc_allocator::Allocator::default();
            let mut parsed = oxc_parser::Parser::new(&allocator, source, SourceType::mjs()).parse();
            if shared {
                SharedSpans.visit_program(&mut parsed.program);
                parsed.program.body.reverse();
            }
            let built = oxc_semantic::SemanticBuilder::new()
                .with_build_nodes(true)
                .build(&parsed.program);
            assert!(built.diagnostics.is_empty());
            let semantic = built.semantic;
            let mut collector = Collect {
                index: RetainedIndex::with_node_count(semantic.nodes().len(), None, false, false),
                nodes: semantic.nodes(),
                scoping: semantic.scoping(),
                source,
            };
            collector.visit_program(&parsed.program);
            let parents = semantic
                .scoping()
                .scope_descendants_from_root()
                .map(|id| {
                    semantic
                        .scoping()
                        .scope_parent_id(id)
                        .map_or(ABSENT_ID, |id| id.index() as u32)
                })
                .collect::<Vec<_>>();
            let mut captures = collector
                .index
                .extraction
                .shapes
                .iter()
                .filter(|(_, shape)| shape.plan.arrow)
                .map(|(&id, _)| {
                    collector
                        .index
                        .function_extraction(id, &parents)
                        .unwrap()
                        .captures
                })
                .collect::<Vec<_>>();
            captures.sort();
            assert_eq!(captures, [vec!["x".to_owned()], vec!["y".to_owned()]]);
        }
    }

    #[test]
    fn declared_bindings_follow_pattern_identity_and_ast_order_with_shared_spans() {
        let mut index = RetainedIndex::default();
        // Numeric IDs and spans deliberately do not describe traversal order.
        for (id, kind, parent) in [
            (0, "Program", None),
            (8, "VariableDeclaration", Some(0)),
            (3, "VariableDeclarator", Some(8)),
            (9, "ObjectPattern", Some(3)),
            (4, "BindingProperty", Some(9)),
            (7, "Identifier", Some(4)),
            (2, "BindingProperty", Some(9)),
            (6, "Identifier", Some(2)),
            (1, "Function", Some(3)),
            (5, "Identifier", Some(1)),
        ] {
            index.record(id, node_type_id(kind).unwrap(), 0, 0, parent, 0);
            index.collect_enter(id);
        }
        for (name, id) in [("first", 7), ("second", 6), ("initializer", 5)] {
            let name = index.intern_identifier_name(name);
            index.bindings.insert(
                (0, name),
                BindingRecord {
                    flags: SymbolFlags::BlockScopedVariable,
                    declaration_id: id,
                    redeclarations_id: ABSENT_ID,
                    references: ReferenceList::default(),
                },
            );
        }
        assert_eq!(
            index
                .declaration_bindings(8, false, false)
                .iter()
                .map(|fact| fact.name.as_str())
                .collect::<Vec<_>>(),
            ["first", "second"]
        );
        assert_eq!(
            index
                .declaration_bindings(1, false, false)
                .iter()
                .map(|fact| fact.name.as_str())
                .collect::<Vec<_>>(),
            ["initializer"]
        );
    }

    #[test]
    fn pooled_reference_lists_preserve_interleaved_order_and_exact_lengths() {
        let mut links = Vec::new();
        let mut lists = [ReferenceList::default(); 3];
        for (list, node) in [(0, 9), (1, 2), (0, 4), (2, 8), (1, 1), (0, 6)] {
            lists[list].push(
                SemanticReference::new(node, node / 2, node % 2 == 0, node % 3 == 0, node % 4 == 0),
                &mut links,
            );
        }
        for (list, expected) in lists.into_iter().zip([vec![9, 4, 6], vec![2, 1], vec![8]]) {
            let mut references = list.iter(&links);
            assert_eq!(references.len(), expected.len());
            for (offset, node) in expected.iter().enumerate() {
                assert_eq!(
                    references.size_hint(),
                    (expected.len() - offset, Some(expected.len() - offset))
                );
                let reference = references.next().unwrap();
                assert_eq!(reference.node_id(), *node);
                assert_eq!(
                    (
                        reference.read(),
                        reference.write(),
                        reference.member_write()
                    ),
                    (node % 2 == 0, node % 3 == 0, node % 4 == 0)
                );
            }
            assert_eq!(references.len(), 0);
            assert!(references.next().is_none());
            assert!(references.next().is_none());
        }
        assert_eq!(ReferenceList::default().iter(&links).len(), 0);
    }

    #[test]
    fn pooled_semantic_references_preserve_canonical_aliases_and_ast_identity() {
        use oxc_ast_visit::VisitMut;
        use oxc_span::{SourceType, Span};
        struct Anchors(bool);
        impl<'a> VisitMut<'a> for Anchors {
            fn visit_span(&mut self, span: &mut Span) {
                *span = if self.0 {
                    Span::default()
                } else {
                    Span::new(10_000 - span.end, 10_000 - span.start)
                };
            }
        }
        for (source, source_type) in [
            (
                "const fnValue=function same(same){let first=0,second=1;first+=same;external(first);second+=same;external(second);return first+second+same;}; function read(value){return value+external(value);}",
                SourceType::mjs(),
            ),
            (
                "export interface Model { value:number } export class Model {} namespace Model { export const version=1; } function read(value:string):string; function read(value:unknown){return value;} read(Model);",
                SourceType::ts(),
            ),
        ] {
            for anchors in ["parsed", "shared", "reversed"] {
                let allocator = oxc_allocator::Allocator::default();
                let mut parsed = oxc_parser::Parser::new(&allocator, source, source_type).parse();
                assert!(parsed.diagnostics.is_empty());
                parsed.program.body.reverse();
                if anchors != "parsed" {
                    Anchors(anchors == "shared").visit_program(&mut parsed.program);
                }
                let built = oxc_semantic::SemanticBuilder::new()
                    .with_build_nodes(true)
                    .build(&parsed.program);
                assert!(built.diagnostics.is_empty());
                let semantic = built.semantic;
                let nodes = semantic.nodes();
                let mut index = RetainedIndex::with_node_count(nodes.len(), None, false, false);
                index.reserve_reference_count(semantic.scoping().references_len());
                let mut declarations: FxHashMap<(u32, String), Vec<u32>> = FxHashMap::default();
                type ReferenceFlags = (u32, u32, bool, bool, bool);
                let mut references: FxHashMap<(u32, String), Vec<ReferenceFlags>> =
                    FxHashMap::default();
                let mut globals: FxHashMap<String, Vec<ReferenceFlags>> = FxHashMap::default();
                for (id, node) in nodes.iter_enumerated() {
                    let kind = node.kind();
                    let id = id.index() as u32;
                    let scope = node.scope_id().index() as u32;
                    index.record(
                        id,
                        crate::generated::event_schema::ast_kind_protocol_id(kind),
                        kind.span().start,
                        kind.span().end,
                        (id != 0).then(|| nodes.parent_id(kind.node_id()).index() as u32),
                        scope,
                    );
                    index.record_rename_roles(kind, nodes);
                    index.record_semantics(
                        kind,
                        semantic.scoping(),
                        id,
                        scope,
                        true,
                        id.is_multiple_of(2),
                    );
                    match kind {
                        AstKind::BindingIdentifier(identifier) => {
                            let owner = identifier.symbol_id.get().map_or(scope, |symbol| {
                                semantic.scoping().symbol_scope_id(symbol).index() as u32
                            });
                            declarations
                                .entry((owner, identifier.name.to_string()))
                                .or_default()
                                .push(id);
                        }
                        AstKind::IdentifierReference(identifier) => {
                            let Some(reference_id) = identifier.reference_id.get() else {
                                continue;
                            };
                            let reference = semantic.scoping().get_reference(reference_id);
                            let fact = (
                                id,
                                scope,
                                reference.is_read(),
                                reference.is_write(),
                                id.is_multiple_of(2),
                            );
                            if let Some(symbol) = reference.symbol_id() {
                                let owner =
                                    semantic.scoping().symbol_scope_id(symbol).index() as u32;
                                references
                                    .entry((owner, identifier.name.to_string()))
                                    .or_default()
                                    .push(fact);
                            } else {
                                globals
                                    .entry(identifier.name.to_string())
                                    .or_default()
                                    .push(fact);
                            }
                        }
                        _ => {}
                    }
                }
                let facts = |reference: &SemanticReference| {
                    (
                        reference.node_id(),
                        reference.scope_id,
                        reference.read(),
                        reference.write(),
                        reference.member_write(),
                    )
                };
                for (&(scope, name_id), binding) in &index.bindings {
                    let key = (scope, index.names[name_id as usize].to_string());
                    assert_eq!(
                        index.binding_declarations(binding).collect::<Vec<_>>(),
                        declarations.get(&key).cloned().unwrap_or_default()
                    );
                    assert_eq!(
                        binding
                            .references
                            .iter(&index.reference_links)
                            .map(facts)
                            .collect::<Vec<_>>(),
                        references.get(&key).cloned().unwrap_or_default()
                    );
                    let plan = index.rename_plan(&key.1, scope);
                    assert_eq!(
                        plan.targets.len(),
                        declarations.get(&key).map_or(0, Vec::len)
                            + references.get(&key).map_or(0, Vec::len)
                    );
                }
                for (name, expected) in &globals {
                    let id = index.name_ids[name.as_str()];
                    assert_eq!(
                        index.globals[&id]
                            .iter(&index.reference_links)
                            .map(facts)
                            .collect::<Vec<_>>(),
                        *expected
                    );
                    let mut public = index.global_references(name);
                    assert_eq!(public.len(), expected.len());
                    for &(id, _, _, _, _) in expected {
                        assert_eq!(public.next(), Some((id, index.start(id), index.end(id))));
                    }
                    assert_eq!(public.len(), 0);
                    let words = index.global_binding_references_buffer(name);
                    assert_eq!(words.len(), expected.len() * 32);
                    for (record, &(id, scope, read, write, member_write)) in
                        words.chunks_exact(32).zip(expected)
                    {
                        let word = |offset| {
                            u32::from_le_bytes(record[offset..offset + 4].try_into().unwrap())
                        };
                        assert_eq!(
                            (word(0), word(12), word(28)),
                            (
                                id,
                                scope,
                                u32::from(read)
                                    | u32::from(write) << 1
                                    | u32::from(member_write) << 2
                            )
                        );
                    }
                }
                assert_eq!(index.global_references("notPresent").len(), 0);
                if source.contains("function same") {
                    let scope = declarations
                        .keys()
                        .find(|(_, name)| name == "same")
                        .unwrap()
                        .0;
                    assert_eq!(declarations[&(scope, "same".into())].len(), 2);
                    assert_eq!(
                        index
                            .binding_facts(Some("same"), Some(scope), false, false)
                            .len(),
                        1
                    );
                }
            }
        }
    }

    #[test]
    fn child_roles_resolve_only_for_requested_parents_and_preserve_wildcards() {
        use crate::generated::event_schema::{NODE_TYPE_COUNT, child_role_id};

        let call_type = node_type_id("CallExpression").unwrap();
        let union_type = node_type_id("TSUnionType").unwrap();
        let identifier_type = node_type_id("Identifier").unwrap();
        let arguments = child_role_id(call_type, "arguments").unwrap();
        let callee = child_role_id(call_type, "callee").unwrap();
        let resolved = Cell::new(0);
        let resolve = |role| {
            resolved.set(resolved.get() + 1);
            role
        };
        let mut disabled = RetainedIndex::with_node_count(2, None, false, false);
        disabled.record(0, call_type, 0, 0, None, 0);
        disabled.record_child_edge(1, Some(0), || resolve(Some(arguments)));
        assert_eq!(resolved.get(), 0);

        let masks = vec![ChildRoleMask::default(); NODE_TYPE_COUNT + 1];
        let mut index = RetainedIndex::with_node_count(5, Some(&masks), false, false);
        for (id, kind, parent) in [
            (0, call_type, None),
            (1, identifier_type, Some(0)),
            (2, identifier_type, Some(0)),
            (3, union_type, None),
            (4, node_type_id("TSStringKeyword").unwrap(), Some(3)),
        ] {
            // Shared anchors must never select a parent or child identity.
            index.record(id, kind, 0, 0, parent, 0);
        }
        index.record_child_edge(0, None, || resolve(None));
        index.record_child_edge(1, Some(0), || resolve(Some(arguments)));
        assert_eq!(resolved.get(), 0);
        index.child_role_mask_by_parent_type[call_type as usize]
            .role_ids
            .push(arguments);
        index.record_child_edge(1, Some(0), || resolve(Some(arguments)));
        index.record_child_edge(2, Some(0), || resolve(Some(callee)));
        assert_eq!(resolved.get(), 2);
        assert_eq!(index.pending_child_edges.as_ref().unwrap().len(), 1);

        index.child_role_mask_by_parent_type[call_type as usize].wildcard = true;
        index.record_child_edge(2, Some(0), || resolve(Some(callee)));
        // A missing role cannot bypass a parent's generated named roles.
        index.record_child_edge(2, Some(0), || resolve(None));
        assert!(!child_role_parent_has_roles(union_type));
        index.child_role_mask_by_parent_type[union_type as usize].wildcard = true;
        index.record_child_edge(4, Some(3), || resolve(None));
        assert_eq!(resolved.get(), 5);
        index.finalize_child_edges();
        assert_eq!(
            index.child_edges(0).collect::<Vec<_>>(),
            [(1, arguments), (2, callee)]
        );
        assert_eq!(index.child_edges(3).collect::<Vec<_>>(), [(4, 0)]);
    }

    #[test]
    fn selective_query_indexes_are_lazy_reused_and_invalidated() {
        let mut index = RetainedIndex::default();
        assert!(
            index
                .node_ids_of_types(&FxHashSet::default())
                .next()
                .is_none()
        );
        assert!(index.node_type_index.get().is_none());
        assert!(index.call_facts("missing", false, false).is_empty());
        assert!(index.call_name_index.get().is_none());
        // Deliberately record out of order, with holes and an overwritten type.
        for (id, kind) in [(8, 2), (1, 1), (5, 2), (3, 1), (1, 2)] {
            index.record(id, kind, id, id + 1, None, 0);
        }
        let before = index.memory_usage();
        let types = [1, 2].into_iter().collect();
        assert_eq!(
            index.node_ids_of_types(&types).collect::<Vec<_>>(),
            [1, 3, 5, 8]
        );
        assert!(index.memory_usage() > before);
        let node_index = index.node_type_index.get().unwrap() as *const _;
        assert_eq!(
            index
                .node_ids_of_types(&[2].into_iter().collect())
                .collect::<Vec<_>>(),
            [1, 5, 8]
        );
        assert_eq!(index.node_type_index.get().unwrap() as *const _, node_index);
        index.record(3, 2, 3, 4, None, 0);
        assert!(index.node_type_index.get().is_none());
        assert!(
            index
                .node_ids_of_types(&[1].into_iter().collect())
                .next()
                .is_none()
        );

        index.record_call(8, "load", true, Some("first"));
        index.record_call(3, "other", true, Some("other"));
        index.record_call(5, "load", false, Some("local"));
        index.record_call(1, "load", true, None);
        assert!(index.call_name_index.get().is_none());
        assert_eq!(
            index
                .call_facts("load", false, false)
                .iter()
                .map(|call| call.id)
                .collect::<Vec<_>>(),
            [8, 5, 1]
        );
        assert_eq!(
            index
                .call_facts("load", true, false)
                .iter()
                .map(|call| call.id)
                .collect::<Vec<_>>(),
            [8, 1]
        );
        let filtered = index.call_facts("load", true, true);
        assert_eq!(filtered.len(), 1);
        assert_eq!(filtered[0].static_argument.as_deref(), Some("first"));
        assert!(filtered[0].callee_global);
        index.record_call(3, "load", true, Some("new"));
        assert!(index.call_name_index.get().is_none());
        assert_eq!(
            index
                .call_facts("load", true, true)
                .iter()
                .map(|call| call.id)
                .collect::<Vec<_>>(),
            [8, 3]
        );
        index.clear();
        assert!(index.node_type_index.get().is_none());
        assert!(index.call_name_index.get().is_none());
    }

    #[test]
    fn selective_buckets_do_not_expand_with_unrelated_records() {
        for count in [1_000, 10_000, 100_000] {
            let mut index = RetainedIndex::default();
            for id in 0..count {
                index.record(id, 1, id, id + 1, None, 0);
                index.record_call(id, "unrelated", true, None);
            }
            index.record(count, 2, count, count + 1, None, 0);
            index.record_call(count, "selected", true, Some("value"));
            assert_eq!(
                index
                    .node_ids_of_types(&[2].into_iter().collect())
                    .collect::<Vec<_>>(),
                [count]
            );
            assert_eq!(index.node_type_index.get().unwrap()[&2].len(), 1);
            assert_eq!(index.call_facts("selected", false, false).len(), 1);
            let selected = index.name_ids["selected"];
            assert_eq!(index.call_name_index.get().unwrap()[&selected].len(), 1);
            // Known names without calls must not fall back to a full scan.
            assert!(index.call_facts("value", false, false).is_empty());
            assert!(
                !index
                    .call_name_index
                    .get()
                    .unwrap()
                    .contains_key(&index.name_ids["value"])
            );
        }
    }

    #[test]
    fn uid_candidate_probes_do_not_grow_with_unrelated_module_names() {
        for count in [1_000, 10_000, 100_000] {
            let mut index = RetainedIndex {
                uid_identifiers: Some(FxHashSet::default()),
                ..RetainedIndex::default()
            };
            for id in 0..count {
                index.intern_identifier_name(&format!("_unrelated{id}"));
            }
            for name in ["_taken", "_taken2", "_taken3"] {
                index.intern_identifier_name(name);
            }
            // An interned string literal is not an identifier. Later identifier
            // occurrences must promote an existing string's membership bit.
            index.intern_name("_literal");
            index.intern_name("_promoted");
            index.intern_identifier_name("_promoted");
            let mut uids = UidAllocator::default();
            for (hint, expected, expected_probes) in [
                ("fresh", "_fresh", 1),
                ("taken", "_taken4", 4),
                ("f-r-e-s-h", "_fresh2", 1),
                ("fresh2", "_fresh22", 2),
                ("fresh", "_fresh3", 1),
                ("literal", "_literal", 1),
                ("promoted", "_promoted2", 2),
            ] {
                let mut probes = 0;
                let result = uids.generate(hint, |candidate| {
                    probes += 1;
                    index.contains_uid_identifier(candidate)
                });
                assert_eq!(result, expected);
                assert_eq!(probes, expected_probes, "{hint}: {count} module names");
            }
        }
    }

    fn rename_index(semantic: &oxc_semantic::Semantic<'_>) -> RetainedIndex {
        let nodes = semantic.nodes();
        let mut index = RetainedIndex::with_node_count(nodes.len(), None, false, false);
        for (id, node) in nodes.iter_enumerated() {
            let kind = node.kind();
            let id = id.index() as u32;
            let scope = node.scope_id().index() as u32;
            index.record(
                id,
                crate::generated::event_schema::ast_kind_protocol_id(kind),
                kind.span().start,
                kind.span().end,
                (id != 0).then(|| nodes.parent_id(kind.node_id()).index() as u32),
                scope,
            );
            index.record_rename_roles(kind, nodes);
            index.record_semantics(kind, semantic.scoping(), id, scope, true, false);
        }
        index
    }

    #[test]
    fn subtree_intervals_follow_ancestry_with_sparse_exits_and_reordered_ids() {
        for shared in [false, true] {
            let mut index = RetainedIndex::default();
            for (id, parent) in [
                (3, None),
                (1, Some(3)),
                (4, Some(1)),
                (0, Some(4)),
                (2, Some(3)),
            ] {
                let span = if shared {
                    (0, 0)
                } else {
                    (100 - id * 10, 105 - id * 10)
                };
                index.record(id, 0, span.0, span.1, parent, 0);
            }
            for record in [3, 1, 4, 0, 0x8000_0000, 0x8000_0001, 2, 0x8000_0003] {
                if record & 0x8000_0000 == 0 {
                    index.record_enter(record);
                } else {
                    index.record_exit(record & 0x7fff_ffff);
                }
            }
            assert_eq!(
                index.subtree_ranges(),
                &[(3, 5), (1, 6), (6, 7), (0, 8), (2, 5)]
            );
            assert_eq!(
                &index.traversal_records()[index.subtree_range(1)],
                &[1, 4, 0, 0x8000_0000, 0x8000_0001]
            );
            assert_eq!(
                &index.traversal_records()[index.subtree_range(0)],
                &[0, 0x8000_0000]
            );
            assert!(index.subtree_range(99).is_empty());
            index.clear();
            index.record(0, 0, 0, 0, None, 0);
            index.record_enter(0);
            index.record_exit(0);
            assert_eq!(index.subtree_ranges(), &[(0, 2)]);
        }
    }

    #[test]
    fn shorthand_rename_roles_follow_targets_instead_of_source_anchors() {
        use oxc_ast_visit::VisitMut;
        use oxc_span::Span;
        struct Anchors(bool);
        impl<'a> VisitMut<'a> for Anchors {
            fn visit_span(&mut self, span: &mut Span) {
                *span = if self.0 {
                    Span::default()
                } else {
                    Span::new(1_000 - span.end, 1_000 - span.start)
                };
            }
        }
        for (source, shorthand_count, fallback_role) in [
            ("let fallback=1;function f({value=fallback}){}", 1, 0),
            ("let value,fallback=1;({value=fallback}=input);", 1, 0),
            ("function f({value}){}", 1, 0),
            ("let value;({value}=input);", 1, 0),
            ("let fallback=1;function f({source:value=fallback}){}", 0, 0),
            (
                "let value,fallback=1;({source:value=fallback}=input);",
                0,
                0,
            ),
            (
                "let fallback=1;function f({outer:{value=fallback}}){}",
                1,
                0,
            ),
            ("let fallback=1;function f({value={fallback}}){}", 2, 1),
        ] {
            let mut expected = None;
            for anchors in ["parsed", "shared", "reversed"] {
                let allocator = oxc_allocator::Allocator::default();
                let mut parsed =
                    oxc_parser::Parser::new(&allocator, source, oxc_span::SourceType::mjs())
                        .parse();
                assert!(parsed.diagnostics.is_empty());
                match anchors {
                    "shared" => Anchors(true).visit_program(&mut parsed.program),
                    "reversed" => Anchors(false).visit_program(&mut parsed.program),
                    _ => {}
                }
                let built = oxc_semantic::SemanticBuilder::new()
                    .with_build_nodes(true)
                    .build(&parsed.program);
                assert!(built.diagnostics.is_empty());
                let index = rename_index(&built.semantic);
                for (id, node) in built.semantic.nodes().iter_enumerated() {
                    if let AstKind::IdentifierReference(reference) = node.kind()
                        && reference.name == "fallback"
                    {
                        assert_eq!(
                            index
                                .rename_kinds
                                .get(&(id.index() as u32))
                                .copied()
                                .unwrap_or(0),
                            fallback_role,
                            "fallback: {anchors}: {source}"
                        );
                    }
                }
                assert_eq!(
                    index
                        .rename_kinds
                        .values()
                        .filter(|role| **role == 1)
                        .count(),
                    shorthand_count,
                    "shorthand targets: {anchors}: {source}"
                );
                if let Some(expected) = &expected {
                    assert_eq!(&index.rename_kinds, expected, "{anchors}: {source}");
                } else {
                    expected = Some(index.rename_kinds);
                }
            }
        }
    }

    #[test]
    fn rename_export_ownership_uses_ast_identity_with_shared_or_moved_anchors() {
        use oxc_ast_visit::VisitMut;
        use oxc_span::Span;
        struct SharedAnchors;
        impl<'a> VisitMut<'a> for SharedAnchors {
            fn visit_span(&mut self, span: &mut Span) {
                *span = Span::default();
            }
        }
        for mode in ["parsed", "shared", "moved"] {
            let source = "export var value=1,sibling=2; var value; export function read(parameter){let local;return parameter;} export class Model {} const plain=3;";
            let allocator = oxc_allocator::Allocator::default();
            let mut parsed =
                oxc_parser::Parser::new(&allocator, source, oxc_span::SourceType::mjs()).parse();
            assert!(parsed.diagnostics.is_empty());
            if mode == "shared" {
                SharedAnchors.visit_program(&mut parsed.program);
            }
            if mode == "moved" {
                parsed.program.body.reverse();
            }
            let semantic = oxc_semantic::SemanticBuilder::new()
                .with_build_nodes(true)
                .build(&parsed.program)
                .semantic;
            let nodes = semantic.nodes();
            let index = rename_index(&semantic);
            let mut expected_exports = FxHashMap::default();
            for (id, node) in nodes.iter_enumerated() {
                let kind = node.kind();
                let id = id.index() as u32;
                if let AstKind::ExportDeclaration(export) = kind {
                    let label = match &export.declaration {
                        oxc_ast::ast::Declaration::VariableDeclaration(_) => "variables",
                        oxc_ast::ast::Declaration::FunctionDeclaration(_) => "function",
                        oxc_ast::ast::Declaration::ClassDeclaration(_) => "class",
                        _ => unreachable!(),
                    };
                    expected_exports.insert(label, id);
                }
            }
            for (id, node) in nodes.iter_enumerated() {
                let AstKind::BindingIdentifier(identifier) = node.kind() else {
                    continue;
                };
                let scope = semantic
                    .scoping()
                    .symbol_scope_id(identifier.symbol_id.get().unwrap())
                    .index() as u32;
                let expected = match identifier.name.as_str() {
                    "value" if matches!(nodes.parent_kind(id), AstKind::VariableDeclarator(declarator) if declarator.init.is_some()) => {
                        Some(expected_exports["variables"])
                    }
                    "sibling" => Some(expected_exports["variables"]),
                    "read" => Some(expected_exports["function"]),
                    "Model" => Some(expected_exports["class"]),
                    _ => None,
                };
                assert_eq!(
                    index.export_for_declaration(scope, id.index() as u32),
                    expected,
                    "{mode}: {}",
                    identifier.name
                );
            }
            let scope = semantic.scoping().root_scope_id().index() as u32;
            assert_eq!(index.rename_plan("value", scope).exports.len(), 1, "{mode}");
            assert!(
                index.rename_plan("plain", scope).exports.is_empty(),
                "{mode}"
            );
            if mode != "shared" {
                let start = index.start(expected_exports["variables"]);
                assert_eq!(index.rename_export_names(start), ["sibling", "value"]);
            }
        }
    }

    #[test]
    fn rename_export_ownership_preserves_typescript_declarations_and_overloads() {
        use oxc_ast_visit::VisitMut;
        use oxc_span::Span;
        struct SharedAnchors;
        impl<'a> VisitMut<'a> for SharedAnchors {
            fn visit_span(&mut self, span: &mut Span) {
                *span = Span::default();
            }
        }
        for shared in [false, true] {
            let source = "export namespace N { export let value=1; export function read(){return value;} } export enum Choice { A } export type Pair<T> = {value:T}; export interface Item<T> {value:T;} export import Alias = N; export function overloaded(x:string):string; export function overloaded(x:number):number; export function overloaded(x:any){return x;}";
            let allocator = oxc_allocator::Allocator::default();
            let source_type =
                oxc_span::SourceType::from_path(std::path::Path::new("input.ts")).unwrap();
            let mut parsed = oxc_parser::Parser::new(&allocator, source, source_type).parse();
            assert!(parsed.diagnostics.is_empty());
            if shared {
                SharedAnchors.visit_program(&mut parsed.program);
            }
            let result = oxc_semantic::SemanticBuilder::new()
                .with_build_nodes(true)
                .build(&parsed.program);
            assert!(result.diagnostics.is_empty());
            let semantic = result.semantic;
            let index = rename_index(&semantic);
            let root = semantic.scoping().root_scope_id().index() as u32;
            for name in ["N", "Choice", "Pair", "Item", "Alias"] {
                assert_eq!(
                    index.rename_plan(name, root).exports.len(),
                    1,
                    "shared={shared}: {name}"
                );
            }
            // Each overload is a distinct declaration even when all text ranges coincide.
            assert_eq!(index.rename_plan("overloaded", root).exports.len(), 3);
            for (id, node) in semantic.nodes().iter_enumerated() {
                let AstKind::BindingIdentifier(identifier) = node.kind() else {
                    continue;
                };
                let scope = semantic
                    .scoping()
                    .symbol_scope_id(identifier.symbol_id.get().unwrap())
                    .index() as u32;
                match identifier.name.as_str() {
                    "value" | "read" => {
                        let export = index
                            .export_for_declaration(scope, id.index() as u32)
                            .unwrap();
                        assert_eq!(index.scope_ids[export as usize], scope);
                        assert_ne!(scope, root);
                    }
                    "T" | "x" => assert!(
                        index
                            .export_for_declaration(scope, id.index() as u32)
                            .is_none()
                    ),
                    _ => {}
                }
            }
        }
    }

    #[test]
    fn semantic_uid_names_use_bits_instead_of_another_string_inventory() {
        let source = (0..1_000)
            .map(|id| format!("let _local{id} = _global{id};"))
            .collect::<String>();
        let allocator = oxc_allocator::Allocator::default();
        let parsed =
            oxc_parser::Parser::new(&allocator, &source, oxc_span::SourceType::mjs()).parse();
        assert!(parsed.diagnostics.is_empty());
        let semantic = oxc_semantic::SemanticBuilder::new()
            .with_build_nodes(true)
            .build(&parsed.program)
            .semantic;
        let mut index = RetainedIndex::default();
        for (id, node) in semantic.nodes().iter_enumerated() {
            index.record_semantics(
                node.kind(),
                semantic.scoping(),
                id.index() as u32,
                node.scope_id().index() as u32,
                true,
                false,
            );
        }
        assert!(index.uid_identifiers.as_ref().unwrap().is_empty());
        assert_eq!(index.uid_identifiers.as_ref().unwrap().capacity(), 0);
        assert_eq!(index.identifier_name_bits.len(), 2_000_usize.div_ceil(64));
        for id in 0..1_000 {
            assert!(index.contains_uid_identifier(&format!("_local{id}")));
            assert!(index.contains_uid_identifier(&format!("_global{id}")));
        }
    }

    #[test]
    fn packed_response_strings_scale_with_selected_fields() {
        let word = |bytes: &[u8], offset: usize| {
            u32::from_le_bytes(bytes[offset..offset + 4].try_into().unwrap())
        };
        let mut previous = None;
        for size in [32, 64, 128] {
            let mut index = RetainedIndex {
                type_ids: vec![1, 1],
                starts: vec![0, 1],
                ends: vec![1, 2],
                parent_ids: vec![ABSENT_ID, 0],
                scope_ids: vec![0, 0],
                scalar_strings: (0..size).map(|id| format!("unrelated-{id}")).collect(),
                scalar_field_ranges: Some(vec![(0, 1), (1, 6)]),
                ..RetainedIndex::default()
            };
            index.scalar_strings.extend(["雪😀".into(), "".into()]);
            index.scalar_fields = [0, size, size, size + 1, 0x8000_0001, 0x4000_0007, ABSENT_ID]
                .into_iter()
                .map(|value| RetainedField { key_id: 1, value })
                .collect();
            // Exercise the dense lookup path with the same fields, including
            // repeated requests, without changing the response-local ID order.
            let dense = index.packed_events_buffer(&vec![1; size as usize], &[ABSENT_ID]);
            assert_eq!(word(&dense, 8), 2);
            let dense_offset = word(&dense, 12) as usize;
            for record in 0..size as usize {
                let values = (0..6)
                    .map(|field| word(&dense, dense_offset + record * 88 + 44 + field * 8))
                    .collect::<Vec<_>>();
                assert_eq!(values, [0, 0, 1, 0x8000_0001, 0x4000_0007, ABSENT_ID]);
            }
            let empty = index.packed_events_buffer(&[], &[ABSENT_ID]);
            assert_eq!(empty.len(), 16);
            assert_eq!(word(&empty, 8), 0);
            assert_eq!(word(&empty, 12), 16);
            let response = index.packed_events_buffer(&[1], &[ABSENT_ID]);
            assert_eq!(word(&response, 8), 2);
            assert_eq!(word(&response, 16), "雪😀".len() as u32);
            assert_eq!(&response[20..27], "雪😀".as_bytes());
            assert_eq!(word(&response, 28), 0); // Empty string, after UTF-8 padding.
            let offset = word(&response, 12) as usize;
            let values = (0..6)
                .map(|field| word(&response, offset + 44 + field * 8))
                .collect::<Vec<_>>();
            assert_eq!(values, [0, 0, 1, 0x8000_0001, 0x4000_0007, ABSENT_ID]);
            assert_eq!(index.scalar_fields_for(1)[0].value, size);
            assert_eq!(
                index.packed_events_buffer(&[1], &[ABSENT_ID]).as_ref(),
                response.as_ref()
            );
            if let Some(previous) = previous {
                assert_eq!(response.as_ref(), previous);
            }
            previous = Some(response.to_vec());
        }
    }

    #[test]
    fn sparse_constants_cache_only_requested_numbers_in_node_id_order() {
        let mut index = RetainedIndex::with_node_count(1000, None, true, false);
        let allocator = oxc_allocator::Allocator::default();
        let parsed =
            oxc_parser::Parser::new(&allocator, "42; 13;", oxc_span::SourceType::default()).parse();
        for (statement, id) in parsed.program.body.iter().zip([900, 2]) {
            let oxc_ast::ast::Statement::ExpressionStatement(stmt) = statement else {
                panic!()
            };
            let oxc_ast::ast::Expression::NumericLiteral(number) = &stmt.expression else {
                panic!()
            };
            index.record_constant(AstKind::NumericLiteral(number), id);
        }
        index.finish_collection(FxHashMap::default());
        assert_eq!(index.constants.as_ref().unwrap().values.len(), 2);
        let before = index.memory_usage();
        let facts = index.constant_facts(&[2, 500, 2, 1000]);
        assert_eq!(facts.len(), 2);
        assert!(facts.iter().all(|fact| fact.id == 2 && fact.value == "n13"));
        let cached = index.memory_usage();
        assert!(cached > before);
        assert_eq!(index.constant_facts(&[2])[0].kind, "number");
        assert_eq!(index.memory_usage(), cached);
        assert!(matches!(
            index.constants.unwrap().values.as_slice(),
            [
                TransportConstant::Number(42.0),
                TransportConstant::EncodedNumber(_)
            ]
        ));
    }

    #[test]
    fn syntax_capacity_does_not_publish_unused_nodes() {
        for hint in [0, 1, 128] {
            let mut index = RetainedIndex::with_node_count(0, None, true, true);
            index.reserve_syntax_nodes(hint);
            assert_eq!(index.len(), 0);
            for id in 0u32..3 {
                index.push_syntax_node(id + 1, 0, 0, id.checked_sub(1));
            }
            assert_eq!(index.len(), 3);
            assert_eq!(index.parent_ids, [ABSENT_ID, 0, 1]);
            assert_eq!(index.type_ids, [1, 2, 3]);
            assert_eq!(index.constants.unwrap().offsets.len(), 3);
            assert_eq!(index.scalar_field_ranges.unwrap().len(), 3);
        }
    }

    #[test]
    fn bounded_traversal_preserves_span_filtering_and_tape_order() {
        // Include shared spans, a zero-width sibling, non-source-order children,
        // and a node without an exit carrier.
        let mut index = RetainedIndex {
            starts: vec![0, 2, 2, 8, 4, 8],
            ends: vec![20, 8, 8, 8, 6, 10],
            ..RetainedIndex::default()
        };
        for record in [
            0,
            1,
            2,
            3,
            3 | 0x8000_0000,
            4,
            2 | 0x8000_0000,
            1 | 0x8000_0000,
            5,
            5 | 0x8000_0000,
            0x8000_0000,
        ] {
            index.traversal_records.push(record);
        }
        for start in 0..=21 {
            for end in start..=21 {
                let filter = |records: &[u32]| {
                    records
                        .iter()
                        .copied()
                        .filter(|record| {
                            let id = record & 0x7fff_ffff;
                            index.start(id) >= start && index.end(id) <= end
                        })
                        .collect::<Vec<_>>()
                };
                assert_eq!(
                    filter(&index.traversal_records()[index.traversal_range(start, end)]),
                    filter(index.traversal_records()),
                    "range {start}..{end}"
                );
            }
        }
        assert!(index.traversal_range(10, 2).is_empty());
    }

    #[test]
    fn bounded_sequences_match_full_tape_for_each_exit_manifest() {
        for count in [0, 4, 16, 17, 64, 65] {
            let mut index = RetainedIndex {
                type_ids: (0..count).map(|id| [0, 1, ABSENT_ID, 0][id % 4]).collect(),
                ..RetainedIndex::default()
            };
            for id in 0..count as u32 {
                index.record_enter(id);
                index.record_exit(id);
            }
            for exit_types in [vec![], vec![0], vec![1], vec![0, 1]] {
                for offset in 0..=index.traversal_records.len() {
                    let expected = index.traversal_records[..offset]
                        .iter()
                        .filter(|&&record| {
                            index.type_id(record & 0x7fff_ffff).is_some_and(|type_id| {
                                record & 0x8000_0000 == 0 || exit_types.contains(&type_id)
                            })
                        })
                        .count() as u32;
                    assert_eq!(
                        index.traversal_sequence_before(offset, exit_types.iter().copied()),
                        expected
                    );
                }
            }
        }
    }

    #[test]
    fn bounded_traversal_handles_reordered_blocks_and_extreme_ranges() {
        let mut index = RetainedIndex::default();
        for id in 0..129 {
            // Deliberately scatter adjacent spans across multiple tape blocks.
            let start = (id * 67) % 129;
            index.record(id, 0, start, start + id % 7, None, 0);
            index.record_enter(id);
            if id % 3 != 0 {
                index.record_exit(id);
            }
        }
        for start in (0..140).chain([u32::MAX]) {
            for end in (start..140).chain([u32::MAX]) {
                let matching = index
                    .traversal_records
                    .iter()
                    .enumerate()
                    .filter_map(|(offset, &record)| {
                        let id = record & 0x7fff_ffff;
                        (index.start(id) >= start && index.end(id) <= end).then_some(offset)
                    })
                    .collect::<Vec<_>>();
                let expected = matching
                    .first()
                    .zip(matching.last())
                    .map_or(0..0, |(&first, &last)| first..last + 1);
                assert_eq!(
                    index.traversal_range(start, end),
                    expected,
                    "range {start}..{end}"
                );
            }
        }
    }

    #[test]
    fn bounded_traversal_caches_are_compact_and_follow_index_mutations() {
        let mut index = RetainedIndex::default();
        for id in 0..8192 {
            index.record(id, 0, id * 2, id * 2 + 1, None, 0);
            index.record_enter(id);
            index.record_exit(id);
        }
        let before = index.memory_usage();
        assert_eq!(index.traversal_range(20, 21), 20..22);
        assert_eq!(index.traversal_sequence_before(20, [0].into_iter()), 20);
        assert!(index.memory_usage() - before < index.traversal_records.len() * size_of::<u32>());

        // Changing both a span and its protocol type must invalidate both caches.
        index.record(0, ABSENT_ID, 20, 21, None, 0);
        assert_eq!(index.traversal_range(20, 21), 0..22);
        assert_eq!(index.traversal_sequence_before(20, [0].into_iter()), 18);
        index.record_enter(10);
        index.record_exit(10);
        assert_eq!(index.traversal_range(20, 21), 0..16386);
        assert_eq!(
            index.traversal_sequence_before(16386, [0].into_iter()),
            16384
        );
        index.clear();
        assert!(index.traversal_range(0, u32::MAX).is_empty());
        assert_eq!(index.traversal_sequence_before(0, [0].into_iter()), 0);
        index.record(0, 0, 5, 6, None, 0);
        index.record_enter(0);
        assert_eq!(index.traversal_range(5, 6), 0..1);
        assert_eq!(index.traversal_sequence_before(1, [0].into_iter()), 1);
    }

    #[test]
    fn disjoint_subtree_scans_stay_bounded_as_file_grows() {
        for count in [128, 256, 512] {
            let mut index = RetainedIndex {
                starts: (0..count).map(|id| id * 10).collect(),
                ends: (0..count).map(|id| id * 10 + 5).collect(),
                ..RetainedIndex::default()
            };
            for id in 0..count {
                index.record_enter(id);
                index.record_exit(id);
            }
            let scanned = (0..count)
                .map(|id| {
                    let records =
                        &index.traversal_records()[index.traversal_range(id * 10, id * 10 + 5)];
                    assert_eq!(records, &[id, id | 0x8000_0000]);
                    records.len()
                })
                .sum::<usize>();
            assert_eq!(scanned, count as usize * 2);
            // Appending records invalidates the lazy range lookup.
            index.record_enter(0);
            assert_eq!(
                index.traversal_records()[index.traversal_range(0, 5)].last(),
                Some(&0)
            );
        }
    }

    #[test]
    fn captures_follow_scope_ancestry_with_shared_and_moved_anchors() {
        use oxc_ast_visit::VisitMut;
        use oxc_span::Span;
        struct Anchors(bool);
        impl<'a> VisitMut<'a> for Anchors {
            fn visit_span(&mut self, span: &mut Span) {
                *span = if self.0 {
                    Span::default()
                } else {
                    Span::new(1_000 - span.end, 1_000 - span.start)
                };
            }
        }
        struct MovedReferences;
        impl<'a> VisitMut<'a> for MovedReferences {
            fn visit_identifier_reference(
                &mut self,
                id: &mut oxc_ast::ast::IdentifierReference<'a>,
            ) {
                id.span = Span::default();
            }
        }
        let source = "let global=1;function outer(param){let local=2;function inner(){return [global,param,local];}const arrow=()=>inner();return arrow;}function sibling(){return global;}";
        for anchors in ["parsed", "shared", "moved", "reversed"] {
            let allocator = oxc_allocator::Allocator::default();
            let mut parsed =
                oxc_parser::Parser::new(&allocator, source, oxc_span::SourceType::mjs()).parse();
            assert!(parsed.diagnostics.is_empty());
            match anchors {
                "shared" => Anchors(true).visit_program(&mut parsed.program),
                "moved" => MovedReferences.visit_program(&mut parsed.program),
                "reversed" => Anchors(false).visit_program(&mut parsed.program),
                _ => {}
            }
            let semantic = oxc_semantic::SemanticBuilder::new()
                .with_build_nodes(true)
                .build(&parsed.program)
                .semantic;
            let mut index = rename_index(&semantic);
            let mut functions = FxHashMap::default();
            for (id, node) in semantic.nodes().iter_enumerated() {
                let (name, scope_id) = match node.kind() {
                    AstKind::Function(function) => (
                        function.id.as_ref().unwrap().name.as_str(),
                        function.scope_id(),
                    ),
                    AstKind::ArrowFunctionExpression(arrow) => ("arrow", arrow.scope_id()),
                    _ => continue,
                };
                index.scope_ids[id.index()] = scope_id.index() as u32;
                functions.insert(name, id.index() as u32);
            }
            let scopes = semantic.scoping();
            let parents = scopes
                .scope_descendants_from_root()
                .map(|id| {
                    scopes
                        .scope_parent_id(id)
                        .map_or(ABSENT_ID, |id| id.index() as u32)
                })
                .collect::<Vec<_>>();
            let ids = [
                functions["sibling"],
                functions["inner"],
                functions["outer"],
                functions["arrow"],
            ];
            for filter in [None, Some(true), Some(false)] {
                let groups = index.captures_batch(&ids, &[filter; 4], &parents);
                assert_eq!(groups.len(), 4);
                for (name, expected) in [
                    ("outer", vec!["global"]),
                    ("inner", vec!["global", "local", "param"]),
                    ("arrow", vec!["inner"]),
                    ("sibling", vec!["global"]),
                ] {
                    let group = groups
                        .iter()
                        .find(|group| group.function_id == functions[name])
                        .unwrap();
                    let mut actual = group
                        .references
                        .iter()
                        .map(|reference| reference.name.as_str())
                        .collect::<Vec<_>>();
                    actual.sort_unstable();
                    let expected = expected
                        .into_iter()
                        .filter(|name| filter.is_none_or(|program| program == (*name == "global")))
                        .collect::<Vec<_>>();
                    assert_eq!(actual, expected, "{anchors}, {name}, {filter:?}");
                    for reference in &group.references {
                        assert_eq!(
                            (reference.start, reference.end),
                            (
                                index.starts[reference.id as usize],
                                index.ends[reference.id as usize]
                            )
                        );
                    }
                }
            }
        }
    }

    #[test]
    fn capture_batch_groups_many_functions() {
        const COUNT: usize = 128;
        let mut index = RetainedIndex {
            type_ids: vec![0; COUNT * 2],
            starts: vec![0; COUNT * 2],
            ends: vec![0; COUNT * 2],
            parent_ids: vec![ABSENT_ID; COUNT * 2],
            scope_ids: vec![0; COUNT * 2],
            names: vec![Rc::from("outer")],
            ..RetainedIndex::default()
        };
        let mut references = ReferenceList::default();
        let mut scope_parents = vec![ABSENT_ID];
        for function in 0..COUNT {
            let function_id = function as u32;
            let reference_id = (COUNT + function) as u32;
            let scope_id = function_id + 1;
            let start = function_id * 10;
            index.starts[function] = start;
            index.ends[function] = start + 5;
            index.scope_ids[function] = scope_id;
            index.starts[reference_id as usize] = start + 1;
            index.ends[reference_id as usize] = start + 2;
            index.scope_ids[reference_id as usize] = scope_id;
            scope_parents.push(0);
            references.push(
                SemanticReference::new(reference_id, scope_id, true, false, false),
                &mut index.reference_links,
            );
        }
        index.bindings.insert(
            (0, 0),
            BindingRecord {
                flags: SymbolFlags::empty(),
                declaration_id: ABSENT_ID,
                redeclarations_id: ABSENT_ID,
                references,
            },
        );
        let groups = index.captures_batch(
            &(0..COUNT as u32).collect::<Vec<_>>(),
            &[None; COUNT],
            &scope_parents,
        );
        assert_eq!(groups.len(), COUNT);
        assert!(groups.iter().all(|group| group.references.len() == 1));

        CAPTURE_RECORDS_MATERIALIZED.set(0);
        let filtered = index.captures_batch(&[0], &[Some(false)], &scope_parents);
        assert!(filtered[0].references.is_empty());
        assert_eq!(CAPTURE_RECORDS_MATERIALIZED.get(), 0);

        let retained = index.captures_batch(&[0], &[Some(true)], &scope_parents);
        assert_eq!(retained[0].references.len(), 1);
        assert_eq!(CAPTURE_RECORDS_MATERIALIZED.get(), 1);
    }

    #[test]
    fn scope_metadata_encodes_all_scopes() {
        const COUNT: usize = 128;
        let index = RetainedIndex {
            scope_metadata: (0..COUNT as u32)
                .map(|scope| [scope * 2, scope + 10, scope + 20, 0, scope])
                .collect(),
            ..RetainedIndex::default()
        };
        let buffer = index.scope_metadata_buffer();
        assert_eq!(buffer.len(), (3 + COUNT * 4 + 256 * 2) * size_of::<u32>());
        let words = buffer
            .chunks_exact(4)
            .map(|word| u32::from_le_bytes(word.try_into().unwrap()))
            .collect::<Vec<_>>();
        assert_eq!(&words[..2], &[COUNT as u32, 255]);
        assert_eq!(
            &words[3 + (COUNT - 1) * 4..3 + COUNT * 4],
            &[254, 137, 147, 0]
        );
        let owners = words[3 + COUNT * 4..]
            .chunks_exact(2)
            .filter(|entry| entry[0] != ABSENT_ID)
            .map(|entry| (entry[0], entry[1]))
            .collect::<FxHashMap<_, _>>();
        assert_eq!(owners.len(), COUNT);
        for scope in 0..COUNT as u32 {
            assert_eq!(owners.get(&(scope * 2)), Some(&scope));
        }
    }
    #[test]
    fn scope_ownership_preserves_identity_and_last_owner_override() {
        let records = vec![
            [26, 5, 5, 3, 2],
            [10, 5, 5, 3, 0],
            [18, 5, 5, 3, 1],
            [10, 5, 5, 3, 3],
        ];
        let index = RetainedIndex {
            scope_metadata: records.clone(),
            ..RetainedIndex::default()
        };
        let buffer = index.scope_metadata_buffer();
        let words = buffer
            .chunks_exact(4)
            .map(|word| u32::from_le_bytes(word.try_into().unwrap()))
            .collect::<Vec<_>>();
        assert_eq!(
            &words[3..19],
            records
                .iter()
                .flat_map(|record| record[..4].iter().copied())
                .collect::<Vec<_>>()
        );
        // 26 and 18 collide. Identical spans and reordered owners are not identities;
        // the later record for owner 10 must still determine its public scope.
        assert_eq!(&words[19..25], &[26, 2, 10, 3, 18, 1]);
        assert!(words[25..].iter().all(|word| *word == ABSENT_ID));
    }
}
