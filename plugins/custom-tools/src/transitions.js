import {groupOf} from './variants.js';

export function boundStates(rows) {
  return [...new Set(rows.filter(r=>r.id && !r.fallback && r.key).map(r=>r.key))];
}

// Automatic entries are concrete directions. A manual group rule may already
// provide several directions, so skip all of them, not just the named pair.
export function completePairs({rows,blend=0,pairs=[]}) {
  const manual=pairs.filter(p=>!p.automatic);
  const {edges}=transitionTable(rows,blend,manual);
  const names=boundStates(rows),result=manual.slice();
  for(const from of names)for(const to of names) {
    if(from!==to && !Object.hasOwn(edges,from+'>'+to))
      result.push({from,to,time:blend,automatic:true});
  }
  return result;
}

export function transitionErrors({rows,blend,pairs=[]}) {
  const errors=[],seen=new Set(),keys=new Set(rows.map(r=>r.key));
  for(const row of [{key:'默认',blend},...rows])
    if(row.blend!=null && (!Number.isFinite(row.blend)||row.blend<0))errors.push(row.key+' 过渡时间须为非负秒数');
  for(const {from,to,time} of pairs) {
    const name=from+' → '+to;
    if(!keys.has(from)||!keys.has(to)||from===to)errors.push(name+' 请检查过渡方向');
    if(seen.has(name))errors.push(name+' 过渡重复');
    if(!Number.isFinite(time)||time<0)errors.push(name+' 过渡时间须为非负秒数');
    seen.add(name);
  }
  return errors;
}

export function transitionTable(rows,blend=0,pairs=[]) {
  const times=Object.fromEntries(rows.map(r=>[r.key,r.blend??blend]));
  const edges={};
  const byKey=new Map(rows.map(r=>[r.key,groupOf(r,rows)]));
  const members=key=>rows.filter(r=>r.key===key||byKey.get(r.key)===key);
  const rank=p=>Number(!!byKey.get(p.from))+Number(!!byKey.get(p.to));
  const manual=[];
  for(const p of pairs) {
    if(p.automatic)edges[p.from+'>'+p.to]=blend;
    else if(!p.exact)manual.push(p);
  }
  // A manually added base-name rule covers its variants. Editing the seconds
  // on one generated direction only changes that specific direction.
  for(const p of manual.sort((a,b)=>rank(a)-rank(b)))
    for(const src of members(p.from))for(const dst of members(p.to))
      if(src.key!==dst.key)edges[src.key+'>'+dst.key]=p.time;
  for(const p of pairs)if(p.exact)edges[p.from+'>'+p.to]=p.time;
  return {times,edges};
}
