// Run with Node 18+, Chrome/Chromium and FFmpeg with libx264. Optionally
// set CHROME, FFMPEG and FFPROBE to executable paths, or pass rally IDs.
// Example: node model/render-rallies.cjs loop serve
// Pass --long for 20 strokes and --en for English captions.
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {spawn,execFileSync}=require('node:child_process');
const {once}=require('node:events');
const {finished}=require('node:stream/promises');
const {createHash}=require('node:crypto');

const dist=path.resolve(__dirname,'../dist'),fps=30,width=960,height=540;
const chromePath=process.env.CHROME||'google-chrome';
const ffmpeg=process.env.FFMPEG||'ffmpeg',ffprobe=process.env.FFPROBE||'ffprobe';
const modules=['i18n','en-rallies','contact-data','pip-deformation','strokes','stroke-motion-data','recorded-motion-data','recorded-motion','stroke-motion','physics','scene','rally-extensions','rally-runout','rallies','rally-scene'];

function openChrome(profile) {
  const browser=spawn(chromePath,['--headless=new','--disable-gpu','--disable-dev-shm-usage',
    '--no-sandbox','--disable-background-networking','--no-first-run','--no-default-browser-check',
    '--user-data-dir='+profile,'--remote-debugging-pipe','about:blank'],{stdio:['ignore','ignore','ignore','pipe','pipe']});
  const pending=new Map();let buffer='',sequence=0,session;
  function rejectPending(err){for(const p of pending.values())p.reject(err);pending.clear();}
  browser.on('error',rejectPending);
  browser.on('exit',(code,signal)=>rejectPending(new Error('Chrome exited: '+(code??signal))));
  browser.stdio[4].setEncoding('utf8');
  browser.stdio[4].on('data',chunk=>{
    buffer+=chunk;let boundary;
    while((boundary=buffer.indexOf('\0'))>=0) {
      const packet=JSON.parse(buffer.slice(0,boundary));buffer=buffer.slice(boundary+1);
      const waiter=pending.get(packet.id);if(!waiter) continue;
      pending.delete(packet.id);
      if(packet.error) waiter.reject(new Error(packet.error.message));else waiter.resolve(packet.result);
    }
  });
  function send(method,params={}) {
    return new Promise((resolve,reject)=>{
      const id=++sequence;pending.set(id,{resolve,reject});
      browser.stdio[3].write(JSON.stringify({id,method,params,sessionId:session})+'\0',err=>{
        if(err){pending.delete(id);reject(err);}
      });
    });
  }
  async function evaluate(expression) {
    const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
    if(r.exceptionDetails)throw new Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);
    return r.result.value;
  }
  async function prepare(language) {
    const {targetInfos}=await send('Target.getTargets'),target=targetInfos.find(t=>t.type==='page');
    session=(await send('Target.attachToTarget',{targetId:target.targetId,flatten:true})).sessionId;
    await send('Runtime.enable');
    for(const name of modules)await evaluate(await fs.readFile(path.join(dist,'assets',name+'.js'),'utf8'));
    await evaluate('RubberI18n.setLanguage('+JSON.stringify(language)+')');
    await evaluate(`document.body.innerHTML='<canvas id="movie" width="${width}" height="${height}"></canvas>';
      window.movieCanvas=document.querySelector('#movie');document.fonts.ready.then(()=>true)`);
  }
  return {prepare,evaluate,async close(){
    if(browser.exitCode!=null||browser.signalCode!=null)return;
    const exited=once(browser,'exit');browser.kill();await exited;
  }};
}
function verify(file,frames) {
  const info=JSON.parse(execFileSync(ffprobe,['-v','error','-select_streams','v:0','-show_streams','-show_format',
    '-of','json',file],{encoding:'utf8'})).streams[0];
  if(info.codec_name!=='h264'||info.pix_fmt!=='yuv420p'||info.width!==width||info.height!==height||
      info.avg_frame_rate!==fps+'/1'||Number(info.nb_frames)!==frames)
    throw new Error('Unexpected video stream '+JSON.stringify(info));
  return Number(info.duration);
}
async function copyComplete(source,destination) {
  const temporary=destination+'.part-'+process.pid;
  try {await fs.copyFile(source,temporary);await fs.rename(temporary,destination);}
  finally {await fs.rm(temporary,{force:true});}
}
async function render(browser,id,work,out,extended,language) {
  if(!/^[a-z][a-z0-9_-]*$/.test(id))throw new Error('Invalid rally identifier '+id);
  const name=id+(extended?'-long':'')+(language==='en'?'-en':'');
  const {duration,posterTime,count}=await browser.evaluate(`(()=>{
    const id=${JSON.stringify(id)},variant=${extended?"'long'":"'standard'"};
    window.movieRally=RubberRallies.build(id, {}, undefined, variant);
    const r=window.movieRally;
    if(r.variant!==variant || r.strokes.length!==RubberRallies.strokeCount(id,variant))
      throw Error('Incomplete '+variant+' sequence for '+id);
    return {duration:r.duration,posterTime:r.strokes[${extended?'Math.floor(r.strokes.length / 2)':'1'}]?.t??r.strokes[0]?.t??0,count:r.strokes.length};
  })()`);
  if(!(duration>0 && Number.isFinite(duration)))throw new Error(name+' has no finite duration');
  const frames=Math.max(2,Math.round(duration*fps)),file=path.join(work,name+'.mp4');
  // Sample the terminal state explicitly. The encoded duration is rounded
  // to the nearest 30 fps frame, independently of machine/rendering speed.
  async function frame(t,format) {
    const data=await browser.evaluate(`RubberRallyScene.draw(movieCanvas,movieRally,${t});
      movieCanvas.toDataURL('image/${format}',.86).split(',')[1]`);
    return Buffer.from(data,'base64');
  }
  const encoder=spawn(ffmpeg,['-hide_banner','-loglevel','error','-nostdin','-y','-f','image2pipe','-framerate',String(fps),
    '-vcodec','png','-i','pipe:0','-an','-vf','setsar=1','-c:v','libx264','-profile:v','main','-level','3.1',
    '-pix_fmt','yuv420p','-preset','medium','-crf','19','-movflags','+faststart',file],{stdio:['pipe','ignore','inherit']});
  const done=once(encoder,'close').then(([code])=>{if(code!==0)throw new Error('FFmpeg exited '+code);});
  done.catch(()=>{});
  const inputDone=finished(encoder.stdin);inputDone.catch(()=>{});
  try {
    for(let n=0;n<frames;n++) {
      const pixels=await frame(n===frames-1?duration:n/fps,'png');
      if(encoder.stdin.destroyed)throw new Error('FFmpeg input closed');
      if(!encoder.stdin.write(pixels))await Promise.race([once(encoder.stdin,'drain'),inputDone]);
    }
    encoder.stdin.end();await done;
  }catch(err){encoder.stdin.destroy();encoder.kill();throw err;}
  const seconds=verify(file,frames),poster=path.join(work,name+'.jpg');
  await fs.writeFile(poster,await frame(posterTime,'jpeg'));
  await copyComplete(file,path.join(out,name+'.mp4'));await copyComplete(poster,path.join(out,name+'.jpg'));
  const contents=await fs.readFile(file),sha=createHash('sha256').update(contents).digest('hex');
  console.log(name.padEnd(10),count+' strokes',seconds.toFixed(3)+' s',frames+' frames',contents.length+' bytes',sha);
}
async function main() {
  const work=await fs.mkdtemp(path.join(os.tmpdir(),'rubberbox-rally-render-'));
  const browser=openChrome(path.join(work,'chrome'));
  try {
    const args=process.argv.slice(2),language=args.includes('--en')?'en':'zh';
    await browser.prepare(language);
    const ids=await browser.evaluate('RubberRallies.list.map(r=>r.id)');
    const extended=args.includes('--long'),selected=args.filter(a=>a!=='--long'&&a!=='--en');
    const out=path.join(dist,'videos');await fs.mkdir(out,{recursive:true});
    for(const id of selected.length?selected:ids) {
      if(!ids.includes(id))throw new Error('Unknown rally '+id);
      await render(browser,id,work,out,extended,language);
    }
  }finally{await browser.close();await fs.rm(work,{recursive:true,force:true,maxRetries:3});}
}
main().catch(err=>{console.error(err);process.exitCode=1;});
