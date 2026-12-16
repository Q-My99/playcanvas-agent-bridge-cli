// Run from the VS Code extension test host with Microsoft Edge Tools installed.
const vscode = require('vscode');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

exports.run = async function () {
  const dir = path.join(__dirname,'../../tmp/custom-tools');
  const output = path.join(dir,'edge-result.json');
  const plugin = fs.readFileSync(path.join(__dirname,'../../plugins/custom-tools/page/editor.js'));
  const html = fs.readFileSync(path.join(__dirname,'edge.html'));
  const runId = require('node:crypto').randomUUID();
  let report;
  const result = new Promise(resolve=>{report=resolve;});
  const server = http.createServer((req,res)=>{
    res.setHeader('Cache-Control','no-store');
    if (req.url === '/'+runId) {
      res.setHeader('Content-Type','text/html;charset=utf-8');res.end(html);
    } else if (req.url === '/'+runId+'.js') {
      res.setHeader('Content-Type','text/javascript;charset=utf-8');res.end(plugin);
    } else if (req.url === '/'+runId+'/report' && req.method==='POST') {
      let raw=''; req.on('data',chunk=>{if(raw.length<8192)raw+=chunk;});
      req.on('end',()=>{res.end('ok'); report(raw);});
    } else {res.writeHead(404);res.end();}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let timer;
  try {
    const extension=vscode.extensions.getExtension('ms-edgedevtools.vscode-edge-devtools');
    if(!extension) throw Error('Microsoft Edge Tools unavailable');
    await extension.activate();
    const launchUrl='http://127.0.0.1:'+server.address().port+'/'+runId;
    await vscode.commands.executeCommand('vscode-edge-devtools.launch',{launchUrl});
    const raw=await Promise.race([result,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Edge page timeout')),30000);})]);
    const data=JSON.parse(raw);
    fs.writeFileSync(output,JSON.stringify({version:extension.packageJSON.version,...data},null,2));
    if(!data.ok) throw Error(data.error);
  } catch(e) {
    fs.writeFileSync(output,JSON.stringify({ok:false,error:e.message}));
    throw e;
  } finally {clearTimeout(timer);server.close();}
};
