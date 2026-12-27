// Local video observations keep the original image coordinates and presentation timestamps.
(() => {
  'use strict';
  const $ = id => document.getElementById('vid-' + id);
  const player = $('player'), overlay = $('overlay'), geometry = window.RubberVideoGeometry;
  const detector = window.RubberVideoDetection;
  const autocal = window.RubberVideoAutoCal;
  const replay = window.RubberVideoReplay.create($('scene'), view => { $('view').value = view; });
  const number = (x, digits = 2) => x.toFixed(digits);
  const work = document.createElement('canvas'), ctx = work.getContext('2d', {willReadFrequently:true});
  const marks = ['近左角','近右角','远右角','远左角'];
  const reasons = {
    'corners':'请按顺序重新标记四角。',
    'weak-perspective':'透视太弱，可补标球网上沿或输入已知焦距。',
    'ambiguous-baseline':'球桌长宽方向待确认，可在球网上沿标两点。',
    'camera-mismatch':'相机与标记不一致，请检查四角顺序、焦距和球网标记。',
    'camera':'请先完成球台与相机标定。',
    'invalid-lens':'请检查焦距、主点和径向畸变系数。',
    'no-physical-flight':'没有找到能避开球台、球网和地面的飞行轨迹。请核对标定、球心和接触帧。',
    'solver-error':'三维求解失败。二维观测已保留，可编辑观测点或重新分析。',
    'short-track':'可用观测太少或时间太短。',
    'weak-depth':'深度约束不足，请量取清晰球径或标记真实落台帧。',
    'poor-fit':'轨迹与飞行模型不符，请检查错检、落台和击球帧。',
    'bounce-anchor':'落台点超出台面，请核对标记。',
    'split-flight':'请按击球和落台拆分选段。'
  };
  let sourceRequest = 0, url = '', objectURL = false, ready = false, clock = 0, lastPTS = null, snapshotAvailable = !!window.VideoFrame;
  let corners = [], netTop = null, netLine = null, cal = null, points = [], fits = [], bounces = [];
  let shotStart = 0, shotEnd = Infinity, zoomed = false;
  let mode = '', edge = null, scan = null, rafId = 0, frameCallback = 0, session = 0;
  const workspace=document.getElementById('video-workspace');
  let records=[], active=null, sourceBlob=null, firstPTS=0, flightEnd=null, analyzed=0, autoOnLoad=true;
  let sourceDuration=0,durationProbe=null,undoStack=[],redoStack=[],overrides=new Map(),editor=null;
  let cornerProbe=null;
  const flightOptions=new Map();
  const lensFields=['focal','cx','cy','k1'];
  const lensKey=()=>'rallytrace.video.lens.'+player.videoWidth+'x'+player.videoHeight;
  const lensValues=()=>Object.fromEntries(lensFields.map(key=>[key,$(key).value]));
  function displayLens(record) {
    for(const key of lensFields) if($(key).value!==(record[key] || '')) $(key).value=record[key] || '';
  }
  function state(value) {workspace.dataset.analysis=value;}
  function emptyShot(start,end) {
    return {start,end,corners:[],cal:null,netTop:null,netLine:null,focal:'',points:[],fits:[],estimates:[],bounces:[],optical:[],
      events:new Map(),paths:[],excluded:new Set(),reason:'',manualCamera:false,references:[],environment:null};
  }
  function lowerBound(list,t) {
    let lo=0,hi=list.length;
    while(lo<hi) {const mid=(lo+hi)>>>1;if(list[mid].t<t) lo=mid+1;else hi=mid;}
    return lo;
  }
  function sampleNear(t,tolerance) {
    const i=lowerBound(points,t),a=points[i-1],b=points[i];
    const p=a && (!b || t-a.t<b.t-t) ? a : b;
    return p && Math.abs(p.t-t)<=tolerance ? p : null;
  }
  // Keep original Chinese UI strings so the shared DOM localizer can switch in either direction.
  function message(text) { $('message').textContent = text; }
  function aiStatus(mode='',table='',text='') {
    const el=$('ai-status');
    el.dataset.mode=mode;el.dataset.table=table;el.textContent=text;el.hidden=!text;
  }
  function write(id, value) {
    const el = $(id);
    if (el.textContent !== value) el.textContent = value;
  }
  function enableControls() {
    const editing = ready && !scan;
    for (const id of ['play','rate','timeline','time','zoom','new-shot','find','corners','net','center','diameter','from','to','focal'])
      $(id).disabled = !editing;
    for(const id of ['cx','cy','k1','lens-load','lens-save','lens-reset']) $(id).disabled=!editing;
    $('track').disabled = !editing;
    $('auto').disabled = !editing;
    $('detector').disabled = !!scan;
    $('stop').hidden = !scan;
    for (const id of ['confirm','rotate','reverse','net-line']) $(id).disabled = !editing || corners.length !== 4;
    $('net-clear').disabled = !editing || !(netTop || netLine);
    $('prev').disabled = $('next').disabled = !editing || !points.length;
    for(const id of ['to-single','to-rally','replay-flight','flights']) $(id).disabled=!editing || !flightOptions.size;
  }
  function markMode(next) {
    cornerProbe?.abort();
    cornerProbe=null;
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
  // Large shots can require hundreds of candidate integrations. Use the same
  // code and parameters in a worker, including when opened as a single HTML file.
  function createFitWorker() {
    if(!window.Worker) return null;
    const sources=['contact-data','pip-deformation','strokes','stroke-motion-data','recorded-motion-data',
      'recorded-motion','stroke-motion','physics','video-physical-fit','video-geometry'];
    const code=['self.window=self;\n'];
    for(const source of sources) {
      const path='assets/'+source+'.js';
      const script=document.querySelector('script[src="'+path+'"],script[data-source="'+path+'"]');
      if(!script) return null;
      code.push(script.src?'importScripts('+JSON.stringify(script.src)+');\n':script.textContent+'\n');
    }
    code.push('self.onmessage=({data})=>self.postMessage(self.RubberVideoGeometry.fitPhysicalGroups(data.cal,data.groups));');
    const url=URL.createObjectURL(new Blob(code,{type:'text/javascript'}));
    try { return new Worker(url,{name:'video-flight-fit'}); }
    finally { URL.revokeObjectURL(url); }
  }
  function largeFit(groups) {
    // Profiling a sub-frame bounce repeatedly integrates both adjacent arms.
    const profiled=groups.some((g,i)=>{
      const mark=g.at(-1);
      return mark?.event==='bounce' && mark.inferred && groups[i+1]?.[0]?.t===mark.t;
    });
    return profiled || groups.length>=3 || groups.reduce((n,g)=>n+g.length,0)>80;
  }
  function cancelFit(job) {
    if(!job) return;
    job.cancelled=true;
    job.cancelFit?.();
    job.fitWorker?.terminate();
  }
  function fittedState() {
    return records.some(r=>r.fits.length) && !records.some(r=>r.reason==='solver-error')?'complete':'partial';
  }
  function fitOnPage(cal,groups) {
    try {
      const results=geometry.fitPhysicalGroups(cal,groups);
      if(Array.isArray(results))return results;
    } catch {
      // An individual camera shot may still have editable image observations.
    }
    return [{ok:false,reason:'solver-error'}];
  }
  async function solveInWorker(job,cal,groups) {
    try {
      job.fitWorker??=createFitWorker();
      if(job.fitWorker) return await new Promise((resolve,reject)=>{
        job.cancelFit=()=>resolve([]);
        job.fitWorker.onmessage=event=>Array.isArray(event.data)?resolve(event.data):reject(Error('Invalid flight fit reply'));
        job.fitWorker.onmessageerror=()=>reject(Error('Unreadable flight fit reply'));
        job.fitWorker.onerror=event=>{event.preventDefault();reject(Error(event.message));};
        job.fitWorker.postMessage({cal,groups});
      });
    } catch {job.fitWorker?.terminate();job.fitWorker=null;}
    finally {job.cancelFit=null;}
    return job.cancelled?[]:fitOnPage(cal,groups);
  }
  function reconstruct(record,job=null) {
    cancelFit(record.editFit);
    record.editFit=null;
    if(record.cal?.camera) record.cal={...record.cal,environment:record.environment,
      diameterCalibration:geometry.diameterCalibration(record.cal,record.references)};
    const {points,cal}=record;
    const included=points.filter(p=>!p.excluded);
    const analysis=window.RubberVideoEvents.analyze(included,cal,{width:player.videoWidth,height:player.videoHeight});
    record.paths=analysis.groups;
    record.events=new Map(analysis.events.map(p=>[p.t,p]));
    for(const p of included) if(p.manual && p.event!=='flight') record.events.set(p.t,p);
    record.excluded=new Set([...analysis.excluded,...points.filter(p=>p.excluded)]);
    record.fits=[];record.estimates=[];record.bounces=[];record.optical=[];record.reason='';
    if(cal?.camera) for(const point of included) {
      if(point.duplicateExposure || record.excluded.has(point) || !point.diameterPx) continue;
      const sample=geometry.sizePosition(cal,point);
      if(sample.ok && !geometry.tableOcclusion(cal,sample.p)) record.optical.push({t:point.t,p:sample.p});
    }
    if(cal?.plane) for(const o of record.events.values()) {
      if(o.event!=='bounce') continue;
      const p=cal.camera?geometry.atHeight(cal,[o.u,o.v],.020):geometry.tablePoint(cal,[o.u,o.v]);
      if(p && Math.abs(p[0])<=1.39 && Math.abs(p[1])<=.783)
        record.bounces.push({t:o.t,p:[p[0],p[1],0],inferred:!!o.inferred});
    }
    if(!cal?.camera || !analysis.groups.length) return;
    function keepResults(results) {
      const contacts=new Map();
      for(const result of results) {
        if(!result.ok) {record.reason=result.reason;continue;}
        if(result.accepted) record.fits.push(result);
        else record.estimates.push(result);
        if(result.incomingBounce) contacts.set(result.incomingBounce.observedT,result.incomingBounce);
      }
      record.bounces=record.bounces.map(mark=>{
        const fitted=contacts.get(mark.t);
        return fitted?{...mark,t:fitted.t,p:[...fitted.p.slice(0,2),0]}:mark;
      });
    }
    if(!largeFit(analysis.groups)) {
      keepResults(fitOnPage(cal,analysis.groups));
      return;
    }
    if(job) return solveInWorker(job,cal,analysis.groups).then(keepResults);
    const edit={};
    record.editFit=edit;
    return solveInWorker(edit,cal,analysis.groups).then(results=>{
      if(edit.cancelled || record.editFit!==edit || !records.includes(record)) return;
      keepResults(results);
      if(active===record) showShot(record);
      listFlights();paint();
      if(ready && !scan) {
        state(fittedState());
        if(active===record) message(record.reason==='solver-error'?reasons[record.reason]:'观测点已更新，已重新拟合球路。');
      }
    }).finally(()=>{
      edit.fitWorker?.terminate();
      if(record.editFit===edit) record.editFit=null;
    });
  }
  function showCalibration() {
    if(cal?.camera) {
      const cropped=corners.some(([x,y])=>x<0 || y<0 || x>=player.videoWidth || y>=player.videoHeight);
      const label=active?.manualCamera?'已标定':cropped?'自动标定（含画外台角）':
        active?.occlusionConfirmed?'自动标定（跨帧校验遮挡）':'自动标定';
      $('cal').textContent=label+' · f = '+number(cal.camera.focalPx,0)+' px · RMS '+number(cal.camera.rmsPx)+' px';
    } else $('cal').textContent=corners.length===4 && active?.cameraReason==='ambiguous-baseline'?reasons[active.cameraReason]:
      cal?.ok?'仅台面映射':corners.length===4?'请核对四角并确认。':'等待四角';
  }
  function showReferences() {
    const t=window.RubberI18n.t,profile=active?.cal?.diameterCalibration,env=active?.environment;
    const count=profile?.count || 0;
    write('reference-status',profile?.ok?t('自动球径偏差')+' '+(profile.biasPx>0?'+':'')+number(profile.biasPx)+' px · '+count:
      profile?.unstable?t('参考读数不一致，尚未校正'):t('有效采样')+' '+count+' / 3');
    write('environment-status',env?'ρ '+number(env.air,3)+' kg/m³ · e '+number(env.tableE,3)+' · μ '+number(env.tableMu):t('默认场地'));
    $('reference').disabled=!ready || !!scan || !cal?.camera || player.seeking;
    $('reference-clear').disabled=!ready || !!scan || !active?.references.length;
    $('environment').disabled=!ready || !!scan || !window.RubberSingleEnvironment;
    $('environment-clear').disabled=!ready || !!scan || !env;
  }
  function showShot(record) {
    const changed=active!==record;
    active=record;
    if(changed && mode) markMode('');
    ({corners,netTop,netLine,cal,points,fits,bounces}=record);
    shotStart=record.start;shotEnd=record.end;
    displayLens(record);
    if(changed) { $('from').value=number(shotStart,3);$('to').value=number(Math.min(sourceDuration||0,shotEnd),3); }
    showCalibration();showReferences();
    replay.setData({segments:fits.map(f=>f.samples),estimatedSegments:record.estimates.map(f=>f.samples),bounces,optical:record.optical});
    const reason=!fits.length && record.reason ? ' · '+(reasons[record.reason]||'无法拟合该段。') : '';
    $('fit').textContent=fits.length+' 段物理拟合'+(record.estimates.length?' · '+record.estimates.length+' 段估计球路':reason);
    $('count').textContent=points.length+' 个观测点';
    $('landing').textContent=bounces.map(b=>(b.inferred?'推断落台':'标注落台')+' '+number(b.t,3)+' s · X / Y = '+
      b.p.slice(0,2).map(v=>number(v)).join(' / ')+' m').join('  |  ');
    enableControls();updateRecovery();refreshEditor();
  }
  function updateRecovery() {
    const button=$('assist');
    button.hidden=!ready || !!scan || !active || !!active.fits.length;
    if(button.hidden) return;
    if(!cal?.camera) {
      button.dataset.action=corners.length===4?'net-line':'corners';
      button.textContent=button.dataset.action==='net-line'?'按球网上沿校正':'补标台角并重建';
    } else {
      button.dataset.action='bounce';button.textContent='补标一次落台';
    }
  }
  function listFlights() {
    const options=[];
    flightOptions.clear();
    for(const r of records) for(const f of [...r.fits,...r.estimates].sort((a,b)=>a.samples[0].t-b.samples[0].t)) {
      const start=f.samples[0].t,end=f.samples.at(-1).t;
      const label=f.accepted ? '物理拟合' : estimateLabel(f);
      const key=start+' '+end;
      options.push(new Option(number(start,3)+' – '+number(end,3)+' s · '+label,key));
      flightOptions.set(key,{record:r,flight:f});
    }
    $('flights').replaceChildren(...options);$('picks').hidden=!options.length;
    enableControls();
    const coverage=records.reduce((n,r)=>n+r.fits.reduce((s,f)=>s+f.duration,0),0);
    const estimated=records.reduce((n,r)=>n+r.estimates.reduce((s,f)=>s+f.duration,0),0);
    $('coverage').textContent=analyzed>0?'已分析 '+number(analyzed,2)+' s · 物理拟合覆盖 '+number(coverage,2)+' s'+
      (estimated?' · 估计球路覆盖 '+number(estimated,2)+' s':''):'';
  }
  function importFlight(toRally) {
    const selection=flightOptions.get($('flights').value);
    if(!ready || scan || !selection) return;
    const payload=window.RubberVideoExperiment.snapshot(selection.record,selection.flight,
      sourceBlob?.name || $('name').textContent,lastPTS ?? clock,toRally?'shot':'single');
    const imported=payload && (toRally?window.RubberRallyPlayer.importVideo(payload):window.RubberSingleImport.load(payload));
    if(imported) {
      player.pause();
      location.hash=toRally?'rally-video':'main';
    } else message('该球路尚无可导入的三维状态。请重新选择球路。');
  }
  $('to-single').onclick=()=>importFlight(false);
  $('to-rally').onclick=()=>importFlight(true);
  function estimateLabel(estimate) {
    if(estimate.unresolvedJunction) return '估计球路（衔接处深度不确定，已断开）';
    if(estimate.assumedDepth && estimate.sharedDepthAnchors?.length) return '估计球路（相邻段与台心参考）';
    if(estimate.inferredContacts) return estimate.depthSource==='optical-and-contact'?
      '估计球路（球径与推断落台）':'估计球路（推断落台）';
    return {'optical-and-contact':'估计球路（球径与落台）',optical:'估计球路（球径）',
      contact:'估计球路（落台）','table-reference':'估计球路（假设台心深度）'}[estimate.depthSource] || '估计球路';
  }
  function fit() {
    if(!active) return;
    Object.assign(active,{corners,netTop,netLine,cal,points,...lensValues()});
    reconstruct(active);showShot(active);listFlights();paint();
    if(!scan && ready && ['complete','partial'].includes(workspace.dataset.analysis))
      state(fittedState());
  }
  function invalidate() {
    cal=null;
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
  function measureDisc(image,x,y,radius,allowPartialEdge) {
    const strict=detector.measureDiameter(image,x,y,radius);
    if(strict.diameterPx || !allowPartialEdge) return strict;
    return window.RubberVideoBallPath.discSize(image,x,y,radius) || strict;
  }
  function nativeDiameter(source,w,h,u,v,radius,allowPartialEdge=false) {
    const margin=Math.ceil(2.2*radius+(allowPartialEdge?10:5));
    const x=Math.max(0,Math.floor(u-margin)), y=Math.max(0,Math.floor(v-margin));
    const width=Math.min(w-x,margin*2+1), height=Math.min(h-y,margin*2+1);
    if(detail.width!==width || detail.height!==height) {detail.width=width;detail.height=height;}
    detailCtx.drawImage(source,x,y,width,height,0,0,width,height);
    const image=detailCtx.getImageData(0,0,width,height);
    const measured=measureDisc(image,u-x,v-y,radius,allowPartialEdge);
    return measured.diameterPx ? {...measured,x:x+measured.x,y:y+measured.y} : measured;
  }
  async function detectCorners() {
    markMode('');
    if(!ready || scan) return;
    if($('detector').value!=='classic') player.pause();
    const {frame,sx,sy}=capture(player);
    let result=null,mask=null,failed=false;
    if($('detector').value!=='classic') {
      const task=new AbortController(), record=active, time=player.currentTime;
      cornerProbe=task;
      message('正在识别当前帧的球台…');
      let tracker;
      try {
        tracker=await window.RubberVideoAI.create({signal:task.signal});
        if(!task.signal.aborted) {
          mask=await tracker.tableMask(frame);
        }
      } catch {failed=true;}
      finally {tracker?.close();if(cornerProbe===task) cornerProbe=null;}
      if(task.signal.aborted || scan || active!==record || player.currentTime!==time) return;
    }
    const w=player.videoWidth,h=player.videoHeight;
    const scene=autocal.observeTables(frame,detector.detectTables(frame,mask),player.currentTime,w,h);
    result=scene.proposal;
    const probe=scene.measurement;
    const proposal=probe && autocal.select([probe],w,h,{preview:true});
    const rails=window.RubberVideoTableLines;
    if(cal?.camera && corners.length===4 && player.currentTime>=active.start && player.currentTime<active.end &&
       (!proposal?.ok || (probe && rails.area(probe.corners)<.82*rails.area(corners))) &&
       !(probe && rails.largerTable(probe.corners,corners)) &&
       autocal.supportsCamera(frame,corners,w,h)) {
      message('当前帧台角不清晰，已核对可见台边和球网，保留本镜头的标定。');
      return;
    }
    corners=proposal?.corners?.length?proposal.corners:result?result.corners.map(([u,v])=>[u*sx,v*sy]):[];
    active.cameraReason=proposal?.reason;
    netTop=netLine=null;invalidate();
    if(failed) message(result?'AI 球台识别不可用，已使用常规方法识别四角。':'AI 球台识别不可用，请手动标四角。');
    else if(result && !proposal?.ok) message('四角位置待核对。请换到台边和球网更清晰的一帧，或手动校正。');
    else if(result?.cropped) message('已沿可见台边推算画外台角。请核对橙色短边和球网方向后确认。');
    else if(result?.occludedCorners?.length) message('已沿可见台边推算被遮挡的角点。请核对橙线是否沿着球桌短边。');
    else message(result?'已识别四角。请确认橙线沿着球桌的两条短边。':'未找到完整台面，请手动标四角。');
  }
  function selected() {
    // A paused seek can be inside a frame. Prefer its actual presentation timestamp.
    return sampleNear(lastPTS ?? clock, .002);
  }
  function flightAt(t) {
    const contains=flight=>t>=flight.samples[0].t-.00001 && t<=flight.samples.at(-1).t+.00001;
    return fits.find(contains) || active?.estimates.find(contains);
  }
  let projectedFlight=null, projectedCurve=[];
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
    const {netHalf,net,halfLength:L,halfWidth:W}=window.RubberPhysics.TABLE;
    const curved=cal?.camera && cal.plane.lens?.k1;
    const projectLine=(a,b)=>{
      const n=curved?24:1;
      return Array.from({length:n+1},(_,i)=>geometry.project(cal,a.map((x,j)=>x+(b[j]-x)*i/n)));
    };
    if(curved && corners.length===4) {
      const world=[[-L,W,0],[-L,-W,0],[L,-W,0],[L,W,0]];
      world.forEach((p,i)=>{
        const edge=projectLine(p,world[(i+1)%4]);
        if(edge.every(Boolean)) trace(edge,i%2?'#b9f36d':'#ffc165',(i%2?1.6:2.4)*scale);
      });
    } else {
      trace(corners.length===4?[...corners,corners[0]]:corners,'#b9f36d',1.6*scale);
      if(corners.length===4) {
        trace(corners.slice(0,2),'#ffc165',2.4*scale);
        trace(corners.slice(2,4),'#ffc165',2.4*scale);
      }
    }
    if(cal?.camera) {
      const cord=projectLine([0,-netHalf,net],[0,netHalf,net]);
      if(cord.every(Boolean)) {
        c.save();c.setLineDash([5*scale,3*scale]);trace(cord,'#ffc165',1.6*scale);c.restore();
      }
    }
    corners.forEach(([u,v],i)=>{
      dot(u,v,2.1*radius,'#254d35');c.fillStyle='white';c.textAlign='center';
      c.font='bold '+12*scale+'px sans-serif';c.fillText(String(i+1),u,v+4*scale);
    });
    if (netTop) dot(...netTop,radius,'#ffc165');
    if (netLine) netLine.forEach(p=>dot(...p,radius,'#ffc165'));
    const t=lastPTS ?? clock,span=points.length>180?1:Infinity;
    c.strokeStyle='#60dbddbb';c.lineWidth=1.2*scale;c.beginPath();
    for(const group of active?.paths || []) {
      if(group.at(-1).t<t-span || group[0].t>t+span) continue;
      let connected=false;
      for(const o of group) {
        if(o.t<t-span) continue;
        if(o.t>t+span) break;
        if(connected) c.lineTo(o.u,o.v);else c.moveTo(o.u,o.v);
        connected=true;
      }
    }
    c.stroke();
    const currentFlight=flightAt(t);
    if(currentFlight && $('project-model').checked) {
      if(projectedFlight!==currentFlight) {
        projectedFlight=currentFlight;
        projectedCurve=currentFlight.samples.map(s=>geometry.project(cal,s.p)).filter(Boolean);
      }
      c.save();
      if(!currentFlight.accepted)c.setLineDash([6*scale,4*scale]);
      trace(projectedCurve,'#ffd65d',1.7*scale);
      c.restore();
    }
    for(let i=lowerBound(points,t-span);i<points.length && points[i].t<=t+span;i++) {
      const p=points[i];
      if(active?.events.has(p.t)) dot(p.u,p.v,radius,'#ffc165');
      else if(!active?.excluded.has(p)) dot(p.u,p.v,.8*scale,'#60dbdd');
    }
    const current=selected();
    if(current) {
      c.lineWidth=1.7*scale;c.strokeStyle='#ffe694';c.beginPath();
      c.arc(current.u,current.v,Math.max(radius*1.7,(current.diameterPx||0)/2),0,2*Math.PI);c.stroke();
    }
    if(edge) dot(...edge,radius,'#ffe694');
  }
  let displayedSpin=null,spinLanguage='';
  function showSpin(flight) {
    const search=flight?.spinSearch, lang=window.RubberI18n.lang;
    if(displayedSpin===flight && spinLanguage===lang) return;
    displayedSpin=flight;spinLanguage=lang;
    $('spin-panel').hidden=!search?.best;
    if(!search?.best) return;
    const t=window.RubberI18n.t, best=search.best;
    const trials=(search.candidates || []).filter(c=>[c.topRps,c.sideRps,c.cost].every(Number.isFinite));
    const family=c=>{
      const a=Math.abs(c.topRps), b=Math.abs(c.sideRps);
      if(a<.01 && b<.01) return '零旋';
      if(a>2*b) return c.topRps>0?'上旋':'下旋';
      if(b>2*a) return c.sideRps>0?'正侧旋':'负侧旋';
      return '混合旋转';
    };
    // Show a representative of each searched family. Always include the selected trial.
    const choices=new Map([[family(best),best]]);
    for(const c of trials) if(!choices.has(family(c))) choices.set(family(c),c);
    const rows=[];
    for(const [label,c] of choices) {
      const tr=document.createElement('tr');
      const status=c===best?'采用':c.trustedEligible===false?'可靠点偏差过大':'';
      for(const value of [t(label)+(status?' · '+t(status):''),number(c.topRps,1),number(c.sideRps,1),
        Number.isFinite(c.trustedRmsPx)?number(c.trustedRmsPx,1):'—',Number.isFinite(c.cost)?number(c.cost,2):'—']) {
        const td=document.createElement('td');td.textContent=value;tr.append(td);
      }
      rows.push(tr);
    }
    $('spin-trials').replaceChildren(...rows);
    const span=number(flight.samples[0].t,3)+'–'+number(flight.samples.at(-1).t,3)+' s';
    const quality=t('可靠观测')+' '+flight.trustedCount+' / '+flight.total;
    const comparison=flight.accepted && search.identifiable?t('这一段能区分所试旋转。'):t('这一段不足以区分旋转，采用值仅供回放。');
    const diagnostics=[span,quality,t('全部球心 RMS')+' '+number(flight.rmsPx,1)+' px',
      t('已试旋转')+' '+search.searchedCount];
    if(flight.trustedCount) diagnostics.push(t('通过可靠点筛选')+' '+search.trustedEligibleCount);
    diagnostics.push(t('近似等效')+' '+search.equivalentCount);
    const u=flight.uncertainty;
    if(u && search.equivalentCount>1) {
      diagnostics.push(t('候选最大位置差')+' '+number(1000*u.positionSpreadM,0)+' mm');
      if(flight.accepted) diagnostics.push(t('候选最大速率差')+' '+number(u.speedSpreadMps)+' m/s');
    }
    if(u?.halfPixelShiftM>0) diagnostics.push(t('球径同偏 0.5 px 的位置变化估计')+' '+number(1000*u.halfPixelShiftM,0)+' mm');
    if(u?.cameraSigmaM>0) diagnostics.push(t('标定引起的定位误差估计')+' '+number(1000*u.cameraSigmaM,0)+' mm');
    const issueLabels={'no-scale':'缺少独立尺度依据','weak-observations':'有效观测不足','unstable-depth':'深度不稳定',
      'ambiguous-motion':'候选运动差异过大','bounce-impulse':'碰台前后运动不一致','unresolved-junction':'接触位置不确定'};
    for(const issue of flight.qualityIssues || []) diagnostics.push(t(issueLabels[issue]));
    if(Number.isFinite(search.referenceTime)) diagnostics.push(t('转速参考时刻')+' '+number(search.referenceTime,3)+' s');
    $('spin-summary').textContent=diagnostics.join(' · ')+' · '+comparison;
  }
  function paint() {
    const t=lastPTS ?? clock;
    // A fast preview can skip over the last frame of a selected flight.
    if(flightEnd!==null && !player.seeking &&
       ((!player.paused && t>=flightEnd-1e-6) || (player.ended && player.currentTime>=flightEnd-1e-6))) {
      seek(flightEnd);
      return;
    }
    if(!scan && active && (t<active.start-.00001 || t>=active.end) && records.length>1) {
      const shot=records.find(r=>t>=r.start && t<r.end) || (t>=records.at(-1).end?records.at(-1):null);
      if(shot && shot!==active) showShot(shot);
    }
    const o=selected();
    write('clock', number(t,3)+' s'); $('timeline').value=clock;
    if(document.activeElement!==$('time')) $('time').value=number(t,3);
    $('event').disabled=$('delete').disabled=!o || !!scan || !ready || player.seeking;
    for(const id of ['diameter','center','corners','net']) $(id).disabled=!ready || !!scan || player.seeking;
    $('net-line').disabled=!ready || !!scan || player.seeking || corners.length!==4;
    $('event').value=active?.events.get(o?.t)?.event || o?.event || 'flight';
    write('play',window.RubberI18n.t(player.paused?'播放':'暂停'));
    write('uv',o?number(o.u,1)+' / '+number(o.v,1)+' px':'—');
    showReferences();
    const excluded=o && active?.excluded.has(o);
    const range=o && !excluded && geometry.sizePosition(cal,o);
    const corrected=range?.ok && o.diameterPx!==range.diameterPx;
    write('size',o?.diameterPx?number(o.diameterPx,1)+(corrected?' → '+number(range.diameterPx,2):'')+
      ' ± '+number(o.diameterSigmaPx,1)+' px':'—');
    write('range',range?.ok?number(range.range)+' m ('+number(range.rangeMin)+'–'+number(range.rangeMax)+')':'—');
    const optical=range?.ok && !geometry.tableOcclusion(cal,range.p)?range.p:null;
    const visibleFlight=flightAt(t),f=visibleFlight?.accepted?visibleFlight:null;
    showSpin(visibleFlight);
    if(visibleFlight && flightEnd===null && $('flights').options.length && document.activeElement!==$('flights'))
      $('flights').value=visibleFlight.samples[0].t+' '+visibleFlight.samples.at(-1).t;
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
    const position=s?.p || optical;
    write('xyz',position?position.map(x=>number(x)).join(' / '):'—');
    write('method',window.RubberI18n.t(s?'飞行拟合':optical?'单帧球径估计':excluded?'已排除':''));
    write('speed',s?number(Math.hypot(...s.v))+' m/s':'—');
    write('error',f?number(f.rmsPx)+' px':'—');
    drawOverlay(); replay.setTime(t,optical);
    if($('editor-panel').open && !scan) editor?.setTime(t);
  }
  function refreshEditor() {
    $('editor-panel').hidden=!!scan || !ready || (!points.length && !undoStack.length && !redoStack.length);
    if(!editor || !active || !$('editor-panel').open || $('editor-panel').hidden) return;
    editor.setData({key:session+'/'+active.start,points,paths:active.paths,events:active.events,excluded:active.excluded,video:player,
      width:player.videoWidth,height:player.videoHeight,start:active.start,end:active.end,
      canUndo:!!undoStack.length,canRedo:!!redoStack.length});
    editor.setTime(lastPTS ?? clock);
  }
  function applyChanges(changes,forward) {
    const affected=new Map();
    for(const change of changes) {
      const r=records.find(r=>change.t>=r.start && change.t<r.end) || records.at(-1);
      if(!r) continue;
      if(!affected.has(r)) affected.set(r,new Map(r.points.map(o=>[o.t,o])));
      const map=affected.get(r),o=forward?change.after:change.before;
      if(o) map.set(change.t,o);else map.delete(change.t);
      const patch=forward?change.after:change.priorPatch;
      if(patch===undefined) overrides.delete(change.t);else overrides.set(change.t,patch);
    }
    for(const [r,map] of affected) {
      r.points=[...map.values()].sort((a,b)=>a.t-b.t);reconstruct(r);
    }
    const changedShot=affected.has(active)?active:affected.keys().next().value;
    if(changedShot && changedShot!==active) {showShot(changedShot);seek(changes[0].t+.0001);}
    else showShot(active);
    listFlights();paint();
    state(fittedState());
    message(changedShot?.editFit?'正在分段拟合三维轨迹…':
      changedShot?.reason==='solver-error'?reasons[changedShot.reason]:'观测点已更新，已重新拟合球路。');
  }
  function commitEdits(edits) {
    if(scan || !ready || !edits.length) return;
    const changes=edits.map(([before,after])=>{
      const t=(after || before).t;
      return {t,before,after,priorPatch:overrides.get(t)};
    });
    undoStack.push(changes);redoStack=[];applyChanges(changes,true);
  }
  function historyStep(forward) {
    if(scan || !ready) return;
    const from=forward?redoStack:undoStack,to=forward?undoStack:redoStack;
    if(!from.length) return;
    const changes=from.pop();to.push(changes);applyChanges(changes,forward);
  }
  function batchEdit(edit) {
    if(scan || !active) return;
    const ids=new Set(edit.times),selected=points.filter(o=>ids.has(o.t));
    if(!selected.length) return;
    let du=edit.du,dv=edit.dv;
    if(edit.type==='move') {
      if(!Number.isFinite(du) || !Number.isFinite(dv)) return;
      for(const o of selected) {
        du=Math.max(-o.u,Math.min(player.videoWidth-1-o.u,du));
        dv=Math.max(-o.v,Math.min(player.videoHeight-1-o.v,dv));
      }
      if(!du && !dv) return;
    }
    const edits=[];
    for(const o of selected) {
      let after;
      if(edit.type==='move') after={...o,u:o.u+du,v:o.v+dv,manual:true,diameterPx:null,diameterSigmaPx:null};
      else if(edit.type==='delete') after=null;
      else if(edit.type==='exclude' && !o.excluded) after={...o,excluded:true};
      else if(edit.type==='restore' && active.excluded.has(o)) after={...o,excluded:false,manual:true};
      else continue;
      edits.push([o,after]);
    }
    commitEdits(edits);
  }
  $('editor-panel').addEventListener('toggle',()=>{
    if(!$('editor-panel').open) return;
    if(!editor && window.RubberVideoPointEditor) editor=window.RubberVideoPointEditor.create($('point-editor'),{
      onEdit:batchEdit,onSeek:t=>seek(t+.0001),onUndo:()=>historyStep(false),onRedo:()=>historyStep(true)});
    refreshEditor();editor?.draw();
  });
  function applyOverrides(list,start,end) {
    if(!overrides.size) return list;
    const map=new Map(list.map(p=>[p.t,p]));
    for(const [t,p] of overrides) if(t>=start-.000001 && t<end) {
      if(p) map.set(t,p);else map.delete(t);
    }
    return [...map.values()].sort((a,b)=>a.t-b.t);
  }
  function clearScan() {
    if (!scan) return;
    const job=scan; scan=null;
    cancelFit(job);
    job.abort.abort();clearTimeout(job.watchdog);
    job.tracker?.close();
    if($('ai-status').dataset.mode==='loading') aiStatus();
    job.decoder.pause(); job.decoder.removeAttribute('src'); job.decoder.load();
    $('preview').hidden=true;$('job').hidden=true;enableControls();
  }
  function resetSource(blob,label) {
    clearScan();aiStatus();session++;
    for(const record of records) cancelFit(record.editFit);
    if(frameCallback) player.cancelVideoFrameCallback(frameCallback);
    cancelAnimationFrame(rafId); frameCallback=0;
    player.pause(); ready=false;
    if(objectURL) URL.revokeObjectURL(url);
    url=URL.createObjectURL(blob); sourceBlob=blob;objectURL=true;records=[];active=null;analyzed=0;autoOnLoad=true;
    durationProbe?.abort();durationProbe=null;sourceDuration=0;undoStack=[];redoStack=[];overrides=new Map();$('editor-panel').open=false;
    corners=[];netTop=netLine=null;cal=null;points=[];fits=[];bounces=[];clock=0;lastPTS=null;flightEnd=null;firstPTS=0;
    state('loading');$('corrections').open=false;$('auto').hidden=true;
    markMode('');zoomTo(null);listFlights();showShot(emptyShot(0,Infinity));replay.setTime(0);
    $('empty').hidden=false;$('name').textContent=label;message('正在打开视频…');
    paint(); player.src=url; player.load();
  }
  function seek(t) {
    cornerProbe?.abort();
    if(mode==='net-line') edge=null;
    flightEnd=null;player.pause(); clock=Math.max(0,Math.min(sourceDuration,t)); lastPTS=null;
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
  function prepareSource() {
    if(!url || ready || !player.videoWidth || player.readyState<2 || player.currentSrc!==url) return;
    if(Number.isFinite(player.duration) && player.duration>0) sourceDuration=player.duration;
    if(!(sourceDuration>0)) {
      if(durationProbe) return;
      durationProbe=new AbortController();
      const token=session, signal=durationProbe.signal;
      message('正在读取视频时长…');
      window.RubberVideoReader.duration(sourceBlob,signal).then(d=>{
        if(token!==session || signal.aborted || ready) return;
        if(Number.isFinite(d) && d>0) {sourceDuration=d;prepareSource();}
        else {state('error');message('需要有明确时长的本地视频文件。');}
      });
      return;
    }
    durationProbe?.abort();durationProbe=null;
    ready=true; overlay.width=player.videoWidth; overlay.height=player.videoHeight;
    $('frame').style.aspectRatio=player.videoWidth+'/'+player.videoHeight;
    $('frame').style.maxWidth='min(100%, '+number(65*player.videoWidth/player.videoHeight,1)+'vh)';
    $('timeline').max=sourceDuration; $('from').value=0; $('to').value=Math.min(3,sourceDuration).toFixed(3);
    $('empty').hidden=true;videoFrames();
    const initial=snapshot(player);firstPTS=initial?initial.timestamp/1e6:0;initial?.close();
    records=[emptyShot(0,sourceDuration)];showShot(records[0]);
    if(autoOnLoad && !workspace.hidden) beginTrack(true);
    else {state('stopped');$('auto').hidden=false;message('视频已就绪，可重新开始自动分析。');}
  }
  player.addEventListener('loadeddata',prepareSource);
  player.addEventListener('durationchange',prepareSource);
  player.addEventListener('error',()=>{ready=false;clearScan();markMode('');state('error');enableControls();message('视频解码失败，请使用浏览器支持的视频编码。');});
  player.addEventListener('timeupdate',()=>{
    clock=player.currentTime;
    if(!player.requestVideoFrameCallback && !player.paused && !player.seeking) {
      const frame=snapshot(player);
      lastPTS=frame?frame.timestamp/1e6:null;
      frame?.close();
    }
    if(!player.requestVideoFrameCallback || player.paused) paint();
  });
  player.addEventListener('seeked',()=>{
    const current=snapshot(player);
    if(current) {lastPTS=current.timestamp/1e6;current.close();}
    clock=player.currentTime;paint();
  });
  for(const event of ['play','pause','ended']) player.addEventListener(event,()=>{clock=player.currentTime;paint();});
  $('file').onchange=()=>{const f=$('file').files[0]; if(f) {sourceRequest++;resetSource(f,f.name);} $('file').value='';};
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
      if(request===sourceRequest) resetSource(blob,'合成标定示例');
    } catch { if(request===sourceRequest) message('示例视频未能打开，请重试或导入本地视频。'); }
  };
  $('new-shot').onclick=()=>{
    player.pause();markMode('');zoomTo(null);
    const t=lastPTS ?? clock, index=records.indexOf(active),end=active.end;
    if(t>=end) return;
    const fresh=emptyShot(t,end);
    for(const time of overrides.keys()) if(time>=t && time<end) overrides.delete(time);
    undoStack=[];redoStack=[];
    if(t>active.start+.002) {
      active.end=t;active.points=active.points.filter(p=>p.t<t);
      active.references=active.references.filter(p=>p.t<t);
      reconstruct(active);records.splice(index+1,0,fresh);
    } else {cancelFit(active.editFit);records[index]=fresh;}
    showShot(fresh);listFlights();detectCorners();
  };
  $('time').onchange=()=>{if(Number.isFinite($('time').valueAsNumber)) seek($('time').valueAsNumber);};
  $('zoom').onclick=()=>{
    markMode('');
    if(zoomed) zoomTo(null);
    else {markMode('zoom');message('点击画面中需要放大的位置。');}
  };
  $('timeline').oninput=()=>seek(+$('timeline').value);
  $('rate').onchange=()=>{
    const rate=Number($('rate').value);
    player.defaultPlaybackRate=rate;
    player.playbackRate=rate;
  };
  $('play').onclick=()=>{markMode(''); if(player.paused) player.play().catch(()=>message('无法播放视频。'));else player.pause();};
  $('find').onclick=detectCorners;
  $('corners').onclick=()=>{corners=[];netTop=netLine=null;markMode('corners');invalidate();message('请点击 '+marks[0]);};
  $('rotate').onclick=()=>{corners=autocal.swapAxes(corners);confirmCamera();};
  $('reverse').onclick=()=>{corners=[corners[0],...corners.slice(1).reverse()];markMode('');invalidate();};
  $('net').onclick=()=>{markMode('net');message('请点击球网顶部中央，位于球台中心正上方。');};
  $('net-clear').onclick=()=>{netTop=netLine=null;markMode('');invalidate();};
  for(const key of lensFields) $(key).oninput=invalidate;
  function lensOptions(values) {
    const w=player.videoWidth,h=player.videoHeight,options={};
    if(values.focal) options.focalPx=Number(values.focal);
    if(values.cx || values.cy || values.k1) {
      options.lens={cx:values.cx?Number(values.cx):w/2,cy:values.cy?Number(values.cy):h/2,k1:Number(values.k1 || 0)};
      if(!geometry.validLens(options.lens,options.focalPx,w,h)) return null;
    }
    if(values.focal && !(Number.isFinite(options.focalPx) && options.focalPx>0)) return null;
    return options;
  }
  $('lens-save').onclick=()=>{
    const values=lensValues();
    if(!lensOptions(values)?.focalPx || lensFields.some(k=>!$(k).validity.valid)) return message(reasons['invalid-lens']);
    try {
      localStorage.setItem(lensKey(),JSON.stringify(values));
      message('已在本机保存该分辨率的镜头参数。');
    } catch {message('无法保存镜头参数，请检查本机存储权限。');}
  };
  $('lens-load').onclick=()=>{
    let values;
    try {values=JSON.parse(localStorage.getItem(lensKey()));} catch {}
    if(!values || lensFields.some(k=>typeof values[k]!=='string') || !lensOptions(values)?.focalPx)
      return message('没有找到该分辨率的可用镜头参数。');
    displayLens(values);invalidate();message('已读取镜头参数，请核对四角并确认标定。');
  };
  $('lens-reset').onclick=()=>{displayLens({});invalidate();message('已清空输入，请重新确认标定。');};
  $('environment').onclick=()=>{
    active.environment=window.RubberSingleEnvironment.current();
    markMode('');fit();message('已用本镜头的场地参数重新拟合。');
  };
  $('environment-clear').onclick=()=>{
    active.environment=null;markMode('');fit();message('已用默认场地参数重新拟合。');
  };
  $('reference').onclick=()=>{markMode('reference');message('请点击静放在台面上的球心。每帧只保留一次采样。');};
  $('reference-clear').onclick=()=>{active.references=[];markMode('');fit();message('已清除静置球采样。');};
  function addReference(uv,t) {
    const p=geometry.atHeight(cal,uv,.02),d=geometry.sphereDiameter(cal,p);
    const sample=d>=5 && d<Math.min(overlay.width,overlay.height)/3 &&
      nativeDiameter(player,overlay.width,overlay.height,...uv,d/2);
    const ref={t,u:sample?.x,v:sample?.y,diameterPx:sample?.diameterPx,diameterKind:'area'};
    if(!geometry.diameterCalibration(cal,[ref]).count) {
      message('请选轮廓清晰、没有过曝的台面静置球，放大后重试。');return;
    }
    active.references=active.references.filter(o=>Math.abs(o.t-t)>.002);
    active.references.push(ref);
    markMode('');fit();
    const result=cal.diameterCalibration;
    message(result.ok?'已校正本镜头的自动球径并重新拟合。':
      result.unstable?'参考读数不一致，尚未校正':'已采样，请换一帧继续采样。');
  }
  function confirmCamera(fromTape=false) {
    markMode('');
    const params=lensOptions(lensValues());
    if(!params || lensFields.some(k=>!$(k).validity.valid)) return message(reasons['invalid-lens']);
    const options={netTop,netLine,...params};
    const w=player.videoWidth,h=player.videoHeight;
    const marked=fromTape && autocal.fromMarkedTape(corners,w,h,options);
    if(marked) {corners=marked.corners;cal=marked.cal;}
    else cal=fromTape?{ok:false,camera:null,reason:'ambiguous-baseline'}:geometry.calibrate(corners,w,h,options);
    active.manualCamera=true;active.cameraReason=cal.reason;
    const text=cal.camera?'已标定 · f = '+number(cal.camera.focalPx,0)+' px · RMS '+number(cal.camera.rmsPx)+' px':
      (cal.ok?'仅台面映射 · ':'')+(reasons[cal.reason] || '请核对四角并确认。');
    fit();
    message(fits.length?'校正完成，已更新三维球路。':cal.camera?'已更新标定，可补标落台或量取球径。':text);
  }
  $('confirm').onclick=()=>confirmCamera();
  function markNetLine() {
    markMode('net-line');message('在同一帧的球网上沿点击两点，尽量拉开距离。');
  }
  $('net-line').onclick=markNetLine;
  $('assist').onclick=()=>{
    const task=$('assist').dataset.action;
    if(task==='corners') {corners=[];netTop=netLine=null;invalidate();markMode('assist-corners');message('请点击 '+marks[0]);}
    if(task==='net-line') markNetLine();
    if(task==='bounce') {markMode('assist-bounce');message('拖到真实落台的那一帧，点击球心即可重新拟合。');}
    $('frame').scrollIntoView({block:'center',behavior:'instant'});
  };
  $('center').onclick=()=>{markMode('center');message('请点击当前帧的球心。');};
  $('diameter').onclick=()=>{markMode('diameter');message('沿清晰球轮廓的同一直径，依次点击两个相对边缘。');};
  overlay.addEventListener('click',e=>{
    if(!ready || scan || !mode || player.seeking) return;
    const r=overlay.getBoundingClientRect(), uv=[(e.clientX-r.left)*overlay.width/r.width,(e.clientY-r.top)*overlay.height/r.height];
    if(mode==='zoom') {
      markMode('');zoomTo(uv);message('已放大原片，可标记球心或量取球径。');return;
    }
    if(mode==='corners' || mode==='assist-corners') {
      const automatic=mode==='assist-corners';
      corners.push(uv); invalidate();
      if(corners.length<4) message('请点击 '+marks[corners.length]);
      else if(automatic) $('confirm').click();
      else {markMode('');message('请核对四角并确认。');}
    } else if(mode==='net') {
      netTop=uv;netLine=null;markMode('');invalidate();message('请核对四角并确认。');
    } else if(mode==='net-line') {
      if(!edge) {edge=uv;paint();message('请点击球网上沿的另一点。');return;}
      if(Math.hypot(uv[0]-edge[0],uv[1]-edge[1])<Math.max(6,6*overlay.width/r.width)) {
        message('两个网点太近，请在球网上沿选更远的一点。');return;
      }
      netLine=[edge,uv];netTop=null;confirmCamera(true);
    } else {
      const t=lastPTS ?? clock;
      if(t<shotStart-.002 || t>=shotEnd) {message('该帧在当前镜头之外。请从新镜头开始标定。');return;}
      if(mode==='reference') {addReference(uv,t);return;}
      const old=sampleNear(t,.002);
      const o={t,u:uv[0],v:uv[1],manual:true,event:active?.events.get(old?.t)?.event || old?.event || 'flight',diameterPx:null,diameterSigmaPx:null,diameterKind:null};
      if(mode==='assist-bounce') {o.event='bounce';o.eventOverride=true;}
      if(mode==='diameter') {
        if(!edge) {edge=uv;paint();message('请点击球的另一侧边缘。');return;}
        o.diameterPx=Math.hypot(uv[0]-edge[0],uv[1]-edge[1]);
        if(o.diameterPx<2) {edge=null;paint();message('球径太小，请重新选择两个边缘。');return;}
        // Include pointer placement uncertainty at the displayed image scale.
        o.diameterSigmaPx=Math.max(1,.7*overlay.width/r.width);
        o.u=(edge[0]+uv[0])/2; o.v=(edge[1]+uv[1])/2;
      }
      markMode('');if(old) o.t=old.t;commitEdits([[old,o]]);
      message(o.diameterPx && cal?.camera && !geometry.sizePosition(cal,o).ok ?
        '已保存像素读数，球径过小或误差过大，无法可靠估算距离。':'已保存当前帧的观测。');
    }
    paint();
  });
  $('event').onchange=()=>{const p=selected(); if(p) commitEdits([[p,{...p,event:$('event').value,manual:true,eventOverride:true,excluded:false}]]);};
  $('delete').onclick=()=>{const p=selected();if(p) commitEdits([[p,null]]);};
  function jump(direction) {
    const t=lastPTS ?? clock;
    const p=direction>0?points.find(p=>p.t>t+.002):[...points].reverse().find(p=>p.t<t-.002);
    if(p) seek(p.t+.0001);
  }
  $('prev').onclick=()=>jump(-1); $('next').onclick=()=>jump(1);
  $('project-model').onchange=drawOverlay;
  $('view').onchange=()=>replay.setView($('view').value); $('reset-view').onclick=replay.resetView;
  async function finish(job,result='complete',notice='') {
    if(scan!==job || job.finishing) return;
    job.finishing=true;clearTimeout(job.watchdog);job.decoder.pause();job.abort.abort();
    $('stop').disabled=true;message('正在分段拟合三维轨迹…');
    const w=player.videoWidth,h=player.videoHeight;
    if(job.ballFrames.length) {
      const accepted=new Map(job.accepted.map(p=>[p.t,p]));
      const chunks=[];
      for(const row of job.ballFrames) {
        if(!chunks.length || row.start) chunks.push([]);
        chunks.at(-1).push(row);
        if(!accepted.get(row.t)?.manual) accepted.delete(row.t);
      }
      for(const chunk of chunks) for(const p of window.RubberVideoBallPath.resolve(chunk,w)) {
        if(!accepted.get(p.t)?.manual) accepted.set(p.t,{t:p.t,u:p.x,v:p.y,event:'flight',manual:false,
          confidence:p.confidence??null,appearance:p.appearance??null,duplicateExposure:!!p.duplicateExposure,
          diameterPx:p.diameterPx??null,diameterSigmaPx:p.diameterSigmaPx??null,diameterKind:'area'});
      }
      job.accepted=[...accepted.values()].sort((a,b)=>a.t-b.t);
    }
    if(job.auto) {
      const end=result==='complete'?sourceDuration:Math.max(0,job.lastTime+.00001);
      const probes=job.probes.filter(p=>p.t<=end && !p.occludedByReference).sort((a,b)=>a.t-b.t);
      const ranges=window.RubberVideoShots.partition(probes,job.cuts,0,end,w,h,job.edgeChecks);
      const previousRecords=records, rebuilt=[];
      for(const r of ranges) {
        if(scan!==job) return;
        const record=emptyShot(r.start,r.end);
        // Spread camera evidence across the shot, bounding work on long recordings.
        const probes=autocal.sampleForFit(r.proposals);
        const camera=window.RubberVideoAutoCal.select(probes,w,h);
        record.corners=camera.corners;record.cal=camera.ok || camera.reason==='weak-perspective'?camera.cal:null;
        record.cameraReason=camera.reason;record.cameraTime=camera.t;
        record.occlusionConfirmed=r.occlusionConfirmed || r.proposals.some(p=>p.recovered);
        const metadata=previousRecords.find(p=>p.start<=r.start+.002 && p.end>=r.end-.002);
        if(metadata) {
          record.environment=metadata.environment;
          record.references=metadata.references.filter(o=>o.t>=r.start && o.t<r.end);
        }
        const previous=metadata?.manualCamera?metadata:null;
        if(previous) Object.assign(record,{corners:previous.corners,cal:previous.cal,manualCamera:true,
          focal:previous.focal,cx:previous.cx,cy:previous.cy,k1:previous.k1,
          netTop:previous.netTop,netLine:previous.netLine,cameraReason:previous.cameraReason});
        record.points=applyOverrides(job.accepted.slice(lowerBound(job.accepted,r.start),lowerBound(job.accepted,r.end)),r.start,r.end);
        await reconstruct(record,job);if(scan!==job) return;
        rebuilt.push(record);
        await new Promise(resolve=>setTimeout(resolve,0));
      }
      if(scan!==job) return;
      analyzed=end;
      if(end<sourceDuration) rebuilt.push(emptyShot(end,sourceDuration));
      records=rebuilt.length?rebuilt:[emptyShot(0,sourceDuration)];
    } else {
      const end=job.lastTime+.002;
      const keep=points.filter(o=>o.manual || o.t<job.start-.002 || o.t>end);
      for(const o of job.accepted) if(!o.manual) keep.push(o);
      active.points=applyOverrides(keep.sort((a,b)=>a.t-b.t),active.start,active.end);
      await reconstruct(active,job);if(scan!==job) return;
    }
    const first=job.auto?(records.find(r=>r.fits.length) || records.find(r=>r.estimates.length)):active;
    const record=first || records.reduce((best,r)=>r.points.length>best.points.length?r:best,records[0]);
    if(result==='complete') {$('progress').value=1;$('percent').textContent='100%';}
    clearScan();showShot(record);listFlights();
    const flight=record.fits[0] || record.estimates[0];
    const t=flight ? (flight.samples[0].t+flight.samples.at(-1).t)/2 :
      record.points[0]?.t ?? record.cameraTime ?? record.start;
    if(ready) seek(Math.max(0,Math.min(t+.0001,sourceDuration)));
    $('auto').hidden=false;
    if(result==='complete' && records.some(r=>r.reason==='solver-error')) {
      state('partial');message(reasons['solver-error']);
    } else if(result==='complete' && records.some(r=>r.fits.length)) {
      state('complete');
      message(job.auto?'自动重建完成，可拖动时间轴或回放一段球路。':'选段重建完成。');
    } else if(result==='complete') {
      state('partial');
      message(!record.cal?.camera ? (record.cameraReason==='ambiguous-baseline'?reasons[record.cameraReason]:record.points.length?
        '已跟踪球心。请在同一机位中找一帧台角露出的画面，再手动补标。':
        '未识别到可重建的球路，请核对台面和球是否清晰。') :
        record.estimates.length?'右侧玫红虚线为估计球路。选择一段可回放并查看深度依据。':
        record.optical.length?'紫点显示由球径估计的三维位置。连续飞行轨迹的拟合证据不足。':record.points.length?'已跟踪球心，三维深度仍不确定。可量取清晰球径或补标落台帧。':'没有找到球，请检查画面或手动标记。');
    } else {
      state(result);message(notice || '分析已停止，已保留处理完成的观测。');
    }
  }
  function beginTrack(auto=false) {
    const start=auto?0:$('from').valueAsNumber, stop=auto?sourceDuration:Math.min(sourceDuration,$('to').valueAsNumber);
    if(!ready || scan) return;
    if(!Number.isFinite(start)||!Number.isFinite(stop)||start<0||start>=stop) {
      message('请选择结束晚于开始的选段。');return;
    }
    if(!auto && (start<shotStart-.002 || stop>shotEnd+.002)) {
      message('选段超出当前固定镜头。请缩短选段或从新镜头开始标定。');return;
    }
    for(const record of records) cancelFit(record.editFit);
    markMode('');player.pause();flightEnd=null;zoomTo(null);
    const decoder=document.createElement('video');
    decoder.muted=true;decoder.playsInline=true;decoder.preload='auto';decoder.playbackRate=.25;
    const seeds=records.flatMap(r=>r.points.filter(p=>p.manual && !p.excluded)).sort((a,b)=>a.t-b.t);
    const job={decoder,auto,start,stop,accepted:[],ballFrames:[],lastTime:-1,history:[],previous:null,
      abort:new AbortController(),watchdog:0,cuts:[],probes:[],edgeChecks:[],signature:null,tracker:null,tableFailed:false,classicBall:false};
    scan=job;enableControls();refreshEditor();paint();state('scanning');
    $('assist').hidden=true;$('auto').hidden=true;$('job').hidden=false;$('stop').disabled=false;
    $('progress').value=0;$('percent').textContent='0%';message('正在自动识别球台并跟踪乒乓球…');
    const timeout=()=>{
      clearTimeout(job.watchdog);
      job.watchdog=setTimeout(()=>finish(job,'error','视频解码停滞，可缩短选段或使用手动标记。'),20000);
    };
    const preview=$('preview'), previewCtx=preview.getContext('2d');
    const rails=window.RubberVideoTableLines;
    const recentTableFrames=[];
    let reviewReference=null,nextReview=Infinity,nextRecovery=start;
    let acceptBall=null,acceptNativeBall=null;
    let lastPreview=-Infinity,nextCheck=start,warmUntil=start+.42,lastProbe=null,railReference=null,seedIndex=0;
    const current=()=>scan===job && !job.finishing;
    function useClassic(text='AI 未能运行，本次分析已改用常规识别。') {
      job.tracker?.close();job.tracker=null;
      aiStatus('fallback','classic',text);
    }
    function checkOcclusion(frame,t,ref) {
      if(!ref?.confirmed || !rails.occluded(frame,ref)) return false;
      job.edgeChecks.push({t,sourceT:ref.t,occluded:true,corners:ref.proposal.corners.map(([u,v])=>
        [u*player.videoWidth/frame.width,v*player.videoHeight/frame.height])});
      return true;
    }
    async function inspect(source,t) {
      if(!current() || t<start-.00001 || t<=job.lastTime+.00001 || t>stop+.00001) return;
      clearTimeout(job.watchdog);
      const {frame:img,sx,sy}=capture(player,source);
      const signature=window.RubberVideoShots.signature(img);
      const shots=window.RubberVideoShots, change=shots.change(job.signature,signature);
      function startShot() {
        if(!job.cuts.length || t-job.cuts.at(-1)>.08) job.cuts.push(t);
        recentTableFrames.length=0;nextRecovery=t;
        acceptBall=acceptNativeBall=null;
        job.previous=null;job.history=[];nextCheck=t;warmUntil=t+.42;lastProbe=null;railReference=null;reviewReference=null;nextReview=Infinity;
        job.tracker?.reset();job.newBallShot=true;
      }
      if(change===2) startShot();
      job.signature=signature;
      // Verify the current image while independent detector passes are spaced apart.
      if(!change && t<nextCheck && (reviewReference || railReference?.confirmed) && t>=nextReview) {
        nextReview=t+.12;
        const tracked=rails.follow(img,reviewReference);
        const measured=tracked && autocal.observe(img,tracked,t,player.videoWidth,player.videoHeight);
        if(measured && Math.max(...measured.netEvidence)>.32) job.edgeChecks.push({t,sourceT:reviewReference.t,corners:measured.corners});
        else checkOcclusion(img,t,railReference);
      }
      if(change || t>=nextCheck) {
        let proposal=null,mask=null;
        if(job.tracker && !job.tableFailed) {
          try {
            mask=await job.tracker.tableMask(img);
            if(!current()) return;
          } catch {
            if(!current()) return;
            job.tableFailed=true;
            if(job.classicBall) useClassic();
            else aiStatus('ai','fallback','AI 球台模型未能运行，球台已改用常规识别，球心继续使用 AI。');
          }
        }
        const scene=autocal.observeTables(img,detector.detectTables(img,mask),t,player.videoWidth,player.videoHeight);
        proposal=scene.proposal;
        // An earlier, smaller table may still have excellent visible rails.
        // Following them must not prevent acquisition of a larger table.
        if(railReference && scene.measurement && rails.largerTable(proposal.corners,railReference.proposal.corners))
          railReference=null;
        // A partially covered end line can give way to an attractive but shorter
        // quadrilateral at the net. Check the last complete perimeter in this image.
        const agreesWithRails=railReference && proposal?.perimeter &&
          shots.sameTable(railReference.proposal,proposal,Math.max(3,img.width*.012));
        let tracked=railReference && !agreesWithRails ? rails.follow(img,railReference) : null;
        // Three surviving edges can track a temporarily hidden table, but a
        // stronger independently observed perimeter can correct an older fit.
        const stronger=railReference && proposal?.perimeter && !rails.distinct(proposal.corners,railReference.proposal.corners) &&
          proposal.marking>(railReference.proposal.marking??1)+.10;
        if(stronger) tracked=null;
        const held=railReference && !agreesWithRails && !tracked && !stronger && checkOcclusion(img,t,railReference);
        if(tracked) proposal=tracked;
        const w=player.videoWidth,h=player.videoHeight;
        let next=held ? null : tracked ? autocal.observe(img,tracked,t,w,h) : scene.measurement;
        const movedFromLast=()=>next && lastProbe && !shots.sameTable(lastProbe,next,Math.hypot(w,h)*.018);
        if(change===1 && movedFromLast() && t-lastProbe.t<.8) startShot();
        const small=rails.thumbnail(img);
        const direct=()=>proposal?.perimeter && next && Math.max(...next.netEvidence)>.32;
        let otherTables=scene.others;
        // A smaller, unobstructed neighbour may be the first stable table.
        // Check for a larger one during acquisition even when tracking is good.
        const stable=railReference && (railReference.confirmed || (direct() && agreesWithRails));
        if(!held && !tracked && (!stable || t<warmUntil) && t>=nextRecovery && recentTableFrames.length>=2) {
          nextRecovery=t+(stable?1.6:.34);
          const recovery=autocal.recoverOccluded([...recentTableFrames,{t,frame:small,mask,previous:next}],w,h);
          if(recovery && (!stable || rails.largerTable(recovery.rows[0].measurement.corners,lastProbe.corners))) {
            const scale=q=>q.map(([u,v])=>[u*img.width/small.width,v*img.height/small.height]);
            const candidate={...recovery.proposal,corners:scale(recovery.proposal.corners)};
            const measured=autocal.observe(img,candidate,t,w,h);
            if(measured && Math.max(...measured.netEvidence)>=.32) {
              proposal=candidate;next={...measured,recovered:true};
              otherTables=[...recovery.others.map(scale),scene.proposal?.corners,...scene.others]
                .filter(q=>q && rails.distinct(q,proposal.corners));
              // Each historical frame keeps its own line and net measurements.
              // Replace weak observations in place to keep one vote per timestamp.
              for(const {sample,measurement} of recovery.rows) {
                if(sample.t===t)continue;
                if(sample.confirmed && sample.previous && !sample.previous.inherited &&
                   shots.sameTable(sample.previous,measurement,Math.max(2,w*.006)))continue;
                if(sample.previous)Object.assign(sample.previous,measurement,{occludedByReference:false});
                else {sample.previous=measurement;job.probes.push(measurement);}
                sample.confirmed=true;
              }
            }
          }
        }
        const moved=movedFromLast();
        acceptBall=acceptNativeBall=null;
        if((next || held) && !records.some(r=>r.manualCamera && t>=r.start && t<r.end)) {
          const target=held ? railReference.proposal : proposal;
          if(tracked || held)otherTables=[...(railReference?.others || []),scene.proposal?.corners,...scene.others]
            .filter(q=>q && rails.distinct(q,target.corners));
          acceptBall=detector.ballFilter(target.corners,otherTables);
          acceptNativeBall=detector.ballFilter(target.corners,otherTables,sx,sy);
        }
        if(direct() && !tracked) {
          const changedPerimeter=!railReference || !shots.sameTable(railReference.proposal,proposal,Math.max(3,img.width*.012));
          const reference=rails.reference(img,proposal);
          if(reference) {
            reference.t=t;reference.others=otherTables;
            reference.confirmed=!!railReference && (railReference.confirmed || t-railReference.t>=.065) &&
              shots.sameTable(railReference.proposal,proposal,Math.max(2,Math.max(img.width,img.height)*.004)) &&
              rails.sameScene(img,railReference);
          }
          if(reference || changedPerimeter) railReference=reference;
          const revisitable=recentTableFrames.filter(sample=>!sample.confirmed || changedPerimeter);
          for(const {sample,found,occluded} of rails.lookBack(img,proposal,revisitable,reference?.confirmed,small)) {
            const nativeCorners=found.corners.map(([u,v])=>
              [u*player.videoWidth/sample.frame.width,v*player.videoHeight/sample.frame.height]);
            if(sample.previous && rails.largerTable(sample.previous.corners,nativeCorners)) continue;
            if(occluded) {
              if(!sample.confirmed && sample.previous) sample.previous.occludedByReference=true;
              job.edgeChecks.push({t:sample.t,sourceT:t,occluded:true,corners:nativeCorners});
              continue;
            }
            const measured=autocal.observe(sample.frame,found,sample.t,player.videoWidth,player.videoHeight);
            if(!measured || (sample.confirmed && sample.previous && shots.sameTable(sample.previous,measured,Math.max(2,player.videoWidth*.006)))) continue;
            if(sample.previous) Object.assign(sample.previous,measured,{occludedByReference:false});
            else {job.probes.push(measured);sample.previous=measured;}
            sample.confirmed=true;
          }
        }
        reviewReference=direct() ? rails.reference(img,proposal) : null;
        if(reviewReference) reviewReference.t=t;
        nextReview=t+.025;
        recentTableFrames.push({t,frame:small,mask,previous:next,confirmed:!!(tracked || direct())});
        if(recentTableFrames.length>20) recentTableFrames.shift();
        if(next) {
          if(!lastProbe || moved || t-lastProbe.t>1) warmUntil=t+.42;
          lastProbe=next;job.probes.push(next);
        }
        nextCheck=t+(t<warmUntil ? .075 : next ? .45 : .22);
      }
      while(seedIndex<seeds.length && seeds[seedIndex].t<t-.002) seedIndex++;
      const seed=seeds[seedIndex], anchored=seed && Math.abs(seed.t-t)<=.002;
      let ball=null;
      const downscaled=sx>1 || sy>1, scale=Math.sqrt(sx*sy);
      // Measurement coordinates refer to pixel centres, including for the
      // paused HTML video element used when WebCodecs is unavailable.
      const measureNative=(p,partial=false)=>nativeDiameter(source,player.videoWidth,player.videoHeight,
        (p.x+.5)*sx-.5,(p.y+.5)*sy-.5,p.radius*scale,partial);
      const classic=()=>detector.detectBall(img,job.previous,{history:job.history,t,acceptBall});
      if(job.tracker && !job.classicBall) {
        try {
          // Feed every frame, including hand-marked ones, into the temporal model.
          const evidence=await job.tracker.detect(img,t,true);
          if(!current()) return;
          if(evidence && ('candidates' in evidence || evidence.duplicate)) {
            const native=p=>({...p,x:p.x*sx,y:p.y*sy,radius:p.radius*Math.sqrt(sx*sy)});
            const candidates=(evidence.candidates || []).map(p=>{
              const c=native(p);
              if(c.radius>2.5 && p.appearance>=40) {
                const size=downscaled ? measureNative(p,true) : measureDisc(img,p.x,p.y,p.radius,true);
                if(size.diameterPx) Object.assign(c,size);
              }
              return c;
            });
            if((evidence.centered || evidence.preceding?.length) && !job.newBallShot) {
              let k=job.ballFrames.length-1;
              while(k>=0 && job.ballFrames[k].duplicate) k--;
              if(k>=0) {
                job.ballFrames[k].candidates.push(...evidence.preceding.map(native));
                job.ballFrames[k].centered=!!evidence.centered;
              }
            }
            if(evidence.delayed && !job.newBallShot) {
              const delayed=evidence.delayed;
              for(let k=job.ballFrames.length-1;k>=0;k--) {
                const row=job.ballFrames[k];
                if(row.t===delayed.t) {
                  const extra=delayed.candidates.map(native).filter(c=>!c.pulse ||
                    !row.candidates.some(p=>p.pulse && Math.hypot(c.x-p.x,c.y-p.y)<player.videoWidth/640));
                  row.candidates.push(...extra);
                }
                if(row.t<=delayed.t || row.start)break;
              }
            }
            const row={t,primary:evidence.primary?native(evidence.primary):null,
              candidates,duplicate:!!evidence.duplicate,start:job.newBallShot,acceptBall:acceptNativeBall};
            job.newBallShot=false;job.ballFrames.push(row);
            ball=evidence.primary && (!acceptBall || acceptBall(evidence.primary)) ? evidence.primary : null;
          } else ball=evidence;
        } catch {
          if(!current()) return;
          useClassic();
        }
        if(!current()) return;
      }
      if(anchored) ball={x:seed.u/sx,y:seed.v/sy,radius:0};
      else if(!job.tracker || job.classicBall) ball=classic();
      else if(ball) {
        const nearby=classic();
        // The model supplies a centre only. Seed the independent disc measurement
        // only with a nearby observed blob, with the distance in source pixels.
        const radius=nearby && Math.hypot((nearby.x-ball.x)*sx,(nearby.y-ball.y)*sy)<=10 ? nearby.radius : 0;
        ball={...ball,radius};
        if(radius>0 && !downscaled)
          Object.assign(ball,detector.measureDiameter(img,ball.x,ball.y,radius));
      }
      job.lastTime=t;
      job.previous=img;
      if(ball) {
        const disc=downscaled && ball.radius>0 && !anchored ? measureNative(ball) : ball;
        const u=disc.diameterPx ? disc.x : ball.x*sx,v=disc.diameterPx ? disc.y : ball.y*sy;
        const size={diameterPx:disc.diameterPx??null,diameterSigmaPx:disc.diameterSigmaPx??null};
        const row=job.ballFrames.at(-1);
        if(!anchored && row?.t===t && row.primary && size.diameterPx) Object.assign(row.primary,size,{x:u,y:v});
        job.accepted.push(anchored?seed:{t,u,v,event:'flight',manual:false,confidence:ball.confidence,...size,diameterKind:'area'});
        job.history.push({t,x:ball.x,y:ball.y});if(job.history.length>5) job.history.shift();
      } else if(job.history.length && t-job.history.at(-1).t>.14) job.history=[];
      timeout();
      if(performance.now()-lastPreview>145) {
        lastPreview=performance.now();preview.hidden=false;
        if(preview.width!==work.width || preview.height!==work.height) {preview.width=work.width;preview.height=work.height;}
        previewCtx.drawImage(work,0,0);
        if(lastProbe && t-lastProbe.t<.6) {
          previewCtx.beginPath();
          lastProbe.corners.forEach(([u,v],i)=>i?previewCtx.lineTo(u/sx,v/sy):previewCtx.moveTo(u/sx,v/sy));
          previewCtx.closePath();previewCtx.lineWidth=2;previewCtx.strokeStyle='#b9f36d';previewCtx.stroke();
        }
        if(ball) {
          previewCtx.beginPath();previewCtx.arc(ball.x,ball.y,Math.max(7,ball.radius+2),0,Math.PI*2);
          previewCtx.lineWidth=2;previewCtx.strokeStyle='#ffe694';previewCtx.stroke();
        }
        const fraction=Math.max(0,Math.min(1,(t-start)/(stop-start)));
        $('progress').value=fraction;$('percent').textContent=Math.floor(fraction*100)+'% · '+number(t,2)+' / '+number(stop,2)+' s';
        $('count').textContent=job.accepted.length+' 个观测点';
      }
    }
    let inspectingPlayback=false;
    function advancePlayback() {
      decoder.requestVideoFrameCallback(frame);
      decoder.play().catch(error=>{
        if(current() && error.name!=='AbortError') finish(job,'error','无法播放视频。');
      });
    }
    async function frame(now,meta) {
      if(scan!==job || job.finishing) return;
      timeout();
      const copy=snapshot(decoder);
      const t=copy ? copy.timestamp/1e6 : meta.mediaTime;
      inspectingPlayback=true;
      // Keep the presented raster stable through asynchronous table inference.
      // Otherwise the HTML video clock can run to the end during one cold inference.
      decoder.pause();
      try { await inspect(copy || decoder,t); }
      catch { finish(job,'error','无法读取视频帧，请尝试其他视频编码。'); }
      finally { inspectingPlayback=false;copy?.close(); }
      if(!current()) return;
      if(decoder.ended || t>=stop) finish(job);
      else advancePlayback();
    }
    function play() {
      if(!current()) return;
      if(!decoder.requestVideoFrameCallback) {
        aiStatus();
        finish(job,'error','当前浏览器仅支持手动标记；请使用支持逐帧时间戳的浏览器自动跟踪。');return;
      }
      // Presentation callbacks can skip frames. Only the temporal ball model
      // requires a consecutive sequence; a table mask uses one captured frame.
      if(job.tracker) {
        job.classicBall=true;
        if(job.tableFailed) useClassic('当前浏览器无法逐帧读取这段视频，本次分析已改用常规识别。');
        else aiStatus('fallback','ai','当前浏览器无法逐帧读取这段视频，球心改用常规识别，球台继续使用 AI 辅助识别。');
      }
      advancePlayback();
    }
    // Paused seeks apply backpressure. Decode the next presentation interval only
    // after CV finishes this one, including clips with variable frame durations.
    let previousPTS=-Infinity;
    async function inspectPaused() {
      if(scan!==job || job.finishing) return;
      timeout();
      const copy=snapshot(decoder);
      const dt=copy?.duration/1e6, t=copy?.timestamp/1e6;
      if(!(dt>0) || !Number.isFinite(dt) || !(t>previousPTS)) {
        copy?.close();
        play();
        return;
      }
      previousPTS=t;
      try { await inspect(copy,t); }
      catch { finish(job,'error','无法读取视频帧，请尝试其他视频编码。'); }
      finally { copy.close(); }
      if(!current()) return;
      const next=t+dt;
      if(next>stop+.00001 || next>=decoder.duration-.00001) {
        finish(job);
      } else {
        // Seek just inside the next frame, away from rounding at the boundary.
        decoder.addEventListener('seeked',inspectPaused,{once:true});
        decoder.currentTime=Math.min(next+Math.min(dt/8,.00025),decoder.duration);
      }
    }
    decoder.addEventListener('loadeddata',()=>{
      if(scan!==job) return;
      const resume=Math.max(start,job.lastTime);
      if(resume>.0001) {decoder.addEventListener('seeked',inspectPaused,{once:true});decoder.currentTime=resume;}
      else inspectPaused();
    },{once:true});
    decoder.addEventListener('ended',()=>{if(!inspectingPlayback) finish(job);},{once:true});
    decoder.addEventListener('error',()=>finish(job,'error','视频解码失败，请使用浏览器支持的视频编码。'),{once:true});
    async function analyze() {
      if($('detector').value!=='classic') {
        aiStatus('loading','','正在加载本机 AI 识别模型…');
        try {
          const tracker=await window.RubberVideoAI.create({signal:job.abort.signal});
          if(!current()) {tracker.close();return;}
          job.tracker=tracker;
          aiStatus('ai','ai','AI 正在识别球台和球心，台面轮廓不清时会尝试常规识别。');
        } catch {
          if(!current()) return;
          useClassic();
        }
      } else aiStatus();
      timeout();
      try {
        const done=await window.RubberVideoReader.read(sourceBlob,player,firstPTS,start,stop,job.abort.signal,inspect);
        if(!current()) return;
        if(done) finish(job);
        else {job.tracker?.reset();decoder.src=url;decoder.load();}
      } catch {if(current()) finish(job,'error','无法读取视频帧，请尝试其他视频编码。');}
    }
    analyze();
  }
  $('detector').onchange=()=>{if(ready && !scan) beginTrack(true);else if(!scan) aiStatus();};
  $('track').onclick=()=>beginTrack(false);
  $('auto').onclick=()=>beginTrack(true);
  $('flights').onchange=()=>{
    const [start,end]=$('flights').value.split(' ').map(Number);
    if(Number.isFinite(end)) seek((start+end)/2);
  };
  $('replay-flight').onclick=()=>{
    const [start,end]=$('flights').value.split(' ').map(Number);
    if(!Number.isFinite(end)) return;
    seek(start+.0001);flightEnd=end;player.play().catch(()=>message('无法播放视频。'));
  };
  $('stop').onclick=()=>{if(scan) finish(scan,'stopped');};
  document.addEventListener('rubberbox:leave-video',()=>{autoOnLoad=false;player.pause();markMode('');if(scan) finish(scan,'stopped');});
  window.addEventListener('rubberbox:language',paint);
  window.addEventListener('resize',()=>{if(ready && location.hash==='#video'){
    cancelAnimationFrame(rafId); rafId=requestAnimationFrame(paint);
  }});
  enableControls(); fit();
})();
