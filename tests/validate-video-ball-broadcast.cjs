// CHROME_BIN=... node tests/validate-video-ball-broadcast.cjs /path/to/videos [dist] [--check]
// RacketVision (MIT), https://huggingface.co/datasets/yanbing2/RacketVision
// Download N = 1, 10, 11, 12, 13 into the same directory. Keep the original names.
// https://huggingface.co/datasets/yanbing2/RacketVision/resolve/4fe854bc8feb2cc136029a29e4654155072cf2ae/tabletennis/videos/match{N}_000.mp4
// fixtures/racketvision-ball.csv combines all five tabletennis/all/match{N}/csv/000_ball.csv
// files with the match number prepended. Frame numbers are zero-based, including repeats.
'use strict';
const assert=require('node:assert/strict');
const http=require('node:http');
const {spawn,spawnSync}=require('node:child_process');
const {once}=require('node:events');
const {mkdtemp,readFile,rm}=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');

// Observe the actual input frame order and the tracker output before any 3D
// fit or exclusion. Non-zero initial timestamps must not shift frame indices.
async function runClip() {
  const report=async data=>{
    const action=await (await fetch('/result',{method:'POST',body:JSON.stringify(data)})).text();
    if(action==='next')location.reload();
  };
  try {
    const frames=[],times=[],cameras=[],resolve=RubberVideoBallPath.resolve,select=RubberVideoAutoCal.select;
    RubberVideoAutoCal.select=function(...args) {
      const result=select(...args);
      if(result.ok)cameras.push({t:result.t,corners:result.corners.map(p=>p.map(Math.round))});
      return result;
    };
    RubberVideoBallPath.resolve=function(rows,width) {
      const points=resolve(rows,width),byTime=new Map(points.map(p=>[p.t,[p.x,p.y]]));
      for(const row of rows) {frames.push(byTime.get(row.t) || null);times.push(row.t);}
      return points;
    };
    const files=new DataTransfer(),input=document.getElementById('vid-file');
    const blob=await (await fetch('/clip.mp4')).blob();
    files.items.add(new File([blob],'clip.mp4',{type:'video/mp4'}));
    input.files=files.files;
    input.dispatchEvent(new Event('change',{bubbles:true}));
    const studio=document.getElementById('video-workspace');
    while(!['complete','partial','error'].includes(studio.dataset.analysis))
      await new Promise(resolve=>setTimeout(resolve,100));
    if(studio.dataset.analysis==='error' || document.getElementById('vid-ai-status').dataset.mode!=='ai')
      throw Error(document.getElementById('vid-message').textContent);
    const id=name=>document.getElementById('vid-'+name);
    await report({frames,times,cameras,qa:window.qa,page:{analysis:studio.dataset.analysis,
      progress:id('percent').textContent,message:id('message').textContent,
      width:id('player').videoWidth,height:id('player').videoHeight,backend:id('ai-status').dataset.mode,
      tableBackend:id('ai-status').dataset.table,detector:id('detector').value}});
  } catch(e) {await report({error:String(e)});}
}

async function measureBatch(dist,next,observer='') {
  let video=await next(),timer;
  if(!video)return;
  const profile=await mkdtemp(path.join(os.tmpdir(),'rtl-broadcast-'));
  const {promise,resolve,reject}=Promise.withResolvers();
  const reset=()=>{
    clearTimeout(timer);
    timer=setTimeout(()=>reject(Error('Video analysis timed out')),240000);
  };
  const server=http.createServer(async(req,res)=>{
    try {
      const uri=new URL(req.url,'http://localhost').pathname;
      if(uri==='/result' && req.method==='POST') {
        let body='';for await(const chunk of req)body+=chunk;
        const data=JSON.parse(body);
        if(data.error)throw Error(data.error);
        video=await next(data);
        if(!video){res.end('done');resolve();}
        else {reset();res.end('next');}
        return;
      }
      if(uri==='/clip.mp4') {
        res.writeHead(200,{'Content-Type':'video/mp4','Cache-Control':'no-store'}).end(video);return;
      }
      const file=path.resolve(dist,'.'+(uri==='/'?'/index.html':uri));
      if(!file.startsWith(dist+path.sep)) throw Error('Invalid path');
      let data=await readFile(file);
      if(uri==='/')data=data.toString().replace('</body>',()=>'<script>window.addEventListener("load",()=>{'+observer+'\n('+runClip.toString()+')()})</script></body>');
      const types={'.html':'text/html;charset=utf-8','.js':'application/javascript','.mjs':'application/javascript',
        '.css':'text/css','.wasm':'application/wasm','.svg':'image/svg+xml'};
      res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream'}).end(data);
    } catch(e) {if(req.url==='/result')reject(e);res.writeHead(404).end();}
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const url='http://127.0.0.1:'+server.address().port+'/?lang=zh#video';
  const binary=process.env.CHROME_BIN || process.env.CHROME || (process.platform==='win32'
    ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : 'google-chrome');
  const chrome=spawn(binary,['--headless','--disable-background-timer-throttling',
    '--disable-background-networking','--user-data-dir='+profile,url],{stdio:'ignore',windowsHide:true});
  chrome.on('error',reject);
  chrome.once('exit',code=>reject(Error('Chrome exited before reporting results ('+code+')')));
  reset();
  try {
    await promise;
  } finally {
    clearTimeout(timer);server.close();server.closeAllConnections();
    if(chrome.pid && chrome.exitCode===null && chrome.signalCode===null) {
      const exited=once(chrome,'close');
      if(process.platform==='win32') {
        const kill=spawnSync('taskkill.exe',['/PID',String(chrome.pid),'/T','/F'],{windowsHide:true});
        if(kill.status!==0)chrome.kill();
      } else chrome.kill();
      await exited;
    }
    await rm(profile,{recursive:true,force:true,maxRetries:5});
  }
}

async function measure(dist,video) {
  let result;
  await measureBatch(dist,data=>{
    if(!data)return video;
    result=data;
  });
  return result;
}

async function main() {
  const [dir,site=path.join(__dirname,'../dist')]=process.argv.slice(2).filter(s=>!s.startsWith('--'));
  if(!dir)throw Error('Expected a directory containing match{1,10,11,12,13}_000.mp4');
  const csv=await readFile(path.join(__dirname,'fixtures/racketvision-ball.csv'),'utf8');
  const labels=csv.trim().split(/\r?\n/).slice(1).map(line=>line.split(',').map(Number));
  const totals={};
  for(const [match,count] of [[1,125],[10,300],[11,300],[12,124],[13,258]]) {
    const video=await readFile(path.join(dir,'match'+match+'_000.mp4'));
    const {frames,cameras}=await measure(path.resolve(site),video);
    assert.equal(frames.length,count,'Decoded frame count for match '+match);
    const result={visible:0,hit:0,wrong:0,missed:0,empty:0,falsePositive:0};
    for(const [id,i,visible,x,y] of labels) {
      if(id!==match)continue;
      const p=frames[i];
      if(!visible) {result.empty++;if(p)result.falsePositive++;continue;}
      result.visible++;
      if(!p)result.missed++;
      else if(Math.hypot(x-p[0],y-p[1])<=10)result.hit++;
      else result.wrong++;
    }
    console.log(JSON.stringify({match,...result,cameras}));
    for(const key of Object.keys(result))totals[key]=(totals[key]||0)+result[key];
  }
  console.log(JSON.stringify({totals}));
  if(process.argv.includes('--check')) {
    assert.equal(totals.visible,106);
    assert.equal(totals.empty,19);
    assert.ok(totals.hit>=78 && totals.falsePositive<=7,'Broadcast ball tracking regression');
  }
}
module.exports={measureBatch};
if(require.main===module)main().catch(error=>{console.error(error);process.exitCode=1;});
