import {facePolicy} from './core.js';
import {driverNames,runtimeNames,sources,normal,problems,inspectJs,differences,standardBlink} from './script-index.js';

function node(tag,text='',className=''){
  const e=document.createElement(tag);e.textContent=text;e.className=className;return e;
}
function button(text,click){
  const e=node('button',text,'ct-soft');e.type='button';e.onclick=click;return e;
}
const required=s=>facePolicy(s).order;
const ids=list=>list.map(x=>'#'+x).join('、');
function sourceLabel(f,name) {
  if(f.info?.readError)return '源码不可读';
  if(f.info?.syntaxError)return '无法静态解析';
  if(!f.info)return '等待读取';
  const version=(f.info.version?'v'+f.info.version:'未标版本')+(f.info.runtimeVersion?' · Tiny Runtime v'+f.info.runtimeVersion:'');
  if(!Object.hasOwn(sources,name))return version;
  const actual=normal(f.info.text),expected=normal(sources[name]);
  if(name==='blinkEyes' && standardBlink(f))return '标准工程原版 · 内置版修正销毁清理';
  if(actual===expected && name==='blinkEyes')return '标准工程版 · 与内置源码一致';
  if(actual===expected)return f.info.version?'内置版一致 · '+version:'内置版一致';
  const lines=actual.split('\n'),other=expected.split('\n');
  const first=lines.findIndex((line,i)=>line!==other[i]);
  return '与内置版不同 · '+version+' · 第 '+(first<0?lines.length+1:first+1)+' 行起';
}

export function dependencyView(el,api,locate,getState,run,refresh) {
  const service=api.dependencies;
  let serial=0,report=null,owner=null,scanning=false;
  const current=(s,n)=>getState()===s&&serial===n&&api.same(s);
  function note(text,tone='muted'){
    el.depNote.textContent=text;el.depNote.className='ct-dep-note '+tone;
  }
  function reset(){
    serial++;report=null;owner=null;scanning=false;
    el.depReview.hidden=true;el.depReview.replaceChildren();el.depList.replaceChildren();
    el.depFile.value='';note('');
  }
  function review(title,description,action,work){
    const box=el.depReview;
    box.hidden=false;
    const actions=node('div','','ct-dep-line');
    actions.append(button('取消，保留原状',()=>{box.hidden=true;box.replaceChildren();}),
      button(action,()=>{box.hidden=true;box.replaceChildren();execute(work);}));
    box.replaceChildren(node('b',title,'warn'),node('p',description),actions);
    box.scrollIntoView({block:'nearest'});
  }
  async function execute(work){
    const s=getState();
    if(!s || s!==owner)return;
    const n=++serial;scanning=false;
    note('正在检查并处理脚本…');
    const result=await run(s,work);
    if(current(s,n))await scan(result);
  }
  function confirmChange(r,mode,f) {
    try{
      const plan=service.changePlan(report,r.name,mode,f.id);
      const keep=mode==='keep';
      const detail=keep?'保留 #'+f.id+' 为 '+r.name+'。其余脚本保留 ID，改用独立注册名并关闭预加载。':
        '将 #'+f.id+' 更新为插件内置源码。原 ID 保留，项目定制不会自动合并。';
      const affected=plan.changes.map(c=>'#'+c.f.id+' → '+c.next).join('\n');
      review(keep?'核对重复注册':'核对脚本升级',
        [detail,affected,'先在原目录创建并校验 TXT 备份。所有按 '+r.name+' 挂载的对象都将使用保留版本。',
          ...(r.references||[]),'动态代码及外部引用需要自行确认。'].join('\n'),
        keep?'备份并隔离其他版本':'备份并原位升级',async state=>{
          const saved=await service.apply(state,plan);
          return '已核验 '+r.name+' #'+f.id+' · 文本备份 '+ids(saved);
        });
    }catch(e){note(e.message,'bad');}
  }
  function entry(r,needed) {
    const box=node('details','','ct-dep-entry');
    const duplicate=r.code==='duplicate';
    const tone=r.ready?'ok':r.auto?'info':needed||duplicate?'bad':'muted';
    const state=r.ready?'可用':duplicate?'重复注册 × '+r.named.length:r.code==='parse'?'待解析':
      r.code==='missing'?r.auto?'可补齐':'缺少运行库':r.code==='incompatible'?'属性不兼容':r.code==='preload'?'未预加载':'待核对';
    const head=node('summary');
    head.append(node('b',r.name),node('small',needed?'本次需要':'可选','muted'),node('span',state,tone));
    box.append(head);box.open=duplicate||(!r.ready&&!r.auto&&needed);
    if(!r.ready && !duplicate)box.append(node('p',r.message,r.auto?'muted':'warn'));
    if(duplicate) {
      const known=r.named.length>1 && r.named.every(f=>f.info?.text!=null && !f.info.readError);
      const identical=known && new Set(r.named.map(f=>normal(f.info.text))).size===1;
      const difference=r.named.length<2?'文件内部重复注册或索引不一致':known?(identical?'源码相同':'源码不同'):'源码尚未全部核实';
      box.append(node('p',difference+
        ' · 按注册名挂载，无法为单个实体指定文件 ID。'+(needed?'生成前须处理。':'本次未使用，不阻止生成。'),'warn'));
    }
    const diff=differences(r);
    if(diff.length){
      const details=node('details','','ct-dep-compare'),table=node('table'),wrap=node('div');
      details.open=diff.length<=5;
      details.append(node('summary','比较默认属性与事件 · '+diff.length+' 项差异'));
      for(const [i,values] of [['项目',...r.named.map(f=>'#'+f.id)],...diff].entries()){
        const row=node('tr');
        for(const value of values)row.append(node(i?'td':'th',value));
        table.append(row);
      }
      wrap.append(table);details.append(wrap);box.append(details);
    }
    if(r.references?.length)box.append(node('p','按注册名引用 · '+r.references.join('、'),'ct-dep-refs'));
    else if(duplicate && report?.scenes)box.append(node('p','已扫描范围内未发现按名称挂载。','muted'));
    for(const f of r.candidates) {
      const card=node('div','','ct-dep-asset'),line=node('div','','ct-dep-line');
      const registered=f.registered.includes(r.name);
      const errors=registered?problems(r.name,f.asset.get('data.scripts.'+r.name)):[];
      line.append(node('strong','#'+f.id+'  '+f.path,'grow'),button('定位',()=>locate(f.id)));
      card.append(line,node('div',[
        registered?'注册名匹配':f.hints.includes(r.name)?'源码声明，待解析':'仅文件同名',
        f.preload?'预加载':'未预加载',sourceLabel(f,r.name)
      ].join(' · '),'muted'));
      if(f.hash)card.append(node('code',f.hash,'muted'));
      if(errors.length)card.append(node('p','缺少或类型不符 · '+errors.join('、'),'bad'));
      if(f.references?.length)card.append(node('p','资产 ID 引用 · '+f.references.join('、'),'warn'));
      if(f.registered.length>1 || !registered)card.append(node('p','文件注册 · '+(f.registered.join('、')||'尚未解析'),'muted'));
      if(Object.hasOwn(sources,r.name) && registered && report?.scenes && !report.incomplete && f.info?.text){
        const mode=duplicate?'keep':'upgrade';
        if(duplicate || normal(f.info.text)!==normal(sources[r.name])){
          try{
            service.changePlan(report,r.name,mode,f.id);
            card.append(button(duplicate?'保留此版…':'备份升级…',()=>confirmChange(r,mode,f)));
          }catch(e){card.append(node('p',e.message,'muted'));}
        }
      }
      box.append(card);
    }
    if(!scanning && r.id && ['preload','incompatible','stale'].includes(r.code)) {
      const title=r.code==='preload'?'启用预加载':'重新解析';
      box.append(button(title+'…',()=>review(title+' #'+r.id,
        '将对整个项目中的 '+r.name+' 执行'+title+'。源码保持不变。',title,async state=>{
          await service.repairMetadata(state,r.name,r.id,report.signature);
          return '已核验 '+r.name+' #'+r.id;
        })));
    }
    if(r.auto && !scanning)box.append(button(r.parseId?'解析已有文件':'安装此脚本',()=>execute(async s=>{
      const after=await service.ensure(s,[r.name]);
      return '已核验 '+r.name+' #'+after.rows[r.name].id;
    })));
    return box;
  }
  function render(s) {
    if(!report||s!==owner)return;
    const requiredNow=required(s),rows=Object.values(report.rows);
    const conflicts=rows.filter(r=>r.code==='duplicate');
    const pending=rows.filter(r=>requiredNow.includes(r.name)&&!r.ready);
    const runtime=rows.find(r=>runtimeNames.includes(r.name)&&r.named.some(f=>f.info?.runtimeVersion))?.named.find(f=>f.info?.runtimeVersion)?.info.runtimeVersion;
    const repeated=new Map();
    for(const f of report.files){
      const key=f.file.toLowerCase();if(!repeated.has(key))repeated.set(key,[]);repeated.get(key).push(f);
    }
    const sameFiles=[...repeated.values()].filter(list=>list.length>1);
    el.depSummary.textContent=report.files.length+' 个脚本文件 · '+conflicts.length+' 组重复注册 · '+sameFiles.length+' 组文件同名'+
      (report.scenes?' · 已查 '+report.scenes+' 个场景':'');
    el.depRepair.disabled=scanning||!pending.some(r=>r.auto);
    el.depRuntime.disabled=scanning;
    const box=el.depList;box.replaceChildren();
    if(runtime)box.append(node('p','Tiny Runtime v'+runtime+' · 基础脚本由团队运行库提供','muted'));
    const checks=service.capabilities();
    box.append(node('p',checks.map(([name,ok])=>(ok?'✓ ':'缺少 ')+name).join('　'),checks.every(c=>c[1])?'ok':'warn'));
    if(report.incomplete)box.append(node('p',report.incomplete+'，已禁用改写操作。','warn'));
    for(const list of sameFiles) {
      if(conflicts.some(c=>list.every(f=>c.named.includes(f))))continue;
      const details=node('details');details.append(node('summary','同文件名 · '+list[0].file));
      for(const f of list)details.append(node('p','#'+f.id+' '+f.path+' · 注册 '+(f.registered.join('、')||'未知'),'muted'));
      box.append(details);
    }
    const unread=report.files.filter(f=>f.info?.readError||f.info?.syntaxError||f.info?.dynamic);
    if(unread.length)box.append(node('p','无法完全静态识别 · '+ids(unread.map(f=>f.id)),'warn'));
    for(const [label,items] of [
      ['重复注册',conflicts],
      ['Tiny Runtime',rows.filter(r=>!conflicts.includes(r)&&runtimeNames.includes(r.name))],
      ['数字人扩展',rows.filter(r=>!conflicts.includes(r)&&driverNames.includes(r.name)&&!runtimeNames.includes(r.name)&&
        (!['ctExplainOnSpeech','ctHumanTest'].includes(r.name)||r.candidates.length))]
    ]) {
      if(!items.length)continue;
      box.append(node('div',label,'ct-subtitle'));
      for(const r of items)box.append(entry(r,requiredNow.includes(r.name)));
    }
  }
  async function scan(result){
    const s=getState();if(!s || !api.same(s)){note('场景已变化，请关闭并重新打开配置。','bad');return;}
    const n=++serial;owner=s;scanning=true;
    el.depReview.hidden=true;el.depReview.replaceChildren();
    report=service.inventory();render(s);note('只读检测中 · 正在核对源码、模板与场景引用…');
    try{
      const audit=await service.inspect({...s,cancelled:()=>!current(s,n)},true);
      if(!current(s,n))return;
      report=audit;
      note(result?.text||'优先按注册名识别。确认处理前不会更改项目脚本。',result?.tone||'muted');
    }catch(e){if(current(s,n))note(e.message,'bad');}
    finally{if(current(s,n)){scanning=false;render(s);refresh();}}
  }
  el.depRescan.onclick=()=>scan();
  el.depRepair.onclick=()=>execute(async s=>{
    const names=required(s).filter(n=>report.rows[n]?.auto);
    const after=await service.ensure(s,names);
    return '已核验 '+names.map(n=>n+' #'+after.rows[n].id).join('、');
  });
  el.depRuntime.onclick=()=>el.depFile.click();
  el.depFile.onchange=async()=>{
    const file=el.depFile.files?.[0],s=getState(),n=serial;
    el.depFile.value='';
    if(!file||!s)return;
    try{
      const data=inspectJs(await file.text());if(!current(s,n))return;
      const names=data.calls.map(c=>c.name);
      if(!names.some(k=>runtimeNames.includes(k)))throw Error('未检测到 Tiny Runtime 的经典脚本注册');
      review('导入团队运行库',file.name+' · '+(data.version||'未标版本')+'\n'+names.join('、')+
          '\n仅使用可信团队文件。核对注册名和属性后才开启预加载，验证失败会尝试清理本次导入的资源。','确认导入',async state=>{
          await service.installRuntime(state,file,required(state));return '已核验团队运行库 '+file.name;
        });
    }catch(e){note(e.message,'bad');}
  };
  return {scan,reset,render};
}
