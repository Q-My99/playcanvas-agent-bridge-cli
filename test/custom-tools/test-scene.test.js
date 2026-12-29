import {test,expect} from 'bun:test';
import {buildTestScene,selectionForLab,labSource} from '../../plugins/custom-tools/src/test-scene.js';
import {inspectJs} from '../../plugins/custom-tools/src/script-index.js';

function fixture(){
  let sequence=0,context=1,saved=false,writable=true;
  const guid=()=>String(++sequence);
  const pc={guid:{create:guid}};
  const scenes=[{id:1,name:'Business',uniqueId:'one'}],assets=new Map(),nodes=new Map(),log=[];
  const observer=data=>({data,get:key=>key.split('.').reduce((v,k)=>v?.[k],data),set:(key,value)=>{
    const keys=key.split('.'),field=keys.pop();
    keys.reduce((v,k)=>v[k],data)[field]=value;
  }});
  const role=id=>({name:'Model',resource_id:id,components:{anim:{stateGraphAsset:4},model:{asset:6},script:{
    order:['sdsAssistant','sdsLipSync'],scripts:{sdsAssistant:{},sdsLipSync:{attributes:{fallbackAudioPlayerEntity:id}}}
  }}});
  assets.set(8,observer({type:'template',id:8,name:'Role',data:{entities:{m:role('m')}}}));
  const selection={items:[],set(items){this.items=items;}};
  const entities={
    get:id=>nodes.get(id),list:()=>[...nodes.values()],
    create(data){
      if(context===1)throw Error('attempted to modify business scene');
      const id=data.resource_id||guid(),parent=data.parent?.get('resource_id');
      const entry=observer({...data,parent,children:[],resource_id:id});nodes.set(id,entry);saved=false;
      if(parent)nodes.get(parent).data.children.push(id);
      for(const child of data.children||[])this.create({...child,parent:entry});
      return entry;
    }
  };
  function open(scene){
    context=scene.id;nodes.clear();
    entities.root=entities.create({name:'Root',tags:[]});
    entities.create({name:'Camera',components:{camera:{}},parent:entities.root});
    entities.create({name:'Light',components:{light:{}},parent:entities.root});
    selection.set([]);current.uniqueId=scene.uniqueId;
  }
  const current={uniqueId:'one',whenNothingPending(done){saved=true;done();}};
  const g={entities,selection,realtime:{scenes:{current}},schema:{components:{getDefaultData:()=>({})}},assets:{
    get:id=>assets.get(id),instantiateTemplates:async([template],host)=>{
      expect(saved).toBe(true);
      log.push('instantiate');
      return [entities.create({name:'Role',parent:host,template_id:template.get('id'),children:[role(guid())]})];
    }
  }};
  const editor={api:{globals:g},call:(name,...a)=>{
    if(name==='permissions:write')return writable;
    if(name==='assets:scripts:assetByScript')return true;
    if(name==='scenes:list')return a[0](scenes);
    if(name==='scenes:get')return a[1](null,{entities:Object.fromEntries([...nodes.entries()].map(([k,v])=>[k,v.data]))});
    if(name==='scenes:new'){
      const scene={id:2,name:a[0],uniqueId:'two'};scenes.push(scene);log.push('create');return a[1](scene);
    }
    if(name==='scene:load')return open(scenes.find(s=>s.uniqueId===a[0]));
  }};
  const api={destination:()=>({projectId:11,branchId:'main',sceneId:context,key:String(context),root:entities.root}),
    dependencies:{ensureLab:async()=>{log.push('script');return 88;}}};
  return {selection,assets,g,entities,scenes,log,role,observer,nodes,open,api,
    readOnly:()=>writable=false,build:()=>buildTestScene(editor,pc,api,()=>{},()=>true)};
}

test('Launch 脚本包含测试 UI 与离线样音，无需插件或外部地址',()=>{
  expect(inspectJs(labSource).calls.map(x=>x.name)).toEqual(['ctHumanTest']);
  expect(labSource).not.toContain('__LAB_');
  expect(labSource).toContain('数字人测试台');
  expect(labSource).toContain('ct-lab-camera');
  expect(labSource).toContain('custom-tools-human-test');
  expect(labSource).toContain('audio/mpeg');
  expect(labSource.length).toBeGreaterThan(60000);
});
function boot(rigEnabled=true){
  function Lab(){}
  Lab.attributes={add(){}};
  const rig={script:{has:k=>k==='ctHumanTest',ctHumanTest:{enabled:rigEnabled}}};
  const host={parent:{}},scripts=[];
  let start;
  const app={once:(event,fn)=>{if(event==='start')start=fn;},root:{
    findByTag:()=>[rig],findByName:()=>host,findComponents:()=>scripts
  }};
  const pc={createScript:()=>Lab,AppBase:{getApplication:()=>app}};
  new Function('pc','document',labSource)(pc,{});
  function actor(asset,ready=false,enabled=true){
    const script={enabled,has:k=>k==='sdsAssistant',sdsAssistant:{}};
    const model={name:'Model',script,parent:host,anim:{},model:{asset,model:ready?{morphInstances:[]}:null}};
    script.entity=model;scripts.push(script);
    return model;
  }
  const lab=Object.assign(new Lab(),{enabled:true,ready:false,waiting:0,elapsed:0,timer:0,frames:0,
    role:{name:'Guide'},ui:{notice:{}},note(text){this.ui.notice.textContent=text;}});
  return {actor,lab,start};
}
test('讲解循环测试只发送一次助手指令，按实际动作记录切换，不模拟推进',()=>{
  const {lab}=boot(),requests=[];
  Object.assign(lab,{states:['explain'],assistant:{playAnim:name=>requests.push(name)},
    layer:{},cancel(){this.trace=null;},stop(){this.cancel();this.layer.activeState='idle';}});
  Object.assign(lab.ui,{loopTest:{},loopCount:{},loopTrace:{}});
  lab.testExplainLoop();
  for(const name of ['explain','explain','explain3','explain2','explain','explain2']){
    lab.layer.activeState=name;lab.traceState();
  }
  expect(lab.ui.loopTrace.textContent).toBe('explain3 → explain2 → explain → explain2');
  expect(lab.ui.loopCount.textContent).toBe('切换 4 次');
  lab.testExplainLoop();expect(lab.layer.activeState).toBe('idle');
  expect(requests).toEqual(['explain']);
});
test('启动前只暂停未取得模型的数字人，空表情数组有效，模型迟到后只恢复一次',()=>{
  const {actor,lab,start}=boot(),late=actor(42),ready=actor(43,true),disabled=actor(44,false,false);
  start();expect(ready.script.enabled).toBe(true);expect(late.script.enabled).toBe(false);
  lab.model=late;lab.actors=[late,ready,disabled];lab.tick(11);
  expect(lab.ui.notice.textContent).toContain('#42');
  expect(lab.ui.notice.textContent).toContain('可切换');
  late.model.model={morphInstances:[]};lab.tick(.1);
  expect(late.script.enabled).toBe(true);
  late.script.enabled=false;lab.tick(.1);expect(late.script.enabled).toBe(false);
  disabled.model.model={morphInstances:[]};lab.model=disabled;lab.tick(.1);
  expect(disabled.script.enabled).toBe(false);
});
test('禁用测试台时不介入其他角色启动',()=>{
  const {actor,start}=boot(false),late=actor(42);
  start();expect(late.script.enabled).toBe(true);
});
test('未挂 Anim 和只用 Render 的助手不等待 Model 组件',()=>{
  const {actor,start}=boot(),other=actor(41),render=actor(42);
  delete other.anim;
  delete render.model;
  render.render={meshInstances:[]};
  start();
  expect(other.script.enabled).toBe(true);
  expect(render.script.enabled).toBe(true);
});
test('未选角色时建空场景，复用默认灯光和相机；重复构建不增加节点',async()=>{
  const f=fixture();
  expect(await f.build()).toMatchObject({id:2,hasRole:false});
  expect(f.scenes.map(s=>s.name)).toEqual(['Business','TestScene']);
  const first=f.nodes.size;await f.build();expect(f.nodes.size).toBe(first);
  expect(f.entities.list().filter(e=>e.get('components.camera'))).toHaveLength(1);
  expect(f.entities.list().filter(e=>e.get('components.light'))).toHaveLength(2);
  expect(f.entities.list().find(e=>e.get('name')==='TinyAppRoot').get('position')).toEqual([0,0,0]);
});
test('选中模板时等待父节点保存，置于 TinyAppRoot，重复构建复用',async()=>{
  const f=fixture();f.selection.set([f.assets.get(8)]);
  const result=await f.build(),actor=f.entities.get(result.instance);
  expect(result.hasRole).toBe(true);
  expect(f.entities.get(actor.get('parent')).get('name')).toBe('TinyAppRoot');
  expect((await f.build()).instance).toBe(result.instance);
  expect(f.log.filter(s=>s==='instantiate')).toHaveLength(1);
  f.selection.set([]);
  expect((await f.build()).hasRole).toBe(true);
});
test('选中实例子节点时只复制角色设置并重映射自身引用',async()=>{
  const f=fixture();
  const child=f.observer({...f.role('source-model'),parent:'role'});
  const source=f.observer({name:'Role',resource_id:'role',template_id:8,children:['source-model']});
  f.nodes.set('source-model',child);f.nodes.set('role',source);f.selection.set([child]);
  expect(selectionForLab(f.g).template).toBe(8);
  await f.build();
  const model=f.entities.list().find(e=>e.get('name')==='Model');
  const key='components.script.scripts.sdsLipSync.attributes.fallbackAudioPlayerEntity';
  expect(model.get(key)).toBe(model.get('resource_id'));
  expect(child.get(key)).toBe('source-model');
});
test('拒绝无权限、同名歧义和已有业务场景，不生成资源',async()=>{
  const f=fixture();f.readOnly();await expect(f.build()).rejects.toThrow('编辑权限');expect(f.log).toEqual([]);
  const g=fixture();
  g.scenes.push({name:'TestScene',id:2,uniqueId:'two'});
  g.nodes.set('custom',g.observer({name:'业务角色',parent:'r'}));
  await expect(g.build()).rejects.toThrow('非工具');expect(g.log).toEqual([]);
  g.scenes.push({name:'TestScene',id:3});await expect(g.build()).rejects.toThrow('多个');expect(g.log).toEqual([]);
});

test('重新构建保留已有音频列表',async()=>{
  const f=fixture();
  await f.build();
  const rig=f.entities.list().find(e=>e.get('tags')?.includes('custom-tools-human-test'));
  const path='components.script.scripts.ctHumanTest.attributes.audioSources';
  expect(rig.get(path)).toEqual([{name:'',url:'',asset:null}]);
  const saved=[{name:'开场',url:'https://example.org/welcome.mp3',asset:null},{asset:123}];
  rig.set(path,saved);
  await f.build();
  expect(rig.get(path)).toEqual(saved);
});

test('讲解列表按顺序显示直链和工程音频，本地关联可还原且不改配置',()=>{
  const script=function(){};
  script.attributes={add(){}};
  const pc={createScript:()=>script};
  const Option=class{constructor(text){this.text=text;}};
  new Function('pc','document','location','Option',labSource)(pc,{},new URL('https://example.org/'),Option);
  const lab=new script();
  const voice={options:[],replaceChildren(){this.options=[];},add(option){this.options.push(option);}};
  const ui=lab.ui={voice,voiceInfo:{},file:{},linkFile:{},chooseFile:{},linkVoice:{},removeVoice:{}};
  const sources=lab.audioSources=[{}, {url:'file:///demo.wav'}, {name:'展厅',url:'https://example.org/a?key=1'},
    {asset:{name:'原声',getFileUrl:()=>'/test.wav'}}];
  lab.setupVoices();
  expect(voice.selectedIndex).toBe(1);
  expect(lab.voices.map(v=>v.kind)).toEqual(['网址','网址','工程','内置']);
  expect(lab.voices[1].address).toBe(sources[2].url);
  expect(lab.voices[2].address).toBe('https://example.org/test.wav');
  ui.linkFile.files=[{name:'甲.mp3',size:50}];ui.linkFile.onchange();
  ui.file.files=[{name:'乙.wav',size:20},{name:'丙.wav',size:30}];ui.file.onchange();
  expect(voice.options).toHaveLength(6);
  expect(voice.selectedIndex).toBe(4);
  voice.selectedIndex=1;voice.onchange();
  expect(ui.voiceInfo.textContent).toContain('甲.mp3');
  ui.removeVoice.onclick();
  expect(ui.voiceInfo.textContent).toBe('example.org');
  expect(sources[2]).toEqual({name:'展厅',url:'https://example.org/a?key=1'});
});
