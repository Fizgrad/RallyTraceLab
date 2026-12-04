// Run the actual browser decoder, detector and fit against the bundled 60 Hz reference clip.
const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const {readFile, mkdtemp, rm} = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

async function exercisePage() {
  const get = id => document.getElementById('vid-'+id);
  const wait = async condition => {
    const end=performance.now()+45000;
    while(!condition()) {
      if(performance.now()>end) throw Error('Timed out: '+get('message').textContent);
      await new Promise(resolve=>setTimeout(resolve,50));
    }
  };
  try {
    const link=document.getElementById('video-mode');
    link.click();
    await wait(()=>link.getAttribute('aria-current')==='page');
    get('demo').click();
    await wait(()=>!get('confirm').disabled);
    get('confirm').click();get('track').click();
    await wait(()=>get('stop').hidden);
    get('timeline').value=.401;
    get('timeline').dispatchEvent(new Event('input'));
    await wait(()=>get('clock').textContent==='0.400 s' && get('speed').textContent.includes('m/s'));
    const result={focal:get('cal').textContent,points:parseInt(get('count').textContent,10),
      speed:parseFloat(get('speed').textContent), xyz:get('xyz').textContent.split('/').map(Number),
      rms:parseFloat(get('error').textContent)};
    document.getElementById('language-switch').click();
    result.english=link.textContent;result.flights=get('fit').textContent;
    await fetch('/result',{method:'POST',body:JSON.stringify(result)});
  } catch(e) { await fetch('/result',{method:'POST',body:JSON.stringify({error:String(e)})}); }
}

async function main() {
  const dist=path.resolve(__dirname,'../dist'),profile=await mkdtemp(path.join(os.tmpdir(),'rtl-video-'));
  let finish,fail;
  const result=new Promise((resolve,reject)=>{finish=resolve;fail=reject;});
  const server=http.createServer(async(req,res)=>{
    try {
      if(req.url==='/result' && req.method==='POST') {
        let body='';for await(const chunk of req) body+=chunk;
        res.end(); finish(JSON.parse(body));return;
      }
      const uri=new URL(req.url,'http://localhost').pathname;
      const file=path.resolve(dist,'.'+(uri==='/'?'/index.html':uri));
      if(!file.startsWith(dist+path.sep)) {res.writeHead(404).end();return;}
      let data=await readFile(file);
      if(uri==='/') data=data.toString().replace('</body>','<script>window.addEventListener("load",'+exercisePage.toString()+')</script></body>');
      const types={'.html':'text/html; charset=utf-8','.js':'application/javascript','.css':'text/css','.mp4':'video/mp4','.svg':'image/svg+xml'};
      res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream'}).end(data);
    } catch {res.writeHead(404).end();}
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const url='http://127.0.0.1:'+server.address().port+'/?lang=zh';
  const chrome=spawn(process.env.CHROME_BIN||'google-chrome',[
    '--headless','--no-sandbox','--disable-dev-shm-usage','--disable-background-timer-throttling',
    '--user-data-dir='+profile,'--window-size=390,820',url],{stdio:'ignore'});
  chrome.on('error',fail);
  chrome.once('exit',code=>fail(Error('Chrome exited before reporting results ('+code+')')));
  const timeout=setTimeout(()=>fail(Error('Browser video check timed out')),100000);
  try {
    const r=await result;
    assert.ok(!r.error,r.error);assert.match(r.focal,/f = 11[0-9]{2} px/);
    assert.ok(r.points>=15,JSON.stringify(r)); assert.equal(r.english,'Video reconstruction');assert.equal(r.flights,'1 fitted flight');
    // Independently generated clip at 0.400 s, SI units. Tolerate decoding and sampling variation.
    assert.ok(Math.abs(r.xyz[2]-.894)<.08 && r.speed>2 && r.speed<3.3 && r.rms<2,JSON.stringify(r));
    console.log('Synthetic video through production UI',r);
  } finally {
    clearTimeout(timeout);server.close();server.closeAllConnections();
    if(chrome.pid && chrome.exitCode===null && chrome.signalCode===null) {
      const exited=once(chrome,'close');chrome.kill();await exited;
    }
    await rm(profile,{recursive:true,force:true,maxRetries:4});
  }
}
main().catch(err=>{console.error(err);process.exitCode=1;});
