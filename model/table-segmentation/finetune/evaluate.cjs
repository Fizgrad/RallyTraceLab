// PYTHON=... node evaluate.cjs <clips> <report.json> [model.onnx] [dist/assets] [metadata]
// Default: highlights/check. External metadata: sources.csv + labels.csv with split=test.
// Quick local comparison using Node 24 and opencv-python, without a full import.
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {execFileSync}=require('node:child_process');
const {once}=require('node:events');
const {Worker,isMainThread,parentPort,workerData}=require('node:worker_threads');
const {createHash}=require('node:crypto');
const {pathToFileURL}=require('node:url');
const {world}=require('../../../tests/validate-video-occlusion.cjs');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const round=x=>Math.round(1000*x)/1000;

// Use the shipped worker for exact area sampling, input layout and logit threshold.
// The table-only call needs no BallNet initialization.
function createWorker(assets,model) {
  const ort=globalThis.ort=require(path.join(assets,'ort.wasm.min.js'));
  const url=ext=>pathToFileURL(path.join(assets,'ort-wasm-simd-threaded.'+ext)).href;
  ort.env.wasm.numThreads=1;
  ort.env.wasm.wasmPaths={mjs:url('mjs'),wasm:url('wasm')};
  let response;
  globalThis.self={postMessage:msg=>{response=msg;}};
  require(path.join(assets,'video-ai-worker.js'));
  return async frame=>{
    response=null;
    await self.onmessage({data:{action:'table',frame,model}});
    if(!response?.value)throw Error(response?.error||'Missing TableNet mask');
    return response.value;
  };
}

function invalidCrop({name,w,truth}) {
  const depth=truth.map(([x])=>name==='left'?-x:x-w);
  if(w<5 || depth.filter(d=>d>0).length!==1 || depth.includes(0))return 'no-single-corner-cut';
  if(truth.some(([x])=>x<-.22*w || x>1.22*w))return 'extrapolation-over-22pct';
  for(const [i,[u,v]] of truth.entries()) {
    const [s,t]=truth[(i+1)%4];
    const clipped=Math.max(0,-Math.min(u,s),Math.max(u,s)-w);
    const fraction=clipped?1-clipped/Math.abs(u-s):1;
    if(fraction<.5 || fraction*Math.hypot(u-s,v-t)<18)return 'insufficient-visible-rail';
  }
}

function windows({bvid,width,height,table,corners},skipped) {
  const cases=[{name:'full',x:0,w:width,h:height,truth:corners}];
  if(table!=='visible')return cases;
  // Cut through 40% of the horizontal gap to the next extremum. A vertical
  // side can make a cut impossible. Always evaluate the original exposure.
  const [a,b,c,d]=corners.map(([x])=>x).sort((a,b)=>a-b);
  const left=Math.round(a+.4*(b-a)),right=Math.round(d-.4*(d-c));
  for(const [name,x,w] of [['left',left,width-left],['right',0,right]]) {
    const view={name,x,w,h:height,truth:corners.map(([u,v])=>[u-x,v])};
    const reason=invalidCrop(view);
    if(reason)skipped.push({bvid,name,reason});
    else cases.push(view);
  }
  return cases;
}

function crop(data,width,{x,w,h}) {
  if(w===width)return {data,width,height:h};
  const pixels=Buffer.allocUnsafe(w*h*4);
  for(let y=0;y<h;y++) {
    const offset=4*(y*width+x);
    data.copy(pixels,y*w*4,offset,offset+4*w);
  }
  return {data:pixels,width:w,height:h};
}

// Mask IoU at the fixed exposure only. The reference is the geometric table
// footprint, including areas behind a player. Crop boundaries clip it naturally.
function overlap(mask,{w,h,truth}) {
  let intersection=0,union=0;
  for(let i=0;i<mask.data.length;i++) {
    const x=(i%mask.width+.5)*w/mask.width,y=(Math.floor(i/mask.width)+.5)*h/mask.height;
    const inside=truth.every(([a,b],j)=>{
      const [c,d]=truth[(j+1)%4];
      return (c-a)*(y-b)<=(d-b)*(x-a);
    });
    if(inside && mask.data[i])intersection++;
    if(inside || mask.data[i])union++;
  }
  return round(intersection/union);
}

function score(points,{truth,w,h},source) {
  if(source.table==='none')return {status:points?'falsePositive':'abstained'};
  if(truth.filter(Boolean).length<2)return {status:'unscored'};
  if(!points)return {status:'abstained'};
  // Preserve the two end lines. A camera may swap ends but not the axes.
  const choices=[0,2].map(shift=>{
    const errors=[],outside=[];
    for(const [i,p] of truth.entries()) {
      if(!p)continue;
      const [x,y]=p,[u,v]=points[(i+shift)%4];
      errors.push(Math.hypot(x-u,y-v));
      if(x<0 || x>=w)outside.push({depthPx:x<0?-x:x-w,errorPx:round(errors.at(-1)),
        recovered:x<0?u<0:u>=w});
    }
    const mean=errors.reduce((a,b)=>a+b,0)/errors.length,max=Math.max(...errors);
    return {mean,max,outside,loss:Math.max(mean*2,max)};
  });
  const {mean,max,outside,loss}=choices.sort((a,b)=>a.loss-b.loss)[0];
  // Match the highlights source-pixel thresholds, then apply a tighter
  // max-error limit relative to the remaining image for the strict column.
  const correct=loss<=.012*Math.hypot(source.width,source.height);
  const strict=mean<=.006*Math.hypot(w,h) && max<=.01*Math.hypot(w,h);
  return {status:correct?'correct':'wrong',strict,meanPx:round(mean),maxPx:round(max),
    ...(outside.length?{outside:outside[0]}:{})};
}

function summarize(rows) {
  const count=status=>rows.filter(r=>r.status===status).length;
  const ious=rows.map(r=>r.iou).filter(Number.isFinite);
  return {n:rows.length,correct:count('correct'),wrong:count('wrong'),abstained:count('abstained'),
    unscored:count('unscored'),falsePositive:count('falsePositive'),
    strict:rows.filter(r=>r.strict).length,
    strictOutside:rows.filter(r=>r.strict && r.outside?.recovered).length,
    iou:ious.length?round(ious.reduce((a,b)=>a+b,0)/ious.length):null};
}

async function evaluate({sources,assets,model}) {
  const D=require(path.join(assets,'video-detection.js'));
  const A=require(path.join(assets,'video-autocal.js'));
  const G=require(path.join(assets,'video-geometry.js'));
  const infer=createWorker(assets,model);
  const cases=[],skipped=[];
  for(const source of sources) {
    const {bvid,table,kind,width,samples}=source;
    const frames=samples.map(s=>({...s,data:fs.readFileSync(s.file)}));
    for(const view of windows(source,skipped)) {
      // Never transfer candidates, masks or a camera from another window.
      const {name,x,w,h}=view,observations=[];
      let iou;
      for(const {data,t,frame} of frames) {
        const image=crop(data,width,view);
        const mask=await infer(image);
        const detections=D.detectTables(image,mask);
        const {measurement}=A.observeTables(image,detections,t,w,h);
        if(measurement)observations.push(measurement);
        if(table==='visible' && frame===samples[2].frame)iou=overlap(mask,view);
      }
      const fit=A.select(A.sampleForFit(observations),w,h);
      const projected=fit.ok && fit.cal?.camera?world.map(p=>G.project(fit.cal,p)):null;
      cases.push({bvid,table,kind,name,crop:[x,0,w,h],frames:frames.map(f=>f.frame),
        observations:observations.length,support:fit.support,reason:fit.reason,projected,
        iou,...score(projected,view,source)});
    }
  }
  return {cases,skipped};
}

async function main() {
  const [clips,report,onnx,folder,metadata]=process.argv.slice(2);
  if(!report)throw Error('Expected <clips> <report.json> [model.onnx] [dist/assets] [metadata]');
  const assets=path.resolve(folder||path.join(__dirname,'../../../dist/assets'));
  const model=fs.readFileSync(onnx||path.join(assets,'tablenet.onnx'));
  const cache=path.join(os.tmpdir(),'rtlGPU','table-eval');
  const sources=JSON.parse(execFileSync(process.env.PYTHON||'python',[
    path.join(__dirname,'extract_check.py'),path.resolve(clips),cache,
    ...(metadata?[path.resolve(metadata)]:[])],{encoding:'utf8'}));
  if(metadata)assert.ok(sources.length>0,'No test clips in external metadata');
  else assert.equal(sources.length,32);
  const jobs=Math.min(sources.length,Number(process.env.BENCH_JOBS||Math.min(os.availableParallelism(),3)));
  assert.ok(Number.isSafeInteger(jobs) && jobs>0);
  const batches=Array.from({length:jobs},()=>[]);
  sources.forEach((s,i)=>batches[i%jobs].push(s));
  const results=await Promise.all(batches.map(async sources=>{
    const worker=new Worker(__filename,{workerData:{sources,assets,model}});
    const [rows]=await once(worker,'message');
    return rows;
  }));
  const order=new Map(sources.map((s,i)=>[s.bvid,i]));
  const merge=key=>results.flatMap(r=>r[key]).sort((a,b)=>order.get(a.bvid)-order.get(b.bvid));
  const cases=merge('cases'),skipped=merge('skipped');
  const full=cases.filter(r=>r.name==='full'),controlled=cases.filter(r=>r.name!=='full');
  assert.equal(full.length,sources.length);
  assert.equal(controlled.length+skipped.length,2*full.filter(r=>r.table==='visible').length);
  const summary={full:summarize(full.filter(r=>r.table==='visible')),
    partial:summarize(full.filter(r=>r.table==='partial')),
    absent:summarize(full.filter(r=>r.table==='none')),
    unknown:summarize(full.filter(r=>r.table==='unknown')),
    controlled:summarize(controlled),
    left:summarize(controlled.filter(r=>r.name==='left')),
    right:summarize(controlled.filter(r=>r.name==='right'))};
  const sha256={'tablenet.onnx':hash(model)};
  for(const name of ['video-ai-worker','video-detection','video-table-lines','video-autocal','video-geometry']) {
    sha256[name+'.js']=hash(fs.readFileSync(path.join(assets,name+'.js')));
  }
  fs.mkdirSync(path.dirname(report),{recursive:true});
  const output={split:metadata?'test':'check',sha256,summary,cases};
  if(skipped.length) {
    output.skipped=skipped;
    console.log('Skipped controlled crops:',skipped.length);
  }
  fs.writeFileSync(report,JSON.stringify(output,null,2)+'\n');
  console.table(summary);
}
if(isMainThread)main().catch(error=>{console.error(error);process.exitCode=1;});
else evaluate(workerData).then(rows=>parentPort.postMessage(rows));
