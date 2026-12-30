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
const arrayFields={sdsAudioPlayer:'slots',ctHumanTest:'audioSources'};
export const filename=name=>name==='blinkEyes'?'BlinkEyes.js':name+'.js';
export const normal=text=>text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
export const idOf=a=>Number(a.get('id'));
export const facingUpgrade='面向相机需要新版 ctAnimVariants。请在「工程依赖注入」中备份升级并重新解析。';
export const labTemplate=text=>/__LAB_(?:MARKUP|SAMPLE|ACTIONS|CAMERA|FACE)__/.test(text||'');
export function extraFields(name,meta){
  return Object.keys(meta?.attributes||{}).filter(k=>!Object.hasOwn(schema[name]||{},k));
}
export function problems(name,meta) {
  const attrs=meta?.attributes||{};
  // Older projects remain usable with camera facing off. An existing field
  // with the wrong type still constitutes an incompatible registration.
  const errors=Object.entries(schema[name]||{}).filter(([k,t])=>attrs[k]?.type!==t &&
    !(name==='ctAnimVariants'&&k==='faceCamera'&&!attrs[k])).map(([k,t])=>k+' ('+t+')');
  for(const field of Object.keys(schema[name]||{})){
    const array=arrayFields[name]===field;
    if(attrs[field] && !!attrs[field].array!==array)errors.push(field+(array?' 必须为数组':' 不能为数组'));
  }
  return errors;
}

// Parse literal registrations without running project code. A source hint
// can prevent duplicate creation but never substitutes for Editor metadata.
export function inspectJs(text) {
  const version=text.slice(0,1200).match(/(?:version\s*[:=]\s*|Custom Tools\s+|@version\s+)v?(\d+\.\d+(?:\.\d+)?(?:[-+][\w.-]+)?)/i)?.[1];
  const runtimeVersion=text.match(/use tiny-runtime v(\d+\.\d+\.\d+(?:[-+][\w.-]+)?)/i)?.[1];
  const calls=[],events=new Set(),uses=new Set(),assetIds=new Set();
  const literal=n=>n?.type==='Literal'?n.value:n?.type==='TemplateLiteral'&&!n.expressions.length?n.quasis[0].value.cooked:null;
  const property=n=>n?.computed?literal(n.property):n?.property?.name;
  const engine=n=>n?.type==='Identifier' && n.name==='pc' ||
    n?.type==='MemberExpression' && ['window','globalThis','self'].includes(n.object?.name) && property(n)==='pc';
  const registration=n=>n?.type==='MemberExpression' && engine(n.object) &&
    ['createScript','registerScript'].includes(property(n)) && property(n);
  const fields=[],reassigned=new Set();
  let dynamic=false,nonClassic=false,anim,animFacing;
  const stack=[[parse(text,{ecmaVersion:'latest',sourceType:'script',allowHashBang:true})]];
  while(stack.length) {
    const [node,surrounding]=stack.pop();
    const scope=node.type==='Program'||node.type==='BlockStatement'?node:surrounding;
    if(node.type==='VariableDeclarator'||node.type==='AssignmentExpression'){
      const left=node.id||node.left,right=node.init||node.right;
      // Indirect calls cannot be safely rewritten at a literal call site.
      if(registration(right) || (engine(right) && left.type==='ObjectPattern' &&
          left.properties.some(p=>['createScript','registerScript'].includes(p.key?.name||literal(p.key)))))dynamic=true;
      if(left.type==='Identifier' && right?.type==='CallExpression' && registration(right.callee)==='createScript' &&
         literal(right.arguments[0])==='ctAnimVariants')anim={name:left.name,scope,end:node.end};
      else if(left.type==='Identifier'&&right)reassigned.add(left.name);
    }
    if(node.type==='MemberExpression' && node.object?.type==='MemberExpression' && property(node.object)==='script'){
      const name=property(node);
      if(name && !['get','create','has'].includes(name))uses.add(name);
    }
    if(node.type==='CallExpression' && node.callee.type==='MemberExpression'){
      const method=property(node.callee),arg=literal(node.arguments[0]);
      if(method==='get' && property(node.callee.object)==='assets' && (typeof arg==='number'||typeof arg==='string'))assetIds.add(String(arg));
      if(typeof arg==='string') {
        if(method==='on'||method==='once')events.add(arg);
        if(['get','create','has'].includes(method) && property(node.callee.object)==='script')uses.add(arg);
      }
      const kind=registration(node.callee);
      if(kind){
        const classic=kind==='createScript',argument=node.arguments[classic?0:1],name=literal(argument);
        if(!classic)nonClassic=true;
        if(typeof name==='string' && name){
          const call={name,start:argument.start,end:argument.end};
          if(!classic)call.kind=kind;
          calls.push(call);
        }else dynamic=true;
      }
      const owner=node.callee.object;
      if(method==='add' && property(owner)==='attributes' && owner.object?.type==='Identifier')
        fields.push({owner:owner.object.name,scope,node,name:arg});
    }
    for(const child of Object.values(node)) {
      if(Array.isArray(child)){for(const v of child)if(v?.type)stack.push([v,scope]);}
      else if(child?.type)stack.push([child,scope]);
    }
  }
  // Metadata may still refer to the previous file revision. Only a direct
  // declaration on the registered constructor can confirm this capability.
  if(anim&&!dynamic&&!nonClassic&&!reassigned.has(anim.name)&&calls.filter(c=>c.name==='ctAnimVariants').length===1){
    const candidates=fields.filter(f=>f.owner===anim.name);
    const direct=candidates.filter(f=>f.scope===anim.scope && f.node.start>=anim.end &&
      f.scope.body.some(stmt=>stmt.expression===f.node)).map(f=>f.name);
    if(direct.includes('faceCamera'))animFacing=true;
    else if(direct.length===candidates.length && direct.every(n=>typeof n==='string') &&
      direct.includes('overrideEnabled') && direct.includes('rulesV1'))animFacing=false;
  }
  return {calls,version,runtimeVersion,dynamic,nonClassic,animFacing,events:[...events],uses:[...uses],assetIds:[...assetIds]};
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
    return blocked('duplicate','注册名冲突 '+name+' · '+(named.length?named.map(f=>'#'+f.id).join('、'):'请核对编辑器索引'));
  if(!provider && !direct && !sameFile.length)
    return {...result,auto:Object.hasOwn(sources,name)};
  if(!provider && !direct) {
    if(sameFile.length>1 || sameFile[0].registered.length || sameFile[0].info?.calls)
      return blocked('filename',filename(name)+' 文件名已占用，未找到对应注册名 '+name);
    return {...result,code:'parse',message:'待解析 '+name,parseId:sameFile[0].id,auto:true};
  }
  if(provider?.info?.nonClassic && !provider.registered.includes(name))
    return blocked('incompatible','检测到类脚本注册 '+name+'，请先核对原脚本，避免重复注册');
  if(provider && !provider.registered.includes(name))
    return {...result,code:'parse',message:'待解析 '+name,parseId:provider.id,auto:true};
  const asset=provider?.asset||lookup;
  const attrs=asset.get('data.scripts.'+name+'.attributes');
  const meta=asset.get('data.scripts.'+name);
  const errors=problems(name,{attributes:attrs||meta?.attributes});
  if(name==='ctAnimVariants')result.canFaceCamera=(attrs||meta?.attributes)?.faceCamera?.type==='boolean';
  const info=provider?.info;
  const builtin=Object.hasOwn(sources,name) && info?.text!=null && normal(info.text)===normal(sources[name]);
  Object.assign(result,{id:idOf(asset),hash:asset.get('file.hash'),builtin,errors});
  if(name==='ctHumanTest' && labTemplate(info?.text))
    return blocked('unbuilt','检测到未组装的测试台源码，请备份升级为完整 ctHumanTest.js');
  if(name==='ctAnimVariants'&&info?.animFacing!==undefined&&info.animFacing!==result.canFaceCamera){
    result.canFaceCamera=false;
    return blocked('stale','ctAnimVariants 源码与面向相机属性不同步，请重新解析');
  }
  if(errors.length)return blocked('incompatible',name+' 属性不兼容 · '+errors.join('、'));
  if(info?.syntaxError)return blocked('syntax',name+' 源码解析失败，请先检查脚本');
  if(info?.calls && !info.dynamic && !provider.hints.includes(name))
    return blocked('stale',name+' 源码与注册信息不一致，请重新解析');
  if(asset.get('preload')===false){
    if(info?.readError)return blocked('unreadable',name+' #'+result.id+' 源码不可读，无法核实预加载');
    return blocked('preload',name+' #'+result.id+' 未开启预加载');
  }
  const original=name==='blinkEyes' && provider && standardBlink(provider);
  return {...result,ready:true,code:'ready',message:builtin?'与内置版一致':original?'标准工程原版':info?.text && Object.hasOwn(sources,name)?'项目版 · 属性兼容':'属性兼容'};
}

export function neededIssues(report,required) {
  return required.map(n=>report.rows[n]).filter(x=>x && !x.ready && !x.auto).map(x=>x.message);
}

// A registered script can still be too old for the test UI. Keep the build
// gate and the dependency screen on the same source/metadata check.
export function labStatus(row,expected=sources.ctHumanTest){
  if(!row||row.code==='missing')return {kind:'install'};
  const f=row.named[0];
  if(row.code!=='duplicate'&&(f?.info?.readError||f?.info?.syntaxError))
    return {kind:'check',message:'无法核对测试台脚本 #'+f.id+'，请检查文件内容和访问权限后重新检测。'};
  if(row.code==='duplicate'||!f?.preload||!f.registered.includes('ctHumanTest')||!f.info?.text)
    return {kind:'check',message:'请在「工程依赖注入」核对测试脚本的重名、预加载和注册信息 '+row.candidates.map(x=>'#'+x.id).join('、')};
  if(normal(f.info.text)!==normal(expected))return {kind:'update',id:f.id,
    message:'测试台脚本 #'+f.id+' 与插件版本不同。请在「工程依赖注入」中核对并选择「备份升级…」，再重新构建数字人测试场景。'};
  if(!row.ready)return {kind:'check',message:row.message+'，请在「工程依赖注入」重新解析 #'+f.id};
  return {kind:'current',id:f.id};
}

export function updateNotices(report,needsFacing=false){
  const {ctHumanTest:lab,ctAnimVariants:anim}=report.rows;
  const result=[];
  if(lab?.code!=='missing' && lab && (lab.named[0]?.info||report.scenes||lab.code==='duplicate')){
    const status=labStatus(lab);
    if(status.kind==='update'||status.kind==='check')result.push({
      row:lab,kind:status.kind,title:'数字人测试台',
      label:status.kind==='update'?'构建前需更新':'构建前需检查',
      reason:status.kind==='update'?'测试台与插件版本不同，更新后才能构建数字人测试场景。不会阻止生成数字人。':status.message
    });
  }
  if(anim?.ready && anim.canFaceCamera===false)result.push({
    row:anim,kind:needsFacing?'required':'optional',title:'动作控制',label:needsFacing?'当前设置需更新':'可选更新',
    reason:needsFacing?'已选择「接管动作时面向相机」。请先更新动作控制，或关闭此选项再生成。':
      '现有动作可以继续使用。需要「接管动作时面向相机」时再更新。'
  });
  return result;
}

// Entity scripts are keyed by type, not asset id. Never attribute such a
// reference to just one of several JavaScript files providing the same name.
export function referenceIndex(files,records) {
  const byName=new Map(),byId=new Map(),allNames=new Set(driverNames),facing=new Set(),mounted=new Set();
  for(const f of files){
    byId.set(String(f.id),new Set());
    for(const name of [...f.registered,...f.hints])allNames.add(name);
  }
  function visit(o,label) {
    if(o==null)return;
    if(typeof o!=='object'){byId.get(String(o))?.add(label);return;}
    if(o.script?.scripts)for(const key of Object.keys(o.script.scripts)){
      if(key==='ctAnimVariants' && o.script.scripts[key]?.attributes?.faceCamera===true)facing.add(label);
      if(!allNames.has(key))continue;
      mounted.add(key);
      if(!byName.has(key))byName.set(key,new Set());
      byName.get(key).add(label);
    }
    for(const [key,v] of Object.entries(o)){
      // A script may use "children" or "parent" for asset attributes too.
      if(o.resource_id!=null && ['resource_id','parent','children','template_ent_ids'].includes(key))continue;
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
  return {byName,byId,facing,mounted};
}


export function differences(r) {
  if(r.named.length<2)return [];
  const attrs=r.named.map(f=>f.asset.get('data.scripts.'+r.name+'.attributes')||{});
  const names=new Set(attrs.flatMap(a=>Object.keys(a)));
  const result=[];
  for(const key of names){
    const values=attrs.map(a=>a[key]?a[key].type+(a[key].array?'[]':'')+' '+(JSON.stringify(a[key].default)??'未设'):'缺少');
    if(new Set(values).size>1)result.push([key,...values]);
  }
  const events=r.named.map(f=>f.info?.events?.filter(n=>!['destroy','enable','disable','attr'].includes(n)&&!n.startsWith('attr:')).sort().join('、')??'未知');
  if(new Set(events).size>1)result.push(['事件监听',...events.map(e=>e||'未发现')]);
  return result;
}
