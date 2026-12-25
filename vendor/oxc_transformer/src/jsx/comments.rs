use crate::{JsxOptions, JsxRuntime, TransformCtx, TypeScriptOptions};
use oxc_ast::ast::Program;
use oxc_diagnostics::OxcDiagnostic;

/// File directives owned independently of the parsed source and its comment attachments.
#[derive(Clone, Debug, Default)]
pub struct JsxDirectives {
    pragma: Option<String>,
    pragma_frag: Option<String>,
    import_source: Option<String>,
    runtime: Option<String>,
    pub(crate) refresh_force_reset: bool,
}

impl JsxDirectives {
    /// Babel recognizes the first complete directive of each kind in each comment.
    /// Later comments override earlier ones, wherever they appear in the program.
    pub fn from_program(program: &Program<'_>, options: &JsxOptions) -> Self {
        let mut directives = Self::default();
        let jsx = program.source_type.is_jsx();
        if !jsx && options.refresh.is_none() {
            return directives;
        }
        for comment in &program.comments {
            if options.refresh.is_some()
                && comment.span.source_text(program.source_text).contains("@refresh reset")
            {
                directives.refresh_force_reset = true;
            }
            if !jsx {
                continue;
            }
            let text = comment.content_span().source_text(program.source_text);
            for (keyword, slot) in [
                ("@jsxImportSource", &mut directives.import_source),
                ("@jsxRuntime", &mut directives.runtime),
                ("@jsx", &mut directives.pragma),
                ("@jsxFrag", &mut directives.pragma_frag),
            ] {
                if let Some(value) = directive(text, keyword) {
                    *slot = Some(value.into());
                }
            }
        }
        directives
    }

    pub(crate) fn apply(
        self,
        typescript: &mut TypeScriptOptions,
        jsx: &mut JsxOptions,
        ctx: &mut TransformCtx,
    ) {
        let enabled = jsx.jsx_plugin || jsx.development;
        if let Some(pragma) = self.pragma {
            if enabled {
                jsx.pragma = Some(pragma.clone());
            }
            typescript.jsx_pragma = pragma.into();
        }
        if let Some(pragma_frag) = self.pragma_frag {
            if enabled {
                jsx.pragma_frag = Some(pragma_frag.clone());
            }
            typescript.jsx_pragma_frag = pragma_frag.into();
        }
        if self.import_source.is_some() {
            jsx.import_source = self.import_source;
        }
        match self.runtime.as_deref() {
            Some("classic") => jsx.runtime = JsxRuntime::Classic,
            Some("automatic") => jsx.runtime = JsxRuntime::Automatic,
            Some(_) if enabled => ctx
                .error(OxcDiagnostic::error("Invalid JSX runtime: expected classic or automatic")),
            _ => {}
        }
    }
}

// ECMAScript RegExp \s, including BOM but excluding Rust's NEL whitespace.
fn whitespace(c: char) -> bool {
    matches!(c, '\t'..='\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}')
}
fn newline(c: char) -> bool {
    matches!(c, '\n' | '\r' | '\u{2028}' | '\u{2029}')
}

fn directive<'a>(text: &'a str, keyword: &str) -> Option<&'a str> {
    if !text.contains(keyword) {
        return None;
    }
    // Equivalent to /^\s*(?:\*\s*)?@keyword\s+(\S+)\s*$/m.
    // Start positions are line boundaries; whitespace may itself cross lines.
    for start in std::iter::once(0)
        .chain(text.char_indices().filter_map(|(i, c)| newline(c).then_some(i + c.len_utf8())))
    {
        // Skip blank lines before trimming across them; otherwise a long blank
        // comment would repeatedly scan its entire remaining suffix.
        let line = text[start..].split(newline).next().unwrap();
        if !line.contains('@') {
            continue;
        }
        let mut rest = text[start..].trim_start_matches(whitespace);
        if let Some(after) = rest.strip_prefix('*') {
            rest = after.trim_start_matches(whitespace);
        }
        let Some(after) = rest.strip_prefix(keyword) else { continue };
        if !after.starts_with(whitespace) {
            continue;
        }
        let after = after.trim_start_matches(whitespace);
        let end = after.find(whitespace).unwrap_or(after.len());
        if end == 0 {
            continue;
        }
        let trailing = &after[end..];
        if trailing.chars().take_while(|c| !newline(*c)).all(whitespace) {
            return Some(&after[..end]);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::directive;
    #[test]
    fn babel_line_grammar() {
        for text in [
            " @jsx h ",
            "* @jsx\u{a0}h\u{feff}",
            "@jsx\n h",
            "@jsx \n * @jsx h",
            "@other x\n * @jsx h",
        ] {
            assert_eq!(directive(text, "@jsx"), Some("h"));
        }
        for text in ["@jsx h @jsxFrag F", "text @jsx h", "`@jsx h`", "@jsx\u{85}h"] {
            assert_eq!(directive(text, "@jsx"), None);
        }
        assert_eq!(directive("@jsx first\n@jsx last", "@jsx"), Some("first"));
    }
}
