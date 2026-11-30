//! Match the executing engine's native super references without a Babel fallback.

pub(super) const PROBE: &str = r#"(getPrototypeOf,setPrototypeOf)=>{
  let conversions=0,home;
  const key={__proto__:null,toString(){conversions++;return 'x'}};
  home={__proto__:{get x(){return 1},set x(v){}},run(k){super[k]++}};
  home.run(key);
  const cacheKey=conversions===1;
  let written=0;
  const later={set x(v){written=2}};
  home={__proto__:{get x(){setPrototypeOf(home,later);return 1},set x(v){written=1}},run(){super.x++}};
  home.run();
  const dynamicBase=written===2;
  const second={x:2};
  home={__proto__:{x:1},run(){return super[(setPrototypeOf(home,second),'x')]}};
  const baseBeforeExpression=home.run()===1;
  home={__proto__:{x:1},run(k){return super[k]}};
  const baseBeforeCoercion=home.run({__proto__:null,toString(){setPrototypeOf(home,second);return 'x'}})===1;
  let order='';
  home={__proto__:{set x(v){}},run(k){super[k]=(order+='r',1)}};
  home.run({__proto__:null,toString(){order+='k';return 'x'}});
  return {cacheKey,dynamicBase,baseBeforeExpression,baseBeforeCoercion,eagerKey:order==='kr'};
}"#;

pub(super) const FACTORY: &str = r#"(policy,prototype,getIntrinsic,setIntrinsic,keys,apply,TypeError)=>(home,receiver,strict)=>{
  const early=policy.baseBeforeExpression?prototype(home):void 0;
  return k=>{
    let primitive,hasKey=false,base=early,hasBase=policy.baseBeforeExpression;
    const key=()=>{if(!policy.cacheKey||!hasKey){primitive=keys({[k]:0})[0];hasKey=true}return primitive};
    if(!policy.dynamicBase&&!hasBase&&policy.baseBeforeCoercion){base=prototype(home);hasBase=true}
    if(policy.eagerKey)key();
    if(!policy.dynamicBase&&!hasBase&&policy.eagerKey){base=prototype(home);hasBase=true}
    const resolve=()=>{
      let selected,p;
      if(policy.dynamicBase){
        if(policy.baseBeforeCoercion){selected=prototype(home);if(selected===null)getIntrinsic(selected,k,receiver);p=key()}
        else{p=key();selected=prototype(home)}
      }else{
        if(hasBase&&base===null)getIntrinsic(base,k,receiver);
        p=key();
        if(!hasBase){base=prototype(home);hasBase=true}
        selected=base;
      }
      return [selected,p];
    };
    const get=()=>{const pair=resolve();return getIntrinsic(pair[0],pair[1],receiver)};
    const set=v=>{const pair=resolve();const ok=setIntrinsic(pair[0],pair[1],v,receiver);if(strict&&!ok)throw new TypeError('Cannot assign super property')};
    return {get value(){return get()},set value(v){set(v)},get call(){const f=get();return f===null||f===void 0?f:(...a)=>apply(f,receiver,a)}};
  };
}"#;

pub(super) fn shared_reference(strict: bool) -> String {
    format!("receiver=>__NOX_SUPER_REFERENCE__(__NOX_HOME__,receiver,{strict})")
}

#[cfg(test)]
pub(super) fn reference(_called: bool, strict: bool) -> String {
    format!(
        "receiver=>({FACTORY})(__NOX_SUPER_SEMANTICS__,Reflect.getPrototypeOf,Reflect.get,Reflect.set,Reflect.ownKeys,Reflect.apply,__NOX_TYPE_ERROR__)(__NOX_HOME__,receiver,{strict})"
    )
}

#[cfg(test)]
mod tests {
    #[test]
    fn standalone_and_shared_forms_keep_the_curried_reference_boundary() {
        let standalone = super::reference(true, true);
        assert!(standalone.contains(super::FACTORY));
        assert!(standalone.ends_with("(__NOX_HOME__,receiver,true)"));
        assert_eq!(
            super::shared_reference(false),
            "receiver=>__NOX_SUPER_REFERENCE__(__NOX_HOME__,receiver,false)"
        );
    }
}
