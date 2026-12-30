export const actions={overwrite:'覆盖',backup:'保留旧副本',rename:'旧资源改名',remove:'删除并重建'};
export const kind=a=>a.type==='template'?'Template':'状态机';
export const keepsId=action=>action==='overwrite'||action==='backup';
const sameFolder=(a,b)=>a.path.at(-1)===b.path.at(-1);
export function available(c,a,name) {
  return ![...c.byId.values()].some(x=>sameFolder(x,a) && x.name.toLowerCase()===name.toLowerCase());
}
export function suggest(c,a,action,reserved=[]) {
  const base=a.name+(action==='backup'?'Backup':'Old');
  let n=1;
  while (!available(c,a,base+n) ||
    reserved.some(item=>sameFolder(item.asset,a) && item.name?.toLowerCase()===(base+n).toLowerCase())) n++;
  return base+n;
}
export function fingerprint(a,name=a.get('name')) {
  return JSON.stringify([a.get('id'),a.get('type'),a.get('path'),name,a.get('data'),a.get('tags'),a.get('preload')]);
}

export function decisions(s,conflicts) {
  const errors=[],plan=[];
  for (const a of conflicts) {
    const choice=s.choices?.[a.id];
    const label=kind(a)+' #'+a.id;
    if (!choice || !Object.hasOwn(actions,choice.action)) {
      errors.push('同名 '+kind(a)+' 已存在 #'+a.id+'，请选择处理方式');
      continue;
    }
    const {action,stamp}=choice;
    const name=action==='rename'||action==='backup'?choice.name:'';
    if (action==='rename'||action==='backup') {
      if (!(a.type==='template'?/^[A-Za-z0-9]+$/:/^[A-Za-z0-9_-]+$/).test(name||'')) {
        errors.push(label+(a.type==='template'?' 名称只能使用英文字母和数字':' 名称仅支持英文、数字、下划线和连字符'));
      } else if (!available(s.catalog,a,name) || plan.some(x=>sameFolder(x.asset,a)&&x.name?.toLowerCase()===name.toLowerCase())) {
        errors.push(label+' 新名称已被占用');
      }
    }
    if (plan.some(x=>x.asset.type===a.type && x.action!=='rename') && action!=='rename')
      errors.push('多个同名 '+kind(a)+'，请只保留一个目标，其余选择改名');
    plan.push({asset:a,action,name,stamp});
  }
  const tpl=plan.find(x=>x.asset.type==='template' && x.action!=='rename');
  const graph=plan.find(x=>x.asset.type==='animstategraph' && x.action!=='rename');
  if (tpl?.action==='backup' && ['overwrite','remove'].includes(graph?.action))
    errors.push('为保留旧模板的动画，请将状态机也设为保留旧副本或旧资源改名');
  if (Object.keys(s.choices||{}).some(id=>!conflicts.some(a=>String(a.id)===id)))
    errors.push('重名资源已变化，请刷新冲突');
  return {plan,errors};
}

export function summary(plan) {
  return plan.map(({asset:a,action,name})=>{
    const detail={
      overwrite:'原 ID 更新，其他引用也会受影响',
      backup:'先另存 '+name+'，再更新原 ID',
      rename:'旧 ID 改名为 '+name+'，原名生成新 ID',
      remove:'验证新 ID 后永久删除旧 ID，无法撤销'
    };
    return kind(a)+' '+a.name+' #'+a.id+' · '+detail[action];
  }).join('\n');
}
