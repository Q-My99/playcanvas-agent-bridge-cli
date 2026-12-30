// Compare generated fields only. Editor schemas may add optional attributes.
function matches(value,expected) {
  if(expected===null || typeof expected!=='object')return value===expected;
  if(Array.isArray(expected) && (!Array.isArray(value)||value.length!==expected.length))return false;
  return value!=null && Object.keys(expected).every(k=>matches(value[k],expected[k]));
}

export function verifyModel(actual,expected,guid,label='数字人') {
  function require(ok,field) {
    if(!ok)throw Error(label+' 回读不一致 · '+field);
  }
  require(actual?.model?.asset===expected.model.asset && actual.model.enabled!==false,'主模型');
  require(actual?.anim?.stateGraphAsset===expected.anim.stateGraphAsset && actual.anim.enabled!==false && actual.anim.activate===true,'状态机');
  require(matches(actual.anim.animationAssets,expected.anim.animationAssets),'动画引用');
  const {order,scripts}=expected.script;
  require(actual.script?.enabled===true,'Script 组件未启用');
  require(matches(actual.script.order,order)&&new Set(order).size===order.length,'脚本顺序或重复挂载');
  for(const name of order) {
    const want=scripts[name],got=actual.script.scripts?.[name];
    require(want && got && got.enabled===want.enabled,name+' 启用状态');
    // Non-managed scripts can legitimately remap entity references on instantiation.
    if(!['sdsAudioPlayer','sdsAssistant','sdsLipSync','blinkEyes','ctMouthDriver','ctAnimVariants'].includes(name))continue;
    const attributes={...want.attributes};
    if(name==='sdsLipSync')attributes.fallbackAudioPlayerEntity=guid;
    const mismatch=Object.keys(attributes).find(key=>!matches(got.attributes?.[key],attributes[key]));
    require(mismatch===undefined,name+' 属性或实体引用 · '+mismatch);
  }
  if(expected.sound) {
    require(actual.sound?.positional===false,'Sound 空间设置');
    if(expected.sound.enabled)require(actual.sound.enabled===true,'Sound 启用状态');
    if(Object.values(expected.sound.slots||{}).some(slot=>slot.name==='assistant'))
      require(Object.values(actual.sound.slots||{}).some(slot=>slot.name==='assistant'),'assistant 音槽');
  }
}
