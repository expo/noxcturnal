use napi_derive::napi;

#[napi(object)]
#[derive(Clone)]
pub struct OwnerMethodPlan {
    pub function_id: u32,
    pub start: u32,
    pub end: u32,
    pub scope_id: u32,
    pub r#type: String,
    pub arrow: bool,
    pub plan: super::function_extraction::NativeFunctionExtraction,
}
