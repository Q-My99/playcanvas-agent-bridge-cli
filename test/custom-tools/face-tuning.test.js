import {test,expect} from 'bun:test';
import {coreScripts} from './script-fixture.js';
import {writeFace} from '../../plugins/custom-tools/src/write-face.js';
import {activate} from '../../plugins/custom-tools/node/index.js';

function setup(){
  const wrap=data=>({get:key=>key.split('.').reduce((v,k)=>v?.[k],data),history:{enabled:true},
    set(key,value){
      const parts=key.split('.'),end=parts.pop();
      parts.reduce((v,k)=>v[k],data)[end]=value;
    },unset(key){this.set(key,undefined);}});
  const scripts={sdsAssistant:{},sdsLipSync:{enabled:true,attributes:{gain:.8,smoothFactor:10,slotName:'assistant'}},ctAnimVariants:{}};
  const component={scripts,order:Object.keys(scripts)};
  const model=wrap({components:{script:component,model:{asset:42},anim:{}},parent:'root'});
  const rig=wrap({tags:['custom-tools-human-test'],components:{script:{scripts:{ctHumanTest:{}}}}});
  const blinkEyes={attributes:{leftEyeMorphName:{type:'string'},rightEyeMorphName:{type:'string'},
    blinkDuration:{type:'number'},blinkDelay:{type:'number'},blinkLoop:{type:'number'}}};
  const ctMouthDriver={attributes:{mouthDriveMode:{type:'string'},profileV1:{type:'string'}}};
  const assets=[wrap({type:'script',preload:true,data:{scripts:{...coreScripts(),blinkEyes,ctMouthDriver}}})];
  const scene={id:1,loaded:true,data:{name:'TestScene'},whenNothingPending:fn=>fn()};
  const history={add(a){this.action=a;}};
  const g={projectId:2,branchId:'main',entities:{get:id=>({role:model,rig})[id]},assets:{list:()=>assets},
    history,realtime:{scenes:{current:scene}}};
  const editor={api:{globals:g},call:()=>true};
  const request={model:'role',role:'root',rig:'rig',asset:42,changes:{sdsLipSync:{gain:1.3}},before:{sdsLipSync:{gain:.8}}};
  const args={sceneId:1,projectId:2,branchId:'main',request};
  return {scripts,component,scene,history,assets,model,args,request,save:()=>writeFace(editor,args)};
}

test('应用只改测试实例的变动项，可整组撤销和重做，未勾选不挂眨眼',async()=>{
  const f=setup();
  await f.save();
  expect(f.scripts.sdsLipSync.attributes).toEqual({gain:1.3,smoothFactor:10,slotName:'assistant'});
  expect(f.scripts.blinkEyes).toBeUndefined();
  f.history.action.undo();expect(f.scripts.sdsLipSync.attributes.gain).toBe(.8);
  f.history.action.redo();expect(f.scripts.sdsLipSync.attributes.gain).toBe(1.3);
  expect(f.model.history.enabled).toBe(true);
});
test('首次挂载写入左右眼与三项时序，保留脚本顺序和已有参数',async()=>{
  const f=setup();
  f.request.attach=true;
  f.request.changes.blinkEyes={blinkDuration:.3,blinkDelay:1,blinkLoop:3};
  await f.save();
  expect(f.component.order).toEqual(['sdsAssistant','sdsLipSync','blinkEyes','ctAnimVariants']);
  expect(f.scripts.blinkEyes.attributes).toMatchObject({blinkDuration:.3,leftEyeMorphName:'eyeBlinkLeft',rightEyeMorphName:'eyeBlinkRight'});
  f.history.action.undo();
  expect(f.scripts.blinkEyes).toBeUndefined();
  expect(f.component.order).toEqual(['sdsAssistant','sdsLipSync','ctAnimVariants']);
  f.history.action.redo();
  f.request.attach=false;f.request.before={blinkEyes:{blinkLoop:3}};f.request.changes={blinkEyes:{blinkLoop:5}};
  await f.save();
  expect(f.scripts.blinkEyes.attributes).toMatchObject({blinkDuration:.3,blinkDelay:1,blinkLoop:5});
});
test('混合口型只改开合和收嘴参数，保留手工曲线',async()=>{
  const f=setup();
  const original={version:1,mouthScale:1,release:.2,curves:[{bytes:'AAA='}],states:[{mode:'animation'}]};
  delete f.scripts.sdsLipSync;
  f.component.order[1]='ctMouthDriver';f.scripts.ctMouthDriver={attributes:{profileV1:JSON.stringify(original)}};
  f.request.before={ctMouthDriver:{mouthScale:1,release:.2}};f.request.changes={ctMouthDriver:{mouthScale:.7,release:.1}};
  await f.save();
  expect(JSON.parse(f.scripts.ctMouthDriver.attributes.profileV1)).toEqual({...original,mouthScale:.7,release:.1});
});
test('拒绝错分支、非测试场景、旧值、非法字段和重名脚本，写入失败能回退',async()=>{
  for(const change of [f=>f.args.branchId='other',f=>f.scene.data.name='Business',f=>f.args.sceneId=2,
     f=>f.request.before.sdsLipSync.gain=2,f=>f.request.asset=23,f=>f.request.changes.sdsLipSync.debug=true,
     f=>f.request.changes.sdsLipSync.gain=999,f=>f.assets.push(f.assets[0]),
     f=>{f.request.changes.sdsLipSync.smoothFactor=15;f.request.before.sdsLipSync.smoothFactor=10;
       const set=f.model.set.bind(f.model);f.model.set=(path,v)=>{if(v===15)throw Error('write failed');set(path,v);};}]){
    const f=setup();change(f);
    await expect(f.save()).rejects.toThrow();
    expect(f.scripts.sdsLipSync.attributes.gain).toBe(.8);
    expect(f.model.history.enabled).toBe(true);
  }
});
test('Launch 只能向唯一配对的编辑器发起应用',async()=>{
  const target={kind:'launch',projectId:5,branchId:'a',sceneId:3,url:'https://pc-launch.sightp.com/launch/3'};
  const t={...target,kind:'editor',ready:true,url:'https://pc-editor.sightp.com/editor/scene/3'};
  const editors=[{...t,branchId:'other'}];
  let apply;
  activate({handle:(_,fn)=>apply=fn,targets:()=>editors,callPage:(e,k)=>[e,k]});
  await expect(apply({},{target})).rejects.toThrow();
  editors.push(t);
  expect(await apply({},{target})).toEqual([t,'writeFace']);
  editors.push(t);
  await expect(apply({},{target})).rejects.toThrow();
});

test('部署隔离先于写回，拒绝同协议、同 ID 的其他服务和非默认端口',async()=>{
  const target={kind:'launch',projectId:5,branchId:'a',sceneId:3,url:'https://pc-launch.sightp.com/launch/3'};
  const t={...target,kind:'editor',ready:true};
  let apply,writes=0;
  activate({handle:(_,fn)=>apply=fn,targets:()=>[t],callPage:()=>++writes});
  for(const url of ['https://playcanvas.com','https://pc-editor.sightp.com.invalid','https://pc-editor.sightp.com:8443','https://stage.example.org','invalid']){
    t.url=url;
    await expect(apply({model:'same-guid'},{target})).rejects.toThrow();
  }
  expect(writes).toBe(0);
  t.url='https://playcanvas.com/editor/scene/3';target.url='https://launch.playcanvas.com/3';
  await apply({},{target});
  t.url='https://stage.example.org:8443/editor/scene/3';target.url='https://stage.example.org:8443/launch/3';
  await apply({},{target});
  expect(writes).toBe(2);
});
