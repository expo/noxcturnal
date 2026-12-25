use napi::{
    Error, Result, Status,
    bindgen_prelude::{Buffer, Either, Uint8Array, Uint32Array},
};
use napi_derive::napi;
use rustc_hash::FxHashSet;

use crate::edit::commit::{commit_decoded_buffer, commit_packed_buffer};
use crate::event_types::{NativeCommitResult, NativeDecodedCommit};
use crate::generated::event_schema::{
    NODE_TYPE_COUNT, alias_matches, node_type_id, node_type_name,
};
use crate::semantic::retained_index::{
    NativeBindingFact, NativeCallFact, NativeCaptureGroup, NativeConstantFact, NativeRenamePlan,
    RetainedIndex,
};
use crate::syntax::source_text::UidAllocator;

use super::collect::{materialize_with_scope_parents, parse_program_body_offsets};
use super::manifest::{ManifestKey, ResolvedManifest};
use super::retained::{routed_buffer_from_index, routed_subtree_buffer_from_index};
use super::{MaterializedSessionParts, NativeCompiledManifest};

#[napi(object)]
pub struct NativeBindingQuery {
    pub name: String,
    pub scope_id: u32,
}

#[napi(object)]
pub struct NativeCallQuery {
    pub callee: String,
    pub global_only: Option<bool>,
    pub static_arguments: Option<bool>,
}

#[napi(object)]
pub struct NativeChildBatch {
    pub edges: Buffer,
    pub events: Buffer,
}

#[napi(object)]
pub struct NativeRetentionDebugSummary {
    pub retained_edge_count: u32,
    pub scalar_field_word_count: u32,
    pub scalar_string_count: u32,
    pub retained_index_bytes: u32,
}

#[napi]
pub struct NativeIndexedSession {
    source: String,
    filename: String,
    retained_index: RetainedIndex,
    uids: UidAllocator,
    scope_parents: Vec<u32>,
    initial_route_manifest: Option<ManifestKey>,
    initial_routed_buffer: Option<Vec<u8>>,
    program_body_offsets: Option<[u32; 5]>,
    closed: bool,
}

#[napi]
impl NativeIndexedSession {
    #[napi(constructor)]
    pub fn new(
        source: String,
        filename: String,
        retention_manifest: Option<Either<Buffer, &NativeCompiledManifest>>,
        initial_route_manifest: Option<Either<Buffer, &NativeCompiledManifest>>,
        build_initial_route: Option<bool>,
    ) -> Result<Self> {
        let retention_manifest = retention_manifest.map(ResolvedManifest::new).transpose()?;
        let initial_route_manifest = initial_route_manifest
            .map(ResolvedManifest::new)
            .transpose()?;
        let has_retention = retention_manifest.is_some();
        let has_initial_route = initial_route_manifest.is_some();
        let parts = if !has_retention && !has_initial_route {
            MaterializedSessionParts {
                program_body_offsets: [0, 0, 0, 0, 0],
                scope_parents: Vec::new(),
                retained_index: RetainedIndex::default(),
                initial_routed_buffer: None,
            }
        } else {
            materialize_with_scope_parents(
                &source,
                &filename,
                retention_manifest.as_ref().map(ResolvedManifest::compiled),
                initial_route_manifest
                    .as_ref()
                    .map(ResolvedManifest::compiled),
                build_initial_route.unwrap_or(true),
            )?
        };
        let mut session = Self::from_parts(
            source,
            filename,
            initial_route_manifest.as_ref().map(ResolvedManifest::key),
            parts,
        );
        if !has_retention && !has_initial_route {
            session.program_body_offsets = None;
        }
        Ok(session)
    }

    /// Probe retained names directly, without copying the source or assembling
    /// another identifier inventory. Absent retention uses the standalone path.
    #[napi]
    pub fn generate_uid(&mut self, name: String) -> Result<Option<String>> {
        self.ensure_open()?;
        Ok(self.retained_index.has_uid_identifiers().then(|| {
            self.uids.generate(&name, |uid| {
                self.retained_index.contains_uid_identifier(uid)
            })
        }))
    }

    #[napi]
    pub fn program_body_offsets(&mut self) -> Result<Vec<u32>> {
        self.ensure_open()?;
        let offsets = match self.program_body_offsets {
            Some(offsets) => offsets,
            None => {
                let offsets = parse_program_body_offsets(&self.source, &self.filename)?;
                self.program_body_offsets = Some(offsets);
                offsets
            }
        };
        Ok(offsets.to_vec())
    }

    #[napi]
    pub fn next_routed_packed(
        &mut self,
        manifest: Either<Buffer, &NativeCompiledManifest>,
        root_start: Option<u32>,
        root_end: Option<u32>,
        root_id: Option<u32>,
    ) -> Result<Buffer> {
        self.ensure_open()?;
        let manifest = ResolvedManifest::new(manifest)?;
        if let Some(root_id) = root_id {
            if root_start.is_some() || root_end.is_some() {
                return Err(Error::new(
                    Status::InvalidArg,
                    "node root cannot be combined with a source range",
                ));
            }
            return routed_subtree_buffer_from_index(
                manifest.compiled(),
                &self.retained_index,
                &self.scope_parents,
                root_id,
            );
        }
        // The precompiled initial tape is moved out on its first request; afterwards every
        // request recomputes from the retained index, so no served flag is needed.
        if root_start.is_none() && root_end.is_none() && self.initial_routed_buffer.is_some() {
            if !self
                .initial_route_manifest
                .as_ref()
                .is_some_and(|key| key.matches(&manifest))
            {
                return Err(Error::new(
                    Status::GenericFailure,
                    "route manifest does not match the compiled retention plan",
                ));
            }
            self.initial_route_manifest = None;
            return Ok(self
                .initial_routed_buffer
                .take()
                .map(Buffer::from)
                .expect("initial routed buffer is present"));
        }
        routed_buffer_from_index(
            manifest.compiled(),
            &self.retained_index,
            &self.scope_parents,
            root_start.zip(root_end),
        )
    }

    #[napi]
    pub fn inspect_packed_buffer(&mut self, node_ids: Vec<u32>) -> Result<Buffer> {
        self.ensure_open()?;
        if !node_ids.is_empty() && !self.retained_index.has_scalar_fields() {
            return Err(Error::new(
                Status::GenericFailure,
                "undeclared-retention-capability: inspection",
            ));
        }
        Ok(self
            .retained_index
            .packed_events_buffer(&node_ids, &self.scope_parents))
    }

    #[napi]
    pub fn node_summary_buffer(&self, node_id: u32) -> Result<Buffer> {
        self.ensure_open()?;
        Ok(self
            .retained_index
            .summary_buffer(node_id, &self.scope_parents))
    }

    #[napi]
    pub fn routed_child_roots(
        &self,
        data: Uint32Array,
        flags: u32,
        plan: Uint32Array,
        stopped: Uint8Array,
    ) -> Result<Vec<u32>> {
        self.ensure_open()?;
        super::child_roots::routed_child_roots(&self.retained_index, &data, flags, &plan, &stopped)
    }

    #[napi]
    pub fn children_routed_packed_buffer(
        &mut self,
        data: Uint32Array,
        flags: u32,
        plan: Uint32Array,
        stopped: Uint8Array,
    ) -> Result<Option<NativeChildBatch>> {
        #[cfg(feature = "semantic_trace")]
        let _timing = crate::semantic::analysis::Timing::start("prefetch-children");
        self.ensure_open()?;
        let roots = super::child_roots::routed_child_roots(
            &self.retained_index,
            &data,
            flags,
            &plan,
            &stopped,
        )?;
        if roots.is_empty() {
            return Ok(None);
        }
        self.children_packed_buffer(roots, Vec::new(), Vec::new(), Some(true))
            .map(Some)
    }

    #[napi]
    pub fn children_packed_buffer(
        &mut self,
        parent_ids: Vec<u32>,
        parent_types: Vec<String>,
        parent_type_ids: Vec<u32>,
        recursive: Option<bool>,
    ) -> Result<NativeChildBatch> {
        self.ensure_open()?;
        let mut parent_ids = parent_ids.into_iter().collect::<FxHashSet<_>>();
        let mut parent_type_ids = parent_type_ids.into_iter().collect::<FxHashSet<_>>();
        for type_id in 0..NODE_TYPE_COUNT as u32 {
            if let Some(node_type) = node_type_name(type_id)
                && parent_types
                    .iter()
                    .any(|parent_type| alias_matches(parent_type, node_type))
            {
                parent_type_ids.insert(type_id);
            }
        }
        parent_ids.extend(self.retained_index.node_ids_of_types(&parent_type_ids));
        let mut pending = parent_ids.iter().copied().collect::<Vec<_>>();
        let mut edges = Vec::new();
        let mut ordered_child_ids = Vec::new();
        while let Some(parent_id) = pending.pop() {
            // Each group includes empty parents. The JS cache can therefore
            // distinguish an empty retained child list from an unqueried one.
            edges.extend_from_slice(&parent_id.to_le_bytes());
            let count_offset = edges.len();
            edges.extend_from_slice(&0_u32.to_le_bytes());
            let mut count = 0_u32;
            for (child_id, role_id) in self.retained_index.child_edges(parent_id) {
                edges.extend_from_slice(&child_id.to_le_bytes());
                edges.extend_from_slice(&role_id.to_le_bytes());
                ordered_child_ids.push(child_id);
                count += 1;
                if recursive == Some(true)
                    && self.retained_index.retains_children(child_id)
                    && parent_ids.insert(child_id)
                {
                    pending.push(child_id);
                }
            }
            edges[count_offset..count_offset + 4].copy_from_slice(&count.to_le_bytes());
        }
        ordered_child_ids.sort_unstable();
        ordered_child_ids.dedup();
        Ok(NativeChildBatch {
            edges: edges.into(),
            events: self
                .retained_index
                .packed_events_buffer(&ordered_child_ids, &self.scope_parents),
        })
    }

    #[napi]
    pub fn retention_debug_summary(&self) -> Result<NativeRetentionDebugSummary> {
        self.ensure_open()?;
        Ok(NativeRetentionDebugSummary {
            retained_edge_count: self.retained_index.child_edge_count(),
            scalar_field_word_count: self.retained_index.scalar_field_count() * 2,
            scalar_string_count: self.retained_index.scalar_string_count(),
            retained_index_bytes: self.retained_index.memory_usage().min(u32::MAX as usize) as u32,
        })
    }

    #[napi]
    pub fn query_constants(&mut self, node_ids: Vec<u32>) -> Result<Vec<NativeConstantFact>> {
        self.ensure_open()?;
        Ok(self.retained_index.constant_facts(&node_ids))
    }

    #[napi]
    pub fn query_calls(
        &self,
        callee_name: String,
        global_only: Option<bool>,
        static_arguments: Option<bool>,
    ) -> Result<Vec<NativeCallFact>> {
        self.ensure_open()?;
        Ok(self.retained_index.call_facts(
            &callee_name,
            global_only.unwrap_or(false),
            static_arguments.unwrap_or(false),
        ))
    }

    #[napi]
    pub fn query_calls_batch(
        &self,
        requests: Vec<NativeCallQuery>,
    ) -> Result<Vec<Vec<NativeCallFact>>> {
        self.ensure_open()?;
        Ok(requests
            .into_iter()
            .map(|request| {
                self.retained_index.call_facts(
                    &request.callee,
                    request.global_only.unwrap_or(false),
                    request.static_arguments.unwrap_or(false),
                )
            })
            .collect())
    }

    #[napi]
    pub fn query_nodes_packed_buffer(&self, node_types: Vec<String>) -> Result<Buffer> {
        self.ensure_open()?;
        let type_ids = node_types
            .iter()
            .filter_map(|node_type| node_type_id(node_type))
            .collect::<FxHashSet<_>>();
        let node_ids = self
            .retained_index
            .node_ids_of_types(&type_ids)
            .collect::<Vec<_>>();
        Ok(self
            .retained_index
            .packed_events_buffer(&node_ids, &self.scope_parents))
    }

    #[napi]
    pub fn has_global(&self, name: String) -> Result<bool> {
        self.ensure_open()?;
        // The retained iterator knows its length without hydrating references.
        Ok(self.retained_index.global_references(&name).len() > 0)
    }

    #[napi]
    pub fn query_globals_buffer(&self, names: Vec<String>) -> Result<Buffer> {
        self.ensure_open()?;
        // One count followed by [id, start, end] triples per requested name,
        // in request order. Names already live in JS; don't copy them back or
        // allocate native objects that JS immediately copies into node views.
        let mut words = crate::protocol::routed::PackedWords::with_capacity(names.len() * 16);
        for name in names {
            let references = self.retained_index.global_references(&name);
            words.push(references.len() as u32);
            for (id, start, end) in references {
                words.extend([id, start, end]);
            }
        }
        Ok(words.into_bytes().into())
    }

    #[napi]
    pub fn binding_rename_plan(&self, name: String, scope_id: u32) -> Result<NativeRenamePlan> {
        self.ensure_open()?;
        Ok(self.retained_index.rename_plan(&name, scope_id))
    }

    #[napi]
    pub fn binding_rename_export_names(&self, start: u32) -> Result<Vec<String>> {
        self.ensure_open()?;
        Ok(self.retained_index.rename_export_names(start))
    }

    #[napi]
    pub fn global_binding_references_buffer(&self, name: String) -> Result<Buffer> {
        self.ensure_open()?;
        Ok(self.retained_index.global_binding_references_buffer(&name))
    }

    #[napi]
    pub fn query_bindings(
        &mut self,
        name: Option<String>,
        scope_id: Option<u32>,
        reads: Option<bool>,
        writes: Option<bool>,
    ) -> Result<Vec<NativeBindingFact>> {
        #[cfg(feature = "semantic_trace")]
        let _timing = crate::semantic::analysis::Timing::start("bindings");
        self.ensure_open()?;
        Ok(self.retained_index.binding_facts(
            name.as_deref(),
            scope_id,
            reads.unwrap_or(false),
            writes.unwrap_or(false),
        ))
    }

    #[napi]
    pub fn generate_extraction_private_uid(
        &mut self,
        node_id: u32,
        name: String,
    ) -> Result<String> {
        self.ensure_open()?;
        if !self.retained_index.extraction.shapes.contains_key(&node_id) {
            return Err(Error::new(
                Status::InvalidArg,
                "unknown function extraction node or undeclared extraction capability",
            ));
        }
        Ok(self.uids.generate(&name, |uid| {
            self.retained_index.contains_uid_identifier(uid)
                || self.retained_index.extraction.contains_private_name(uid)
        }))
    }
    #[napi]
    pub fn binding_rename_name_plan(
        &self,
        scope_id: u32,
        name: String,
    ) -> Result<crate::semantic::function_extraction::NativeBindingRenameNamePlan> {
        self.ensure_open()?;
        self.retained_index
            .binding_rename_name_plan(scope_id, &name)
            .ok_or_else(|| {
                Error::new(
                    Status::InvalidArg,
                    "unknown binding or undeclared extraction capability for rename-name planning",
                )
            })
    }
    #[napi]
    pub fn object_extraction_owner_plan(
        &self,
        node_id: u32,
    ) -> Result<crate::semantic::extraction_object_owner::ObjectOwnerPlan> {
        self.ensure_open()?;
        let mut plan = self
            .retained_index
            .extraction
            .objects
            .plan(node_id)
            .ok_or_else(|| {
                Error::new(
                    Status::InvalidArg,
                    "unknown object extraction owner or undeclared extraction capability",
                )
            })?;
        let ids: Vec<_> = plan
            .properties
            .iter()
            .filter_map(|property| property.function_id)
            .collect();
        plan.methods = self
            .retained_index
            .extraction_method_plans(&ids, &self.scope_parents)
            .ok_or_else(|| {
                Error::new(
                    Status::GenericFailure,
                    "missing retained object method extraction plans",
                )
            })?;
        Ok(plan)
    }
    #[napi]
    pub fn class_extraction_owner_plan(
        &self,
        node_id: u32,
    ) -> Result<crate::semantic::extraction_class_owner::ClassOwnerPlan> {
        self.ensure_open()?;
        let mut plan = self
            .retained_index
            .extraction
            .class_owners
            .plan(node_id)
            .ok_or_else(|| {
                Error::new(
                    Status::InvalidArg,
                    "unknown class extraction owner or undeclared extraction capability",
                )
            })?;
        plan.contextual_key = self
            .retained_index
            .extraction
            .contextual_keys
            .get(&node_id)
            .cloned();
        plan.home = self
            .retained_index
            .extraction
            .class_homes
            .get(&node_id)
            .cloned();
        let ids: Vec<_> = plan
            .methods
            .iter()
            .map(|method| method.function_id)
            .collect();
        plan.plans = self
            .retained_index
            .extraction_method_plans(&ids, &self.scope_parents)
            .ok_or_else(|| {
                Error::new(
                    Status::GenericFailure,
                    "missing retained class method extraction plans",
                )
            })?;
        Ok(plan)
    }

    #[napi]
    pub fn class_extraction_home_plan(
        &self,
        node_id: u32,
    ) -> Result<crate::semantic::function_extraction::NativeClassHomePlan> {
        self.ensure_open()?;
        let home = self
            .retained_index
            .extraction
            .class_homes
            .get(&node_id)
            .cloned()
            .ok_or_else(|| Error::new(Status::InvalidArg, "missing retained class home"))?;
        Ok(crate::semantic::function_extraction::NativeClassHomePlan {
            id: node_id,
            insertion: home.class_insertion,
            home,
        })
    }

    #[napi]
    pub fn function_extraction_plan(
        &self,
        node_id: u32,
    ) -> Result<crate::semantic::function_extraction::NativeFunctionExtraction> {
        self.ensure_open()?;
        self.retained_index
            .function_extraction(node_id, &self.scope_parents)
            .ok_or_else(|| {
                Error::new(
                    Status::InvalidArg,
                    "unknown function extraction node or undeclared extraction capability",
                )
            })
    }

    #[napi]
    pub fn validate_function_extraction_closure(
        &self,
        node_id: u32,
        parameter: String,
    ) -> Result<()> {
        self.ensure_open()?;
        if !self.retained_index.extraction.shapes.contains_key(&node_id) {
            return Err(Error::new(
                Status::InvalidArg,
                "unknown function extraction node",
            ));
        }
        if !crate::is_binding_identifier(parameter.clone(), Default::default())? {
            return Err(Error::new(Status::InvalidArg, "invalid closure parameter"));
        }
        if self.retained_index.contains_uid_identifier(&parameter) {
            return Err(Error::new(
                Status::InvalidArg,
                "closure parameter must be a fresh identifier",
            ));
        }
        Ok(())
    }

    #[napi]
    pub fn expression_copy_plan(
        &self,
        node_id: u32,
        substitutions: Vec<crate::semantic::retained_index::NativeExpressionCopySubstitution>,
        renames: Vec<crate::semantic::retained_index::NativeExpressionCopyRename>,
        replacements: Vec<String>,
    ) -> Result<crate::semantic::retained_index::NativeExpressionCopyPlan> {
        self.ensure_open()?;
        let source_type = crate::syntax::classification::source_type(&self.filename, &self.source)?;
        let mode = match (source_type.is_typescript(), source_type.is_jsx()) {
            (true, true) => "tsx",
            (true, false) => "ts",
            (false, true) => "jsx",
            (false, false) => "js",
        };
        for replacement in &replacements {
            crate::syntax::fragments::validate_expression(replacement, Some(mode))?;
        }
        self.retained_index.expression_copy_plan(
            &self.source,
            &self.scope_parents,
            node_id,
            substitutions,
            renames,
        )
    }

    #[napi]
    pub fn remove_declarators_plan(
        &self,
        declaration_id: u32,
        declarator_ids: Vec<u32>,
    ) -> Result<Vec<crate::semantic::declarator_editing::DeclaratorRemovalRange>> {
        self.ensure_open()?;
        self.retained_index
            .declarator_editing
            .removal_ranges(declaration_id, &declarator_ids)
    }

    #[napi]
    pub fn query_declaration_bindings(
        &self,
        declaration_id: u32,
        reads: Option<bool>,
        writes: Option<bool>,
    ) -> Result<Vec<NativeBindingFact>> {
        self.ensure_open()?;
        let kind = self
            .retained_index
            .type_id(declaration_id)
            .and_then(crate::generated::event_schema::node_type_name)
            .ok_or_else(|| Error::new(Status::InvalidArg, "unknown declaration node ID"))?;
        if matches!(
            kind,
            "Program"
                | "ExportNamedDeclaration"
                | "ExportDefaultDeclaration"
                | "ExportAllDeclaration"
                | "ImportDeclaration"
                | "FormalParameters"
        ) || !(kind.ends_with("Declaration")
            || matches!(
                kind,
                "Identifier"
                    | "Function"
                    | "Class"
                    | "VariableDeclarator"
                    | "ObjectPattern"
                    | "ArrayPattern"
                    | "BindingProperty"
                    | "BindingRestElement"
                    | "AssignmentPattern"
                    | "FormalParameter"
                    | "FormalParameterRest"
                    | "CatchParameter"
                    | "TSTypeParameter"
                    | "ImportSpecifier"
                    | "ImportDefaultSpecifier"
                    | "ImportNamespaceSpecifier"
            ))
        {
            return Err(Error::new(
                Status::InvalidArg,
                format!(
                    "{kind} cannot own a declaration bindings query; select a declaration or binding pattern"
                ),
            ));
        }
        Ok(self.retained_index.declaration_bindings(
            declaration_id,
            reads.unwrap_or(false),
            writes.unwrap_or(false),
        ))
    }

    #[napi]
    pub fn query_bindings_batch(
        &self,
        requests: Vec<NativeBindingQuery>,
    ) -> Result<Vec<NativeBindingFact>> {
        #[cfg(feature = "semantic_trace")]
        let _timing = crate::semantic::analysis::Timing::start("bindings-batch");
        self.ensure_open()?;
        Ok(requests
            .iter()
            .flat_map(|request| {
                self.retained_index.binding_facts(
                    Some(&request.name),
                    Some(request.scope_id),
                    false,
                    false,
                )
            })
            .collect())
    }

    #[napi]
    pub fn query_captures_batch(
        &mut self,
        function_ids: Vec<u32>,
        program_bindings: Option<Vec<i8>>,
    ) -> Result<Vec<NativeCaptureGroup>> {
        self.ensure_open()?;
        let program_bindings = match program_bindings {
            Some(filters) => {
                if function_ids.len() != filters.len() {
                    return Err(Error::new(
                        Status::InvalidArg,
                        "capture function IDs and Program-binding filters must have equal lengths",
                    ));
                }
                filters
                    .into_iter()
                    .map(|filter| match filter {
                        -1 => Ok(None),
                        0 => Ok(Some(false)),
                        1 => Ok(Some(true)),
                        _ => Err(Error::new(
                            Status::InvalidArg,
                            "Program-binding filters must be -1, 0, or 1",
                        )),
                    })
                    .collect::<Result<Vec<_>>>()?
            }
            None => vec![None; function_ids.len()],
        };
        Ok(self.retained_index.captures_batch(
            &function_ids,
            &program_bindings,
            &self.scope_parents,
        ))
    }

    #[napi]
    pub fn scope_parent_id(&self, scope_id: u32) -> Result<Option<u32>> {
        self.ensure_open()?;
        Ok(self
            .scope_parents
            .get(scope_id as usize)
            .copied()
            .filter(|parent| *parent != u32::MAX))
    }

    /// Bulk traversal intervals for declared control-flow capabilities.
    #[napi]
    pub fn traversal_intervals_buffer(&self) -> Result<Buffer> {
        self.ensure_open()?;
        Ok(self.retained_index.traversal_intervals_buffer())
    }

    /// The complete scope-parent table avoids one N-API call per scope-chain level.
    #[napi]
    pub fn scope_parents_buffer(&self) -> Result<Buffer> {
        self.ensure_open()?;
        let mut output = Vec::with_capacity(self.scope_parents.len() * 4);
        for &parent in &self.scope_parents {
            output.extend_from_slice(&parent.to_le_bytes());
        }
        Ok(output.into())
    }

    #[napi]
    pub fn scope_metadata_buffer(&self) -> Result<Buffer> {
        self.ensure_open()?;
        Ok(self.retained_index.scope_metadata_buffer())
    }

    /// Binding visibility ranges for local JavaScript binding resolution.
    #[napi]
    pub fn binding_index_buffer(&self) -> Result<Buffer> {
        self.ensure_open()?;
        Ok(self
            .retained_index
            .binding_index_buffer(&self.scope_parents))
    }

    /// Apply a packed edit buffer to the source this session already holds,
    /// returning rendered code and a VLQ map. The free `commitPackedBuffer`
    /// re-takes `source` by value across the boundary on every call; committing
    /// against the retained copy removes that whole-source copy-in.
    #[napi]
    pub fn commit_packed(
        &self,
        data: Buffer,
        source_map_mode: Option<String>,
    ) -> Result<NativeCommitResult> {
        self.ensure_open()?;
        commit_packed_buffer(
            &self.source,
            &self.filename,
            &data,
            source_map_mode.as_deref(),
        )
    }

    /// As [`commit_packed`], but the map stays a packed decoded layer for later
    /// chain composition (see `commitDecodedBuffer`).
    #[napi]
    pub fn commit_decoded(
        &self,
        data: Buffer,
        source_map_mode: Option<String>,
    ) -> Result<NativeDecodedCommit> {
        #[cfg(feature = "semantic_trace")]
        let _timing = crate::semantic::analysis::Timing::start("session-commit");
        self.ensure_open()?;
        commit_decoded_buffer(
            &self.source,
            &self.filename,
            &data,
            source_map_mode.as_deref(),
        )
    }

    #[napi]
    pub fn close(&mut self) {
        self.closed = true;
        self.retained_index.clear();
        self.uids = UidAllocator::default();
        self.scope_parents.clear();
        self.initial_route_manifest = None;
        self.initial_routed_buffer = None;
    }

    #[napi]
    pub fn memory_usage(&self) -> u32 {
        (self.source.len()
            + self.filename.len()
            + self.retained_index.memory_usage()
            + self.uids.memory_usage()
            + self
                .initial_route_manifest
                .as_ref()
                .map_or(0, ManifestKey::memory_usage)
            + self.initial_routed_buffer.as_ref().map_or(0, Vec::capacity))
        .min(u32::MAX as usize) as u32
    }

    fn ensure_open(&self) -> Result<()> {
        if self.closed {
            Err(Error::new(Status::GenericFailure, "session-closed"))
        } else {
            Ok(())
        }
    }
}

impl NativeIndexedSession {
    pub(super) fn from_parts(
        source: String,
        filename: String,
        initial_route_manifest: Option<ManifestKey>,
        parts: MaterializedSessionParts,
    ) -> Self {
        let MaterializedSessionParts {
            program_body_offsets,
            scope_parents,
            retained_index,
            initial_routed_buffer,
        } = parts;
        Self {
            source,
            filename,
            retained_index,
            uids: UidAllocator::default(),
            scope_parents,
            initial_route_manifest,
            initial_routed_buffer,
            program_body_offsets: Some(program_body_offsets),
            closed: false,
        }
    }
}
