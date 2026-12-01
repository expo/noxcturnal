use napi::{Error, Result, Status};

pub(crate) mod commit;
mod output;
use napi_derive::napi;
use rustc_hash::{FxHashMap, FxHashSet};
use std::rc::Rc;

#[cfg(test)]
thread_local! { static COPY_OVERLAP_VISITS:std::cell::Cell<usize> = const {std::cell::Cell::new(0)}; }
#[cfg(test)]
thread_local! { static COPY_CANDIDATE_VISITS:std::cell::Cell<usize> = const {std::cell::Cell::new(0)}; }

#[napi(string_enum)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EditKind {
    Replace,
    Remove,
    AppendLeft,
    PrependLeft,
    AppendRight,
    PrependRight,
    AddSourceMapLocation,
    /// Output-section content before every body piece (wrapper openers). Later
    /// prefixes render before earlier ones, mirroring repeated `prepend` semantics.
    Prefix,
    /// Program preamble placed after the edited body's directive prologue, in
    /// first-call order. Its source offset does not control output placement.
    Prologue,
    /// Program statements placed after the final edited body statement.
    ProgramEnd,
    /// Output-section content after every body piece (wrapper closers), in call
    /// order.
    Suffix,
    /// Relocate the `start..end` source range to `destination`: the range leaves its
    /// place as a hole and its original-backed pieces render at the destination with
    /// every contained edit applied, so relocation is piece reordering rather than
    /// delete-plus-snapshot.
    Move,
}

#[napi(string_enum)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MappingPolicy {
    Sourceless,
    AnchorStart,
    AnchorBoundaries,
    Identity,
}

/// Content part in public UTF-16 coordinates, before normalization.
#[derive(Debug, Clone)]
pub enum RawContentPart {
    Text(String),
    Copy { start: u32, end: u32 },
    Snapshot { start: u32, end: u32 },
}

#[derive(Debug, Clone)]
pub struct EditCommand {
    pub kind: EditKind,
    /// Public offsets are JavaScript UTF-16 code units.
    pub start: u32,
    pub end: u32,
    pub content: Option<String>,
    /// Deferred content parts; realized at commit against the same phase's edits.
    pub parts: Vec<RawContentPart>,
    /// Relocation target for `Move` edits, in UTF-16 code units.
    pub destination: Option<u32>,
    pub mapping: Option<MappingPolicy>,
    pub order: Option<u32>,
    /// Explicit structured owner, registered from semantic node ancestry.
    pub group_parent: Option<u32>,
    /// Explicit reconstruction of an owning range inside its compound edit group.
    pub self_copy: bool,
    /// Include this local insertion when a compositional copy starts here.
    pub copy_at_start: bool,
    /// Bounds of the semantic owner, when edits only reconstruct a child role.
    pub group_range: Option<(u32, u32)>,
    pub names: Option<Vec<String>>,
}

/// One piece of an edit's content: literal text, or a deferred copy of a source
/// range that is realized at commit time with the same phase's contained edits applied.
#[derive(Debug, Clone)]
enum ContentPart {
    Text(String),
    Copy { start: usize, end: usize },
    Snapshot { start: usize, end: usize },
}

/// One piece of the output document. The piece sequence is the single internal
/// representation between commit and rendering: concatenating piece text yields the
/// output code, and every piece records where its bytes came from so mapping derives
/// from structure instead of a separate edit walk. Copies realize as sub-sequences of
/// pieces sharing the same original ranges, so their interior mappings fall out of the
/// representation.
#[derive(Debug, Clone)]
pub enum Piece {
    /// Verbatim byte range of the original source; maps as identity.
    Original { start: usize, end: usize },
    /// A bare source-map mark at `origin`, emitted in every mapping mode
    /// (`AddSourceMapLocation`).
    Mark { origin: usize },
    /// A positional mapping anchor at `origin`, optionally named: edit-level anchor
    /// policies and the anchors copies place around relocated content. Skipped in
    /// line mode, like every anchor today.
    Anchor { origin: usize, name: Option<String> },
    /// Generated text replacing the `start..end` byte range of the original source
    /// (empty for pure insertions and for glue text inside copies).
    Generated {
        text: String,
        start: usize,
        end: usize,
        mapping: MappingPolicy,
        names: Vec<String>,
    },
    /// A shared sub-sequence: one copied range's expansion, reference-counted so
    /// every copy of the same range shares one realization.
    Splice(Rc<[Piece]>),
}

/// Normalized edit in byte coordinates, already sorted: the short-lived intermediate
/// needed only while expanding deferred copies, which resolve against the whole
/// sorted edit list before pieces exist.
#[derive(Debug, Clone)]
struct Edit {
    start: usize,
    end: usize,
    content: String,
    /// Deferred content; when non-empty, copy expansion lowers it to pieces.
    parts: Vec<ContentPart>,
    self_copy: bool,
    copy_at_start: bool,
    mapping: MappingPolicy,
    mark_only: bool,
    /// The hole a `Move` leaves: renders nothing in place, consumes contained edits,
    /// and is transparent to range expansion (the moved text still exists in
    /// original coordinates).
    hole: bool,
    /// A `Move` destination: its single copy part is a relocation, which changes
    /// conflict wording and exempts it from the removed-and-copied rejection.
    moved: bool,
    /// The edit came from a `Remove` command; an exact-cover removal of a copied
    /// range is the old relocation spelling and is rejected toward `move`.
    removed: bool,
    names: Vec<String>,
    /// Public UTF-16 offsets retained for diagnostics.
    public_start: u32,
    public_end: u32,
    order: Option<u32>,
}

/// Sortable position of one command: everything ordering and overlap validation
/// need, without moving the command's content around during the sort.
struct Key {
    start: usize,
    end: usize,
    affinity: u8,
    order: u32,
    index: u32,
    public_start: u32,
    public_end: u32,
    role: KeyRole,
    sorts_as_range: bool,
}

/// A `Move` command contributes two keys: the ranged hole it leaves behind and the
/// zero-width destination its content renders at.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum KeyRole {
    Body,
    MoveHole,
    MoveDestination,
}

pub(crate) fn utf16_to_byte(source: &str, offset: u32) -> Result<usize> {
    let target = offset as usize;
    let mut utf16 = 0;
    for (byte, ch) in source.char_indices() {
        if utf16 == target {
            return Ok(byte);
        }
        utf16 += ch.len_utf16();
        if utf16 > target {
            return Err(Error::new(
                Status::InvalidArg,
                format!("UTF-16 offset {offset} splits a surrogate pair"),
            ));
        }
    }
    if utf16 == target {
        Ok(source.len())
    } else {
        Err(Error::new(
            Status::InvalidArg,
            format!("UTF-16 offset {offset} is outside the source"),
        ))
    }
}

/// Lower public edit commands into the piece sequence for `source`: resolve UTF-16
/// offsets, order by position and insertion affinity, reject overlaps, realize
/// deferred copies, and emit pieces. Identity replacements whose content equals the
/// replaced source lower directly into `Original` pieces, and adjacent original
/// ranges merge.
pub fn build(source: &str, commands: Vec<EditCommand>) -> Result<Vec<Piece>> {
    Ok(build_with_roots(source, commands, Vec::new())?.0)
}

/// Resolve output payload copies against the same immutable edit batch, without
/// treating their eventual placement as a positional edit or copying other roots.
pub(crate) fn build_with_roots(
    source: &str,
    commands: Vec<EditCommand>,
    roots: Vec<EditCommand>,
) -> Result<(Vec<Piece>, Vec<Vec<Piece>>)> {
    #[derive(Default)]
    struct EditGroup {
        count: usize,
        has_parts: bool,
        public_range: Option<(u32, u32)>,
        parent: Option<u32>,
        explicit_range: Option<(u32, u32)>,
    }
    let mut grouped_orders = FxHashMap::<u32, EditGroup>::default();
    for (index, command) in commands.iter().chain(&roots).enumerate() {
        let entry = grouped_orders
            .entry(command.order.unwrap_or(index as u32))
            .or_default();
        if entry.count == 0 {
            entry.parent = command.group_parent;
            entry.explicit_range = command.group_range;
        } else if entry.parent != command.group_parent {
            return Err(Error::new(
                Status::InvalidArg,
                "inconsistent structured group parent",
            ));
        }
        if entry.explicit_range != command.group_range {
            return Err(Error::new(
                Status::InvalidArg,
                "inconsistent structured group range",
            ));
        }
        entry.count += 1;
        entry.has_parts |= !command.parts.is_empty();
        // Output placement coordinates describe reset lifetime, not owner bounds.
        if index < commands.len() && command.start != command.end {
            let range = (
                command.start.min(command.end),
                command.start.max(command.end),
            );
            entry.public_range = Some(
                entry
                    .public_range
                    .map_or(range, |old| (old.0.min(range.0), old.1.max(range.1))),
            );
        }
    }
    for command in commands.iter().chain(&roots) {
        if command.copy_at_start
            && (command.start != command.end
                || !matches!(command.kind, EditKind::AppendLeft | EditKind::AppendRight))
        {
            return Err(Error::new(
                Status::InvalidArg,
                "copy-at-start requires a zero-length local insertion",
            ));
        }
    }
    for group in grouped_orders.values_mut() {
        if let Some((start, end)) = group.explicit_range {
            if start >= end
                || group
                    .public_range
                    .is_some_and(|(range_start, range_end)| start > range_start || range_end > end)
            {
                return Err(Error::new(
                    Status::InvalidArg,
                    "structured group range does not contain its edits",
                ));
            }
            group.public_range = Some((start, end));
        }
    }
    for (index, command) in commands
        .iter()
        .chain(&roots)
        .enumerate()
        .filter(|(_, command)| command.self_copy)
    {
        let group = &grouped_orders[&command.order.unwrap_or(index as u32)];
        let noncrossing = command.parts.iter().all(|part| match part {
            RawContentPart::Copy { start, end } => {
                start <= end
                    && ((command.start <= *start && *end <= command.end)
                        || *end <= command.start
                        || command.end <= *start)
            }
            _ => true,
        });
        if command.kind != EditKind::Replace
            || command.start >= command.end
            || group.count < 2
            || !group.has_parts
            || !noncrossing
        {
            return Err(Error::new(
                Status::InvalidArg,
                "owned reconstruction requires a compound replacement with contained source copies or disjoint external copies",
            ));
        }
    }
    let mut group_parents = FxHashMap::default();
    for (&order, group) in &grouped_orders {
        if let Some(parent) = group.parent {
            let Some(owner) = grouped_orders.get(&parent) else {
                return Err(Error::new(
                    Status::InvalidArg,
                    "unknown structured group parent",
                ));
            };
            let valid = order != parent
                && owner.count > 1
                && owner.has_parts
                && group.public_range.zip(owner.public_range).is_some_and(
                    |((start, end), (parent_start, parent_end))| {
                        parent_start <= start && end <= parent_end
                    },
                );
            if !valid {
                return Err(Error::new(
                    Status::InvalidArg,
                    "invalid structured group parent",
                ));
            }
            group_parents.insert(order, parent);
        }
    }
    // Coordinates only validate the claimed relation's editable ranges. They
    // are not node identity and can coincide for distinct semantic owners.
    let mut group_ancestry = GroupAncestry::new(group_parents)?;
    group_ancestry.compounds = grouped_orders
        .iter()
        .filter_map(|(&order, group)| (group.count > 1 && group.has_parts).then_some(order))
        .collect();
    let byte_offsets = if source.is_ascii() {
        None
    } else {
        let mut offsets = Vec::with_capacity(source.len() + 1);
        for (byte, character) in source.char_indices() {
            offsets.push(byte as u32);
            if character.len_utf16() == 2 {
                offsets.push(u32::MAX);
            }
        }
        offsets.push(source.len() as u32);
        Some(offsets)
    };
    let resolve = |offset: u32| -> Result<usize> {
        if byte_offsets.is_none() && (offset as usize) <= source.len() {
            Ok(offset as usize)
        } else {
            byte_offsets
                .as_ref()
                .and_then(|offsets| offsets.get(offset as usize))
                .filter(|offset| **offset != u32::MAX)
                .map(|offset| *offset as usize)
                .ok_or_else(|| {
                    Error::new(
                        Status::InvalidArg,
                        format!("invalid UTF-16 offset {offset}"),
                    )
                })
        }
    };
    for group in grouped_orders.values() {
        if let Some((start, end)) = group.explicit_range {
            resolve(start)?;
            resolve(end)?;
        }
    }
    let mut keys = Vec::with_capacity(commands.len());
    // Output sections: prefix and suffix content never competes with body edits in
    // affinity order — it is assembled around the body by construction.
    let mut prefix = Vec::new();
    let mut suffix = Vec::new();
    let mut has_parts = false;
    for (index, command) in commands.iter().enumerate() {
        let order = command.order.unwrap_or(index as u32);
        match command.kind {
            EditKind::Prefix => {
                prefix.push((order, index as u32));
                continue;
            }
            EditKind::Suffix => {
                suffix.push((order, index as u32));
                continue;
            }
            _ => {}
        }
        let mut start = resolve(command.start)?;
        let mut end = resolve(command.end)?;
        let (public_start, public_end) = if command.start <= command.end {
            (command.start, command.end)
        } else {
            (command.end, command.start)
        };
        if command.kind == EditKind::Move {
            let destination = command.destination.ok_or_else(|| {
                Error::new(Status::InvalidArg, "move edit is missing a destination")
            })?;
            if start > end {
                std::mem::swap(&mut start, &mut end);
            }
            let destination = resolve(destination)?;
            if destination > start && destination < end {
                return Err(Error::new(
                    Status::InvalidArg,
                    format!(
                        "move destination cannot be inside the moved range {public_start}..{public_end}"
                    ),
                ));
            }
            has_parts = true;
            keys.push(Key {
                start,
                end,
                affinity: 4,
                order,
                index: index as u32,
                public_start,
                public_end,
                role: KeyRole::MoveHole,
                sorts_as_range: true,
            });
            keys.push(Key {
                start: destination,
                end: destination,
                affinity: 2,
                order: u32::MAX - order,
                index: index as u32,
                public_start,
                public_end,
                role: KeyRole::MoveDestination,
                sorts_as_range: false,
            });
            continue;
        }
        let (affinity, reverse_order) = match command.kind {
            EditKind::AppendLeft | EditKind::Prologue => {
                end = start;
                (1, false)
            }
            EditKind::PrependLeft => {
                end = start;
                (0, true)
            }
            EditKind::AppendRight => {
                end = start;
                (3, false)
            }
            EditKind::PrependRight => {
                end = start;
                (2, true)
            }
            EditKind::AddSourceMapLocation => {
                end = start;
                (4, false)
            }
            EditKind::Remove | EditKind::Replace => (4, false),
            EditKind::Prefix | EditKind::Suffix | EditKind::Move | EditKind::ProgramEnd => {
                unreachable!("sections and moves are split off above")
            }
        };
        if start > end {
            std::mem::swap(&mut start, &mut end);
        }
        has_parts |= !command.parts.is_empty();
        keys.push(Key {
            start,
            end,
            affinity,
            order: if reverse_order {
                u32::MAX - order
            } else {
                order
            },
            index: index as u32,
            public_start,
            public_end,
            role: KeyRole::Body,
            sorts_as_range: start != end,
        });
    }
    // Attribute conflicts to the logical replacement range, including its
    // zero-width prefix runs, so diagnostics can identify both operation owners.
    for key in &mut keys {
        if key.start == key.end
            && key.affinity == 4
            && let Some(group) = grouped_orders.get(&key.order)
            && group.count > 1
            && let Some((start, end)) = group.public_range
        {
            key.public_start = start;
            key.public_end = end;
            key.sorts_as_range = true;
        }
    }
    keys.sort_unstable_by_key(|key| {
        (
            key.start,
            key.sorts_as_range,
            key.affinity,
            key.order,
            key.index,
        )
    });
    let mut previous_range: Option<(usize, usize, u32, u32, u32)> = None;
    // The moved range a `Move` hole spans is not exclusive like a replacement:
    // contained edits are legal (they apply inside the relocated content), while
    // straddlers, covering replacements, other relocations, and relocation targets
    // stay loud conflicts with both owners attributable.
    let mut current_hole: Option<&Key> = None;
    for key in &keys {
        if let Some(hole) = current_hole {
            if key.start < hole.end {
                if key.role == KeyRole::MoveHole {
                    return Err(Error::new(
                        Status::InvalidArg,
                        format!(
                            "overlapping moved ranges at {}..{} and {}..{}",
                            hole.public_start, hole.public_end, key.public_start, key.public_end
                        ),
                    ));
                }
                if key.role == KeyRole::MoveDestination {
                    return Err(Error::new(
                        Status::InvalidArg,
                        format!(
                            "move of {}..{} lands inside moved range {}..{}",
                            key.public_start, key.public_end, hole.public_start, hole.public_end
                        ),
                    ));
                }
                if key.end > hole.end {
                    return Err(Error::new(
                        Status::InvalidArg,
                        format!(
                            "moved range at {}..{} is partially overlapped by edit at {}..{}",
                            hole.public_start, hole.public_end, key.public_start, key.public_end
                        ),
                    ));
                }
                if key.start == hole.start && key.end == hole.end {
                    return Err(Error::new(
                        Status::InvalidArg,
                        format!(
                            "moved range at {}..{} conflicts with covering edit at {}..{}",
                            hole.public_start, hole.public_end, key.public_start, key.public_end
                        ),
                    ));
                }
                // Contained: the edit relocates with the moved range.
                continue;
            }
            current_hole = None;
        }
        if let Some((start, end, public_start, public_end, order)) = previous_range
            && (key.start < end || (key.start == start && key.end > key.start))
        {
            let structured_sibling = key.end <= end
                && key.order != order
                && grouped_orders
                    .get(&order)
                    .is_some_and(|group| group.count > 1 && group.has_parts);
            if structured_sibling {
                continue;
            }
            return Err(Error::new(
                Status::InvalidArg,
                format!(
                    "overlapping edits at {public_start}..{public_end} and {}..{}",
                    key.public_start, key.public_end
                ),
            ));
        }
        if key.end > key.start {
            previous_range = Some((
                key.start,
                key.end,
                key.public_start,
                key.public_end,
                key.order,
            ));
        }
        if key.role == KeyRole::MoveHole {
            current_hole = Some(key);
        }
    }
    let mut slots: Vec<Option<EditCommand>> = commands.into_iter().map(Some).collect();
    // Later prefixes render before earlier ones (repeated `prepend` wraps outward);
    // suffixes accumulate in call order.
    prefix.sort_unstable_by(|a, b| b.0.cmp(&a.0).then(a.1.cmp(&b.1)));
    suffix.sort_unstable();
    if has_parts || !roots.is_empty() {
        // Deferred copies expand against the whole sorted edit list, so this path
        // materializes it before lowering to pieces.
        let mut edits = Vec::with_capacity(keys.len());
        for key in &keys {
            if key.role == KeyRole::MoveHole {
                // The hole a move leaves: renders nothing, consumes nothing from the
                // command (the destination key carries its content and names).
                edits.push(Edit {
                    start: key.start,
                    end: key.end,
                    content: String::new(),
                    parts: Vec::new(),
                    self_copy: false,
                    copy_at_start: false,
                    mapping: MappingPolicy::Sourceless,
                    mark_only: false,
                    hole: true,
                    moved: false,
                    removed: false,
                    names: Vec::new(),
                    public_start: key.public_start,
                    public_end: key.public_end,
                    order: Some(key.order),
                });
                continue;
            }
            let slot = &mut slots[key.index as usize];
            if key.role == KeyRole::MoveDestination {
                let command = slot.as_ref().expect("unlowered command");
                let mut moved_start = resolve(command.start)?;
                let mut moved_end = resolve(command.end)?;
                if moved_start > moved_end {
                    std::mem::swap(&mut moved_start, &mut moved_end);
                }
                let (_, mapping, names, _, _) = take_command(slot);
                edits.push(Edit {
                    start: key.start,
                    end: key.end,
                    content: String::new(),
                    parts: vec![ContentPart::Copy {
                        start: moved_start,
                        end: moved_end,
                    }],
                    self_copy: false,
                    copy_at_start: false,
                    mapping,
                    mark_only: false,
                    hole: false,
                    moved: true,
                    removed: false,
                    names,
                    public_start: key.public_start,
                    public_end: key.public_end,
                    order: Some(key.order),
                });
                continue;
            }
            let parts_raw = std::mem::take(&mut slot.as_mut().expect("unlowered command").parts);
            let mut parts = Vec::with_capacity(parts_raw.len());
            for part in parts_raw {
                parts.push(match part {
                    RawContentPart::Text(text) => ContentPart::Text(text),
                    RawContentPart::Snapshot { start, end } => {
                        if start > end {
                            return Err(Error::new(
                                Status::InvalidArg,
                                "invalid snapshot source range",
                            ));
                        }
                        ContentPart::Snapshot {
                            start: resolve(start)?,
                            end: resolve(end)?,
                        }
                    }
                    RawContentPart::Copy { start, end } => ContentPart::Copy {
                        start: resolve(start)?,
                        end: resolve(end)?,
                    },
                });
            }
            let self_copy = slot.as_ref().expect("unlowered command").self_copy;
            let copy_at_start = slot.as_ref().expect("unlowered command").copy_at_start;
            let (content, mapping, names, mark_only, removed) = take_command(slot);
            edits.push(Edit {
                start: key.start,
                end: key.end,
                content,
                parts,
                self_copy,
                copy_at_start,
                mapping,
                mark_only,
                hole: false,
                moved: false,
                removed,
                names,
                public_start: key.public_start,
                public_end: key.public_end,
                order: Some(key.order),
            });
        }
        let group_ranges = grouped_orders
            .iter()
            .filter_map(|(&order, group)| group.public_range.map(|range| (order, range)))
            .map(|(order, (start, end))| Ok((order, (resolve(start)?, resolve(end)?))))
            .collect::<Result<FxHashMap<_, _>>>()?;
        let (mut expansions, roots) = expand_copies(
            source,
            &mut edits,
            roots,
            resolve,
            group_ancestry,
            group_ranges,
        )?;
        let mut pieces = Vec::with_capacity(edits.len() * 2 + 1 + prefix.len() + suffix.len());
        push_section(&mut pieces, &mut slots, &prefix, 0);
        let mut cursor = 0usize;
        let mut hole_end = 0usize;
        let mut structured_end = 0usize;
        for (index, edit) in edits.iter_mut().enumerate() {
            // Edits inside a moved-away range render inside the relocated content,
            // not in place; bare marks keep their (collapsed) in-place position.
            if edit.start < hole_end && !edit.mark_only {
                continue;
            }
            if edit.start < structured_end && !edit.mark_only {
                continue;
            }
            push_original(&mut pieces, cursor, edit.start);
            cursor = cursor.max(edit.end);
            if edit.hole {
                hole_end = edit.end;
                continue;
            }
            if edit.mark_only {
                pieces.push(Piece::Mark { origin: edit.start });
            } else if let Some(content_pieces) = expansions[index].take() {
                if matches!(
                    edit.mapping,
                    MappingPolicy::AnchorStart
                        | MappingPolicy::AnchorBoundaries
                        | MappingPolicy::Identity
                ) {
                    pieces.push(Piece::Anchor {
                        origin: edit.start,
                        name: edit.names.first().cloned(),
                    });
                }
                pieces.extend(content_pieces);
                if edit.mapping == MappingPolicy::AnchorBoundaries {
                    pieces.push(Piece::Anchor {
                        origin: edit.end,
                        name: None,
                    });
                }
            } else if edit.mapping == MappingPolicy::Identity
                && edit.names.is_empty()
                && edit.content == source[edit.start..edit.end]
            {
                push_original(&mut pieces, edit.start, edit.end);
            } else {
                pieces.push(Piece::Generated {
                    text: std::mem::take(&mut edit.content),
                    start: edit.start,
                    end: edit.end,
                    mapping: edit.mapping,
                    names: std::mem::take(&mut edit.names),
                });
            }
            if edit
                .order
                .and_then(|order| grouped_orders.get(&order))
                .is_some_and(|group| group.count > 1 && group.has_parts)
            {
                structured_end = structured_end.max(edit.end);
            }
        }
        push_original(&mut pieces, cursor, source.len());
        push_section(&mut pieces, &mut slots, &suffix, source.len());
        return Ok((pieces, roots));
    }
    let mut pieces = Vec::with_capacity(keys.len() * 2 + 1 + prefix.len() + suffix.len());
    push_section(&mut pieces, &mut slots, &prefix, 0);
    let mut cursor = 0usize;
    for key in &keys {
        push_original(&mut pieces, cursor, key.start);
        cursor = key.end;
        let (content, mapping, names, mark_only, _) = take_command(&mut slots[key.index as usize]);
        if mark_only {
            pieces.push(Piece::Mark { origin: key.start });
        } else if mapping == MappingPolicy::Identity
            && names.is_empty()
            && content == source[key.start..key.end]
        {
            push_original(&mut pieces, key.start, key.end);
        } else {
            pieces.push(Piece::Generated {
                text: content,
                start: key.start,
                end: key.end,
                mapping,
                names,
            });
        }
    }
    push_original(&mut pieces, cursor, source.len());
    push_section(&mut pieces, &mut slots, &suffix, source.len());
    Ok((pieces, Vec::new()))
}

fn take_command(
    slot: &mut Option<EditCommand>,
) -> (String, MappingPolicy, Vec<String>, bool, bool) {
    let command = slot.take().expect("each command is lowered exactly once");
    let content = if command.kind == EditKind::Remove {
        String::new()
    } else {
        command.content.unwrap_or_default()
    };
    (
        content,
        command.mapping.unwrap_or(MappingPolicy::Sourceless),
        command.names.unwrap_or_default(),
        command.kind == EditKind::AddSourceMapLocation,
        command.kind == EditKind::Remove,
    )
}

/// Emit one output section (prefix or suffix) as zero-width generated pieces
/// anchored at `at`.
fn push_section(
    pieces: &mut Vec<Piece>,
    slots: &mut [Option<EditCommand>],
    entries: &[(u32, u32)],
    at: usize,
) {
    for &(_, index) in entries {
        let (content, mapping, names, _, _) = take_command(&mut slots[index as usize]);
        pieces.push(Piece::Generated {
            text: content,
            start: at,
            end: at,
            mapping,
            names,
        });
    }
}

fn push_original(pieces: &mut Vec<Piece>, start: usize, end: usize) {
    if end <= start {
        return;
    }
    if let Some(Piece::Original { end: last_end, .. }) = pieces.last_mut()
        && *last_end == start
    {
        *last_end = end;
        return;
    }
    pieces.push(Piece::Original { start, end });
}

/// Expand deferred `Copy` content parts against the sorted edit list into piece
/// sub-sequences.
///
type CopyExpansions = Vec<Option<Vec<Piece>>>;

/// A copied range expands to its original source slices with every fully-contained
/// edit applied (zero-width insertions count only strictly inside), so inserted
/// copies reflect the same phase's edits instead of snapshotting pre-edit text.
/// Verbatim slices become `Original` pieces sharing the source range, so interior
/// mappings fall out of the representation; contained edits keep their own anchors
/// and names as `Anchor` pieces. Edits that partially overlap a copied range make
/// the copy ambiguous and fail; circular copies fail. Errors report both edits in
/// public UTF-16 offsets so callers can attribute owners.
///
/// Returns the content pieces per edit; only parts-carrying edits get `Some`.
fn expand_copies(
    source: &str,
    edits: &mut [Edit],
    roots: Vec<EditCommand>,
    resolve: impl Fn(u32) -> Result<usize>,
    groups: GroupAncestry,
    group_ranges: FxHashMap<u32, (usize, usize)>,
) -> Result<(CopyExpansions, Vec<Vec<Piece>>)> {
    let overlap_leaf_count = edits.len().max(1).next_power_of_two();
    let mut overlap_max_end = vec![0; overlap_leaf_count * 2];
    // A whole overlap-tree block can be ignored when all its ranged edits belong
    // to ancestors of the copier. Ungrouped leaves conservatively disable this
    // shortcut; non-ranged leaves do not participate in straddle conflicts.
    let mut overlap_group_bounds =
        (!groups.intervals.is_empty()).then(|| vec![(0, usize::MAX); overlap_leaf_count * 2]);
    for (index, edit) in edits.iter().enumerate() {
        if edit.end > edit.start && !edit.mark_only {
            overlap_max_end[overlap_leaf_count + index] = edit.end;
            if let Some(bounds) = &mut overlap_group_bounds {
                bounds[overlap_leaf_count + index] = edit
                    .order
                    .and_then(|order| groups.intervals.get(&order).copied())
                    .unwrap_or((usize::MAX, 0));
            }
        }
    }
    for index in (1..overlap_leaf_count).rev() {
        overlap_max_end[index] = overlap_max_end[index * 2].max(overlap_max_end[index * 2 + 1]);
        if let Some(bounds) = &mut overlap_group_bounds {
            bounds[index] = (
                bounds[index * 2].0.max(bounds[index * 2 + 1].0),
                bounds[index * 2].1.min(bounds[index * 2 + 1].1),
            );
        }
    }
    // Index of the nearest ranged edit at or before each position: after the binary
    // search skips everything left of a copied range, this is the only edit that can
    // still straddle the range's start boundary.
    const TRANSPARENT_INDEX_THRESHOLD: usize = 8;
    let transparent_count = edits
        .iter()
        .filter(|edit| edit.mark_only || edit.hole)
        .count();
    let index_transparent = transparent_count >= TRANSPARENT_INDEX_THRESHOLD;
    let mut previous_end_conflict = index_transparent.then(|| vec![usize::MAX; edits.len()]);
    let mut last_end_conflict = usize::MAX;
    for (index, edit) in edits.iter().enumerate() {
        if edit.end > edit.start && !edit.mark_only {
            last_end_conflict = index;
        }
        if let Some(previous) = &mut previous_end_conflict {
            previous[index] = last_end_conflict;
        }
    }
    let next_effective = index_transparent.then(|| {
        let mut table = vec![edits.len(); edits.len() + 1];
        let mut next = edits.len();
        for index in (0..edits.len()).rev() {
            if !edits[index].mark_only && !edits[index].hole {
                next = index;
            }
            table[index] = next;
        }
        table
    });
    // Boundary runs belonging to a ranged replacement are part of that edit,
    // unlike independent insertions at a copied range's edges.
    let mut replacement_ranges = group_ranges;
    for edit in edits.iter().filter(|edit| edit.end > edit.start) {
        if let Some(order) = edit.order {
            replacement_ranges
                .entry(order)
                .and_modify(|range| {
                    range.0 = range.0.min(edit.start);
                    range.1 = range.1.max(edit.end);
                })
                .or_insert((edit.start, edit.end));
        }
    }
    let mut expansions = vec![None; edits.len()];
    let mut expander = Expander {
        source,
        states: vec![State::Unresolved; edits.len()],
        previous_end_conflict,
        next_effective,
        replacement_ranges,
        groups,
        overlap_max_end,
        overlap_group_bounds,
        overlap_leaf_count,
        cache: FxHashMap::default(),
    };
    for index in 0..edits.len() {
        expander.resolve(edits, &mut expansions, index, None)?;
    }
    let mut root_ranges = FxHashMap::<(usize, usize, Option<u32>), Rc<[Piece]>>::default();
    let roots = roots
        .into_iter()
        .map(|root| {
            let origin = resolve(root.start)?;
            if root.parts.is_empty() {
                return Ok(vec![Piece::Generated {
                    text: root.content.unwrap_or_default(),
                    start: origin,
                    end: origin,
                    mapping: root.mapping.unwrap_or(MappingPolicy::Sourceless),
                    names: root.names.unwrap_or_default(),
                }]);
            }
            let mut pieces = Vec::new();
            let copier = (root.start, root.end, false, usize::MAX, root.order);
            for part in root.parts {
                match part {
                    RawContentPart::Text(text) => pieces.push(glue(text, origin)),
                    RawContentPart::Snapshot { start, end } => {
                        if start > end {
                            return Err(Error::new(
                                Status::InvalidArg,
                                "invalid snapshot source range",
                            ));
                        }
                        let start = resolve(start)?;
                        let end = resolve(end)?;
                        pieces.push(Piece::Anchor {
                            origin: start,
                            name: None,
                        });
                        push_original(&mut pieces, start, end);
                    }
                    RawContentPart::Copy { start, end } => {
                        let range = (resolve(start)?, resolve(end)?, root.order);
                        if let Some(cached) = root_ranges.get(&range) {
                            pieces.push(Piece::Splice(Rc::clone(cached)));
                        } else {
                            let mut sub = Vec::new();
                            expander
                                .expand_range(
                                    edits,
                                    &mut expansions,
                                    range.0,
                                    range.1,
                                    copier,
                                    &mut sub,
                                )
                                .map_err(|mut error| {
                                    error.reason = format!(
                                        "output placement order {}: {}",
                                        root.order.unwrap_or(0),
                                        error.reason
                                    );
                                    error
                                })?;
                            let shared: Rc<[Piece]> = Rc::from(sub);
                            pieces.push(Piece::Splice(Rc::clone(&shared)));
                            root_ranges.insert(range, shared);
                        }
                    }
                }
            }
            Ok(pieces)
        })
        .collect::<Result<Vec<_>>>()?;
    Ok((expansions, roots))
}

#[derive(Clone, Copy, PartialEq)]
enum State {
    Unresolved,
    Visiting,
    Done,
}

type ExpansionCacheKey = (usize, usize, Option<u32>, Option<usize>);

struct GroupAncestry {
    compounds: FxHashSet<u32>,
    intervals: FxHashMap<u32, (usize, usize)>,
}

impl GroupAncestry {
    fn new(parents: FxHashMap<u32, u32>) -> Result<Self> {
        let mut children: FxHashMap<u32, Vec<u32>> = FxHashMap::default();
        let mut nodes = FxHashSet::default();
        for (&child, &parent) in &parents {
            children.entry(parent).or_default().push(child);
            nodes.insert(child);
            nodes.insert(parent);
        }
        let mut intervals: FxHashMap<u32, (usize, usize)> = FxHashMap::default();
        let mut stack = Vec::new();
        let mut clock = 0;
        for &root in nodes.iter().filter(|root| !parents.contains_key(root)) {
            stack.push((root, false));
            while let Some((node, exiting)) = stack.pop() {
                if exiting {
                    intervals.get_mut(&node).unwrap().1 = clock;
                    continue;
                }
                intervals.insert(node, (clock, clock));
                clock += 1;
                stack.push((node, true));
                if let Some(children) = children.get(&node) {
                    stack.extend(children.iter().map(|child| (*child, false)));
                }
            }
        }
        if intervals.len() != nodes.len() {
            return Err(Error::new(
                Status::InvalidArg,
                "circular structured group ownership",
            ));
        }
        Ok(Self {
            intervals,
            compounds: FxHashSet::default(),
        })
    }

    fn contains(&self, ancestor: u32, node: u32) -> bool {
        ancestor == node
            || self
                .intervals
                .get(&ancestor)
                .zip(self.intervals.get(&node))
                .is_some_and(|(&(enter, exit), &(child, _))| enter <= child && child < exit)
    }
}

struct Expander<'a> {
    source: &'a str,
    states: Vec<State>,
    /// Nearest ranged edit that participates in end-boundary conflicts. Mark-only
    /// edits are transparent at this boundary in the legacy transaction rules.
    previous_end_conflict: Option<Vec<usize>>,
    /// Next edit that can emit a piece. Move holes and mapping-only marks are
    /// transparent inside copied ranges and must not multiply candidate work.
    next_effective: Option<Vec<usize>>,
    /// Expanded pieces per copied range, shared across identical copies.
    cache: FxHashMap<ExpansionCacheKey, Rc<[Piece]>>,
    replacement_ranges: FxHashMap<u32, (usize, usize)>,
    groups: GroupAncestry,
    overlap_max_end: Vec<usize>,
    overlap_group_bounds: Option<Vec<(usize, usize)>>,
    overlap_leaf_count: usize,
}

/// The edit whose content parts are being expanded: its public range, whether
/// the expansion is a relocation, its index, and its structured-edit group.
type Copier = (u32, u32, bool, usize, Option<u32>);

fn straddle_error(copier: Copier, edit: &Edit) -> Error {
    let what = if copier.2 { "moved" } else { "copied" };
    Error::new(
        Status::InvalidArg,
        format!(
            "{what} range in edit {}..{} partially overlaps edit {}..{}",
            copier.0, copier.1, edit.public_start, edit.public_end
        ),
    )
}

/// Glue text carries no position of its own: it renders as generated bytes without
/// marks, and the zero-width `origin` range only seeds the renderer's cursor.
fn glue(text: String, origin: usize) -> Piece {
    Piece::Generated {
        text,
        start: origin,
        end: origin,
        mapping: MappingPolicy::Sourceless,
        names: Vec::new(),
    }
}

impl Expander<'_> {
    fn resolve(
        &mut self,
        edits: &mut [Edit],
        expansions: &mut [Option<Vec<Piece>>],
        index: usize,
        copier: Option<Copier>,
    ) -> Result<()> {
        match self.states[index] {
            State::Done => return Ok(()),
            State::Visiting => {
                let (start, end) = copier
                    .map(|copier| (copier.0, copier.1))
                    .unwrap_or((edits[index].public_start, edits[index].public_end));
                return Err(Error::new(
                    Status::InvalidArg,
                    format!(
                        "circular source copy in edit {start}..{end} through edit {}..{}",
                        edits[index].public_start, edits[index].public_end
                    ),
                ));
            }
            State::Unresolved => {}
        }
        self.states[index] = State::Visiting;
        if !edits[index].parts.is_empty() {
            let parts = std::mem::take(&mut edits[index].parts);
            let copier = (
                edits[index].public_start,
                edits[index].public_end,
                edits[index].moved,
                index,
                edits[index].order,
            );
            let origin = edits[index].start;
            let mut out = Vec::new();
            for part in parts {
                match part {
                    ContentPart::Text(text) => out.push(glue(text, origin)),
                    ContentPart::Snapshot { start, end } => {
                        out.push(Piece::Anchor {
                            origin: start,
                            name: None,
                        });
                        push_original(&mut out, start, end);
                    }
                    ContentPart::Copy { start, end } => {
                        let cache_key = (
                            start,
                            end,
                            copier.4,
                            (!edits[index].self_copy
                                && edits[index].start <= end
                                && start <= edits[index].end)
                                .then_some(index),
                        );
                        if let Some(cached) = self.cache.get(&cache_key) {
                            out.push(Piece::Splice(Rc::clone(cached)));
                        } else {
                            let mut sub = Vec::new();
                            self.expand_range(edits, expansions, start, end, copier, &mut sub)?;
                            let shared: Rc<[Piece]> = Rc::from(sub);
                            out.push(Piece::Splice(Rc::clone(&shared)));
                            self.cache.insert(cache_key, shared);
                        }
                    }
                }
            }
            expansions[index] = Some(out);
        }
        self.states[index] = State::Done;
        Ok(())
    }

    fn expand_range(
        &mut self,
        edits: &mut [Edit],
        expansions: &mut [Option<Vec<Piece>>],
        start: usize,
        end: usize,
        copier: Copier,
        out: &mut Vec<Piece>,
    ) -> Result<()> {
        // Edits are sorted by start, so the first candidate is a binary search away.
        let first = edits.partition_point(|edit| edit.start < start);
        if let Some(index) =
            self.prefix_straddler(edits, 1, 0..self.overlap_leaf_count, (first, start, copier))
        {
            return Err(straddle_error(copier, &edits[index]));
        }
        if let Some(previous_end_conflict) = &self.previous_end_conflict {
            let before_end = edits.partition_point(|edit| edit.start < end);
            if let Some(index) = before_end
                .checked_sub(1)
                .map(|index| previous_end_conflict[index])
                .filter(|index| *index != usize::MAX)
                && edits[index].end > end
                && !self.excludes(copier, index, &edits[index])
            {
                return Err(straddle_error(copier, &edits[index]));
            }
        }
        let mut cursor = start;
        let mut consumed_group_end = start;
        let mut consumed_group_jump: Option<(usize, Option<usize>)> = None;
        let mut index = self
            .next_effective
            .as_ref()
            .map_or(first, |next| next[first]);
        while index < edits.len() {
            #[cfg(test)]
            COPY_CANDIDATE_VISITS.with(|count| count.set(count.get() + 1));
            let (edit_start, edit_end, mark_only) =
                (edits[index].start, edits[index].end, edits[index].mark_only);
            if edit_start >= end {
                break;
            }
            if self.excludes(copier, index, &edits[index]) {
                index = self.next_candidate(index);
                continue;
            }
            if mark_only {
                index = self.next_candidate(index);
                continue;
            }
            if edit_start < consumed_group_end && edit_end <= consumed_group_end {
                // A consumed owning replacement already contains its descendants.
                // Skip their complete block only when no unexcluded range crosses
                // its end. Otherwise retain the ordinary scan and conflict checks.
                if consumed_group_jump.is_none_or(|(end, _)| end != consumed_group_end) {
                    let boundary = edits.partition_point(|edit| edit.start < consumed_group_end);
                    let jump = self
                        .prefix_straddler(
                            edits,
                            1,
                            0..self.overlap_leaf_count,
                            (boundary, consumed_group_end, copier),
                        )
                        .is_none()
                        .then(|| {
                            self.next_effective
                                .as_ref()
                                .map_or(boundary, |next| next[boundary])
                        });
                    consumed_group_jump = Some((consumed_group_end, jump));
                }
                index = consumed_group_jump
                    .unwrap()
                    .1
                    .unwrap_or_else(|| self.next_candidate(index));
                continue;
            }
            let contained = if edit_end > edit_start {
                edit_end <= end
            } else {
                (edit_start > start && edit_start < end)
                    || (edit_start == start
                        && (edits[index].copy_at_start
                            || edits[index]
                                .order
                                .and_then(|order| self.replacement_ranges.get(&order))
                                .is_some_and(|&(group_start, group_end)| {
                                    group_start >= start && group_end <= end
                                })))
            };
            if !contained {
                if edit_end > edit_start {
                    return Err(straddle_error(copier, &edits[index]));
                }
                index = self.next_candidate(index);
                continue;
            }
            if edits[index].hole {
                // A moved-away range is transparent to expansion: the text still
                // exists in original coordinates, and a move destination renders its
                // own range through exactly this transparency.
                index = self.next_candidate(index);
                continue;
            }
            if edits[index].removed && edit_start == start && edit_end == end {
                return Err(Error::new(
                    Status::InvalidArg,
                    format!(
                        "edit at {}..{} copies removed range {}..{}; use editor.move to relocate",
                        copier.0, copier.1, edits[index].public_start, edits[index].public_end
                    ),
                ));
            }
            self.resolve(edits, expansions, index, Some(copier))?;
            if edit_start > cursor {
                out.push(Piece::Anchor {
                    origin: cursor,
                    name: None,
                });
                out.push(Piece::Original {
                    start: cursor,
                    end: edit_start,
                });
            }
            let inner = &edits[index];
            if inner
                .order
                .is_some_and(|order| self.groups.compounds.contains(&order))
            {
                consumed_group_end = consumed_group_end.max(edit_end);
            }
            match inner.mapping {
                MappingPolicy::Identity
                    if expansions[index].is_none()
                        && inner.content == self.source[edit_start..edit_end] =>
                {
                    out.push(Piece::Anchor {
                        origin: edit_start,
                        name: None,
                    });
                    out.push(Piece::Original {
                        start: edit_start,
                        end: edit_end,
                    });
                }
                MappingPolicy::AnchorStart
                | MappingPolicy::AnchorBoundaries
                | MappingPolicy::Identity => {
                    out.push(Piece::Anchor {
                        origin: edit_start,
                        name: inner.names.first().cloned(),
                    });
                    match &expansions[index] {
                        Some(content_pieces) => out.extend(content_pieces.iter().cloned()),
                        None => out.push(glue(inner.content.clone(), edit_start)),
                    }
                    if inner.mapping == MappingPolicy::AnchorBoundaries {
                        out.push(Piece::Anchor {
                            origin: edit_end,
                            name: None,
                        });
                    }
                }
                MappingPolicy::Sourceless => match &expansions[index] {
                    Some(content_pieces) => out.extend(content_pieces.iter().cloned()),
                    None => out.push(glue(inner.content.clone(), edit_start)),
                },
            }
            cursor = edit_end.max(cursor);
            index = self.next_candidate(index);
        }
        if end > cursor {
            out.push(Piece::Anchor {
                origin: cursor,
                name: None,
            });
            out.push(Piece::Original { start: cursor, end });
        }
        Ok(())
    }

    #[inline]
    fn prefix_straddler(
        &self,
        edits: &[Edit],
        node: usize,
        range: std::ops::Range<usize>,
        query: (usize, usize, Copier),
    ) -> Option<usize> {
        #[cfg(test)]
        COPY_OVERLAP_VISITS.with(|count| count.set(count.get() + 1));
        if range.start >= query.0 || self.overlap_max_end[node] <= query.1 {
            return None;
        }
        // The copier itself is excluded only for explicit owned reconstruction.
        // Do not let its group ancestry hide a normal circular source copy.
        if !(range.contains(&query.2.3) && !edits[query.2.3].self_copy)
            && let Some(bounds) = &self.overlap_group_bounds
            && let Some(&(owner_enter, _)) = query
                .2
                .4
                .and_then(|owner| self.groups.intervals.get(&owner))
            && bounds[node].0 <= owner_enter
            && owner_enter < bounds[node].1
        {
            return None;
        }
        if range.end - range.start == 1 {
            return (!self.excludes(query.2, range.start, &edits[range.start]))
                .then_some(range.start);
        }
        let middle = (range.start + range.end) / 2;
        self.prefix_straddler(edits, node * 2 + 1, middle..range.end, query)
            .or_else(|| self.prefix_straddler(edits, node * 2, range.start..middle, query))
    }

    #[inline]
    fn excludes(&self, copier: Copier, index: usize, edit: &Edit) -> bool {
        if index == copier.3 {
            return edit.self_copy;
        }
        edit.order
            .zip(copier.4)
            .is_some_and(|(ancestor, owner)| self.groups.contains(ancestor, owner))
    }

    #[inline]
    fn next_candidate(&self, index: usize) -> usize {
        self.next_effective
            .as_ref()
            .map_or(index + 1, |next| next[index + 1])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn snapshots_in_body_and_output_roots_ignore_edits_and_keep_original_anchors() {
        let mut body = command(EditKind::Replace, 0, 1, "", 0);
        body.parts = vec![RawContentPart::Snapshot { start: 2, end: 3 }];
        let mut root = command(EditKind::ProgramEnd, 0, 3, "", 2);
        root.parts = vec![RawContentPart::Snapshot { start: 0, end: 3 }];
        let (body, roots) = build_with_roots(
            "abc",
            vec![body, command(EditKind::Replace, 2, 3, "C", 1)],
            vec![root],
        )
        .unwrap();
        assert_eq!(crate::sourcemap::render_code("abc", &body), "cbC");
        assert_eq!(crate::sourcemap::render_code("abc", &roots[0]), "abc");
        assert!(matches!(roots[0][0], Piece::Anchor { origin: 0, .. }));
        assert!(matches!(roots[0][1], Piece::Original { start: 0, end: 3 }));
    }

    #[test]
    fn output_root_snapshots_validate_ranges_and_utf16_boundaries() {
        for (start, end) in [(2, 1), (0, 9), (1, 2)] {
            let mut root = command(EditKind::ProgramEnd, 0, 3, "", 0);
            root.parts = vec![RawContentPart::Snapshot { start, end }];
            assert!(build_with_roots("😀x", vec![], vec![root]).is_err());
        }
    }

    #[test]
    fn deep_group_ancestry_is_indexed_once_and_cycles_are_rejected() {
        let parents = (1..10_000).map(|id| (id, id - 1)).collect();
        let groups = GroupAncestry::new(parents).unwrap();
        assert_eq!(groups.intervals.len(), 10_000);
        assert!(groups.contains(0, 9_999));
        assert!(groups.contains(5_000, 9_999));
        assert!(!groups.contains(9_999, 5_000));
        assert!(GroupAncestry::new([(1, 2), (2, 1), (3, 2)].into_iter().collect()).is_err());
        let siblings = GroupAncestry::new([(1, 0), (2, 0)].into_iter().collect()).unwrap();
        assert!(!siblings.contains(1, 2));
    }

    fn command(kind: EditKind, start: u32, end: u32, content: &str, order: u32) -> EditCommand {
        EditCommand {
            kind,
            start,
            end,
            content: Some(content.into()),
            parts: Vec::new(),
            destination: None,
            mapping: None,
            order: Some(order),
            group_parent: None,
            group_range: None,
            self_copy: false,
            copy_at_start: false,
            names: None,
        }
    }

    fn generated_texts(pieces: &[Piece]) -> Vec<&str> {
        pieces
            .iter()
            .filter_map(|piece| match piece {
                Piece::Generated { text, .. } => Some(text.as_str()),
                _ => None,
            })
            .collect()
    }

    #[test]
    fn owned_reconstruction_composes_contained_edits_and_repeated_copies() {
        let mut owner = command(EditKind::Replace, 0, 4, "", 0);
        owner.self_copy = true;
        owner.parts = vec![
            RawContentPart::Text("(".into()),
            RawContentPart::Copy { start: 1, end: 3 },
            RawContentPart::Text(",".into()),
            RawContentPart::Copy { start: 1, end: 3 },
            RawContentPart::Text(")".into()),
        ];
        let pieces = build(
            "abcd",
            vec![
                command(EditKind::Prologue, 0, 0, "init;", 0),
                owner,
                command(EditKind::Replace, 2, 3, "C", 1),
            ],
        )
        .unwrap();
        assert_eq!(
            crate::sourcemap::render_code("abcd", &pieces),
            "init;(bC,bC)"
        );
    }

    #[test]
    fn owned_reconstruction_composes_disjoint_external_copies() {
        let mut owner = command(EditKind::Replace, 0, 2, "", 0);
        owner.self_copy = true;
        owner.parts = vec![
            RawContentPart::Copy { start: 0, end: 1 },
            RawContentPart::Text(":".into()),
            RawContentPart::Copy { start: 3, end: 4 },
        ];
        let pieces = build(
            "abcd",
            vec![
                command(EditKind::Prologue, 0, 0, "init;", 0),
                owner,
                command(EditKind::Replace, 3, 4, "D", 1),
            ],
        )
        .unwrap();
        assert_eq!(crate::sourcemap::render_code("abcd", &pieces), "init;a:DcD");
    }

    #[test]
    fn owned_reconstruction_requires_compound_group_and_contained_copies() {
        let mut owner = command(EditKind::Replace, 0, 2, "", 0);
        owner.self_copy = true;
        owner.parts = vec![RawContentPart::Copy { start: 0, end: 1 }];
        assert!(
            build("abcd", vec![owner.clone()])
                .unwrap_err()
                .reason
                .contains("compound replacement")
        );
        owner.parts = vec![RawContentPart::Copy { start: 1, end: 3 }];
        assert!(
            build(
                "abcd",
                vec![command(EditKind::Prologue, 0, 0, "init;", 0), owner]
            )
            .unwrap_err()
            .reason
            .contains("contained source copies")
        );
    }

    #[test]
    fn owned_reconstruction_preserves_unrelated_partial_overlap_errors() {
        let mut owner = command(EditKind::Replace, 0, 4, "", 0);
        owner.self_copy = true;
        owner.parts = vec![RawContentPart::Copy { start: 1, end: 3 }];
        let error = build(
            "abcd",
            vec![
                command(EditKind::Prologue, 0, 0, "init;", 0),
                owner,
                command(EditKind::Replace, 2, 4, "X", 1),
            ],
        )
        .unwrap_err();
        assert!(error.reason.contains("partially overlaps"));
    }

    #[test]
    fn insertion_copy_cache_cannot_authorize_an_ordinary_self_copy() {
        let mut insertion = command(EditKind::AppendLeft, 0, 0, "", 0);
        insertion.parts = vec![RawContentPart::Copy { start: 0, end: 1 }];
        let mut owner = command(EditKind::Replace, 0, 2, "", 0);
        owner.parts = vec![RawContentPart::Copy { start: 0, end: 1 }];
        assert!(build("ab", vec![insertion, owner]).is_err());
    }

    #[test]
    fn semantic_owner_bounds_can_extend_beyond_the_reconstructed_child_role() {
        let mut owner = command(EditKind::Replace, 0, 1, "", 0);
        owner.self_copy = true;
        owner.parts = vec![RawContentPart::Copy { start: 0, end: 1 }];
        let mut owner_insertion = command(EditKind::Prologue, 0, 0, "init;", 0);
        owner.group_range = Some((0, 6));
        owner_insertion.group_range = Some((0, 6));
        let mut child = command(EditKind::Replace, 3, 5, "X", 1);
        child.group_parent = Some(0);
        let mut child_insertion = command(EditKind::Prologue, 0, 0, "", 1);
        child_insertion.group_parent = Some(0);
        child_insertion.parts = vec![RawContentPart::Copy { start: 3, end: 5 }];
        let commands = vec![owner_insertion, owner, child_insertion, child];
        assert!(build("abcdef", commands.clone()).is_ok());
        let inferred = commands
            .into_iter()
            .map(|mut command| {
                command.group_range = None;
                command
            })
            .collect();
        assert!(
            build("abcdef", inferred)
                .unwrap_err()
                .reason
                .contains("invalid structured group parent")
        );
    }

    #[test]
    fn semantic_owner_bounds_reject_inconsistent_outside_and_invalid_coordinates() {
        let mut owner = command(EditKind::Replace, 0, 2, "x", 0);
        let mut insertion = command(EditKind::AppendLeft, 0, 0, "", 0);
        owner.group_range = Some((0, 2));
        assert!(
            build("abcd", vec![owner.clone(), insertion.clone()])
                .unwrap_err()
                .reason
                .contains("inconsistent structured group range")
        );
        owner.group_range = Some((0, 1));
        insertion.group_range = Some((0, 1));
        assert!(
            build("abcd", vec![owner, insertion])
                .unwrap_err()
                .reason
                .contains("does not contain")
        );
        let mut invalid = command(EditKind::Replace, 2, 3, "x", 0);
        invalid.group_range = Some((1, 3));
        assert!(
            build("😀x", vec![invalid])
                .unwrap_err()
                .reason
                .contains("UTF-16 offset")
        );
    }

    #[test]
    fn local_copy_start_insertion_composes_late_class_initialization() {
        for late in [false, true] {
            let mut owner = command(EditKind::Replace, 0, 3, "", 0);
            owner.self_copy = true;
            owner.parts = vec![
                RawContentPart::Copy { start: 0, end: 1 },
                RawContentPart::Copy { start: 1, end: 3 },
            ];
            let mut initialization = command(EditKind::AppendLeft, 1, 1, "INIT;", 1);
            initialization.copy_at_start = true;
            initialization.group_parent = Some(0);
            initialization.group_range = Some((0, 3));
            let mut commands = vec![command(EditKind::Prologue, 0, 0, "hoist;", 0), owner];
            if late {
                commands.push(initialization);
            } else {
                commands.insert(0, initialization);
            }
            let pieces = build("{m}", commands).unwrap();
            assert_eq!(
                crate::sourcemap::render_code("{m}", &pieces),
                "hoist;{INIT;m}"
            );
        }
    }

    #[test]
    fn local_copy_start_insertion_occurs_once_across_adjacent_fragments() {
        let mut insertion = command(EditKind::AppendRight, 1, 1, "I", 0);
        insertion.copy_at_start = true;
        let mut copy = command(EditKind::AppendLeft, 2, 2, "", 1);
        copy.parts = vec![
            RawContentPart::Text("|".into()),
            RawContentPart::Copy { start: 0, end: 1 },
            RawContentPart::Copy { start: 1, end: 2 },
        ];
        let pieces = build("ab", vec![copy, insertion]).unwrap();
        assert_eq!(crate::sourcemap::render_code("ab", &pieces), "aIb|aIb");
    }

    #[test]
    fn unflagged_global_prologue_is_not_copied_at_source_start() {
        let mut copy = command(EditKind::AppendLeft, 2, 2, "", 1);
        copy.parts = vec![
            RawContentPart::Text("|".into()),
            RawContentPart::Copy { start: 0, end: 2 },
        ];
        let pieces = build(
            "ab",
            vec![command(EditKind::Prologue, 0, 0, "GLOBAL;", 0), copy],
        )
        .unwrap();
        assert_eq!(crate::sourcemap::render_code("ab", &pieces), "GLOBAL;ab|ab");
    }

    #[test]
    fn copy_start_affinity_rejects_nonlocal_ranges_and_preserves_cycles() {
        for (kind, start, end) in [
            (EditKind::Replace, 0, 0),
            (EditKind::AppendLeft, 0, 1),
            (EditKind::Prologue, 0, 0),
        ] {
            let mut invalid = command(kind, start, end, "x", 0);
            invalid.copy_at_start = true;
            assert!(
                build("ab", vec![invalid])
                    .unwrap_err()
                    .reason
                    .contains("zero-length local insertion")
            );
        }
        let mut circular = command(EditKind::AppendLeft, 0, 0, "", 0);
        circular.copy_at_start = true;
        circular.parts = vec![RawContentPart::Copy { start: 0, end: 1 }];
        assert!(
            build("a", vec![circular])
                .unwrap_err()
                .reason
                .contains("circular source copy")
        );
    }

    #[test]
    fn sibling_cache_cannot_hide_a_local_boundary_insertion_cycle() {
        let mut sibling = command(EditKind::AppendLeft, 0, 0, "", 0);
        sibling.parts = vec![RawContentPart::Copy { start: 0, end: 2 }];
        let mut circular = sibling.clone();
        circular.copy_at_start = true;
        assert!(
            build("ab", vec![sibling, circular])
                .unwrap_err()
                .reason
                .contains("circular source copy")
        );
    }

    #[test]
    fn rejects_overlaps() {
        let result = build(
            "abcdef",
            vec![
                command(EditKind::Replace, 1, 4, "x", 0),
                command(EditKind::Remove, 3, 5, "", 1),
            ],
        );
        assert!(result.is_err());
    }

    #[test]
    fn nested_group_copy_cache_keeps_ownership_context() {
        for (outer_order, inner_order) in [(0, 1), (1, 0)] {
            let mut outer_copy = command(EditKind::Prologue, 0, 0, "", outer_order);
            outer_copy.content = None;
            outer_copy.parts = vec![
                RawContentPart::Text("outer(".into()),
                RawContentPart::Copy { start: 1, end: 2 },
                RawContentPart::Text(")".into()),
            ];
            let outer_replace = command(EditKind::Replace, 0, 3, "O", outer_order);
            let mut inner_copy = command(EditKind::Prologue, 0, 0, "", inner_order);
            inner_copy.content = None;
            inner_copy.group_parent = Some(outer_order);
            inner_copy.parts = vec![
                RawContentPart::Text("inner(".into()),
                RawContentPart::Copy { start: 1, end: 2 },
                RawContentPart::Text(")".into()),
            ];
            let mut inner_replace = command(EditKind::Replace, 1, 2, "Y", inner_order);
            inner_replace.group_parent = Some(outer_order);
            let pieces = build(
                "abc",
                vec![outer_copy, outer_replace, inner_copy, inner_replace],
            )
            .unwrap();
            let (code, _, _) = crate::sourcemap::render("abc", &pieces, "nested.js");
            assert_eq!(
                code,
                if outer_order == 0 {
                    "outer(Y)inner(b)O"
                } else {
                    "inner(b)outer(Y)O"
                }
            );
        }
    }

    #[test]
    fn independent_copies_query_only_bounded_overlap_tree_nodes() {
        const COUNT: usize = 1024;
        let source = "x".repeat(COUNT * 4);
        let mut commands = Vec::with_capacity(COUNT * 2);
        for index in 0..COUNT {
            commands.push(command(
                EditKind::Replace,
                (index * 4) as u32,
                (index * 4 + 1) as u32,
                "y",
                (index * 2) as u32,
            ));
            let mut copy = command(EditKind::Prologue, 0, 0, "", (index * 2 + 1) as u32);
            copy.content = None;
            copy.parts = vec![RawContentPart::Copy {
                start: (index * 4 + 2) as u32,
                end: (index * 4 + 3) as u32,
            }];
            commands.push(copy);
        }
        COPY_OVERLAP_VISITS.with(|count| count.set(0));
        let pieces = build(&source, commands).unwrap();
        let (output, _, _) = crate::sourcemap::render(&source, &pieces, "scaling.js");
        assert_eq!(output, "x".repeat(COUNT) + &"yxxx".repeat(COUNT));
        let visits = COPY_OVERLAP_VISITS.with(std::cell::Cell::get);
        assert!(
            visits < COUNT * 64,
            "{visits} overlap-tree nodes for {COUNT} independent copies"
        );
    }

    #[test]
    fn nested_owned_copies_prune_excluded_ancestor_blocks() {
        for count in [64usize, 128, 256] {
            let source = "x".repeat(count * 2 + 2);
            let mut commands = Vec::with_capacity(count * 2);
            for index in 0..count {
                let order = index as u32;
                let mut replacement = command(
                    EditKind::Replace,
                    index as u32,
                    (source.len() - index) as u32,
                    "r",
                    order,
                );
                let mut copy = command(EditKind::Prologue, 0, 0, "", order);
                copy.content = None;
                copy.parts = vec![RawContentPart::Copy {
                    start: (index + 1) as u32,
                    end: (source.len() - index - 1) as u32,
                }];
                if index > 0 {
                    replacement.group_parent = Some(order - 1);
                    copy.group_parent = Some(order - 1);
                }
                commands.extend([replacement, copy]);
            }
            COPY_OVERLAP_VISITS.with(|value| value.set(0));
            COPY_CANDIDATE_VISITS.with(|value| value.set(0));
            let pieces = build(&source, commands).unwrap();
            let output = crate::sourcemap::render_code(&source, &pieces);
            assert_eq!(output, "r".repeat(count - 1) + "xxr");
            let visits = COPY_OVERLAP_VISITS.with(std::cell::Cell::get);
            let candidates = COPY_CANDIDATE_VISITS.with(std::cell::Cell::get);
            assert!(
                candidates <= count * 2,
                "{candidates} candidates for {count} nested copies"
            );
            assert!(
                visits <= count * (count.ilog2() as usize * 4 + 4),
                "{visits} overlap-tree visits for {count} nested copies"
            );
        }
    }

    #[test]
    fn ancestor_block_pruning_keeps_self_and_foreign_straddle_errors() {
        let mut ordinary = command(EditKind::Replace, 0, 6, "", 0);
        ordinary.parts = vec![RawContentPart::Copy { start: 1, end: 5 }];
        let mut child = command(EditKind::Replace, 2, 4, "child", 1);
        child.group_parent = Some(0);
        let error = build(
            "abcdef",
            vec![
                ordinary,
                command(EditKind::Prologue, 0, 0, "init;", 0),
                child,
            ],
        )
        .unwrap_err();
        assert!(error.reason.contains("partially overlaps"));
        for related in [false, true] {
            let mut owner = command(EditKind::Replace, 0, 6, "", 0);
            owner.self_copy = true;
            owner.parts = vec![RawContentPart::Copy { start: 2, end: 4 }];
            let mut child = command(EditKind::Replace, 4, 5, "child", 1);
            child.group_parent = Some(0);
            let mut foreign = command(EditKind::Replace, 1, 3, "foreign", 2);
            if related {
                foreign.group_parent = Some(0);
            }
            let error = build(
                "abcdef",
                vec![
                    owner,
                    command(EditKind::Prologue, 0, 0, "init;", 0),
                    child,
                    foreign,
                ],
            )
            .unwrap_err();
            assert!(error.reason.contains("partially overlaps"));
        }
    }

    #[test]
    fn consumed_descendant_jump_preserves_later_unrelated_straddlers() {
        let mut parent = command(EditKind::Replace, 0, 8, "parent", 0);
        let mut parent_copy = command(EditKind::Prologue, 0, 0, "", 0);
        parent_copy.parts = vec![RawContentPart::Copy { start: 1, end: 7 }];
        let mut child = command(EditKind::Replace, 1, 5, "child", 1);
        child.group_parent = Some(0);
        let mut descendant = command(EditKind::Replace, 2, 3, "inner", 2);
        descendant.group_parent = Some(1);
        let mut child_anchor = command(EditKind::Prologue, 0, 0, "", 1);
        child_anchor.group_parent = Some(0);
        child_anchor.parts = vec![RawContentPart::Text("child;".into())];
        // This starts inside the consumed child but crosses its end. Looking
        // only at starts would silently swallow an independent conflicting edit.
        let foreign = command(EditKind::Replace, 3, 8, "foreign", 3);
        parent.parts = vec![RawContentPart::Text("parent".into())];
        let error = build(
            "abcdefgh",
            vec![
                parent,
                parent_copy,
                child,
                child_anchor,
                descendant,
                foreign,
            ],
        )
        .unwrap_err();
        assert!(error.reason.contains("overlap"));
    }

    #[test]
    fn rejects_unknown_and_circular_structured_owners() {
        let mut unknown = command(EditKind::Replace, 0, 1, "x", 0);
        unknown.group_parent = Some(99);
        assert!(
            build("abc", vec![unknown])
                .unwrap_err()
                .reason
                .contains("unknown structured")
        );
        let mut commands = Vec::new();
        for (order, parent) in [(0, 1), (1, 0)] {
            let mut copy = command(EditKind::Prologue, 0, 0, "", order);
            copy.content = None;
            copy.parts = vec![RawContentPart::Copy { start: 1, end: 2 }];
            copy.group_parent = Some(parent);
            let mut replace = command(EditKind::Replace, 0, 3, "x", order);
            replace.group_parent = Some(parent);
            commands.extend([copy, replace]);
        }
        assert!(
            build("abc", commands)
                .unwrap_err()
                .reason
                .contains("circular structured")
        );
    }

    #[test]
    fn orders_all_insert_affinities() {
        let pieces = build(
            "x",
            vec![
                command(EditKind::AppendRight, 0, 0, "AR", 3),
                command(EditKind::PrependRight, 0, 0, "PR", 2),
                command(EditKind::AppendLeft, 0, 0, "AL", 1),
                command(EditKind::PrependLeft, 0, 0, "PL", 0),
            ],
        )
        .unwrap();
        assert_eq!(generated_texts(&pieces), ["PL", "AL", "PR", "AR"]);
    }

    #[test]
    fn lowers_identity_replacements_and_merges_original_ranges() {
        let source = "const value = 1;";
        let pieces = build(
            source,
            vec![EditCommand {
                kind: EditKind::Replace,
                start: 6,
                end: 11,
                content: Some("value".into()),
                parts: Vec::new(),
                destination: None,
                mapping: Some(MappingPolicy::Identity),
                order: Some(0),
                group_parent: None,
                group_range: None,
                self_copy: false,
                copy_at_start: false,
                names: None,
            }],
        )
        .unwrap();
        assert!(matches!(
            pieces.as_slice(),
            [Piece::Original { start: 0, end }] if *end == source.len()
        ));
    }

    #[test]
    fn rejects_offsets_inside_surrogate_pairs() {
        assert!(utf16_to_byte("😀", 1).is_err());
        assert_eq!(utf16_to_byte("😀", 2).unwrap(), 4);
    }

    #[test]
    fn output_roots_preserve_compound_ownership() {
        let mut root = command(EditKind::Prologue, 0, 0, "", 7);
        root.parts = vec![RawContentPart::Copy { start: 0, end: 3 }];
        let mut independent = root.clone();
        independent.order = Some(9);
        let replacement = command(EditKind::Replace, 0, 3, "replacement", 7);
        let child = command(EditKind::Replace, 1, 2, "B", 8);
        let (body, roots) =
            build_with_roots("abc", vec![replacement, child], vec![root, independent]).unwrap();
        assert_eq!(crate::sourcemap::render_code("abc", &body), "replacement");
        assert_eq!(crate::sourcemap::render_code("abc", &roots[0]), "aBc");
        assert_eq!(
            crate::sourcemap::render_code("abc", &roots[1]),
            "replacement"
        );
    }

    #[test]
    fn program_end_root_counts_as_self_copy_companion() {
        let mut root = command(EditKind::ProgramEnd, 0, 0, "", 7);
        root.parts = vec![RawContentPart::Copy { start: 0, end: 3 }];
        let mut replacement = command(EditKind::Replace, 0, 3, "", 7);
        replacement.self_copy = true;
        replacement.parts = vec![RawContentPart::Copy { start: 0, end: 3 }];
        let child = command(EditKind::Replace, 1, 2, "B", 8);
        let (body, roots) = build_with_roots("abc", vec![replacement, child], vec![root]).unwrap();
        assert_eq!(crate::sourcemap::render_code("abc", &body), "aBc");
        assert_eq!(crate::sourcemap::render_code("abc", &roots[0]), "aBc");
    }

    #[test]
    fn output_root_reset_bounds_do_not_define_semantic_owner_range() {
        let mut root = command(EditKind::Prologue, 0, 5, "", 7);
        root.group_range = Some((1, 4));
        root.parts = vec![RawContentPart::Copy { start: 1, end: 4 }];
        let mut replacement = command(EditKind::Replace, 1, 4, "replacement", 7);
        replacement.group_range = Some((1, 4));
        let (body, roots) = build_with_roots(" abc ", vec![replacement], vec![root]).unwrap();
        assert_eq!(
            crate::sourcemap::render_code(" abc ", &body),
            " replacement "
        );
        assert_eq!(crate::sourcemap::render_code(" abc ", &roots[0]), "abc");
    }

    fn move_command(start: u32, end: u32, destination: u32) -> EditCommand {
        EditCommand {
            kind: EditKind::Move,
            start,
            end,
            content: None,
            parts: Vec::new(),
            destination: Some(destination),
            mapping: None,
            order: Some(0),
            group_parent: None,
            group_range: None,
            self_copy: false,
            copy_at_start: false,
            names: None,
        }
    }

    #[test]
    fn relocates_a_range_with_contained_edits() {
        let source = "const a = 1;\nconst b = 2;\n";
        let pieces = build(
            source,
            vec![
                move_command(0, 13, 26),
                command(EditKind::Replace, 6, 7, "renamed", 1),
            ],
        )
        .unwrap();
        assert_eq!(
            crate::sourcemap::render_code(source, &pieces),
            "const b = 2;\nconst renamed = 1;\n"
        );
    }

    #[test]
    fn rejects_overlapping_moved_ranges() {
        let error = build(
            "const a = 1;\nconst b = 2;\n",
            vec![move_command(0, 13, 26), move_command(6, 20, 26)],
        )
        .unwrap_err();
        assert!(
            error.reason.contains("overlapping moved ranges"),
            "{}",
            error.reason
        );
    }

    #[test]
    fn rejects_moves_into_moved_ranges() {
        let error = build(
            "const a = 1;\nconst b = 2;\n",
            vec![move_command(0, 12, 26), move_command(13, 26, 6)],
        )
        .unwrap_err();
        assert!(
            error.reason.contains("lands inside moved range"),
            "{}",
            error.reason
        );
    }

    #[test]
    fn distinct_copy_ranges_expand_adversarial_fixture() {
        const COUNT: usize = 128;
        let source = "x".repeat(COUNT * 4 + 4);
        let mut edits = Vec::with_capacity(COUNT * 2);
        for end in 1..=COUNT {
            edits.push(Edit {
                self_copy: false,
                copy_at_start: false,
                start: 0,
                end: 0,
                content: String::new(),
                parts: vec![ContentPart::Copy {
                    start: COUNT * 2,
                    end: COUNT * 2 + end * 2,
                }],
                mapping: MappingPolicy::Sourceless,
                mark_only: false,
                hole: false,
                moved: false,
                removed: false,
                names: Vec::new(),
                public_start: 0,
                public_end: 0,
                order: Some(0),
            });
        }
        for index in 0..COUNT {
            let offset = COUNT * 2 + index * 2 + 1;
            edits.push(Edit {
                self_copy: false,
                copy_at_start: false,
                start: offset,
                end: offset,
                content: "y".to_owned(),
                parts: Vec::new(),
                mapping: MappingPolicy::Sourceless,
                mark_only: false,
                hole: false,
                moved: false,
                removed: false,
                names: Vec::new(),
                public_start: offset as u32,
                public_end: offset as u32,
                order: Some(1),
            });
        }
        let (expansions, _) = expand_copies(
            &source,
            &mut edits,
            Vec::new(),
            |offset| utf16_to_byte(&source, offset),
            GroupAncestry::new(FxHashMap::default()).unwrap(),
            FxHashMap::default(),
        )
        .unwrap();
        // Each two-byte copy contains one insertion between its original x's.
        // Check every distinct range: merely completing would also pass if the
        // expansion cache incorrectly reused the first range for all copies.
        for (index, expansion) in expansions[..COUNT].iter().enumerate() {
            assert_eq!(
                crate::sourcemap::render_code(&source, expansion.as_ref().unwrap()),
                "xyx".repeat(index + 1),
                "copy of {} original bytes",
                (index + 1) * 2
            );
        }
    }

    #[test]
    fn transparent_move_holes_expand_adversarial_fixture() {
        const COUNT: usize = 128;
        let source = "x".repeat(COUNT * 4 + 4);
        let mut edits = Vec::with_capacity(COUNT * 2);
        for end in 1..=COUNT {
            edits.push(Edit {
                self_copy: false,
                copy_at_start: false,
                start: 0,
                end: 0,
                content: String::new(),
                parts: vec![ContentPart::Copy {
                    start: COUNT * 2,
                    end: COUNT * 2 + end * 2,
                }],
                mapping: MappingPolicy::Sourceless,
                mark_only: false,
                hole: false,
                moved: false,
                removed: false,
                names: Vec::new(),
                public_start: 0,
                public_end: 0,
                order: Some(0),
            });
        }
        for index in 0..COUNT {
            let start = COUNT * 2 + index * 2;
            edits.push(Edit {
                self_copy: false,
                copy_at_start: false,
                start,
                end: start + 1,
                content: String::new(),
                parts: Vec::new(),
                mapping: MappingPolicy::Sourceless,
                mark_only: false,
                hole: true,
                moved: false,
                removed: true,
                names: Vec::new(),
                public_start: start as u32,
                public_end: start as u32 + 1,
                order: Some(1),
            });
        }
        let (expansions, _) = expand_copies(
            &source,
            &mut edits,
            Vec::new(),
            |offset| utf16_to_byte(&source, offset),
            GroupAncestry::new(FxHashMap::default()).unwrap(),
            FxHashMap::default(),
        )
        .unwrap();
        // Move holes remove text only at its old location. Copies must retain
        // all original bytes, including those covered by the holes.
        for (index, expansion) in expansions[..COUNT].iter().enumerate() {
            assert_eq!(
                crate::sourcemap::render_code(&source, expansion.as_ref().unwrap()),
                "xx".repeat(index + 1),
                "copy across {} move holes",
                index + 1
            );
        }
    }
}
