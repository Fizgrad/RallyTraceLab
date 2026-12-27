// node tests/validate-video-crops.cjs /path/to/openttgames [--assets dist/assets] [--details] [--check]
// Use unedited test_2.mp4 and test_3.mp4 from https://lab.osai.ai/ and local Chrome.
// This isolates table detection and calibration on two fixed-camera clips. No camera
// or table evidence is carried over from the full frame to a crop.
'use strict';
const assert=require('node:assert/strict');
const {spawn,spawnSync}=require('node:child_process');
const {once}=require('node:events');
const {createReadStream}=require('node:fs');
const {mkdtemp,readFile,rm,stat}=require('node:fs/promises');
const http=require('node:http');
const os=require('node:os');
const path=require('node:path');
const {error,world}=require('./validate-video-occlusion.cjs');

// Manual native-pixel corners, same order as validate-video-flight.cjs.
// The browser never receives these coordinates.
const references={
  test_2:[[556,518],[354,636],[1482,658],[1344,536]],
  test_3:[[554,518],[354,634],[1486,658],[1342,534]]
};
const windows={
  full:[0,0,1920,1080],
  left:[398,200,1124,680],
  right:[340,200,1060,680],
  both:[450,200,1020,680],
  narrow:[480,200,960,680],
  missingEnd:[600,200,1000,680]
};

async function benchmark(clips,windows,world) {
  const ai=await RubberVideoAI.create(),auto=RubberVideoAutoCal;
  const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d',{willReadFrequently:true});
  const camera=fit=>({
    reason:fit.reason,support:fit.support,
    projected:fit.ok && fit.cal?.camera?world.map(p=>RubberVideoGeometry.project(fit.cal,p)):null
  });
  const results=[];
  try {
    for(const clip of clips) {
      const video=document.createElement('video');
      const wait=event=>new Promise((resolve,reject)=>{
        video['on'+event]=resolve;
        video.onerror=()=>reject(Error(clip+' '+video.error.message));
      });
      video.src='/'+clip+'.mp4';
      await wait('loadedmetadata');
      const length=Math.round(video.duration*120);
      if(video.videoWidth!==1920 || video.videoHeight!==1080 || length!==(clip==='test_2'?3600:7800))
        throw Error('Expected the original 1920x1080 OpenTTGames recording for '+clip);
      const groups=Object.keys(windows).map(name=>({name,measurements:[],frames:[]}));
      for(let i=0;i<12;i++) {
        const frame=Math.floor((i+.5)*length/12);
        video.currentTime=(frame+.5)/120;
        await wait('seeked');
        // Each variant uses exactly the same decoded exposure.
        for(const group of groups) {
          const [x,y,w,h]=windows[group.name],scale=Math.min(1,960/Math.max(w,h));
          const dw=canvas.width=Math.round(w*scale),dh=canvas.height=Math.round(h*scale);
          ctx.drawImage(video,x,y,w,h,0,0,dw,dh);
          const image=ctx.getImageData(0,0,dw,dh);
          const detections=RubberVideoDetection.detectTables(image,await ai.tableMask(image));
          const {measurement,proposal}=auto.observeTables(image,detections,frame/120,w,h);
          if(measurement)group.measurements.push(measurement);
          const preview=auto.select(measurement?[measurement]:[],w,h,{preview:true});
          group.frames.push({frame,proposal:proposal?.corners.map(([u,v])=>[u*w/dw,v*h/dh]),...camera(preview)});
        }
      }
      for(const {name,measurements,frames} of groups) {
        const [,,w,h]=windows[name];
        const fit=auto.select(auto.sampleForFit(measurements),w,h);
        results.push({clip,name,frames,shot:camera(fit)});
      }
      video.removeAttribute('src');
      video.load();
    }
    return results;
  } finally {ai.close();}
}

function report(results,details) {
  const threshold=.01*Math.hypot(1920,1080);
  const round=x=>x===null?null:+x.toFixed(2);
  function counts(rows) {
    const n=key=>rows.filter(r=>r.status===key).length;
    return {correct:n('correct'),wrong:n('wrong'),abstained:n('abstained'),
      withinCrop1pct:rows.filter(r=>r.withinCrop1pct).length};
  }
  const cases=results.map(({clip,name,frames,shot})=>{
    const crop=windows[name],[x,y,w,h]=crop,limit=.01*Math.hypot(w,h);
    const truth=references[clip].map(([u,v])=>[u-x,v-y]);
    function score({projected,support,reason}) {
      // A camera may swap the two players, never the long and short axes.
      // When the complete end is outside the frame only abstention is safe.
      const e=error(projected,truth,true);
      const valid=name!=='missingEnd' && e!==null;
      return {status:e===null?'abstained':valid && e<=threshold?'correct':'wrong',
        maxPx:round(e),withinCrop1pct:valid && e<=limit,support,reason};
    }
    const previews=frames.map(row=>({frame:row.frame,
      proposalMaxPx:round(error(row.proposal,truth,false)),...score(row)}));
    const errors=previews.map(p=>p.maxPx).filter(e=>e!==null);
    return {clip,name,crop,cropThresholdPx:round(limit),shot:score(shot),
      preview:{...counts(previews),worstMaxPx:errors.length?Math.max(...errors):null},
      ...(details?{frames:previews}:{})};
  });
  const shots=names=>counts(cases.filter(r=>names.includes(r.name)).map(r=>r.shot));
  return {sourceThresholdPx:round(threshold),framesPerCase:12,
    shots:{full:shots(['full']),partial:shots(['left','right','both','narrow']),negative:shots(['missingEnd'])},
    cases};
}

async function main() {
  const directory=process.argv[2],index=process.argv.indexOf('--assets');
  if(!directory || directory==='--help') {
    console.log('node tests/validate-video-crops.cjs <directory containing test_2.mp4 and test_3.mp4> [--assets dist/assets] [--details] [--check]');
    process.exitCode=directory?0:1;
    return;
  }
  const assets=index<0?path.join(__dirname,'../dist/assets'):path.resolve(process.argv[index+1]);
  const clips=Object.keys(references),videos=new Map();
  for(const clip of clips) {
    const file=path.resolve(directory,clip+'.mp4');
    videos.set('/'+clip+'.mp4',{file,size:(await stat(file)).size});
  }
  const scripts=['contact-data','pip-deformation','recorded-motion-data','stroke-motion-data',
    'recorded-motion','stroke-motion','strokes','physics','video-geometry','video-table-lines',
    'video-detection','video-autocal','video-ai'];
  const page='<!doctype html><meta charset="utf-8">'+scripts.map(s=>'<script src="/'+s+'.js"></script>').join('')+
    '<script>const send=data=>fetch("/result",{method:"POST",body:JSON.stringify(data)});('+
    benchmark.toString()+')(...'+JSON.stringify([clips,windows,world])+').then(send,e=>send({error:e.stack||String(e)}));</script>';
  const profile=await mkdtemp(path.join(os.tmpdir(),'rtl-crops-'));
  const {promise,resolve,reject}=Promise.withResolvers();
  const server=http.createServer(async(req,res)=>{
    try {
      if(req.url==='/')return res.writeHead(200,{'Content-Type':'text/html'}).end(page);
      if(req.url==='/result' && req.method==='POST') {
        let body='';
        for await(const chunk of req)body+=chunk;
        resolve(JSON.parse(body));
        return res.end();
      }
      if(videos.has(req.url)) {
        // Seek directly in the original files, without buffering hundreds of MB.
        const {file,size}=videos.get(req.url);
        const range=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range);
        const start=range?+range[1]:0,end=range?.[2]?Math.min(size-1,+range[2]):size-1;
        if(start>end)return res.writeHead(416).end();
        if(range)res.setHeader('Content-Range','bytes '+start+'-'+end+'/'+size);
        res.writeHead(range?206:200,{'Accept-Ranges':'bytes','Content-Type':'video/mp4','Content-Length':end-start+1});
        const stream=createReadStream(file,{start,end});
        res.on('close',()=>stream.destroy());
        stream.on('error',reject).pipe(res);
        return;
      }
      if(!/^\/[\w.-]+\.(js|mjs|wasm|onnx)$/.test(req.url))return res.writeHead(404).end();
      const data=await readFile(path.join(assets,req.url.slice(1)));
      const types={'.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm'};
      res.writeHead(200,{'Content-Type':types[path.extname(req.url)]||'application/octet-stream'}).end(data);
    } catch(e) {res.writeHead(500).end();reject(e);}
  });
  const binary=process.env.CHROME_BIN || process.env.CHROME || (process.platform==='win32'
    ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : 'google-chrome');
  let chrome,timer;
  try {
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    chrome=spawn(binary,['--headless','--disable-dev-shm-usage','--disable-background-networking',
      '--user-data-dir='+profile,'http://127.0.0.1:'+server.address().port+'/'],{stdio:'ignore',windowsHide:true});
    chrome.on('error',reject);
    chrome.once('exit',code=>reject(Error('Chrome exited before reporting results ('+code+')')));
    timer=setTimeout(()=>reject(Error('Table crop benchmark timed out')),300000);
    const result=await promise;
    if(result.error)throw Error(result.error);
    const summary=report(result,process.argv.includes('--details'));
    console.log(JSON.stringify(summary,null,2));
    if(process.argv.includes('--check')) {
      const {full,partial,negative}=summary.shots;
      assert.equal(full.correct,2);
      assert.equal(partial.withinCrop1pct,8);
      assert.equal(negative.abstained,2);
      const cropped=summary.cases.filter(r=>!['full','missingEnd'].includes(r.name));
      assert.ok(cropped.reduce((n,r)=>n+r.preview.withinCrop1pct,0)>=84);
      assert.ok(summary.cases.filter(r=>r.name==='missingEnd').every(r=>r.preview.wrong===0));
    }
  } finally {
    clearTimeout(timer);
    server.close();
    server.closeAllConnections();
    if(chrome?.pid && chrome.exitCode===null && chrome.signalCode===null) {
      const exited=once(chrome,'close');
      // On Windows killing the browser alone leaves subprocesses locking
      // this run's profile. Target only the Chrome tree we spawned above.
      if(process.platform==='win32') {
        const kill=spawnSync('taskkill.exe',['/PID',String(chrome.pid),'/T','/F'],{windowsHide:true});
        if(kill.status!==0)chrome.kill();
      } else chrome.kill();
      await exited;
    }
    await rm(profile,{recursive:true,force:true,maxRetries:6});
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
