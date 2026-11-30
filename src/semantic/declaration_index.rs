use super::{ABSENT_ID, RetainedIndex, node_type_name};
use rustc_hash::FxHashMap;

type Declaration = (u32, u32, u32);

/// Each identifier belongs to one connected binding-pattern tree. Subpattern
/// queries select an identity interval within that tree, without materializing
/// every identifier/ancestor pair in deeply nested destructuring.
pub(super) struct DeclarationBindingIndex {
    roots: Vec<u32>,
    owners: FxHashMap<u32, Vec<Declaration>>,
}

impl DeclarationBindingIndex {
    pub(super) fn new(index: &RetainedIndex) -> Self {
        let mut roots = index
            .type_ids
            .iter()
            .enumerate()
            .map(|(id, &kind)| {
                if matches!(
                    node_type_name(kind),
                    Some(
                        "Identifier"
                            | "VariableDeclarator"
                            | "ObjectPattern"
                            | "ArrayPattern"
                            | "BindingProperty"
                            | "BindingRestElement"
                            | "AssignmentPattern"
                    )
                ) {
                    ABSENT_ID
                } else {
                    id as u32
                }
            })
            .collect::<Vec<_>>();
        let mut trail = Vec::new();
        for id in 0..roots.len() {
            let mut current = id;
            while roots[current] == ABSENT_ID {
                trail.push(current);
                let parent = index.parent_ids[current];
                if parent == ABSENT_ID {
                    break;
                }
                current = parent as usize;
            }
            let root = if roots[current] == ABSENT_ID {
                current as u32
            } else {
                roots[current]
            };
            for node in trail.drain(..) {
                roots[node] = root;
            }
        }
        let mut owners: FxHashMap<u32, Vec<Declaration>> = FxHashMap::default();
        for (&(scope, name), binding) in &index.bindings {
            for id in index.binding_declarations(binding) {
                owners
                    .entry(roots[id as usize])
                    .or_default()
                    .push((scope, name, id));
            }
        }
        for declarations in owners.values_mut() {
            declarations.sort_unstable_by_key(|&(_, _, id)| index.subtree_range(id).start);
        }
        Self { roots, owners }
    }

    pub(super) fn select(&self, index: &RetainedIndex, node: u32) -> &[Declaration] {
        let Some(root) = self.roots.get(node as usize) else {
            return &[];
        };
        let Some(declarations) = self.owners.get(root) else {
            return &[];
        };
        let range = index.subtree_range(node);
        let start =
            declarations.partition_point(|&(_, _, id)| index.subtree_range(id).start < range.start);
        let end =
            declarations.partition_point(|&(_, _, id)| index.subtree_range(id).start < range.end);
        &declarations[start..end]
    }

    pub(super) fn memory_usage(&self) -> usize {
        self.roots.capacity() * size_of::<u32>()
            + self.owners.capacity() * size_of::<(u32, Vec<Declaration>)>()
            + self
                .owners
                .values()
                .map(|ids| ids.capacity() * size_of::<Declaration>())
                .sum::<usize>()
    }
}

#[cfg(test)]
mod tests {
    use super::super::{BindingRecord, ReferenceList};
    use super::*;
    use crate::generated::event_schema::node_type_id;
    use oxc_syntax::symbol::SymbolFlags;

    #[test]
    fn deep_patterns_store_each_declaration_once_and_select_subpatterns() {
        const COUNT: u32 = 512;
        let mut index =
            RetainedIndex::with_node_count((COUNT * 2 + 4) as usize, None, false, false);
        for (id, kind, parent) in [
            (0, "Program", None),
            (1, "VariableDeclaration", Some(0)),
            (2, "VariableDeclarator", Some(1)),
        ] {
            index.record(id, node_type_id(kind).unwrap(), 0, 1, parent, 0);
            index.record_enter(id);
        }
        for level in 0..COUNT {
            let array = level * 2 + 3;
            let binding = array + 1;
            let parent = if level == 0 { 2 } else { array - 2 };
            index.record(
                array,
                node_type_id("ArrayPattern").unwrap(),
                0,
                1,
                Some(parent),
                0,
            );
            index.record_enter(array);
            index.record(
                binding,
                node_type_id("Identifier").unwrap(),
                0,
                1,
                Some(array),
                0,
            );
            index.record_enter(binding);
            index.record_exit(binding);
            let name = index.intern_name(&format!("binding{level}"));
            index.bindings.insert(
                (0, name),
                BindingRecord {
                    flags: SymbolFlags::empty(),
                    declaration_id: binding,
                    redeclarations_id: ABSENT_ID,
                    references: ReferenceList::default(),
                },
            );
        }
        let tail = COUNT * 2 + 3;
        index.record(
            tail,
            node_type_id("Identifier").unwrap(),
            0,
            1,
            Some(tail - 2),
            0,
        );
        index.record_enter(tail);
        index.record_exit(tail);
        let name = index.intern_name("tail");
        index.bindings.insert(
            (0, name),
            BindingRecord {
                flags: SymbolFlags::empty(),
                declaration_id: tail,
                redeclarations_id: ABSENT_ID,
                references: ReferenceList::default(),
            },
        );
        for level in (0..COUNT).rev() {
            index.record_exit(level * 2 + 3);
        }
        for id in (0..3).rev() {
            index.record_exit(id);
        }
        let declarations = DeclarationBindingIndex::new(&index);
        assert_eq!(
            declarations.owners.values().map(Vec::len).sum::<usize>(),
            COUNT as usize + 1
        );
        assert_eq!(declarations.select(&index, 1).len(), COUNT as usize + 1);
        assert_eq!(
            declarations.select(&index, 3 + COUNT).len(),
            COUNT as usize / 2 + 1
        );
        assert_eq!(declarations.select(&index, tail).len(), 1);
        assert!(declarations.select(&index, 0).is_empty());
    }
}
