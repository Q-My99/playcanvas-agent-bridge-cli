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
test('眨眼保留已有眼部曲线，对无动画的网格补眨眼，不改嘴部',()=>{
  function Blink(){} Blink.attributes={add(){}};
  vm.runInNewContext(fs.readFileSync(new URL('../../plugins/custom-tools/runtime/BlinkEyes.js',import.meta.url),'utf8'),{pc:{createScript:()=>Blink}});
  const b=new Blink(),writes=[];
  const mi={morph:{targets:full.map(name=>({name}))},setWeight:(i,v)=>writes.push([i,v])};
  const track={curves:[{paths:[{entityPath:['face'],propertyPath:['weight.1']}],output:0}],outputs:[{data:[0,1,0]}]};
  Object.assign(b,build(sample(full)).script.scripts.blinkEyes.attributes,{on(){},app:{assets:{get:()=>({resource:track})}},
    entity:{model:{model:{meshInstances:[{node:{name:'face'},morphInstance:mi}]}},
      anim:{baseLayer:{activeState:'idle'},animationAssets:{'Base:idle':{asset:5}}}}});
  b.initialize();b.postUpdate(.25);
  expect(writes.length).toBe(1);expect(writes[0][0]).toBe(2);
  expect(writes[0][1]).toBeCloseTo(1,5);b.postUpdate(.2);
  expect(writes.at(-1)).toEqual([2,0]);
});
