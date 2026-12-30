import {loadTrack,readBytes,importGlbCopy,compareTracks} from './clips.js';
import {detectProps} from './prop-detection.js';
import {addHiddenTracks,forSceneImport} from './prop-glb.js';
import {resolveRows} from './core.js';

const folderName='CTAnimationFix';
const tag='ct-prop-verified-';
const validHash=value=>typeof value==='string'&&/^[^:\s]+$/.test(value);
export const verifiedTag=(modelId,modelHash,clipHash)=>tag+'v2-'+modelId+'-'+modelHash+':'+clipHash;
export function hasPropTag(a){
  const tags=a.get('tags');
  return Array.isArray(tags)&&tags.some(t=>typeof t==='string'&&t.startsWith(tag));
}
// Legacy tags identify generated assets, but never prove compatibility with
// the current skeleton. Reuse requires the exact model and clip revisions.
export function verifiedModels(a,assets){
  const tags=a.get('tags'),hash=a.get('file.hash');
  if(!Array.isArray(tags)||!validHash(hash)||Object.keys(a.get('data.events')||{}).length)return [];
  const ids=new Set();
  for(const t of tags){
    const id=typeof t==='string'?Number(/^ct-prop-verified-v2-([1-9]\d*)-/.exec(t)?.[1]):NaN;
    if(!Number.isSafeInteger(id))continue;
    const model=assets.get(id),modelHash=model?.get('file.hash');
    if(model?.get('type')==='model'&&validHash(modelHash)&&t===verifiedTag(id,modelHash,hash))ids.add(id);
  }
  return [...ids];
}
export const issueKey=issue=>JSON.stringify([issue.id,issue.path]);

// The generator never calls this service. Unassigned clips can demonstrate
// a prop's use (e.g. a custom gesture), but are never selected as targets.
export function propService(editor,runtime,same,scan){
  const assets=editor.api.globals.assets,registry=runtime.assets;
  function modelRevision(id){
    const model=assets.get(id),hash=model?.get('file.hash');
    return model?.get('type')==='model'&&validHash(hash)&&registry.get(id)?.file?.hash===hash?hash:null;
  }
  function stale(id){
    const editorHash=assets.get(id)?.get('file.hash'),loadedHash=registry.get(id)?.file?.hash;
    return !!(editorHash && loadedHash && editorHash!==loadedHash);
  }
  function snapshot(s) {
    const rows=resolveRows(s.rows).filter(r=>r.id && r.key).map(({key,id})=>({key,id}));
    const ids=new Set(rows.map(x=>x.id));
    for(const clip of [...s.catalog.clips].sort((a,b)=>a.id-b.id)){
      if(!ids.has(clip.id))rows.push({id:clip.id,key:clip.name+' #'+clip.id,sourceOnly:true});
    }
    const refs=[s.modelId,...new Set(rows.map(r=>r.id))].map(id=>{
      const a=assets.get(id);
      return [id,a?.get('type'),a?.get('file.hash'),a?.get('file.filename'),a?.get('source_asset_id'),
        a?.get('path'),a?.get('data.events'),a?.get('name'),stale(id),a&&verifiedModels(a,assets)];
    });
    return {rows,stamp:JSON.stringify([s.context,s.catalog.folder.id,s.catalog.graphFolder.id,rows,refs,modelRevision(s.modelId)])};
  }
  async function inspect(s,signal){
    const {rows,stamp}=snapshot(s),tracks=new Map();
    const model=registry.get(s.modelId)?.resource;
    if(!model?.graph||stale(s.modelId))throw Error('主模型暂不可用或尚未同步');
    const queue=[...new Set(rows.map(r=>r.id))];
    async function worker(){
      while(queue.length){
        if(signal?.aborted||!same(s))throw Error('检测已取消');
        const id=queue.shift();
        try{
          const track=await loadTrack(registry,id,signal);
          if(!stale(id))tracks.set(id,track);
        }
        catch{ /* The detector reports unreadable clips as skipped. */ }
      }
    }
    await Promise.all(Array.from({length:Math.min(queue.length,3)},worker));
    if(signal?.aborted||!same(s)||stamp!==snapshot(s).stamp)throw Error('动画已变化，请重新检测');
    const result=detectProps(model,rows,tracks);
    for(const issue of result.issues){
      const a=assets.get(issue.id);
      if(!modelRevision(s.modelId)){
        issue.repairable=false;
        issue.reason='主模型版本尚未同步，请重新检测';
      }else if(!a?.get('file.hash') || !/\.glb$/i.test(a.get('file.filename')||'') ||
        Object.keys(a.get('data.events')||{}).length){
        issue.repairable=false;
        issue.reason='含动画事件或没有可核对的 GLB 文件，仅提示';
      }
    }
    return {...result,stamp,count:tracks.size};
  }
  async function copy(s,report,selected,progress){
    const folderId=s.catalog.folder.id,modelHash=modelRevision(s.modelId);
    function guard(){
      if(!same(s)||s.cancelled?.()||!editor.call('permissions:write'))throw Error('场景或编辑权限已变化');
      if(!s.confirmed || !modelHash || snapshot(s).stamp!==report.stamp)throw Error('模型或动画已变化，请重新检测');
    }
    guard();
    const current=scan(folderId);
    const allowed=new Set([...current.clips,...current.propClips.filter(c=>c.propFor.includes(s.modelId))].map(c=>c.id));
    if(!current.models.some(m=>m.id===s.modelId) || current.graphFolder.id!==s.catalog.graphFolder.id ||
       resolveRows(s.rows).some(r=>r.id&&!allowed.has(r.id)) ||
       snapshot({...s,catalog:current}).stamp!==report.stamp)
      throw Error('角色目录已变化，请重新检测');
    const fresh=await inspect(s);
    guard();
    const byId=new Map(),keys=new Set(selected);
    for(const issue of fresh.issues){
      if(!issue.repairable || !keys.delete(issueKey(issue)))continue;
      if(!byId.has(issue.id))byId.set(issue.id,[]);
      byId.get(issue.id).push(issue.path);
    }
    if(keys.size || !byId.size)throw Error('可修复项已变化，请重新检测');
    const copies=[],failures=[];
    for(const [id,paths] of byId){
      guard();
      const created=[];
      progress('核对道具隐藏轨道 · #'+id);
      try{
        const source=registry.get(id);
        if(!source?.resource || source.file?.hash!==assets.get(id)?.get('file.hash'))
          throw Error('动画版本不同步，请重新加载');
        const track=source.resource;
        const out=forSceneImport(addHiddenTracks(await readBytes(source),paths,track.duration));
        const cid=await importGlbCopy({assets,registry,id,type:'animation',dir:folderName,
          parentId:current.graphFolder.id,out,guard,created,
          verify(resource,child,children){
            // Conversion may turn preload back on even if the source has it off.
            // Don't change settings on a previously imported copy.
            for(const a of children){
              if(!created.includes(Number(a.get('source_asset_id'))) || !a.get('preload'))continue;
              if(!['model','animation'].includes(a.get('type')))continue;
              a.set('preload',false,{history:true});
              if(a.get('preload')!==false)throw Error('未能关闭副本预加载 #'+a.get('id'));
            }
            compareTracks(track,resource,null,null,paths);
            if(Object.keys(child.get('data.events')||{}).length)throw Error('副本已有自定义事件');
            const hash=child.get('file.hash');
            if(!validHash(hash))throw Error('副本版本尚未同步，请重试');
            guard();
            const tags=child.get('tags')||[],mark=verifiedTag(s.modelId,modelHash,hash);
            if(!tags.includes(mark))child.set('tags',[...tags,mark],{history:true});
            if(!verifiedModels(child,assets).includes(s.modelId))throw Error('未能标记已验证的副本');
          }});
        copies.push({id,cid});
      }catch(e){
        failures.push('#'+id+' · '+e.message+(created.length?'（请核对 #'+created.join('、#')+'）':''));
      }
    }
    guard();
    return {copies,failures};
  }
  return {inspect,copy,writable:()=>!!editor.call('permissions:write')};
}
