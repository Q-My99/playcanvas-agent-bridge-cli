import {driverNames,filename,idOf,inspectJs,describeFile,normal,problems,referenceIndex,resolveScript,runtimeNames,sources,labTemplate,extraFields,labStatus} from './script-index.js';
import {toolPath,backupPath,ensureFolder,isBackupLocation,knownToolSource,organizationPlan,organizeTools} from './tool-folders.js';

const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function waitFor(test,label) {
  for(let n=0;n<100;n++){if(test())return;await sleep(100);}
  throw Error(label+'超时，请重新检测');
}
const stamp=f=>JSON.stringify([f.id,f.path,f.file,f.hash,f.preload,f.registered,
  f.registered.filter(name=>driverNames.includes(name)).map(name=>f.asset.get('data.scripts.'+name+'.attributes'))]);
const signature=files=>JSON.stringify(files.map(stamp).sort());
const describeError=e=>e?.message||String(e);
// A saved backup may outlive an interrupted verification request. The
// metadata selects a candidate only. The full text is checked before use.
function backupFor(assets,name,f){
  const prefix='CTBackup_'+name+'_'+f.id+'_';
  const time=a=>Number(a.get('name').slice(prefix.length,-4));
  return assets.list().filter(a=>a.get('type')==='text'&&a.get('preload')===false&&
    a.get('file.hash')===f.hash&&a.get('name')?.startsWith(prefix)&&
    /^\d{1,16}\.txt$/.test(a.get('name').slice(prefix.length))&&isBackupLocation(assets,a,f.asset))
    .sort((a,b)=>time(b)-time(a))[0];
}
function sceneData(editor,id) {
  return new Promise((resolve,reject)=>{
    const fail=()=>{clearTimeout(timer);reject(Error('无法读取场景 '+(id||'列表')));};
    const done=o=>{clearTimeout(timer);resolve(o);};
    const timer=setTimeout(fail,12000);
    if(id==null)editor.call('scenes:list',done,fail);
    else editor.call('scenes:get',id,(err,data)=>err?fail():done(data));
  });
}

// Start every request at the current Editor. Its TXT download endpoint can
// redirect to object storage. Never redirect a script upload or its body.
export function editorFiles(g) {
  async function request(url,init={},backup=false) {
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),30000);
    try{
      const download=backup&&!init.method;
      const r=await fetch(url,{...init,cache:'no-store',signal:controller.signal,credentials:'same-origin',
        ...(download?{redirect:'follow',referrerPolicy:'no-referrer'}:{redirect:'error'})});
      if(!r.ok)throw Error('Editor 文件请求失败 HTTP '+r.status);
      return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await r.arrayBuffer());
    }catch(error){
      if(error.name==='AbortError')throw Error('等待编辑器响应超时，请检查网络后重试');
      if(error instanceof TypeError)throw Error(init.method?'无法确认脚本写入结果，请重新检测':'文件读取失败，请检查网络和访问权限');
      throw error;
    }finally{clearTimeout(timer);}
  }
  return {
    read(a){
      const file=encodeURIComponent(a.get('file.filename')||a.get('name'));
      const url='/api/assets/'+idOf(a)+'/file/'+file+'?branchId='+encodeURIComponent(g.branchId);
      return request(url,{},a.get('type')==='text'&&/^CTBackup_.*\.txt$/.test(a.get('name')));
    },
    async write(a,text) {
      const name=a.get('file.filename')||a.get('name'),body=new FormData();
      body.append('filename',name);body.append('file',new Blob([text],{type:'text/javascript'}),name);
      body.append('branchId',String(g.branchId));
      const result=await request('/api/assets/'+idOf(a),{method:'PUT',body});
      if(result && JSON.parse(result).error)throw Error('Editor 未保存脚本 #'+idOf(a));
    }
  };
}

export function scriptService(editor,destination,io=editorFiles(editor.api.globals)) {
  const g=editor.api.globals,{assets,entities}=g;
  const cache=new Map();
  const key=a=>[a.get('id'),a.get('file.hash')].join('/');
  function check(s,write=false) {
    if(!s.context || editor.api.globals!==g || g.assets!==assets || g.entities!==entities ||
        destination()?.key!==s.context || s.cancelled?.())throw Error('工程、分支或场景已变化，请重新扫描');
    if(write && !editor.call('permissions:write'))throw Error('当前没有编辑权限');
  }
  function inventory(){
    const files=assets.list().filter(a=>a.get('type')==='script' && a.get('source')!==true)
      .map(a=>describeFile(a,assets,cache.get(key(a))));
    const conflicts=editor.call('assets:scripts:collideList');
    const names=new Set(driverNames),seen=new Set();
    for(const f of files) {
      for(const name of new Set([...f.registered,...f.hints])) {
        if(seen.has(name))names.add(name);
        seen.add(name);
      }
      if(f.hints.length!==new Set(f.hints).size)for(const name of f.hints)names.add(name);
    }
    const rows=Object.create(null);
    for(const name of names) {
      const lookup=editor.call('assets:scripts:assetByScript',name);
      const row=resolveScript(name,files,lookup,Array.isArray(conflicts)&&conflicts.includes(name));
      if(driverNames.includes(name)||row.code==='duplicate')rows[name]=row;
    }
    return {files,rows,signature:signature(files)};
  }
  const status=name=>inventory().rows[name];
  async function inspect(s,withRefs=false,versionsOnly=false) {
    check(s);
    const initial=inventory(),current=new Set(initial.files.map(f=>key(f.asset)));
    const queue=versionsOnly?[...new Set([...initial.rows.ctHumanTest.candidates,...initial.rows.ctAnimVariants.candidates])]:initial.files.slice();
    for(const k of cache.keys())if(!current.has(k))cache.delete(k);
    // Bound simultaneous requests, cache only the exact published file hash.
    async function worker(){
      while(queue.length){
        check(s);
        const file=queue.pop(),a=file.asset,k=key(a);
        if(file.info?.text!=null && !file.info.readError && file.hash)continue;
        if(!file.hash)continue;
        let text,info;
        try {
          text=await io.read(a);
          if(!text || /^\s*<(?:!doctype|html)/i.test(text))throw Error('源码不可读');
          info=inspectJs(text);
        }catch(e){
          info=text && !/^\s*</.test(text)?{syntaxError:describeError(e)}:{readError:describeError(e)};
        }
        check(s);
        if(k!==key(a))throw Error('扫描期间脚本已变化，请重新检测');
        cache.set(k,{...info,text});
      }
    }
    await Promise.all(Array.from({length:Math.min(4,queue.length)},worker));
    const report=inventory();
    if(initial.signature!==report.signature)throw Error('脚本列表已变化，请重新检测');
    if(!withRefs)return report;
    const records=[],target=destination();
    records.push(['当前场景设置 #'+target.sceneId,g.realtime?.scenes?.current?.data?.settings]);
    for(const e of entities.list())records.push(['当前场景 · '+(e.get('name')||e.get('resource_id')),e.get('components')]);
    for(const a of assets.list())if(!['folder','script'].includes(a.get('type')))
      records.push([a.get('name')+' #'+idOf(a),a.get('data')]);
    report.scenes=1;
    try {
      const scenes=await sceneData(editor);
      if(!Array.isArray(scenes)||!scenes.some(x=>String(x.id)===String(target.sceneId)))throw Error('场景列表不完整');
      for(const scene of scenes){
        check(s);
        if(String(scene.id)===String(target.sceneId))continue;
        const data=await sceneData(editor,scene.id);
        if(!data?.entities)throw Error('场景不可读 #'+scene.id);
        records.push(['场景 '+scene.name+' #'+scene.id,data.entities],['场景设置 #'+scene.id,data.settings]);
        report.scenes++;
      }
    } catch(e){report.incomplete=describeError(e);}
    check(s);
    const refs=referenceIndex(report.files,records);
    report.rows.ctAnimVariants.facingRefs=[...refs.facing].sort();
    for(const row of Object.values(report.rows)){
      row.references=[...(refs.byName.get(row.name)||[])];
      row.mounted=refs.mounted.has(row.name);
    }
    for(const f of report.files)f.references=[...(refs.byId.get(String(f.id))||[])];
    if(inventory().signature!==report.signature)throw Error('检测期间脚本变化，请重新检测');
    return report;
  }
  async function parseFile(s,a,names=[],expectedFacing) {
    check(s,true);
    const revision=a.get('file.hash');
    function current(){
      check(s,true);
      if(assets.get(idOf(a))!==a || a.get('file.hash')!==revision)throw Error('解析期间脚本已变化 #'+idOf(a));
    }
    await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('驱动解析超时，请稍后重试')),20000);
      editor.call('scripts:parse',a.observer,(err,result)=>{
        clearTimeout(timer);
        if(err||result?.scriptsInvalid?.length)reject(Error('解析失败 #'+idOf(a)+' '+(err?.message||err||result.scriptsInvalid.join('、'))));
        else resolve();
      });
    });
    current();
    // The callback can precede delivery of data.scripts over realtime.
    if(names.length||expectedFacing!==undefined)await waitFor(()=>{
      current();
      if(!names.every(n=>a.get('data.scripts.'+n)))return false;
      if(expectedFacing===undefined)return true;
      const attr=a.get('data.scripts.ctAnimVariants.attributes.faceCamera');
      return expectedFacing?attr?.type==='boolean'&&!attr.array:!attr;
    },'同步脚本注册和属性 #'+idOf(a));
  }
  const layout=report=>organizationPlan(assets,report);
  async function organize(s){
    check(s,true);
    const report=await inspect(s);
    const outcome=await organizeTools(editor,report,()=>check(s,true));
    const after=inventory();
    for(const row of Object.values(report.rows)){
      if(!row.ready||!outcome.moved.includes(row.id))continue;
      const fresh=after.rows[row.name];
      if(!fresh?.ready||fresh.id!==row.id)throw Error('归类后注册信息已变化，请核对 '+row.name+' #'+row.id);
    }
    return outcome;
  }
  function inFolder(asset,folder){
    return JSON.stringify(asset.get('path'))===JSON.stringify([...(folder.get('path')||[]),idOf(folder)]);
  }
  function mustBeKnown(report) {
    const unknown=report.files.filter(f=>f.info?.dynamic||(!f.registered.length && !f.info?.calls));
    if(unknown.length)throw Error('存在无法识别的未解析脚本，请先核对 '+unknown.map(f=>'#'+f.id).join('、'));
  }
  async function create(s,file,text,names,guard) {
    if(!assets.createScript)throw Error('当前编辑器不能创建脚本');
    const dir=await ensureFolder(assets,toolPath,()=>check(s,true));
    check(s,true);guard();
    if(assets.list().some(a=>inFolder(a,dir)&&a.get('name')?.toLowerCase()===file.toLowerCase()))
      throw Error(toolPath+'/'+file+' 已被其他资源占用');
    const a=await assets.createScript({filename:file,text,folder:dir,preload:true});
    if(!a||assets.get(idOf(a))!==a||!inFolder(a,dir))throw Error('未能确认新脚本位于 '+toolPath+'，请重新检测');
    await waitFor(()=>!!a.get('file.hash'),'同步 '+file);
    check(s,true);
    if(!names.every(n=>a.get('data.scripts.'+n)) ||
       (names.includes('ctAnimVariants')&&!a.get('data.scripts.ctAnimVariants.attributes.faceCamera')))
      await parseFile(s,a,names,names.includes('ctAnimVariants')?true:undefined);
    check(s,true);
    if(!names.every(n=>a.get('data.scripts.'+n)))throw Error('脚本已创建 #'+idOf(a)+'，但缺少预期注册名，请核对源码');
    return a;
  }
  async function ensureOne(s,r,prior){
    const {name,parseId}=r;
    const a=parseId?assets.get(parseId):await create(s,filename(name),sources[name],[name],()=>{
      if(inventory().signature!==prior)throw Error('脚本列表已变化，请重新检测');
    });
    if(parseId)await parseFile(s,a,[name],r.named[0]?.info?.animFacing);
    const after=status(name);
    if(!after.ready||after.id!==idOf(a))throw Error(after.message+' · 请检查 #'+idOf(a));
    return after.id;
  }
  async function ensure(s,required,progress=()=>{}) {
    check(s,true);
    let report=await inspect(s);
    for(const name of required) {
      const r=report.rows[name];
      if(!r.ready && !r.auto)throw Error(r.message);
    }
    const repairing=required.some(n=>!report.rows[n].ready);
    if(repairing)mustBeKnown(report);
    for(const name of required) {
      check(s,true);
      const r=status(name);
      if(r.ready)continue;
      if(!r.auto)throw Error(r.message);
      progress('补齐依赖 · '+name);
      await ensureOne(s,r,inventory().signature);
    }
    // The standalone panel performs one organization pass after its whole
    // transaction. Direct installs and automatic repairs also cover old files.
    if(repairing&&!s.deferOrganization){
      progress('整理工具脚本和备份');
      await organize(s);
    }
    report=inventory();
    assertReady(report,required);
    return report;
  }
  function assertReady(report,names) {
    for(const n of names)if(!report.rows[n]?.ready)throw Error(report.rows[n]?.message||'脚本未就绪 '+n);
  }
  function pin(report,names) {
    const snapshot=r=>JSON.stringify(names.map(name=>{
      const item=r.rows[name];
      return [item?.id,item?.hash,item?.ready,item?.named[0]?.asset.get('data.scripts.'+name+'.attributes')];
    }));
    const expected=snapshot(report);
    return ()=>{
      if(snapshot(inventory())!==expected)throw Error('生成期间脚本注册、版本或属性已变化，已停止生成');
    };
  }

  async function installRuntime(s,file,required) {
    check(s,true);
    if(!file || !/\.js$/i.test(file.name))throw Error('请选择团队提供的经典脚本 .js 文件');
    const text=await file.text(),parsed=inspectJs(text),names=parsed.calls.map(x=>x.name);
    if(parsed.dynamic || parsed.nonClassic || new Set(names).size!==names.length || !names.length)throw Error('团队文件存在重复注册或无法识别经典脚本注册名');
    const report=await inspect(s);
    mustBeKnown(report);
    const missing=required.filter(n=>runtimeNames.includes(n)&&!report.rows[n].ready);
    if(!missing.length && !runtimeNames.some(n=>!report.rows[n].ready&&names.includes(n)))throw Error('所需运行库已就绪，无需导入');
    if(!missing.every(n=>names.includes(n)))throw Error('所选文件未提供 '+missing.filter(n=>!names.includes(n)).join('、'));
    const overlap=report.files.filter(f=>[f.name,f.file].some(n=>n.toLowerCase()===file.name.toLowerCase())||
      [...f.registered,...f.hints].some(n=>names.includes(n)));
    if(overlap.length)throw Error('团队文件与现有脚本同名或重复注册 '+overlap.map(f=>'#'+f.id).join('、'));
    // createScript can throw during parsing *after* upload, without returning the new asset.
    // Retain the upload handle before parsing and never preload an unchecked runtime.
    if(typeof assets.upload!=='function'||typeof assets.delete!=='function')throw Error('当前编辑器不支持安全导入运行库');
    const existing=new Set(assets.list().map(idOf));
    const provided=runtimeNames.filter(n=>names.includes(n));
    let newDir,script,hash;
    const owned=a=>a && !existing.has(idOf(a)) && assets.get(idOf(a))===a;
    try{
      const dir=await ensureFolder(assets,'Scripts',()=>check(s,true),a=>{newDir=a;});
      check(s,true);
      if(inventory().signature!==report.signature)throw Error('脚本列表变化，请重新检测');
      script=await assets.upload({name:file.name,filename:file.name,type:'script',folder:dir,preload:false,
        file:new Blob([text],{type:'text/javascript'}),data:{scripts:{},loading:false,loadingType:0}});
      if(!owned(script)||script.get('type')!=='script')throw Error('无法确认新建运行库的资产 ID');
      await waitFor(()=>!!script.get('file.hash'),'同步 '+file.name);
      hash=script.get('file.hash');
      await parseFile(s,script,names);
      check(s,true);
      if(!owned(script)||script.get('file.hash')!==hash)throw Error('导入期间运行库已变化');
      const unexpected=Object.keys(script.get('data.scripts')||{}).filter(n=>!names.includes(n));
      if(unexpected.length)throw Error('运行库出现未核对的注册名 '+unexpected.join('、'));
      for(const name of names){
        const meta=script.get('data.scripts.'+name);
        const errors=driverNames.includes(name)?problems(name,meta):[];
        if(errors.length)throw Error(name+' 属性不兼容 · '+errors.join('、'));
      }
      if(signature(inventory().files.filter(f=>f.id!==idOf(script)))!==report.signature)
        throw Error('导入期间脚本列表变化，请重新检测');
      script.set('preload',true,{history:false});
      const installed=inventory();
      assertReady(installed,provided);
      if(provided.some(n=>installed.rows[n].id!==idOf(script)))throw Error('运行库注册来源异常');
    }catch(error){
      const pending=script||newDir;
      if(!pending)throw error;
      // Cancellation of the dialog must not cancel cleanup. Still check the original scene and permissions.
      const cleanup={context:s.context};
      let removing=idOf(pending);
      try{
        const remove=async a=>{
          removing=idOf(a);
          check(cleanup,true);
          const id=idOf(a);
          if(!owned(a))throw Error('资产归属已变化');
          if(a===script && a.get('preload'))a.set('preload',false,{history:false});
          await assets.delete([a]);
          if(assets.get(id)||assets.list().some(item=>idOf(item)===id))throw Error('资产仍在目录中');
        };
        if(script){
          if(script.get('type')!=='script'||(hash&&script.get('file.hash')!==hash))throw Error('脚本已被修改');
          const id=idOf(script);
          await remove(script);
          for(const name of names){
            const indexed=editor.call('assets:scripts:assetByScript',name);
            if(indexed?.get && idOf(indexed)===id)throw Error('仍有注册记录 '+name);
          }
        }
        if(newDir && newDir.get('type')==='folder' && newDir.get('name')==='Scripts' &&
          !assets.list().some(a=>a.get('path')?.some(id=>Number(id)===idOf(newDir))))await remove(newDir);
      }catch(cleanupError){
        throw Error(describeError(error)+'。清理未确认 #'+removing+' · '+describeError(cleanupError));
      }
      throw error;
    }
  }


  // A local copy from the plugin distribution selects the same reviewed
  // operations as the built-in controls. It never uploads a second provider.
  function extensionPlan(report,name,text) {
    if(!['ctAnimVariants','ctHumanTest'].includes(name))throw Error('不支持的数字人脚本');
    if(name==='ctHumanTest'&&labTemplate(text))throw Error('请选择完整的 ctHumanTest.js，不要导入含占位符的源码模板。');
    if(normal(text)!==normal(sources[name]))throw Error('该文件与当前插件内置版不同，请核对插件版本和项目定制。未改动原脚本。');
    if(!report?.scenes||report.incomplete||report.signature!==inventory().signature)
      throw Error('请重新检测脚本及场景引用，完成后再导入');
    const row=report.rows[name];
    if(row.code==='duplicate')throw Error('注册名冲突 '+name+'，请先在「重复注册」中核对保留版本');
    if(row.code==='missing'){mustBeKnown(report);return {action:'install'};}
    if(row.code==='parse'&&row.named.length===1&&normal(row.named[0].info?.text||'')===normal(text))
      return {action:'parse',id:row.parseId};
    if(row.named.length!==1 || !row.named[0].info?.text || row.named[0].info.readError)
      throw Error('未能确认唯一脚本来源，请先核对 '+name);
    if(row.builtin&&row.ready)return {action:'reuse',id:row.id};
    if(row.builtin&&['stale','incompatible','preload'].includes(row.code))return {action:'repair',id:row.id};
    return changePlan(report,name,'upgrade',row.id);
  }
  function changePlan(report,name,action,id) {
    const r=report.rows[name],chosen=r?.named.find(f=>f.id===id);
    if(!chosen || !Object.hasOwn(sources,name) || !report.scenes)throw Error('只能处理已识别的内置扩展');
    if(report.incomplete)throw Error('引用检查不完整，暂不允许改写');
    if(report.files.some(f=>!f.hash||f.info?.readError||f.info?.syntaxError))throw Error('存在未核实的源码，暂停改写');
    const keep=action==='keep';
    if(keep && (chosen.info?.dynamic || chosen.info?.nonClassic || !chosen.info?.text || chosen.hints.filter(n=>n===name).length!==1 || r.named.length<2 || !chosen.preload || problems(name,chosen.asset.get('data.scripts.'+name)).length))
      throw Error('请选择属性兼容且开启预加载的保留版本');
    if(keep && name==='ctAnimVariants'){
      const hasFacing=chosen.asset.get('data.scripts.ctAnimVariants.attributes.faceCamera')?.type==='boolean';
      if(chosen.info.animFacing!==undefined&&chosen.info.animFacing!==hasFacing)throw Error('保留版本的面向相机属性与源码不同步，请重新解析');
      if(r.facingRefs?.length&&!hasFacing)throw Error('已有角色开启面向相机，请保留支持此功能的版本');
    }
    if(!keep && (action!=='upgrade'||r.named.length!==1||r.code==='duplicate'))throw Error('请先处理重复注册');
    if(!keep && (!chosen.preload || normal(chosen.info.text)===normal(sources[name])))throw Error('请先核对预加载与解析状态');
    if(!keep && ['ctAnimVariants','ctHumanTest'].includes(name)){
      const custom=extraFields(name,chosen.asset.get('data.scripts.'+name));
      if(custom.length)throw Error('原脚本有项目扩展属性 '+custom.join('、')+'，请先合并定制逻辑，已停止覆盖');
    }
    const affected=keep?r.named.filter(f=>f!==chosen):[chosen];
    const changes=affected.map(f=>{
      const call=f.info?.calls?.[0];
      if(!f.hash||!f.info?.text || f.info.dynamic || f.info.nonClassic || f.info.calls?.length!==1||call?.name!==name ||
          f.registered.length!==1||f.registered[0]!==name)
        throw Error('#'+f.id+' 非独立单注册脚本，需手动处理');
      if(keep && f.references.length)throw Error('#'+f.id+' 存在直接 ID 引用，不能隔离');
      const next=keep?'ctArchived_'+f.id+'_'+name:name;
      if(keep && report.files.some(x=>x.registered.includes(next)||x.hints.includes(next)))
        throw Error('隔离注册名已存在 '+next);
      const original=f.info.text;
      const text=keep?original.slice(0,call.start)+JSON.stringify(next)+original.slice(call.end):sources[name];
      const candidate=backupFor(assets,name,f);
      return {name,f,original,text,next,backupId:candidate?idOf(candidate):null};
    });
    return {name,id,action,changes,stamp:JSON.stringify([report.signature,r.references.slice().sort(),r.facingRefs,
      r.named.map(f=>[f.id,f.references.slice().sort()])])};
  }
  // One project-wide plan, keyed by registration. Static script lookups alone
  // are not a request to install an unused optional character component.
  function batchPlan(report,required){
    if(!report?.scenes||report.incomplete)throw Error('场景引用核对未完成，请重新检测');
    const items=[],manual=[],changes=[];
    for(const name of driverNames){
      const row=report.rows[name],f=row.named[0],needed=required.includes(name)||row.mounted;
      if(!needed&&row.code==='missing')continue;
      if(runtimeNames.includes(name)){
        if(!row.ready)manual.push(name+' · 请核对团队运行库');
        continue;
      }
      if(row.ready&&row.builtin)continue;
      const id=row.id||row.parseId;
      let action,label,backupId;
      try{
        if(row.code==='missing'){
          mustBeKnown(report);
          if(!assets.createScript)throw Error('当前编辑器不能创建脚本');
          action='install';label='补齐';
        }else{
          if(row.code==='duplicate'||row.code==='filename')throw Error(row.message);
          if(!knownToolSource(f,name)||/(^|\/)libs\//i.test(f.path)){
            // A compatible project implementation is reusable. Call out
            // differences that affect the test scene or camera control.
            if(row.ready&&name!=='ctHumanTest'&&(name!=='ctAnimVariants'||row.canFaceCamera))continue;
            throw Error('无法确认是插件原版，请单独核对');
          }
          if(f.registered.some(n=>n!==name)||extraFields(name,f.asset.get('data.scripts.'+name)).length)
            throw Error('包含其他注册或项目扩展属性，请单独核对');
          if(row.code==='parse'&&f.preload&&normal(f.info.text)===normal(sources[name])){
            mustBeKnown(report);
            action='parse';label='解析';
          }else if(row.builtin&&['preload','stale','incompatible'].includes(row.code)){
            if(!f.preload&&row.code!=='preload')throw Error('请先核对属性及预加载');
            action='repair';label=row.code==='preload'?'启用预加载':'重新解析';
          }else{
            const plan=changePlan(report,name,'upgrade',id);
            changes.push(...plan.changes);
            backupId=plan.changes[0].backupId;
            action='upgrade';label='备份升级';
          }
        }
        const refs=[...new Set([...row.references,...(f?.references||[])])].sort();
        items.push({name,id,action,label,backupId,refs});
      }catch(e){manual.push(name+(id?' #'+id:'')+' · '+describeError(e));}
    }
    const stamp=JSON.stringify([report.signature,items.map(({name,action,id,refs})=>[name,action,id,refs,report.rows[name].facingRefs])]);
    return {action:'batch',required,items,manual,changes,stamp};
  }
  async function replaceText(s,a,text) {
    check(s,true);
    const info=inspectJs(text);
    if(assets.get(idOf(a))!==a)throw Error('原脚本已被替换 #'+idOf(a));
    const before=a.get('file.hash');
    await io.write(a,text);
    await waitFor(()=>a.get('file.hash') && a.get('file.hash')!==before,'脚本回读 #'+idOf(a));
    check(s,true);
    if(await io.read(a)!==text)throw Error('脚本内容回读不一致 #'+idOf(a));
    await parseFile(s,a,info.calls.map(c=>c.name),info.animFacing);
  }
  async function apply(s,plan,progress=()=>{}) {
    check(s,true);
    const {name,id,action}=plan,batch=action==='batch';
    function validate(report){
      const resolved=batch?batchPlan(report,plan.required):changePlan(report,name,action,id);
      if(resolved.stamp!==plan.stamp)throw Error('脚本或引用已改变，请重新核对');
      return resolved;
    }
    const report=await inspect(s,true),current=validate(report);
    const backups=[],attempts=[],verified=[],retained=[];
    const priorIds=new Set(assets.list().map(idOf));
    const backupStamp=a=>JSON.stringify([a.get('type'),a.get('name'),a.get('path'),a.get('preload'),a.get('file.hash')]);
    function checkBackups(){
      for(const {asset,id,stamp} of verified)if(assets.get(id)!==asset||backupStamp(asset)!==stamp)
        throw Error('备份已变化或丢失 #'+id);
    }
    try {
      // Store plain text, never a second executable script with the same registration.
      for(const item of current.changes){
        const {f,original,name}=item;
        progress('核验备份 · '+name+' #'+f.id);
        check(s,true);
        if(await io.read(f.asset)!==original)throw Error('原脚本已变化 #'+f.id);
        check(s,true);
        const existing=backupFor(assets,name,f);
        if(!existing&&!assets.createText)throw Error('当前 Editor 无法创建文本备份');
        const dir=existing?null:await ensureFolder(assets,backupPath,()=>check(s,true));
        const backup=existing||await assets.createText({name:'CTBackup_'+name+'_'+f.id+'_'+Date.now()+'.txt',
          folder:dir,preload:false,text:original});
        if(!backup||!idOf(backup)||(!existing&&priorIds.has(idOf(backup)))||assets.get(idOf(backup))!==backup||
           backup.get('type')!=='text'||backup.get('preload')===true||(!existing&&!inFolder(backup,dir)))
          throw Error('无法确认备份 #'+f.id);
        priorIds.add(idOf(backup));
        backups.push(idOf(backup));
        await waitFor(()=>!!backup.get('file.hash'),'等待备份');
        check(s,true);
        verified.push({asset:backup,id:idOf(backup),stamp:backupStamp(backup)});
        let saved;
        try{saved=await io.read(backup);}
        catch{throw Error('备份 #'+idOf(backup)+' 已保存，但读取失败。原脚本未修改，请检查网络和访问权限后重试。');}
        if(saved!==original)throw Error('备份 #'+idOf(backup)+' 内容与原文件不一致，原脚本未修改。请重新检测。');
        check(s,true);
        checkBackups();
      }
      // A backup upload can take long enough for another editor to start
      // referencing the file being isolated. Recheck before the first write.
      if(action==='keep'||(batch&&backups.length))validate(await inspect(s,true));
      let expected=report.signature;
      // Only the one approved asset can change during each asynchronous
      // operation. Do not adopt another editor's change as our new baseline.
      function beforeWrite(id){
        check(s,true);
        const before=inventory();
        if(before.signature!==expected)throw Error('脚本已变化，请重新核对');
        checkBackups();
        const others=signature(before.files.filter(f=>f.id!==id));
        return written=>{
          check(s,true);
          const after=inventory();
          if(signature(after.files.filter(f=>f.id!==written))!==others)
            throw Error('处理期间其他脚本有变化，请重新核对');
          expected=after.signature;
        };
      }
      for(const item of current.changes){
        const {f,original,text,next}=item,a=f.asset;
        check(s,true);
        progress('更新脚本 · '+item.name+' #'+f.id);
        if(await io.read(a)!==original)throw Error('脚本已变化，请重新核对');
        const finish=beforeWrite(f.id);
        attempts.push(item);
        await replaceText(s,a,text);
        check(s,true);
        if(!a.get('data.scripts.'+next))throw Error('注册名回读不一致 #'+f.id);
        if(action==='keep') {
          if(a.get('data.scripts.'+name))throw Error('旧注册名仍存在 #'+f.id);
          a.set('preload',false,{history:true});
          if(a.get('preload')!==false)throw Error('无法关闭隔离脚本的预加载');
        }
        finish(f.id);
      }
      const targets=batch?current.items.map(item=>({...item})):[current];
      for(const item of targets){
        if(!batch||item.action==='upgrade')continue;
        const {name,id,action,label}=item,row=report.rows[name];
        progress(label+' · '+name);
        if(action==='parse'&&await io.read(row.named[0].asset)!==row.named[0].info.text)
          throw Error('待解析脚本已变化 #'+id);
        const finish=beforeWrite(id);
        if(action==='repair')await repairMetadata(s,name,id,expected);
        else item.id=await ensureOne(s,row,expected);
        retained.push('已'+label+' '+name+' #'+item.id);
        finish(item.id);
      }
      const final=await inspect(s,action==='keep');
      checkBackups();
      if(final.signature!==expected)throw Error('最终核验期间脚本已改变，请重新核对');
      if(action==='keep'){
        if(final.incomplete || current.changes.some(({f})=>final.files.find(x=>x.id===f.id)?.references?.length!==0))
          throw Error('隔离期间直接 ID 引用已变化，请重新核对');
        if(name==='ctAnimVariants'&&final.rows[name].facingRefs?.length&&!final.rows[name].canFaceCamera)
          throw Error('隔离期间有角色开启面向相机，请重新核对');
      }
      for(const {name,id} of targets){
        const row=final.rows[name];
        if(!row.ready||row.id!==id)throw Error('最终注册未通过核验 '+name);
        if(action!=='keep'&&(!row.builtin||name==='ctAnimVariants'&&!row.canFaceCamera))
          throw Error('升级后的源码或属性未通过核验 #'+id);
      }
      return backups;
    } catch(e) {
      const details=[];
      for(const {f,original,text,name} of attempts.reverse()) {
        try {
          check(s,true);
          const live=await io.read(f.asset);
          if(live===text)await replaceText(s,f.asset,original);
          else if(live!==original)throw Error('并发修改');
          check(s,true);
          if(f.asset.get('preload')!==f.preload)f.asset.set('preload',f.preload,{history:true});
          if(!f.asset.get('data.scripts.'+name)||f.asset.get('preload')!==f.preload)throw Error('恢复后回读未通过');
          details.push('已恢复 #'+f.id);
        }catch{details.push('需检查 #'+f.id);}
      }
      throw Error([describeError(e),...details,...retained,...backups.map(id=>'文本备份 #'+id)].join(' · '));
    }
  }
  async function repairMetadata(s,name,id,signature) {
    check(s,true);
    const action=status(name)?.code;
    const report=await inspect(s),entry=report.rows[name];
    check(s,true);
    if(signature!==report.signature || entry?.named.length!==1 || entry.id!==id || entry.code!==action)
      throw Error('脚本已变化，请重新检测');
    const {asset:a,info}=entry.named[0];
    if(!info?.text || info.readError)throw Error('无法核实脚本源码 #'+id);
    // The file endpoint can expose a newer revision before its hash arrives.
    const live=await io.read(a);
    check(s,true);
    const current=inventory();
    if(live!==info.text || current.signature!==signature || current.rows[name]?.code!==entry.code)
      throw Error('脚本已变化，请重新检测');
    if(entry.code==='preload')a.set('preload',true,{history:true});
    else if(['stale','incompatible'].includes(entry.code))await parseFile(s,a,[],info.animFacing);
    else throw Error('当前状态不支持修复');
    check(s,true);
    const result=status(name);
    if(!result.ready || result.id!==id)throw Error('复核未通过 · '+result.message);
  }
  async function ensureLab(s,text) {
    check(s,true);
    const name='ctHumanTest',file=name+'.js',report=await inspect(s);
    check(s,true);
    const lab=labStatus(report.rows[name],text);
    if(lab.kind==='current')return lab.id;
    if(lab.kind!=='install')throw Object.assign(Error(lab.message),{labIssue:lab});
    mustBeKnown(report);
    const a=await create(s,file,text,[name],()=>{
      if(inventory().signature!==report.signature)throw Error('脚本列表已变化，请重试');
    });
    const created=status(name);
    if(!created.ready||created.id!==idOf(a))throw Error(created.message+' · 请检查 #'+idOf(a));
    await organize(s);
    return idOf(a);
  }
  const capabilities=()=>[['编辑权限',!!editor.call('permissions:write')],['状态机',!!assets.createAnimStateGraph],
    ['Template',!!assets.createTemplate],['脚本创建',!!assets.createScript]];
  return {status,inventory,inspect,ensure,pin,changePlan,batchPlan,extensionPlan,apply,installRuntime,ensureLab,capabilities,repairMetadata,layout,organize};
}
