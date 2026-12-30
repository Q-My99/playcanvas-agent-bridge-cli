import {actionName} from './animation-names.js';
import {issueKey} from './prop-service.js';

const node=(tag,text,cls)=>{
  const e=document.createElement(tag);
  if(text)e.textContent=text;
  if(cls)e.className=cls;
  return e;
};

// Keep the report, checkboxes and pending work separate from generation state.
export function propView(el,api,getState,run,locate,refreshClips){
  let owner,signature,controller,report;
  const selected=new Set();
  function reset(){
    controller?.abort();controller=null;owner=null;signature='';report=null;
    selected.clear();
    el.propItems.replaceChildren();
    el.propResult.replaceChildren();
    el.propTools.hidden=el.propItems.hidden=el.propResult.hidden=true;
    el.propSummary.className='muted';
    el.propSummary.textContent='选择主模型及待机动画后自动检查。';
    el.propScan.disabled=true;
  }
  function updateTools(s){
    el.propCopy.disabled=!selected.size || !s.confirmed || !api.same(s) || !api.props.writable();
    el.propCopy.textContent=selected.size?'生成修复副本（'+selected.size+' 项）':'生成修复副本';
    el.propTip.textContent=!api.props.writable()?'当前只读，可以查看检测结果。':
      !s.confirmed?'请先在「角色与模型」确认主模型。':'只保存副本，不替换已选动画。';
  }
  function draw(s,data){
    const {issues,skipped,count}=data;
    el.propSummary.classList.toggle('warn',!!issues.length || !!skipped.length);
    el.propSummary.textContent='已检查 '+count+' 个动画 · '+(issues.length?
      '发现 '+issues.length+' 项道具残留风险':skipped.length?'已检查部分未发现风险':'未发现道具残留风险')+
      (skipped.length?' · 跳过 '+skipped.length+' 项':'');
    el.propItems.hidden=!issues.length&&!skipped.length;
    const groups=new Map();
    for(const issue of issues){
      const key=JSON.stringify(issue.path);
      if(!groups.has(key)){
        const group=node('div',null,'ct-stack'),name=node('b',issue.path.at(-1));
        name.title=issue.path.join('/');
        group.append(name,node('span','待机时隐藏，显隐动画为 '+issue.sources.join('、')+'。切换到以下动作可能保留道具。','muted'));
        groups.set(key,group);el.propItems.append(group);
      }
      const row=node('label',null,'ct-prop-row'),box=node('input');
      box.type='checkbox';box.disabled=!issue.repairable||!api.props.writable();
      box.onchange=()=>{
        if(box.checked)selected.add(issueKey(issue));else selected.delete(issueKey(issue));
        updateTools(s);
      };
      const clip=s.catalog.byId.get(issue.id);
      row.append(box,node('span',issue.states.map(actionName).join(' / ')+' · '+(clip?.name||'动画')+' #'+issue.id),
        node('small',issue.reason,'muted'));
      groups.get(key).append(row);
    }
    if(skipped.length){
      const details=node('details');
      details.append(node('summary','查看跳过原因'));
      for(const message of skipped)details.append(node('div',message,'muted'));
      el.propItems.append(details);
    }
    el.propTools.hidden=!issues.some(i=>i.repairable);
    updateTools(s);
  }
  function update(s,force=false){
    const key=JSON.stringify([s.modelId,s.rows.map(r=>[r.key,r.id,r.fallback]),!!s.evidence,!!s.trackError]);
    if(s===owner && key===signature && !force){if(report)updateTools(s);return;}
    reset();owner=s;signature=key;
    if(!s.modelId || !s.shapes || !s.rows.some(r=>r.key==='idle'&&r.id))return;
    if(!s.evidence && !s.trackError){el.propSummary.textContent='等待动画载入…';return;}
    const ctrl=controller=new AbortController();
    el.propSummary.textContent='正在核对道具骨骼和动画轨道，可继续生成…';
    api.props.inspect(s,ctrl.signal).then(data=>{
      if(ctrl.signal.aborted || getState()!==s)return;
      report=data;draw(s,data);
    }).catch(e=>{
      if(!ctrl.signal.aborted && getState()===s){
        el.propSummary.textContent='未完成检测 · '+e.message+'。可继续生成。';
        el.propSummary.classList.add('warn');
      }
    }).finally(()=>{
      if(controller===ctrl){controller=null;el.propScan.disabled=false;}
    });
  }
  el.propScan.onclick=()=>update(getState(),true);
  el.propCopy.onclick=async()=>{
    const s=getState(),snapshot=report;
    if(!s || !snapshot || !selected.size || el.propCopy.disabled)return;
    const keys=[...selected];
    el.propResult.hidden=false;
    el.propResult.textContent='正在准备副本…';
    const result=await run(s,task=>api.props.copy(task,snapshot,keys,msg=>{el.propResult.textContent=msg;}),
      '正在生成道具轨道修复副本…');
    if(!result || getState()!==s || report!==snapshot)return;
    el.propResult.replaceChildren();
    if(result.tone==='bad'){el.propResult.append(node('span',result.text,'warn'));return;}
    const {copies,failures}=result.text;
    if(copies.length){
      try{refreshClips(s);}catch(e){failures.push(e.message);}
      el.propResult.append(node('span','副本已校验。如需使用，请回到上方动作列表，在「播放的动画」中手动选择修复副本。','ok'));
      for(const {id,cid} of copies){
        const link=node('button',(s.catalog.byId.get(id)?.name||'动画')+' #'+id+' → 定位副本 #'+cid,'ct-link');
        link.onclick=()=>locate(cid);el.propResult.append(link);
      }
    }
    for(const msg of failures)el.propResult.append(node('span',msg,'warn'));
  };
  return {reset,update};
}
