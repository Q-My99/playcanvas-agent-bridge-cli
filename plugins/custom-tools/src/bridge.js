import { TEMPLATE_DIR, catalog, check, components, graph, graphName, resolveRows, validName, inspectModel, facePolicy, modelRotation } from './core.js';
import {scriptService} from './script-service.js';
import {neededIssues,sources,facingUpgrade} from './script-index.js';
import {verifyModel} from './verify.js';
import {inspectClips,prepareClips,loadTrack,normalReport} from './clips.js';
import {DRIVER,advanced,analyzeClips,mouthConfig} from './mouth.js';
import {fingerprint} from './conflicts.js';
import {checkOtherScenes,validateChoices,updateExisting} from './update.js';
import {inspectWorkflow,workflowErrors} from './workflow.js';
import {modelPreloadPlan,enablePreload} from './first-frame.js';
import {hasPropTag,propService,verifiedModels} from './prop-service.js';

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
    path:(a.get('path') || []).map(Number),source:a.get('source_asset_id'),preload:a.get('preload'),
    propCopy:a.get('type')==='animation'&&hasPropTag(a),
    get propFor(){return this.propCopy&&assets.get(this.id)===a?verifiedModels(a,assets):[];}
  })),id);
  const props=propService(editor,runtime,same,scan);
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
  const dependencies=scriptService(editor,destination);
  const driverStatus=(name=DRIVER)=>dependencies.status(name);
  async function installDriver(s,name=DRIVER) {
    if(!Object.hasOwn(sources,name))throw Error('未知脚本');
    const report=await dependencies.ensure(s,[name]);
    return report.rows[name].id;
  }
  function environment(s,report=dependencies.inventory()) {
    const issues=[];
    if (!same(s)) issues.push('工程、分支或场景变更，请重新选择目录');
    if (!editor.call('permissions:write')) issues.push('当前没有编辑权限');
    if (!entities.root || !assets.createAnimStateGraph || !assets.createTemplate || !g.schema?.components?.getDefaultData)
      issues.push('当前 Editor 无法创建角色或资源');
    if (advanced(s) && !s.hostReady)issues.push('请先核实小程序宿主的随包脚本加载能力');
    const variants=report.rows.ctAnimVariants;
    if(s.eventOptions?.faceCamera && variants?.ready && !variants.canFaceCamera)issues.push(facingUpgrade);
    return issues.concat(neededIssues(report,facePolicy(s).order));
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
  const inspectNormals=(id,signal)=>normalReport(runtime,id,signal);
  function firstFrame(s,apply=false){
    const guard=()=>{
      if(!same(s) || !editor.call('permissions:write'))throw Error('工程、场景或编辑权限已变化');
    };
    if(apply)guard();
    if(!same(s)||!s.modelId||!s.confirmed)return null;
    const catalog=apply?scan(s.catalog.folder.id):s.catalog;
    if(!catalog.models.some(a=>a.id===s.modelId))throw Error('主模型已移出角色目录，请重新扫描');
    const folder=catalog.templateFolder?.id;
    const templates=folder?[...catalog.byId.values()].filter(a=>a.type==='template' &&
      a.path.at(-1)===folder && a.name.toLowerCase()===s.name.toLowerCase()):[];
    if(templates.length>1)throw Error('有多个同名模板，请先核对首帧资源');
    const template=templates.length===1 && assets.get(templates[0].id);
    const parts=template?Object.values(template.get('data.entities')||{}).map(e=>e.components)
      .filter(c=>c?.model?.asset && c.script?.scripts?.sdsAssistant):[];
    if(template && parts.length!==1)throw Error('同名模板没有唯一的数字人模型，请先检查模板');
    const existing=parts[0]?.model;
    const model=existing||{asset:s.modelId};
    const plan=modelPreloadPlan(assets,model);
    const label=existing?'模板 '+s.name+' 的模型 #'+model.asset:'主模型 #'+model.asset;
    const ids=plan.pending.map(a=>a.id);
    const bytes=plan.pending.reduce((sum,a)=>sum+Number(a.size||0),0);
    const stamp=JSON.stringify([label,templates[0]?.id,plan.assets.map(a=>[a.id,a.preload,a.asset.get('file.hash')]),plan.missing]);
    if(apply){
      if(stamp!==s.preloadStamp)throw Error('首帧资源已变化，请核对后重试');
      if(plan.missing.length)throw Error('请先检查缺失资源 #'+plan.missing.join('、#'));
      enablePreload(plan,guard);
    }
    return {label,ids,bytes,stamp,missing:plan.missing};
  }
  function selectedNormals(s) {
    if(!s.fixNormals)return null;
    if(!s.normals?.issues.length || s.normals.id!==s.modelId)throw Error('请先重新检测当前模型的表情法线');
    return s.normals;
  }
  // Repair an existing character without regenerating its graph or template.
  async function copyNormals(s,progress){
    const folderId=s.catalog.folder.id,created=[],normals=selectedNormals(s);
    if(!normals || !s.confirmed)throw Error('请先确认主模型并开启表情法线修复');
    const guard=()=>{
      if(s.cancelled?.() || !same(s) || !editor.call('permissions:write'))throw Error('工程、场景或编辑权限已变化');
      if(!scan(folderId).models.some(x=>x.id===s.modelId))throw Error('主模型已移出角色目录，请重新扫描');
    };
    guard();
    try {
      const copy=await prepareClips({assets,runtime,modelId:s.modelId,folderId,repairJaw:false,normals,progress,guard,created});
      return copy.modelId;
    } catch(e) {
      throw Error(e.message+(created.length?' · 请核对 CTMorphNormals 中的副本 #'+created.join(' / #'):''));
    }
  }
  async function reviewRemoval(s,plan) {
    const ids=new Set(plan.filter(p=>p.action==='remove').map(p=>String(p.asset.id)));
    if(!ids.size)return;
    function guard(){
      if(s.cancelled?.()||!same(s)||!editor.call('permissions:write'))throw Error('场景或编辑权限已变化，请重新核对');
    }
    guard();
    validateChoices(assets,plan);
    await checkOtherScenes(editor,destination().sceneId,ids,guard);
    guard();
    validateChoices(assets,plan);
  }
  async function generate(input,progress,isActive) {
    const s={...input,choices:structuredClone(input.choices||{}),pairs:structuredClone(input.pairs||[]),
      navTargets:{...input.navTargets},eventOptions:{...input.eventOptions},rows:resolveRows(input.rows),params:{...input.params}};
    const target=destination();
    const selectedId=s.catalog.folder.id;
    const selectedPath=s.catalog.path(s.catalog.folder),graphFolderId=s.catalog.graphFolder.id;
    const sourceIds=[...new Set([s.modelId,...s.rows.map(row=>row.id)].filter(Boolean))];
    const sourceStamp=()=>JSON.stringify(sourceIds.map(id=>{
      const a=assets.get(id);
      return a&&[id,a.get('name'),a.get('path'),a.get('type'),a.get('file.hash'),a.get('data.mapping'),a.get('data.events'),a.get('source_asset_id'),verifiedModels(a,assets)];
    }));
    const initialSources=sourceStamp();
    let templateFolderId=s.catalog.templateFolder?.id;
    let checkDrivers;
    function guard() {
      if (!isActive() || !target || !same(s) || target.root!==entities.root) throw Error('工程、分支或场景已切换，请在当前场景重新选择目录');
      if (!editor.call('permissions:write')) throw Error('当前没有编辑权限');
      checkDrivers?.();
      const folder=templateFolderId && assets.get(templateFolderId);
      if (assets.get(selectedId)?.get('type')!=='folder' || (templateFolderId &&
          (folder?.get('type')!=='folder' || folder.get('name')?.toLowerCase()!==TEMPLATE_DIR ||
           Number(folder.get('path')?.at(-1))!==selectedId)))
        throw Error('生成目录已变化，请重新扫描');
    }
    function preflight() {
      guard();
      s.catalog=scan(selectedId);
      if (s.catalog.path(s.catalog.folder)!==selectedPath || s.catalog.graphFolder.id!==graphFolderId ||
          (templateFolderId && templateFolderId!==s.catalog.templateFolder?.id))
        throw Error('生成目录已变化，请重新扫描');
      const checked=check(s);
      const errors = [...environment(s),...checked.errors];
      if (errors.length) throw Error(errors.join(' · '));
      if(sourceStamp()!==initialSources)throw Error('生成期间模型或动画已变化，请重新扫描');
      if (checked.plan.length && !input.reviewed) throw Error('请先确认重名处理方式');
      validateChoices(assets,checked.plan);
      return checked.plan;
    }
    preflight();
    const normals=selectedNormals(s);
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
    const reviewedPlan=preflight();
    // Repeat the dialog's read-only check before any script or clip writes.
    // updateExisting also rechecks immediately before retiring the old IDs.
    if(reviewedPlan.some(p=>p.action==='remove')){
      progress('核对其他场景引用');
      try{await reviewRemoval({...s,cancelled:()=>!isActive()},reviewedPlan);}
      catch(error){
        // This is the last read-only gate. Failures later in the update may
        // involve a rollback and must keep their own recovery instructions.
        if(same(s)&&isActive())throw Object.assign(new Error(error.message),{removalBlocked:true});
        throw error;
      }
      preflight();
    }
    const required=facePolicy(s).order;
    const report=await dependencies.ensure({...s,cancelled:()=>!isActive()},required,progress);
    s.legacyVariants=!report.rows.ctAnimVariants.canFaceCamera;
    if(s.legacyVariants && s.eventOptions?.faceCamera)throw Error(facingUpgrade);
    checkDrivers=dependencies.pin(report,required);
    preflight();
    const folderId=s.catalog.folder.id;
    const guid=pc.guid.create(), rootId=pc.guid.create();
    let stateAsset, root, template, templateRequested=false,graphStamp;
    const notes=[], created=[];
    let repaired=0;
    const graphData=graph(s.rows,s.blend,s.pairs);
    // Resolve the output template, including retained art overrides and repaired copies.
    function preloadBoundModel(templateId){
      try {
        guard();
        const parts=Object.values(assets.get(templateId).get('data.entities')).map(e=>e.components)
          .find(c=>c?.model?.asset===s.modelId && c.script?.scripts?.sdsAssistant);
        const plan=modelPreloadPlan(assets,parts?.model||{asset:s.modelId});
        const changed=enablePreload(plan,guard);
        return {changed,missing:plan.missing};
      } catch(error) {
        // The template has already been committed. Keep its ID and any backup IDs.
        return {changed:0,missing:[],error:error.message||'首帧预加载未完成'};
      }
    }
    const ref = x => Number(x.get('id'));
    try {
      let prepared;
      const repairJaw=s.workflow!=='art' && !advanced(s) && (!facePolicy(s).standard || facePolicy(s).lip) &&
        s.repair!==false && s.shapes?.names.includes('jawOpen');
      if (repairJaw || normals) {
        if(repairJaw)progress('复查口型冲突');
        prepared=await prepareClips({assets,runtime,modelId:s.modelId,ids:s.rows.map(r=>r.id),
          folderId:graphFolderId,roleFolderId:folderId,repairJaw,normals,guard,progress,created});
        repaired=prepared.replacements.size;
      }
      function bindPrepared(){
        if(!prepared)return;
        s.originalModelId=s.modelId;
        s.modelId=prepared.modelId;
        s.rows=s.rows.map(row=>({...row,id:prepared.replacements.get(row.id)??row.id}));
      }
      const normalCopy=normals?prepared.modelId:null;
      preflight();
      progress('准备 Template 目录');
      templateFolderId=await ensureTemplateFolder(folderId,guard);
      const plan=preflight();
      if (plan.length || s.sourceId) {
        bindPrepared();
        const updated=await updateExisting({s,plan,editor,pc,sceneId:target.sceneId,sceneRoot:target.root,guard,progress});
        return {...updated,repaired,normalCopy,firstFrame:preloadBoundModel(updated.id)};
      }
      progress('创建独立动画状态机');
      stateAsset=await assets.createAnimStateGraph({name:graphName(s),folder:assets.get(graphFolderId),preload:true,data:graphData});
      guard();
      if (!stateAsset) throw Error('状态机创建未返回资源');
      const stateId=ref(stateAsset);
      if(!stateId || s.catalog.byId.has(stateId))throw Error('未返回新的状态机 ID，请刷新冲突');
      await waitFor(()=>same(s) && assets.get(stateId)?.get('data.layers.0.name')==='Base','状态机同步');
      guard();
      if(assets.get(stateId)!==stateAsset || stateAsset.get('type')!=='animstategraph')
        throw Error('状态机资源已变化，请重新扫描');
      graphStamp=fingerprint(stateAsset);
      if(sourceStamp()!==initialSources)throw Error('生成期间模型或动画已变化，请重新扫描');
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
      bindPrepared();
      const bound=[...new Set([s.modelId,...s.rows.map(r=>r.id)])].map(id=>{
        const a=assets.get(id);
        if(!a||a.get('type')!==(id===s.modelId?'model':'animation'))throw Error('角色资源引用失效 #'+id);
        return {id,a,hash:a.get('file.hash')};
      });
      function verifyReferences(){
        if(assets.get(stateId)!==stateAsset||fingerprint(stateAsset)!==graphStamp||
           sourceStamp()!==initialSources||bound.some(({id,a,hash})=>assets.get(id)!==a||a.get('file.hash')!==hash))
          throw Error('创建期间状态机、模型或动画引用已变化，请重新核对');
      }
      const parts=components(s,stateId,guid,k=>g.schema.components.getDefaultData(k));
      const expected=structuredClone(parts);
      guard();
      root=entities.create({name:s.role.trim(),resource_id:rootId,parent:target.root,
        children:[{name:'Model',resource_id:guid,rotation:modelRotation(s.params),scale:Array(3).fill(s.params.scale),components:parts}]},
        {history:true,select:false});
      if (!root || !entities.get(guid) || root.get('resource_id')!==rootId ||
        root.get('parent')!==target.root.get('resource_id')) throw Error('角色未创建在当前场景 Root 下');
      verifyModel(entities.get(guid).get('components'),expected,guid,'场景实例');
      guard();
      verifyReferences();
      if(assets.list().some(a=>
        Number(a.get('path')?.at(-1))===templateFolderId && a.get('name')?.toLowerCase()===s.name.toLowerCase()))
        throw Error('创建模板前输出资源已变化，请刷新冲突');
      progress('创建 Template · '+s.name);
      templateRequested=true;
      template=await assets.createTemplate({name:s.name,entity:root,folder:assets.get(templateFolderId),preload:true});
      guard();
      if (!template) throw Error('Template 未返回资源，请检查 Assets');
      const id=ref(template);
      if(!id || id===stateId || finalScan.byId.has(id) || template.get('type')!=='template')
        throw Error('未返回新的模板 ID，请核对 Assets');
      progress('验证 Template、动画和口型引用');
      await waitFor(()=>same(s) && assets.get(id)?.get('data.entities') && Number(root.get('template_id'))===id,'Template 关联');
      guard();
      verifyReferences();
      const ids=root.get('template_ent_ids'),modelId=ids?.[guid];
      const saved=assets.get(id);
      if (!modelId || Object.values(ids).filter(x=>x===modelId).length!==1 ||
          entities.get(guid)?.get('parent')!==rootId || saved!==template ||
          saved.get('name')!==s.name || Number(saved.get('path')?.at(-1))!==templateFolderId ||
          root.get('parent')!==target.root.get('resource_id') || entities.get(rootId)!==root)
        throw Error('Template 名、目录或关联不一致');
      verifyModel(saved.get('data.entities')[modelId]?.components,expected,modelId,'模板');
      verifyModel(entities.get(guid)?.get('components'),expected,guid,'场景实例');
      const firstFrame=preloadBoundModel(id);
      if (s.select) selection.set([root],{history:true});
      return {id,stateId,rootId,name:s.name,count:s.rows.length,scripts:parts.script.order.length,repaired,normalCopy,firstFrame};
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
          graphStamp && fingerprint(stateAsset)===graphStamp &&
          assets.get(ref(stateAsset))===stateAsset && stateAsset.get('name')===graphName(s) &&
          !s.catalog.byId.has(ref(stateAsset)) && stateAsset.get('type')==='animstategraph' &&
          Number(stateAsset.get('path')?.at(-1))===graphFolderId &&
          !entities.list().some(x=>x.get('components.anim.stateGraphAsset')===ref(stateAsset)) &&
          !assets.list().some(x=>x.get('type')==='template' && Object.values(x.get('data.entities')||{})
            .some(e=>Number(e.components?.anim?.stateGraphAsset)===ref(stateAsset)))) {
        try { await assets.delete([stateAsset]); added.shift(); } catch { notes.push('状态机清理失败'); }
      }
      if (added.length) notes.push('保留待检查 '+added.join(' / '));
      if (created.length) notes.push('保留生成的副本，请核对 #'+created.join(' / #'));
      throw Error([e.message,...notes].join(' · '));
    }
  }
  const stamp=id=>fingerprint(assets.get(id));
  const instances=id=>entities.list().filter(e=>Number(e.get('template_id'))===id && e.get('parent')===entities.root?.get('resource_id')).length;
  return {scan,context,same,destination,environment,dependencies,locate,shapes,inspect,inspectNormals,copyNormals,props,firstFrame,reviewRemoval,generate,stamp,instances,driverStatus,installDriver};
}
