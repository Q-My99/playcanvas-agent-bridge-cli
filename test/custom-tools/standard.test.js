import {test,expect} from 'bun:test';
import {catalog,check,components,defaults,facePolicy,facingYaw,mapping,modelRotation} from '../../plugins/custom-tools/src/core.js';
import vm from 'node:vm';
import fs from 'node:fs';

function sample(names,realtime=true){
  const list=[{id:1,type:'folder',path:[],name:'角色'}];
  for (const [i,name] of ['idle','walk','talk','run'].entries()) {
    const id=10+i*10;
    list.push({id,type:'folder',name:name+'.fbx',path:[1]},
      {id:id+1,type:'scene',name:name+'.fbx',path:[1,id]},
      {id:id+2,type:'model',name:'duplicate',source:id+1,path:[1,id]},
      {id:id+3,type:'animation',name:'Scene',source:id+1,path:[1,id]});
  }
  const c=catalog(list,1);
  return {catalog:c,modelId:c.model.id,name:'Test',role:'角色',confirmed:true,rows:mapping(c.clips),
    mouthDriveMode:'standard',lip:true,blink:true,realtime,params:{...defaults},shapes:{names,groups:[names]}};
}
const full=['jawOpen','eyeBlinkLeft','eyeBlinkRight'];
const build=s=>components(s,50,'child',()=>({}));
test('多个 FBX 中的同名动画按来源匹配，仅引用一个 Model',()=>{
  const s=sample(full),c=build(s);
  expect(s.catalog.models.length).toBe(4);
  expect(s.catalog.clips.length).toBe(4);
  expect(c.model.asset).toBe(12);
  expect(c.model.type).toBe('asset');
  expect(c.render).toBeUndefined();
  expect(c.anim.animationAssets['Base:explain'].asset).toBe(33);
  expect(c.anim.animationAssets['Base:walk'].asset).toBe(23);
  expect(c.anim.animationAssets['Base:run'].asset).toBe(43);
  expect(check(s).errors).toEqual([]);
});
test('标品按嘴部和双眼分别决定脚本，无表情时保留音频兜底和行为控制',()=>{
  for (const [names,extra] of [[full,['sdsLipSync','blinkEyes']],[['jawOpen'],['sdsLipSync']],
    [['eyeBlinkLeft','eyeBlinkRight'],['blinkEyes']],[[],[]],[['skirt','eyeBlinkLeft'],[]]]) {
    const s=sample(names),c=build(s);
    expect(check(s).errors).toEqual([]);
    expect(c.script.order).toEqual(['sdsAudioPlayer','sdsAssistant',...extra,'ctAnimVariants']);
    expect(!!c.sound).toBe(extra.includes('sdsLipSync'));
    expect(c.script.order).toEqual(facePolicy(s).order);
    if(c.sound)expect(c.sound.positional).toBe(false);
  }
  const s=sample(full,false);
  expect(build(s).sound).toBeUndefined();
  expect(build(s).script.scripts.sdsLipSync.attributes.useSimpleCycle).toBe(true);
  const nonSpatial=build({...s,keepSound:true});
  expect(nonSpatial.sound.positional).toBe(false);
  expect(nonSpatial.script.scripts.sdsLipSync.attributes.useSimpleCycle).toBe(true);
  expect(check({...s,shapes:null}).errors.length).toBeGreaterThan(0);
});
test('原始正负 X 和正负 Z 仅旋转子节点使面部指向父节点负 Z',()=>{
  for(const [key,[x,z]]of Object.entries({'+X':[1,0],'-X':[-1,0],'+Z':[0,1],'-Z':[0,-1]})){
    const yaw=facingYaw[key]*Math.PI/180;
    expect(z*Math.cos(yaw)-x*Math.sin(yaw)).toBeCloseTo(-1,6);
  }
  expect(modelRotation({pitch:-90,yaw:-20,roll:45})).toEqual([-90,-20,45]);
});
test('标准工程眨眼要求首个 Morph 实例同时包含双眼',()=>{
  const s=sample(full);
  s.shapes.groups=[['jawOpen'],['eyeBlinkLeft','eyeBlinkRight']];
  expect(facePolicy(s).blink).toBe(false);
  expect(build(s).script.scripts.blinkEyes).toBeUndefined();
  expect(check(s).warnings.join()).toContain('首个 Morph');
  s.shapes.groups=[full];
  expect(facePolicy(s).blink).toBe(true);
});
test('内置标准脚本与模板默认值一致，Tween 驱动双眼并响应讲解事件',()=>{
  function Blink(){}
  const defaults={},handlers={},writes=[],steps=[];
  Blink.attributes={add:(k,v)=>defaults[k]=v.default};
  const pc={createScript:name=>{expect(name).toBe('blinkEyes');return Blink;},SineInOut:x=>x};
  vm.runInNewContext(fs.readFileSync(new URL('../../plugins/custom-tools/runtime/BlinkEyes.js',import.meta.url),'utf8'),{pc});
  const generated=build(sample(full)).script.scripts.blinkEyes.attributes;
  expect(generated).toEqual(defaults);
  expect(generated).toEqual({rightEyeMorphName:'eyeBlinkRight',leftEyeMorphName:'eyeBlinkLeft',blinkDuration:.1,blinkDelay:4,blinkLoop:4});
  const on=(event,callback)=>{handlers[event]=callback;};
  const mi={_weightMap:new Map(full.map((name,i)=>[name,i])),setWeight:(k,v)=>writes.push([k,v])};
  const tween={to:(goal,duration,easing)=>{steps.push([goal.value,duration,easing]);return tween;},
    repeat:(count,interval)=>{steps.push([count,interval]);return tween;},
    delay:time=>{steps.push(time);return tween;},start:()=>tween,on:(event,fn)=>{on(event,fn);return {off(){}};},
    stop:()=>steps.push('stop')};
  let state;
  const b=Object.assign(new Blink(),generated,{on,app:{on,off:(event,fn)=>{if(handlers[event]===fn)delete handlers[event];}},entity:{
    model:{model:{morphInstances:[mi]}},tween:value=>{state=value;return tween;}
  }});
  b.initialize();
  expect(steps).toEqual([[-1,.1,pc.SineInOut],[Infinity,4],4]);
  expect(b.shouldTalk).toBe(false);
  handlers.startTakling();expect(b.shouldTalk).toBe(true);
  handlers.stopTakling();expect(b.shouldTalk).toBe(false);
  for(const value of [1,0,-1]){state.value=value;handlers.update();}
  expect(writes).toEqual([0,1,0].flatMap(v=>[['eyeBlinkRight',v],['eyeBlinkLeft',v]]));
  handlers.destroy();expect(steps.at(-1)).toBe('stop');
  expect(handlers.startTakling).toBeUndefined();expect(handlers.stopTakling).toBeUndefined();
});

function deferredBlink(){
  function Blink(){}
  const defaults={},events={},listeners=new Map(),runs=[];
  Blink.attributes={add:(name,d)=>defaults[name]=d.default};
  const pc={createScript:()=>Blink,SineInOut:x=>x};
  vm.runInNewContext(fs.readFileSync(new URL('../../plugins/custom-tools/runtime/BlinkEyes.js',import.meta.url),'utf8'),{pc});
  const app={on:(name,fn)=>listeners.set(name,fn),off:(name,fn)=>{if(listeners.get(name)===fn)listeners.delete(name);}};
  const b=Object.assign(new Blink(),defaults,{entity:{},app,on:(name,fn)=>events[name]=fn.bind(b)});
  const tween=value=>{
    const run={to:()=>run,repeat:()=>run,delay:()=>run,start:()=>run,
      on:(key,fn)=>{run.frame=v=>{value.value=v;fn();};},stop:()=>run.stopped=true};
    runs.push(run);return run;
  };
  const weights=new Map([['eyeBlinkRight',.15],['eyeBlinkLeft',0]]);
  const mi={_weightMap:new Map([['eyeBlinkRight',0]]),getWeight:k=>weights.get(k),setWeight:(k,v)=>weights.set(k,v)};
  return {b,events,mi,weights,tween,runs,listeners,pc};
}
test('模型、双眼和 Tween 分别延迟就绪，只启动一次，替换模型后释放旧权重',()=>{
  const {b,mi,tween,weights,runs,pc}=deferredBlink();
  b.initialize();b.postUpdate();
  b.entity.model={model:null};b.postUpdate();
  b.entity.model.model={morphInstances:[mi]};b.postUpdate();
  b.entity.tween=tween;b.postUpdate();
  expect(runs.length).toBe(0);
  mi._weightMap.set('eyeBlinkLeft',1);
  const easing=pc.SineInOut;pc.SineInOut=null;b.postUpdate();expect(runs.length).toBe(0);
  pc.SineInOut=easing;b.postUpdate();b.postUpdate();
  expect(runs.length).toBe(1);
  runs[0].frame(0);b.entity.model.model=null;b.postUpdate();
  expect(runs[0].stopped).toBe(true);
  expect([...weights.values()]).toEqual([.15,0]);
});
test('眨眼中途禁用、重启、销毁会恢复眼部，过期回调和外部写入互不干扰',()=>{
  const {b,mi,tween,weights,runs,events,listeners}=deferredBlink();
  mi._weightMap.set('eyeBlinkLeft',1);
  b.entity={tween,model:{model:{morphInstances:[mi]}}};
  b.initialize();runs[0].frame(.25);
  expect([...weights.values()]).toEqual([.75,.75]);
  weights.set('eyeBlinkLeft',.3);
  events.disable();b.postUpdate();runs[0].frame(0);
  expect(runs[0].stopped).toBe(true);
  expect([...weights.values()]).toEqual([.15,.3]);
  expect(listeners.size).toBe(0);
  events.enable();b.postUpdate();expect(runs.length).toBe(2);
  runs[1].frame(0);expect([...weights.values()]).toEqual([1,1]);
  events.destroy();runs[1].frame(.5);b.postUpdate();
  expect(runs[1].stopped).toBe(true);
  expect([...weights.values()]).toEqual([.15,.3]);
  expect(listeners.size).toBe(0);expect(runs.length).toBe(2);
});
test('Tween 方法已注册但宿主管理器尚未创建，稍后可恢复',()=>{
  const {b,mi,tween,runs}=deferredBlink();
  mi._weightMap.set('eyeBlinkLeft',1);
  b.entity={model:{model:{morphInstances:[mi]}},tween(){throw Error('not initialized');}};
  b.initialize();
  b.entity.tween=tween;
  b.postUpdate(.1);expect(runs).toHaveLength(0);
  b.postUpdate(1);expect(runs).toHaveLength(1);
});
