import {test,expect} from 'bun:test';
import fs from 'node:fs';
import vm from 'node:vm';
import {analyzeTrack,mouthConfig} from '../../plugins/custom-tools/src/mouth.js';
import {components,defaults} from '../../plugins/custom-tools/src/core.js';

const names=['eyeBlinkLeft','eyeBlinkRight','jawOpen','skirt'];
const layout=new Map([['tou',names]]);
const single=(data,prop='weight.2',interpolation=1)=>({
  duration:1,inputs:[{data:[0,.5,1]}],outputs:[{data}],
  curves:[{input:0,output:0,interpolation,paths:[{entityPath:['root','tou'],propertyPath:[prop]}]}]
});
const rows=[{id:1,key:'idle',loop:true},{id:2,key:'explain',loop:true},{id:1,key:'walk',mode:'animation',loop:true},
  {id:1,key:'run',mode:'code',loop:true}];
const analysis={1:analyzeTrack(single([0,0,0]),layout),2:analyzeTrack(single([0,.8,0]),layout)};
const base={mouthDriveMode:'hybrid',hz:20,mouthScale:1,release:.12,compensate:true,rows};
test('按索引和名称识别无轨道、闭嘴、非零常量和动态口型',()=>{
  expect(analysis[1].kind).toBe('closed');
  expect(analysis[2].kind).toBe('animated');
  expect(analyzeTrack(single([0,1,0],'weight.1'),layout).kind).toBe('missing');
  expect(analyzeTrack(single([.1,.1,.1],'weight.name.jawOpen'),layout).kind).toBe('fixed');
  for(const hz of [15,20,30])expect(analyzeTrack(single([0,1,0]),layout,hz).count).toBe(hz+1);
  expect(()=>analyzeTrack(single([0,1,0]),layout,60)).toThrow();
  expect(()=>analyzeTrack(single([0,NaN,0]),layout)).toThrow();
});
test('同一通用曲线只保存一次，覆盖配置和原始资源进入模板',()=>{
  const cfg=mouthConfig(base,rows,analysis),payload=JSON.parse(cfg.profileV1);
  expect(payload.curves.length).toBe(1);
  expect(payload.states.map(x=>x.curve)).toEqual([0,0,-1,-1]);
  expect(payload.states.map(x=>x.mode)).toEqual(['hybrid','hybrid','animation','code']);
  const c=components({...base,modelId:123,params:defaults,lip:true,mouthConfig:cfg},55,'e',()=>({}));
  expect(c.script.order).toEqual(['sdsAudioPlayer','sdsAssistant','ctMouthDriver','ctAnimVariants']);
  expect(c.anim.animationAssets['Base:explain'].asset).toBe(2);
  expect(c.model.asset).toBe(123);
  expect(c.script.scripts.sdsLipSync).toBeUndefined();
  expect(c.script.scripts.ctMouthDriver.attributes.profileV1).toBe(cfg.profileV1);
  expect(()=>mouthConfig({...base,compensate:false},[rows[0]],analysis)).toThrow();
});
function simulate(settings={},driverFile=new URL('../../plugins/custom-tools/runtime/ctMouthDriver.js',import.meta.url)){
  function Driver(){}
  Driver.attributes={add(){}};
  const source=fs.readFileSync(driverFile,'utf8');
  vm.runInNewContext(source,{pc:{createScript:name=>{expect(name).toBe('ctMouthDriver');return Driver;}}});
  const d=new Driver();
  const calls=[];
  const slot={isPlaying:false,isPaused:false,currentTime:0,duration:2,context:{},
    setUrl(url){this.url=url;},play(){this.isPlaying=true;this.isPaused=false;},
    stop(){this.isPlaying=false;this.isPaused=false;}};
  const assistant={_morphInstance:{name:'original'},_useLipSync:false,
    say(items){return this.lipSync.play(items[0].audioUrl,items[0].blendShape);}};
  const original=assistant.say;
  const mi={morph:{targets:names.map(name=>({name}))},setWeight(index,value){calls.push({index,value});}};
  const layer={activeState:'idle'};
  const entity={script:{sdsAssistant:assistant},audioPlayer:{getSlot:()=>slot},anim:{baseLayer:layer},
    model:{model:{morphInstances:[mi,mi]}},on(){},off(){}};
  Object.assign(d,mouthConfig({...base,...settings},settings.rows||rows,analysis),{on(){},entity});
  d.initialize();d.postInitialize();
  return {d,calls,slot,assistant,original,layer};
}
test('语音控制时只写入两个网格的 jawOpen，停止后收嘴并停止空闲写入',async()=>{
  const {d,calls,slot,assistant,original}=simulate();
  const done=assistant.say([{audioUrl:'test'}]);
  for(let i=0;i<30;i++)d.postUpdate(1/60);
  expect(calls.length).toBe(60);
  expect(calls.every(v=>v.index===2)).toBe(true);
  expect(calls.at(-1).value).toBeCloseTo(.8,3);
  slot.stop();d.postUpdate(.06);expect(calls.at(-1).value).toBeCloseTo(.4,3);
  d.postUpdate(.06);expect(calls.at(-1).value).toBe(0);
  const n=calls.length;d.postUpdate(.1);expect(calls.length).toBe(n);
  await done;d.disposeDriver();
  expect(assistant._useLipSync).toBe(false);expect(assistant.say).toBe(original);
});
test('纯动画仍然播音，静音、说话和结束时均不改写表情',async()=>{
  const {d,calls,slot,assistant}=simulate({mouthDriveMode:'animation',rows:[rows[0],rows[1]]});
  d.postUpdate(.1);const done=assistant.say([{audioUrl:'demo'}]);
  d.postUpdate(.2);expect(slot.isPlaying).toBe(true);slot.stop();d.postUpdate(.2);
  await done;expect(calls).toEqual([]);
});
test('混合模式处理暂停、恢复、静音包络及无语音讲解，不覆盖眨眼',async()=>{
  const {d,calls,slot,assistant,layer}=simulate();
  layer.activeState='explain';d.postUpdate(.1);expect(calls.at(-1).value).toBe(0);
  const done=assistant.say([{audioUrl:'test',voiceActivity:[1,0,1]}]);
  slot.currentTime=1;d.postUpdate(.2);expect(calls.at(-1).value).toBe(0);
  slot.currentTime=1.5;d.postUpdate(.3);expect(calls.at(-1).value).toBeCloseTo(.4,3);
  slot.isPaused=true;slot.isPlaying=false;d.postUpdate(.2);expect(calls.at(-1).value).toBe(0);
  slot.play();d.postUpdate(.05);expect(calls.at(-1).value).toBeGreaterThan(.2);
  d.stop();d.postUpdate(.2);await done;
});
test('同一段语音切换动作，代码使用预计算单通道，动画不写入',async()=>{
  const {d,calls,slot,assistant,layer}=simulate();
  const done=assistant.say([{audioUrl:'test',mouthCurve:[0,.72,0]}]);slot.currentTime=1;
  layer.activeState='run';d.postUpdate(.1);expect(calls.at(-1).value).toBeCloseTo(.72,3);
  const before=calls.length;layer.activeState='walk';d.postUpdate(.1);expect(calls.length).toBe(before);
  d.stop();await done;
});
test('频谱只有显式开启且无预计算数据时才读取，最多 20 Hz',async()=>{
  const {d,assistant,layer}=simulate({spectrum:true});layer.activeState='run';
  let reads=0;d.setAnalyser({frequencyBinCount:8,getByteFrequencyData(a){reads++;a.fill(60);}});
  const done=assistant.say([{audioUrl:'test'}]);
  for(let i=0;i<60;i++)d.postUpdate(1/60);
  expect(reads).toBeGreaterThan(0);expect(reads).toBeLessThanOrEqual(20);d.stop();await done;
  const count=reads;const next=assistant.say([{audioUrl:'test',mouthCurve:[.2,.3]}]);
  d.postUpdate(.2);expect(reads).toBe(count);d.stop();await next;
});
