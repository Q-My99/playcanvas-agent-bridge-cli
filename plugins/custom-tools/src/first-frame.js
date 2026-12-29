// TinyLoader waits for each preload flag separately. A ready Model can still
// have a material_placeholder bound to its diffuse and emissive slots.
export function firstFrameAssets(model,lookup) {
  const assets=new Map(),missing=new Set();
  function add(ref,type){
    if(!(typeof ref==='number'||typeof ref==='string' && /^\d+$/.test(ref)))return;
    const id=Number(ref);
    if(!Number.isSafeInteger(id)||id<=0||assets.has(id))return;
    const asset=lookup(id);
    if(!asset || asset.type!==type){
      // Environment maps can reference cubemaps rather than 2D textures.
      if(type!=='texture'||asset?.type!=='cubemap')missing.add(id);
      return;
    }
    assets.set(id,asset);
    return asset;
  }
  const source=add(model.asset,'model');
  const defaults=source?.data?.mapping||[],overrides=model.mapping||{};
  // Like ModelComponent.mapping, an explicit null overrides the asset slot.
  const slots=new Set([...Object.keys(defaults),...Object.keys(overrides)]);
  for(const key of slots){
    if(!/^\d+$/.test(key))continue;
    const ref=overrides[key]===undefined?defaults[key]?.material:overrides[key];
    const material=add(ref,'material');
    if(!material)continue;
    for(const [name,value] of Object.entries(material.data||{})){
      if(name.endsWith('Map'))add(value,'texture');
    }
  }
  return {assets:[...assets.values()],missing:[...missing]};
}

export function modelPreloadPlan(registry,model){
  const plan=firstFrameAssets(model,id=>{
    const asset=registry.get(id);
    if(!asset)return;
    return {id,type:asset.get('type'),data:asset.get('data'),size:asset.get('file.size')||0,
      preload:asset.get('preload'),asset};
  });
  if(plan.assets[0]?.type!=='model')throw Error('主模型已丢失 #'+model.asset);
  return {...plan,pending:plan.assets.filter(a=>a.preload===false)};
}

export function enablePreload(plan,guard){
  const changed=[];
  try {
    for(const {asset,id} of plan.pending){
      guard();
      if(asset.get('preload')!==false)continue;
      asset.set('preload',true,{history:true});
      if(!asset.get('preload'))throw Error('无法启用首帧预加载 #'+id);
      changed.push(asset);
    }
  }catch(error){
    for(const asset of changed.reverse()){
      guard();
      if(asset.get('preload')===true)asset.set('preload',false,{history:false});
    }
    throw error;
  }
  return changed.length;
}
