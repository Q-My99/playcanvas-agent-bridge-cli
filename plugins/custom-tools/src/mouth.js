import {morphLayout} from './jaw.js';

export const MODES={hybrid:'混合驱动',code:'纯代码',animation:'纯动画'};
export const RATES=[15,20,30];
export const DRIVER='ctMouthDriver';
export const KIND={missing:'无嘴部轨道',closed:'恒定闭嘴',fixed:'恒定非零',animated:'有效开合',unknown:'待复核'};
export const modeOf=(s,row)=>row.mode||s.mouthDriveMode;
export const advanced=s=>Object.hasOwn(MODES,s.mouthDriveMode);

function sample(times,values,t,step) {
  if (t<=times[0]) return values[0];
  if (t>=times[times.length-1]) return values[values.length-1];
  let a=0,b=times.length-1;
  while (b-a>1) {
    const k=(a+b)>>1;
    if (times[k]<=t) a=k; else b=k;
  }
  return step?values[a]:values[a]+(values[b]-values[a])*(t-times[a])/(times[b]-times[a]);
}

// Use the engine's resolved animation paths. Only jawOpen enters the profile.
export function analyzeTrack(track,layout,hz=20) {
  if (!RATES.includes(hz)) throw Error('不支持的口型采样率');
  if (!track?.curves) throw Error('无法读取动画曲线');
  const duration=Number(track.duration);
  let found=null;
  for (const c of track.curves) for (const p of c.paths) {
    const property=p.propertyPath?.[0], node=p.entityPath?.at(-1);
    if (!property?.startsWith('weight.')) continue;
    const names=layout.get(node);
    if (!names && layout.size) throw Error('无法核对表情网格 '+node);
    const name=property.startsWith('weight.name.')?property.slice(12):names?.[Number(property.slice(7))];
    if (name!=='jawOpen') continue;
    const times=track.inputs[c.input]?.data, data=track.outputs[c.output]?.data;
    if (!times?.length || !data || data.length!==times.length || ![0,1].includes(c.interpolation) ||
        !Number.isFinite(duration) || duration<0 || duration>3600)
      throw Error('口型曲线需使用 STEP 或 LINEAR 插值');
    let low=Infinity,high=-Infinity;
    for (let i=0;i<data.length;i++) {
      if (!Number.isFinite(data[i]) || !Number.isFinite(times[i]) || (i && times[i]<=times[i-1]))
        throw Error('口型关键帧时间或权重无效');
      low=Math.min(low,data[i]);high=Math.max(high,data[i]);
    }
    const kind=high-low>0.001?'animated':Math.max(Math.abs(low),Math.abs(high))<0.001?'closed':'fixed';
    const entry={kind,duration,low,high};
    if (kind==='animated' && duration>0) {
      // Durations exported as float32 can exceed an exact interval by a few ulps.
      const intervals=Math.max(1,Math.ceil(duration*hz-0.0001));
      const bytes=new Uint8Array(intervals+1);
      for (let i=0;i<=intervals;i++) {
        const v=sample(times,data,duration*i/intervals,c.interpolation===0);
        bytes[i]=Math.round(Math.min(1,Math.max(0,v))*255);
      }
      let binary='';
      for(let i=0;i<bytes.length;i+=8192) binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
      entry.curve={duration,bytes:btoa(binary)};
      entry.count=bytes.length;
    }
    if (found?.curve && entry.curve && found.curve.bytes!==entry.curve.bytes)
      throw Error('多个网格的 jawOpen 曲线不一致，请统一后导出');
    if (!found || entry.curve || (found.kind==='closed' && kind==='fixed')) found=entry;
  }
  return found||{kind:'missing',duration};
}

export async function analyzeClips(runtime,modelId,ids,hz,signal,loadTrack) {
  const model=runtime.assets.get(modelId)?.resource;
  if (!model) throw Error('请先加载主模型');
  const layout=morphLayout(model),result={};
  if (!layout.size && model.morphInstances?.length) throw Error('无法检查模型网格');
  for (const id of new Set(ids)) {
    const t=await loadTrack(runtime.assets,id,signal);
    result[id]=analyzeTrack(t,layout,hz);
  }
  return result;
}

export function sourceFor(rows,analysis) {
  const options=rows.filter(r=>analysis[r.id]?.curve);
  return options.find(r=>r.key==='explain') || options.find(r=>r.group==='explain'||/^explain_?\d+$/.test(r.key)) || options[0];
}

export function mouthConfig(s,rows,analysis) {
  if (!advanced(s)) throw Error('未选择驱动模式');
  const {hz,mouthScale,release,compensate,spectrum}=s;
  if (!RATES.includes(hz)||!Number.isFinite(mouthScale)||mouthScale<0||mouthScale>4||
    !Number.isFinite(release)||release<0||release>2) throw Error('请检查采样率、开合倍率和收嘴时间');
  const source=sourceFor(rows,analysis);
  const states=[],curves=[],indices=new Map();
  for (const row of rows) {
    const mode=modeOf(s,row);
    const a=analysis[row.id];
    if (!Object.hasOwn(MODES,mode) || !a) throw Error('请重新分析动作 '+row.key);
    let curve=-1;
    if(mode==='hybrid') {
      const selected=a.curve||analysis[source?.id]?.curve;
      if (selected) {
        const key=selected.duration+'|'+selected.bytes;
        if (!indices.has(key)) {indices.set(key,curves.length);curves.push(selected);}
        curve=indices.get(key);
      } else if (!compensate) throw Error('没有有效的美术口型，请绑定 talk 或启用代码补偿');
    }
    states.push({name:row.key,mode,curve,kind:a.kind,loop:row.loop});
  }
  return {mouthDriveMode:s.mouthDriveMode,profileV1:JSON.stringify({
    version:1,hz,mouthScale,release,compensate:!!compensate,spectrum:!!spectrum,states,curves
  })};
}
