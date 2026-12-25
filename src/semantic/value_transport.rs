//! Host value encoding, separate from JavaScript coercion and optimizer evaluation.
//! The optimizer keeps its own string-coercion and lone-surrogate refusal.
use std::borrow::Cow;

use oxc_ast::{
    AstKind,
    ast::{ModuleExportName, StringLiteral},
};
use oxc_syntax::number::ToJsString;

use super::constant_eval::{EvaluatedConstant, constant_for_kind};

/// Most strings cross unchanged. NUL introduces a JSON string only for values
/// that Rust UTF-8 cannot hold, or that start with the marker.
pub(crate) fn literal_string<'a>(literal: &'a StringLiteral<'_>) -> Cow<'a, str> {
    encode_host_string(&literal.value, literal.lone_surrogates)
}

pub(crate) fn module_export_name<'a>(name: &'a ModuleExportName<'a>) -> Cow<'a, str> {
    match name {
        ModuleExportName::StringLiteral(literal) => literal_string(literal),
        ModuleExportName::IdentifierName(identifier) => Cow::Borrowed(identifier.name.as_str()),
        ModuleExportName::IdentifierReference(identifier) => {
            Cow::Borrowed(identifier.name.as_str())
        }
    }
}

pub(crate) fn plain_string(value: &str) -> Cow<'_, str> {
    encode_host_string(value, false)
}

/// Oxc stores an isolated surrogate as U+FFFD plus four hex digits, and escapes
/// a real U+FFFD as U+FFFD plus `fffd` while that flag is set.
fn encode_host_string(value: &str, lone_surrogates: bool) -> Cow<'_, str> {
    if !lone_surrogates && !value.starts_with('\0') {
        return Cow::Borrowed(value);
    }
    // serde_json supplies the same string escaping as JSON.stringify. Only
    // Oxc's isolated-surrogate markers need a transport-specific conversion.
    let mut json = serde_json::to_string(value).expect("strings serialize to JSON");
    if !lone_surrogates {
        json.insert(0, '\0');
        return Cow::Owned(json);
    }
    let mut encoded = String::with_capacity(json.len() + 1);
    encoded.push('\0');
    let mut rest = json.as_str();
    while let Some(start) = rest.find('\u{fffd}') {
        encoded.push_str(&rest[..start]);
        let after = &rest[start + '\u{fffd}'.len_utf8()..];
        if let Some(unit) = marked_unit(after) {
            if (0xd800..=0xdfff).contains(&unit) {
                encoded.push_str("\\u");
                encoded.push_str(&after[..4]);
            } else {
                encoded.push('\u{fffd}');
            }
            rest = &after[4..];
        } else {
            encoded.push('\u{fffd}');
            rest = after;
        }
    }
    encoded.push_str(rest);
    Cow::Owned(encoded)
}

fn marked_unit(after: &str) -> Option<u16> {
    let hex = after.get(..4)?;
    if !hex.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return None;
    }
    let unit = u16::from_str_radix(hex, 16).ok()?;
    ((0xd800..=0xdfff).contains(&unit) || unit == 0xfffd).then_some(unit)
}

/// JavaScript numeric spelling. Negative zero keeps the sign `ToString` erases.
pub(crate) fn number_literal(value: f64) -> String {
    if value == 0.0 && value.is_sign_negative() {
        return "-0".into();
    }
    value.to_js_string()
}

/// Keep transport tags and host escapes separate from optimizer values.
/// Number formatting is deferred until the first request for its text.
#[derive(Clone, Debug)]
pub(crate) enum TransportConstant {
    Null,
    Boolean(bool),
    Number(f64),
    EncodedNumber(String),
    String(String),
}

impl TransportConstant {
    pub(crate) fn kind(&self) -> &'static str {
        match self {
            Self::Null => "null",
            Self::Boolean(_) => "boolean",
            Self::Number(_) | Self::EncodedNumber(_) => "number",
            Self::String(_) => "string",
        }
    }

    fn encoded_number(value: f64) -> String {
        let mut encoded = number_literal(value);
        encoded.insert(0, 'n');
        encoded
    }

    pub(crate) fn into_encoded(self) -> String {
        match self {
            Self::Null => "z".into(),
            Self::Boolean(true) => "btrue".into(),
            Self::Boolean(false) => "bfalse".into(),
            Self::Number(value) => Self::encoded_number(value),
            Self::EncodedNumber(encoded) | Self::String(encoded) => encoded,
        }
    }

    pub(crate) fn query_encoded(&mut self) -> String {
        if let Self::Number(value) = *self {
            *self = Self::EncodedNumber(Self::encoded_number(value));
        }
        self.clone().into_encoded()
    }

    pub(crate) fn allocated_bytes(&self) -> usize {
        match self {
            Self::String(encoded) | Self::EncodedNumber(encoded) => encoded.capacity(),
            _ => 0,
        }
    }
}

pub(crate) fn constant(kind: AstKind<'_>) -> Option<TransportConstant> {
    // A literal can be transported faithfully even when the optimizer deliberately
    // refuses to evaluate expressions involving Oxc's isolated-surrogate encoding.
    if let AstKind::StringLiteral(literal) = kind {
        return Some(TransportConstant::String(format!(
            "s{}",
            literal_string(literal)
        )));
    }
    Some(match constant_for_kind(kind)? {
        EvaluatedConstant::Null => TransportConstant::Null,
        EvaluatedConstant::Boolean(value) => TransportConstant::Boolean(value),
        EvaluatedConstant::Number(value) => TransportConstant::Number(value),
        EvaluatedConstant::String(value) => {
            TransportConstant::String(format!("s{}", plain_string(&value)))
        }
    })
}

/// The first byte carries the constant's actual kind, never inferred from text.
pub(crate) fn scalar(value: &str) -> (u8, &str) {
    let (tag, value) = value.split_at(1);
    (
        match tag {
            "s" => 0,
            "n" => 1,
            "b" => 2,
            "z" => 3,
            _ => unreachable!("constant tag"),
        },
        value,
    )
}

#[cfg(test)]
mod tests {
    use super::{encode_host_string, number_literal};

    #[test]
    fn negative_zero_and_nonfinite_numbers_keep_javascript_spelling() {
        assert_eq!(number_literal(-0.0), "-0");
        assert_eq!(number_literal(0.0), "0");
        assert_eq!(number_literal(f64::INFINITY), "Infinity");
        assert_eq!(number_literal(f64::NEG_INFINITY), "-Infinity");
        assert_eq!(number_literal(f64::NAN), "NaN");
    }

    #[test]
    fn host_strings_escape_only_exceptional_utf16() {
        assert_eq!(encode_host_string("plain", false).as_ref(), "plain");
        assert_eq!(
            encode_host_string("\u{FFFD}d800", false).as_ref(),
            "\u{FFFD}d800"
        );
        assert_eq!(
            encode_host_string("\u{FFFD}d800", true).as_ref(),
            "\0\"\\ud800\""
        );
        assert_eq!(
            encode_host_string("\u{FFFD}fffd\u{FFFD}dc00x", true).as_ref(),
            "\0\"\u{fffd}\\udc00x\""
        );
        assert_eq!(encode_host_string("\0a", false).as_ref(), "\0\"\\u0000a\"");
        assert_eq!(encode_host_string("a\"b", true).as_ref(), "\0\"a\\\"b\"");
    }
}
