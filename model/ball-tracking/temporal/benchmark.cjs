// node benchmark.cjs <original.onnx> <candidate.onnx> <latency-inputs.bin> <output.json>
const {cdp, server, pause, hash} = require('../hundred/capture.cjs');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

async function main() {
  const [original, candidate, frames, output] = process.argv.slice(2);
  if (!output) throw Error('Expected original ONNX, candidate ONNX, binary triplets and output file');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'rally-ball-latency-'));
  const assets = path.resolve(__dirname,'../../../dist/assets');
  const files = {
    'original.onnx':original, 'candidate.onnx':candidate, 'inputs.bin':frames,
    ...Object.fromEntries(['ort.wasm.min.js','ort-wasm-simd-threaded.wasm','ort-wasm-simd-threaded.mjs']
      .map(name=>[name,path.join(assets,name)]))
  };
  for (const [name,file] of Object.entries(files)) await fs.symlink(path.resolve(file),path.join(dir,name));
  await fs.writeFile(path.join(dir,'index.html'),'<!doctype html><script src="./ort.wasm.min.js"></script>');
  const host = await server(dir);
  const {child,send} = cdp(path.join(dir,'chrome-profile'));
  try {
    const {targetId} = await send('Target.createTarget',{url:'about:blank'});
    const {sessionId} = await send('Target.attachToTarget',{targetId,flatten:true});
    const tab = (method,params) => send(method,params,sessionId);
    await tab('Page.enable');
    await tab('Page.navigate',{url:host.url});
    for (let i=0;i<150;i++) {
      const ready = await tab('Runtime.evaluate',{expression:"typeof ort!=='undefined'"});
      if (ready.result.value) break;
      await pause(100);
    }
    const result = await tab('Runtime.evaluate',{awaitPromise:true,returnByValue:true,
      expression:'('+runInBrowser.toString()+')()'});
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    const report={chrome:(await send('Browser.getVersion')).product,...result.result.value,
      sha256:{original:hash(await fs.readFile(original)),candidate:hash(await fs.readFile(candidate)),input:hash(await fs.readFile(frames))}};
    await fs.writeFile(output,JSON.stringify(report,null,2)+'\n');
    console.log(report.stats);
  } finally {
    await send('Browser.close').catch(()=>{});
    if (child.exitCode===null) child.kill();
    host.s.closeAllConnections();host.s.close();
    await fs.rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});
  }
}

async function runInBrowser() {
  ort.env.wasm.numThreads=1;ort.env.wasm.wasmPaths=location.origin+'/';
  const names=['original','candidate'],times={original:[],candidate:[]},sessions={};
  for(const name of names) sessions[name]=await ort.InferenceSession.create('./'+name+'.onnx',{executionProviders:['wasm']});
  const bytes=new Uint8Array(await (await fetch('./inputs.bin')).arrayBuffer());
  const stride=3*270*480, count=bytes.length/stride;
  if(!Number.isInteger(count) || count<5) throw Error('Invalid three-exposure timing inputs');
  async function infer(name,i,save) {
    const tensor=new ort.Tensor('uint8',bytes.subarray(i*stride,(i+1)*stride),[1,3,270,480]);
    const start=performance.now();
    const outputs=await sessions[name].run({frames:tensor});
    if(save) times[name].push(performance.now()-start);
    for(const output of Object.values(outputs)) output.dispose();
    tensor.dispose();
  }
  for(let i=0;i<5;i++) for(const name of names) await infer(name,i,false);
  for(let i=0;i<count;i++) for(let j=0;j<2;j++) await infer(names[(i+j)%2],i,true);
  const stats={};
  for(const name of names) {
    const sorted=[...times[name]].sort((a,b)=>a-b);
    stats[name]={medianMs:(sorted[Math.floor((count-1)/2)]+sorted[Math.floor(count/2)])/2,
      p95Ms:sorted[Math.ceil(count*.95)-1],inputsPerSecond:count*1000/sorted.reduce((a,b)=>a+b,0)};
    await sessions[name].release();
  }
  return {provider:'wasm',threads:1,warmup:5,samples:count,timesMs:times,stats};
}

main().catch(error=>{console.error(error);process.exitCode=1;});
