import {analyzeTrack} from './mouth.js';
import {morphLayout} from './jaw.js';
import {loadTrack} from './clips.js';

export const workflows={voice:'A 语音驱动',art:'B 美术动画'};
const mouthNode=/jaw|mouth|lips?|嘴|口型/i;
const facial=/mouth|face|viseme|lipframe|嘴|表情|口型|脸/i;
const otherScripts=(e)=>Object.keys(e.components?.script?.scripts||{}).filter(n=>
  !['sdsAudioPlayer','sdsAssistant','sdsLipSync','ctMouthDriver','blinkEyes','ctExplainOnSpeech','ctAnimVariants'].includes(n));

export function canExplain(s) {
  const talk=s.rows?.find(r=>r.key==='explain'),idle=s.rows?.find(r=>r.key==='idle');
  return !!(s.workflow==='art' && idle?.id && talk?.id && !talk.fallback && talk.id!==idle.id);
}

function changes(data) {
  const values=data?.data;
  if (!values?.length) return false;
  const n=data.components||1;
  for (let i=n;i<values.length;i++) if (Math.abs(values[i]-values[i%n])>0.00001) return true;
  return false;
}

// A material or script name alone is a lead, not proof of a working mouth.
function animationEvidence(track) {
  const signals=new Set();
  for (const c of track.curves||[]) for(const p of c.paths||[]) {
    const node=p.entityPath?.at(-1)||'',field=p.propertyPath?.join('.')||'';
    if (!facial.test(node) && !mouthNode.test(node) && !facial.test(field)) continue;
    if (!changes(track.outputs[c.output])) continue;
    if (/material|texture|uv|offset|frame|sprite/i.test(field)) signals.add('贴图或 UV 动画');
    else if (mouthNode.test(node) && /local(Rotation|Position|Scale)/.test(field))
      signals.add('嘴部节点 '+node);
  }
  return [...signals];
}

export function templateSources(assets,modelId) {
  const result=[];
  for (const a of assets.list()) {
    if (a.get('type')!=='template') continue;
    const entities=Object.values(a.get('data.entities')||{});
    const roots=entities.filter(e=>!e.parent);
    const models=entities.filter(e=>e.components?.model?.asset===modelId);
    if (roots.length!==1||models.length!==1||models[0].parent!==roots[0].resource_id) continue;
    const scripts=[...new Set(entities.flatMap(otherScripts))];
    const mapping=models[0].components.model.mapping||{};
    if (!scripts.length && !Object.keys(mapping).length && entities.length===2) continue;
    result.push({id:Number(a.get('id')),name:a.get('name'),scripts});
  }
  return result;
}

export async function inspectWorkflow(runtime,assets,s,rows,signal) {
  const model=runtime.assets.get(s.modelId)?.resource;
  if (!model) throw Error('主模型尚未加载，请重新检测');
  const layout=morphLayout(model), jaw=s.shapes.names.includes('jawOpen');
  if (jaw && ![...layout.values()].some(x=>x.includes('jawOpen'))) throw Error('无法核对 jawOpen 所在网格');
  const analysis={}, keyed=[],signals=new Set();
  const ids=[...new Set(rows.map(r=>r.id).filter(Boolean))].sort((a,b)=>a-b);
  for (const id of ids) {
    const track=await loadTrack(runtime.assets,id,signal);
    let info={kind:'missing',duration:track.duration};
    // An interpolation that cannot be resampled must still be usable by the
    // original animator. Do not silently route an unknown curve to voice.
    if (jaw) {
      try {info=analyzeTrack(track,layout,s.hz||20);}
      catch(e) {info={kind:'unknown',duration:track.duration,issue:e.message};}
    }
    info.signals=animationEvidence(track);
    analysis[id]=info;
    if (info.kind==='animated') keyed.push(id);
    for (const v of info.signals) signals.add(v);
  }
  const materials=[];
  for(const m of assets.get(s.modelId)?.get('data.mapping')||[]) {
    const name=m?.material && assets.get(m.material)?.get('name');
    if (name && facial.test(name)) materials.push(name);
  }
  const templates=templateSources(assets,s.modelId);
  const issues=Object.values(analysis).filter(x=>x.issue).map(x=>x.issue);
  const motion=!!(keyed.length||signals.size||issues.length);
  const both=jaw && (motion || templates.some(t=>t.scripts.some(n=>facial.test(n))));
  const stamp=JSON.stringify([s.modelId,jaw,keyed,[...signals],templates,issues,
    [s.modelId,...ids].map(id=>[id,assets.get(id)?.get('file.hash')])]);
  return {jaw,keyed,analysis,signals:[...signals],materials:[...new Set(materials)],templates,
    motion,issues,both,automatic:both?'':jaw?'voice':'art',stamp};
}

export function chooseWorkflow(s,route,explicit=false) {
  const info=s.evidence;
  if (route==='voice' && !info?.jaw)throw Error('当前模型没有 jawOpen，无法使用语音驱动');
  s.workflow=route;
  s.autoExplain=canExplain(s);
  s.chosen=explicit;
  s.artChecked=false;
  s.sourceId=0;s.sourceStamp=null;
  s.lip=route==='voice';s.blink=route==='voice';
  s.mouthDriveMode=route==='voice'?'standard':route==='art'&&info?.jaw?'animation':'passthrough';
  s.repair=route==='voice';
  for(const row of s.rows)delete row.mode;
}

export function needsReview(s) {
  return s.workflow==='art' && (!s.evidence?.keyed.length || !!s.evidence?.issues?.length);
}

export function workflowErrors(s) {
  if (s.workflow===undefined)return [];
  const e=s.evidence, errors=[];
  if (!e || !s.shapes)return ['请等待模型和动画识别完成'];
  if (!workflows[s.workflow] || (e.both && !s.chosen)) return ['同时支持语音驱动和美术动画，请选择一次输出流程'];
  if (s.workflow==='voice' && (!e.jaw||!s.shapes.names.includes('jawOpen')||
      !['standard','hybrid','code','legacy'].includes(s.mouthDriveMode)||!s.lip))errors.push('语音驱动要求有效的 jawOpen 和驱动脚本');
  if (s.workflow==='voice' && e.issues?.length)errors.push('无法核实嘴部曲线，请检查动画或选择 B 保留原始表现');
  if (s.workflow==='art') {
    if(s.autoExplain && !canExplain(s))errors.push('自动讲解需要绑定独立的 explain / talk 动画');
    if (needsReview(s)&&!s.artChecked)errors.push('请确认已有动画、贴图脚本或静态面部的输出效果');
    if (s.repair||s.lip||s.blink||s.mouthDriveMode!==(e.jaw?'animation':'passthrough')||
        s.rows.some(r=>r.mode && r.mode!=='animation')) errors.push('美术流程仅保留原动画，请重新选择流程');
    if(s.sourceId && !e.templates.some(t=>t.id===s.sourceId))errors.push('来源模板已变更，请重新检测');
  }
  return errors;
}
