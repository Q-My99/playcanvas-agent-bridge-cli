// Custom single-origin deployments need no registration. Split hosts require an exact pair.
const launchToEditor=new Map([
  ['https://launch.playcanvas.com','https://playcanvas.com'],
  ['https://pc-launch.sightp.com','https://pc-editor.sightp.com']
]);
function origin(target){
  try{
    const url=new URL(target.url);
    if((url.protocol==='https:'||url.protocol==='http:')&&!url.username&&!url.password)return url.origin;
  }catch{}
  return null;
}

// Only relay a Launch request to its paired editor. The Editor validates each field again.
export function activate(plugin){
  plugin.handle('applyFace',async(params,{target})=>{
    if(target?.kind!=='launch'||!target.projectId||!target.sceneId||!target.branchId)
      throw Error('请从已连接的 Launch 测试台应用参数。');
    const {projectId,sceneId,branchId}=target;
    const launch=origin(target);
    if(!launch)throw Error('无法确认 Launch 所属的服务。');
    const expected=launchToEditor.get(launch)??launch;
    const editors=plugin.targets().filter(t=>t.kind==='editor' && t.ready &&
      String(t.projectId)===String(projectId) && String(t.sceneId)===String(sceneId) && t.branchId===branchId &&
      t.platform===target.platform && origin(t)===expected);
    if(editors.length!==1)throw Error('请只打开一个同一服务、工程和分支的 TestScene 编辑器。跨域部署需要配置配对地址。');
    return plugin.callPage(editors[0],'writeFace',{projectId,sceneId,branchId,request:params},16000);
  });
}
