import {expect,test} from 'bun:test';
import {tunedMouth} from '../../plugins/custom-tools/src/tune-mouth.js';

const initial=[{key:'idle',id:1,loop:true},{key:'explain',id:2,loop:true}];
const add=[...initial,{key:'wave',id:3,loop:false}];
const lip={model:{asset:9},script:{scripts:{sdsLipSync:{attributes:{morphName:'jawOpen'}}}}};
function fixture() {
  const profile={version:1,hz:15,mouthScale:1.2,release:.15,compensate:true,spectrum:false,extra:'keep',
    states:[{name:'explain',mode:'animation',curve:-1,kind:'animated',loop:true,tag:7},
      {name:'idle',mode:'hybrid',curve:0,kind:'missing',loop:true}],curves:[{duration:1,bytes:'AQI=',label:'口型'}]};
  const attrs={mouthDriveMode:'hybrid',profileV1:JSON.stringify(profile)};
  const components={model:{asset:9},script:{scripts:{ctMouthDriver:{attributes:attrs}}}};
  const loaded=[],target={node:{name:'head'},morphInstance:{morph:{targets:[{name:'jawOpen'}]}}};
  const assets={get(id){
    loaded.push(id);
    if(id===9)return {type:'model',resource:{meshInstances:[target]}};
    if(id===10)return {type:'render',resource:{meshes:[]}};
    const prop=id===2?'weight.0':id===3?'weight.name.jawOpen':'localPosition';
    return {type:'animation',resource:{duration:1,inputs:[{data:[0,1]}],outputs:[{data:[0,id===2?.5:1]}],
      curves:[{input:0,output:0,interpolation:1,paths:[{entityPath:['head'],propertyPath:[prop]}]}]}};
  }};
  return {runtime:{assets},loaded,components,profile,attrs};
}

test('过渡、速度、纯美术绑定不读取资源，循环只更新对应状态',async()=>{
  const {runtime,loaded,components,profile,attrs}=fixture();
  expect(await tunedMouth(runtime,components,initial,initial.map(r=>({...r,speed:.8,blend:.4})))).toBeUndefined();
  expect(await tunedMouth(runtime,{model:{asset:9}},initial,add)).toBeUndefined();
  const loop=initial.map(r=>({...r,loop:r.key!=='explain'}));
  expect(await tunedMouth(runtime,lip,initial,loop)).toBeUndefined();
  const result=await tunedMouth(runtime,components,initial,loop);
  expect(JSON.parse(attrs.profileV1)).toEqual(profile);
  profile.states[0].loop=false;
  expect(JSON.parse(result)).toEqual(profile);
  expect(loaded).toEqual([]);
});

test('换绑讲解并新增动作按原 Hz 重算混合曲线，保留每个状态的模式及扩展字段',async()=>{
  const {runtime,loaded,components}=fixture();
  const rows=add.map(r=>({...r,id:r.key==='explain'?3:r.id}));
  const out=JSON.parse(await tunedMouth(runtime,components,initial,rows));
  expect(loaded).toEqual([9,1,3]);
  expect(out.extra).toBe('keep');expect(out.mouthScale).toBe(1.2);
  expect(out.states.map(s=>[s.name,s.mode,s.curve])).toEqual([
    ['idle','hybrid',0],['explain','animation',-1],['wave','hybrid',0]]);
  expect(out.states[1].tag).toBe(7);
  expect(out.curves).toHaveLength(1);
  expect(out.curves[0].label).toBe('口型');
  expect(atob(out.curves[0].bytes)).toHaveLength(16);
  expect(atob(out.curves[0].bytes).charCodeAt(15)).toBe(255);
});

test('sdsLipSync 只核对本次换绑和新增，命名与序号口型均提示无冲突副本',async()=>{
  for(const id of [2,3,4]){
    const {runtime,loaded}=fixture();
    const result=tunedMouth(runtime,lip,initial,[...initial,{key:'wave',id,loop:true}]);
    if(id===4)expect(await result).toBeUndefined();
    else await expect(result).rejects.toThrow(/jawOpen.*CTJawFree/);
    expect(loaded).toEqual([9,id]);
  }
  const render={...lip,model:null,render:{asset:10}};
  await expect(tunedMouth(fixture().runtime,render,initial,add)).rejects.toThrow('jawOpen');
  await expect(tunedMouth(fixture().runtime,render,initial,[...initial,{key:'wave',id:2}])).rejects.toThrow('表情序号');
});

test('修复未绑定状态时补齐口型，已有绑定的口型缺失仍须明确拒绝',async()=>{
  const {runtime,components}=fixture();
  const unbound=[...initial,{key:'wave',id:0,loop:false}];
  const result=JSON.parse(await tunedMouth(runtime,components,unbound,add));
  expect(result.states.map(s=>s.name)).toEqual(['idle','explain','wave']);
  expect(result.states[1].mode).toBe('animation');
  expect(result.states[2].mode).toBe('hybrid');
  await expect(tunedMouth(runtime,components,[...initial,{key:'wave',id:4,loop:false}],add)).rejects.toThrow('口型');
});
test('旧配置无法确定、状态重名或取消时中止，避免覆盖手工数据',async()=>{
  for(const invalid of ['broken',{version:2},{hz:11},{states:[{name:'idle'},{name:'idle'}]}]){
    const {runtime,loaded,components,profile,attrs}=fixture();
    attrs.profileV1=typeof invalid==='string'?invalid:JSON.stringify({...profile,...invalid});
    await expect(tunedMouth(runtime,components,initial,add)).rejects.toThrow('口型');
    expect(loaded).toEqual([]);
  }
  const {runtime,loaded,components}=fixture();
  await expect(tunedMouth(runtime,components,initial,add,AbortSignal.abort())).rejects.toThrow('取消');
  expect(loaded).toEqual([]);
});
