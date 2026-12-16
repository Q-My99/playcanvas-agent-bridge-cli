import {stripJaw, morphLayout, jawTracks, voiceLayout, reorderModel} from './jaw.js';

export async function loadTrack(registry,id,signal,type='animation') {
  const a=registry.get(id);
  if (!a || a.type!==type) throw Error('找不到资源 #'+id);
  if (signal?.aborted) throw Error('已取消');
  if (a.resource) return a.resource;
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>finish('加载超时'),20000);
    const cancel=()=>finish('已取消'), loaded=()=>finish(), failed=()=>finish('加载失败');
    function finish(msg) {
      clearTimeout(timer);a.off('load',loaded);a.off('error',failed);
      signal?.removeEventListener('abort',cancel);
      if (msg || !a.resource) reject(Error('动画 #'+id+' '+(msg||'无法加载')));
      else resolve(a.resource);
    }
    a.on('load',loaded);a.on('error',failed);
    signal?.addEventListener('abort',cancel,{once:true});
    try {registry.load(a);} catch (e){finish(e.message);}
  });
}

export async function inspectClips(runtime,modelId,ids,signal) {
  const model=runtime.assets.get(modelId)?.resource;
  if (!model) throw Error('请先加载主模型');
  const layout=morphLayout(model), conflicts=[];
  if (![...layout.values()].some(names=>names.includes('jawOpen'))) return conflicts;
  for (const id of new Set(ids)) {
    const track=await loadTrack(runtime.assets,id,signal);
    if (jawTracks(track,layout).length) conflicts.push(id);
  }
  return conflicts;
}

// Compare all remaining animation samples. Numeric source paths become named
// paths after repacking glTF's interleaved weights.
export function compareTracks(source,copy,layout,destination=layout) {
  function paths(track,nodes) {
    const map=new Map();
    for (const curve of track.curves) for (const path of curve.paths) {
      const prop=path.propertyPath[0];
      const target=/^weight\.\d+$/.test(prop)
        ? 'weight.name.'+nodes.get(path.entityPath.at(-1))?.[Number(prop.slice(7))] : prop;
      if (target==='weight.name.jawOpen') continue;
      const key=JSON.stringify([path.entityPath,path.component,target]);
      if (map.has(key)) throw Error('重复动画路径 '+key);
      map.set(key,curve);
    }
    return map;
  }
  const a=paths(source,layout),b=paths(copy,destination);
  if (jawTracks(copy,destination).length || source.duration!==copy.duration || a.size!==b.size)
    throw Error('副本口型、时长或曲线数量校验失败');
  // The importer normalizes quaternions back to float32.
  const equal=(x,y,epsilon=0)=>x.length===y.length && x.every((v,i)=>Math.abs(v-y[i])<=epsilon);
  for(const [key,x] of a) {
    const y=b.get(key);
    if (!y || x.interpolation!==y.interpolation ||
        !equal(source.inputs[x.input].data,copy.inputs[y.input].data) ||
        !equal(source.outputs[x.output].data,copy.outputs[y.output].data,
          x.paths[0].propertyPath[0]==='localRotation'?1e-6:0))
      throw Error('副本曲线数据不一致 '+key);
  }
  return a.size;
}

async function readBytes(a) {
  const response=await fetch(a.getFileUrl(),{cache:'no-cache'});
  if (!response.ok) throw Error('读取动画 #'+a.id+' 失败 HTTP '+response.status);
  return response.arrayBuffer();
}
async function digest(buffer) {
  const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',buffer));
  return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
}

// Use the same scene conversion as the self-hosted editor. It emits model
// and animation assets. Only verified derivatives are referenced by the role.
export async function prepareClips({assets,runtime,modelId,ids,folderId,guard,progress,created}) {
  const registry=runtime.assets, original=registry.get(modelId);
  const layout=morphLayout(original.resource), destination=voiceLayout(layout);
  const replacements=new Map();
  const selected=[...new Set(ids)];
  const conflicts=await inspectClips(runtime,modelId,selected);
  if (!conflicts.length) return {modelId,replacements};
  const parent=assets.get(folderId);
  if (parent?.get('type')!=='folder') throw Error('缺少输出目录');
  const moveJaw=[...layout.values()].some(x=>x.includes('jawOpen') && x.at(-1)!=='jawOpen');
  // Reject ambiguous numeric tracks before uploading anything.
  for (const id of selected) {
    const track=registry.get(id).resource;
    if (!conflicts.includes(id)) compareTracks(track,track,layout,destination);
    if (conflicts.includes(id) && Object.keys(assets.get(id).get('data.events')||{}).length)
      throw Error('动画含事件，为避免丢失请先在源文件移除 jawOpen #'+id);
  }
  guard();
  let folder=assets.list().find(a=>a.get('path')?.at(-1)===folderId &&
    a.get('type')==='folder' && a.get('name')==='CTJawFree');
  if (!folder) {
    folder=await assets.createFolder({name:'CTJawFree',folder:parent});
    created.push(Number(folder.get('id')));
  }
  const group=Number(folder.get('id'));
  async function convert(id,type,transform) {
    guard();
    const src=assets.get(id);
    const version=src.get('file.hash');
    const out=transform(await readBytes(registry.get(id)),layout);
    const hash=await digest(out);
    const filename='CTJawFree_'+id+'_'+hash.slice(0,12)+'.glb';
    guard();
    if (src.get('file.hash')!==version) throw Error('资源已变动，请重新扫描');
    let scene=assets.list().find(a=>a.get('path')?.includes(group) && a.get('type')==='scene' && a.get('name')===filename);
    if (!scene) {
      const file=new File([out],filename,{type:'model/gltf-binary'});
      scene=await assets.upload({name:filename.slice(0,-4),type:'scene',filename,file,folder,preload:false},
        {useContainers:false,createFBXFolder:true,overwriteTexture:false,overwriteAnimation:false,
          overwriteModel:false,overwriteMaterial:false,useGlb:true,animUseFbxFilename:true});
      if (!scene) throw Error('未收到导入结果，请检查 CTJawFree 目录');
      created.push(Number(scene.get('id')));
    }
    const sourceId=Number(scene.get('id'));
    for (let attempt=0;attempt<240;attempt++) {
      guard();
      if (scene.get('task')==='failed') throw Error('服务器导入失败 #'+sourceId);
      const children=assets.list().filter(a=>Number(a.get('source_asset_id'))===sourceId && a.get('path')?.includes(group));
      const output=children.filter(a=>a.get('type')===type);
      if (output.length>1) throw Error('导入得到多个候选资源 #'+sourceId);
      const child=output[0], cid=Number(child?.get('id'));
      if (child && registry.get(cid) && !scene.get('task')) {
        const resource=await loadTrack(registry,cid,undefined,type);
        guard();
        if (type==='animation') {
          compareTracks(registry.get(id).resource,resource,layout,destination);
          // Suppress preload of the metadata-only geometry produced alongside the clip.
          for (const m of children) if (m.get('type')==='model' && m.get('preload')) m.set('preload',false);
        } else {
          const actual=morphLayout(resource);
          if (resource.meshInstances.length!==original.resource.meshInstances.length ||
              [...destination].some(([key,names])=>JSON.stringify(actual.get(key))!==JSON.stringify(names)))
            throw Error('模型网格或表情顺序不一致 #'+cid);
          const wanted=src.get('data.mapping')||[], mapping=child.get('data.mapping')||[];
          if (wanted.length!==mapping.length) throw Error('材质槽数不一致 #'+cid);
          if (JSON.stringify(mapping)!==JSON.stringify(wanted)) {
            if (mapping.some(m=>m.material!=null)) throw Error('副本材质已有修改，请检查 #'+cid);
            child.set('data.mapping',structuredClone(wanted));
          }
        }
        return cid;
      }
      await new Promise(resolve=>setTimeout(resolve,300));
    }
    throw Error('导入超时，请稍后重试 #'+sourceId);
  }
  for (const id of conflicts) {
    progress('保留眨眼和身体动作 · '+assets.get(id).get('name'));
    replacements.set(id,await convert(id,'animation',stripJaw));
  }
  if (moveJaw) {
    progress('为语音预留 jawOpen，核对模型和材质');
    modelId=await convert(modelId,'model',reorderModel);
  }
  guard();
  return {modelId,replacements};
}
