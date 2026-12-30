import {sources,filename,idOf,normal} from './script-index.js';

export const toolPath='Scripts/Tools',backupPath=toolPath+'/Backups';
// Exact legacy distributions only. A familiar filename or script registration
// alone does not establish ownership of a project's code.
const earlier={
  ctAnimVariants:['460fe38420983f2767e75104e5458b4b','9fd9e4adc491615cbad1445618c73400',
    '5e747df3e05b33457044d1b3156ad3ad','7b2983080142498504fa72d8b65d3f84','ef18bd18d63271fe4af31087548bce91'],
  ctHumanTest:['3152b68c917b85ca42372fdd03b4ebc4','c8976ef2f153b5e7004acff23492a7a9','5b6d5ec4ee94ca6fc2551ce18fe970bd'],
  blinkEyes:['52640b070bd7879b7bf7b3718c3f1307','baf830bd3655a8c44b507a3bb3ea1365']
};
const path=a=>(a.get('path')||[]).map(Number);
const samePath=(a,b)=>a.length===b.length&&a.every((n,i)=>n===b[i]);
const children=(assets,ids,name)=>assets.list().filter(a=>samePath(path(a),ids)&&
  String(a.get('name')).toLowerCase()===name.toLowerCase());
const revision=a=>JSON.stringify([a.get('id'),a.get('type'),a.get('name'),a.get('file.filename'),a.get('file.hash'),
  a.get('preload'),a.get('data.scripts'),a.get('tags')]);

// Resolve every segment from the project root. Never reuse a role's own
// Scripts folder. A case-only collision is ambiguous on Windows.
function lookup(assets,destination){
  const ids=[],parts=destination.split('/');
  let folder=null;
  for(const name of parts){
    const matches=children(assets,ids,name);
    if(!matches.length)return {folder,ids,missing:name};
    if(matches.length!==1 || matches[0].get('type')!=='folder'||matches[0].get('name')!==name)
      throw Error('请先处理 '+parts.slice(0,ids.length+1).join('/')+' 的同名资源或大小写冲突');
    folder=matches[0];ids.push(idOf(folder));
  }
  return {folder,ids};
}

export async function ensureFolder(assets,destination,guard,onCreate){
  guard();
  let dir=lookup(assets,destination);
  while(dir.missing){
    if(!assets.createFolder)throw Error('当前编辑器不能创建 '+destination);
    const created=await assets.createFolder({name:dir.missing,folder:dir.folder});
    onCreate?.(created);guard();
    const current=lookup(assets,destination);
    if(!created||assets.get(idOf(created))!==created||!samePath(path(created),dir.ids)||
        current.ids[dir.ids.length]!==idOf(created))throw Error('新建目录位置已变化，请重新检测 '+destination);
    dir=current;
  }
  return dir.folder;
}

export function isBackupLocation(assets,backup,source) {
  const ids=path(backup);
  if(samePath(ids,path(source)))return true;
  const names=ids.map(id=>assets.get(id)?.get('name')).join('/');
  return names===backupPath || names===toolPath || names==='Scripts';
}

export function knownToolSource(f,name){
  const info=f?.info;
  if(!Object.hasOwn(sources,name)||!f?.hash||!info?.text||info.readError||info.syntaxError||
    info.dynamic||info.nonClassic||info.calls?.length!==1||info.calls[0].name!==name)return false;
  return normal(info.text)===normal(sources[name])||earlier[name]?.includes(f.hash.toLowerCase());
}

function managed(f,report){
  const name=f.registered[0];
  return f.registered.length===1&&f.name===filename(name)&&f.file===filename(name)&&
    report.rows[name]?.code!=='duplicate'&&knownToolSource(f,name);
}

function isBackup(a,assets){
  if(a.get('type')!=='text'||a.get('preload')!==false||!a.get('file.hash'))return false;
  const m=/^CTBackup_(\w+)_([1-9]\d*)_(\d{1,16})\.txt$/.exec(a.get('name'));
  if(!m||!Object.hasOwn(sources,m[1]))return false;
  const source=assets.get(Number(m[2]));
  if(source?.get('type')!=='script')return false;
  const scripts=source.get('data.scripts')||{};
  return Object.hasOwn(scripts,m[1])||Object.hasOwn(scripts,'ctArchived_'+m[2]+'_'+m[1]);
}

export function organizationPlan(assets,report){
  const moves=[],issues=[];
  const tools=report.files.filter(f=>managed(f,report)).map(f=>f.asset);
  const backups=assets.list().filter(a=>isBackup(a,assets));
  for(const [items,destination] of [[tools,toolPath],[backups,backupPath]]){
    if(!items.length)continue;
    let dir;
    try{dir=lookup(assets,destination);}catch(e){issues.push(e.message);continue;}
    for(const asset of items){
      const from=path(asset),name=asset.get('name');
      if(!dir.missing&&samePath(from,dir.ids))continue;
      if(from.some(id=>/^libs$/i.test(assets.get(id)?.get('name')||'')))continue;
      if(items.some(b=>b!==asset&&b.get('name').toLowerCase()===name.toLowerCase())||
         (!dir.missing&&children(assets,dir.ids,name).length)){
        issues.push(destination+'/'+name+' 已有同名资源，已跳过');continue;
      }
      const source=[...from.map(id=>assets.get(id)?.get('name')||id),name].join('/');
      moves.push({id:idOf(asset),name,source,from,destination,asset,stamp:revision(asset)});
    }
  }
  return {moves,issues:[...new Set(issues)]};
}

export async function organizeTools(editor,report,guard){
  const {assets}=editor.api.globals;
  guard();
  const {moves,issues}=organizationPlan(assets,report),moved=[];
  if(moves.length&&editor.methods?.has&&!editor.methods.has('assets:fs:move'))throw Error('当前编辑器不支持原位移动资源');
  for(const destination of [toolPath,backupPath]){
    const group=moves.filter(x=>x.destination===destination);
    if(!group.length)continue;
    const folder=await ensureFolder(assets,destination,guard);
    const target=[...path(folder),idOf(folder)];
    const verify=()=>{
      guard();
      if(lookup(assets,destination).folder!==folder||!samePath([...path(folder),idOf(folder)],target))
        throw Error('目标目录已变化，请重新检测');
      let complete=true;
      for(const m of group){
        const actual=assets.get(m.id);
        if(actual!==m.asset||revision(actual)!==m.stamp||
            children(assets,target,m.name).some(a=>a!==actual))throw Error('资源或同名文件已变化 #'+m.id+'，请重新检测');
        const current=path(actual);
        if(samePath(current,target))continue;
        if(!samePath(current,m.from))throw Error('资源已被移动 #'+m.id+'，请重新检测');
        complete=false;
      }
      return complete;
    };
    if(verify())continue;
    // Use the Editor's native move operation. Do not copy, delete, rename,
    // reparse, or rewrite template references.
    const batch=group.filter(m=>samePath(path(m.asset),m.from));
    const error=editor.call('assets:fs:move',batch.map(m=>m.asset.observer||m.asset),folder.observer||folder);
    if(error)throw Error('移动到 '+destination+' 失败 · '+String(error));
    for(let i=0;!verify();i++){
      if(i>=120)throw Error('等待 '+destination+' 归类超时，请重新检测');
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    moved.push(...batch.map(m=>m.id));
  }
  return {moved,issues};
}
