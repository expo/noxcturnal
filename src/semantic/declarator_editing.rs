//! Opt-in variable-list mutation plans. AST IDs validate ownership; spans locate edits.
use crate::generated::event_schema::{ast_kind_protocol_id, node_type_name};
use napi::{Error, Result, Status};
use napi_derive::napi;
use oxc_ast::{
    AstKind,
    ast::{
        Comment, CommentContent, CommentPosition, ForStatementInit, ForStatementLeft,
        VariableDeclaration,
    },
};
use rustc_hash::{FxHashMap, FxHashSet};

#[napi(object)]
#[derive(Clone, Debug, PartialEq)]
pub struct DeclaratorRemovalRange {
    pub start: u32,
    pub end: u32,
    pub replacement: Option<String>,
}

struct Item {
    id: u32,
    start: u32,
    end: u32,
}
struct Declaration {
    start: u32,
    end: u32,
    context: DeclarationContext,
    parent_type: &'static str,
    items: Vec<Item>,
    commas: Vec<u32>,
    trailing_end: u32,
    leading_annotations: Vec<DeclaratorRemovalRange>,
}

#[derive(Clone, Copy)]
enum DeclarationContext {
    Statement,
    ForInitializer,
    RequiredIterationBinding,
    Unsupported,
}

/// The AST bounds a gap containing only an outer-list delimiter and trivia.
/// Parsed comment boundaries keep punctuation inside comments out of the edit.
fn punctuation_in_gap(
    source: &str,
    comments: &[Comment],
    start: u32,
    end: u32,
    punctuation: u8,
) -> Option<u32> {
    if start > end {
        return None;
    }
    let first = comments.partition_point(|comment| comment.span.end <= start);
    let last = comments.partition_point(|comment| comment.span.start < end);
    let mut cursor = start;
    for comment in &comments[first..last] {
        if comment.span.start < cursor {
            cursor = comment.span.end.min(end);
            continue;
        }
        if let Some(relative) = source.as_bytes()[cursor as usize..comment.span.start as usize]
            .iter()
            .position(|byte| *byte == punctuation)
        {
            return Some(cursor + relative as u32);
        }
        cursor = comment.span.end.min(end);
    }
    source.as_bytes()[cursor as usize..end as usize]
        .iter()
        .position(|byte| *byte == punctuation)
        .map(|relative| cursor + relative as u32)
}
#[derive(Default)]
pub(crate) struct DeclaratorEditingIndex {
    declarations: FxHashMap<u32, Declaration>,
}
impl DeclaratorEditingIndex {
    pub fn record(
        &mut self,
        declaration: &VariableDeclaration<'_>,
        parent: Option<AstKind<'_>>,
        comments: &[Comment],
        source: &str,
        utf16: Option<&[u32]>,
    ) {
        let offset = |position: u32| utf16.map_or(position, |index| index[position as usize]);
        let mut start = declaration.span.start;
        let mut end = declaration.span.end;
        let context = match parent {
            Some(AstKind::ForStatement(statement))
                if matches!(&statement.init,
                Some(ForStatementInit::VariableDeclaration(owner)) if owner.node_id.get() == declaration.node_id.get()) =>
            {
                if let Some(last) = declaration.declarations.last() {
                    // The for-init declaration span may exclude its required `;`.
                    // Keep that separator, while deleting its owned trailing trivia.
                    end = punctuation_in_gap(
                        source,
                        comments,
                        last.span.end,
                        statement.span.end,
                        b';',
                    )
                    .unwrap_or(declaration.span.end);
                }
                DeclarationContext::ForInitializer
            }
            Some(AstKind::ForInStatement(statement))
                if matches!(&statement.left,
                ForStatementLeft::VariableDeclaration(owner) if owner.node_id.get() == declaration.node_id.get()) =>
            {
                DeclarationContext::RequiredIterationBinding
            }
            Some(AstKind::ForOfStatement(statement))
                if matches!(&statement.left,
                ForStatementLeft::VariableDeclaration(owner) if owner.node_id.get() == declaration.node_id.get()) =>
            {
                DeclarationContext::RequiredIterationBinding
            }
            Some(AstKind::ExportDeclaration(wrapper)) => {
                start = wrapper.span.start;
                end = wrapper.span.end;
                DeclarationContext::Statement
            }
            Some(
                AstKind::Program(_)
                | AstKind::BlockStatement(_)
                | AstKind::FunctionBody(_)
                | AstKind::StaticBlock(_)
                | AstKind::SwitchCase(_)
                | AstKind::TSModuleBlock(_)
                | AstKind::IfStatement(_)
                | AstKind::LabeledStatement(_)
                | AstKind::WhileStatement(_)
                | AstKind::DoWhileStatement(_)
                | AstKind::WithStatement(_)
                | AstKind::ForStatement(_)
                | AstKind::ForInStatement(_)
                | AstKind::ForOfStatement(_),
            ) => DeclarationContext::Statement,
            _ => DeclarationContext::Unsupported,
        };
        let items = declaration
            .declarations
            .iter()
            .map(|item| Item {
                id: item.node_id.get().index() as u32,
                start: offset(item.span.start),
                end: offset(item.span.end),
            })
            .collect::<Vec<_>>();
        let comments_start =
            comments.partition_point(|comment| comment.span.end <= declaration.span.start);
        let comments_end = comments.partition_point(|comment| comment.span.start < end);
        let local_comments = &comments[comments_start..comments_end];
        let commas = declaration
            .declarations
            .windows(2)
            .map(|pair| {
                punctuation_in_gap(
                    source,
                    local_comments,
                    pair[0].span.end,
                    pair[1].span.start,
                    b',',
                )
                .map_or(u32::MAX, offset)
            })
            .collect::<Vec<_>>();
        let trailing_end =
            declaration
                .declarations
                .last()
                .map_or(offset(declaration.span.end), |last| {
                    offset(
                        local_comments
                            .iter()
                            .filter(|comment| {
                                // Comments before this declaration's final semicolon occupy
                                // the last list slot, even when Oxc attaches them to `;`.
                                comment.span.start >= last.span.end
                            })
                            .map(|comment| comment.span.end)
                            .max()
                            .unwrap_or(last.span.end)
                            .max(last.span.end),
                    )
                });
        // Removing `var` must not turn an ignored leading PURE annotation into
        // an annotation of the following statement. Ordinary leading comments
        // stay outside the deletion; expression annotations do not.
        let annotation_boundaries = if start == declaration.span.start {
            vec![start]
        } else {
            vec![start, declaration.span.start]
        };
        let leading_annotations = annotation_boundaries
            .iter()
            .flat_map(|boundary| {
                let before = comments.partition_point(|comment| comment.span.end <= *boundary);
                comments[..before]
                    .iter()
                    .rev()
                    .take_while(move |comment| comment.attached_to == *boundary)
            })
            .filter(|comment| {
                comment.position == CommentPosition::Leading
                    && matches!(
                        comment.content,
                        CommentContent::Pure
                            | CommentContent::PureNotApplied
                            | CommentContent::NoSideEffects
                            | CommentContent::NoSideEffectsNotApplied
                    )
            })
            .map(|comment| DeclaratorRemovalRange {
                start: offset(comment.span.start),
                end: offset(comment.span.end),
                replacement: None,
            })
            .collect();
        self.declarations.insert(
            declaration.node_id.get().index() as u32,
            Declaration {
                start: offset(start),
                end: offset(end),
                context,
                parent_type: parent
                    .and_then(|kind| node_type_name(ast_kind_protocol_id(kind)))
                    .unwrap_or("unknown"),
                items,
                commas,
                trailing_end,
                leading_annotations,
            },
        );
    }

    pub fn removal_ranges(
        &self,
        declaration_id: u32,
        requested: &[u32],
    ) -> Result<Vec<DeclaratorRemovalRange>> {
        let declaration = self.declarations.get(&declaration_id).ok_or_else(|| {
            Error::new(
                Status::InvalidArg,
                "unknown declaration node or undeclared declaratorEditing capability",
            )
        })?;
        let mut selected = FxHashSet::default();
        let children = declaration
            .items
            .iter()
            .map(|item| item.id)
            .collect::<FxHashSet<_>>();
        for id in requested {
            if !selected.insert(*id) {
                return Err(Error::new(
                    Status::InvalidArg,
                    "duplicate declarator node ID",
                ));
            }
            if !children.contains(id) {
                return Err(Error::new(
                    Status::InvalidArg,
                    "removeDeclarators requires direct VariableDeclarator children",
                ));
            }
        }
        if requested.is_empty() {
            return Ok(Vec::new());
        }
        match declaration.context {
            DeclarationContext::RequiredIterationBinding => {
                return Err(Error::new(
                    Status::InvalidArg,
                    format!(
                        "cannot remove the required iteration binding of {}; replace the owning loop explicitly with the intended assignment target or iteration behavior",
                        declaration.parent_type
                    ),
                ));
            }
            DeclarationContext::Unsupported => {
                return Err(Error::new(
                    Status::InvalidArg,
                    format!(
                        "removeDeclarators cannot remove a declaration in parent {}",
                        declaration.parent_type
                    ),
                ));
            }
            _ => {}
        }
        if selected.len() == declaration.items.len() {
            let mut ranges = declaration
                .leading_annotations
                .iter()
                .filter(|range| range.end <= declaration.start)
                .cloned()
                .collect::<Vec<_>>();
            ranges.push(DeclaratorRemovalRange {
                start: declaration.start,
                end: declaration.end,
                replacement: match declaration.context {
                    DeclarationContext::ForInitializer => None,
                    _ => Some(";".into()),
                },
            });
            return Ok(ranges);
        }
        if declaration.commas.contains(&u32::MAX) {
            return Err(Error::new(
                Status::GenericFailure,
                "variable declaration separator was not retained",
            ));
        }
        let mut ranges = if selected.contains(&declaration.items[0].id) {
            declaration.leading_annotations.clone()
        } else {
            Vec::new()
        };
        let mut index = 0;
        while index < declaration.items.len() {
            if !selected.contains(&declaration.items[index].id) {
                index += 1;
                continue;
            }
            let first = index;
            while index + 1 < declaration.items.len()
                && selected.contains(&declaration.items[index + 1].id)
            {
                index += 1;
            }
            let last = index;
            let start = if first == 0 {
                declaration.items[0].start
            } else {
                declaration.commas[first - 1]
            };
            let end = if last + 1 == declaration.items.len() {
                declaration.trailing_end.max(declaration.items[last].end)
            } else {
                declaration.commas[last] + u32::from(first == 0)
            };
            ranges.push(DeclaratorRemovalRange {
                start,
                end,
                replacement: None,
            });
            index += 1;
        }
        Ok(ranges)
    }

    pub fn memory_usage(&self) -> usize {
        self.declarations.capacity() * std::mem::size_of::<(u32, Declaration)>()
            + self
                .declarations
                .values()
                .map(|declaration| {
                    declaration.items.capacity() * std::mem::size_of::<Item>()
                        + declaration.commas.capacity() * std::mem::size_of::<u32>()
                        + declaration.leading_annotations.capacity()
                            * std::mem::size_of::<DeclaratorRemovalRange>()
                })
                .sum::<usize>()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use oxc_allocator::Allocator;
    use oxc_parser::Parser;
    use oxc_semantic::SemanticBuilder;
    use oxc_span::SourceType;

    fn remove(source: &str, selected: &[usize]) -> String {
        remove_as(source, selected, SourceType::mjs())
    }

    fn remove_as(source: &str, selected: &[usize], source_type: SourceType) -> String {
        let allocator = Allocator::default();
        let parsed = Parser::new(&allocator, source, source_type).parse();
        assert!(parsed.diagnostics.is_empty());
        let semantic = SemanticBuilder::new()
            .with_build_nodes(true)
            .build(&parsed.program);
        assert!(semantic.diagnostics.is_empty());
        let nodes = semantic.semantic.nodes();
        let declaration = nodes
            .iter()
            .find_map(|node| match node.kind() {
                AstKind::VariableDeclaration(declaration) => Some(declaration),
                _ => None,
            })
            .unwrap();
        let mut index = DeclaratorEditingIndex::default();
        index.record(
            declaration,
            Some(nodes.parent_kind(declaration.node_id.get())),
            &parsed.program.comments,
            source,
            None,
        );
        let requested = selected
            .iter()
            .map(|position| declaration.declarations[*position].node_id.get().index() as u32)
            .collect::<Vec<_>>();
        let mut ranges = index
            .removal_ranges(declaration.node_id.get().index() as u32, &requested)
            .unwrap();
        ranges.sort_unstable_by_key(|range| std::cmp::Reverse(range.start));
        let mut output = source.to_owned();
        for range in ranges {
            output.replace_range(
                range.start as usize..range.end as usize,
                range.replacement.as_deref().unwrap_or(""),
            );
        }
        output
    }

    #[test]
    fn removals_preserve_separators_survivors_and_comment_boundaries() {
        assert_eq!(remove("var a=1,b=2,c=3;", &[0]), "var b=2,c=3;");
        assert_eq!(remove("var a=1,b=2,c=3;", &[1]), "var a=1,c=3;");
        assert_eq!(remove("var a=1,b=2,c=3;", &[2]), "var a=1,b=2;");
        assert_eq!(remove("var a=1,b=2,c=3;", &[0, 2]), "var b=2;");
        assert_eq!(remove("var a=1,b=2,c=3;", &[0, 1, 2]), ";");
        assert_eq!(
            remove("var a=1, /*comma,*/ b=2 /*tail*/;", &[1]),
            "var a=1;"
        );
        assert_eq!(
            remove("var a=1, //comma,\n b=2;", &[0]),
            "var  //comma,\n b=2;"
        );
        let all = remove(
            "/* ordinary */\n/*#__PURE__*/var a=/*#__PURE__*/foo();\nnext();",
            &[0],
        );
        assert!(!all.contains("PURE"));
        assert!(all.contains("/* ordinary */"));
        assert!(all.contains("next();"));
    }

    #[test]
    fn optional_statement_slots_and_for_initializers_have_distinct_empty_syntax() {
        assert_eq!(remove("function f(){var a=1;}", &[0]), "function f(){;}");
        assert_eq!(
            remove("class C{static{var a=1;}}", &[0]),
            "class C{static{;}}"
        );
        assert_eq!(
            remove("switch(x){case 0:var a=1;break;}", &[0]),
            "switch(x){case 0:;break;}"
        );
        assert_eq!(
            remove("if(x)var a=1;else other();", &[0]),
            "if(x);else other();"
        );
        assert_eq!(remove("label:var a=1;", &[0]), "label:;");
        assert_eq!(
            remove("for(var a=1 /* ; in trivia */;test;update())body();", &[0]),
            "for(;test;update())body();"
        );
        assert_eq!(
            remove("for(var a=1,b=2/* tail */;test;update())body();", &[1]),
            "for(var a=1;test;update())body();"
        );
        assert_eq!(remove("export var a=1;next();", &[0]), ";next();");
        assert_eq!(
            remove(
                "export /* both annotation ranges are owned by wrapper */ var a=1;next();",
                &[0]
            ),
            ";next();"
        );
        assert_eq!(
            remove("/*#__PURE__*/ export /*#__PURE__*/var a=1;next();", &[0]),
            " ;next();"
        );
        assert_eq!(
            remove_as("namespace N{var a=1;}", &[0], SourceType::ts()),
            "namespace N{;}"
        );
    }

    #[test]
    fn child_membership_is_identity_based_even_with_coincident_source_anchors() {
        let allocator = Allocator::default();
        let mut parsed = Parser::new(&allocator, "var a=1;var b=2;", SourceType::mjs()).parse();
        if let oxc_ast::ast::Statement::VariableDeclaration(second) = &mut parsed.program.body[1] {
            second.span = oxc_span::Span::new(0, 8);
            second.declarations[0].span = oxc_span::Span::new(4, 7);
        }
        let semantic = SemanticBuilder::new()
            .with_build_nodes(true)
            .build(&parsed.program);
        let nodes = semantic.semantic.nodes();
        let declarations = nodes
            .iter()
            .filter_map(|node| match node.kind() {
                AstKind::VariableDeclaration(declaration) => Some(declaration),
                _ => None,
            })
            .collect::<Vec<_>>();
        let mut index = DeclaratorEditingIndex::default();
        for declaration in &declarations {
            index.record(
                declaration,
                Some(nodes.parent_kind(declaration.node_id.get())),
                &parsed.program.comments,
                "var a=1;var b=2;",
                None,
            );
        }
        assert!(
            index
                .removal_ranges(
                    declarations[0].node_id.get().index() as u32,
                    &[declarations[1].declarations[0].node_id.get().index() as u32]
                )
                .unwrap_err()
                .reason
                .contains("direct VariableDeclarator children")
        );
    }
}
