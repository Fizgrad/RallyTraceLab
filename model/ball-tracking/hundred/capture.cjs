/* Usage: node capture.cjs <site dist or https://…/> <local video> <output.json>  */
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs/promises');
const {once} = require('node:events');
const {spawn} = require('node:child_process');
const {createHash} = require('node:crypto');
const {tmpdir} = require('node:os');

const [site, video, output] = process.argv.slice(2);

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const types = {'.wasm':'application/wasm','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.html':'text/html','.svg':'image/svg+xml','.mp4':'video/mp4'};

function cdp(profile) {
  const child=spawn(process.env.CHROME || 'google-chrome',['--headless','--no-sandbox','--disable-dev-shm-usage','--disable-background-timer-throttling','--disable-background-networking','--user-data-dir='+profile,'--remote-debugging-pipe','about:blank'],{stdio:['ignore','ignore','ignore','pipe','pipe']});
  const pending=new Map(), errors=[], requests=[];
  let id=0, buffer='';
  function send(method, params={}, sessionId) {
    const key=++id;
    return new Promise((resolve,reject)=>{
      pending.set(key,{resolve,reject});
      child.stdio[3].write(JSON.stringify({id:key,method,params,sessionId})+'\0');
    });
  }
  child.stdio[4].on('data',bytes=>{
    buffer+=bytes.toString();
    let end;
    while ((end=buffer.indexOf('\0'))>=0) {
      const msg=JSON.parse(buffer.slice(0,end)); buffer=buffer.slice(end+1);
      if(msg.id) {
        const call=pending.get(msg.id);
        if(call) {pending.delete(msg.id); msg.error ? call.reject(Error(JSON.stringify(msg.error))) : call.resolve(msg.result);}
      } else if(msg.method==='Target.attachedToTarget' && msg.params.waitingForDebugger) {
        const sid=msg.params.sessionId;
        send('Network.enable',{},sid).finally(()=>send('Runtime.runIfWaitingForDebugger',{},sid));
      } else if(msg.method==='Runtime.exceptionThrown') {
        errors.push(msg.params.exceptionDetails.exception?.description||msg.params.exceptionDetails.text);
      } else if(msg.method==='Network.requestWillBeSent') {
        requests.push([msg.params.request.method,msg.params.request.url]);
      }
    }
  });
  child.on('exit',(code)=>{ for(const v of pending.values())v.reject(Error('Chrome exit '+code)); pending.clear(); });
  return {child,send,errors,requests};
}
async function server(site) {
  const dir=path.resolve(site);
  const s=http.createServer(async(req,res)=>{
    try {
      const pathname=new URL(req.url,'http://localhost').pathname;
      const filename=path.resolve(dir,'.'+(pathname==='/'?'/index.html':pathname));
      if(!filename.startsWith(dir+path.sep))throw Error('path traversal');
      const bytes=await fs.readFile(filename);
      res.writeHead(200,{'Content-Type':types[path.extname(filename)] || 'application/octet-stream','Content-Length':bytes.length}).end(bytes);
    } catch {res.writeHead(404).end();}
  });
  s.listen(0,'127.0.0.1'); await once(s,'listening');
  return {s,url:'http://127.0.0.1:'+s.address().port+'/'};
}
async function main() {
  if (!site || !video || !output) throw Error('Expected site, video and output');
  const host=/^https?:/.test(site)?null:await server(site);
  const base=host?.url||site;
  const profile=await fs.mkdtemp(path.join(tmpdir(),'rally-model-bench-'));
  const {child,send,errors,requests}=cdp(profile);
  try {
    const {targetId}=await send('Target.createTarget',{url:'about:blank'});
    const {sessionId}=await send('Target.attachToTarget',{targetId,flatten:true});
    const tab=(m,p)=>send(m,p,sessionId);
    const evaluate=async(expression)=>{
      const response=await tab('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
      if(response.exceptionDetails)throw Error(response.exceptionDetails.exception?.description||response.exceptionDetails.text);
      return response.result.value;
    };
    const wait=async(expr,ms)=>{
      const until=Date.now()+ms;
      do{if(await evaluate(expr))return;await pause(100);}while(Date.now()<until);
      throw Error('Timeout '+expr);
    };
    await tab('Runtime.enable');await tab('Page.enable');await tab('Network.enable');
    await tab('Target.setAutoAttach',{autoAttach:true,waitForDebuggerOnStart:true,flatten:true});
    const url=new URL(base);url.searchParams.set('lang',process.env.BENCH_LANG || 'zh');url.hash='video';
    await tab('Page.navigate',{url:String(url)});
    await wait("document.readyState==='complete' && !!window.RubberVideoEvents && !!document.querySelector('#vid-file')",45000);
    await evaluate(await fs.readFile(path.join(__dirname,'..','observe-broadcast.js'),'utf8'));
    const {root}=await tab('DOM.getDocument');
    const {nodeId}=await tab('DOM.querySelector',{nodeId:root.nodeId,selector:'#vid-file'});
    const start=performance.now();
    await tab('DOM.setFileInputFiles',{nodeId,files:[path.resolve(video)]});
    await wait("['complete','partial','error'].includes(document.querySelector('#video-workspace').dataset.analysis)",900000);
    const elapsedMs=Math.round(performance.now()-start);
    const qa=await evaluate('window.qa');
    const page=await evaluate(`(()=>{const id=s=>document.getElementById('vid-'+s);return {
      analysis:document.getElementById('video-workspace').dataset.analysis, message:id('message').textContent, progress:id('percent').textContent,
      coverage:id('coverage').textContent,backend:id('ai-status').dataset.mode,tableBackend:id('ai-status').dataset.table,
      detector:id('detector').value,calibration:id('cal').textContent,flightSummary:id('fit').textContent,flightOptions:[...id('flights').options].map(o=>o.textContent),
      shownCount:id('count').textContent,duration:id('player').duration, width:id('player').videoWidth,height:id('player').videoHeight,
    }})()`);
    const assets={};
    for(const uri of new Set(requests.map(r=>r[1]).filter(u=>/\/(?:[^/]+\.onnx|video-(?:autocal|reader|events|shots|ball-path|geometry|physical-fit|detection|table-lines|studio|replay|ai-worker)\.js)(?:\?|$)/.test(u)))){
      const response=await fetch(uri);if(response.ok)assets[new URL(uri).pathname.split('/').pop()]=hash(Buffer.from(await response.arrayBuffer()));
    }
    const report={source:path.basename(video),sha256:hash(await fs.readFile(video)),chrome:(await send('Browser.getVersion')).product,elapsedMs,
      page,qa,assets,errors,writes:requests.filter(([m,u])=>/^https?:/.test(u)&&!['GET','HEAD','OPTIONS'].includes(m))};
    await fs.writeFile(output,JSON.stringify(report,null,2)+'\n');
    console.log(JSON.stringify([report.source,elapsedMs,page,qa.cameras.length,qa.points.length,errors]));
  } finally {
    await send('Browser.close').catch(()=>{});if(child.exitCode===null)child.kill();
    host?.s.closeAllConnections();host?.s.close();
    await fs.rm(profile,{recursive:true,force:true,maxRetries:5}).catch(()=>{});
  }
}
module.exports={cdp,server,pause,hash};
if(require.main===module)main().catch(e=>{console.error(e);process.exit(1);});
