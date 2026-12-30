import {test,expect} from 'bun:test';
import {labSource} from '../../plugins/custom-tools/src/test-scene.js';
import {sources} from '../../plugins/custom-tools/src/script-index.js';

class Bus {
  handlers=[];
  on(name,fn,scope){this.handlers.push({name,fn,scope});}
  off(name,fn,scope){this.handlers=this.handlers.filter(h=>h.name!==name||h.fn!==fn||h.scope!==scope);}
  fire(name,...args){for(const h of this.handlers.slice())if(h.name===name)h.fn.apply(h.scope,args);}
}
function fixture(overrides={}){
  const app=new Bus(),model=new Bus(),layer={activeState:'idle',playing:true},log=[];
  const states=['idle','stop','start','walk','run','explain','wave','heart'];
  const bindings=Object.fromEntries(states.map((k,i)=>['Base:'+k,{asset:i+1}]));
  const assistant={playAnim:name=>log.push('host:'+name)};
  model.anim={enabled:true,playing:true,animationAssets:bindings,baseLayer:layer,
    setTrigger:name=>log.push(name),resetTrigger(){}};
  class Driver extends Bus {}
  class Lab {}
  Driver.attributes=Lab.attributes={add(){}};
  new Function('pc',sources.ctAnimVariants)({createScript:()=>Driver});
  new Function('pc','document',labSource)({createScript:()=>Lab},{});
  const driver=Object.assign(new Driver(),{app,entity:model,enabled:true,overrideEnabled:true,
    targetWait:'idle',targetStop:'stop',receiveWait:true,receiveStop:true,customEnabled:false,
    customEvent:'',customTarget:'',customEntity:true,explainTarget:'',...overrides});
  model.script={ctAnimVariants:driver,sdsAssistant:assistant};
  app.frame=1;driver.initialize();
  // Simulate the attribute listeners normally invoked by PlayCanvas.
  for(const name of ['customEvent','customEnabled','customEntity','overrideEnabled']){
    let value=driver[name];
    Object.defineProperty(driver,name,{get:()=>value,set(next){
      value=next;driver.fire('attr:'+name,next);driver.fire('attr',name,next);
    }});
  }
  const ui={actionLabel:{},actionExpected:{},actionActual:{},actionStatus:{dataset:{}},actionDetail:{},navState:{}};
  const lab=Object.assign(new Lab(),{app,model,layer,states,assistant,ui,yaw:0,
    note(){},cancel(){this.endActionTest();driver.cancel();},
    savedInteraction:{name:driver.customEvent}});
  return {lab,ui,app,model,driver,log,layer};
}

function cameraFixture(faceCamera=false){
  const f=fixture({faceCamera,isFacingCamera:()=>false});
  Object.assign(f.ui,{actionFaceCamera:{},actionFaceState:{},actionFaceHint:{},mixResult:{},repeatBlink:{}});
  f.lab.testChoices=[];
  f.lab.resetActionChoices();
  f.toggle=value=>{
    f.ui.actionFaceCamera.checked=value;
    f.ui.actionFaceCamera.onchange();
  };
  return f;
}

test('自选页按角色读取面向相机，下次触发生效，走跑以外的朝向交由真实脚本处理',()=>{
  const {lab,ui,driver,app,layer,toggle}=cameraFixture();
  lab.yaw=Math.PI/2;
  expect(ui.actionFaceCamera.checked).toBe(false);
  toggle(true);
  expect(ui.actionFaceState.textContent).toContain('临时开启');
  expect(driver.faceCamera).toBe(false);
  lab.testRoute('wait','heart');
  expect(driver.faceCamera).toBe(true);
  expect(lab.heading).toBe(0);
  app.frame++;driver.update(.016);
  layer.activeState='heart';lab.observeAction(.016);
  expect(ui.actionStatus.textContent).toBe('已匹配');
  expect(driver.faceCamera).toBe(true);
  layer.activeState='idle';lab.observeAction(.016);
  expect(driver.faceCamera).toBe(false);
  lab.testInteraction('wave',true);expect(driver.faceCamera).toBe(true);
  layer.playing=false;lab.observeAction(.016);
  expect(driver.faceCamera).toBe(false);
  lab.testPoint('app','wave','');expect(driver.faceCamera).toBe(true);
  lab.stop();
  expect(driver.faceCamera).toBe(false);
  expect(ui.actionFaceCamera.checked).toBe(false);
  lab.navigate('wait');expect(lab.heading).toBeCloseTo(-90);
});

test('临时关闭后触发失败、恢复角色、切换脚本均不泄漏预览值',()=>{
  const {lab,model,ui,driver,toggle}=cameraFixture(true);
  expect(ui.actionFaceCamera.checked).toBe(true);
  toggle(false);
  lab.testInteraction('未绑定',true);
  expect(driver.faceCamera).toBe(true);
  lab.testInteraction('wave',true);
  expect(driver.faceCamera).toBe(false);
  model.script.ctAnimVariants={enabled:true,faceCamera:false,isFacingCamera:()=>false};
  lab.observeAction(.016);
  expect(driver.faceCamera).toBe(true);
  lab.resetActionChoices();
  expect(ui.actionFaceCamera.checked).toBe(false);
  expect(model.script.ctAnimVariants.faceCamera).toBe(false);
});

test('旧版脚本和缺脚本都能安全显示提示，未选择试配时尊重其他运行时修改',()=>{
  const {lab,model,ui,driver}=cameraFixture();
  driver.faceCamera=true;
  lab.testPoint('app','wave','');expect(driver.faceCamera).toBe(true);
  lab.endActionTest();
  driver.isFacingCamera=undefined;
  lab.resetActionChoices();
  expect(ui.actionFaceCamera.disabled).toBe(true);
  expect(ui.actionFaceHint.textContent).toContain('升级 ctAnimVariants');
  ui.actionFaceCamera.checked=false;
  lab.testPoint('app','wave','');expect(driver.faceCamera).toBe(true);
  lab.endActionTest();
  delete model.script.ctAnimVariants;
  Object.assign(ui,{actionRoutes:{replaceChildren(){}},actionHint:{},actionOptions:{}});
  lab.buildActionTests();
  expect(ui.actionOptions.hidden).toBe(true);
  expect(ui.actionHint.textContent).toContain('ctAnimVariants');
});

test('测试台转向不和相机争写，走跑和旧脚本按实际角度平滑交接',()=>{
  const {lab,driver}=cameraFixture(),rotations=[];
  let yaw=-80;
  lab.role={get forward(){
    const rad=yaw*Math.PI/180;
    return {x:-Math.sin(rad),z:-Math.cos(rad)};
  },setPosition(){},setEulerAngles(x,value,z){rotations.push(value);}};
  lab.action='stop';lab.heading=0;lab.facing=0;
  driver.isFacingCamera=()=>true;
  lab.positionRole(.016);
  expect(rotations).toEqual([]);
  expect(lab.facing).toBeCloseTo(-80);
  yaw=-70;lab.action='walk';lab.heading=-90;
  lab.positionRole(.016);
  expect(rotations[0]).toBeCloseTo(-73.2);
  lab.action='run';lab.positionRole(.016);
  expect(rotations).toHaveLength(2);
  lab.action='wait';lab.positionRole(.016);
  expect(rotations).toHaveLength(2);
  yaw=15;driver.isFacingCamera=undefined;lab.heading=0;
  lab.positionRole(.016);expect(rotations[2]).toBeCloseTo(12.6);
});

test('自选导航保留真实事件路径，等待动画回读后才判定，切换测试恢复原配置',()=>{
  const {lab,ui,app,driver,log,layer}=fixture();
  lab.testRoute('wait','heart');
  expect(driver.targetWait).toBe('heart');
  expect(log).toEqual([]);
  app.frame++;driver.update(.016);
  expect(log).toEqual(['heart']);
  lab.observeAction(.1);
  expect(ui.actionStatus.textContent).toBe('等待响应');
  layer.activeState='heart';lab.observeAction(.016);
  expect(ui.actionStatus.textContent).toBe('已匹配');
  expect(ui.actionDetail.textContent).toContain('#8');
  lab.testRoute('stop','wave');
  expect(driver.targetWait).toBe('idle');
  app.frame++;driver.update(.016);
  expect(log.at(-1)).toBe('wave');
  lab.endActionTest();
  expect(driver.targetStop).toBe('stop');
});
test('点播经过助手、角色和全场监听，检查映射、拒收及原地重播',()=>{
  const {lab,ui,driver,log}=fixture({listenEntity:false});
  lab.testPoint('controller','explain','wave');
  expect(log).toEqual(['wave']);
  lab.testPoint('entity','heart','');
  expect(ui.actionStatus.textContent).toBe('未触发');
  expect(driver.explainTarget).toBe('');
  lab.testPoint('app','heart','');expect(log.at(-1)).toBe('heart');
  lab.observeAction(2);expect(ui.actionStatus.textContent).toBe('未匹配');
  lab.testPoint('controller','idle','');lab.observeAction(2);
  expect(ui.actionStatus.textContent).toBe('原已播放');
});
test('临时互动只触发所选范围，结束后解除临时监听并还原原有互动',()=>{
  const {lab,app,model,log,driver}=fixture({customEnabled:true,customEvent:'guide:wave',customTarget:'wave'});
  lab.testInteraction('',true);
  expect(log).toEqual(['wave']);
  lab.testInteraction('heart',false);
  expect(log).toEqual(['wave','heart']);
  model.fire('ctHumanTest:interaction');
  expect(log).toHaveLength(2);
  lab.endActionTest();
  app.fire('ctHumanTest:interaction');
  expect(log).toHaveLength(2);
  expect(driver.customEntity).toBe(true);
  model.fire('guide:wave');
  expect(log).toEqual(['wave','heart','wave']);
});
test('同组动作按实际挑选的片段判定，自动退出或回到原动作不能误报命中',()=>{
  const {lab,driver,ui,layer,log}=fixture({rulesV1:JSON.stringify({groups:{wave:['wave','heart']}})});
  driver.last.wave=0;
  lab.testPoint('app','wave','');
  expect(log).toEqual(['heart']);
  layer.activeState='wave';lab.observeAction(2);
  expect(ui.actionStatus.textContent).toBe('未匹配');
  layer.activeState='idle';
  lab.testPoint('entity','idle','');
  layer.activeState='run';lab.observeAction(.1);
  layer.activeState='idle';lab.observeAction(2);
  expect(ui.actionStatus.textContent).toBe('未匹配');
});
test('点播使用真实控制器通知，控制器兼作实体时不可误测成独立接收',()=>{
  const {lab,model,ui,log}=fixture();
  let count=0;
  lab.assistant._controller=model;
  model.on('assistant_playAnim',name=>{count++;lab.assistant.playAnim(name);});
  lab.testPoint('controller','wave','');
  expect(count).toBe(1);
  expect(log).toEqual(['host:wave']);
  lab.testPoint('entity','wave','');
  expect(ui.actionStatus.textContent).toBe('未触发');
  expect(count).toBe(1);
});
test('测试台不向实体发送销毁消息，不会继续等待已停用的脚本',()=>{
  const {lab,model,ui,driver,layer}=fixture({customEnabled:true,customEvent:'destroy',customTarget:'wave'});
  let destroyed=false;
  model.on('destroy',()=>{destroyed=true;});
  lab.testInteraction('',true);
  expect(destroyed).toBe(false);
  expect(ui.actionStatus.textContent).toBe('未触发');
  lab.testRoute('wait','heart');
  driver.enabled=false;
  layer.activeState='heart';
  lab.observeAction(.1);
  expect(ui.actionStatus.textContent).toBe('已中断');
  expect(driver.targetWait).toBe('idle');
});
