// Local video observations keep the original image coordinates and presentation timestamps.
(() => {
  'use strict';
  const $ = id => document.getElementById('vid-' + id);
  const player = $('player'), overlay = $('overlay'), geometry = window.RubberVideoGeometry;
  const detector = window.RubberVideoDetection;
  const replay = window.RubberVideoReplay.create($('scene'), view => { $('view').value = view; });
  const number = (x, digits = 2) => x.toFixed(digits);
  const work = document.createElement('canvas'), ctx = work.getContext('2d', {willReadFrequently:true});
  const marks = ['近左角','近右角','远右角','远左角'];
  const reasons = {
    'corners':'请按顺序重新标记四角。',
    'weak-perspective':'透视太弱，可补标网高中点或输入已知焦距。',
    'camera-mismatch':'相机与标记不一致，请检查四角顺序、焦距和网点。',
    'short-track':'可用观测太少或时间太短。',
    'weak-depth':'深度约束不足，请量取清晰球径或标记真实落台帧。',
    'poor-fit':'轨迹与飞行模型不符，请检查错检、落台和击球帧。',
    'bounce-anchor':'落台点超出台面，请核对标记。',
    'split-flight':'请按击球和落台拆分选段。'
  };
  let sourceRequest = 0, url = '', objectURL = false, ready = false, clock = 0, lastPTS = null, snapshotAvailable = !!window.VideoFrame;
  let corners = [], netTop = null, cal = null, points = [], fits = [], bounces = [];
  let shotStart = 0, shotEnd = Infinity, zoomed = false;
  let mode = '', edge = null, scan = null, rafId = 0, frameCallback = 0, session = 0;
  const sampleNear = (t, tolerance) => {
    let best = null, delta = tolerance;
    for (const p of points) if (Math.abs(p.t-t) <= delta) { best = p; delta = Math.abs(p.t-t); }
    return best;
  };
  // Keep original Chinese UI strings so the shared DOM localizer can switch in either direction.
  function message(text) { $('message').textContent = text; }
  function write(id, value) {
    const el = $(id);
    if (el.textContent !== value) el.textContent = value;
  }
  function enableControls() {
    const editing = ready && !scan;
    for (const id of ['play','timeline','time','zoom','new-shot','find','corners','net','center','diameter','from','to','focal'])
      $(id).disabled = !editing;
    $('track').disabled = !editing || !player.requestVideoFrameCallback;
    $('stop').hidden = !scan;
    for (const id of ['confirm','rotate','reverse']) $(id).disabled = !editing || corners.length !== 4;
    $('net-clear').disabled = !editing || !netTop;
    $('prev').disabled = $('next').disabled = !editing || !points.length;
  }
  function markMode(next) {
    mode = next; edge = null;
    $('frame').toggleAttribute('data-marking', !!mode);
    if (mode) player.pause();
  }
  function zoomTo(uv) {
    zoomed=!!uv;
    let transform='';
    if(uv) {
      const offset=(pos,size)=>-100*Math.min(3,Math.max(0,4*pos/size-.5));
      transform='translate('+offset(uv[0],overlay.width)+'%,'+offset(uv[1],overlay.height)+'%) scale(4)';
    }
    $('layer').style.transform=transform;
    $('zoom').setAttribute('aria-pressed',String(zoomed));
    $('zoom').textContent=zoomed?'显示全图':'局部放大 4×';
    drawOverlay();
  }
  function trackGroups() {
    const groups = [];
    let group = [];
    for (const p of points) {
      if (group.length && p.t-group.at(-1).t > .14) { groups.push(group); group=[]; }
      group.push(p);
      if (p.event !== 'flight') { groups.push(group); group=[p]; }
    }
    if (group.length > 1) groups.push(group);
    return groups.filter(g => g.length >= 2);
  }
  function fit() {
    fits=[]; bounces=[];
    let rejected = '';
    if (cal?.plane) for (const o of points.filter(p=>p.event==='bounce')) {
      const p = cal.camera ? geometry.atHeight(cal,[o.u,o.v],.020) : geometry.tablePoint(cal,[o.u,o.v]);
      if (p && Math.abs(p[0]) <= 1.39 && Math.abs(p[1]) <= .783) bounces.push({t:o.t,p:[p[0],p[1],0]});
      else rejected = 'bounce-anchor';
    }
    if (cal?.camera) for (const group of trackGroups()) {
      // A bounded set of evenly distributed observations leaves the flight endpoints in the fit.
      const n = Math.min(64,group.length);
      const obs = Array.from({length:n}, (_,i)=>group[Math.round(i*(group.length-1)/(n-1))])
        .map(o=>({...o,bounce:o.event==='bounce'}));
      const f = geometry.fitFlight(cal,obs);
      if (f.ok) fits.push(f);
      else rejected = f.reason;
    }
    replay.setData({segments:fits.map(f=>f.samples),bounces});
    const status = fits.length+' 段三维轨迹';
    $('fit').textContent = rejected ? status+' · '+(reasons[rejected] || '无法拟合该段。') : status;
    $('count').textContent = points.length+' 个观测点';
    $('landing').textContent = bounces.map(b => '落台 '+number(b.t,3)+' s · X / Y = '+
      b.p.slice(0,2).map(v=>number(v)).join(' / ')+' m').join('  |  ');
    enableControls(); paint();
  }
  function invalidate() {
    cal=null;
    $('cal').textContent=corners.length===4?'请核对四角并确认。':'等待四角';
    fit();
  }
  function snapshot(video) {
    if (!snapshotAvailable || video.readyState<2) return null;
    try { return new VideoFrame(video); }
    catch { snapshotAvailable=false; return null; }
  }
  function capture(video, source=video) {
    const w=video.videoWidth,h=video.videoHeight;
    const scale=Math.min(1,960/Math.max(w,h));
    const dw=Math.round(w*scale),dh=Math.round(h*scale);
    if (work.width!==dw||work.height!==dh) { work.width=dw;work.height=dh; }
    ctx.drawImage(source,0,0,dw,dh);
    return {frame:ctx.getImageData(0,0,dw,dh),sx:w/dw,sy:h/dh};
  }
  const detail=document.createElement('canvas'), detailCtx=detail.getContext('2d',{willReadFrequently:true});
  function nativeDiameter(source,w,h,u,v,radius) {
    const margin=Math.ceil(2.2*radius+5);
    const x=Math.max(0,Math.floor(u-margin)), y=Math.max(0,Math.floor(v-margin));
    const width=Math.min(w-x,margin*2+1), height=Math.min(h-y,margin*2+1);
    if(detail.width!==width || detail.height!==height) {detail.width=width;detail.height=height;}
    detailCtx.drawImage(source,x,y,width,height,0,0,width,height);
    return detector.measureDiameter(detailCtx.getImageData(0,0,width,height),u-x,v-y,radius);
  }
  function detectCorners() {
    markMode('');
    const {frame,sx,sy}=capture(player);
    const result=detector.detectTable(frame);
    corners=result?result.corners.map(([u,v])=>[u*sx,v*sy]):[];
    netTop=null; invalidate();
    message(result?'已识别四角，请核对编号；1–2 应位于同一条端线。':'未找到完整台面，请手动标四角。');
  }
  function selected() {
    // A paused seek can be inside a frame. Prefer its actual presentation timestamp.
    return sampleNear(lastPTS ?? clock, .002);
  }
  function drawOverlay() {
    const c=overlay.getContext('2d'),w=overlay.width,h=overlay.height;
    c.clearRect(0,0,w,h);
    if (!ready) return;
    const scale=w/Math.max(1,overlay.getBoundingClientRect().width), radius=4*scale;
    function dot(u,v,r,color) {
      c.fillStyle=color; c.beginPath(); c.arc(u,v,r,0,2*Math.PI); c.fill();
    }
    function trace(list,color,width) {
      c.strokeStyle=color;c.lineWidth=width;c.beginPath();
      list.forEach(([u,v],i)=>i?c.lineTo(u,v):c.moveTo(u,v));c.stroke();
    }
    trace(corners.length===4?[...corners,corners[0]]:corners,'#b9f36d',1.6*scale);
    corners.forEach(([u,v],i)=>{
      dot(u,v,2.1*radius,'#254d35');c.fillStyle='white';c.textAlign='center';
      c.font='bold '+12*scale+'px sans-serif';c.fillText(String(i+1),u,v+4*scale);
    });
    if (netTop) dot(...netTop,radius,'#ffc165');
    let previous=null;
    for (const p of points) {
      if (previous && p.t-previous.t<=.14)
        trace([[previous.u,previous.v],[p.u,p.v]],'#60dbddbb',1.2*scale);
      if (p.event!=='flight') dot(p.u,p.v,radius,'#ffc165');
      previous=p;
    }
    const current=selected();
    if(current) {
      c.lineWidth=1.7*scale;c.strokeStyle='#ffe694';c.beginPath();
      c.arc(current.u,current.v,Math.max(radius*1.7,(current.diameterPx||0)/2),0,2*Math.PI);c.stroke();
    }
    if(edge) dot(...edge,radius,'#ffe694');
  }
  function paint() {
    const t=lastPTS ?? clock, o=selected();
    write('clock', number(t,3)+' s'); $('timeline').value=clock;
    if(document.activeElement!==$('time')) $('time').value=number(t,3);
    $('event').disabled=$('delete').disabled=!o || !!scan || !ready || player.seeking;
    for(const id of ['diameter','center','corners','net']) $(id).disabled=!ready || !!scan || player.seeking;
    $('event').value=o?.event || 'flight';
    write('play',window.RubberI18n.t(player.paused?'播放':'暂停'));
    write('uv',o?number(o.u,1)+' / '+number(o.v,1)+' px':'—');
    write('size',o?.diameterPx?number(o.diameterPx,1)+' ± '+number(o.diameterSigmaPx,1)+' px':'—');
    const range=o && geometry.sizePosition(cal,o);
    write('range',range?.ok?number(range.range)+' m ('+number(range.rangeMin)+'–'+number(range.rangeMax)+')':'—');
    const f=fits.find(f=>t>=f.samples[0].t-.00001 && t<=f.samples.at(-1).t+.00001);
    const samples=f?.samples;
    let s=null;
    if(samples) {
      let i=samples.findIndex(p=>p.t>=t);
      s=samples[i<0?samples.length-1:i];
      if(i>0) {
        const a=samples[i-1],r=(t-a.t)/(s.t-a.t),lerp=(x,y)=>x.map((v,k)=>v+(y[k]-v)*r);
        s={p:lerp(a.p,s.p),v:lerp(a.v,s.v)};
      }
    }
    const position=s?.p || (range?.ok ? range.p : null);
    write('xyz',position?position.map(x=>number(x)).join(' / '):'—');
    write('method',window.RubberI18n.t(s?'飞行拟合':range?.ok?'单帧球径估计':''));
    write('speed',s?number(Math.hypot(...s.v))+' m/s':'—');
    write('error',f?number(f.rmsPx)+' px ('+f.inliers+'/'+f.total+')':'—');
    drawOverlay(); replay.setTime(t,range?.ok?range.p:null);
  }
  function upsert(o) {
    const near=sampleNear(o.t,.002);
    if (near) {
      if(near.manual && !o.manual) return;
      Object.assign(near,o);
    } else { points.push(o); points.sort((a,b)=>a.t-b.t); }
  }
  function clearScan() {
    if (!scan) return;
    const job=scan; scan=null;
    clearTimeout(job.watchdog);
    job.decoder.pause(); job.decoder.removeAttribute('src'); job.decoder.load();
    enableControls();
  }
  function resetSource(src,label,revoke) {
    clearScan(); session++;
    if(frameCallback) player.cancelVideoFrameCallback(frameCallback);
    cancelAnimationFrame(rafId); frameCallback=0;
    player.pause(); ready=false;
    if(objectURL) URL.revokeObjectURL(url);
    url=src; objectURL=revoke; corners=[]; netTop=null; points=[]; clock=0; lastPTS=null; shotStart=0;shotEnd=Infinity;
    $('focal').value=''; markMode('');zoomTo(null);invalidate();
    $('empty').hidden=false; $('name').textContent=label; message('正在打开视频…');
    player.src=src; player.load();
  }
  function seek(t) {
    player.pause(); clock=Math.max(0,Math.min(player.duration,t)); lastPTS=null;
    player.currentTime=clock; paint();
  }
  function videoFrames() {
    if(!player.requestVideoFrameCallback) return;
    const id=session;
    function frame(now,meta) {
      if(id!==session) return;
      const shown=snapshot(player);
      lastPTS=shown?shown.timestamp/1e6:meta.mediaTime;
      shown?.close();clock=player.currentTime;
      if(!document.getElementById('video-workspace').hidden) paint();
      frameCallback=player.requestVideoFrameCallback(frame);
    }
    frameCallback=player.requestVideoFrameCallback(frame);
  }
  player.addEventListener('loadeddata',()=>{
    if(!url || ready || !player.videoWidth) return;
    if (!Number.isFinite(player.duration) || player.duration<=0) { message('需要有明确时长的本地视频文件。');return; }
    ready=true; overlay.width=player.videoWidth; overlay.height=player.videoHeight;
    $('frame').style.aspectRatio=player.videoWidth+'/'+player.videoHeight;
    $('frame').style.maxWidth='min(100%, '+number(65*player.videoWidth/player.videoHeight,1)+'vh)';
    $('timeline').max=player.duration; $('from').value=0; $('to').value=Math.min(3,player.duration).toFixed(3);
    $('empty').hidden=true; videoFrames(); detectCorners();
    if (!player.requestVideoFrameCallback) message('当前浏览器仅支持手动标记；请使用支持逐帧时间戳的浏览器自动跟踪。');
  });
  player.addEventListener('error',()=>{ready=false;clearScan();markMode('');enableControls();message('视频解码失败，请使用浏览器支持的视频编码。');});
  player.addEventListener('timeupdate',()=>{
    clock=player.currentTime;
    if(!player.requestVideoFrameCallback || player.paused) paint();
  });
  player.addEventListener('seeked',()=>{
    const current=snapshot(player);
    if(current) {lastPTS=current.timestamp/1e6;current.close();}
    clock=player.currentTime;paint();
  });
  for(const event of ['play','pause','ended']) player.addEventListener(event,()=>{clock=player.currentTime;paint();});
  $('file').onchange=()=>{const f=$('file').files[0]; if(f) {sourceRequest++;resetSource(URL.createObjectURL(f),f.name,true);} $('file').value='';};
  $('demo').onclick=async()=>{
    const request=++sourceRequest;
    const name='video-calibration.mp4';
    try {
      const embedded=JSON.parse(document.getElementById('rally-media').textContent)[name];
      let blob;
      if(embedded) blob=new Blob([Uint8Array.from(atob(embedded),s=>s.charCodeAt(0))],{type:'video/mp4'});
      else {
        const response=await fetch('videos/'+name);
        if(!response.ok) throw Error();
        blob=await response.blob();
      }
      if(request===sourceRequest) resetSource(URL.createObjectURL(blob),'合成标定示例',true);
    } catch { if(request===sourceRequest) message('示例视频未能打开，请重试或导入本地视频。'); }
  };
  $('new-shot').onclick=()=>{
    player.pause();markMode('');zoomTo(null);shotStart=lastPTS ?? clock;shotEnd=Infinity;
    points=[];corners=[];netTop=null;$('focal').value='';
    $('from').value=number(shotStart,3);$('to').value=number(Math.min(player.duration,shotStart+3),3);
    detectCorners();
  };
  $('time').onchange=()=>{if(Number.isFinite($('time').valueAsNumber)) seek($('time').valueAsNumber);};
  $('zoom').onclick=()=>{
    markMode('');
    if(zoomed) zoomTo(null);
    else {markMode('zoom');message('点击画面中需要放大的位置。');}
  };
  $('timeline').oninput=()=>seek(+$('timeline').value);
  $('play').onclick=()=>{markMode(''); if(player.paused) player.play().catch(()=>message('无法播放视频。'));else player.pause();};
  $('find').onclick=detectCorners;
  $('corners').onclick=()=>{corners=[];netTop=null;markMode('corners');invalidate();message('请点击 '+marks[0]);};
  $('rotate').onclick=()=>{corners.push(corners.shift());markMode('');invalidate();};
  $('reverse').onclick=()=>{corners=[corners[0],...corners.slice(1).reverse()];markMode('');invalidate();};
  $('net').onclick=()=>{markMode('net');message('请点击球网顶部中央，位于球台中心正上方。');};
  $('net-clear').onclick=()=>{netTop=null;invalidate();};
  $('focal').oninput=invalidate;
  $('confirm').onclick=()=>{
    markMode('');
    const options={netTop};
    if($('focal').value) options.focalPx=$('focal').valueAsNumber;
    cal=geometry.calibrate(corners,player.videoWidth,player.videoHeight,options);
    const text=cal.camera?'已标定 · f = '+number(cal.camera.focalPx,0)+' px · RMS '+number(cal.camera.rmsPx)+' px':
      (cal.ok?'仅台面映射 · ':'')+(reasons[cal.reason] || '请核对四角并确认。');
    $('cal').textContent=text;message(cal.camera?'可跟踪选段，或暂停后在画面上量取球径。':text); fit();
  };
  $('center').onclick=()=>{markMode('center');message('请点击当前帧的球心。');};
  $('diameter').onclick=()=>{markMode('diameter');message('沿清晰球轮廓的同一直径，依次点击两个相对边缘。');};
  overlay.addEventListener('click',e=>{
    if(!ready || scan || !mode || player.seeking) return;
    const r=overlay.getBoundingClientRect(), uv=[(e.clientX-r.left)*overlay.width/r.width,(e.clientY-r.top)*overlay.height/r.height];
    if(mode==='zoom') {
      markMode('');zoomTo(uv);message('已放大原片，可标记球心或量取球径。');return;
    }
    if(mode==='corners') {
      corners.push(uv); invalidate();
      if(corners.length<4) message('请点击 '+marks[corners.length]);
      else {markMode('');message('请核对四角并确认。');}
    } else if(mode==='net') {
      netTop=uv; markMode('');invalidate(); message('请核对四角并确认。');
    } else {
      const t=lastPTS ?? clock;
      if(t<shotStart-.002 || t>=shotEnd) {message('该帧在当前镜头之外。请从新镜头开始标定。');return;}
      const old=sampleNear(t,.002);
      const o={t,u:uv[0],v:uv[1],manual:true,event:old?.event || 'flight',diameterPx:null,diameterSigmaPx:null,diameterKind:null};
      if(mode==='diameter') {
        if(!edge) {edge=uv;paint();message('请点击球的另一侧边缘。');return;}
        o.diameterPx=Math.hypot(uv[0]-edge[0],uv[1]-edge[1]);
        if(o.diameterPx<2) {edge=null;paint();message('球径太小，请重新选择两个边缘。');return;}
        // Include pointer placement uncertainty at the displayed image scale.
        o.diameterSigmaPx=Math.max(1,.7*overlay.width/r.width);
        o.u=(edge[0]+uv[0])/2; o.v=(edge[1]+uv[1])/2;
      }
      markMode('');upsert(o);fit();
      message(o.diameterPx && cal?.camera && !geometry.sizePosition(cal,o).ok ?
        '已保存像素读数，球径过小或误差过大，无法可靠估算距离。':'已保存当前帧的观测。');
    }
    paint();
  });
  $('event').onchange=()=>{const p=selected(); if(p){p.event=$('event').value;p.manual=true;fit();}};
  $('delete').onclick=()=>{const p=selected();points=points.filter(x=>x!==p);fit();};
  function jump(direction) {
    const t=lastPTS ?? clock;
    const p=direction>0?points.find(p=>p.t>t+.002):[...points].reverse().find(p=>p.t<t-.002);
    if(p) seek(p.t+.0001);
  }
  $('prev').onclick=()=>jump(-1); $('next').onclick=()=>jump(1);
  $('view').onchange=()=>replay.setView($('view').value); $('reset-view').onclick=replay.resetView;
  function finish(job, notice) {
    if(scan!==job) return;
    clearScan();
    if(job.lastTime>=job.start) {
      const end=job.lastTime;
      points=points.filter(p=>p.manual || p.t<job.start-.002 || p.t>end+.002);
      for(const p of job.accepted) upsert(p);
    }
    fit(); message(!job.accepted.length && notice==='跟踪完成，请核对观测点和事件。'?'没有找到球，请检查画面或手动标记。':notice);
    if(job.accepted.length) seek(job.accepted[0].t+.0001);
  }
  function beginTrack() {
    const start=$('from').valueAsNumber, stop=Math.min(player.duration,$('to').valueAsNumber);
    if(!ready || scan || !player.requestVideoFrameCallback) return;
    if(!Number.isFinite(start)||!Number.isFinite(stop)||start<0||start>=stop||stop-start>12) {
      message('请选择不超过 12 秒且结束晚于开始的选段。'); return;
    }
    if(start<shotStart-.002 || start>=shotEnd || stop>shotEnd+.002) {
      message('选段超出当前固定镜头。请缩短选段或从新镜头开始标定。');return;
    }
    markMode('');player.pause();
    const decoder=document.createElement('video');
    decoder.muted=true;decoder.playsInline=true;decoder.preload='auto';decoder.playbackRate=.25;
    const job={decoder,start,stop,accepted:[],lastTime:-1,history:[],previous:null,watchdog:0};
    scan=job; enableControls();paint();message('正在逐帧跟踪…');
    const timeout=()=>{
      clearTimeout(job.watchdog);
      job.watchdog=setTimeout(()=>finish(job,'视频解码停滞，可缩短选段或使用手动标记。'),10000);
    };
    const calibratedCorners=cal?.plane?corners.slice():null;
    let nextCheck=start,shiftCount=0;
    function inspect(source,t) {
      const {frame:img,sx,sy}=capture(decoder,source);
      if(t>stop+.00001) {finish(job,'跟踪完成，请核对观测点和事件。');return;}
      if(t>=start-.00001 && t>job.lastTime+.00001) {
        if(calibratedCorners && t>=nextCheck) {
          nextCheck=t+.4;
          const detected=detector.detectTable(img);
          if(detected) {
            const difference=Math.max(...detected.corners.map(([x,y])=>
              Math.min(...calibratedCorners.map(([u,v])=>Math.hypot(x*sx-u,y*sy-v)))));
            shiftCount=difference>Math.max(player.videoWidth,player.videoHeight)*.045?shiftCount+1:0;
            if(shiftCount>=2) {shotEnd=job.suspect;
              job.accepted=job.accepted.filter(p=>p.t<shotEnd);
              points=points.filter(p=>p.t<shotEnd);
              finish(job,'检测到台面位置变化，已停止。请选择同一固定镜头并重新标定。');return;}
            if(shiftCount===1) job.suspect=t;
          }
        }
        job.lastTime=t;
        // A manually corrected observation takes precedence when following the next frame.
        const seed=sampleNear(t,.002);
        const ball=seed?.manual ? {x:seed.u/sx,y:seed.v/sy,radius:0} :
          detector.detectBall(img,job.previous,{history:job.history,t});
        job.previous=img;
        if(ball) {
          const u=ball.x*sx, v=ball.y*sy;
          const size=source!==decoder && sx>1 && !seed?.manual ?
            nativeDiameter(source,decoder.videoWidth,decoder.videoHeight,u,v,ball.radius*Math.sqrt(sx*sy)) :
            {diameterPx:ball.diameterPx?ball.diameterPx*Math.sqrt(sx*sy):null,
             diameterSigmaPx:ball.diameterPx?ball.diameterSigmaPx*Math.sqrt(sx*sy):null};
          job.accepted.push({t,u,v,event:'flight',manual:false,...size,diameterKind:'area'});
          job.history.push({t,x:ball.x,y:ball.y});
          if(job.history.length>5) job.history.shift();
        } else if(job.history.length && t-job.history.at(-1).t>.14) job.history=[];
        write('count',number(t,3)+' s · '+job.accepted.length+' 个观测点');
      }
    }
    function frame(now,meta) {
      if(scan!==job) return;
      timeout();
      const copy=snapshot(decoder);
      try { inspect(copy || decoder,copy ? copy.timestamp/1e6 : meta.mediaTime); }
      catch { finish(job,'无法读取视频帧，请尝试其他视频编码。'); }
      finally { copy?.close(); }
      if(scan===job) decoder.requestVideoFrameCallback(frame);
    }
    function play() {
      if(scan!==job) return;
      decoder.requestVideoFrameCallback(frame);
      decoder.play().catch(()=>{if(scan===job) finish(job,'无法播放视频。');});
    }
    // Paused seeks apply backpressure. Decode the next presentation interval only
    // after CV finishes this one, including clips with variable frame durations.
    let previousPTS=-Infinity;
    function inspectPaused() {
      if(scan!==job) return;
      timeout();
      const copy=snapshot(decoder);
      const dt=copy?.duration/1e6, t=copy?.timestamp/1e6;
      if(!(dt>0) || !Number.isFinite(dt) || !(t>previousPTS)) {
        copy?.close();
        play();
        return;
      }
      previousPTS=t;
      try { inspect(copy,t); }
      catch { finish(job,'无法读取视频帧，请尝试其他视频编码。'); }
      finally { copy.close(); }
      if(scan!==job) return;
      const next=t+dt;
      if(next>stop+.00001 || next>=decoder.duration-.00001) {
        finish(job,'跟踪完成，请核对观测点和事件。');
      } else {
        // Seek just inside the next frame, away from rounding at the boundary.
        decoder.addEventListener('seeked',inspectPaused,{once:true});
        decoder.currentTime=Math.min(next+Math.min(dt/8,.00025),decoder.duration);
      }
    }
    decoder.addEventListener('loadeddata',()=>{
      if(scan!==job) return;
      if(start>.0001) {decoder.addEventListener('seeked',inspectPaused,{once:true});decoder.currentTime=start;}
      else inspectPaused();
    },{once:true});
    decoder.addEventListener('ended',()=>finish(job,'跟踪完成，请核对观测点和事件。'),{once:true});
    decoder.addEventListener('error',()=>finish(job,'视频解码失败，请使用浏览器支持的视频编码。'),{once:true});
    timeout(); decoder.src=url; decoder.load();
  }
  $('track').onclick=beginTrack;
  $('stop').onclick=()=>{if(scan) finish(scan,'跟踪已停止，已保留本次观测。');};
  document.addEventListener('rubberbox:leave-video',()=>{player.pause();markMode('');if(scan) finish(scan,'跟踪已停止，已保留本次观测。');});
  window.addEventListener('rubberbox:language',paint);
  window.addEventListener('resize',()=>{if(ready && location.hash==='#video'){
    cancelAnimationFrame(rafId); rafId=requestAnimationFrame(paint);
  }});
  enableControls(); fit();
})();
