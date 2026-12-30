import {sectionSummary} from '../../plugins/custom-tools/src/anim-help.js';
import {graphOptions} from '../../plugins/custom-tools/src/anim-inspector.js';
import {test,expect} from 'bun:test';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {components,defaults,graph,mapping,resolveRows} from '../../plugins/custom-tools/src/core.js';
import {addVariant,variantPlan,variantAttributes,eventErrors,eventDefaults} from '../../plugins/custom-tools/src/variants.js';
import {completePairs,transitionTable,transitionErrors} from '../../plugins/custom-tools/src/transitions.js';

test('中文动作名区分整组与单段，隐藏内部文件编号，保留美术命名',()=>{
  const groups={idle:['idle','idle_2']};
  expect(actionLabel('idle',groups)).toBe('待机（整组） · idle');
  expect(actionLabel('idle_2',groups,'抬头看')).toBe('待机 2 · 抬头看 · idle_2');
  expect(actionLabel('start',{},'CTJawFree_123_abc')).toBe('入场 · start');
  expect(actionLabel('挥手_1')).toBe('挥手_1');
  expect(captions.customEvent.title).toBe('互动名称');
  expect(interactionHint({customEnabled:true,customEntity:false,customEvent:'guide:wave',customTarget:'wave'})).toContain('只响应全场通知');
  expect(interactionHint({customEnabled:false})).toBe('');
});

const make=(...names)=>mapping(names.map((name,i)=>({name,id:1+i})));
const sample=()=>({rows:make('idle','Idle_2','idle_1','walk','Walk-1','run','talk','talk_1','start','start2'),params:defaults});
test('重新打开生成的角色时能识别与默认同值的手动切入和整组过渡',()=>{
  const s={...sample(),blend:.25,pairs:[{from:'walk',to:'idle',time:.25},{from:'run',to:'walk',time:.25,automatic:true}]};
  s.rows.find(r=>r.key==='run').blend=.25;
  const attrs=components(s,12,'model',()=>({})).script.scripts.ctAnimVariants.attributes;
  const timing=JSON.parse(attrs.rulesV1).timing;
  expect(timing.blend).toBe(.25);
  expect(timing.rows).toEqual(['run']);
  expect(timing.pairs).toHaveLength(6);
  expect(timing.pairs).toContain('walk_1>idle_2');
  expect(timing.pairs).not.toContain('run>walk');
});
test('编号排序，别名、FBX、重复候选和无主片段的组',()=>{
  const rows=mapping([{name:'Scene',fbx:'idle_10',id:1},{name:'idle',id:2},{name:'idel_2',id:3},
    {name:'talk3.glb',id:4},{name:'talk1.glb',id:5},{name:'talk2.glb',id:6},
    {name:'walk (1)',id:7},{name:'idle_extra',id:8},{name:'run',fbx:'run_1',id:9},{name:'run',fbx:'run_2',id:10}]);
  expect(variantPlan({rows}).groups).toEqual({idle:['idle','idle_2','idle_10'],explain:['explain','explain2','explain3'],run:['run','run_2']});
  expect(rows.find(r=>r.key==='explain').id).toBe(5);
  expect(rows.find(r=>r.key==='walk').fallback).toBe(true);
  expect(make('idle','idle_1','idle_1').at(-1).ambiguous).toBe(true);
  for(const key of ['idle','walk','run','explain','stop','start','listen','think']) {
    const list=make(key,key+'_1');
    expect(variantPlan({rows:list}).groups[key]).toEqual([key,key+'_1']);
    expect(list.at(-1).loop).toBe(key!=='start');
  }
});
test('始终挂载，模板分组与状态机 Trigger、资源和自动讲解一致',()=>{
  const s={...sample(),workflow:'art',autoExplain:true};
  const added=addVariant(s.rows,s.rows.find(r=>r.key==='idle'));added.id=15;
  expect(added.key).toBe('idle_3');
  const cfg=components(s,12,'model',()=>({})),data=cfg.script.scripts.ctAnimVariants.attributes;
  expect(cfg.script.order).toEqual(['sdsAudioPlayer','sdsAssistant','ctAnimVariants']);
  expect(data.autoExplain).toBe(true);
  expect(JSON.parse(data.rulesV1).groups.idle).toEqual(['idle','idle_1','idle_2','idle_3']);
  const triggers=Object.values(graph(s.rows).parameters).map(t=>t.name);
  for(const r of resolveRows(s.rows)){
    expect(cfg.anim.animationAssets['Base:'+r.key].asset).toBe(r.id);
    if(r.key!=='start')expect(triggers).toContain(r.key);
  }
  const off=components({...s,variantMode:'off'},12,'model',()=>({})).script;
  expect(off.order).toEqual(cfg.script.order);
  expect(off.scripts.ctAnimVariants.attributes.overrideEnabled).toBe(false);
  expect(off.scripts.ctAnimVariants.attributes.autoExplain).toBe(true);
  expect(variantPlan({rows:make('idle')}).enabled).toBe(false);
});
test('仅绑定四个动作时生成 12 条方向，跳过跟随与未分配项，默认值可调整',()=>{
  const rows=resolveRows(make('idle','walk','run','talk'));
  rows.push({key:'empty',id:0,custom:true});
  const pairs=completePairs({rows,blend:0.16});
  expect(pairs).toHaveLength(12);
  expect(new Set(pairs.map(p=>p.from+'>'+p.to)).size).toBe(12);
  expect(pairs.every(p=>p.from!==p.to && p.time===.16 && !/start|stop|empty/.test(p.from+p.to))).toBe(true);
  expect(completePairs({rows,pairs,blend:.16})).toEqual(pairs);
  expect(Object.values(transitionTable(rows,0,pairs).edges).every(t=>t===0)).toBe(true);
  const cfg=components({rows,params:defaults},1,'x',()=>({}));
  expect(cfg.script.scripts.ctAnimVariants).toMatchObject({enabled:true,attributes:{overrideEnabled:false}});
});
test('完整组合包含变体、独立入场和自定义动作，保留手调时间与非循环自动回待机',()=>{
  const {rows}=sample();
  rows.push({key:'wave',id:50,loop:false,custom:true});
  const manual=[{from:'idle',to:'walk',time:.25},{from:'idle_1',to:'walk_1',time:0}];
  const pairs=completePairs({rows,blend:.15,pairs:manual});
  const count=rows.filter(r=>!r.fallback).length;
  const g=graph(rows,.15,pairs);
  const directions=Object.values(g.transitions).filter(t=>t.from>2 && t.conditions[0]);
  const map=Object.fromEntries(directions.map(t=>[g.states[t.from].name+'>'+g.states[t.to].name,t.time]));
  expect(directions).toHaveLength(count*(count-1));
  expect(Object.keys(map)).toHaveLength(directions.length);
  expect(directions.every(t=>g.states[t.to].name===t.conditions[0].parameterName)).toBe(true);
  expect(map['idle_1>walk_1']).toBe(0);
  expect(map['idle_2>walk_1']).toBe(.25);
  expect(map['wave>start']).toBe(.15);
  expect(map['idle>idle_1']).toBe(.15);
  expect(Object.values(g.parameters).some(p=>p.name==='start')).toBe(true);
  expect(Object.values(g.transitions).some(t=>g.states[t.from].name==='wave'&&t.exitTime===1&&g.states[t.to].name==='idle')).toBe(true);
  const pinned=pairs.find(t=>t.from==='walk' && t.to==='idle');
  Object.assign(pinned,{time:0,automatic:false,exact:true});
  const table=transitionTable(rows,.4,completePairs({rows,blend:.4,pairs}));
  expect(table.edges['walk>idle']).toBe(0);
  expect(table.edges['walk_1>idle']).toBe(.4);
  expect(transitionErrors({rows,blend:-1,pairs:[...manual,manual[0],{from:'removed',to:'idle',time:NaN}]})).toHaveLength(4);
});

class Bus {
  handlers=[];
  on(event,fn,scope){this.handlers.push({event,fn,scope});}
  off(event,fn,scope){this.handlers=this.handlers.filter(x=>x.event!==event||x.fn!==fn||x.scope!==scope);}
  fire(event,...args){for(const h of this.handlers.slice())if(h.event===event)h.fn.apply(h.scope,args);}
}
function fixture(options={}) {
  class C extends Bus {}
  C.attributes={add(){}};
  vm.runInNewContext(readFileSync(new URL('../../plugins/custom-tools/runtime/ctAnimVariants.js',import.meta.url),'utf8'),{pc:{createScript:()=>C}});
  const v=new C(),app=new Bus(),entity=new Bus(),log=[],layer={activeState:'idle'};
  const original=name=>log.push('host:'+name);
  const a={playAnim:original,_controller:{}};
  entity.script={sdsAssistant:a};
  entity.anim={enabled:true,playing:true,baseLayer:layer,setTrigger(name){log.push(name);layer.activeState=name;},resetTrigger(){}};
  Object.assign(v,{app,entity,enabled:true},variantAttributes({...sample(),...options}));
  app.frame=1;
  v.initialize();
  return {v,a,app,log,layer,original,tick(){app.frame++;v.update(.016);}};
}
test('同帧合并，后到指令、重置和换控制器取消旧请求，关闭时还原实例',()=>{
  const {v,a,app,log,tick,original}=fixture();
  const wait=()=>{app.fire('navigator_wait');a.playAnim('idle');v.update(.016);};
  wait();expect(log).toEqual([]);tick();expect(log).toEqual(['idle_1']);
  v.entity.anim.baseLayer.activeState='idle'; // non-loop variant returned to idle
  wait();tick();expect(log.at(-1)).toBe('idle_2');
  wait();a.playAnim('explain');tick();expect(log.at(-1)).toBe('explain');
  wait();app.fire('navigator_reset');tick();wait();a._controller={};tick();expect(log).toHaveLength(3);
  wait();v.overrideEnabled=false;v.fire('attr:overrideEnabled');tick();
  expect(a.playAnim).toBe(original);expect(app.handlers).toHaveLength(0);
  v.overrideEnabled=true;v.fire('attr:overrideEnabled');v.fire('enable');app.fire('assistant_playAnim','idle');
  expect(log).toHaveLength(4);v.fire('destroy');expect(a.playAnim).toBe(original);
});
test('导航自定义目标、单事件放行、走跑防重入、随机不连播和手动指定',()=>{
  const {v,a,app,log,tick,layer}=fixture({navTargets:{navigator_wait:'explain_1',navigator_walk:''},variantOrder:'random'});
  app.fire('navigator_wait');a.playAnim('idle');tick();expect(log).toEqual(['explain_1']);
  app.fire('navigator_walk');a.playAnim('walk');tick();expect(log.at(-1)).toBe('host:walk');
  layer.activeState='walk_1';a._isMoving=true;a.playAnim('walk');expect(log).toHaveLength(2);
  for(let i=0;i<25;i++){const old=layer.activeState;v.playGroup('idle');expect(layer.activeState).not.toBe(old);}
  v.playExact('idle_2');expect(layer.activeState).toBe('idle_2');
});

test('单次点位讲解按 Base 片段时钟轮换，暂停、过渡和结束不会误发',()=>{
  const {v,a,layer,log,tick}=fixture({rows:make('idle','talk1','talk2','talk3')});
  function frame(time){
    v.postUpdate();
    layer.activeStateCurrentTime=time;
    tick();
  }
  a.playAnim('explain');
  frame(0);frame(10); // no duration while loading
  layer.activeStateDuration=5.1;
  frame(5.08);
  layer.playing=false;frame(5.1);
  layer.playing=true;layer.transitioning=true;frame(5.12);
  expect(log).toEqual(['explain']);
  layer.transitioning=false;frame(5.13);
  frame(.12);frame(5.1);frame(.1);frame(5.11);
  expect(log).toEqual(['explain','explain2','explain3','explain']);
  a.playAnim('idle');frame(6);
  expect(log.at(-1)).toBe('host:idle');
  expect(v.explainLoop).toBeNull();
});

test('点位接管清除先前排队的待机和同资源 stop，保留独立到达动作',()=>{
  for(const same of [true,false]){
    const {v,a}=fixture(),waiting=new Set(['idle','stop','walk']);
    Object.assign(v.entity.anim,{
      animationAssets:{'Base:idle':{asset:1},'Base:stop':{asset:same?1:4},'Base:explain':{asset:2},'Base:explain_1':{asset:3}},
      parameters:{idle:{},stop:{}},getTrigger:key=>waiting.has(key),resetTrigger:key=>waiting.delete(key)
    });
    a.playAnim('explain');
    expect([...waiting]).toEqual(same?['walk']:['stop','walk']);
  }
});

test('讲解跳过缺失的片段，仅剩主动作时交给状态机自身循环',()=>{
  const {v,a,layer,log,tick}=fixture({rows:make('idle','talk1','talk2','talk3')});
  const clips=v.entity.anim.animationAssets={'Base:explain':{asset:1},'Base:explain3':{asset:3}};
  a.playAnim('explain');
  Object.assign(layer,{activeStateDuration:1,activeStateCurrentTime:1});
  v.postUpdate();tick();v.postUpdate();tick();
  delete clips['Base:explain3'];
  v.postUpdate();tick();
  expect(log).toEqual(['explain','explain3','explain']);
  expect(v.explainLoop).toBeNull();
});
test('其它动作组也跳过未绑定的中间片段，保留顺序轮换',()=>{
  const {v,log}=fixture();
  v.entity.anim.animationAssets={'Base:idle':{asset:1},'Base:idle_1':{asset:null},'Base:idle_2':{asset:3}};
  for(let i=0;i<4;i++)v.playGroup('idle');
  expect(log).toEqual(['idle_2','idle','idle_2','idle']);
});
test('无 start Trigger 的角色接收助手入场点播，禁用接管时仍交给原助手',()=>{
  const {v,a,layer,log}=fixture({rows:make('idle','start','talk'),variantMode:'on'});
  v.entity.anim.parameters={idle:{},explain:{}};
  layer.transition=(name,seconds)=>log.push([name,seconds]);
  a.playAnim('start');
  v.listenController=false;a.playAnim('start');
  expect(log).toEqual([['start',0],'host:start']);
});
test('指定讲解片段同样取消已排队的休息动作，不能清掉新指定的动作',()=>{
  const {v,a}=fixture(),queued=new Set(['idle','stop']);
  Object.assign(v.entity.anim,{
    animationAssets:{'Base:idle':{asset:1},'Base:stop':{asset:1},'Base:explain_1':{asset:3}},
    parameters:{idle:{},stop:{}},getTrigger:key=>queued.has(key),resetTrigger:key=>queued.delete(key),
    setTrigger:key=>queued.add(key)
  });
  v.explainTarget='explain_1';a.playAnim('explain');
  expect([...queued]).toEqual(['explain_1']);
  v.explainTarget='stop';a.playAnim('explain');
  expect([...queued]).toEqual(['stop']);
});
test('未被消费的同帧动作在导航重置时撤销',()=>{
  const {v,a,app}=fixture(),queued=new Set();
  v.entity.anim.setTrigger=key=>queued.add(key);
  v.entity.anim.resetTrigger=key=>queued.delete(key);
  a.playAnim('explain');expect(queued.has('explain')).toBe(true);
  app.fire('navigator_reset');
  expect(queued.size).toBe(0);
});

test('指定编号、导航接管、换控制器和外部切换均停止讲解轮换',()=>{
  for(const interrupt of [
    f=>f.v.playExact('explain_1'), f=>f.app.fire('navigator_reset'),
    f=>{f.a._controller={};}, f=>{f.a._isMoving=true;},
    f=>{f.layer.activeState='walk';}, f=>f.v.fire('disable'),
    f=>{f.v.explainTarget='explain_1';f.a.playAnim('explain');}
  ]){
    const f=fixture();
    f.a.playAnim('explain');f.v.postUpdate();
    interrupt(f);f.v.postUpdate();
    const length=f.log.length;
    Object.assign(f.layer,{activeStateDuration:1,activeStateCurrentTime:2});
    f.tick();f.tick();
    expect(f.log).toHaveLength(length);
    expect(f.v.explainLoop).toBeNull();
  }
});

test('自动讲解换段后保留停音回待机的控制权',()=>{
  const {v,layer,log,tick}=fixture({rows:make('idle','talk','talk_1')});
  v.autoExplain=true;v.releaseDelay=0;
  const slot={isPlaying:true};
  v.entity.audioPlayer={getSlot:()=>slot};
  v.entity.anim.animationAssets={'Base:idle':{asset:1},'Base:explain':{asset:2},'Base:explain_1':{asset:3}};
  tick();v.postUpdate();
  Object.assign(layer,{activeStateDuration:2,activeStateCurrentTime:2});
  tick();v.postUpdate();slot.isPlaying=false;tick();
  expect(log).toEqual(['explain','explain_1','idle']);
  expect(v.explainLoop).toBeNull();
});

test('单动作保留原控制器，手动播放和独立语音联动可用',()=>{
  const {v,a,app,original,layer,log}=fixture({rows:make('idle','talk','walk')});
  expect(v.overrideEnabled).toBe(false);
  expect(a.playAnim).toBe(original);
  expect(app.handlers).toHaveLength(0);
  v.entity.anim.animationAssets={'Base:idle':{asset:1},'Base:explain':{asset:2},'Base:walk':{asset:3}};
  expect(v.playExact('walk')).toBe(true);
  expect(v.playGroup('idle')).toBe(true);
  const slot={isPlaying:true};
  v.entity.audioPlayer={getSlot:()=>slot};
  v.autoExplain=true;v.update(.02);expect(layer.activeState).toBe('explain');
  slot.isPlaying=false;v.update(.13);
  expect(log).toEqual(['walk','idle','explain','idle']);
});

test('接收来源、动作白名单与讲解目标独立控制，禁用等待不轮换',()=>{
  const {v,a,app,original,log,tick}=fixture();
  Object.assign(v,{receiveWait:false,listenApp:false,listenEntity:true,assistantActions:'walk，explain',explainTarget:'idle_2'});
  v.sync();
  app.fire('navigator_wait');a.playAnim('idle');tick();
  expect(log).toEqual(['host:idle']);
  app.fire('assistant_playAnim','walk');
  v.entity.fire('assistant_playAnim','idle');
  expect(log).toHaveLength(1);
  v.entity.fire('assistant_playAnim','explain');
  expect(log.at(-1)).toBe('idle_2');
  v.listenController=false;a.playAnim('explain');expect(log.at(-1)).toBe('host:explain');
  v.receiveAssistant=false;v.fire('attr:receiveAssistant');
  v.entity.fire('assistant_playAnim','walk');expect(log.at(-1)).toBe('host:explain');
  v.receiveWait=true;v.targetWait='walk_1';app.fire('navigator_wait');a.playAnim('idle');tick();
  expect(log.at(-1)).toBe('walk_1');
  v.overrideEnabled=false;v.fire('attr:overrideEnabled');expect(a.playAnim).toBe(original);
});
test('自定义事件可切换模型与全局，改名和禁用不残留监听，保留事件不重复注册',()=>{
  const {v,app,log,layer}=fixture();
  Object.assign(v,{customEnabled:true,customEvent:'guide:wave',customTarget:'idle_2'});
  v.fire('attr:customEnabled');app.fire('guide:wave');expect(log).toHaveLength(0);
  v.entity.fire('guide:wave');expect(log).toEqual(['idle_2']);
  v.customEntity=false;v.customEvent='guide:next';v.fire('attr:customEvent');
  layer.activeState='idle';v.entity.fire('guide:wave');expect(log).toHaveLength(1);
  app.fire('guide:next');expect(log).toHaveLength(2);
  v.customEvent='navigator_wait';v.fire('attr:customEvent');
  expect(app.handlers.filter(h=>h.event==='navigator_wait')).toHaveLength(1);
  v.fire('disable');expect(app.handlers.length+v.entity.handlers.length).toBe(0);
});
test('语音设置独立于事件总开关，支持指定音槽、零延迟及手动接管',()=>{
  const {v,layer}=fixture({variantMode:'off'});
  const slot={isPlaying:true};
  v.entity.audioPlayer={getSlot:n=>n==='guide'?slot:null};
  v.entity.anim.animationAssets={'Base:idle':{asset:1},'Base:explain':{asset:2}};
  Object.assign(v,{autoExplain:true,speechSlot:'guide',releaseDelay:0});
  v.update(.01);expect(layer.activeState).toBe('explain');
  slot.isPlaying=false;v.update(.01);expect(layer.activeState).toBe('idle');
  v.releaseDelay=.3;slot.isPlaying=true;v.update(.01);slot.isPlaying=false;v.update(.2);
  expect(layer.activeState).toBe('explain');v.update(.11);expect(layer.activeState).toBe('idle');
  v.playExact('explain');v.update(.5);expect(layer.activeState).toBe('explain');
});
test('同名 LipSync 和 Sound 模式自动讲解，暂停、错槽或关闭脚本时不误播',()=>{
  const {v,layer,log}=fixture({variantMode:'off'});
  const sound={isPlaying:false,isPaused:false},audio={isPlaying:false};
  const lip=v.entity.script.sdsLipSync={slotName:'guide',isPlaying:true,enabled:true};
  v.entity.audioPlayer={getSlot:()=>audio};
  v.entity.sound={slot:n=>n==='guide'?sound:null};
  v.entity.anim.animationAssets={'Base:idle':{asset:1},'Base:explain':{asset:2}};
  Object.assign(v,{autoExplain:true,speechSlot:'other',releaseDelay:.2});
  v.update(.01);expect(layer.activeState).toBe('idle');
  v.speechSlot='guide';lip.enabled=false;v.update(.01);expect(layer.activeState).toBe('idle');
  lip.enabled=true;v.update(.01);expect(layer.activeState).toBe('explain');
  sound.isPaused=true;v.update(.01);expect(layer.activeState).toBe('idle');
  sound.isPaused=false;lip.isPlaying=false;sound.isPlaying=true;v.update(.01);
  sound.isPlaying=false;v.update(.3);
  expect(log).toEqual(['explain','idle','explain','idle']);
});

test('Inspector 与模板元数据一致，每项带说明，事件配置能往返',()=>{
  const attrs={};
  function C(){}
  C.attributes={add:(name,data)=>{attrs[name]=data;}};
  vm.runInNewContext(readFileSync(new URL('../../plugins/custom-tools/runtime/ctAnimVariants.js',import.meta.url),'utf8'),{pc:{createScript:()=>C}});
  const s={...sample(),variantMode:'on',navTargets:{navigator_wait:'walk_1',navigator_walk:''},
    eventOptions:{...eventDefaults,listenApp:false,assistantActions:'explain',customEnabled:true,customTarget:'idle_1',customEvent:'guide:hello'}};
  const profile=components(s,9,'model',()=>({})).script.scripts.ctAnimVariants.attributes;
  expect(Object.keys(profile).sort()).toEqual(Object.keys(attrs).sort());
  for(const [key,field] of Object.entries(attrs)){
    expect(field.name).toBe(key);expect(field.description.length).toBeGreaterThan(10);
    expect(field.type).toBe(typeof profile[key]);
  }
  expect(attrs.targetWait.visibleif).toBe('overrideEnabled && receiveWait');
  expect(profile).toMatchObject({receiveWait:true,targetWait:'walk_1',receiveWalk:false,listenApp:false,assistantActions:'explain',customTarget:'idle_1'});
  expect(eventErrors(s)).toEqual([]);
  s.eventOptions.customEvent='navigator_wait';expect(eventErrors(s)).toHaveLength(1);
  s.variantMode='off';expect(eventErrors(s)).toEqual([]);
});

test('入场排序与状态机下拉只包含本模型 Base 层的有效绑定',()=>{
  const rows=make('walk','idle','start','run');
  expect(rows.slice(0,6).map(r=>r.key)).toEqual(['start','idle','walk','run','explain','stop']);
  const states=['START','ANY','END','walk','idle','idle_10','idle_2','wave','start','unbound','other'].map(name=>({name}));
  const graph={states,layers:{0:{name:'Other',states:[10]},1:{name:'Base',states:[0,1,2,3,4,5,6,7,8,9]}}};
  const bindings=Object.fromEntries(states.map(({name},i)=>['Base:'+name,{asset:i+1}]));
  bindings['Base:unbound'].asset=null;
  expect(graphOptions(graph,bindings)).toEqual(['start','idle','idle_2','idle_10','walk','wave']);
  delete bindings['Base:idle_2'];
  expect(graphOptions(graph,bindings)).not.toContain('idle_2');
  expect(graphOptions(undefined,{'Base:walk':{asset:2},'Base:start':{asset:1}})).toEqual(['start','walk']);
  expect(graphOptions(graph)).toEqual([]);
});

test('面向相机默认关闭，生成保留用户值，关闭动作接管时摘要不显示面向相机',()=>{
  const s={...sample(),variantMode:'on',eventOptions:{...eventDefaults}};
  const read=()=>components(s,12,'model',()=>({})).script.scripts.ctAnimVariants.attributes;
  expect(read().faceCamera).toBe(false);
  expect(captions.faceCamera).toMatchObject({title:'接管动作时面向相机',type:'boolean',default:false,visibleif:'overrideEnabled'});
  s.eventOptions.faceCamera=true;
  expect(read().faceCamera).toBe(true);
  expect(sectionSummary('overrideEnabled',read())).toContain('面向相机');
  s.variantMode='off';
  expect(read()).toMatchObject({overrideEnabled:false,faceCamera:true});
  expect(sectionSummary('overrideEnabled',read())).not.toContain('面向相机');
});

test('分区摘要体现来源、筛选与导航开关，说明不改变配置',()=>{
  const attrs=Object.freeze({receiveWait:false,listenApp:false,assistantActions:'idle,explain,idle',overrideEnabled:true});
  expect(sectionSummary('receiveStart',attrs)).toContain('5 / 6');
  expect(sectionSummary('receiveAssistant',attrs)).toContain('2 个来源 · 2 个动作');
  expect(sectionSummary('receiveAssistant',{...attrs,assistantActions:''})).toContain('全部动作');
  expect(sectionSummary('receiveAssistant',{...attrs,receiveAssistant:false})).toBe('沿用原助手');
});
import {actionLabel,captions,interactionHint} from '../../plugins/custom-tools/src/animation-names.js';

test('互动名称在创建、Inspector 提示和实际运行时一致排除帧循环及系统事件',()=>{
  const {v,app}=fixture();
  for(const name of ['update','destroy','prerender','navigator_walk','assistant_playAnim']){
    const eventOptions={customEnabled:true,customTarget:'idle',customEntity:false,customEvent:name};
    expect(eventErrors({...sample(),variantMode:'on',eventOptions})).toHaveLength(1);
    expect(interactionHint(eventOptions)).toContain('系统保留');
    Object.assign(v,eventOptions);v.sync();
    expect(app.handlers.filter(h=>h.event===name)).toHaveLength(name.includes('_')?1:0);
  }
});
