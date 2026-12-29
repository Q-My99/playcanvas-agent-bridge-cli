import {encodeGlb} from '../../plugins/custom-tools/src/jaw.js';

// Interleaved base normals, sparse positions, both dense and sparse deltas.
export function morphGlb({count=256,move=4,change=count,normal=[1,0,0],edit=()=>{}}={}) {
  const parts=[],bufferViews=[],accessors=[];
  let offset=0;
  function buffer(array,byteStride){
    const bytes=new Uint8Array(array.buffer);
    parts.push(bytes);
    const id=bufferViews.push({buffer:0,byteOffset:offset,byteLength:bytes.length,byteStride})-1;
    offset+=bytes.length;
    return id;
  }
  const vec=attrs=>accessors.push({componentType:5126,type:'VEC3',count,...attrs})-1;
  const data=new Float32Array(count*6),deltas=new Float32Array(count*3),local=new Float32Array(count*3);
  for(let i=0;i<count;i++){
    data[6*i]=i;data[6*i+4]=1;
    if(i<change)deltas.set(normal,3*i);
    if(i<move)local[3*i]=1;
  }
  const shared=buffer(data,24);
  const attributes={POSITION:vec({bufferView:shared}),NORMAL:vec({bufferView:shared,byteOffset:12})};
  const sparse=(n,values)=>({count:n,
    indices:{bufferView:buffer(Uint32Array.from({length:n},(_,i)=>i)),componentType:5125},
    values:{bufferView:buffer(values)}});
  const position=vec(move?{sparse:sparse(move,local.slice(0,3*move))}:{bufferView:buffer(local)});
  const dense=vec({bufferView:buffer(deltas)}),sparseNormal=vec({sparse:sparse(count,deltas)});
  const targets=[dense,sparseNormal,dense,vec({bufferView:buffer(local)}),dense]
    .map(NORMAL=>({POSITION:position,NORMAL}));
  const names=['jawOpen','eyeBlinkLeft','eyeBlinkRight','smile','cloth'];
  const mesh={extras:{targetNames:names},weights:[0,.1,.2,.3,.4],primitives:[{attributes,targets,material:0}]};
  const gltf={asset:{version:'2.0'},buffers:[{}],bufferViews,accessors,
    meshes:[mesh],nodes:[{mesh:0,name:'body',skin:0}],materials:[{name:'skin'}]};
  edit(gltf,mesh,mesh.primitives[0]);
  return encodeGlb(gltf,parts);
}
