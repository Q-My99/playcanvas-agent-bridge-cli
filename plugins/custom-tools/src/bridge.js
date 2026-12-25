import { TEMPLATE_DIR, catalog, check, components, graph, graphName, resolveRows, validName, inspectModel, facePolicy, modelRotation } from './core.js';
import {eventDefaults,navSuffix,NAV} from './variants.js';
import {inspectClips,prepareClips,loadTrack} from './clips.js';
import {DRIVER,advanced,analyzeClips,mouthConfig} from './mouth.js';
import driverSource from '../runtime/ctMouthDriver.js' with {type:'text'};
import blinkSource from '../runtime/BlinkEyes.js' with {type:'text'};
import explainSource from '../runtime/ctExplainOnSpeech.js' with {type:'text'};
import variantSource from '../runtime/ctAnimVariants.js' with {type:'text'};
import {fingerprint} from './conflicts.js';
import {validateChoices,updateExisting} from './update.js';
import {inspectWorkflow,workflowErrors} from './workflow.js';

const delay = ms => new Promise(done => setTimeout(done,ms));
async function waitFor(fn, label) {
  for (let n=0; n<60; n++) {
    if (fn()) return;
    await delay(100);
  }
  throw Error(label+'未完成，请检查同步状态');
}

export function bridge(editor, pc, runtime, config) {
  const g = editor.api.globals;
  const {assets,entities,selection} = g;
  // Resolve the live scene in this Editor page. A single page may load several
  // scenes without updating its initial window.config.scene values.
  function destination() {
    const scenes=g.realtime?.scenes,current=scenes?.current;
    const sceneId=scenes?current?.id:config.scene?.id;
    const projectId=g.projectId??config.project?.id;
    const root=entities.root,rootId=root?.get('resource_id');
    if (editor.api.globals!==g || g.assets!==assets || g.entities!==entities ||
        !projectId || !sceneId || !rootId || !g.branchId ||
        (config.project?.id && String(config.project.id)!==String(projectId)) ||
        (scenes && (!current?.loaded || !current.data?.entities?.[rootId] ||
          current.data.entities[rootId].parent!=null || entities.get(rootId)!==root))) return null;
    const name=current?.data?.name || editor.call('layout.toolbar.scene')?.dom?.innerText?.split('\n').at(-1) || sceneId;
    return {root,sceneId,projectId,name,project:config.project?.name||projectId,
      key:JSON.stringify([String(projectId),g.branchId,String(sceneId),current?.uniqueId,rootId])};
  }
  const context=()=>destination()?.key;
  const same=s=>!!s.context && s.context===context();
  const scan = id => catalog(assets.list().map(a => ({
    id:Number(a.get('id')),type:a.get('type'),name:a.get('name'),
    path:(a.get('path') || []).map(Number),source:a.get('source_asset_id')
  })),id);
  async function ensureTemplateFolder(folderId,guard) {
    guard();
    const current=scan(folderId).templateFolder;
    if (current) return current.id;
    if (!assets.createFolder) throw Error('编辑器不支持创建 template 子目录');
    const folder=await assets.createFolder({name:TEMPLATE_DIR,folder:assets.get(folderId)});
    guard();
    const id=Number(folder?.get('id'));
    if (!id || folder.get('type')!=='folder' || folder.get('name')!==TEMPLATE_DIR ||
        Number(folder.get('path')?.at(-1))!==folderId || scan(folderId).templateFolder?.id!==id)
      throw Error('template 子目录位置或名称异常，请重新选择目录');
    return id;
  }
  function locate(id,signal,onMiss) {
    const key=Number(id), asset=assets.get(key);
    if (!asset) throw Error('资源已移除，请重新扫描 #'+id);
    const panel=editor.call('layout.assets');
    if (!panel?.assets?.get) {
      selection.set([asset],{history:true});
      throw Error('已选中资源，当前编辑器无法展开 Assets');
    }
    // The panel expects its own Observer, not the asset from api.globals.
    const parentId=Number(asset.get('path')?.at(-1)) || null;
    const folder=parentId ? panel.assets.get(parentId) : null;
    if (parentId && !folder) throw Error('资源目录尚未就绪，请稍后重试');
    if (panel.collapsed) panel.collapsed=false;
    if (panel.searchInput?.value) panel.searchInput.value='';
    const type=panel.dropdownType;
    if (type && type.value!=='all' && type.value!==asset.get('type')) type.value='all';
    editor.call('assets:panel:currentFolder',folder);
    const branch=panel._foldersIndex?.[parentId];
    if (branch) branch.parentsOpen=true;
    selection.set([asset],{history:true});

    // PCUI filters long folders across frames. Only scroll the latest request.
    let frame,attempts=0;
    const cancel=()=>cancelAnimationFrame(frame);
    function reveal() {
      if (signal.aborted || panel.currentFolder!==folder || !selection.items.includes(asset)) return;
      const view=panel.activeView;
      const item=(view===panel.detailsView?panel._rowsIndex:panel._gridIndex)?.[key];
      const node=item?.dom;
      if (node?.getClientRects().length && view.dom.contains(node)) {
        if (!item.selected) panel.select(panel.assets.get(key));
        branch?.dom?.firstElementChild?.scrollIntoView({block:'nearest',inline:'nearest'});
        node.scrollIntoView({block:'nearest',inline:'nearest'});
      } else if (++attempts<60) {
        frame=requestAnimationFrame(reveal);
        return;
      } else onMiss('已打开目录，未找到可见的资源 #'+key);
      signal.removeEventListener('abort',cancel);
    }
    signal.addEventListener('abort',cancel,{once:true});
    reveal();
  }
  function driverStatus(name=DRIVER) {
    const file=editor.call('assets:scripts:assetByScript',name);
    const attrs=file?.get?.('data.scripts.'+name+'.attributes');
    const ready=name==='ctAnimVariants'?attrs?.rulesV1?.type==='string' && attrs?.overrideEnabled?.type==='boolean' &&
      attrs?.randomize?.type==='boolean' && attrs?.autoExplain?.type==='boolean' &&
      Object.entries(eventDefaults).every(([key,value])=>attrs[key]?.type===typeof value) &&
      Object.keys(NAV).every(k=>attrs['receive'+navSuffix(k)]?.type==='boolean' && attrs['target'+navSuffix(k)]?.type==='string'):
      name==='ctExplainOnSpeech'?attrs?.slotName?.type==='string' && attrs?.releaseDelay?.type==='number':
      name==='blinkEyes'?attrs?.leftEyeMorphName?.type==='string' && attrs?.rightEyeMorphName?.type==='string':
      attrs?.mouthDriveMode?.type==='string' && attrs?.profileV1?.type==='string';
    return {ready,id:file?.get?.('id')};
  }
  async function installDriver(s,name=DRIVER) {
    if (![DRIVER,'blinkEyes','ctExplainOnSpeech','ctAnimVariants'].includes(name)) throw Error('未知脚本');
    const assertEditor=()=>{
      if(!same(s) || !editor.call('permissions:write'))throw Error('请确认场景与编辑权限');
    };
    assertEditor();
    if (driverStatus(name).ready) return driverStatus(name).id;
    const filename=name==='blinkEyes'?'BlinkEyes.js':name+'.js';
    const existing=assets.list().filter(a=>a.get('type')==='script' &&
      (a.get('file.filename')?.toLowerCase()===filename.toLowerCase() || a.get('name')?.toLowerCase()===filename.toLowerCase() || a.get('data.scripts.'+name)));
    if(existing.length>1)throw Error('检测到多个同名驱动脚本，请先检查 Scripts');
    if(!existing.length && !assets.createScript)throw Error('当前编辑器无法创建驱动脚本');
    let folder=assets.list().find(a=>a.get('type')==='folder' && a.get('name')==='Scripts' && !a.get('path')?.length);
    if(!existing.length && !folder) {
      if(name!=='ctAnimVariants'||!assets.createFolder)throw Error('缺少工程根目录下的 Scripts 文件夹');
      folder=await assets.createFolder({name:'Scripts',folder:null});
      assertEditor();
      if(folder?.get('name')!=='Scripts'||folder.get('path')?.length)throw Error('请核对 Assets 根目录的 Scripts 文件夹');
    }
    const text=name==='ctAnimVariants'?variantSource:name==='ctExplainOnSpeech'?explainSource:name==='blinkEyes'?blinkSource:driverSource;
    const file=existing[0] || await assets.createScript({filename,text,folder,preload:true});
    assertEditor();
    await waitFor(()=>!!file?.get('file.hash'),'驱动脚本同步');
    assertEditor();
    if(driverStatus(name).ready)return driverStatus(name).id;
    await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('驱动解析超时，请稍后重试')),15000);
      editor.call('scripts:parse',file.observer,(err)=>{
        clearTimeout(timer);
        if(err)reject(Error(String(err)));else resolve();
      });
    });
    if(existing.length && name==='ctAnimVariants' && !driverStatus(name).ready)
      throw Error('当前 ctAnimVariants.js 缺少事件配置属性。请先备份项目定制，更新为插件 runtime 目录的版本并重新解析。');
    await waitFor(()=>driverStatus(name).ready,'驱动属性注册');
    assertEditor();
    return driverStatus(name).id;
  }
  function environment(s) {
    const issues=[];
    if (!same(s)) issues.push('工程、分支或场景变更，请重新选择目录');
    if (!editor.call('permissions:write')) issues.push('当前没有编辑权限');
    if (!entities.root || !assets.createAnimStateGraph || !assets.createTemplate || !g.schema?.components?.getDefaultData)
      issues.push('当前 Editor 无法创建角色或资源');
    if (advanced(s)) {
      if (!driverStatus().ready) issues.push('请在口型配置中安装或解析 ctMouthDriver');
      if (!s.hostReady) issues.push('请先核实小程序宿主的随包脚本加载能力');
    }
    const policy=facePolicy(s);
    if (policy.blink && !driverStatus('blinkEyes').ready) issues.push('请安装或解析 blinkEyes');
    for (const script of ['sdsAudioPlayer','sdsAssistant',...(policy.lip ? ['sdsLipSync'] : [])]) {
      const asset = editor.call('assets:scripts:assetByScript',script);
      if (!asset?.get('data.scripts.'+script)) issues.push('缺少脚本 '+script);
    }
    return issues;
  }
  async function shapes(id,signal) {
    const registry=runtime?.assets;
    const a=registry?.get(id);
    if (!a || a.type!=='model') throw Error('无法访问模型，请重新选择');
    if (!a.resource) await new Promise((resolve,reject)=>{
      const stop = () => finish('已取消');
      const load = () => finish();
      const error = () => finish('模型加载失败');
      const timeout=setTimeout(()=>finish('模型加载超时'),15000);
      function finish(msg) {
        clearTimeout(timeout);
        a.off('load',load); a.off('error',error); signal?.removeEventListener('abort',stop);
        if (msg) reject(Error(msg)); else resolve();
      }
      a.on('load',load); a.on('error',error);
      signal?.addEventListener('abort',stop,{once:true});
      try { registry.load(a); } catch(e) { finish(e.message); }
    });
    return inspectModel(a.resource);
  }
  function inspect(s,signal) {
    const ids=resolveRows(s.rows).map(r=>r.id).filter(Boolean);
    if(s.workflow!==undefined)return inspectWorkflow(runtime,assets,s,resolveRows(s.rows),signal);
    if (advanced(s)) return analyzeClips(runtime,s.modelId,ids,s.hz,signal,loadTrack);
    return inspectClips(runtime,s.modelId,ids,signal);
  }
  async function generate(input,progress,isActive) {
    const s={...input,choices:structuredClone(input.choices||{}),pairs:structuredClone(input.pairs||[]),
      navTargets:{...input.navTargets},eventOptions:{...input.eventOptions},rows:resolveRows(input.rows),params:{...input.params}};
    const target=destination();
    const selectedId=s.catalog.folder.id;
    const selectedPath=s.catalog.path(s.catalog.folder);
    let templateFolderId=s.catalog.templateFolder?.id;
    let controlId;
    function guard() {
      if (!isActive() || !target || !same(s) || target.root!==entities.root) throw Error('工程、分支或场景已切换，请在当前场景重新选择目录');
      if (!editor.call('permissions:write')) throw Error('当前没有编辑权限');
      if(controlId!=null) {
        const status=driverStatus('ctAnimVariants');
        if(!status.ready || status.id!==controlId)throw Error('ctAnimVariants 脚本已变化，请重新生成');
      }
      const folder=templateFolderId && assets.get(templateFolderId);
      if (assets.get(selectedId)?.get('type')!=='folder' || (templateFolderId &&
          (folder?.get('type')!=='folder' || folder.get('name')?.toLowerCase()!==TEMPLATE_DIR ||
           Number(folder.get('path')?.at(-1))!==selectedId)))
        throw Error('生成目录已变化，请重新扫描');
    }
    function preflight() {
      guard();
      s.catalog=scan(selectedId);
      if (s.catalog.path(s.catalog.folder)!==selectedPath ||
          (templateFolderId && templateFolderId!==s.catalog.templateFolder?.id))
        throw Error('生成目录已变化，请重新扫描');
      const checked=check(s);
      const errors = [...environment(s),...checked.errors];
      if (errors.length) throw Error(errors.join(' · '));
      if (checked.plan.length && !input.reviewed) throw Error('请先确认重名处理方式');
      validateChoices(assets,checked.plan);
      return checked.plan;
    }
    preflight();
    progress('复查模型与脚本');
    if (s.workflow!==undefined || s.lip || advanced(s) || facePolicy(s).standard) s.shapes=await shapes(s.modelId);
    if (s.workflow!==undefined) {
      const fresh=await inspect(s);
      guard();
      if (s.evidence?.stamp!==fresh.stamp) throw Error('模型或动画已变化，请重新检测并选择流程');
      s.evidence=fresh;
      const errors=workflowErrors(s);
      if (errors.length) throw Error(errors.join(' · '));
      if(s.sourceId && (!assets.get(s.sourceId)||s.sourceStamp!==fingerprint(assets.get(s.sourceId))))
        throw Error('贴图表现来源已变化，请重新检测');
    }
    if (advanced(s)) {
      progress(s.workflow==='art'?'保留美术口型与原动画':'提取口型曲线 · '+s.hz+' Hz');
      const analysis=s.evidence?.analysis||await inspect(s);
      guard();
      s.mouthConfig=mouthConfig(s,s.rows,analysis);
    }
    preflight();
    // Only create a shared script after review and validation. Reuse an
    // existing file, including one created by another role in this project.
    if(!driverStatus('ctAnimVariants').ready) {
      progress('安装并解析 ctAnimVariants');
      await installDriver(s,'ctAnimVariants');
    }
    controlId=driverStatus('ctAnimVariants').id;
    preflight();
    const folderId=s.catalog.folder.id, graphFolderId=s.catalog.graphFolder.id;
    const guid=pc.guid.create(), rootId=pc.guid.create();
    let stateAsset, root, template, templateRequested=false;
    const notes=[], created=[];
    let repaired=0;
    const graphData=graph(s.rows,s.blend,s.pairs);
    const ref = x => Number(x.get('id'));
    try {
      let voice=null;
      if (s.workflow!=='art' && !advanced(s) && (!facePolicy(s).standard || facePolicy(s).lip) && s.repair!==false && s.shapes?.names.includes('jawOpen')) {
        progress('复查口型冲突');
        voice=await prepareClips({assets,runtime,modelId:s.modelId,ids:s.rows.map(r=>r.id),
          folderId:graphFolderId,guard,progress,created});
        repaired=voice.replacements.size;
      }
      preflight();
      progress('准备 Template 目录');
      templateFolderId=await ensureTemplateFolder(folderId,guard);
      const plan=preflight();
      if (plan.length || s.sourceId) {
        if (voice) {
          s.modelId=voice.modelId;
          s.rows=s.rows.map(row=>({...row,id:voice.replacements.get(row.id)??row.id}));
        }
        const updated=await updateExisting({s,plan,editor,pc,sceneId:target.sceneId,sceneRoot:target.root,guard,progress});
        return {...updated,repaired};
      }
      progress('创建独立动画状态机');
      stateAsset=await assets.createAnimStateGraph({name:graphName(s),folder:assets.get(graphFolderId),preload:true,data:graphData});
      guard();
      if (!stateAsset) throw Error('状态机创建未返回资源');
      const stateId=ref(stateAsset);
      await waitFor(()=>same(s) && assets.get(stateId)?.get('data.layers.0.name')==='Base','状态机同步');
      guard();
      const finalScan=scan(folderId);
      if (finalScan.graphFolder.id!==graphFolderId || finalScan.templateFolder?.id!==templateFolderId) throw Error('资源目录变更，请重新扫描');
      finalScan.byId.delete(stateId);
      const errors=[...environment(s),...check({...s,catalog:finalScan}).errors];
      if (errors.length || !validName(s.name)) throw Error(errors.join(' · ') || 'Template 名无效');
      if (stateAsset.get('name')!==graphName(s) || Number(stateAsset.get('path')?.at(-1))!==graphFolderId ||
        !Object.entries(graphData.transitions).every(([id,t])=>{
          const saved=stateAsset.get('data.transitions.'+id);
          return saved && saved.from===t.from && saved.to===t.to && (saved.time??0)===(t.time??0) &&
            saved.conditions?.[0]?.parameterName===t.conditions?.[0]?.parameterName;
        }) ||
        !s.rows.every(r=>Object.values(stateAsset.get('data.states')||{}).some(x=>x.name===r.key && x.loop===r.loop)))
        throw Error('状态机回读不一致');
      progress('创建角色、绑定动画和脚本');
      if (voice) {
        s.modelId=voice.modelId;
        s.rows=s.rows.map(row=>({...row,id:voice.replacements.get(row.id)??row.id}));
      }
      const parts=components(s,stateId,guid,k=>g.schema.components.getDefaultData(k));
      guard();
      root=entities.create({name:s.role.trim(),resource_id:rootId,parent:target.root,
        children:[{name:'Model',resource_id:guid,rotation:modelRotation(s.params),scale:Array(3).fill(s.params.scale),components:parts}]},
        {history:true,select:false});
      if (!root || !entities.get(guid) || root.get('resource_id')!==rootId ||
        root.get('parent')!==target.root.get('resource_id')) throw Error('角色未创建在当前场景 Root 下');
      function verify(c,id) {
        if (c?.model?.asset!==s.modelId || c.anim?.stateGraphAsset!==stateId ||
          !s.rows.every(r=>c.anim?.animationAssets?.['Base:'+r.key]?.asset===r.id) ||
          c.script?.order?.join()!==parts.script.order.join() ||
          (parts.sound && c.sound?.positional!==false) ||
          (parts.script.scripts.ctAnimVariants && (!c.script?.scripts?.ctAnimVariants?.enabled ||
            Object.entries(parts.script.scripts.ctAnimVariants.attributes).some(([k,v])=>c.script.scripts.ctAnimVariants.attributes?.[k]!==v))) ||
          (parts.script.scripts.blinkEyes && !c.script?.scripts?.blinkEyes?.enabled) ||
          (advanced(s) ? c.script?.scripts?.[DRIVER]?.attributes?.profileV1!==s.mouthConfig.profileV1 :
            facePolicy(s).lip && c.script?.scripts?.sdsLipSync?.attributes?.fallbackAudioPlayerEntity!==id))
          throw Error('模型、动画或脚本引用不一致');
      }
      verify(entities.get(guid).get('components'),guid);
      guard();
      progress('创建 Template · '+s.name);
      templateRequested=true;
      template=await assets.createTemplate({name:s.name,entity:root,folder:assets.get(templateFolderId),preload:true});
      guard();
      if (!template) throw Error('Template 未返回资源，请检查 Assets');
      const id=ref(template);
      progress('验证 Template、动画和口型引用');
      await waitFor(()=>same(s) && assets.get(id)?.get('data.entities') && Number(root.get('template_id'))===id,'Template 关联');
      guard();
      const modelId=root.get('template_ent_ids')?.[guid];
      const saved=assets.get(id);
      if (!modelId || saved.get('name')!==s.name || Number(saved.get('path')?.at(-1))!==templateFolderId ||
          root.get('parent')!==target.root.get('resource_id') || entities.get(rootId)!==root)
        throw Error('Template 名、目录或关联不一致');
      verify(saved.get('data.entities')[modelId]?.components,modelId);
      if (s.select) selection.set([root],{history:true});
      return {id,stateId,rootId,name:s.name,count:s.rows.length,scripts:parts.script.order.length,repaired};
    } catch(e) {
      // Never delete assets when a request may have committed without returning an ID.
      const added = [stateAsset,template].filter(Boolean).map(x=>'#'+ref(x));
      if (templateRequested && !template) notes.push('Template 请求结果待核实，请检查 Assets 后重试');
      const owned=entities.get(rootId);
      if (!templateRequested && same(s) && owned && owned===root && !owned.get('template_id') &&
          owned.get('name')===s.role.trim() && owned.get('children')?.length===1 &&
          owned.get('children')[0]===guid && entities.get(guid)?.get('children')?.length===0) {
        try { await entities.delete([owned],{history:false}); }
        catch { notes.push('实体清理失败'); }
      }
      if (entities.get(rootId) || (!same(s) && root)) added.push('实体 '+rootId);
      if (same(s) && !templateRequested && !entities.get(rootId) && !entities.get(guid) && stateAsset &&
          assets.get(ref(stateAsset))===stateAsset && stateAsset.get('name')===graphName(s) &&
          !s.catalog.byId.has(ref(stateAsset)) && stateAsset.get('type')==='animstategraph' &&
          Number(stateAsset.get('path')?.at(-1))===graphFolderId &&
          !entities.list().some(x=>x.get('components.anim.stateGraphAsset')===ref(stateAsset))) {
        try { await assets.delete([stateAsset]); added.shift(); } catch { notes.push('状态机清理失败'); }
      }
      if (added.length) notes.push('保留待检查 '+added.join(' / '));
      if (created.length) notes.push('口型副本保留在 CTJawFree，可复用或核对 #'+created.join(' / #'));
      throw Error([e.message,...notes].join(' · '));
    }
  }
  const stamp=id=>fingerprint(assets.get(id));
  const instances=id=>entities.list().filter(e=>Number(e.get('template_id'))===id && e.get('parent')===entities.root?.get('resource_id')).length;
  return {scan,context,same,destination,environment,locate,shapes,inspect,generate,stamp,instances,driverStatus,installDriver};
}
