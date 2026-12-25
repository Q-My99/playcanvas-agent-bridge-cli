import {test,expect} from 'bun:test';
import {inspectWorkflow,chooseWorkflow,workflowErrors} from '../../plugins/custom-tools/src/workflow.js';
import {facePolicy,components,defaults} from '../../plugins/custom-tools/src/core.js';
import {mouthConfig} from '../../plugins/custom-tools/src/mouth.js';
function fixture(names,property='weight.0',values=[0,.8,0],node='head'){
  const model={meshInstances:[{node:{name:'head'},morphInstance:names.length?{morph:{targets:names.map(name=>({name}))}}:null}]};
  const animation={duration:1,inputs:[{data:[0,.5,1]}],outputs:[{data:values,components:1}],
    curves:[{paths:[{entityPath:[node],propertyPath:[property]}],input:0,output:0,interpolation:1}]};
  const runtime={assets:{get:id=>id===1?{type:'model',resource:model}:{type:'animation',resource:animation}}};
  const assets={list:()=>[],get:id=>({get:k=>id===1&&k==='data.mapping'?[{material:3}]:id===3&&k==='name'?'mouth_eye':null})};
  const rows=[{id:2,key:'explain',loop:true}];
  const s={workflow:'',shapes:{names},modelId:1,hz:20,mouthScale:1,release:.12,params:defaults,rows};
  return (async()=>{s.evidence=await inspectWorkflow(runtime,assets,s,rows);chooseWorkflow(s,s.evidence.automatic);return s;})();
}
test('双匹配时不能默认覆盖美术；选择 B 保留原曲线，选择 A 才允许处理冲突',async()=>{
  const s=await fixture(['jawOpen','eyeBlinkLeft','eyeBlinkRight']);
  expect(s.workflow).toBe('');
  expect(workflowErrors(s)[0]).toContain('请选择');
  chooseWorkflow(s,'art',true);
  expect(workflowErrors(s)).toEqual([]);
  expect(s.repair).toBe(false);
  s.mouthConfig=mouthConfig(s,s.rows,s.evidence.analysis);
  const c=components(s,8,'g',()=>({}));
  expect(c.script.order).toEqual(['sdsAudioPlayer','sdsAssistant','ctMouthDriver','ctAnimVariants']);
  expect(JSON.parse(c.script.scripts.ctMouthDriver.attributes.profileV1).states[0].mode).toBe('animation');
  expect(c.anim.animationAssets['Base:explain'].asset).toBe(2);
  expect(c.sound).toBeUndefined();
  chooseWorkflow(s,'voice',true);
  expect(s.repair).toBe(true);
  expect(facePolicy(s).order).toEqual(['sdsAudioPlayer','sdsAssistant','sdsLipSync','blinkEyes','ctAnimVariants']);
});
test('恒为零、恒定非零或只有眨眼都不算手 K 张嘴，带有 mouth 材质也不误判',async()=>{
  for (const s of [await fixture(['jawOpen'],'weight.0',[0,0,0]),await fixture(['jawOpen'],'weight.0',[.3,.3,.3]),
    await fixture(['eyeBlinkLeft','jawOpen'])]){
    expect(s.workflow).toBe('voice');
    expect(workflowErrors(s)).toEqual([]);
  }
});
test('没有表情或只有非嘴部表情一律走 B，贴图名不是播放证据',async()=>{
  for (const names of [[],['eyeBlinkLeft','eyeBlinkRight'],['skirt']]){
    const s=await fixture(names);
    expect(s.workflow).toBe('art');
    expect(s.evidence.materials).toEqual(['mouth_eye']);
    expect(()=>chooseWorkflow(s,'voice',true)).toThrow('jawOpen');
    expect(workflowErrors(s)).toHaveLength(1);
    s.artChecked=true;
    expect(workflowErrors(s)).toEqual([]);
    expect(facePolicy(s).order).toEqual(['sdsAudioPlayer','sdsAssistant','ctAnimVariants']);
  }
});
test('嘴部骨骼运动和 UV 切帧会提示，不会改为语音或当作 jawOpen',async()=>{
  for(const field of ['localRotation','material.textureOffset']){
    const s=await fixture([],field,[0,.4,0],'c_mouth');
    expect(s.evidence.signals.length).toBe(1);
    expect(s.evidence.keyed.length).toBe(0);
    expect(s.workflow).toBe('art');
  }
});
