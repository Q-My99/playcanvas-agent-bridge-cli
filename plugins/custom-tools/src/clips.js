import {stripJaw, morphLayout, jawTracks, voiceLayout, reorderModel, readGlb} from './jaw.js';
import {inspectMorphNormals,repairMorphNormals} from './morph-normals.js';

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
export function compareTracks(source,copy,layout,destination=layout,hiddenPaths=null) {
  function paths(track,nodes) {
    const map=new Map();
    for (const curve of track.curves) for (const path of curve.paths) {
      const prop=path.propertyPath[0];
      const target=!hiddenPaths && /^weight\.\d+$/.test(prop)
        ? 'weight.name.'+nodes.get(path.entityPath.at(-1))?.[Number(prop.slice(7))] : prop;
      if (!hiddenPaths && target==='weight.name.jawOpen') continue;
      const key=JSON.stringify([path.entityPath,path.component,target]);
      if (map.has(key)) throw Error('重复动画路径 '+key);
      map.set(key,curve);
    }
    return map;
  }
  const a=paths(source,layout),b=paths(copy,destination);
  // Prop copies must keep *all* original samples, including keyed speech.
  if(hiddenPaths)for(const path of hiddenPaths) {
    const key=JSON.stringify([path,'graph','localScale']),curve=b.get(key);
    const times=copy.inputs[curve?.input]?.data,values=copy.outputs[curve?.output]?.data;
    if(a.has(key)||!curve||![0,1].includes(curve.interpolation)||!times?.length||
      times[0]!==0||times[times.length-1]!==source.duration||
      times.some((t,i)=>!Number.isFinite(t)||(i>0&&t<=times[i-1]))||
      !values||values.length!==times.length*3||!values.every(x=>x===0))
      throw Error('导入后未能验证道具隐藏轨道 '+path.at(-1));
    b.delete(key);
  }
  if ((!hiddenPaths && jawTracks(copy,destination).length) || source.duration!==copy.duration || a.size!==b.size)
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

export async function readBytes(a,signal) {
  const controller=new AbortController(),cancel=()=>controller.abort();
  if(signal?.aborted)throw Error('已取消');
  signal?.addEventListener('abort',cancel,{once:true});
  const timer=setTimeout(cancel,30000);
  try {
    const response=await fetch(a.getFileUrl(),{cache:'no-cache',signal:controller.signal});
    if (!response.ok) throw Error();
    return await response.arrayBuffer();
  }catch {
    throw Error('无法读取资源 #'+a.id+'，请核对文件及网络后重试');
  }finally{
    clearTimeout(timer);
    signal?.removeEventListener('abort',cancel);
  }
}
async function digest(buffer) {
  const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',buffer));
  return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
}

export async function normalReport(runtime,id,signal) {
  const model=runtime.assets.get(id);
  if(model?.type!=='model')throw Error('主模型不存在');
  const bytes=await readBytes(model,signal);
  const report=inspectMorphNormals(bytes);
  return {...report,id,hash:await digest(bytes)};
}

// A server may regenerate normals during import. Check the actual derivative,
// including unrelated targets, before binding or changing any material slots.
function modelSignature(buffer) {
  const {data:d}=readGlb(buffer);
  const attributes=attrs=>Object.keys(attrs).sort().map(key=>[key,d.accessors[attrs[key]].count]);
  const meshes=d.meshes.map(mesh=>mesh.primitives.map(p=>[
    attributes(p.attributes),d.accessors[p.indices]?.count,mesh.extras?.targetNames,p.targets?.map(attributes)
  ]));
  const bones=d.skins?.map(skin=>skin.joints.map(index=>d.nodes[index]?.name));
  return JSON.stringify([meshes,bones]);
}

export async function importGlbCopy({assets,registry,id,type,dir,parentId,out,guard,created,verify}) {
  guard();
  const parent=assets.get(parentId);
  if (parent?.get('type')!=='folder') throw Error('缺少输出目录');
  const hash=await digest(out);
  const filename=dir+'_'+id+'_'+hash.slice(0,12)+'.glb';
  guard();
  const directories=()=>assets.list().filter(a=>a.get('path')?.at(-1)===parentId &&
    a.get('name')?.toLowerCase()===dir.toLowerCase());
  const dirs=directories();
  if(dirs.length>1 || (dirs.length && (dirs[0].get('type')!=='folder'||dirs[0].get('name')!==dir)))
    throw Error(dir+' 目录重名，请先整理');
  let folder=dirs[0];
  if (!folder) {
    folder=await assets.createFolder({name:dir,folder:parent});
    created.push(Number(folder.get('id')));
  }
  guard();
  const group=Number(folder.get('id'));
  const checkFolder=()=>{
    const current=directories();
    if(!group || assets.get(parentId)!==parent || assets.get(group)!==folder || current.length!==1 ||
      current[0]!==folder || folder.get('name')!==dir || folder.get('type')!=='folder')
      throw Error('无法确认副本目录 '+dir);
  };
  checkFolder();
  const sources=()=>assets.list().filter(a=>a.get('path')?.includes(group) && a.get('type')==='scene' &&
    a.get('name')?.toLowerCase()===filename.toLowerCase());
  const matches=sources();
  if(matches.length>1 || (matches.length && matches[0].get('name')!==filename))
    throw Error('存在同名副本冲突，请检查 '+dir);
  let scene=matches[0];
  if (!scene) {
    const prior=new Set(assets.list().map(a=>Number(a.get('id'))));
    const file=new File([out],filename,{type:'model/gltf-binary'});
    scene=await assets.upload({name:filename.slice(0,-4),type:'scene',filename,file,folder,preload:false},
      {useContainers:false,createFBXFolder:true,overwriteTexture:false,overwriteAnimation:false,
        overwriteModel:false,overwriteMaterial:false,useGlb:true,animUseFbxFilename:true});
    if (!scene) throw Error('未收到导入结果，请检查 '+dir+' 目录');
    if(prior.has(Number(scene.get('id'))))throw Error('导入返回已有资源，请检查 '+dir);
    created.push(Number(scene.get('id')));
  }
  const sourceId=Number(scene.get('id'));
  function readOutput(){
    checkFolder();
    const current=sources();
    if(!sourceId || assets.get(sourceId)!==scene || scene.get('name')!==filename ||
       current.length!==1 || current[0]!==scene)throw Error('副本来源或目录已变化 #'+sourceId);
    if (scene.get('task')==='failed') throw Error('服务器导入失败 #'+sourceId);
    const children=assets.list().filter(a=>Number(a.get('source_asset_id'))===sourceId && a.get('path')?.includes(group));
    const output=children.filter(a=>a.get('type')===type);
    if (output.length>1) throw Error('导入得到多个候选资源 #'+sourceId);
    return {children,child:output[0]};
  }
  for (let attempt=0;attempt<240;attempt++) {
    guard();
    const {child}=readOutput(),cid=Number(child?.get('id'));
    if (child && registry.get(cid) && !scene.get('task')) {
      const hash=child.get('file.hash');
      const resource=await loadTrack(registry,cid,undefined,type);
      // A server reimport, move or duplicate can arrive during either await.
      function checkOutput(){
        guard();
        const output=readOutput(),loaded=registry.get(cid);
        if(scene.get('task') || output.child!==child || assets.get(cid)!==child ||
           child.get('file.hash')!==hash || loaded?.resource!==resource ||
           (loaded.file?.hash && hash && loaded.file.hash!==hash))
          throw Error('导入副本已变化或尚未同步 #'+cid);
        return output.children;
      }
      await verify(resource,child,checkOutput(),cid,checkOutput);
      checkOutput();
      return cid;
    }
    await new Promise(resolve=>setTimeout(resolve,300));
  }
  throw Error('导入超时，请稍后重试 #'+sourceId);
}

// Use the same scene conversion as the self-hosted editor. It emits model
// and animation assets. Only verified derivatives are referenced by the role.
export async function prepareClips({assets,runtime,modelId,ids,folderId,guard,progress,created,
  repairJaw=true,normals,roleFolderId=folderId}) {
  const registry=runtime.assets, original=registry.get(modelId);
  const layout=morphLayout(original.resource);
  const replacements=new Map();
  const selected=repairJaw?[...new Set(ids)]:[];
  const conflicts=repairJaw?await inspectClips(runtime,modelId,selected):[];
  if (!conflicts.length && !normals) return {modelId,replacements};
  const moveJaw=conflicts.length>0 && [...layout.values()].some(x=>x.includes('jawOpen') && x.at(-1)!=='jawOpen');
  const destination=moveJaw?voiceLayout(layout):layout;
  // Reject ambiguous numeric tracks before uploading anything.
  for (const id of conflicts.length?selected:[]) {
    const track=registry.get(id).resource;
    if (!conflicts.includes(id)) compareTracks(track,track,layout,destination);
    if (conflicts.includes(id) && Object.keys(assets.get(id).get('data.events')||{}).length)
      throw Error('动画含事件，为避免丢失请先在源文件移除 jawOpen #'+id);
  }
  async function convert(id,type,transform) {
    guard();
    const fix=type==='model' && normals;
    const dir=fix?'CTMorphNormals':'CTJawFree',parentId=fix?roleFolderId:folderId;
    const src=assets.get(id);
    const version=src.get('file.hash');
    const input=await readBytes(registry.get(id));
    if(fix && (normals.id!==id || normals.hash!==await digest(input)))throw Error('主模型已变更，请重新检测表情法线');
    const out=transform(input,layout);
    const guardSource=()=>{
      guard();
      if (src.get('file.hash')!==version) throw Error('资源已变动，请重新扫描');
    };
    return importGlbCopy({assets,registry,id,type,dir,parentId,out,guard:guardSource,created,
      async verify(resource,child,children,cid,checkOutput){
        if (type==='animation') {
          compareTracks(registry.get(id).resource,resource,layout,destination);
          // Suppress preload of the metadata-only geometry produced alongside the clip.
          for (const m of children) if (m.get('type')==='model' && m.get('preload')) m.set('preload',false);
        } else {
          const actual=morphLayout(resource);
          if (resource.meshInstances.length!==original.resource.meshInstances.length ||
              [...destination].some(([key,names])=>JSON.stringify(actual.get(key))!==JSON.stringify(names)))
            throw Error('模型网格或表情顺序不一致 #'+cid);
          if(fix) {
            const copy=await readBytes(registry.get(cid));
            checkOutput();
            if(modelSignature(copy)!==modelSignature(out) || inspectMorphNormals(copy).issues.length)
              throw Error('导入后网格或表情法线不符合预期，已停止绑定 #'+cid);
            if(assets.get(id)?.get('file.hash')!==version)throw Error('主模型已变更，请重新检测');
          }
          const wanted=src.get('data.mapping')||[], mapping=child.get('data.mapping')||[];
          if (wanted.length!==mapping.length) throw Error('材质槽数不一致 #'+cid);
          if (JSON.stringify(mapping)!==JSON.stringify(wanted)) {
            if (mapping.some(m=>m.material!=null)) throw Error('副本材质已有修改，请检查 #'+cid);
            child.set('data.mapping',structuredClone(wanted),{history:true});
            if(JSON.stringify(child.get('data.mapping'))!==JSON.stringify(wanted))throw Error('材质映射回读失败 #'+cid);
          }
        }
      }
    });
  }
  for (const id of conflicts) {
    progress('保留眨眼和身体动作 · '+assets.get(id).get('name'));
    replacements.set(id,await convert(id,'animation',stripJaw));
  }
  if (moveJaw || normals) {
    progress(normals?'生成表情法线修复副本，核对表情与材质':'为语音预留 jawOpen，核对模型和材质');
    modelId=await convert(modelId,'model',input=>{
      const fixed=normals?repairMorphNormals(input):input;
      if(normals && fixed===input)throw Error('未检出需修复的表情法线，请重新检测');
      return moveJaw?reorderModel(fixed,layout):fixed;
    });
  }
  guard();
  return {modelId,replacements};
}
