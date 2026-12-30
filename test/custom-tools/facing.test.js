import {test,expect} from 'bun:test';
import {sources,problems} from '../../plugins/custom-tools/src/script-index.js';

class Bus{
  handlers=[];
  on(key,fn,owner){this.handlers.push({key,fn,owner});}
  off(key,fn,owner){this.handlers=this.handlers.filter(e=>e.key!==key||e.fn!==fn||e.owner!==owner);}
  fire(key,...args){for(const e of this.handlers.slice())if(e.key===key)e.fn.apply(e.owner,args);}
}
const wrap=n=>(n%360+540)%360-180;
class Yaw{
  constructor(yaw=0){this.yaw=yaw;}
  get x(){return 0;}get z(){return 0;}
  get y(){return Math.sin(this.yaw*Math.PI/360);}
  get w(){return Math.cos(this.yaw*Math.PI/360);}
  clone(){return new Yaw(this.yaw);}
  copy(q){this.yaw=q.yaw;return this;}
  setFromAxisAngle(axis,v){this.yaw=v;return this;}
  mul(other){this.yaw+=other.yaw;return this;}
  slerp(a,b,t){this.yaw=a.yaw+wrap(b.yaw-a.yaw)*t;return this;}
}
function fixture(changes={}){
  class Driver extends Bus{}
  const attrs={};
  Driver.attributes={add:(k,v)=>attrs[k]=v};
  new Function('pc',sources.ctAnimVariants)({createScript:()=>Driver,Quat:Yaw,Vec3:{UP:{y:1}}});
  const app=new Bus(),entity=new Bus(),layer={activeState:'idle',playing:true},writes=[];
  const actor={parent:{name:'TinyAppRoot'},name:'Actor',angle:20,
    getPosition:()=>({x:1,y:7,z:1}),getLocalRotation(){return new Yaw(this.angle);},
    getRotation(){return this.getLocalRotation();},
    setLocalRotation(q){this.angle=q.yaw;writes.push(this.angle);},setRotation(q){this.setLocalRotation(q);},
    get forward(){return {x:-Math.sin(this.angle*Math.PI/180),z:-Math.cos(this.angle*Math.PI/180)};}};
  const camera={x:3,y:100,z:1,getPosition(){return this;}};
  const assistant={parentEntity:actor,cameraEntity:camera,playAnim:k=>{layer.activeState=k;},_controller:new Bus()};
  entity.parent=actor;entity.script={sdsAssistant:assistant};
  entity.anim={baseLayer:layer,playing:true,enabled:true,parameters:{start:{}},
    animationAssets:Object.fromEntries(['idle','wave','heart','walk','run','explain','explain_1','start','stop'].map((k,i)=>['Base:'+k,{asset:i+1}])),
    setTrigger:k=>layer.activeState=k,resetTrigger(){}};
  const v=Object.assign(new Driver(),Object.fromEntries(Object.entries(attrs).map(([k,d])=>[k,d.default])),
    {enabled:true,entity,app,faceCamera:true,targetWait:'heart',targetStop:'wave',customEvent:'guide:wave',
      customTarget:'wave',customEnabled:true},changes);
  app.frame=1;v.initialize();
  const tick=(frames=50,hz=60)=>{for(let i=0;i<frames;i++){app.frame++;v.update(1/hz);v.postUpdate(1/hz);}};
  function nav(event,command){app.fire('navigator_'+event);assistant.playAnim(command);tick();}
  return {v,entity,actor,assistant,camera,app,writes,layer,tick,nav,attrs};
}

test('默认关闭，旧版注册缺少可选字段仍可用，错误类型会拦截',()=>{
  const f=fixture({faceCamera:false});
  expect(f.attrs.faceCamera.default).toBe(false);
  delete f.attrs.faceCamera;expect(problems('ctAnimVariants',{attributes:f.attrs})).toEqual([]);
  f.attrs.faceCamera={type:'string'};expect(problems('ctAnimVariants',{attributes:f.attrs})).toContain('faceCamera (boolean)');
  f.nav('wait','idle');expect(f.writes).toEqual([]);
  const g=fixture({overrideEnabled:false});g.v.playExact('heart');g.tick();expect(g.writes).toEqual([]);
});

test('站定等待、到达、点播与互动连续跟随活动相机，移动和退出让出控制',()=>{
  for(const hz of [30,60,90]){
    const f=fixture();
    f.app.fire('navigator_wait');f.assistant.playAnim('idle');
    expect(f.v.isFacingCamera()).toBe(false);f.tick(1,hz);
    expect(f.actor.angle).toBeLessThan(20);expect(f.actor.angle).toBeGreaterThan(0);
    f.tick(hz,hz);expect(f.actor.angle).toBeCloseTo(-90,2);
    f.assistant.tinyRoot={camera:{getPosition:()=>({x:1,y:-900,z:5})}};
    f.nav('stop','stop');expect(wrap(f.actor.angle)).toBeCloseTo(-180,2);
    f.entity.fire('guide:wave');f.tick(1,hz);
    expect(wrap(f.actor.angle)).toBeCloseTo(-180,2);
    f.layer.activeState='idle';f.tick(hz,hz);
    expect(f.actor.angle).toBeCloseTo(20);expect(f.v.isFacingCamera()).toBe(false);
    for(const [a,b] of f.writes.slice(1).map((v,i)=>[f.writes[i],v]))expect(Math.abs(wrap(b-a))).toBeLessThanOrEqual(24.01);
  }
});

test('单段导览助手点播保留原触发方法，白名单、来源与未进入的状态均不误转向',()=>{
  for(const source of ['app','entity','assistant','custom']){
    const f=fixture();
    if(source==='custom')f.entity.fire('guide:wave');
    else if(source==='assistant')f.assistant.playAnim('heart');
    else f[source].fire('assistant_playAnim','heart');
    f.tick();expect(f.actor.angle).toBeCloseTo(-90,2);
  }
  for(const settings of [{assistantActions:'wave'},{listenController:false},{receiveAssistant:false}]){
    const f=fixture(settings);f.assistant.playAnim('heart');f.tick();expect(f.writes).toEqual([]);
  }
  const f=fixture();f.entity.anim.setTrigger=()=>{};f.entity.fire('guide:wave');f.tick();
  expect(f.writes).toEqual([]);
});

test('走跑映射为手势也禁止朝向相机，切回站定后恢复接管',()=>{
  for(const name of ['walk','run']){
    const f=fixture({targetWalk:'wave',targetRun:'heart'});
    f.nav(name,name);expect(f.writes).toEqual([]);
    f.nav('wait','idle');expect(f.v.isFacingCamera()).toBe(true);
    f.nav(name,name);const writes=f.writes.length;
    f.tick();expect(f.writes.length).toBe(writes);expect(f.v.isFacingCamera()).toBe(false);
  }
  const f=fixture({targetWait:'walk'});f.nav('wait','idle');expect(f.writes).toEqual([]);
});

test('控制权、父级、移动状态和外部转向变化后不抢写，不旋转共享舞台',()=>{
  for(const alter of [
    f=>f.assistant._controller=new Bus(),f=>f.assistant._isMoving=true,
    f=>f.entity.parent={},f=>f.actor.angle=71,f=>f.assistant.parentEntity={}
  ]){
    const f=fixture();f.nav('wait','idle');alter(f);const n=f.writes.length;
    f.tick();f.v.fire('disable');expect(f.writes.length).toBe(n);
  }
  for(const name of ['Root','TinyAppRoot']){
    const f=fixture();f.actor.name=name;f.nav('wait','idle');expect(f.writes).toEqual([]);
  }
});

test('相机缺失或水平重合时保持姿态，支持测试台相机；关闭开关与销毁时释放',()=>{
  const f=fixture();f.camera.x=1;f.nav('wait','idle');expect(f.writes).toEqual([]);
  f.assistant.cameraEntity=null;f.tick();expect(f.writes).toEqual([]);
  f.camera.x=3;f.app.systems={camera:{cameras:[{entity:f.camera}]}};
  f.tick();expect(f.actor.angle).toBeCloseTo(-90,2);
  f.v.faceCamera=false;f.v.fire('attr','faceCamera');f.tick();expect(f.actor.angle).toBeCloseTo(20);
  f.v.faceCamera=true;f.nav('stop','stop');f.v.fire('destroy');
  expect(f.actor.angle).toBeCloseTo(20);expect(f.v.isFacingCamera()).toBe(false);
});

test('非标准共用父级不连带旋转其他角色，普通挂件不影响独立角色',()=>{
  const f=fixture(),other={script:{sdsAssistant:{}}};
  f.actor.name='Group';f.actor.children=[f.entity,other];
  f.nav('wait','idle');expect(f.writes).toEqual([]);
  f.actor.children=[f.entity,{script:{}}];
  f.nav('stop','stop');expect(f.actor.angle).toBeCloseTo(-90,2);
  const count=f.writes.length;
  f.actor.children.push(other);f.camera.x=-2;f.tick();
  expect(f.v.isFacingCamera()).toBe(false);expect(f.writes.length).toBe(count);
});

test('Tiny 相机 getter 暂时不可用时回退助手和场景相机',()=>{
  const f=fixture();
  f.assistant.tinyRoot={get camera(){throw Error('host unavailable');}};
  f.nav('wait','idle');expect(f.actor.angle).toBeCloseTo(-90,2);
  f.assistant.cameraEntity=null;
  f.app.systems={camera:{cameras:[{entity:{getPosition:()=>({x:1,y:2,z:-3})}}]}};
  f.tick();expect(f.actor.angle).toBeCloseTo(0,2);
});

test('相机位置失效时不写入非法旋转，已取得朝向时平滑返回',()=>{
  for(const getPosition of [()=>null,()=>{throw Error('destroyed');},()=>({x:Infinity,z:2})]){
    const f=fixture();f.nav('wait','idle');
    f.camera.getPosition=getPosition;
    f.tick();expect(f.v.isFacingCamera()).toBe(false);expect(f.actor.angle).toBeCloseTo(20);
  }
});

test('移除脚本组件后销毁时安全释放，不恢复已失去控制的根节点',()=>{
  const f=fixture();f.nav('wait','idle');const count=f.writes.length;
  f.entity.script=null;f.v.fire('destroy');
  expect(f.v.isFacingCamera()).toBe(false);expect(f.writes.length).toBe(count);
});

test('讲解换段不闪回，语音结束后返回站定朝向',()=>{
  const f=fixture({autoExplain:true,releaseDelay:0,rulesV1:JSON.stringify({groups:{explain:['explain','explain_1']}})});
  const slot={isPlaying:true};f.entity.audioPlayer={getSlot:()=>slot};
  f.tick();expect(f.actor.angle).toBeCloseTo(-90,2);
  const n=f.writes.length;Object.assign(f.layer,{activeStateDuration:1,activeStateCurrentTime:1});
  f.tick(3);expect(f.writes.length).toBe(n);
  slot.isPlaying=false;f.tick();expect(f.actor.angle).toBeCloseTo(20);expect(f.layer.activeState).toBe('idle');
});
