import {readGlb,encodeGlb} from './jaw.js';

const facial=new Set(['eyeBlinkLeft','eyeBlinkRight','jawOpen']);
const cosine=Math.cos(Math.PI/18);
const integer=n=>Number.isSafeInteger(n) && n>=0;

// Read float VEC3 accessors from both interleaved vertex buffers and sparse
// morphs. A sparse accessor without a base view starts with all zeros.
function vectors(d,bin,index,count) {
  const a=d.accessors?.[index];
  if(!integer(index) || a?.type!=='VEC3' || a.componentType!==5126 || a.normalized || a.count!==count)
    throw Error('缺少 FLOAT VEC3 数据或顶点数量不一致');
  function view(ref,n,Type,width,interleaved=false) {
    const v=d.bufferViews?.[ref?.bufferView],offset=ref?.byteOffset??0,start=v?.byteOffset??0;
    const size=Type.BYTES_PER_ELEMENT,bytes=size*width,stride=v?.byteStride??bytes;
    if(!integer(ref?.bufferView) || v?.buffer!==0 || v.extensions?.EXT_meshopt_compression ||
        !integer(start) || !integer(offset) || !integer(v.byteLength) || !integer(stride) ||
        stride<bytes || stride%size || (!interleaved && stride!==bytes) || (start+offset)%size ||
        offset+(n-1)*stride+bytes>v.byteLength || start+v.byteLength>d.buffers[0].byteLength)
      throw Error('数据压缩或缓冲区布局不受支持');
    const step=stride/size;
    return {values:new Type(bin.buffer,bin.byteOffset+start+offset,(n-1)*step+width),step};
  }
  const base=a.bufferView!=null?view(a,count,Float32Array,3,true):null;
  if(!a.sparse && base?.step===3)return base.values;
  if(!base && !a.sparse)throw Error('缺少顶点数据');
  const out=new Float32Array(count*3);
  if(base)for(let i=0;i<count;i++){
    const j=i*base.step;
    out[3*i]=base.values[j];out[3*i+1]=base.values[j+1];out[3*i+2]=base.values[j+2];
  }
  if(a.sparse){
    const {indices,values,count:n}=a.sparse;
    const Type=({5121:Uint8Array,5123:Uint16Array,5125:Uint32Array})[indices?.componentType];
    if(!integer(n) || !n || n>count || !Type)throw Error('稀疏索引格式不受支持');
    const ids=view(indices,n,Type,1).values,delta=view(values,n,Float32Array,3).values;
    for(let i=0;i<n;i++){
      const dest=ids[i];
      if(dest>=count || (i && dest<=ids[i-1]))throw Error('稀疏索引越界或未递增');
      out[3*dest]=delta[3*i];out[3*dest+1]=delta[3*i+1];out[3*dest+2]=delta[3*i+2];
    }
  }
  return out;
}

function measure(base,positions,normals) {
  let moved=0,affected=0;
  for(let i=0;i<base.length;i+=3){
    const x=base[i],y=base[i+1],z=base[i+2],len=Math.hypot(x,y,z);
    const u=x+normals[i],v=y+normals[i+1],w=z+normals[i+2],end=Math.hypot(u,v,w);
    const displacement=Math.hypot(positions[i],positions[i+1],positions[i+2]);
    if(!Number.isFinite(len+end+displacement))throw Error('表情或法线含非有限数值');
    if(displacement>1e-6){moved++;continue;}
    // A nearby vertex can legitimately change its shading without moving.
    // Require a large rotation AND a non-unit reconstructed target normal.
    if(Math.abs(len-1)<.03 && Math.abs(end-1)>.03 && x*u+y*v+z*w<cosine*len*end)affected++;
  }
  return {moved,affected};
}

function inspect(d,bin) {
  const issues=[],skipped=[];
  let checked=0;
  if(!Array.isArray(d.meshes) || !d.meshes.length || !integer(d.buffers[0].byteLength))
    throw Error('GLB 缺少网格或有效缓冲区');
  d.meshes.forEach((mesh,mi)=>{
    const names=mesh.extras?.targetNames;
    mesh.primitives.forEach((part,pi)=>{
      if(!part.targets?.some(t=>t.NORMAL!=null))return;
      const label='网格 '+(mi+1)+' / 子网格 '+(pi+1)+' · ';
      if(!Array.isArray(names) || names.length!==part.targets.length || new Set(names).size!==names.length){
        skipped.push(label+'缺少表情名称或名称与通道不对应');return;
      }
      let base;
      const vertices=d.accessors?.[part.attributes?.POSITION]?.count;
      names.forEach((name,index)=>{
        const t=part.targets[index];
        if(!facial.has(name) || t.NORMAL==null)return;
        try{
          if(part.extensions?.KHR_draco_mesh_compression || !integer(vertices) || vertices<128 || vertices>2000000)
            throw Error('仅检查未压缩的 128 至 200 万顶点网格');
          base??=vectors(d,bin,part.attributes.NORMAL,vertices);
          const stats=measure(base,vectors(d,bin,t.POSITION,vertices),vectors(d,bin,t.NORMAL,vertices));
          checked++;
          if(stats.moved && stats.affected>=vertices*.6)
            issues.push({mesh:mi,primitive:pi,index,name,vertices,...stats});
        }catch(e){skipped.push(label+name+' · '+e.message);}
      });
    });
  });
  return {issues,checked,skipped};
}

export function inspectMorphNormals(input) {
  const {data,bin}=readGlb(input);
  return inspect(data,bin);
}

export function repairMorphNormals(input) {
  const {data,bin}=readGlb(input),{issues}=inspect(data,bin);
  if(!issues.length)return input;
  // Accessors and buffer views can be shared. Unlink only the flagged target
  // attribute, preserving the binary bytes, weights, target order and clips.
  for(const {mesh,primitive,index} of issues)
    delete data.meshes[mesh].primitives[primitive].targets[index].NORMAL;
  return encodeGlb(data,[bin]);
}
