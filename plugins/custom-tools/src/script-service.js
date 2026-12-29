import {driverNames,filename,idOf,inspectJs,describeFile,normal,problems,referenceIndex,resolveScript,runtimeNames,sources} from './script-index.js';

const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function waitFor(test,label) {
  for(let n=0;n<100;n++){if(test())return;await sleep(100);}
  throw Error(label+'超时，请重新检测');
}
const stamp=f=>JSON.stringify([f.id,f.path,f.file,f.hash,f.preload,f.registered]);
const signature=files=>JSON.stringify(files.map(stamp).sort());
const describeError=e=>e?.message||String(e);
function sceneData(editor,id) {
  return new Promise((resolve,reject)=>{
    const fail=()=>{clearTimeout(timer);reject(Error('无法读取场景 '+(id||'列表')));};
    const done=o=>{clearTimeout(timer);resolve(o);};
    const timer=setTimeout(fail,12000);
    if(id==null)editor.call('scenes:list',done,fail);
    else editor.call('scenes:get',id,(err,data)=>err?fail():done(data));
  });
}

// Only talk to this Editor's own file endpoints. No source leaves the project.
export function editorFiles(g) {
  async function request(url,init) {
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),30000);
    try{
      const r=await fetch(url,{...init,cache:'no-store',signal:controller.signal,redirect:'error'});
      if(!r.ok)throw Error('Editor 文件请求失败 HTTP '+r.status);
      return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await r.arrayBuffer());
    }finally{clearTimeout(timer);}
  }
  return {
    read(a){
      const file=encodeURIComponent(a.get('file.filename')||a.get('name'));
      return request('/api/assets/'+idOf(a)+'/file/'+file+'?branchId='+encodeURIComponent(g.branchId));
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
  const {assets,entities}=editor.api.globals;
  const cache=new Map();
  const key=a=>[a.get('id'),a.get('file.hash')].join('/');
  function check(s,write=false) {
    if(!s.context || destination()?.key!==s.context || s.cancelled?.())throw Error('工程、分支或场景已变化，请重新扫描');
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
  async function inspect(s,withRefs=false) {
    check(s);
    const initial=inventory(),queue=initial.files.slice(),current=new Set(queue.map(f=>key(f.asset)));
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
    for(const row of Object.values(report.rows))row.references=[...(refs.byName.get(row.name)||[])];
    for(const f of report.files)f.references=[...(refs.byId.get(String(f.id))||[])];
    if(inventory().signature!==report.signature)throw Error('检测期间脚本变化，请重新检测');
    return report;
  }
  async function parseFile(s,a) {
    check(s,true);
    await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('驱动解析超时，请稍后重试')),20000);
      editor.call('scripts:parse',a.observer,(err,result)=>{
        clearTimeout(timer);
        if(err||result?.scriptsInvalid?.length)reject(Error('解析失败 #'+idOf(a)+' '+(err?.message||err||result.scriptsInvalid.join('、'))));
        else resolve();
      });
    });
    check(s,true);
  }
  async function folder(s,onCreate){
    const roots=assets.list().filter(a=>a.get('name')==='Scripts'&&!a.get('path')?.length);
    if(roots.length>1||roots.length && roots[0].get('type')!=='folder')throw Error('请先整理根目录的 Scripts 同名资源');
    if(roots.length)return roots[0];
    if(!assets.createFolder)throw Error('缺少根目录 Scripts 文件夹');
    check(s,true);
    const created=await assets.createFolder({name:'Scripts',folder:null});
    onCreate?.(created);
    check(s,true);
    if(created?.get('name')!=='Scripts'||created.get('path')?.length)throw Error('请核对新建的 Scripts 文件夹');
    return created;
  }
  function mustBeKnown(report) {
    const unknown=report.files.filter(f=>!f.registered.length && (!f.info?.calls||f.info.dynamic));
    if(unknown.length)throw Error('存在无法识别的未解析脚本，请先核对 '+unknown.map(f=>'#'+f.id).join('、'));
  }
  async function create(s,file,text,names,guard) {
    if(!assets.createScript)throw Error('当前编辑器不能创建脚本');
    const dir=await folder(s);
    check(s,true);guard();
    const a=await assets.createScript({filename:file,text,folder:dir,preload:true});
    if(!a)throw Error('没有返回新脚本，请重新检测');
    await waitFor(()=>!!a.get('file.hash'),'同步 '+file);
    check(s,true);
    if(!names.every(n=>a.get('data.scripts.'+n)))await parseFile(s,a);
    check(s,true);
    if(!names.every(n=>a.get('data.scripts.'+n)))throw Error('脚本已创建 #'+idOf(a)+'，但缺少预期注册名，请核对源码');
    return a;
  }
  async function ensure(s,required,progress=()=>{}) {
    check(s,true);
    let report=await inspect(s);
    for(const name of required) {
      const r=report.rows[name];
      if(!r.ready && !r.auto)throw Error(r.message);
    }
    if(required.some(n=>!report.rows[n].ready))mustBeKnown(report);
    for(const name of required) {
      check(s,true);
      const r=status(name);
      if(r.ready)continue;
      if(!r.auto)throw Error(r.message);
      progress('补齐依赖 · '+name);
      const prior=inventory().signature;
      const a=r.parseId?assets.get(r.parseId):await create(s,filename(name),sources[name],[name],()=>{
        if(inventory().signature!==prior)throw Error('脚本列表已变化，请重新检测');
      });
      if(r.parseId)await parseFile(s,a);
      const after=status(name);
      if(!after.ready||after.id!==idOf(a))throw Error(after.message+' · 请检查 #'+idOf(a));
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
      return [item?.id,item?.hash,item?.ready];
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
    if(parsed.dynamic || new Set(names).size!==names.length || !names.length)throw Error('团队文件存在重复注册或无法识别注册名');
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
      const dir=await folder(s,a=>{newDir=a;});
      check(s,true);
      if(inventory().signature!==report.signature)throw Error('脚本列表变化，请重新检测');
      script=await assets.upload({name:file.name,filename:file.name,type:'script',folder:dir,preload:false,
        file:new Blob([text],{type:'text/javascript'}),data:{scripts:{},loading:false,loadingType:0}});
      if(!owned(script)||script.get('type')!=='script')throw Error('无法确认新建运行库的资产 ID');
      await waitFor(()=>!!script.get('file.hash'),'同步 '+file.name);
      hash=script.get('file.hash');
      await parseFile(s,script);
      // The parse callback can precede delivery of the script metadata over realtime.
      await waitFor(()=>names.every(n=>script.get('data.scripts.'+n)),'同步运行库注册信息');
      check(s,true);
      if(!owned(script)||script.get('file.hash')!==hash)throw Error('导入期间运行库已变化');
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


  function changePlan(report,name,action,id) {
    const r=report.rows[name],chosen=r?.named.find(f=>f.id===id);
    if(!chosen || !Object.hasOwn(sources,name) || !report.scenes)throw Error('只能处理已识别的内置扩展');
    if(report.incomplete)throw Error('引用检查不完整，暂不允许改写');
    if(report.files.some(f=>!f.hash||f.info?.readError||f.info?.syntaxError))throw Error('存在未核实的源码，暂停改写');
    const keep=action==='keep';
    if(keep && (chosen.info?.syntaxError || !chosen.info?.text || chosen.hints.filter(n=>n===name).length!==1 || r.named.length<2 || !chosen.preload || problems(name,chosen.asset.get('data.scripts.'+name)).length))
      throw Error('请选择属性兼容且开启预加载的保留版本');
    if(!keep && (action!=='upgrade'||r.named.length!==1))throw Error('请先处理重复注册');
    if(!keep && (!chosen.preload || normal(chosen.info.text)===normal(sources[name])))throw Error('请先核对预加载与解析状态');
    const affected=keep?r.named.filter(f=>f!==chosen):[chosen];
    const changes=affected.map(f=>{
      const call=f.info?.calls?.[0];
      if(!f.hash||!f.info?.text || f.info.dynamic || f.info.calls?.length!==1||call?.name!==name ||
          f.registered.length!==1||f.registered[0]!==name)
        throw Error('#'+f.id+' 非独立单注册脚本，需手动处理');
      if(keep && f.references.length)throw Error('#'+f.id+' 存在直接 ID 引用，不能隔离');
      const next=keep?'ctArchived_'+f.id+'_'+name:name;
      if(keep && report.files.some(x=>x.registered.includes(next)||x.hints.includes(next)))
        throw Error('隔离注册名已存在 '+next);
      const original=f.info.text;
      const text=keep?original.slice(0,call.start)+JSON.stringify(next)+original.slice(call.end):sources[name];
      return {f,original,text,next};
    });
    return {name,id,action,changes,stamp:JSON.stringify([report.signature,r.references.slice().sort(),
      r.named.map(f=>[f.id,f.references.slice().sort()])])};
  }
  async function replaceText(s,a,text) {
    check(s,true);
    const before=a.get('file.hash');
    await io.write(a,text);
    await waitFor(()=>a.get('file.hash') && a.get('file.hash')!==before,'脚本回读 #'+idOf(a));
    check(s,true);
    if(await io.read(a)!==text)throw Error('脚本内容回读不一致 #'+idOf(a));
    await parseFile(s,a);
  }
  async function apply(s,plan) {
    check(s,true);
    const report=await inspect(s,true),{name,id,action}=plan;
    const current=changePlan(report,name,action,id);
    if(current.stamp!==plan.stamp)throw Error('脚本或引用已改变，请重新核对');
    if(!assets.createText)throw Error('当前 Editor 无法创建文本备份');
    const backups=[],attempts=[];
    try {
      // Store plain text, never a second executable script with the same registration.
      for(const item of current.changes){
        const {f,original}=item;
        check(s,true);
        if(await io.read(f.asset)!==original)throw Error('原脚本已变化 #'+f.id);
        check(s,true);
        const backup=await assets.createText({name:'CTBackup_'+name+'_'+f.id+'_'+Date.now()+'.txt',
          folder:assets.get(Number(f.asset.get('path')?.at(-1)))||undefined,preload:false,text:original});
        if(!backup||backup.get('type')!=='text')throw Error('无法备份 #'+f.id);
        backups.push(idOf(backup));
        await waitFor(()=>!!backup.get('file.hash'),'等待备份');
        check(s,true);
        if(await io.read(backup)!==original)throw Error('备份校验失败，未改写原文件');
      }
      let expected=report.signature;
      for(const item of current.changes){
        const {f,original,text,next}=item,a=f.asset;
        check(s,true);
        if(await io.read(a)!==original||inventory().signature!==expected)throw Error('脚本已变化，请重新核对');
        attempts.push(item);
        await replaceText(s,a,text);
        check(s,true);
        if(!a.get('data.scripts.'+next))throw Error('注册名回读不一致 #'+f.id);
        if(action==='keep') {
          if(a.get('data.scripts.'+name))throw Error('旧注册名仍存在 #'+f.id);
          a.set('preload',false,{history:true});
          if(a.get('preload')!==false)throw Error('无法关闭隔离脚本的预加载');
        }
        expected=inventory().signature;
      }
      const final=await inspect(s);
      if(!final.rows[name].ready || final.rows[name].id!==id)throw Error('最终注册未通过核验 '+name);
      return backups;
    } catch(e) {
      const details=[];
      for(const {f,original,text} of attempts.reverse()) {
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
      throw Error([describeError(e),...details,...backups.map(id=>'文本备份 #'+id)].join(' · '));
    }
  }
  async function repairMetadata(s,name,id,signature) {
    check(s,true);
    const report=inventory(),entry=report.rows[name];
    if(signature!==report.signature || entry?.named.length!==1 || entry.id!==id)
      throw Error('脚本已变化，请重新检测');
    const a=entry.named[0].asset;
    if(entry.code==='preload')a.set('preload',true,{history:true});
    else if(['stale','incompatible'].includes(entry.code))await parseFile(s,a);
    else throw Error('当前状态不支持修复');
    check(s,true);
    const result=status(name);
    if(!result.ready || result.id!==id)throw Error('复核未通过 · '+result.message);
  }
  async function ensureLab(s,text) {
    check(s,true);
    const name='ctHumanTest',file=name+'.js',report=await inspect(s);
    const matching=report.files.filter(f=>f.registered.includes(name)||f.hints.includes(name)||f.file.toLowerCase()===file.toLowerCase());
    if(matching.length) {
      const f=matching[0];
      if(matching.length!==1 || !f.preload || !f.registered.includes(name) || !f.info?.text)
        throw Error('请在「工程依赖」核对测试脚本的重名、预加载和注册信息 '+matching.map(x=>'#'+x.id).join('、'));
      if(normal(f.info.text)!==normal(text))
        throw Error('测试脚本 #'+f.id+' 与当前版本不同。请在「工程依赖 → ctHumanTest」核对后选择「备份升级…」，再重新 Launch。');
      return f.id;
    }
    mustBeKnown(report);
    const a=await create(s,file,text,[name],()=>{
      if(inventory().signature!==report.signature)throw Error('脚本列表已变化，请重试');
    });
    return idOf(a);
  }
  const capabilities=()=>[['编辑权限',!!editor.call('permissions:write')],['状态机',!!assets.createAnimStateGraph],
    ['Template',!!assets.createTemplate],['脚本创建',!!assets.createScript]];
  return {status,inventory,inspect,ensure,pin,changePlan,apply,installRuntime,ensureLab,capabilities,repairMetadata};
}
