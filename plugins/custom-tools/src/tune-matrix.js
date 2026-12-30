import {actionLabel,actionName} from './animation-names.js';
import {boundStates} from './transitions.js';

function node(tag,text,cls){
  const el=document.createElement(tag);
  if(text)el.textContent=text;
  if(cls)el.className=cls;
  return el;
}
function seconds(label){
  const el=node('input');
  el.type='number';el.min='0';el.step='any';el.inputMode='decimal';
  el.setAttribute('aria-label',label);
  return el;
}
const valid=n=>Number.isFinite(n)&&n>=0;
const keyOf=(from,to)=>JSON.stringify([from,to]);

// Cells represent concrete directions. An edit to one take must never expand
// into a group rule or implicitly change the opposite direction.
export function renderTuneMatrix(container,draft,onChange){
  const keys=[...new Set(draft.rows.map(r=>r.key).filter(Boolean))];
  const bound=new Set(boundStates(draft.rows));
  const pairs=new Map(draft.pairs.map(p=>[keyOf(p.from,p.to),p]));
  const cells=[],columns=new Map(),labels=new Map();
  const names=keys.map(actionName);
  keys.forEach((key,i)=>labels.set(key,names.indexOf(names[i])===names.lastIndexOf(names[i])?names[i]:key));
  const box=node('div',null,'ct-matrix');
  const bar=node('div',null,'ct-matrix-bar'),label=node('label','默认过渡（秒）');
  const blend=seconds('默认过渡（秒）'),count=node('span',null,'muted'),fill=node('button',null,'ct-soft');
  blend.dataset.tuneBlend='';blend.required=true;
  blend.value=Number.isFinite(draft.blend)?draft.blend:'';
  count.dataset.tuneCount='';fill.dataset.tuneFill='';fill.type='button';
  fill.title='只补齐已绑定动作之间缺少的方向。跳过借用待机的动作，保留已设置的时间。';
  label.append(blend);bar.append(label,count,fill);
  const legend=node('div',null,'ct-matrix-legend muted');
  legend.append(node('span','随默认','ct-matrix-auto'),node('span','手动','ct-matrix-fixed'),
    node('span','— 未设'),node('span','清空可移除，填 0 直接切换'));
  const scroll=node('div',null,'ct-matrix-scroll'),table=node('table');
  table.setAttribute('aria-label','动作过渡秒数，行是起点，列是终点');
  table.style.minWidth=(90+keys.length*68)+'px';
  const heads=table.createTHead().insertRow(),body=table.createTBody();
  heads.append(node('th','从 ↓ 到 →'));
  function header(key,scope){
    const h=node('th',labels.get(key));h.scope=scope;h.title=actionLabel(key);
    return h;
  }
  for(const key of keys){
    const h=header(key,'col');
    columns.set(key,h);heads.append(h);
  }
  const foot=node('div',null,'ct-matrix-foot'),direction=node('span','选择一格可单独调整过渡','muted ell');
  const follow=node('button','跟随默认','ct-link');
  follow.type='button';follow.dataset.tuneFollow='';follow.disabled=true;
  foot.append(direction,follow);
  let active;
  function focus(cell){
    active?.row.classList.remove('ct-matrix-active');
    active?.col.classList.remove('ct-matrix-active');
    active?.field.classList.remove('ct-matrix-selected');
    active=cell;
    cell.row.classList.add('ct-matrix-active');
    cell.col.classList.add('ct-matrix-active');
    cell.field.classList.add('ct-matrix-selected');
    direction.textContent=direction.title=cell.label;
    follow.disabled=!valid(draft.blend)||!!pairs.get(cell.key)?.automatic;
  }
  function paint(cell){
    const p=pairs.get(cell.key),field=cell.field;
    field.dataset.mode=!p?'empty':p.automatic?'auto':'fixed';
    field.setAttribute('aria-invalid',String(!!p&&!valid(p.time)));
    field.title=cell.label+' · '+(!p?'未设置':p.automatic?'随默认':'手动')+'（秒）';
  }
  function inherit(cell){
    let p=pairs.get(cell.key);
    if(!p){
      p={from:cell.from,to:cell.to};
      pairs.set(cell.key,p);draft.pairs.push(p);
    }
    p.time=draft.blend;p.automatic=true;delete p.exact;
    cell.field.value=Number.isFinite(p.time)?p.time:'';
    paint(cell);
  }
  function summary(){
    const missing=cells.filter(c=>c.eligible&&!pairs.has(c.key)).length;
    count.textContent='已设 '+draft.pairs.length+' 条';
    fill.textContent=missing?'补齐过渡（'+missing+'）':'已补齐过渡';
    fill.disabled=!missing||!valid(draft.blend);
    blend.setAttribute('aria-invalid',String(!valid(draft.blend)));
    follow.disabled=!active||!valid(draft.blend)||!!pairs.get(active.key)?.automatic;
  }
  for(const from of keys){
    const tr=body.insertRow(),row=header(from,'row');
    tr.append(row);
    for(const to of keys){
      const td=tr.insertCell();
      if(from===to){td.className='ct-matrix-diagonal';continue;}
      const key=keyOf(from,to),label=labels.get(from)+' → '+labels.get(to);
      const field=seconds(label+' 过渡秒数');
      field.dataset.tuneCell='';field.dataset.from=from;field.dataset.to=to;field.placeholder='—';
      const cell={key,from,to,label,row,col:columns.get(to),field,eligible:bound.has(from)&&bound.has(to)};
      const p=pairs.get(key);
      if(p&&Number.isFinite(p.time))field.value=p.time;
      cells.push(cell);paint(cell);td.append(field);
      field.onfocus=()=>focus(cell);
      field.oninput=()=>{
        let pair=pairs.get(key);
        if(field.value===''&&!field.validity.badInput){
          if(pair){draft.pairs.splice(draft.pairs.indexOf(pair),1);pairs.delete(key);}
        }else{
          if(!pair){pair={from,to};pairs.set(key,pair);draft.pairs.push(pair);}
          pair.time=field.valueAsNumber;pair.exact=true;delete pair.automatic;
        }
        paint(cell);summary();onChange();
      };
    }
  }
  blend.oninput=()=>{
    draft.blend=blend.valueAsNumber;
    for(const c of cells)if(pairs.get(c.key)?.automatic)inherit(c);
    summary();onChange();
  };
  fill.onclick=()=>{
    for(const c of cells)if(c.eligible&&!pairs.has(c.key))inherit(c);
    summary();onChange();
  };
  follow.onclick=()=>{
    if(!active||!valid(draft.blend))return;
    inherit(active);summary();onChange();
  };
  summary();scroll.append(table);box.append(bar,legend,scroll,foot);
  container.replaceChildren(box);
}
