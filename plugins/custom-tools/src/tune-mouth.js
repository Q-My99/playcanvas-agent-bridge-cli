import {loadTrack} from './clips.js';
import {jawTracks,morphLayout} from './jaw.js';
import {analyzeTrack,MODES,mouthConfig,RATES} from './mouth.js';

function readProfile(attributes,initial) {
  let profile;
  try{profile=JSON.parse(attributes?.profileV1);}catch{ /* Report a damaged profile below. */ }
  if(profile?.version!==1 || !Array.isArray(profile.states) || !Array.isArray(profile.curves))
    throw Error('无法读取 ctMouthDriver 口型配置，请在标品数字人配置中重新核对口型');
  const states=new Map(profile.states.map(s=>[s?.name,s]));
  // An inactive scene may predate a new state in the shared graph. Only
  // tolerate absent profile entries for slots that have no binding yet.
  if(states.size!==profile.states.length || [...states.keys()].some(key=>!initial.has(key)) ||
    [...initial].some(([key,row])=>!states.has(key)&&row.id!==0))
    throw Error('口型配置与现有动作不一致，请重新核对口型');
  return {profile,states};
}

// A Render asset can lack the mesh-to-node mapping provided by a Model.
// Named targets remain readable, but numeric weights require an exact slot.
function checkSlots(track,layout) {
  for(const curve of track?.curves||[])for(const path of curve.paths){
    const prop=path.propertyPath[0],node=path.entityPath.at(-1);
    if(prop?.startsWith('weight.') && !prop.startsWith('weight.name.') &&
      !layout.get(node)?.[Number(prop.slice(7))])throw Error('无法核对动画表情序号 '+node+' · '+prop);
  }
}

// Compute the profile only. Persisting changes and checking revisions belong to the caller.
export async function tunedMouth(runtime,components,initialRows,rows,signal) {
  const {ctMouthDriver:driver,sdsLipSync:lip}=components.script?.scripts||{};
  if(!driver && !lip)return;
  const initial=new Map(initialRows.map(r=>[r.key,r]));
  const replacements=rows.filter(r=>initial.get(r.key)?.id!==r.id);
  const loops=rows.filter(r=>initial.get(r.key)?.loop!==r.loop);
  if(!replacements.length && (!driver || !loops.length))return;
  if(signal?.aborted)throw Error('已取消');
  if(driver && lip)throw Error('同时存在 ctMouthDriver 和 sdsLipSync，请先核对口型驱动');
  const attrs=driver?.attributes;
  const {profile,states}=driver?readProfile(attrs,initial):{};
  if(!replacements.length){
    for(const row of loops)states.get(row.key).loop=row.loop;
    return JSON.stringify(profile);
  }
  if(lip?.attributes?.morphName && lip.attributes.morphName!=='jawOpen')
    throw Error('无法核对自定义 sdsLipSync 口型名称，请使用完整配置');
  if(driver && (!RATES.includes(profile.hz) || !Object.hasOwn(MODES,attrs.mouthDriveMode) ||
    profile.states.some(s=>!Object.hasOwn(MODES,s.mode))))throw Error('无法核对原口型模式或采样率');

  const type=components.model?.asset?'model':'render',modelId=components[type]?.asset;
  if(!modelId)throw Error('找不到角色模型，无法核对口型');
  const model=await loadTrack(runtime.assets,modelId,signal,type);
  const layout=morphLayout(model),analysis=new Map();
  // A hybrid state may borrow a curve from another clip, especially explain.
  for(const {id} of driver?rows:replacements){
    if(analysis.has(id))continue;
    const track=await loadTrack(runtime.assets,id,signal);
    if(signal?.aborted)throw Error('已取消');
    checkSlots(track,layout);
    if(lip && jawTracks(track,layout).length)
      throw Error('动画 #'+id+' 的 jawOpen 轨道与 sdsLipSync 冲突，请选择无冲突的 CTJawFree 副本');
    analysis.set(id,driver?analyzeTrack(track,layout,profile.hz):null);
  }
  if(!driver)return;
  const targets=rows.map(row=>({...row,mode:states.get(row.key)?.mode||attrs.mouthDriveMode}));
  const config=mouthConfig({...profile,mouthDriveMode:attrs.mouthDriveMode},targets,Object.fromEntries(analysis));
  const updated=JSON.parse(config.profileV1);
  profile.states=updated.states.map(s=>({...states.get(s.name),...s}));
  profile.curves=updated.curves.map((c,i)=>{
    // A rebound clip may keep its state but have different samples. Carry
    // extra fields by curve identity first and by its previous state second.
    const owner=updated.states.find(s=>s.curve===i && states.get(s.name)?.curve>=0);
    const old=profile.curves.find(x=>x?.duration===c.duration && x.bytes===c.bytes)
      ?? profile.curves[states.get(owner?.name)?.curve];
    return {...old,...c};
  });
  return JSON.stringify(profile);
}
