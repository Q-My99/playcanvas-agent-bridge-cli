import {parse} from 'acorn';
import {eventDefaults,NAV,navSuffix} from './variants.js';
import blink from '../runtime/BlinkEyes.js' with {type:'text'};
import mouth from '../runtime/ctMouthDriver.js' with {type:'text'};
import anim from '../runtime/ctAnimVariants.js' with {type:'text'};
import explain from '../runtime/ctExplainOnSpeech.js' with {type:'text'};
import {labSource} from './test-scene.js';

export const sources={blinkEyes:blink,ctMouthDriver:mouth,ctAnimVariants:anim,ctExplainOnSpeech:explain,ctHumanTest:labSource};
// Published source hash of the original Tween implementation (before lifecycle cleanup).
export const standardBlink=f=>f.hash?.toLowerCase?.()==='55818d397def01653c5cf3771107ac07' && f.registered.includes('blinkEyes');
export const runtimeNames=['sdsAudioPlayer','sdsAssistant','sdsLipSync'];
const fields=(type,names)=>Object.fromEntries(names.split(' ').map(name=>[name,type]));
const schema={
  sdsAudioPlayer:{slots:'json'},
  sdsAssistant:fields('number','walkSpeed runSpeed defaultMouthSpeed blendShapeScale'),
  sdsLipSync:{...fields('string','slotName morphName'),...fields('number','smoothFactor gain mouthSpeed'),
    debug:'boolean',useSimpleCycle:'boolean',fallbackAudioPlayerEntity:'entity'},
  blinkEyes:{...fields('string','leftEyeMorphName rightEyeMorphName'),...fields('number','blinkDelay blinkDuration blinkLoop')},
  ctMouthDriver:fields('string','mouthDriveMode profileV1'),
  ctExplainOnSpeech:{slotName:'string',releaseDelay:'number'},
  ctHumanTest:{preferred:'entity',audioSources:'json'},
  ctAnimVariants:{rulesV1:'string',overrideEnabled:'boolean',randomize:'boolean',autoExplain:'boolean',
    ...Object.fromEntries(Object.entries(eventDefaults).map(([k,v])=>[k,typeof v])),
    ...Object.fromEntries(Object.keys(NAV).flatMap(event=>[['receive'+navSuffix(event),'boolean'],['target'+navSuffix(event),'string']]))}
};
export const driverNames=Object.keys(schema);
export const filename=name=>name==='blinkEyes'?'BlinkEyes.js':name+'.js';
export const normal=text=>text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
export const idOf=a=>Number(a.get('id'));
export function problems(name,meta) {
  const attrs=meta?.attributes||{};
  const errors=Object.entries(schema[name]||{}).filter(([k,t])=>attrs[k]?.type!==t).map(([k,t])=>k+' ('+t+')');
  if(name==='sdsAudioPlayer' && attrs.slots && !attrs.slots.array)errors.push('slots 必须为数组');
  return errors;
}

// Parse literal registrations without running project code. A source hint
// can prevent duplicate creation but never substitutes for Editor metadata.
export function inspectJs(text) {
  const version=text.slice(0,1200).match(/(?:version\s*[:=]\s*|Custom Tools\s+|@version\s+)v?(\d+\.\d+(?:\.\d+)?(?:[-+][\w.-]+)?)/i)?.[1];
  const runtimeVersion=text.match(/use tiny-runtime v(\d+\.\d+\.\d+(?:[-+][\w.-]+)?)/i)?.[1];
  const calls=[],events=new Set(),uses=new Set(),assetIds=new Set();
  const property=n=>n?.computed?n?.property?.value:n?.property?.name;
  let dynamic=false;
  const stack=[parse(text,{ecmaVersion:'latest',sourceType:'script',allowHashBang:true})];
  while(stack.length) {
    const node=stack.pop();
    if(node.type==='MemberExpression' && node.object?.type==='MemberExpression' && property(node.object)==='script'){
      const name=property(node);
      if(name)uses.add(name);
    }
    if(node.type==='CallExpression' && node.callee.type==='MemberExpression'){
      const method=property(node.callee),arg=node.arguments[0]?.value;
      if(method==='get' && property(node.callee.object)==='assets' && (typeof arg==='number'||typeof arg==='string'))assetIds.add(String(arg));
      if(typeof arg==='string') {
        if(method==='on'||method==='once')events.add(arg);
        if(['get','create','has'].includes(method) && property(node.callee.object)==='script')uses.add(arg);
      }
    }
    if(node.type==='CallExpression' && node.callee.type==='MemberExpression' &&
       node.callee.object?.name==='pc' && (node.callee.computed?node.callee.property.value:node.callee.property.name)==='createScript') {
      const arg=node.arguments[0];
      const name=arg?.type==='Literal'?arg.value:arg?.type==='TemplateLiteral'&&!arg.expressions.length?arg.quasis[0].value.cooked:null;
      if(typeof name==='string' && name)calls.push({name,start:arg.start,end:arg.end});
      else dynamic=true;
    }
    for(const child of Object.values(node)) {
      if(Array.isArray(child)){for(const v of child)if(v?.type)stack.push(v);}
      else if(child?.type)stack.push(child);
    }
  }
  return {calls,version,runtimeVersion,dynamic,events:[...events],uses:[...uses],assetIds:[...assetIds]};
}

export function describeFile(a,assets,info) {
  const id=idOf(a),name=a.get('name'),file=a.get('file.filename')||name;
  const registered=Object.keys(a.get('data.scripts')||{});
  return {id,name,file,registered,hash:a.get('file.hash'),preload:a.get('preload')!==false,
    path:[...(a.get('path')||[]).map(i=>assets.get(Number(i))?.get('name')||i),name].join('/'),
    hints:info?.calls?.map(c=>c.name)||[],info,asset:a};
}

export function resolveScript(name,files,lookup,collision=false) {
  const sameFile=files.filter(f=>[f.file,f.name].some(n=>n?.toLowerCase()===filename(name).toLowerCase()));
  const named=files.filter(f=>f.registered.includes(name)||f.hints.includes(name));
  const indexed=lookup?.get?.('id');
  const direct=lookup?.get?.('data.scripts.'+name);
  const provider=named[0];
  const candidates=[...new Set([...named,...sameFile])];
  const result={name,candidates,named,ready:false,auto:false,code:'missing',message:'缺少脚本 '+name};
  const blocked=(code,message)=>({...result,code,message});
  const repeated=named.some(f=>f.hints.filter(k=>k===name).length>1);
  const mismatched=provider && indexed!=null && Number(indexed)!==provider.id;
  if(named.length>1 || repeated || mismatched || collision)
    return blocked('duplicate','注册名冲突 '+name+' · '+named.map(f=>'#'+f.id).join('、'));
  if(!provider && !direct && !sameFile.length)
    return {...result,auto:Object.hasOwn(sources,name)};
  if(!provider && !direct) {
    if(sameFile.length>1 || sameFile[0].registered.length || sameFile[0].info?.calls)
      return blocked('filename',filename(name)+' 文件名已占用，未找到对应注册名 '+name);
    return {...result,code:'parse',message:'待解析 '+name,parseId:sameFile[0].id,auto:true};
  }
  if(provider && !provider.registered.includes(name))
    return {...result,code:'parse',message:'待解析 '+name,parseId:provider.id,auto:true};
  const asset=provider?.asset||lookup;
  const attrs=asset.get('data.scripts.'+name+'.attributes');
  const meta=asset.get('data.scripts.'+name);
  const errors=problems(name,{attributes:attrs||meta?.attributes});
  const info=provider?.info;
  const builtin=Object.hasOwn(sources,name) && info?.text!=null && normal(info.text)===normal(sources[name]);
  Object.assign(result,{id:idOf(asset),hash:asset.get('file.hash'),builtin,errors});
  if(errors.length)return blocked('incompatible',name+' 属性不兼容 · '+errors.join('、'));
  if(provider && !provider.preload)return blocked('preload',name+' #'+provider.id+' 未开启预加载');
  if(info?.syntaxError)return blocked('syntax',name+' 源码解析失败，请先检查脚本');
  if(info?.calls && !info.dynamic && !provider.hints.includes(name))
    return blocked('stale',name+' 源码与注册信息不一致，请重新解析');
  const original=name==='blinkEyes' && provider && standardBlink(provider);
  return {...result,ready:true,code:'ready',message:builtin?'与内置版一致':original?'标准工程原版':info?.text && Object.hasOwn(sources,name)?'项目版 · 属性兼容':'属性兼容'};
}

export function neededIssues(report,required) {
  return required.map(n=>report.rows[n]).filter(x=>x && !x.ready && !x.auto).map(x=>x.message);
}

// Entity scripts are keyed by type, not asset id. Never attribute such a
// reference to just one of several JavaScript files providing the same name.
export function referenceIndex(files,records) {
  const byName=new Map(),byId=new Map(),allNames=new Set(driverNames);
  for(const f of files){
    byId.set(String(f.id),new Set());
    for(const name of [...f.registered,...f.hints])allNames.add(name);
  }
  function visit(o,label) {
    if(o==null)return;
    if(typeof o!=='object'){byId.get(String(o))?.add(label);return;}
    if(o.script?.scripts)for(const key of Object.keys(o.script.scripts)){
      if(!allNames.has(key))continue;
      if(!byName.has(key))byName.set(key,new Set());
      byName.get(key).add(label);
    }
    for(const [key,v] of Object.entries(o)){
      if(key==='resource_id'||key==='parent'||key==='children'||key==='template_ent_ids')continue;
      byId.get(key)?.add(label);
      visit(v,label);
    }
  }
  for(const f of files)for(const id of f.info?.assetIds||[])byId.get(id)?.add('脚本 '+f.name+' #'+f.id);
  for(const f of files)for(const name of f.info?.uses||[]) {
    if(!allNames.has(name)||f.registered.includes(name))continue;
    if(!byName.has(name))byName.set(name,new Set());
    byName.get(name).add('脚本 '+f.name+' #'+f.id);
  }
  for(const [label,data] of records)visit(data,label);
  return {byName,byId};
}


export function differences(r) {
  if(r.named.length<2)return [];
  const attrs=r.named.map(f=>f.asset.get('data.scripts.'+r.name+'.attributes')||{});
  const names=new Set(attrs.flatMap(a=>Object.keys(a)));
  const result=[];
  for(const key of names){
    const values=attrs.map(a=>a[key]?a[key].type+' '+(JSON.stringify(a[key].default)??'未设'):'缺少');
    if(new Set(values).size>1)result.push([key,...values]);
  }
  const events=r.named.map(f=>f.info?.events?.filter(n=>!['destroy','enable','disable','attr'].includes(n)&&!n.startsWith('attr:')).sort().join('、')??'未知');
  if(new Set(events).size>1)result.push(['事件监听',...events.map(e=>e||'未发现')]);
  return result;
}
