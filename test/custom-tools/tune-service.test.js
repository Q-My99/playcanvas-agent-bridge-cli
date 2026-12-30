import {test,expect} from 'bun:test';
import {motionEditor} from '../../plugins/custom-tools/src/tune-service.js';
import {verifiedTag} from '../../plugins/custom-tools/src/prop-service.js';
import {graph,mapping,resolveRows} from '../../plugins/custom-tools/src/core.js';
import {variantAttributes} from '../../plugins/custom-tools/src/variants.js';
import {completePairs} from '../../plugins/custom-tools/src/transitions.js';

const clone=x=>structuredClone(x);
const row=(s,key)=>s.rows.find(r=>r.key===key);
const edge=(s,from,to)=>s.pairs.find(p=>p.from===from&&p.to===to);
const scriptPath='script.scripts.ctAnimVariants.attributes';
const fixture=()=>{
  const db=new Map(),tree=new Map(),history=[],writes=[],saved=[],docs=new Map();
  const state={context:'project/branch/scene',write:true};
  const document=id=>({whenNothingPending(done){saved.push(id);queueMicrotask(done);}});
  function observer(data){
    const find=keys=>keys.reduce((x,k)=>x?.[k],data);
    function set(path,value){
      const parts=path.split('.'),last=parts.pop(),target=find(parts);
      if(value===undefined)delete target[last];else target[last]=clone(value);
      writes.push([data.id||data.resource_id,path,obj.history.enabled]);
      obj.afterSet?.(path);
    }
    const obj={history:{enabled:true},data,get:k=>find(k.split('.')),set,unset:key=>set(key,undefined)};
    return obj;
  }
  function asset(id,type,name,path=[],data={}){
    const o=observer({id,type,name,path,data,uniqueId:id+1000,file:{hash:'version-'+id}});
    db.set(id,o);docs.set(id+1000,document(id));
    return o;
  }
  asset(1,'folder','角色');
  asset(2,'folder','Animation',[1]);
  asset(3,'folder','template',[1]);
  asset(4,'model','角色',[1]);
  const clips=['idle','walk','run','talk','aixin','wave','walk2','dance'].map((name,i)=>{
    asset(31+i,'animation',name,[1,2]);
    return {name,id:31+i};
  });
  asset(39,'animation','外部动画',[99]);
  const rows=resolveRows(mapping(clips.slice(0,4)));
  rows.push({key:'bixin',id:35,loop:true,custom:true},{key:'huishou',id:36,loop:true,custom:true});
  const s={blend:.25,rows};
  const pairs=completePairs(s);
  Object.assign(pairs.find(p=>p.from==='bixin' && p.to==='walk'),{time:.37,automatic:false,exact:true});
  const gr=asset(21,'animstategraph','角色_AnimStateGraph',[1,2],graph(rows,s.blend,pairs));
  gr.data.data.states[9].posX=-45;gr.data.data.layers[0].custom='preserve';
  const baseAttrs={...variantAttributes(s),autoExplain:true,customProperty:'original'};
  const model={
    model:{asset:4,mapping:{0:700}},
    anim:{stateGraphAsset:21,animationAssets:Object.fromEntries(rows.map(r=>['Base:'+r.key,{asset:r.id,extra:'keep'}])),speed:1,masks:{0:{mask:{Root:true}}}},
    script:{order:['sdsAssistant','ctAnimVariants','artFace'],scripts:{
      sdsAssistant:{attributes:{walkSpeed:2}},
      ctAnimVariants:{enabled:true,attributes:baseAttrs},
      artFace:{enabled:true,attributes:{blend:.2}}
    }}
  };
  const tpl=asset(22,'template','角色',[1,3],{entities:{
    root:{name:'角色',components:{}},m:{name:'Model',parent:'root',components:model}
  }});
  function entity(id,fields={}){
    const o=observer({resource_id:id,name:id,components:{},...fields});
    tree.set(id,o);return o;
  }
  const root=entity('scene');
  function instance(name){
    const id=name+'-model';
    const owner=entity(name,{parent:'scene',template_id:22,template_ent_ids:{[name]:'root',[id]:'m'}});
    const child=entity(id,{parent:name,components:clone(model)});
    return {owner,child};
  }
  const {owner,child}=instance('current');
  const attrs=c=>c.script.scripts.ctAnimVariants.attributes;
  Object.assign(attrs(child.data.components),{overrideEnabled:true,receiveStart:false,targetWait:'bixin',targetStop:'huishou',autoExplain:false});
  const g={
    entities:{root,list:()=>[...tree.values()],get:id=>tree.get(id)},
    assets:{list:()=>[...db.values()],get:id=>db.get(id)},
    selection:{items:[owner]},history:{add:entry=>history.push(entry)},
    realtime:{scenes:{current:document('scene')},assets:{get:key=>docs.get(key)}}
  };
  const editor={api:{globals:g},call:key=>key==='permissions:write'&&state.write};
  const api={context:()=>state.context,same:s=>s.context===state.context};
  const service=motionEditor(editor,{},api);
  const read=(key='e:current-model')=>{
    const session=service.open(key),draft=clone(session.initial);
    return {session,draft,review:(sync=false)=>service.plan(session,draft,sync)};
  };
  const snapshot=()=>clone([gr.data,tpl.data,...[...tree.values()].map(e=>e.data)]);
  return {service,read,gr,tpl,db,child,owner,model,attrs,instance,entity,state,history,writes,saved,snapshot,g,api};
};

test('选择面向相机时复查脚本能力，确认期间脚本变更不能写入无效配置',async()=>{
  const f=fixture(),{draft,review}=f.read();
  draft.eventOptions.faceCamera=true;
  f.api.driverStatus=()=>({ready:true,id:111,hash:'1',canFaceCamera:false});
  expect(()=>review(true)).toThrow('面向相机需要新版');
  f.api.driverStatus=()=>({ready:true,id:111,hash:'2',canFaceCamera:true});
  const plan=review(true);
  f.api.driverStatus=()=>({ready:true,id:111,hash:'3',canFaceCamera:true});
  await expect(f.service.save(plan)).rejects.toThrow('变化');
  expect(f.writes).toEqual([]);
  await f.service.save(review(true));
  expect(f.attrs(f.model).faceCamera).toBe(true);
  expect(f.attrs(f.child.data.components).faceCamera).toBe(true);
  expect(f.read().draft.eventOptions.faceCamera).toBe(true);
});

test('按场景父节点、Model 或模板读取实际绑定和各自的播放设置，不写入资源',()=>{
  const f=fixture(),before=f.snapshot();
  const targets=f.service.targets();
  for(const selected of [f.child,f.owner,f.tpl]){
    f.g.selection.items=[selected];
    expect(f.service.selected(targets)).toBe(selected===f.tpl?'t:22':'e:current-model');
  }
  f.g.selection.items=[f.child,f.owner];
  expect(f.service.selected(targets)).toBeUndefined();
  const {session,draft}=f.read(),template=f.read('t:22').draft;
  expect(session.shared).toBe(false);
  expect(session.tpl.id).toBe(22);
  expect(session.clips.has(39)).toBe(false);
  expect(draft.pairs).toHaveLength(30);
  expect(edge(draft,'bixin','walk').time).toBe(.37);
  expect(row(draft,'bixin')).toMatchObject({key:'bixin',id:35,custom:true});
  expect(row(draft,'huishou').id).toBe(36);
  expect(draft.navTargets).toMatchObject({navigator_start:'',navigator_wait:'bixin',navigator_stop:'huishou'});
  expect(template.navTargets).toMatchObject({navigator_start:'start',navigator_wait:'idle',navigator_stop:'stop'});
  expect([draft.autoExplain,template.autoExplain]).toEqual([false,true]);
  expect(f.writes).toEqual([]);expect(f.snapshot()).toEqual(before);
});

test('单格微调只写图中对应的时间，保留反向边、额外字段、蒙版和手工布局',async()=>{
  const f=fixture(),{draft,review}=f.read();
  const before=f.snapshot(),expected=f.snapshot();
  const data=expected[0].data;
  Object.values(data.transitions).find(t=>t.from===9&&t.to===5).time=.08;
  edge(draft,'bixin','walk').time=.08;
  const plan=review();
  expect(f.snapshot()).toEqual(before);
  expect(plan.changes.some(x=>x.includes('比心')&&x.includes('行走'))).toBe(true);
  await f.service.save(plan);
  expect(f.snapshot()).toEqual(expected);
  expect(f.saved).toEqual([21]);
  expect(f.read().draft.pairs).toHaveLength(30);
  expect(edge(f.read().draft,'walk','bixin').time).toBe(.25);
  expect(f.history).toHaveLength(1);
  f.history[0].undo();expect(f.snapshot()).toEqual(before);
  f.history[0].redo();expect(f.snapshot()).toEqual(expected);
});

test('同步默认过渡与固定项后能再次读回相同时间，不覆盖模板和实例的导航差异',async()=>{
  const f=fixture(),{draft,review}=f.read();
  draft.blend=.4;
  for(const p of draft.pairs)if(p.automatic)p.time=.4;
  row(draft,'run').blend=.4;
  const p=edge(draft,'walk','idle');p.exact=true;delete p.automatic;
  await f.service.save(review(true));
  expect(f.saved.sort()).toEqual([21,22,'scene']);
  for(const c of [f.model,f.child.data.components]){
    const rules=JSON.parse(f.attrs(c).rulesV1);
    expect(rules.startTime).toBe(.4);
    expect(rules.timing.rows).toContain('run');
    expect(rules.timing.pairs).toContain('walk>idle');
  }
  expect(f.attrs(f.child.data.components).targetWait).toBe('bixin');
  expect(f.attrs(f.model).targetWait).toBe('idle');
  const next=f.read('t:22');
  expect(next.session.hasTiming).toBe(true);
  expect(row(next.draft,'run').blend).toBe(.4);
  expect(edge(next.draft,'walk','idle').automatic).toBeFalsy();
  expect(edge(next.draft,'idle','walk').automatic).toBe(true);
  expect(edge(next.draft,'bixin','walk').time).toBe(.37);
});

test('旧图手动方向改为与默认同值，重新打开后仍为固定项',async()=>{
  const f=fixture(),{draft,review}=f.read();
  edge(draft,'bixin','walk').time=draft.blend;
  await f.service.save(review(true));
  const again=f.read('t:22').draft;
  expect(edge(again,'bixin','walk').exact).toBe(true);
  expect(edge(again,'walk','bixin').automatic).toBe(true);
});

test('仅当前实例的动画、语音与导航开关只写改变的字段，不影响模板和其他实例',async()=>{
  const f=fixture(),sibling=f.instance('other').child,{draft,review}=f.read();
  const prior=clone([f.model,f.gr.data,sibling.data]);
  row(draft,'walk').id=37;
  draft.navTargets.navigator_wait='';
  draft.navTargets.navigator_stop='bixin';
  draft.autoExplain=true;draft.variantOrder='random';draft.eventOptions.releaseDelay=.24;
  await f.service.save(review());
  expect([f.model,f.gr.data,sibling.data]).toEqual(prior);
  const c=f.child.data.components;
  expect(c.anim.animationAssets['Base:walk']).toEqual({asset:37,extra:'keep'});
  expect(f.attrs(c)).toMatchObject({receiveWait:false,targetWait:'bixin',targetStop:'bixin',autoExplain:true,
    releaseDelay:.24,randomize:true,customProperty:'original'});
  expect(f.writes.every(([id,,enabled])=>id==='current-model'&&!enabled)).toBe(true);
  expect(f.saved).toEqual(['scene']);
  expect(f.read().draft.navTargets.navigator_wait).toBe('');
});

test('同步模板和同源实例时保留其他实例的单独绑定，模板入口也可按原值更新',async()=>{
  const f=fixture(),sibling=f.instance('other').child;
  sibling.data.components.anim.animationAssets['Base:walk'].asset=38;
  const {draft,review}=f.read();
  row(draft,'walk').id=37;draft.navTargets.navigator_wait='huishou';
  const plan=review(true);
  await f.service.save(plan);
  for(const c of [f.model,f.child.data.components]){
    expect(c.anim.animationAssets['Base:walk'].asset).toBe(37);
    expect(f.attrs(c).targetWait).toBe('huishou');
  }
  expect(sibling.data.components.anim.animationAssets['Base:walk'].asset).toBe(38);
  expect(f.attrs(sibling.data.components).targetWait).toBe('huishou');
  const template=f.read('t:22');
  row(template.draft,'run').id=38;
  await f.service.save(template.review());
  for(const c of [f.model,f.child.data.components,sibling.data.components])
    expect(c.anim.animationAssets['Base:run'].asset).toBe(38);
});

test('选中实例已有覆盖时以原模板判断其他实例的动画、导航和播放参数继承，支持整组撤销',async()=>{
  const f=fixture(),selected=f.child.data.components,follow=f.instance('follow').child.data.components;
  const custom=f.instance('custom').child.data.components,disabled=f.instance('disabled').child.data.components;
  const walk=c=>c.anim.animationAssets['Base:walk'];
  for(const c of [selected,custom]){
    walk(c).asset=38;
    Object.assign(f.attrs(c),{targetWait:'bixin',releaseDelay:.5});
  }
  f.attrs(disabled).receiveWait=false;
  const before=f.snapshot(),{draft,review}=f.read();
  row(draft,'walk').id=37;
  draft.navTargets.navigator_wait='huishou';
  draft.eventOptions.releaseDelay=.7;
  const plan=review(true);
  expect(f.snapshot()).toEqual(before);
  await f.service.save(plan);
  for(const c of [f.model,selected,follow]){
    expect(walk(c).asset).toBe(37);
    expect(f.attrs(c)).toMatchObject({receiveWait:true,targetWait:'huishou',releaseDelay:.7});
  }
  expect(walk(custom).asset).toBe(38);
  expect(f.attrs(custom)).toMatchObject({receiveWait:true,targetWait:'bixin',releaseDelay:.5});
  expect(walk(disabled).asset).toBe(37);
  expect(f.attrs(disabled)).toMatchObject({receiveWait:false,targetWait:'idle',releaseDelay:.7});
  const after=f.snapshot();
  f.history[0].undo();expect(f.snapshot()).toEqual(before);
  f.history[0].redo();expect(f.snapshot()).toEqual(after);
});

test('选中实例与模板原动画不同时，撤销前也需核对模板独有的原动画',async()=>{
  const f=fixture();
  f.model.anim.animationAssets['Base:walk'].asset=39;
  f.instance('follower');
  const {session,draft,review}=f.read();
  expect(session.clips.has(39)).toBe(false);
  row(draft,'walk').id=37;
  await f.service.save(review(true));
  f.db.delete(39);
  const after=f.snapshot();
  expect(()=>f.history[0].undo()).toThrow('变化');
  expect(f.snapshot()).toEqual(after);
});

test('新增自定义动作要求同步关联模板，能一次撤销和重做，未关联的共享状态机拒绝新增',async()=>{
  const f=fixture(),{draft,review}=f.read(),before=f.snapshot();
  for(const object of [f.tpl,f.child]){
    const get=object.get;
    object.get=path=>path.endsWith('Base:庆贺')?get(path)??null:get(path);
  }
  draft.rows.push({key:'庆贺',id:38,speed:1,loop:false,custom:true});
  expect(()=>review(false)).toThrow('同步');
  await f.service.save(review(true));
  const after=f.snapshot();
  expect(row(f.read('t:22').draft,'庆贺').id).toBe(38);
  expect(row(f.read().draft,'庆贺').loop).toBe(false);
  expect(f.history).toHaveLength(1);
  expect(f.writes.every(([, ,enabled])=>!enabled)).toBe(true);
  f.history[0].undo();expect(f.snapshot()).toEqual(before);
  f.history[0].redo();expect(f.snapshot()).toEqual(after);
  f.entity('foreign',{components:{anim:{stateGraphAsset:21}}});
  const next=f.read();next.draft.rows.push({key:'转身',id:37,speed:1,loop:true});
  expect(()=>next.review(true)).toThrow('共享');
});

test('旧版本、上下文、权限、资源引用或动画文件有变化时拒绝写入，取消保存同样生效',async()=>{
  for(const modify of [
    f=>f.state.context='new-scene',f=>f.state.write=false,
    f=>f.gr.data.data.states[9].speed=3,
    f=>f.attrs(f.model).targetStop='bixin',
    f=>f.attrs(f.child.data.components).receiveWait=false,
    f=>f.db.get(37).data.file.hash='new',
    f=>f.entity('additional',{components:{anim:{stateGraphAsset:21}}}),
    (f,ctrl)=>ctrl.abort()
  ]){
    const f=fixture(),{draft,review}=f.read(),ctrl=new AbortController();
    row(draft,'walk').id=37;
    const request=review(true);
    modify(f,ctrl);
    const before=f.snapshot();
    await expect(f.service.save(request,ctrl.signal)).rejects.toThrow();
    expect(f.snapshot()).toEqual(before);
    expect(f.writes).toEqual([]);expect(f.history).toEqual([]);
  }
});

test('中途写入失败时回滚本次操作并恢复历史开关，保留协作方写入的内容',async()=>{
  for(const concurrent of [false,true]){
    const f=fixture(),{draft,review}=f.read();
    f.tpl.history.enabled=false;
    const before=f.snapshot();
    row(draft,'walk').speed=1.5;row(draft,'walk').id=37;
    draft.navTargets.navigator_wait='huishou';
    f.child.afterSet=path=>{
      if(path!=='components.'+scriptPath+'.targetWait')return;
      delete f.child.afterSet;
      if(concurrent)f.attrs(f.child.data.components).targetWait='run';
      throw Error('写入异常');
    };
    await expect(f.service.save(review(true))).rejects.toThrow('写入异常');
    if(concurrent)f.attrs(before.find(e=>e.resource_id==='current-model').components).targetWait='run';
    expect(f.snapshot()).toEqual(before);
    expect([f.tpl.history.enabled,f.gr.history.enabled,f.child.history.enabled]).toEqual([false,true,true]);
    expect(f.history).toEqual([]);
  }
});

test('撤销时若同字段已经被修改则整组停止，避免只撤销模板或状态机',async()=>{
  const f=fixture(),{draft,review}=f.read();
  row(draft,'walk').speed=1.3;row(draft,'walk').id=37;
  await f.service.save(review(true));
  f.child.data.components.anim.animationAssets['Base:walk'].asset=38;
  const before=f.snapshot();
  expect(()=>f.history[0].undo()).toThrow();
  expect(f.snapshot()).toEqual(before);
});

test('模板映射重复或根节点错配时不得将场景修改回写到其他模板',async()=>{
  for(const invalid of [{current:'root','current-model':'m',stranger:'m'},{current:'invalid','current-model':'m'}]){
    const f=fixture();
    f.owner.data.template_ent_ids=invalid;
    expect(f.read().session.tpl).toBeUndefined();
    const {draft,review}=f.read('t:22');
    row(draft,'walk').id=37;
    await f.service.save(review());
    expect(f.child.data.components.anim.animationAssets['Base:walk'].asset).toBe(32);
  }
});

test('模板变更一组导航开关和目标时保留实例单独设置的整组行为',async()=>{
  const f=fixture(),{draft,review}=f.read('t:22');
  draft.navTargets.navigator_wait='';
  const own=f.attrs(f.child.data.components);
  await f.service.save(review());
  expect(f.attrs(f.model).receiveWait).toBe(false);
  expect(own.receiveWait).toBe(true);
  expect(own.targetWait).toBe('bixin');
});

test('主模型同 ID 重导后旧道具副本不可新绑、补齐或复用，原绑定保留',()=>{
  const f=fixture(),asset=f.db.get(37).data;
  f.db.set(51,{get:k=>({id:51,type:'folder',name:'CTAnimationFix',path:[1,2]})[k]});
  asset.path=[1,2,51];asset.tags=['ct-prop-verified-4-version-37'];
  f.model.anim.animationAssets['Base:walk'].asset=37;
  delete f.child.data.components.anim.animationAssets['Base:walk'];
  expect(f.read().session.suggestions).toEqual([]);
  asset.tags=[verifiedTag(4,'version-4','version-37')];
  const pending=f.read().session;
  expect(pending.suggestions).toEqual([{key:'walk',id:37}]);
  f.db.get(4).data.file.hash='reimport';
  expect(pending.clips.get(37).verified).toBe(false);
  const fresh=f.read();
  expect(fresh.session.suggestions).toEqual([]);
  expect(fresh.session.clips.has(37)).toBe(false);
  asset.path=[1,2];
  expect(f.read().session.clips.has(37)).toBe(false);
  const template=f.read('t:22');
  expect(template.session.clips.get(37).verified).toBe(false);
  row(template.draft,'run').id=37;
  expect(()=>template.review()).toThrow('验证已失效');
  expect(f.model.anim.animationAssets['Base:walk'].asset).toBe(37);
  expect(f.writes).toEqual([]);
  f.db.set(52,{get:key=>key==='name'?'CTAnimationFix_6_123456789abc.glb':undefined});
  asset.source_asset_id=52;asset.tags=[];
  expect(f.read().session.clips.has(37)).toBe(false);
});

test('保存前资源被移动、验证标记失效或增加事件时不绑定旧的修复副本',async()=>{
  for(const modify of [a=>a.tags=[],a=>a.data.events=[{name:'new'}],a=>a.path=[100],(_,f)=>f.db.get(4).data.file.hash='reimport']){
    const f=fixture(),asset=f.db.get(37).data;
    f.db.set(51,{get:k=>({id:51,type:'folder',name:'CTAnimationFix',path:[1,2]})[k]});
    asset.path=[1,2,51];asset.tags=[verifiedTag(4,'version-4','version-37')];
    const {draft,review}=f.read();
    row(draft,'walk').id=37;
    const request=review();
    modify(asset,f);
    await expect(f.service.save(request)).rejects.toThrow(/变化|失效/);
    expect(f.writes).toEqual([]);
  }
});

test('撤销前角色已换图、切换模板或旧动画丢失时不得恢复无效绑定',async()=>{
  for(const modify of [f=>f.child.data.components.anim.stateGraphAsset=77,
    f=>f.owner.data.template_id=209,f=>f.db.delete(32)]){
    const f=fixture(),{draft,review}=f.read();
    row(draft,'walk').id=37;
    await f.service.save(review());
    modify(f);
    const before=f.snapshot();
    expect(()=>f.history[0].undo()).toThrow();
    expect(f.snapshot()).toEqual(before);
  }
});

test('模型已经丢失时不能按旧 ID 微调，角色缺少该模型的原因需可定位',()=>{
  const f=fixture();f.db.delete(4);
  expect(()=>f.read()).toThrow(/模型.*#4/);
});

test('其他场景后来新增状态，旧实例可读回并只补齐缺失绑定，未确认前不写入',async()=>{
  const f=fixture();
  const bb=f.child.data.components.anim.animationAssets;
  delete bb['Base:bixin'];
  bb['Base:huishou']={asset:null,custom:'keep'};
  const before=f.snapshot();
  const {session,draft,review}=f.read();
  expect(session.suggestions).toEqual([{key:'bixin',id:35},{key:'huishou',id:36}]);
  expect(row(draft,'bixin').id).toBe(0);
  expect(()=>review()).toThrow('动画');
  for(const r of session.suggestions)row(draft,r.key).id=r.id;
  const plan=review();
  expect(f.snapshot()).toEqual(before);
  await f.service.save(plan);
  expect(bb['Base:bixin'].asset).toBe(35);
  expect(bb['Base:huishou']).toEqual({asset:36,custom:'keep'});
  expect(f.writes.every(([id])=>id==='current-model')).toBe(true);
  expect(f.read().session.suggestions).toEqual([]);
  f.history[0].undo();expect(f.snapshot()).toEqual(before);
});

test('模板映射有歧义或模板中的动画本身已丢失时，不按同名动作猜测补齐',()=>{
  for(const change of [f=>f.owner.data.template_ent_ids.duplicate='m',f=>f.db.delete(35)]){
    const f=fixture();
    delete f.child.data.components.anim.animationAssets['Base:bixin'];
    change(f);
    const {session,draft}=f.read();
    expect(session.suggestions).toEqual([]);
    expect(row(draft,'bixin').id).toBe(0);
    expect(f.writes).toEqual([]);
  }
});
