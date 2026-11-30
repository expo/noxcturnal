//! Native declaration hosts used by contextual class-name preservation.
use napi_derive::napi;
use oxc_ast::{AstKind, ast::ArrowFunctionBody};
use oxc_span::{GetSpan, Span};
#[napi(object)]
#[derive(Clone)]
pub struct OwnerRange {
    pub start: u32,
    pub end: u32,
}
#[napi(object)]
#[derive(Clone)]
pub struct OwnerHost {
    pub id: u32,
    pub body: OwnerRange,
    pub insertion: u32,
    pub expression: bool,
}
#[derive(Default)]
pub struct OwnerHostCollector {
    hosts: Vec<Option<OwnerHost>>,
}
impl OwnerHostCollector {
    pub fn current_host(&self) -> Option<OwnerHost> {
        self.hosts.last().cloned().flatten()
    }
    pub fn enter(&mut self, kind: AstKind<'_>, utf16: Option<&[u32]>) {
        let offset = |position: u32| utf16.map_or(position, |index| index[position as usize]);
        let range = |span: Span| OwnerRange {
            start: offset(span.start),
            end: offset(span.end),
        };
        let block = |id: u32, span: Span, last: Option<Span>| OwnerHost {
            id,
            body: range(span),
            insertion: offset(last.map_or(span.start + 1, |directive| directive.end)),
            expression: false,
        };
        match kind {
            AstKind::Program(program) => self.hosts.push(Some(OwnerHost {
                id: program.node_id.get().index() as u32,
                body: range(program.span),
                insertion: offset(
                    program
                        .directives
                        .last()
                        .map_or(0, |directive| directive.span.end),
                ),
                expression: false,
            })),
            AstKind::Function(function) => self.hosts.push(function.body.as_ref().map(|body| {
                block(
                    function.node_id.get().index() as u32,
                    body.span,
                    body.directives.last().map(|directive| directive.span),
                )
            })),
            AstKind::ArrowFunctionExpression(function) => {
                self.hosts.push(Some(match &function.body {
                    ArrowFunctionBody::FunctionBody(body) => block(
                        function.node_id.get().index() as u32,
                        body.span,
                        body.directives.last().map(|directive| directive.span),
                    ),
                    _ => OwnerHost {
                        id: function.node_id.get().index() as u32,
                        body: range(function.body.span()),
                        insertion: 0,
                        expression: true,
                    },
                }))
            }
            _ => {}
        }
    }
    pub fn leave(&mut self, kind: AstKind<'_>) {
        if matches!(
            kind,
            AstKind::Program(_) | AstKind::Function(_) | AstKind::ArrowFunctionExpression(_)
        ) {
            self.hosts.pop();
        }
    }
    pub fn memory_usage(&self) -> usize {
        self.hosts.capacity() * std::mem::size_of::<Option<OwnerHost>>()
    }
}
