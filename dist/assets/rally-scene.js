/* Deterministic racket and ball replay. World coordinates are metres above the tabletop. */
(() => {
  'use strict';
  const P=window.RubberPhysics,S=window.RubberScene,{TABLE:T}=P;
  const {plus,minus,scale,unit,cross,dot,clamp,lerp,rad}=P.vec;
  const W=960,H=540,TAU=2*Math.PI,cache=new WeakMap(),worlds=new WeakMap(),liveSpin=new WeakMap();
  const tr=value=>globalThis.RubberI18n?.t(value)??value;
  const colors={'-1':'#d5ff68','1':'#ffb184'};
  const axes={perspective:[28,20],side:[0,0],top:[0,90]};
  const defaultPhone={center:[-1.55,-.10,.27],normal:[0,0,1],up:[1,0,0]};
  const ease=x=>{x=clamp(x,0,1);return x*x*(3-2*x);};
  const mix=(a,b,u)=>a.map((x,i)=>lerp(x,b[i],u));

  function line(ctx,points,color,width,dash=[]) {
    if(points.length<2) return;
    ctx.save();ctx.setLineDash(dash);ctx.strokeStyle=color;ctx.lineWidth=width;ctx.beginPath();
    points.forEach((p,i)=>i?ctx.lineTo(p[0],p[1]):ctx.moveTo(p[0],p[1]));
    ctx.stroke();ctx.restore();
  }
  function mixPose(a,b,u) {
    if(u<=0) return a;if(u>=1) return b;
    const normal=unit(mix(a.normal,b.normal,u)),blend=mix(a.right,b.right,u);
    const right=unit(minus(blend,scale(normal,dot(blend,normal))));
    return {origin:mix(a.origin,b.origin,u),normal,right,up:cross(normal,right)};
  }
  function readyPose(stroke) {
    const normal=unit([-stroke.side,0,-.10]),lateral=unit(cross([0,0,1],normal));
    const vertical=cross(normal,lateral),roll=rad(P.racketPose(stroke,0).roll);
    const right=plus(scale(lateral,Math.cos(roll)),scale(vertical,-Math.sin(roll)));
    return {origin:[stroke.side*Math.max(1.56,Math.abs(stroke.point[0])),stroke.point[1],clamp(.16+.53*stroke.point[2],.19,.42)],
      normal,right,up:cross(normal,right)};
  }
  function paddleAt(strokes,t){
    const i=strokes.findIndex(s=>s.t>t);
    if(i===0 || i<0) {
      const stroke=i===0?strokes[0]:strokes.at(-1),dt=t-stroke.t,timing=P.strokeTiming(stroke);
      const limit=dt<0?timing.before:timing.after;
      const recover=ease((Math.abs(dt)-limit)/.24);
      return mixPose(P.racketPose(stroke,dt),readyPose(stroke),recover);
    }
    const prev=strokes[i-1],next=strokes[i];
    const finish=prev.t+P.strokeTiming(prev).after,start=next.t-P.strokeTiming(next).before;
    if(t<=Math.min(finish,start))return P.racketPose(prev,t-prev.t);
    if(t>=Math.max(finish,start))return P.racketPose(next,t-next.t);
    // When two short strokes overlap, cross-fade only the overlapping ends.
    // A slower rally leaves time to recover toward the next ready position.
    const u=ease((t-Math.min(start,finish))/Math.max(.0001,Math.abs(start-finish)));
    const direct=mixPose(P.racketPose(prev,t-prev.t),P.racketPose(next,t-next.t),u);
    const restWeight=ease((start-finish-.10)/.38)*Math.sin(Math.PI*u)**2;
    return restWeight>0?mixPose(direct,mixPose(readyPose(prev),readyPose(next),u),restWeight):direct;
  }
  function boxCorners(low,high) {
    const points=[];
    for(const x of [low[0],high[0]]) for(const y of [low[1],high[1]]) for(const z of [low[2],high[2]]) points.push([x,y,z]);
    return points;
  }
  function makeCamera(points,view,live,yaw,pitch,zoom=1,width=W,height=H) {
    const c=Object.create(S.Court.prototype);
    const preset=axes[view]||axes.perspective;
    c.yaw=rad(yaw??preset[0]);c.pitch=rad(pitch??preset[1]);
    c.view=view;c.ortho=view==='side'||view==='top';c.width=width;c.height=height;
    const sy=Math.sin(c.yaw),cy=Math.cos(c.yaw),sp=Math.sin(c.pitch),cp=Math.cos(c.pitch);
    c.right=[cy,-sy,0];c.down=[-sy*sp,-cy*sp,-cp];c.forward=[sy*cp,cy*cp,-sp];
    const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
    for(const p of points) for(let i=0;i<3;i++){lo[i]=Math.min(lo[i],p[i]);hi[i]=Math.max(hi[i],p[i]);}
    c.target=mix(lo,hi,.5);c.distance=Math.max(6,Math.hypot(...minus(hi,lo))*1.65);
    c.cx=0;c.cy=0;c.s=1;
    let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity;
    for(const p of points) {
      const [x,y]=c.project(p);left=Math.min(left,x);right=Math.max(right,x);
      top=Math.min(top,y);bottom=Math.max(bottom,y);
    }
    const availableHeight=height-(live?62:125);
    c.s=zoom*Math.min((width-88)/Math.max(.5,right-left),availableHeight/Math.max(.5,bottom-top));
    c.cx=width/2-(left+right)*c.s/2;c.cy=(live?.51:.5)*height-(top+bottom)*c.s/2;
    c.setTableMasks();
    const eye=minus(c.target,scale(c.forward,c.distance));
    if(!c.ortho && eye[2]<0) {
      c.belowSurface=true;
      c.hiddenBelowTop=p=>{
        if(p[2]<=-.035) return false;
        // Test the line of sight against the entire solid tabletop, including
        // its narrow edges at grazing angles and its underside when looking up.
        const low=[-T.halfLength,-T.halfWidth,-.035],high=[T.halfLength,T.halfWidth,0];
        let enter=0,exit=1;
        for(let i=0;i<3;i++) {
          const d=p[i]-eye[i];
          if(Math.abs(d)<1e-10) {if(eye[i]<low[i] || eye[i]>high[i])return false;continue;}
          const a=(low[i]-eye[i])/d,b=(high[i]-eye[i])/d;
          enter=Math.max(enter,Math.min(a,b));exit=Math.min(exit,Math.max(a,b));
          if(enter>exit)return false;
        }
        return enter<1-1e-7;
      };
    }
    return c;
  }
  function drawUnderside(ctx,c) {
    c.drawNet(ctx);
    for(const {axis,quad} of c.tableMasks) {
      ctx.beginPath();quad.forEach(([x,y],i)=>i?ctx.lineTo(x,y):ctx.moveTo(x,y));
      ctx.closePath();ctx.fillStyle=axis===2?'#344b43':'#234943';ctx.fill();
    }
    // The crossmembers and legs are in front of the underside. Reuse the
    // regular frame meshes without painting the top or net over them.
    const frame=Object.create(c);
    frame.drawNet=frame.drawTable=()=>{};
    frame.drawTableAssembly(ctx);
  }
  function background(canvas,c,layer=document.createElement('canvas'),sportsFloor=false) {
    if(layer.width!==canvas.width)layer.width=canvas.width;
    if(layer.height!==canvas.height)layer.height=canvas.height;
    const {width,height}=c;
    const ctx=layer.getContext('2d'),k=Math.min(layer.width/width,layer.height/height);
    const ox=(layer.width-width*k)/2,oy=(layer.height-height*k)/2;
    ctx.setTransform(1,0,0,1,0,0);
    ctx.fillStyle='#142625';ctx.fillRect(0,0,layer.width,layer.height);
    ctx.setTransform(k,0,0,k,ox,oy);ctx.lineJoin='round';
    const bg=ctx.createRadialGradient(width*.53,height*.32,0,width*.51,height*.49,Math.max(width,height)*.73);
    bg.addColorStop(0,'#2b4440');bg.addColorStop(.55,'#1b302e');bg.addColorStop(1,'#101f21');
    ctx.fillStyle=bg;ctx.fillRect(0,0,width,height);
    if(sportsFloor && c.target[2]-c.forward[2]*c.distance>-T.height) {
      const horizon=c.view==='top'?0:c.view==='side'?c.project([0,0,-T.height])[1]:c.cy-c.s*c.distance*Math.tan(c.pitch);
      const top=clamp(horizon,0,height);
      ctx.fillStyle='rgba(119,66,66,.58)';ctx.fillRect(0,top,width,height-top);
    }
    c.drawGrid(ctx);
    if(c.belowSurface)drawUnderside(ctx,c);else c.drawTableAssembly(ctx);
    return {c,layer,k,ox,oy};
  }
  function startFrame(canvas,state) {
    const ctx=canvas.getContext('2d'),{k,ox,oy,layer}=state;
    ctx.save();ctx.setTransform(1,0,0,1,0,0);ctx.drawImage(layer,0,0);
    ctx.setTransform(k,0,0,k,ox,oy);ctx.beginPath();ctx.rect(0,0,state.c.width,state.c.height);ctx.clip();
    ctx.lineJoin='round';ctx.lineCap='round';return ctx;
  }
  function trace(c,ctx,points,color,width,dash=[]) {
    let visible=[];
    for(const p of points) {
      if(c.hiddenBelowTop(p)) {line(ctx,visible,color,width,dash);visible=[];}
      else visible.push(c.project(p));
    }
    line(ctx,visible,color,width,dash);
  }
  function paintPaddle(c,ctx,pose,eye) {
    c.drawPaddle(ctx,pose);
    c.drawFaceNormal(ctx,pose,c.ortho?scale(c.forward,-1):minus(eye,pose.origin));
  }
  function rallyWorld(rally) {
    const cached=worlds.get(rally);if(cached) return cached;
    const bounds=boxCorners([-T.halfLength,-T.netHalf,-T.height],[T.halfLength,T.netHalf,T.net]);
    for(const stroke of rally.strokes) {
      const {before,after}=P.strokeTiming(stroke);
      for(const dt of [-before,-before/2,0,after/2,after]) {
        const p=P.racketPose(stroke,dt);
        bounds.push(plus(p.origin,scale(p.up,.091)),minus(p.origin,scale(p.up,.2)),plus(p.origin,scale(p.normal,.18)));
      }
    }
    const liveEnd=rally.runout?.points[0].t??rally.duration;
    for(const [i,s] of rally.points.entries()) if(s.t<=liveEnd && i%14===0)bounds.push(s.p);
    bounds.push(P.atTime(rally.points,liveEnd).p);
    const endBounds=bounds.concat(rally.runout?.points.map(s=>s.p)??[]);
    const spinPhases=S.spinPhases({incoming:[],points:rally.points});
    // One guide per ball flight between contacts; include each exact collision.
    const thresholds=[...new Set([0,...rally.strokes.map(s=>s.t),...rally.events.filter(e=>e.t<liveEnd).map(e=>e.t),liveEnd])].sort((a,b)=>a-b);
    const flights=[];
    for(let i=0;i<thresholds.length-1;i++){
      const start=thresholds[i],end=thresholds[i+1];
      const points=[P.atTime(rally.points,start).p];
      for(let t=start+.008;t<end;t+=.008) points.push(P.atTime(rally.points,t).p);
      points.push(P.atTime(rally.points,end).p);
      const shot=rally.strokes.findLast(s=>s.t<=start);
      flights.push({points,start,shot,afterBounce:rally.events.some(e=>e.t===start&&e.kind==='table')});
    }
    const sides=[-1,1].map(side=>{
      const strokes=rally.strokes.filter(s=>s.side===side);
      const planned=rally.plannedStrokes?.find(s=>s.side===side);
      const waiting=!strokes.length&&planned?readyPose(planned):null;
      return {strokes,waiting};
    });
    const world={bounds,endBounds,spinPhases,flights,sides};
    worlds.set(rally,world);return world;
  }
  function ring(c,ctx,event,radius,color,z=.002) {
    const [x,y]=event.normal?minus(event.p,scale(event.normal,P.R)):event.p,points=[];
    if(c.hiddenBelowTop([x,y,z]))return;
    for(let j=0;j<=32;j++)points.push(c.project([x+radius*Math.cos(TAU*j/32),y+radius*Math.sin(TAU*j/32),z]));
    line(ctx,points,color,2.3);
  }
  const font='"Noto Sans CJK SC","Microsoft YaHei",sans-serif';
  function runoutPhase(tail,t,state) {
    if(state.surface==='net') {
      if(state.phase==='rest' || t>=tail.rest.t-1e-8)return '网顶静止';
      if(state.phase==='spin')return '网顶原地自旋';
      return '沿网顶运动';
    }
    const table=state.surface==='table';
    if(state.phase==='rest' || t>=tail.rest.t-1e-8) return table?'台面静止':'地面静止';
    if(state.phase==='slide')return table?'台面滑动':'地面滑动';
    if(state.phase==='roll')return table?'台面滚动':'地面滚动';
    if(state.phase==='spin')return table?'台面原地自旋':'地面原地自旋';
    if(tail.firstFloor && t>=tail.firstFloor.t-1e-8) return '地面反弹';
    return '回合后飞行';
  }
  function groundPath(c,ctx,tail) {
    trace(c,ctx,tail.points.map(s=>s.p),'#f0c99e',1.8,[5,5]);
    if(tail.firstFloor)ring(c,ctx,tail.firstFloor,.06,'#f9b378',-T.height+.002);
    ring(c,ctx,tail.rest,.085,'#bde9d0',tail.rest.p[2]-P.R+.002);
  }
  function captions(ctx,rally,time,index,shot,groundLabel) {
    const lastAttempt=rally.attempts?.at(-1);
    const missed=lastAttempt && lastAttempt.before===lastAttempt.after && time>=lastAttempt.t;
    const label=missed?'未击中':index<0?(rally.toss?'抛球':!rally.strokes.length?'未触球':'来球'):shot.label;
    ctx.textAlign='left';ctx.textBaseline='middle';
    ctx.font='650 24px '+font;ctx.fillStyle='#eff7ee';ctx.fillText(tr(rally.name),26,31);
    ctx.textAlign='right';ctx.font='600 17px '+font;ctx.fillStyle='#b6c9b9';ctx.fillText(tr('拍迹实验室'),W-26,31);
    const side=missed?lastAttempt.side:index<0?(rally.toss?-1:1):shot.side;
    ctx.textAlign='left';ctx.fillStyle=colors[side];ctx.fillRect(26,H-44,4,27);
    if(!groundLabel) {
      ctx.font='600 20px '+font;ctx.fillText(tr(side<0?'近方':'远方'),42,H-30);
    }
    ctx.font='650 23px '+font;ctx.fillStyle='#f5f7ed';ctx.fillText(tr(groundLabel||label),groundLabel?42:100,H-30);
    ctx.textAlign='right';ctx.font='18px ui-monospace,monospace';ctx.fillStyle='#c4d6c8';
    ctx.fillText(tr((index<0||groundLabel?'':('第 '+(index+1)+' 拍    '))+time.toFixed(2)+' s'),W-26,H-30);
  }
  function draw(canvas,rally,t,view='perspective',orbit=null) {
    if(!canvas.width || !canvas.height) return;
    const preset=axes[view]||axes.perspective;
    const yaw=view==='perspective'&&Number.isFinite(orbit?.yaw)?orbit.yaw:preset[0];
    const pitch=view==='perspective'&&Number.isFinite(orbit?.pitch)?clamp(orbit.pitch,-80,89):preset[1];
    const zoom=view==='perspective'&&Number.isFinite(orbit?.zoom)?clamp(orbit.zoom,.3,4):1;
    let state=cache.get(canvas);
    const tail=rally.runout && t>=rally.runout.points[0].t?rally.runout:null;
    const language=globalThis.RubberI18n?.lang;
    if(!state||state.language!==language||state.rally!==rally||state.tail!==tail||state.view!==view||state.yaw!==yaw||state.pitch!==pitch||state.zoom!==zoom||
       state.layer.width!==canvas.width||state.layer.height!==canvas.height) {
      const world=rallyWorld(rally),c=makeCamera(tail?world.endBounds:world.bounds,view,false,yaw,pitch,zoom);
      c.spinPhases=world.spinPhases;
      state={...background(canvas,c,state?.layer,true),language,rally,tail,view,yaw,pitch,zoom,...world};
      if(tail)groundPath(c,state.layer.getContext('2d'),tail);
      cache.set(canvas,state);
    }
    const {c}=state,ctx=startFrame(canvas,state),time=clamp(t,0,rally.duration);
    const index=rally.strokes.findLastIndex(s=>s.t<=time),shot=rally.strokes[index]||rally.strokes[0];
    const side=index<0?(rally.toss?-1:1):shot.side,col=colors[side],thisShot=index<0?undefined:shot;
    const bounceEvents=rally.events.filter(e=>e.kind==='table'&&P.isPlayingSurface(e.normal)&&e.t>=(index<0?0:shot.t)&&e.t<(rally.strokes[index+1]?.t??Infinity));
    for(const f of state.flights) if(!tail && f.shot===thisShot) {
      ctx.save();ctx.globalAlpha=f.start>time?.45:.76;
      trace(c,ctx,f.points,col,f.afterBounce?2.2:2.7,f.afterBounce?[5,5]:[]);ctx.restore();
    }
    for(const event of bounceEvents) {
      ctx.save();ctx.globalAlpha=event.t>time?.44:.90;ring(c,ctx,event,.042,col);ctx.restore();
    }
    const lastEvent=rally.events.findLast(e=>e.t<=time);
    const start=Math.max(time-.08,lastEvent?.t??0,index<0?0:shot.t),trail=[];
    for(let i=0;i<=8;i++)trail.push(P.atTime(rally.points,lerp(start,time,i/8)).p);
    trace(c,ctx,trail,'rgba(250,255,232,.9)',3.3);
    const eye=minus(c.target,scale(c.forward,c.distance)),ball=P.atTime(rally.points,time);
    const foreground=[];
    for(const {strokes,waiting} of state.sides) {
      const raw=strokes.length?paddleAt(strokes,time):waiting;
      if(!raw) continue;
      const nearest=strokes.reduce((d,s)=>Math.min(d,Math.abs(s.t-time)),Infinity);
      const p=P.clearRacketTable(raw,nearest);
      const toEye=c.ortho?scale(c.forward,-1):minus(eye,p.origin);
      if(dot(p.normal,toEye)*dot(p.normal,minus(ball.p,p.origin))<0) foreground.push(p);
      else paintPaddle(c,ctx,p,eye);
    }
    if(!c.hiddenBelowTop(ball.p)) c.drawBall(ctx,ball);
    for(const p of foreground) paintPaddle(c,ctx,p,eye);
    captions(ctx,rally,time,index,shot,tail?runoutPhase(tail,time,ball):null);ctx.restore();
  }
  function drawVideo(canvas,video,time,flight,ball,view,orbit,tail=null) {
    const [yaw,pitch]=view==='perspective' && orbit?[orbit.yaw,orbit.pitch]:axes[view];
    const zoom=view==='perspective' && orbit?orbit.zoom:1;
    let state=cache.get(canvas);
    if(state?.video!==video || state.tail!==tail || state.view!==view || state.yaw!==yaw || state.pitch!==pitch || state.zoom!==zoom ||
       state.layer.width!==canvas.width || state.layer.height!==canvas.height) {
      const positions=video.flights.flatMap(f=>f.samples.map(s=>s.p));
      if(tail)for(const s of tail.points)positions.push(s.p);
      const base=prepareTableLayer(canvas,positions,view,{yaw,pitch,zoom},state?.layer,true);
      const ctx=base.layer.getContext('2d');
      for(const f of video.flights)
        trace(base.c,ctx,f.samples.map(s=>s.p),f.accepted?'#7ce7e6':'#ff94b5',2.5,f.accepted?[]:[8,6]);
      for(const e of video.events) if(e.type==='bounce' && e.p) ring(base.c,ctx,e,.042,'#ffc78d');
      if(tail)groundPath(base.c,ctx,tail);
      state={...base,video,tail,view,yaw,pitch,zoom};cache.set(canvas,state);
    }
    const ctx=startFrame(canvas,state),c=state.c;
    if(ball && !c.hiddenBelowTop(ball.p)) {
      if(state.flight!==flight) {
        c.spinPhases=S.spinPhases({incoming:[],points:tail?tail.points:flight.samples});
        state.flight=flight;
      }
      c.drawBall(ctx,ball);
    }
    const bounce=video.events.find(e=>e.type==='bounce' && e.p && Math.abs(e.t-time)<.04);
    if(bounce) ring(c,ctx,bounce,.065,'#ffc78d');
    ctx.restore();
  }
  // The display accepts a world pose directly. The caller sets the reference point
  // and passes metre-valued displacement estimates in the same table frame.
  function drawPhone(canvas,pose=defaultPhone,trail=[],view='perspective',game=null,expanded=false) {
    if(!canvas.width||!canvas.height) return;
    const {center,normal,up}=pose||defaultPhone;
    const portrait=clamp((1.2-canvas.width/canvas.height)/.55,0,1);
    const low=game?[-2.2,-1.05,-.76]:[-2.13,-.63,-.16],high=game?[1.85,1.05,.84]:[-.58,.63,.86];
    // A portrait perspective looks down the long axis from the racket end.
    // Use the extra vertical space to show the far end and both sidelines.
    const tableShare=expanded?1:view==='side'?0:portrait;
    if(!game && tableShare) {
      high[0]=lerp(high[0],T.halfLength+.08,tableShare);
      low[1]=lerp(low[1],-T.netHalf,tableShare);high[1]=lerp(high[1],T.netHalf,tableShare);
      low[2]=lerp(low[2],-T.height,tableShare);
      high[2]=lerp(high[2],Math.max(.4,center[2]+.21),tableShare);
    }
    // Hold the framing steady unless a moving object leaves the working area.
    for(const point of [center,game?.ball?.p,game?.target]) if(point) for(let i=0;i<3;i++) {
      low[i]=Math.min(low[i],Math.floor((point[i]-.21)*4)/4);
      high[i]=Math.max(high[i],Math.ceil((point[i]+.21)*4)/4);
    }
    const key=(globalThis.RubberI18n?.lang??'zh')+view+low.join(',')+high.join(',');
    let state=cache.get(canvas);
    if(!state||state.phoneKey!==key||state.layer.width!==canvas.width||state.layer.height!==canvas.height) {
      const scaleFactor=Math.min(canvas.width/W,canvas.height/H);
      const [baseYaw,basePitch]=axes[view]||axes.perspective;
      const yaw=view==='side'?baseYaw:lerp(baseYaw,90,portrait);
      const pitch=view==='perspective'?lerp(basePitch,48,portrait):basePitch;
      const c=makeCamera(boxCorners(low,high),view,true,yaw,pitch,1,canvas.width/scaleFactor,canvas.height/scaleFactor);
      state={...background(canvas,c,state?.layer),phoneKey:key};cache.set(canvas,state);
    }
    const {c}=state,ctx=startFrame(canvas,state);
    if(!pose){liveSpin.delete(canvas);ctx.restore();return;}
    trace(c,ctx,trail,'rgba(213,255,104,.85)',3);
    const foot=[center[0],center[1],.003];
    if(!c.hiddenBelowTop(center)){
      line(ctx,[c.project(center),c.project(foot)],'rgba(210,232,211,.68)',1.5,[4,5]);
    }
    const n=unit(normal),right=unit(cross(up,n)),paddle={origin:center,normal:n,right,up:cross(n,right)};
    const eye=minus(c.target,scale(c.forward,c.distance)),ball=game?.ball;
    if(game) {
      if(game.target && !game.hit && !c.hiddenBelowTop(game.target)) {
        const aim=c.project(game.target);
        ctx.save();ctx.setLineDash([4,5]);ctx.strokeStyle='#99d7de';ctx.lineWidth=1.8;
        ctx.beginPath();ctx.arc(aim[0],aim[1],13,0,TAU);ctx.stroke();ctx.restore();
        line(ctx,[[aim[0]-4,aim[1]],[aim[0]+4,aim[1]]],'#99d7de',1.2);
        line(ctx,[[aim[0],aim[1]-4],[aim[0],aim[1]+4]],'#99d7de',1.2);
      }
      const history=game.trail||[],hitAt=game.hit?.t??Infinity;
      trace(c,ctx,history.filter(s=>s.t===undefined||s.t<=hitAt).map(s=>s.p||s),'#ffbb90',2.4);
      if(game.hit)trace(c,ctx,[game.hit.p,...history.filter(s=>s.t>hitAt).map(s=>s.p)],colors[-1],2.5);
      for(const e of game.landings||[game.incomingBounce,game.landing]) if(e) {
        if(e.normal && !P.isPlayingSurface(e.normal))continue;
        ring(c,ctx,e,.043,e===game.landing?colors[-1]:'#ffd7af',e.kind==='floor'?-T.height+.002:.002);
      }
    }
    const front=ball && dot(n,c.ortho?scale(c.forward,-1):minus(eye,center))*dot(n,minus(ball.p,center))<0;
    if(!front) paintPaddle(c,ctx,paddle,eye);
    if(ball) {
      let phase=liveSpin.get(canvas);
      if(!phase||ball.t<phase.last)phase={t:ball.t,w:ball.w,mark:unit([-.46,-.67,.59])};
      c.spinPhases=[phase];
      if(ball.w.some((w,i)=>w!==phase.w[i])) {
        phase={t:ball.t,w:ball.w,mark:c.ballMarkAt(ball.t)};c.spinPhases=[phase];
      }
      phase.last=ball.t;liveSpin.set(canvas,phase);
      if(!c.hiddenBelowTop(ball.p))c.drawBall(ctx,ball);
    }else liveSpin.delete(canvas);
    if(front) paintPaddle(c,ctx,paddle,eye);
    ctx.restore();
  }
  // Measured-video replays share this court without creating synthetic strokes or spin.
  function prepareTableLayer(canvas,positions,view,orbit,layer,sportsFloor=false) {
    const bounds=boxCorners([-T.halfLength,-T.netHalf,-T.height],[T.halfLength,T.netHalf,T.net]);
    for(const p of positions) bounds.push(p);
    const camera=makeCamera(bounds,view,true,orbit.yaw,orbit.pitch,orbit.zoom);
    return background(canvas,camera,layer,sportsFloor);
  }
  window.RubberRallyScene={draw,drawVideo,drawPhone,runoutPhase,tableLayer:{prepare:prepareTableLayer,startFrame,trace,ring}};
})();
