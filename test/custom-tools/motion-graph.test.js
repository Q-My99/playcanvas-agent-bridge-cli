import {test,expect} from 'bun:test';
import {graph,mapping,resolveRows} from '../../plugins/custom-tools/src/core.js';
import {completePairs} from '../../plugins/custom-tools/src/transitions.js';
import {variantAttributes} from '../../plugins/custom-tools/src/variants.js';
import {readMotionGraph,patchMotionGraph} from '../../plugins/custom-tools/src/motion-graph.js';

const bind=rows=>Object.fromEntries(rows.map(r=>['Base:'+r.key,{asset:r.id}]));
const row=(s,key)=>s.rows.find(r=>r.key===key);
const pair=(s,from,to)=>s.pairs.find(p=>p.from===from&&p.to===to);
const edge=(data,from,to,exit=0)=>Object.values(data.transitions).find(e=>
  data.states[e.from].name===from && data.states[e.to].name===to && e.exitTime===exit);
function setup(){
  const rows=resolveRows(mapping(['idle','walk','run','talk'].map((name,i)=>({id:21+i,name}))));
  rows.push({key:'bixin',loop:true,id:50,custom:true},{key:'huishou',loop:true,id:51,custom:true});
  const s={rows,blend:.25};
  const data=graph(rows,s.blend,completePairs(s)),bindings=bind(rows),attrs=variantAttributes(s);
  const initial=readMotionGraph(data,bindings,attrs);
  return {data,bindings,attrs,initial,edited:structuredClone(initial)};
}

test('还原八个动作和三十条方向，保留自定义名、真实动画绑定和原始布局',()=>{
  const {data,initial,edited}=setup();
  expect(initial.blend).toBe(.25);
  expect(initial.rows.map(r=>r.key)).toEqual(['start','idle','walk','run','explain','stop','bixin','huishou']);
  expect(initial.rows.filter(r=>r.fallback).map(r=>r.key)).toEqual(['start','stop']);
  expect(row(initial,'bixin')).toMatchObject({id:50,custom:true,loop:true,speed:1});
  expect(initial.pairs).toHaveLength(30);
  expect(initial.pairs.every(p=>p.automatic && p.time===.25)).toBe(true);
  data.states[9].posX=-98;
  data.transitions[4].transitionOffset=.33;
  data.layers[0].extra={field:[1,2]};
  const saved=structuredClone(data);
  row(edited,'bixin').id=123;
  const out=patchMotionGraph(data,initial,edited);
  expect(out).toEqual(saved);
  expect(out).not.toBe(data);
  out.states[9].posX=20;
  expect(data).toEqual(saved);
});

test('读取旧图的变体、独立入场和异值方向，改默认时间不覆盖固定过渡',()=>{
  const {initial:s}=setup();
  s.rows.push({key:'walk_2',group:'walk',loop:true,id:75});
  row(s,'start').blend=.52;
  row(s,'run').blend=0;
  Object.assign(pair(s,'walk','idle'),{automatic:false,exact:true,time:.45});
  const data=graph(s.rows,s.blend,s.pairs);
  const loaded=readMotionGraph(data,bind(s.rows),variantAttributes(s));
  expect(row(loaded,'start').blend).toBe(.52);
  expect(row(loaded,'walk_2').group).toBe('walk');
  expect(row(loaded,'run').blend).toBe(0);
  expect(pair(loaded,'walk','idle')).toMatchObject({time:.45,exact:true});
  const out=patchMotionGraph(data,loaded,{...loaded,blend:.18});
  expect(edge(out,'ANY','walk_2').time).toBe(.18);
  expect(edge(out,'ANY','run').time).toBe(0);
  expect(edge(out,'idle','walk').time).toBe(.18);
  expect(edge(out,'walk','idle').time).toBe(.45);
  expect(edge(out,'start','idle',1).time).toBe(.18);
  expect(edge(data,'idle','walk').time).toBe(.25);
});

test('同值手动项从已核对的时间记录还原，二次更改默认过渡时仍保持固定',()=>{
  const {data,bindings,attrs}=setup();
  const timing={blend:.25,rows:['start','walk'],pairs:['idle>walk']};
  const s=readMotionGraph(data,bindings,attrs,timing);
  expect(row(s,'start').blend).toBe(.25);
  expect(row(s,'walk').blend).toBe(.25);
  expect(pair(s,'idle','walk').exact).toBe(true);
  const out=patchMotionGraph(data,s,{...s,blend:.1});
  expect(edge(out,'ANY','walk').time).toBe(.25);
  expect(edge(out,'idle','walk').time).toBe(.25);
  expect(edge(out,'walk','idle').time).toBe(.1);
  expect(edge(out,'ANY','idle').time).toBe(.1);
  const overridden=readMotionGraph(data,bindings,attrs,{blend:0,rows:[],pairs:[]});
  expect(overridden.blend).toBe(0);
  expect(pair(overridden,'idle','walk').time).toBe(.25);
  expect(row(overridden,'run').blend).toBe(.25);
  expect(patchMotionGraph(data,overridden,overridden)).toEqual(data);
});

test('手动切换一条方向和移除反向过渡，自动回待机单独保留，重新开启循环只移除自动边',()=>{
  const {data,initial,edited}=setup();
  row(edited,'bixin').loop=false;
  row(edited,'bixin').speed=1.25;
  pair(edited,'bixin','idle').time=0;
  edited.pairs.splice(edited.pairs.indexOf(pair(edited,'idle','bixin')),1);
  const out=patchMotionGraph(data,initial,edited);
  expect(out.states[9]).toMatchObject({loop:false,speed:1.25});
  expect(edge(out,'bixin','idle').time).toBe(0);
  expect(edge(out,'bixin','idle',1).time).toBe(0);
  expect(edge(out,'idle','bixin')).toBeUndefined();
  expect(out.layers[0].transitions.every(id=>!!out.transitions[id])).toBe(true);
  const again=readMotionGraph(out,bind(edited.rows));
  expect(again.pairs).toHaveLength(29);
  const changed=structuredClone(again);
  row(changed,'bixin').loop=true;
  const final=patchMotionGraph(out,again,changed);
  expect(edge(final,'bixin','idle',1)).toBeUndefined();
  expect(edge(final,'bixin','idle').time).toBe(0);
});

test('新增自定义动作和指向入场的方向，保留稀疏旧编号并补充必要的参数与边',()=>{
  const {data,initial,edited}=setup();
  data.transitions[160]=data.transitions[3];delete data.transitions[3];
  data.layers[0].transitions[3]=160;
  delete data.transitions[160].time;
  Object.assign(row(initial,'walk'),{blend:0});
  Object.assign(row(edited,'walk'),{blend:0});
  edited.rows.push({key:'举手',loop:false,id:90,custom:true});
  edited.pairs.push({from:'举手',to:'start',time:.42},{from:'idle',to:'举手',time:.1});
  const out=patchMotionGraph(data,initial,edited);
  expect(out.transitions[160]).toEqual(data.transitions[160]);
  expect(Object.values(out.parameters).filter(p=>p.name==='start'||p.name==='举手').length).toBe(2);
  expect(edge(out,'ANY','start').conditions[0].parameterName).toBe('start');
  expect(edge(out,'ANY','举手').time).toBe(.25);
  expect(edge(out,'举手','start').time).toBe(.42);
  expect(edge(out,'举手','idle',1).time).toBe(.25);
  const reload=readMotionGraph(out,bind(edited.rows));
  expect(row(reload,'举手')).toMatchObject({key:'举手',id:90,loop:false,speed:1});
  expect(row(reload,'start').fallback).toBeFalsy();
  expect(patchMotionGraph(out,reload,reload)).toEqual(out);
});

test('只改切入秒数时保留美术自定义的退出时间，保留非标准中断来源',()=>{
  const {data,initial,edited}=setup();
  edge(data,'start','idle',1).time=.89;
  edge(data,'ANY','idle').interruptionSource='PREV_STATE';
  row(edited,'idle').blend=0;
  const out=patchMotionGraph(data,initial,edited);
  expect(edge(out,'start','idle',1).time).toBe(.89);
  expect(edge(out,'ANY','idle')).toMatchObject({time:0,interruptionSource:'PREV_STATE'});
});

test('拒绝多层、重名、未知过渡、重复方向、失效绑定和脚本分组，保护原始图',()=>{
  for(const change of [
    ({data})=>data.layers[1]={name:'Face'},
    ({data})=>data.states[8].name='bixin',
    ({data})=>data.transitions[3].conditions[0].predicate='NOT_EQUAL_TO',
    ({data})=>data.layers[0].transitions.push(10),
    ({bindings})=>delete bindings['Base:walk'],
    ({attrs})=>attrs.rulesV1='bad json',
    ({attrs})=>attrs.rulesV1=JSON.stringify({groups:{walk:['walk','missing']}})
  ]){
    const f=setup();change(f);
    expect(()=>readMotionGraph(f.data,f.bindings,f.attrs)).toThrow();
  }
  for(const change of [
    s=>s.rows.pop(),s=>s.rows.push({...s.rows[0]}),s=>s.rows[0].speed=0,s=>s.rows[0].loop='false',
    s=>s.blend=-.3,s=>s.rows[0].blend=Infinity,s=>s.pairs[0].time=NaN,
    s=>s.pairs[0].from='missing',s=>s.pairs.push(s.pairs[0])
  ]){
    const {data,initial,edited}=setup(),saved=structuredClone(data);
    change(edited);
    expect(()=>patchMotionGraph(data,initial,edited)).toThrow();
    expect(data).toEqual(saved);
  }
});
