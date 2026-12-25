// Only relay a Launch request to its paired editor. The Editor validates each field again.
export function activate(plugin){
  plugin.handle('applyFace',async(params,{target})=>{
    if(target?.kind!=='launch'||!target.projectId||!target.sceneId||!target.branchId)
      throw Error('请从已连接的 Launch 测试台应用参数。');
    const {projectId,sceneId,branchId}=target;
    const editors=plugin.targets().filter(t=>t.kind==='editor' && t.ready &&
      String(t.projectId)===String(projectId) && String(t.sceneId)===String(sceneId) && t.branchId===branchId &&
      new URL(t.url).protocol===new URL(target.url).protocol);
    if(editors.length!==1)throw Error('请保持同一工程、分支的 TestScene 编辑器打开，且只打开一个对应的编辑器。');
    return plugin.callPage(editors[0],'writeFace',{projectId,sceneId,branchId,request:params},16000);
  });
}
