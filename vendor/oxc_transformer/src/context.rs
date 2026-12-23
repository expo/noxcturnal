use crate::state::TransformState;

pub type TraverseCtx<'a> = oxc_traverse::TraverseCtx<'a, TransformState<'a>>;

/// Type alias for backward compatibility.
pub type TransformCtx<'a> = TransformState<'a>;

/// Only shadowed reads need an alias. The host protects its initializer
/// alongside helper globals, including when block scoping moved a binding.
pub(crate) fn intrinsic<'a>(
    name: oxc_str::Ident<'static>,
    ctx: &mut TraverseCtx<'a>,
) -> oxc_traverse::MaybeBoundIdentifier<'a> {
    use oxc_traverse::MaybeBoundIdentifier;
    if ctx.scoping().find_binding(ctx.current_scope_id(), name).is_none() {
        return MaybeBoundIdentifier::new(name, None);
    }
    if let Some((_, binding)) =
        ctx.state.intrinsic_aliases.iter().find(|(key, _)| *key == name.as_str())
    {
        return binding.clone();
    }
    let alias = ctx.generate_uid_in_root_scope(
        name.as_str(),
        oxc_syntax::symbol::SymbolFlags::FunctionScopedVariable,
    );
    let binding = MaybeBoundIdentifier::new(alias.name, Some(alias.symbol_id));
    ctx.state.intrinsic_aliases.push((name.as_str(), binding.clone()));
    binding
}
