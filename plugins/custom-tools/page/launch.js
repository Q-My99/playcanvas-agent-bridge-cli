// The scene owns the preview. Only the linked plugin supplies the explicit save action.
const lab=runtimeApp.root.findByTag('custom-tools-human-test')[0]?.script?.ctHumanTest;
if(lab?.faceStatus){
  const save=params=>plugin.call('applyFace',params,20000);
  lab.saveFace=save;
  lab.faceStatus();
  plugin.onDispose(()=>{
    if(lab.saveFace===save){lab.saveFace=null;lab.faceStatus();}
  });
}
