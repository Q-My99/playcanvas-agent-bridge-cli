import fields from './face-fields.json';
import {problems} from './script-index.js';

const prefix='components.script.scripts.',order='components.script.order';
const changed=()=>{throw Error('测试角色或脚本参数已变动，请重新 Launch 后再调节。');};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function valid(field,value){
  return field.length===3?typeof value==='boolean':Number.isFinite(value)&&value>=field[1]&&value<=field[2];
}
function checkScript(g,name){
  const list=g.assets.list().filter(a=>a.get('type')==='script' && a.get('data.scripts.'+name));
  if(list.length!==1 || !list[0].get('preload') || problems(name,list[0].get('data.scripts.'+name)).length)
    throw Error(name+' 缺失、重名、未预加载或属性不兼容，请先检查工程依赖注入。');
}

// Only accept deltas against the values seen by this Launch. Never replace the whole Script component.
export async function writeFace(editor,{projectId,sceneId,branchId,request:r}){
  const g=editor.api.globals,scene=g.realtime.scenes.current;
  function target(){
    if(!editor.call('permissions:write'))throw Error('需要 TestScene 编辑权限。');
    const rig=g.entities.get(r.rig),model=g.entities.get(r.model);
    if(!scene?.loaded||scene!==g.realtime.scenes.current||scene.data?.name!=='TestScene'||
      String(scene.id)!==String(sceneId)||String(g.projectId)!==String(projectId)||g.branchId!==branchId||
      !rig?.get('tags')?.includes('custom-tools-human-test')||!rig.get(prefix+'ctHumanTest')||
      !model?.get(prefix+'sdsAssistant')||!model.get('components.anim')||
      (model.get('components.model.asset')??model.get('components.render.asset'))!==r.asset||
      (model.get('parent')!==r.role && r.role!==r.model))changed();
    return model;
  }
  const m=target(),ops=[];
  const setting=(path,to)=>ops.push({path,from:m.get(path),to});
  for(const [name,delta] of Object.entries(r.changes)){
    if(!Object.hasOwn(fields,name))changed();
    checkScript(g,name);
    const base=prefix+name,script=m.get(base),attach=name==='blinkEyes'&&r.attach===true;
    if(attach?script||m.get(order).includes(name):!script||script.enabled===false||!m.get(order).includes(name))changed();
    const profile=name==='ctMouthDriver'?JSON.parse(script.attributes.profileV1):null;
    if(profile&&profile.version!==1)changed();
    const attrs=profile||script?.attributes||{};
    const updates={};
    for(const [key,value] of Object.entries(delta)){
      const field=fields[name][key];
      if(!Object.hasOwn(fields[name],key)||!valid(field,value))throw Error('参数不在支持范围内。');
      const before=attrs[key]??(field.length===3?field[1]:field[4]);
      if(!attach && before!==r.before?.[name]?.[key])changed();
      updates[key]=value;
      if(!attach&&!profile)setting(base+'.attributes.'+key,value);
    }
    if(attach){
      if(Object.keys(updates).length!==3)changed();
      setting(base,{enabled:true,attributes:{leftEyeMorphName:'eyeBlinkLeft',rightEyeMorphName:'eyeBlinkRight',...updates}});
      const list=m.get(order).slice(),i=list.indexOf('ctAnimVariants');
      list.splice(i<0?list.length:i,0,name);
      setting(order,list);
    }
    if(profile)setting(base+'.attributes.profileV1',JSON.stringify({...profile,...updates}));
  }
  if(!ops.length)throw Error('没有待应用的参数。');
  function commit(undo){
    const entity=target(),list=undo?ops.slice().reverse():ops;
    const before=undo?'to':'from',after=undo?'from':'to';
    if(list.some(o=>!same(entity.get(o.path),o[before])))changed();
    const applied=[],history=entity.history,enabled=history.enabled;
    const set=(path,v)=>v===undefined?entity.unset(path):entity.set(path,structuredClone(v));
    history.enabled=false;
    try{
      for(const o of list){
        set(o.path,o[after]);applied.push(o);
        if(!same(entity.get(o.path),o[after]))throw Error('编辑器未接受该参数。');
      }
    }catch(e){
      for(const o of applied.reverse())set(o.path,o[before]);
      throw e;
    }finally{history.enabled=enabled;}
  }
  commit(false);
  g.history.add({name:'应用测试角色面部参数',undo:()=>commit(true),redo:()=>commit(false)});
  if(scene.whenNothingPending)await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('已写入编辑器，保存未确认，请检查 TestScene。')),10000);
    scene.whenNothingPending(()=>{clearTimeout(timer);resolve();});
  });
  if(ops.some(o=>!same(target().get(o.path),o.to)))changed();
  return {saved:true,model:r.model};
}
