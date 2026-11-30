//! Live capture reference recipes. Lexical capability bridges are added separately.
use napi_derive::napi;
#[napi(object)]
#[derive(Clone, Default)]
pub struct EnvironmentPart {
    pub text: Option<String>,
    pub start: Option<u32>,
    pub end: Option<u32>,
    pub capture: Option<u32>,
}
#[napi(object)]
#[derive(Clone)]
pub struct EnvironmentRewrite {
    pub node_id: u32,
    pub start: u32,
    pub end: u32,
    pub parts: Vec<EnvironmentPart>,
}
#[napi(object)]
#[derive(Clone, Default)]
pub struct EnvironmentPlan {
    pub rewrites: Vec<EnvironmentRewrite>,
}
