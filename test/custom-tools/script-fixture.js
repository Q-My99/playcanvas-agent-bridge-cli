export function coreScripts(){
  const numbers=keys=>Object.fromEntries(keys.split(' ').map(k=>[k,{type:'number'}]));
  return {
    sdsAudioPlayer:{attributes:{slots:{type:'json',array:true}}},
    sdsAssistant:{attributes:numbers('walkSpeed runSpeed defaultMouthSpeed blendShapeScale')},
    sdsLipSync:{attributes:{...numbers('smoothFactor gain mouthSpeed'),slotName:{type:'string'},morphName:{type:'string'},
      debug:{type:'boolean'},useSimpleCycle:{type:'boolean'},fallbackAudioPlayerEntity:{type:'entity'}}}
  };
}
