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
  const studio=document.getElementById('video-workspace');
  const wait = async (condition, step) => {
    const end=performance.now()+60000;
    while(!condition()) {
      if(performance.now()>end) throw Error(step+' timed out: '+studio.dataset.analysis+' · '+get('message').textContent);
      await new Promise(resolve=>setTimeout(resolve,50));
    }
  };
  function upload(blob, filename) {
    const files=new DataTransfer();
    files.items.add(new File([blob],filename,{type:blob.type || 'video/mp4'}));
    const input=get('file');
    input.files=files.files;
    input.dispatchEvent(new Event('change',{bubbles:true}));
  }
  const requests=()=>fetch('/ai-requests').then(r=>r.json());
  async function checkAI(defaultLoads) {
    const selector=get('detector'), status=get('ai-status');
    const before=await requests();
    if(selector.value!=='classic' || ['model','table','wasm'].some(key=>before[key]!==defaultLoads[key]))
      throw Error('Standard detection requested AI assets');

    // The fixture serves uncached model weights so failures can be exercised on a new scan.
    await fetch('/block-ball',{method:'POST',body:'on'});
    selector.value='ai';
    selector.dispatchEvent(new Event('change',{bubbles:true}));
    await wait(()=>status.dataset.mode==='fallback','A blocked AI model falls back to classic detection');
    await wait(()=>studio.dataset.analysis==='complete','Classic fallback fits the reference clip');
    if(status.hidden || !status.textContent.trim() || (await requests()).blocked===0) {
      throw Error('Missing model failure feedback');
    }
    await fetch('/block-ball',{method:'POST',body:'off'});
    await fetch('/block-table',{method:'POST',body:'on'});
    get('auto').click();
    await wait(()=>status.dataset.mode==='ai' && status.dataset.table==='fallback','Ball AI remains active after table model failure');
    await wait(()=>['complete','partial'].includes(studio.dataset.analysis),'Table fallback finishes the reference clip');
    if(!(await requests()).blockedTable) throw Error('Blocked table model was never requested');

    await fetch('/block-table',{method:'POST',body:'off'});
    get('auto').click();
    await wait(()=>status.dataset.mode==='ai','WASM model loads for retry');
    await wait(()=>['complete','partial'].includes(studio.dataset.analysis),'AI finishes the reference clip');
    const after=await requests();
    if(status.dataset.mode!=='ai' || status.dataset.table!=='ai' || !after.model || !after.wasm || !after.table) {
      throw Error('AI models did not run to completion: '+JSON.stringify({requests:after,mode:status.dataset.mode,table:status.dataset.table}));
    }
    return {assetRequests:after,status:status.textContent};
  }
  async function recordVideo(width,height,draw) {
    const canvas=document.createElement('canvas');
    canvas.width=width;canvas.height=height;
    const ctx=canvas.getContext('2d'),stream=canvas.captureStream(0);
    const track=stream.getVideoTracks()[0],chunks=[];
    const recorder=new MediaRecorder(stream,{mimeType:'video/webm;codecs=vp8',videoBitsPerSecond:8000000});
    recorder.ondataavailable=e=>chunks.push(e.data);
    const stopped=new Promise(resolve=>{recorder.onstop=resolve;});
    recorder.start();
    for(let i=0;i<10;i++) {
      draw(ctx,i);
      track.requestFrame();await new Promise(resolve=>setTimeout(resolve,50));
    }
    recorder.stop();await stopped;track.stop();
    return new Blob(chunks,{type:recorder.mimeType});
  }
  function drawTables(ctx,i) {
    ctx.fillStyle=i%2?'#594236':'#574335';ctx.fillRect(0,0,960,540);
    function table(colour,points,tape) {
      ctx.fillStyle=colour;ctx.strokeStyle='#ebebe5';ctx.lineWidth=3;
      ctx.beginPath();for(const p of points)ctx.lineTo(...p);
      ctx.closePath();ctx.fill();ctx.stroke();
      ctx.beginPath();ctx.moveTo(...tape[0]);ctx.lineTo(...tape[1]);ctx.stroke();
    }
    table('#215585',[[24,169],[237,169],[190,63],[71,63]],[[41,89],[220,89]]);
    // Known 830 px pinhole, eye [-4.2,0,1.65] m. Neutral rails require
    // another search even when a blue table has already been located.
    table('#444444',[[285,398],[675,398],[589,198],[371,198]],[[310,244],[650,244]]);
    if(i===4 || i===5) {ctx.fillStyle='#b24636';ctx.fillRect(235,286,139,146);}
    // Stationary 40 mm reference at (-.96,.15,.02), next to the near end.
    ctx.fillStyle='#d9d9d9';ctx.beginPath();ctx.arc(446,346,4.6,0,2*Math.PI);ctx.fill();
  }
  async function readFit() {
    await wait(()=>['complete','partial','error'].includes(studio.dataset.analysis),'Automatic reconstruction');
    if(studio.dataset.analysis!=='complete') throw Error('Reference clip: '+get('message').textContent);
    get('timeline').value=.401;
    get('timeline').dispatchEvent(new Event('input'));
    await wait(()=>get('clock').textContent==='0.400 s' && get('speed').textContent.includes('m/s'),'Replay');
    return {name:get('name').textContent,focal:get('cal').textContent,
      points:parseInt(get('count').textContent,10),speed:parseFloat(get('speed').textContent),
      xyz:get('xyz').textContent.split('/').map(Number),rms:parseFloat(get('error').textContent)};
  }
  async function checkTableDirection(camera,points) {
    const geometry=window.RubberVideoGeometry,autocal=window.RubberVideoAutoCal;
    get('corrections').open=true;
    const overlay=get('overlay');
    const tape=[-.6,.6].map(y=>geometry.project(camera.cal,[0,y,.1525]));
    const original=autocal.fromMarkedTape;
    let marked;
    autocal.fromMarkedTape=(...args)=>(marked=original(...args));
    try {
      get('rotate').click();
      if(parseInt(get('count').textContent,10)!==points || studio.dataset.analysis==='scanning')
        throw Error('Changing the table orientation must preserve the tracked ball centres');
      get('net-line').click();
      const bounds=overlay.getBoundingClientRect();
      for(const [u,v] of tape)overlay.dispatchEvent(new MouseEvent('click',{
        clientX:bounds.x+bounds.width*u/overlay.width,clientY:bounds.y+bounds.height*v/overlay.height
      }));
      if(!marked?.cal.camera) throw Error('Two net clicks must recover the short edges: '+get('message').textContent);
      await wait(()=>get('cal').textContent.includes('RMS') && studio.dataset.analysis==='complete','Recalculate flight after marking the net');
      const fit=await readFit();
      if(fit.points!==points || Math.abs(fit.xyz[2]-.894)>.08)
        throw Error('The corrected orientation changed the tracked ball centres or recovered height');
    } finally {
      autocal.fromMarkedTape=original;
      get('corrections').open=false;
    }
  }
  async function checkPreviewRates() {
    const player=get('player'), selector=get('rate');
    function changeRate(rate) {selector.value=String(rate);selector.dispatchEvent(new Event('change'));}
    if(selector.disabled || selector.value!=='1') throw Error('Preview speed must start at 1×');
    const [start,end]=get('flights').value.split(' ').map(Number);
    const pos=start+.2*(end-start);
    get('timeline').value=pos;get('timeline').dispatchEvent(new Event('input'));
    await wait(()=>!player.seeking && Math.abs(parseFloat(get('clock').textContent)-pos)<.03,'Seek within flight');
    const before=player.currentTime, image=get('scene').toDataURL();
    changeRate(.25);
    if(!player.paused || player.currentTime!==before || player.playbackRate!==.25)
      throw Error('Changing speed while paused moved the video');
    get('play').click();
    await wait(()=>player.currentTime>before+.10 && !player.paused,'Slow video preview');
    if(get('scene').toDataURL()===image || Math.abs(parseFloat(get('clock').textContent)-player.currentTime)>.07)
      throw Error('3D preview and video did not advance together');
    changeRate(2);
    if(player.paused || player.playbackRate!==2) throw Error('Could not change speed during playback');
    get('play').click();
    await wait(()=>player.paused,'Pause preview');
    get('replay-flight').click();
    await wait(()=>player.paused && !player.seeking && Math.abs(player.currentTime-end)<.003,'Stop fast replay at flight end');
    changeRate(.5);
  }
  async function returnToVideo() {
    document.getElementById('video-mode').click();
    await wait(()=>!studio.hidden && !get('picks').hidden && !get('to-single').disabled,'Return to analysed video');
  }
  async function checkSingleImport(file) {
    const id=key=>document.getElementById(key);
    function impact() {
      const detail={};document.dispatchEvent(new CustomEvent('rubberbox:inspect-motion',{detail}));return detail.hit;
    }
    get('to-single').click();
    await wait(()=>!id('single-workspace').hidden && location.hash==='#main','Import into single-shot lab');
    const first=impact();
    if(!first || Math.abs(Math.hypot(...first.before.v)-file.speed)>.04 || Math.abs(first.before.p[2]-file.xyz[2])>.025)
      throw Error('Imported single-shot intake differs from the video state');
    if(!id('single-video-source').textContent.includes(file.name)) throw Error('Single-shot lab lost the video name');
    const changeChoice=value=>{
      const spin=id('single-video-spin');
      spin.value=value;spin.dispatchEvent(new Event('change',{bubbles:true}));
    };
    if(id('single-video-spin')) {
      changeChoice('1');
      if(Math.hypot(...impact().before.w.map((v,i)=>v-first.before.w[i]))<1)
        throw Error('Changing a spin candidate kept the original spin');
      changeChoice('0');
      if(Math.hypot(...impact().before.v.map((v,i)=>v-first.before.v[i]))>.0001)
        throw Error('Selecting the replay candidate did not restore the original velocity');
    }
    id('tab-rubber').click();
    const rubber=id('rubber-type');
    rubber.value=rubber.value==='long'?'inverted':'long';rubber.dispatchEvent(new Event('change',{bubbles:true}));
    await wait(()=>Math.hypot(...impact().after.v.map((v,i)=>v-first.after.v[i]))>.005,'Rubber changes the imported return');
    const second=impact();
    if(['p','v','w'].some(k=>second.before[k].some((v,i)=>Math.abs(v-first.before[k][i])>1e-7)))
      throw Error('Changing the rubber altered the imported intake');
    await returnToVideo();
    if(get('name').textContent!==file.name || get('rate').value!=='0.5')
      throw Error('Returning to the video lost the source or chosen playback speed');
    get('to-rally').click();
    await wait(()=>location.hash==='#rally-video' && parseFloat(id('rally-ball-speed').textContent)>0,
      'An accepted flight exposes its reconstructed speed in rallies');
    if(!id('rally-description').textContent.includes(file.name)) throw Error('Rally import lost the video name');
    const timeline=id('rally-timeline'), originalEnd=Number(timeline.max), predict=id('rally-predict-rest');
    if(predict.hidden || predict.disabled || predict.getAttribute('aria-pressed')!=='false')
      throw Error('A fresh video import should offer a forecast from the last flight');
    predict.click();
    await wait(()=>Number(timeline.max)>originalEnd && !id('rally-rest').hidden,'Extend final video flight');
    id('rally-rest').click();
    await wait(()=>id('rally-phase').textContent.includes('预测') && id('rally-phase').textContent.includes('静止') &&
      parseFloat(id('rally-ball-speed').textContent)===0 && parseFloat(id('rally-ball-spin').textContent)===0,
      'Predicted ball stops translating and rotating');
    predict.click();
    if(Number(timeline.max)!==originalEnd || !id('rally-floor-times').hidden)
      throw Error('Closing the forecast must restore the video timeline');
    const contact=id('rally-video-trial');
    if(!contact) throw Error('The reference video should offer a simulated receive');
    contact.click();
    await wait(()=>location.hash==='#rally-trial' && id('rally-edit-status').textContent.includes('模拟'),
      'Start a simulated return from the imported rally');
    const start=impact();
    if(!start?.before || !start.before.w.every(Number.isFinite)) throw Error('Simulated rally lost the video contact');
    await returnToVideo();
  }
  async function checkRallyGaps() {
    const id=key=>document.getElementById(key);
    const spans=Array.from(get('flights').options,o=>o.value.split(' ').map(Number));
    get('to-rally').click();
    await wait(()=>!id('rally-workspace').hidden && location.hash==='#rally-video','Import into the rally lab');
    await wait(()=>id('rally-picked').options.length===spans.length && id('rally-shot-panel').textContent.includes('估计球路'),
      'Reconstructed flights in the rally inspector');
    const timeline=id('rally-timeline');
    timeline.value=(spans[0][1]+spans[1][0])/2-spans[0][0];
    timeline.dispatchEvent(new Event('input',{bubbles:true}));
    await wait(()=>id('rally-phase').textContent==='球路缺口' && id('rally-ball-speed').textContent==='—',
      'No fabricated state in the gap between flights');
    await returnToVideo();
  }
  async function checkFailedFit(count,splitIntoThreeFlights) {
    const NativeWorker=window.Worker, geometry=window.RubberVideoGeometry, original=geometry.fitPhysicalGroups;
    const broken=URL.createObjectURL(new Blob(["self.onmessage=()=>{throw Error('Injected worker fit failure')}"],{type:'text/javascript'}));
    const originalAnalyze=window.RubberVideoEvents.analyze;
    let workers=0,fallbacks=0;
    try {
      window.RubberVideoEvents.analyze=splitIntoThreeFlights;
      window.Worker=class extends NativeWorker {
        constructor(url,options) {
          const fit=options?.name==='video-flight-fit';
          super(fit?broken:url,options);
          if(fit)workers++;
        }
      };
      geometry.fitPhysicalGroups=()=>{fallbacks++;throw Error('Injected main-thread fit failure');};
      get('auto').click();
      await wait(()=>studio.dataset.analysis==='partial' && get('message').textContent.includes('二维观测已保留'),
        'Both solvers failed but the analysis retained its observations');
      if(!workers || !fallbacks || parseInt(get('count').textContent,10)!==count ||
         get('auto').disabled || get('editor-panel').hidden || get('next').disabled || get('flights').options.length)
        throw Error('Solver failure lost points, exposed an old flight, or locked editing');
      document.getElementById('language-switch').click();
      await wait(()=>get('message').textContent.includes('2D observations'),'English solver failure message');
      document.getElementById('language-switch').click();
      get('editor-panel').open=true;
      await wait(()=>!!get('points-range'),'Open the editor after a solver failure');
      get('points-from').value=0;get('points-to').value=.15;get('points-range').click();
      await wait(()=>!get('points-delete').disabled,'Select retained observations');
      get('points-delete').click();
      await wait(()=>parseInt(get('count').textContent,10)<count && get('message').textContent.includes('二维观测已保留'),
        'Edit retained observations despite repeated solver failure');
      get('points-undo').click();
      await wait(()=>parseInt(get('count').textContent,10)===count,'Undo edit after fit failure');
      get('editor-panel').open=false;
    } finally {
      window.Worker=NativeWorker;geometry.fitPhysicalGroups=original;URL.revokeObjectURL(broken);
      window.RubberVideoEvents.analyze=originalAnalyze;
    }
  }
  async function checkPointEdits() {
    document.querySelector('#vid-editor-panel > summary').click();
    await wait(()=>get('points-range'),'Open observation editor');
    const snapshot=()=>['count','uv','speed','xyz','fit','error','landing'].map(k=>get(k).textContent);
    if(!Number.isFinite(parseFloat(get('uv').textContent))) {
      get('next').click();
      await wait(()=>Number.isFinite(parseFloat(get('uv').textContent)),'Seek to a detected observation');
    }
    const before=snapshot(),u=parseFloat(before[1]),t=parseFloat(get('clock').textContent);
    get('points-from').value=t-.10;get('points-to').value=t+.10;get('points-range').click();
    await wait(()=>!get('points-offset').disabled,'Select a time range');
    get('points-du').value=5;get('points-dv').value=0;get('points-offset').click();
    await wait(()=>Math.abs(parseFloat(get('uv').textContent)-u-5)<.12,'Move selected points');
    const moved=snapshot();
    get('points-delete').click();
    await wait(()=>parseInt(get('count').textContent,10)<parseInt(before[0],10)-1,'Delete selected points');
    const removed=parseInt(before[0],10)-parseInt(get('count').textContent,10);
    get('points-undo').click();
    await wait(()=>JSON.stringify(snapshot())===JSON.stringify(moved),'Undo batch deletion');
    get('points-undo').click();
    await wait(()=>JSON.stringify(snapshot())===JSON.stringify(before),'Restore original reconstruction');
    return removed;
  }
  try {
    const link=document.getElementById('video-mode');
    link.click();
    await wait(()=>link.getAttribute('aria-current')==='page','Video workspace');
    const selector=get('detector'), initial=await requests();
    if(selector.value!=='ai' || initial.model || initial.table || initial.wasm)
      throw Error('A fresh workspace should select AI and wait for a video before loading it');
    if([...selector.options].map(o=>o.textContent).join('|')!==
        'BallNet 双头时序 CNN + TableNet|BallNet 单头时序 CNN + TableNet|帧差与圆斑 + 球台边线与颜色')
      throw Error('The selector should identify all three algorithms in Chinese');
    let camera;
    const select=window.RubberVideoAutoCal.select;
    window.RubberVideoAutoCal.select=(...args)=>{
      const result=select(...args);
      if(result.ok) camera=result;
      return result;
    };
    const partition=window.RubberVideoShots.partition;
    let partitionChecks=0;
    window.RubberVideoShots.partition=(probes,...args)=>{
      if(new Set(probes.map(p=>p.t)).size!==probes.length)
        throw Error('Repeated calibration timestamp counted as independent evidence');
      partitionChecks++;
      return partition(probes,...args);
    };
    const response=await fetch('videos/video-calibration.mp4');
    if(!response.ok) throw Error('Reference file could not be loaded');
    const clip=await response.blob();
    upload(clip,'default-upload.mp4');
    await wait(()=>get('name').textContent==='default-upload.mp4' && ['complete','partial'].includes(studio.dataset.analysis),'First upload with default detector');
    const multiple=await recordVideo(960,540,drawTables);
    const mainTable=()=>camera?.corners.some(([x,y])=>Math.hypot(x-285,y-398)<6);
    async function checkLargest() {
      camera=null;
      upload(multiple,'two-tables.webm');
      await wait(()=>get('name').textContent==='two-tables.webm' &&
        ['complete','partial'].includes(studio.dataset.analysis),'Two-table recording');
      if(!mainTable()) throw Error(selector.value+' missed the larger table '+JSON.stringify(camera?.corners));
    }
    const defaultLoads=await requests(), status=get('ai-status');
    if(status.dataset.mode!=='ai' || status.dataset.table!=='ai' || !defaultLoads.model || !defaultLoads.table || !defaultLoads.wasm)
      throw Error('Both AI models must run on the first upload without changing the detector');
    selector.value='classic';
    selector.dispatchEvent(new Event('change',{bubbles:true}));
    await wait(()=>studio.dataset.analysis==='complete','Switch to standard detection');
    get('demo').click();
    await wait(()=>get('name').textContent!=='default-upload.mp4' && get('name').textContent.length>0,'Demo load');
    const demo=await readFit();
    await checkPreviewRates();
    // A two-exposure interval can support a physical candidate while leaving spin ambiguous.
    const analyze=window.RubberVideoEvents.analyze;
    const fitGroups=window.RubberVideoGeometry.fitPhysicalGroups;
    function splitIntoThreeFlights(...args) {
      const result=analyze(...args);
      const longest=result.groups.reduce((a,b)=>a.length>=b.length?a:b,[]);
      const groups=[0,Math.floor(longest.length/2),longest.length-2].map(i=>longest.slice(i,i+2));
      return {...result,groups};
    }
    try {
      window.RubberVideoEvents.analyze=splitIntoThreeFlights;
      // The three intervals must run in the real worker, without a main-thread retry.
      window.RubberVideoGeometry.fitPhysicalGroups=()=>{throw Error('Multi-flight fit did not run in the worker');};
      get('auto').click();
      await wait(()=>studio.dataset.analysis==='partial' && get('flights').options.length>0,'Estimated path replay');
      if(!get('flights').selectedOptions[0].textContent.includes('估计球路') || get('picks').hidden ||
         get('speed').textContent.includes('m/s') || get('error').textContent.includes('px'))
        throw Error('Estimated replay must expose a segment without reporting a physics fit');
      await wait(()=>!get('spin-panel').hidden && get('spin-trials').rows.length>1,'The selected flight exposes alternative spins');
      if(!get('spin-summary').textContent.includes('不足以区分')) throw Error('Two exposures cannot identify spin');
      await checkRallyGaps();
    } finally {
      window.RubberVideoEvents.analyze=analyze;
      window.RubberVideoGeometry.fitPhysicalGroups=fitGroups;
    }
    upload(clip,'superseded.mp4');
    await wait(()=>get('name').textContent==='superseded.mp4' && studio.dataset.analysis==='scanning','File scan start');
    get('stop').click();
    await wait(()=>studio.dataset.analysis==='stopped','Stop requested by user');
    get('auto').click();
    await wait(()=>studio.dataset.analysis==='scanning','Restart after stop');
    upload(new Blob(['undecodable video']),'broken.mp4');
    await wait(()=>studio.dataset.analysis==='error' && get('name').textContent==='broken.mp4','File replacement');
    if(parseInt(get('fit').textContent,10)>0 || get('speed').textContent.includes('m/s')) {
      throw Error('A replaced video retained the previous flight');
    }

    // The smaller table remains clear for the entire recording. Every frame
    // of the larger table loses one different corner to an opaque foreground.
    const blocked=await recordVideo(960,540,(ctx,i)=>{
      drawTables(ctx,0);
      const [x,y]=[[285,398],[675,398],[589,198],[371,198]][Math.floor(i/2)%4];
      ctx.fillStyle='#a53e31';
      ctx.fillRect(x-40,y-40,80,88);
    });
    camera=null;
    upload(blocked,'covered-table.webm');
    await wait(()=>get('name').textContent==='covered-table.webm' &&
      ['complete','partial'].includes(studio.dataset.analysis),'Table with a moving occlusion');
    const targets=[[285,398],[675,398],[589,198],[371,198]];
    if(!targets.every(([u,v])=>camera?.corners.some(([x,y])=>Math.hypot(x-u,y-v)<7)))
      throw Error('Lost the larger table under occlusion '+JSON.stringify(camera?.corners));

    await checkLargest();
    get('player').currentTime=0;
    await wait(()=>!get('player').seeking,'First frame with both tables');
    camera=null;
    get('find').click();
    if(!mainTable()) throw Error('Single-frame calibration missed the larger table '+JSON.stringify(camera?.corners));
    for(const [key,value] of Object.entries({focal:830,cx:480,cy:270,k1:0})) {
      get(key).value=value;get(key).dispatchEvent(new Event('input'));
    }
    get('lens-save').click();get('lens-reset').click();get('lens-load').click();
    if(get('focal').value!=='830' || get('cy').value!=='270') throw Error('Cannot load camera intrinsics');
    get('confirm').click();
    if(!get('cal').textContent.includes('830 px')) throw Error('Known focal length was not used');
    get('environment').click();
    if(!get('environment-status').textContent.includes('kg/m³')) throw Error('Missing shot conditions');
    get('environment-clear').click();
    if(!get('environment-clear').disabled) throw Error('Conditions were not reset');
    // MediaRecorder timestamps depend on the runner's rendering cadence.
    // Sample three distinct decoded exposures, even on a variable-rate WebM.
    const overlay=get('overlay'), player=get('player'), times=[];
    const duration=Number(get('timeline').max);
    await window.RubberVideoReader.read(multiple,player,0,0,duration,new AbortController().signal,
      (_,t)=>{if(!times.length || t-times.at(-1)>.002)times.push(t);});
    // A WebM without a final frame duration can end exactly at its last
    // timestamp. The shot is a half-open interval, so stay inside it.
    if(times.length<4)throw Error('Too few stationary reference frames '+JSON.stringify(times));
    const observations=new Map();
    for(let i=0;i+1<times.length;i++) {
      let settled=false;
      player.addEventListener('seeked',()=>{settled=true;},{once:true});
      player.currentTime=(times[i]+times[i+1])/2;
      await wait(()=>settled && !player.seeking && !get('reference').disabled,'Seek to stationary reference');
      // The compositor can still be showing the previous frame at seeked.
      // Never click on or count an exposure a second time.
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      const stamp=get('clock').textContent;
      if(observations.has(stamp))continue;
      get('reference').click();
      const bounds=overlay.getBoundingClientRect();
      // MouseEvent truncates coordinates to CSS pixels. On a narrow phone
      // one CSS pixel can be three source pixels on a nine-pixel ball.
      overlay.dispatchEvent(new MouseEvent('click',{clientX:Math.round(bounds.x+bounds.width*446/960),
        clientY:Math.round(bounds.y+bounds.height*346/540)}));
      const status=get('reference-status').textContent, notice=get('message').textContent;
      observations.set(stamp,{status,notice});
      if(status.includes('px'))break;
      // VP8 may blur a small circle on an individual frame. Only advance
      // past an accepted sample or an explicit rejection of its contour.
      if(!notice.includes('已采样') && !notice.includes('轮廓清晰'))break;
    }
    if(observations.size<3 || !get('reference-status').textContent.includes('px'))
      throw Error('Missing diameter calibration '+JSON.stringify([...observations]));
    get('reference-clear').click();
    if(!get('reference-clear').disabled) throw Error('Reference samples were not cleared');

    upload(await recordVideo(96,64,(ctx,i)=>{
      ctx.fillStyle=i%2?'#303030':'#343434';ctx.fillRect(0,0,96,64);
    }),'empty-room.webm');
    await wait(()=>studio.dataset.analysis==='partial' && get('name').textContent==='empty-room.webm','No table in camera recording');
    if(parseInt(get('fit').textContent,10)!==0 || get('speed').textContent.includes('m/s')) {
      throw Error('A video without a ball produced a 3D flight');
    }
    upload(clip,'training-clip.mp4');
    await wait(()=>get('name').textContent==='training-clip.mp4','File selection');
    const file=await readFit();
    if(get('rate').value!=='0.5' || get('player').playbackRate!==.5)
      throw Error('Loading the next video lost the selected preview speed');
    await checkTableDirection(camera,file.points);
    await checkSingleImport(file);
    const editedPoints=await checkPointEdits();
    await checkFailedFit(file.points,splitIntoThreeFlights);
    get('auto').click();
    await readFit();
    document.getElementById('language-switch').click();
    if(!get('rate').labels[0].textContent.includes('Playback speed')) throw Error('Missing English preview speed label');
    const flights=get('fit').textContent, ai=await checkAI(defaultLoads);
    await checkLargest();
    if(status.dataset.mode!=='ai' || status.dataset.table!=='ai') throw Error('Two-table AI analysis fell back');
    const algorithms=[...selector.options].map(o=>o.textContent);
    selector.value='ai-original';
    selector.dispatchEvent(new Event('change',{bubbles:true}));
    await wait(()=>['complete','partial'].includes(studio.dataset.analysis),'Single-head BallNet finishes');
    if(!(await requests()).original || status.dataset.mode!=='ai' || status.dataset.table!=='ai')
      throw Error('Selecting the single-head model must request its own weights');
    if(!partitionChecks) throw Error('No calibration probe timestamps were checked');
    const result={demo,file,editedPoints,ai,english:link.textContent,flights,algorithms};
    await fetch('/result',{method:'POST',body:JSON.stringify(result)});
  } catch(e) { await fetch('/result',{method:'POST',body:JSON.stringify({error:String(e)})}); }
}

// Run the actual single-frame model and HTML media-element path in a fresh
// browser; removing these APIs before Studio starts forces presentation callbacks.
async function exercisePlaybackFallback() {
  const get=id=>document.getElementById('vid-'+id);
  const studio=document.getElementById('video-workspace');
  try {
    if(window.VideoDecoder || window.VideoFrame || !HTMLVideoElement.prototype.requestVideoFrameCallback)
      throw Error('The browser did not enter the playback compatibility test');
    let balls=0,tables=0;
    const create=window.RubberVideoAI.create;
    window.RubberVideoAI.create=async options=>{
      const tracker=await create(options);
      return {...tracker,
        detect(...args){balls++;return tracker.detect(...args);},
        async tableMask(...args){const mask=await tracker.tableMask(...args);tables++;return mask;}
      };
    };
    document.getElementById('video-mode').click();
    if(get('detector').value!=='ai') throw Error('Expected AI to be selected on first visit');
    get('demo').click();
    const deadline=performance.now()+45000;
    while(!['complete','partial','error'].includes(studio.dataset.analysis)) {
      if(performance.now()>deadline) throw Error('Playback analysis timed out');
      await new Promise(resolve=>setTimeout(resolve,50));
    }
    const status=get('ai-status');
    const report={analysis:studio.dataset.analysis,points:parseInt(get('count').textContent,10),
      balls,tables,mode:status.dataset.mode,table:status.dataset.table,status:status.textContent};
    await fetch('/result',{method:'POST',body:JSON.stringify(report)});
  } catch(e) {await fetch('/result',{method:'POST',body:JSON.stringify({error:String(e)})});}
}

async function main(playbackOnly=false) {
  const dist=path.resolve(__dirname,'../dist'),profile=await mkdtemp(path.join(os.tmpdir(),'rtl-video-'));
  let finish,fail;
  const result=new Promise((resolve,reject)=>{finish=resolve;fail=reject;});
  const aiRequests={model:0,original:0,table:0,wasm:0,blocked:0,blockedTable:0};
  let blockBall=false,blockTable=false;
  const server=http.createServer(async(req,res)=>{
    try {
      if(req.url==='/result' && req.method==='POST') {
        let body='';for await(const chunk of req) body+=chunk;
        res.end(); finish(JSON.parse(body));return;
      }
      const uri=new URL(req.url,'http://localhost').pathname;
      if(uri==='/ai-requests') {
        res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(aiRequests));return;
      }
      if((uri==='/block-ball' || uri==='/block-table') && req.method==='POST') {
        let command='';for await(const chunk of req) command+=chunk;
        if(uri==='/block-ball') blockBall=command==='on'; else blockTable=command==='on';
        res.end();return;
      }
      if(uri.endsWith('/ballnet.onnx')) {
        if(blockBall) {aiRequests.blocked++;res.writeHead(503,{'Cache-Control':'no-store'}).end();return;}
        aiRequests.model++;
      }
      if(uri.endsWith('/ballnet-original.onnx')) aiRequests.original++;
      if(uri.endsWith('/tablenet.onnx')) {
        if(blockTable) {aiRequests.blockedTable++;res.writeHead(503,{'Cache-Control':'no-store'}).end();return;}
        aiRequests.table++;
      }
      if(uri.endsWith('.onnx')) res.setHeader('Cache-Control','no-store');
      if(uri.endsWith('.wasm')) aiRequests.wasm++;
      const file=path.resolve(dist,'.'+(uri==='/'?'/index.html':uri));
      if(!file.startsWith(dist+path.sep)) {res.writeHead(404).end();return;}
      let data=await readFile(file);
      if(uri==='/') {
        const exercise=playbackOnly?exercisePlaybackFallback:exercisePage;
        data=data.toString().replace('</body>','<script>window.addEventListener("load",'+exercise.toString()+')</script></body>');
        if(playbackOnly) data=data.replace('<head>','<head><script>delete window.VideoDecoder;delete window.VideoFrame;</script>');
      }
      const types={'.html':'text/html; charset=utf-8','.js':'application/javascript','.mjs':'application/javascript','.wasm':'application/wasm','.css':'text/css','.mp4':'video/mp4','.svg':'image/svg+xml'};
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
  const timeout=setTimeout(()=>fail(Error('Browser video check timed out')),200000);
  try {
    const r=await result;
    assert.ok(!r.error,r.error);
    if(playbackOnly) {
      assert.ok(['complete','partial'].includes(r.analysis),JSON.stringify(r));
      assert.equal(r.mode,'fallback');assert.equal(r.table,'ai');
      assert.match(r.status,/球心改用常规识别，球台继续使用 AI/);
      assert.equal(r.balls,0);assert.ok(r.tables>0 && r.points>0,JSON.stringify(r));
      console.log('Single-frame AI table detection during HTML video playback',r);
      return;
    }
    assert.equal(r.file.name,'training-clip.mp4');
    assert.equal(r.english,'Video reconstruction');assert.equal(r.flights,'1 physics fit');
    assert.deepEqual(r.algorithms,['Dual-head temporal BallNet + TableNet','Single-head temporal BallNet + TableNet',
      'Frame differencing + table edges/colour']);
    for(const fit of [r.demo,r.file]) {
      assert.match(fit.focal,/f = 11[0-9]{2} px/);
      assert.ok(fit.points>=15,JSON.stringify(fit));
      // Reference state at 0.400 s in SI units, with tolerances for decoding and sampling.
      assert.ok(Math.abs(fit.xyz[2]-.894)<.08 && fit.speed>2 && fit.speed<3.3 && fit.rms<2,JSON.stringify(fit));
    }
    console.log('Automatic reconstruction through demo and file upload',r);
  } finally {
    clearTimeout(timeout);server.close();server.closeAllConnections();
    if(chrome.pid && chrome.exitCode===null && chrome.signalCode===null) {
      const exited=once(chrome,'close');chrome.kill();await exited;
    }
    await rm(profile,{recursive:true,force:true,maxRetries:4});
  }
}
main().then(()=>main(true)).catch(err=>{console.error(err);process.exitCode=1;});
