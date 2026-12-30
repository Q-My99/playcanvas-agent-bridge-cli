import {facePolicy} from './core.js';
import {backupPath,toolPath,knownToolSource} from './tool-folders.js';
import {driverNames,runtimeNames,sources,normal,problems,inspectJs,differences,standardBlink,updateNotices,labStatus} from './script-index.js';

function node(tag,text='',className=''){
  const e=document.createElement(tag);e.textContent=text;e.className=className;return e;
}
function button(text,click){
  const e=node('button',text,'ct-soft');e.type='button';e.onclick=click;return e;
}
const scopes={
  generate:{
    description:'创建数字人并绑定模型、动作与语音。口型和眨眼扩展按角色配置选用。',
    scripts:['sdsAudioPlayer','sdsAssistant','sdsLipSync','ctAnimVariants','blinkEyes','ctMouthDriver','ctExplainOnSpeech']
  },
  tune:{
    description:'读取现有角色和动画状态机。播放规则使用动作控制脚本，换绑动画时检查已有口型驱动。',
    scripts:['sdsAssistant','ctAnimVariants','sdsLipSync','ctMouthDriver'],required:['sdsAssistant','ctAnimVariants']
  },
  test:{
    description:'构建 TestScene 使用数字人测试台。带入角色时需要导览助手，自选动作测试还会用到动作控制。',
    scripts:['ctHumanTest','sdsAssistant','ctAnimVariants','sdsAudioPlayer','sdsLipSync','ctMouthDriver','blinkEyes'],required:['ctHumanTest']
  }
};
const required=(s,key=s.tool)=>scopes[key]?.required||facePolicy(s).order;
const allRequired=s=>[...new Set(Object.keys(scopes).flatMap(key=>required(s,key)))];
const titles={ctAnimVariants:'动作控制',ctHumanTest:'数字人测试台',blinkEyes:'眨眼',ctMouthDriver:'口型驱动',ctExplainOnSpeech:'讲解联动'};
const blinkChange='新版使用宿主 Tween 和首个 Morph 实例。已有手 K 眨眼时请先核对，避免叠加脚本眨眼。';
export function dependencyScope(report,s,key=s.tool||'generate'){
  const scope=scopes[key],needed=required(s,key);
  const rows=scope.scripts.map(name=>report.rows[name]).filter(row=>row&&(
    needed.includes(row.name)||row.candidates.length||row.ready||
    (key==='generate'&&row.name!=='ctExplainOnSpeech')||(key==='test'&&['ctAnimVariants','sdsAssistant'].includes(row.name))));
  const notices=updateNotices(report,key==='generate'&&s.eventOptions?.faceCamera).filter(n=>rows.includes(n.row));
  for(const row of rows){
    if(!row.ready||row.builtin||notices.some(n=>n.row===row)||!knownToolSource(row.named[0],row.name))continue;
    notices.push({row,kind:'optional',title:titles[row.name],label:'可选更新',
      reason:row.name==='blinkEyes'?blinkChange:'当前功能可用，可升级到插件配套版本。'});
  }
  const problems=rows.filter(r=>r.code==='duplicate'||(!r.ready&&(needed.includes(r.name)||r.mounted))||notices.some(n=>n.row===r));
  return {rows,needed,notices,problems,description:scope.description};
}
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
    el.depUpdates.hidden=el.depRetry.hidden=true;el.depUpdates.replaceChildren();
    el.depAll.onclick=null;el.depAll.disabled=true;el.depManual.hidden=true;el.depManual.open=false;
    el.depOrganize.hidden=true;el.depOrganize.replaceChildren();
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
    // Re-scan after the dependency transaction. Moving a script earlier
    // would invalidate its review signature or its rollback snapshot.
    const result=await run(s,async task=>{
      const text=await work({...task,deferOrganization:true});
      try{
        const {moved,issues}=await service.organize(task);
        return [text,moved.length?'已归类 '+moved.length+' 项资源，原 ID 已保留。':'',
          issues.length?'部分文件已跳过，请查看归类提示。':''].filter(Boolean).join(' · ')||'工具资源已归类。';
      }catch(e){
        throw Error([text,'归类未完成，请重新检测。'+e.message].filter(Boolean).join(' · '));
      }
    });
    if(current(s,n))await scan(result);
  }
  function confirmChange(r,mode,f) {
    try{
      const plan=service.changePlan(report,r.name,mode,f.id);
      const keep=mode==='keep';
      const title=titles[r.name]||'脚本';
      const detail=keep?'保留 #'+f.id+' 为 '+r.name+'。其余脚本保留 ID，改用独立注册名并关闭预加载。':
        '将先备份再更新 '+r.name+'，保留原资源 ID。无需重新生成数字人。若团队改过这份脚本，请先核对定制代码，升级不会自动合并。';
      const affected=plan.changes.map(c=>'#'+c.f.id+' → '+c.next+
        (c.backupId?' · 已有同版本备份 #'+c.backupId+'，校验通过后复用。':'')).join('\n');
      review(keep?'核对重复注册':'核对'+title+'更新',
        [detail,affected,'TXT 备份归入 '+backupPath+'，工具脚本归入 '+toolPath+'。以下引用会使用'+(keep?'保留':'更新后')+'的脚本。',
          ...(r.references||[]),'动态代码及外部引用需要自行确认。'].join('\n'),
        keep?'备份并隔离其他版本':'备份并原位升级',async state=>{
          const saved=await service.apply(state,plan);
          return '已核验 '+r.name+' #'+f.id+' · 文本备份 '+ids(saved);
        });
    }catch(e){note(e.message,'bad');}
  }
  function renderBatch(s,writable){
    const {depAll:button,depAllInfo:info,depManual:manual}=el;
    button.disabled=true;button.onclick=null;button.textContent='一键注入全部更新';
    manual.hidden=true;manual.replaceChildren();
    if(scanning||!report.scenes||report.incomplete){
      info.textContent=scanning?'正在检查所有工具的脚本和引用…':'检测未完成，请重新检测';
      return;
    }
    const plan=service.batchPlan(report,allRequired(s)),count=plan.items.length;
    if(plan.manual.length){
      manual.hidden=false;
      manual.append(node('summary','需单独处理 · '+plan.manual.length+' 项（不参与批量更新）'),
        ...plan.manual.map(text=>node('p',text,'muted')));
    }
    const status=count?'共用脚本只处理一次，确认后写入':plan.manual.length?'暂无可自动注入的脚本':'所有工具的依赖已就绪';
    info.textContent=!writable?'当前只读，无法注入':status+(plan.manual.length?' · '+plan.manual.length+' 项需单独处理':'');
    if(!count)return;
    button.textContent+='（'+count+'）';
    if(!writable)return;
    button.disabled=false;
    button.onclick=()=>{
      const lines=plan.items.map(({name,id,label,refs,backupId,action})=>label+' · '+titles[name]+' '+name+(id?' #'+id:'')+
        (backupId?' · 核验后复用备份 #'+backupId:'')+
        (name==='blinkEyes'&&action==='upgrade'?'\n'+blinkChange:'')+(refs.length?'\n引用 · '+refs.join('、'):''));
      review('核对全部工具的更新 · '+count+' 项',[
        ...lines,
        ...(plan.changes.length?['先核验全部 TXT 备份，再原位升级并保留资源 ID。备份目录为 '+backupPath+'。']:[]),
        '处理后自动归类工具脚本到 '+toolPath+'。动态代码及外部引用需自行确认。',
        ...(plan.manual.length?['以下依赖需单独处理，本次跳过。',...plan.manual]:[])
      ].join('\n'),'确认注入全部更新',async task=>{
        button.disabled=true;
        info.textContent='正在复核全部工具的脚本及引用…';
        const backups=await service.apply(task,plan,text=>{info.textContent=text;});
        return '已核验 '+count+' 项 · '+plan.items.map(i=>i.name+' #'+service.status(i.name).id).join('、')+
          (backups.length?' · 文本备份 '+ids(backups):'');
      });
    };
  }
  function renderUpdates(s,notices,writable){
    const box=el.depUpdates;
    box.replaceChildren();box.hidden=!notices.length;
    el.depRetry.hidden=s.tool!=='test'||!s.fromBuild||scanning||!writable||!report.scenes||labStatus(report.rows.ctHumanTest).kind!=='current';
    for(const {row:r,kind,title,label,reason} of notices){
      const item=node('div',null,'ct-dep-update'),info=node('div',null,'grow');
      item.dataset.update=r.name;item.dataset.kind=kind;
      const head=node('div',null,'ct-dep-line');
      head.append(node('b',title),node('span',label,'ct-update-label'));
      info.append(head,node('p',reason),node('small',r.name+(r.id?'  #'+r.id:''),'muted'));
      item.append(info);
      const f=r.named[0];
      let issue='';
      if(scanning)issue='正在核对引用…';
      else if(!service.capabilities()[0][1])issue='当前只读，请由有编辑权限的成员处理。';
      else if(!writable||!report.scenes||report.incomplete)issue='引用检查未完成，请重新检测。';
      else if(kind==='check')issue='请先核对下方的脚本详情。';
      else {
        try{
          service.changePlan(report,r.name,'upgrade',f.id);
          const reviewUpdate=button('查看更新',()=>confirmChange(r,'upgrade',f));
          reviewUpdate.setAttribute('aria-label','查看'+title+'更新');
          item.append(reviewUpdate);
        }catch(e){issue=e.message;}
      }
      if(issue){
        info.append(node('small',issue,'muted'));
        if(!scanning && writable && report.scenes && !report.incomplete){
          item.append(button('查看详情',()=>{
            const details=el.depList.querySelector('[data-script="'+r.name+'"]');
            if(details){details.open=true;details.scrollIntoView({block:'nearest'});}
          }));
        }
      }
      box.append(item);
    }
  }
  function entry(r,needed,writable,notice) {
    const box=node('details','','ct-dep-entry');
    box.dataset.script=r.name;
    const duplicate=r.code==='duplicate';
    const checking=scanning && r.name==='ctHumanTest' && r.ready && !r.named[0]?.info;
    const tone=notice?'warn':checking?'muted':r.ready?'ok':r.auto?'info':needed||duplicate?'bad':'muted';
    const state=duplicate?(r.named.length>1?'重复注册 × '+r.named.length:'注册冲突'):notice?notice.label:checking?'检查版本中':r.ready?'可用':r.code==='parse'?'待解析':
      r.code==='missing'?r.auto?'可补齐':'缺少运行库':r.code==='incompatible'?'属性不兼容':r.code==='preload'?'未预加载':'待核对';
    const head=node('summary');
    const use=r.name==='ctHumanTest'?'测试场景':notice?.kind==='optional'?'原版可用':needed?'本次需要':r.mounted?'已挂载':'可选';
    head.append(node('b',r.name),node('small',use,'muted'),node('span',state,tone));
    box.append(head);box.open=duplicate||(!r.ready&&!r.auto&&needed);
    if(!r.ready && !duplicate)box.append(node('p',r.message,r.auto?'muted':'warn'));
    if(notice && notice.kind!=='check')box.append(node('p',notice.reason,'warn'));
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
      if(writable && Object.hasOwn(sources,r.name) && registered && report?.scenes && !report.incomplete && f.info?.text){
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
    if(writable && r.id && ['preload','incompatible','stale'].includes(r.code)) {
      const title=r.code==='preload'?'启用预加载':'重新解析';
      box.append(button(title+'…',()=>review(title+' #'+r.id,
        '将对整个项目中的 '+r.name+' 执行'+title+'。源码保持不变。',title,async state=>{
          await service.repairMetadata(state,r.name,r.id,report.signature);
          return '已核验 '+r.name+' #'+r.id;
        })));
    }
    if(r.auto && writable)box.append(button(r.parseId?'解析已有文件':'安装此脚本',()=>execute(async s=>{
      const after=await service.ensure(s,[r.name]);
      return '已核验 '+r.name+' #'+after.rows[r.name].id;
    })));
    return box;
  }
  function render(s) {
    if(!report||s!==owner)return;
    const {needed:requiredNow,rows,notices,description}=dependencyScope(report,s);
    if(el.depIntro)el.depIntro.textContent=description;
    for(const button of el.depTools?.children||[]){
      const key=button.dataset.depTool,badge=button.querySelector('.ct-count');
      const {problems}=dependencyScope(report,s,key);
      button.setAttribute('aria-pressed',String(key===(s.tool||'generate')));
      badge.hidden=!problems.length;
      badge.textContent=problems.length;
      button.title=problems.map(r=>r.name+' · '+(r.ready?'有更新':r.message)).join('\n');
    }
    const conflicts=rows.filter(r=>r.code==='duplicate');
    const pending=rows.filter(r=>requiredNow.includes(r.name)&&!r.ready);
    const runtime=rows.find(r=>runtimeNames.includes(r.name)&&r.named.some(f=>f.info?.runtimeVersion))?.named.find(f=>f.info?.runtimeVersion)?.info.runtimeVersion;
    const repeated=new Map();
    for(const f of report.files){
      const key=f.file.toLowerCase();if(!repeated.has(key))repeated.set(key,[]);repeated.get(key).push(f);
    }
    const sameFiles=[...repeated.values()].filter(list=>list.length>1&&rows.some(r=>r.candidates.some(f=>list.includes(f))));
    el.depSummary.textContent='当前工具 '+rows.length+' 项依赖 · '+conflicts.length+' 组重复注册 · '+sameFiles.length+' 组文件同名'+
      (report.scenes?' · 已查 '+report.scenes+' 个场景':'');
    const checks=service.capabilities();
    const writable=!scanning&&checks[0][1]&&api.same(s);
    renderBatch(s,writable);
    renderUpdates(s,notices,writable);
    const plan=report.scenes&&!scanning?service.layout(report):{moves:[],issues:[]};
    const missing=pending.some(r=>r.auto);
    el.depRepair.disabled=!writable||(!missing&&!plan.moves.length);
    el.depRepair.textContent=missing?(plan.moves.length?'修复依赖并归类':'一键补齐所需脚本'):
      plan.moves.length?'归类已有资源（'+plan.moves.length+'）':'一键补齐所需脚本';
    const info=el.depOrganize;
    info.hidden=!plan.moves.length&&!plan.issues.length;
    info.replaceChildren();
    if(plan.moves.length){
      const details=node('details'),scripts=plan.moves.filter(m=>m.destination===toolPath).length;
      details.append(node('summary','全工程待归类 · '+scripts+' 个工具脚本、'+(plan.moves.length-scripts)+' 个备份'));
      for(const m of plan.moves)details.append(node('p',m.source+'  #'+m.id+' → '+m.destination+'/','muted'));
      info.append(details,node('p','修复后自动整理到 '+toolPath+' 和 '+backupPath+'，保留原资源 ID。','muted'));
    }
    for(const issue of plan.issues)info.append(node('p',issue,'warn'));
    el.depRuntime.disabled=!writable;
    const box=el.depList;box.replaceChildren();
    if(runtime)box.append(node('p','Tiny Runtime v'+runtime+' · 基础脚本由团队运行库提供','muted'));
    box.append(node('p','已有动画或测试台脚本时，请使用「备份升级」保留原 ID，避免把同名文件再次拖入 Assets。','muted'));
    if(!checks[0][1])box.append(node('p','当前仅可查看。获得编辑权限后请重新检测。','warn'));
    const visibleChecks=checks.filter(([name])=>s.tool!=='tune'||!['状态机','Template'].includes(name));
    box.append(node('p',visibleChecks.map(([name,ok])=>(ok?'✓ ':'缺少 ')+name).join('　'),visibleChecks.every(c=>c[1])?'ok':'warn'));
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
      ['数字人扩展',rows.filter(r=>!conflicts.includes(r)&&driverNames.includes(r.name)&&!runtimeNames.includes(r.name))]
    ]) {
      if(!items.length)continue;
      box.append(node('div',label,'ct-subtitle'));
      for(const r of items)box.append(entry(r,requiredNow.includes(r.name),writable,notices.find(n=>n.row===r)));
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
    finally{if(current(s,n)){
      scanning=false;render(s);refresh();
      if((result||s.fromBuild)&&el.depContent)el.depContent.scrollTop=0;
    }}
  }
  function selectTool(key){
    const s=getState();
    if(!s||s!==owner||s.tool===key||el.depBody?.inert)return;
    s.tool=key;el.depReview.hidden=true;el.depReview.replaceChildren();
    el.depFile.value='';el.depContent.scrollTop=0;
    if(!scanning)note('此处只补齐当前工具的依赖。顶部的「一键注入全部更新」覆盖全部工具。');
    render(s);
  }
  for(const b of el.depTools?.children||[])b.onclick=()=>selectTool(b.dataset.depTool);
  el.depRescan.onclick=()=>scan();
  el.depRepair.onclick=()=>execute(async s=>{
    const names=required(s).filter(n=>report.rows[n]?.auto);
    if(!names.length)return '';
    const after=await service.ensure(s,names);
    return '已核验 '+names.map(n=>n+' #'+after.rows[n].id).join('、');
  });
  el.depRuntime.onclick=()=>el.depFile.click();
  el.depFile.onchange=async()=>{
    const file=el.depFile.files?.[0],s=getState(),n=serial;
    el.depFile.value='';
    if(!file||!s)return;
    try{
      const text=await file.text(),data=inspectJs(text);if(!current(s,n))return;
      const names=data.calls.map(c=>c.name);
      if(names.length===1 && ['ctAnimVariants','ctHumanTest'].includes(names[0])){
        if(names[0]==='ctHumanTest')selectTool('test');
        const name=names[0],plan=service.extensionPlan(report,name,text),row=report.rows[name],stamp=report.signature;
        if(plan.action==='reuse'){note('已安装相同版本 '+name+' #'+plan.id+'，未创建副本。','ok');return;}
        if(plan.action==='upgrade'){confirmChange(row,'upgrade',row.named[0]);return;}
        const action=plan.action==='install'?'安装脚本':row.code==='preload'?'启用预加载':'重新解析';
        review(action+' · '+name,plan.id?'复用已有脚本 #'+plan.id+'，不新建同名文件。':
          '当前项目缺少 '+name+'，将安装一份已核对的内置脚本。',action,async state=>{
            if(stamp!==service.inventory().signature)throw Error('脚本列表有变，请重新检测');
            if(plan.action==='repair')await service.repairMetadata(state,name,plan.id,stamp);
            else await service.ensure(state,[name]);
            const result=service.status(name);
            if(!result.ready || (plan.id&&result.id!==plan.id))throw Error('请重新核对 '+name);
            return '已核验 '+name+' #'+result.id;
          });
        return;
      }
      if(!names.some(k=>runtimeNames.includes(k)))throw Error('未检测到 Tiny Runtime 的经典脚本注册');
      review('导入团队运行库',file.name+' · '+(data.version||'未标版本')+'\n'+names.join('、')+
          '\n仅使用可信团队文件。核对注册名和属性后才开启预加载，验证失败会尝试清理本次导入的资源。','确认导入',async state=>{
          await service.installRuntime(state,file,required(state));return '已核验团队运行库 '+file.name;
        });
    }catch(e){note(e.message,'bad');}
  };
  return {scan,reset,render};
}
