import {test,expect} from 'bun:test';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {chooseWorkflow,canExplain} from '../../plugins/custom-tools/src/workflow.js';
import {components,defaults,facePolicy} from '../../plugins/custom-tools/src/core.js';
function hook(){
  function C(){}
  C.attributes={add(){}};
  vm.runInNewContext(readFileSync(new URL('../../plugins/custom-tools/runtime/ctExplainOnSpeech.js',import.meta.url),'utf8'),{pc:{createScript:()=>C}});
  const h=new C(),events=[],slot={isPlaying:false},layer={activeState:'idle'};
  h.slotName='assistant';h.releaseDelay=.12;h.on=()=>{};
  h.entity={audioPlayer:{getSlot:()=>slot},script:{sdsAssistant:{}},anim:{enabled:true,playing:true,
    baseLayer:layer,animationAssets:{'Base:idle':{asset:1},'Base:explain':{asset:2},'Base:start':{asset:1}},
    setTrigger(key){events.push(key);layer.activeState=key;}}};
  h.initialize();
  return {tick:()=>h.update(.05),events,slot,layer};
}
test('B 仅在独立讲解动作可用时启用联动',()=>{
  const s={rows:[{key:'idle',id:1},{key:'explain',id:2}],shapes:{names:[]},evidence:{jaw:false},params:defaults};
  chooseWorkflow(s,'art');expect(s.autoExplain).toBe(true);
  expect(components(s,11,'child',()=>({})).script.order).toEqual(['sdsAudioPlayer','sdsAssistant','ctExplainOnSpeech']);
  s.autoExplain=false;expect(facePolicy(s).autoExplain).toBe(false);
  s.rows[1].id=1;chooseWorkflow(s,'art');expect(canExplain(s)).toBe(false);
  s.evidence.jaw=true;s.rows[1].id=2;chooseWorkflow(s,'voice');expect(s.autoExplain).toBe(false);
});
test('语音进入讲解，短句间隙不抖动，结束再退回待机',()=>{
  const {tick,events,slot}=hook();tick();slot.isPlaying=true;tick();tick();slot.isPlaying=false;tick();tick();
  slot.isPlaying=true;tick();expect(events).toEqual(['explain']);
  slot.isPlaying=false;tick();tick();tick();tick();expect(events).toEqual(['explain','idle']);
});
test('不抢占走跑与手动动作，不退出外部触发的讲解',()=>{
  const {tick,events,slot,layer}=hook();slot.isPlaying=true;
  for (let state of ['walk','run','dance','explain']){layer.activeState=state;tick();}
  slot.isPlaying=false;tick();tick();tick();expect(events).toEqual([]);
  slot.isPlaying=true;layer.activeState='idle';tick();layer.activeState='walk';tick();
  slot.isPlaying=false;tick();tick();tick();expect(events).toEqual(['explain']);
});
test('暂停即退出，恢复后可继续',()=>{
  const {tick,events,slot}=hook();slot.isPlaying=true;tick();slot.isPaused=true;tick();slot.isPaused=false;tick();
  expect(events).toEqual(['explain','idle','explain']);
});
