import {actions,kind,suggest} from './conflicts.js';

const tips={
  overwrite:'保留原 ID，更新内容。引用同一 ID 的其他对象也会受影响。',
  backup:'备份旧内容后原位更新。两项都备份时，旧模板副本会绑定旧状态机副本。',
  rename:'原 ID 和内容保留，以原名新建资源。旧模板实例仍与旧 ID 关联。',
  remove:'新资源验证通过后永久删除旧 ID。发现其他场景或资源引用时会阻止删除。'
};
function node(tag,text,cls) {
  const e=document.createElement(tag);
  if (text) e.textContent=text;
  if (cls) e.className=cls;
  return e;
}
function button(text,click) {
  const b=node('button',text);
  b.type='button';
  b.onclick=click;
  return b;
}

export function conflictView(box,api,locate,refresh,showError) {
  let previous,key;
  return (s,conflicts)=>{
    box.hidden=!conflicts.length;
    const problem=s.removalIssue?.choices===s.choices?s.removalIssue.message:'';
    const signature=JSON.stringify([problem,conflicts.map(a=>[a.id,s.choices[a.id]?.action])]);
    if (previous===s && key===signature) return;
    previous=s;key=signature;
    box.replaceChildren();
    if (!conflicts.length) return;
    function choose(items,action) {
      try {
        const changes={};
        const reserved=conflicts.filter(a=>!items.includes(a)).map(asset=>({asset,name:s.choices[asset.id]?.name}));
        for(const a of items) {
          const prior=s.choices[a.id];
          const name=prior?.action===action?prior.name:
            ['backup','rename'].includes(action)?suggest(s.catalog,a,action,reserved):'';
          changes[a.id]={action,stamp:api.stamp(a.id),name};
          reserved.push({asset:a,name});
        }
        s.choices={...s.choices,...changes};
        // The action can stay the same while the choice object is replaced.
        // Rebind its input instead of editing the stale choice closure.
        previous=null;
        refresh();
      } catch { showError('资源已变化，请刷新冲突'); }
    }
    const title=node('div',null,'line');
    title.append(node('b','同名资源 · '+conflicts.length,'warn grow'));
    if (conflicts.length>1) {
      const all=node('select');
      all.className='selectable';
      all.setAttribute('aria-label','统一处理所有同名资源');
      all.add(new Option('统一选择…',''));
      for(const [value,label] of Object.entries(actions)) all.add(new Option('全部'+label,value));
      all.onchange=()=>{if(all.value)choose(conflicts,all.value);all.value='';};
      title.append(all);
    }
    title.append(button('刷新冲突',()=>{
      try {
        s.catalog=api.scan(s.catalog.folder.id);
        s.choices={};previous=null;refresh();
      } catch(e) {showError(e.message);}
    }));
    box.append(title);
    for (const a of conflicts) {
      const card=node('div',null,'conflict');
      const row=node('div',null,'line'), info=node('span',kind(a)+' · '+a.name+'  #'+a.id,'grow ell');
      info.title=s.catalog.path(a);
      const jump=button('定位',()=>locate(a.id));
      jump.title=info.title;
      row.append(info,jump);
      const choice=s.choices[a.id];
      for(const [value,label] of Object.entries(actions)) {
        const b=button(label,()=>choose([a],value));
        b.dataset.action=value;
        b.setAttribute('aria-pressed',String(choice?.action===value));
        b.title=tips[value];
        row.append(b);
      }
      card.append(row);
      if (choice) {
        if (['backup','rename'].includes(choice.action)) {
          const field=node('label',choice.action==='backup'?'副本名称':'旧资源新名称','line muted');
          const input=node('input',null,'grow');
          input.value=choice.name;
          input.autocomplete='off';
          input.oninput=()=>{choice.name=input.value;refresh();};
          field.append(input);
          card.append(field);
        }
        card.append(node('div',tips[choice.action],choice.action==='remove'?'bad':'muted'));
      }
      box.append(card);
    }
    if(problem){
      const note=node('div',null,'ct-removal-note');
      note.setAttribute('role','alert');
      note.append(node('b','无法删除并重建','bad'),node('div',problem,'report'));
      if(new Set(conflicts.map(a=>a.type)).size===conflicts.length){
        const pick=button(conflicts.length>1?'改选全部保留旧副本':'改选保留旧副本',()=>choose(conflicts,'backup'));
        pick.className='ct-soft';
        note.append(pick,node('span','只更改选择，确认生成后才写入。','muted'));
      }
      box.append(note);
    }else box.append(node('div','选择后暂不写入。点击底部「核对并生成」确认本次操作。','muted'));
  };
}
