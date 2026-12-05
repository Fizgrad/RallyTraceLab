/* A phone owns the racket and all ball contacts. A display receives bounded,
   absolute snapshots; losing one packet cannot lose a contact or keep an old shot alive. */
(() => {
  'use strict';
  const v3=(v,limit)=>Array.isArray(v)&&v.length===3&&v.every(x=>Number.isFinite(x)&&Math.abs(x)<=limit);
  const number=(v,lo,hi)=>Number.isFinite(v)&&v>=lo&&v<=hi;
  const text=v=>typeof v==='string'&&v.length<=240;
  const flag=v=>typeof v==='boolean';
  const phaseList=['idle','active','permission','stopped','error'];
  const reasons=['idle','waitingOrientation','waitingMotion','faceUp','holdStill','sampling','sampleGap','ready'];
  const materials=['inverted','short','raw','medium','long','anti'];
  const poseAxis=v=>v3(v,1.01)&&number(Math.hypot(...v),.96,1.04);
  const point=e=>e&&number(e.t,0,10)&&v3(e.p,50);
  const vector=v=>v?.map(x=>Math.round(x*10000)/10000)??null;
  const mark=e=>e?{t:e.t,p:vector(e.p),normal:vector(e.normal),kind:e.kind}:null;
  const event=e=>e==null||(point(e)&&poseAxis(e.normal)&&['table','floor','net'].includes(e.kind));

  function compactGame(g) {
    if(!g)return null;
    const ball=g.ball;
    // A reduced path still has to reach the exact table and racket contacts.
    const contacts=[g.incomingBounce,g.hit,g.landing].filter(Boolean);
    const trail=[], n=Math.min(20-contacts.length,g.trail.length);
    for(let i=0;i<n;i++){
      const p=g.trail[n===1?0:Math.round(i*(g.trail.length-1)/(n-1))];
      trail.push({t:p.t,p:vector(p.p)});
    }
    for(const e of contacts)if(!trail.some(p=>p.t===e.t))trail.push({t:e.t,p:vector(e.p)});
    trail.sort((a,b)=>a.t-b.t);
    return {phase:g.phase,outcome:g.outcome,fault:g.fault,ball:ball?{p:vector(ball.p),v:vector(ball.v),w:vector(ball.w),t:ball.t}:null,
      target:vector(g.target),incomingBounce:mark(g.incomingBounce),landing:mark(g.landing),
      hit:g.hit?{t:g.hit.t,p:vector(g.hit.p),speed:g.hit.speed,spin:g.hit.spin}:null,trail};
  }
  function validGame(g) {
    if(g===null)return true;
    if(!g||!['idle','incoming','outgoing','ended'].includes(g.phase)||
      ![null,'in','out','net','miss','interrupted','unassessed'].includes(g.outcome)||
      ![null,'ownTable','floor','tableSide','volley','edge','handle','positionCorrection'].includes(g.fault))return false;
    return (g.ball===null?g.phase==='idle':point(g.ball)&&v3(g.ball.v,250)&&v3(g.ball.w,12000))&&
      (g.target===null||v3(g.target,50))&&event(g.incomingBounce)&&event(g.landing)&&
      (g.hit===null||(point(g.hit)&&number(g.hit.speed,0,250)&&number(g.hit.spin,0,2000)))&&
      Array.isArray(g.trail)&&g.trail.length<=20&&g.trail.every(point);
  }
  function compact(f) {
    const s=f.s;
    return {...f,s:{status:s.status,reason:s.reason,progress:s.progress,still:s.still,source:s.source,restThreshold:s.restThreshold,
      position:vector(s.position),positionUncertain:!!s.positionUncertain,velocity:vector(s.velocity),acceleration:vector(s.acceleration),normal:vector(s.normal),longAxis:vector(s.longAxis),
      gyroAvailable:s.gyroAvailable,angularVelocity:vector(s.angularVelocity)},game:compactGame(f.game)};
  }
  function valid(f) {
    const s=f?.s;
    if(!s||!phaseList.includes(f.phase)||!text(f.message)||!text(f.practiceNote))return false;
    return Number.isSafeInteger(f.seq)&&f.seq>0&&number(f.stamp,0,1e12)&&Number.isSafeInteger(f.epoch)&&Number.isSafeInteger(f.shotId)&&
      number(f.origin,-75,250)&&['slow','fast'].includes(f.feed)&&materials.includes(f.rubber)&&flag(f.moved)&&flag(f.centered)&&flag(f.canServe)&&
      number(f.countdown,0,2)&&number(f.hz,0,5000)&&['idle','calibrating','tracking'].includes(s.status)&&reasons.includes(s.reason)&&
      number(s.progress,0,1.001)&&(s.restThreshold==null||number(s.restThreshold,0,4))&&flag(s.still)&&[null,'linear','gravity'].includes(s.source)&&v3(s.position,150)&&v3(s.velocity,150)&&
      (s.positionUncertain===undefined||flag(s.positionUncertain))&&v3(s.acceleration,1000)&&poseAxis(s.normal)&&poseAxis(s.longAxis)&&Math.abs(s.normal.reduce((sum,v,i)=>sum+v*s.longAxis[i],0))<.03&&
      flag(s.gyroAvailable)&&(s.angularVelocity===null||v3(s.angularVelocity,6000))&&validGame(f.game);
  }
  function validCommand(c) {
    if(!c||typeof c!=='object')return false;
    if(['feed','end','recenter'].includes(c.action))return true;
    return c.action==='settings'&&['slow','fast'].includes(c.feed)&&materials.includes(c.rubber);
  }
  const mix=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t);
  function intermediate(a,b,u) {
    if(!a||u>=1||a.epoch!==b.epoch||a.shotId!==b.shotId||a.s.status!==b.s.status||a.stamp>=b.stamp||b.stamp-a.stamp>150)return b;
    // Take the short step between two measured poses. Fall back to the latest
    // orientation on a very large turn rather than averaging opposing axes.
    const n=mix(a.s.normal,b.s.normal,u),up=mix(a.s.longAxis,b.s.longAxis,u);
    let axes={};
    const length=Math.hypot(...n);
    if(length>.7){
      const normal=n.map(v=>v/length),along=up.reduce((sum,v,i)=>sum+v*normal[i],0);
      const tangent=up.map((v,i)=>v-along*normal[i]),span=Math.hypot(...tangent);
      if(span>.7)axes={normal,longAxis:tangent.map(v=>v/span)};
    }
    // A confirmed stop fixes a measured endpoint. On lift-off the first new
    // measurement is already available, so neither transition needs a blend.
    const blendPose=!a.s.still&&!b.s.still&&a.s.reason===b.s.reason;
    const frame={...b,s:blendPose?{...b.s,position:mix(a.s.position,b.s.position,u),...axes}:b.s};
    const old=a.game,cur=b.game;
    if(old?.ball&&cur?.ball&&old.phase===cur.phase&&!!old.incomingBounce===!!cur.incomingBounce&&!!old.landing===!!cur.landing) {
      frame.game={...cur,ball:{...cur.ball,t:old.ball.t+(cur.ball.t-old.ball.t)*u,p:mix(old.ball.p,cur.ball.p,u)}};
    }
    return frame;
  }

  function create({capture,redraw,applyCommand,isDisplay,isController}) {
    let role='',send=null,timer=0,raf=0,watchdog=0,seq=0,lastArrival=0,lastSent=-Infinity;
    let latest=null,previous=null,stale=false,trail=[];
    function publish() {
      if(role!=='controller'||!isController())return;
      const now=performance.now(),f=capture(now);
      if(now-lastSent<240&&f.phase!=='active'&&!f.countdown&&!f.game)return;
      lastSent=now;
      send('frame',{...compact(f),seq:++seq,stamp:now});
    }
    function animate(now) {
      raf=0;
      if(role!=='display'||!latest||!isDisplay())return;
      if(now-lastArrival>1200) {stale=true;trail=[];redraw(true);return;}
      redraw(latest.phase!=='active');
      if(latest.phase==='active'&&now-lastArrival<120)raf=requestAnimationFrame(animate);
      else watchdog=setTimeout(()=>animate(performance.now()),1202-(now-lastArrival));
    }
    function disconnect() {
      role='';send=null;latest=previous=null;trail=[];stale=false;seq=0;lastSent=-Infinity;
      clearInterval(timer);timer=0;clearTimeout(watchdog);watchdog=0;cancelAnimationFrame(raf);raf=0;
      redraw(true);
    }
    function connect(next,transmit) {
      disconnect();
      if(typeof transmit!=='function'||!(next==='display'&&isDisplay()||next==='controller'&&isController()))return false;
      role=next;send=transmit;
      if(role==='controller'){publish();timer=setInterval(publish,1000/30);}
      else redraw(true);
      return true;
    }
    function receive(kind,payload) {
      if(role==='controller'&&kind==='command'&&isController()&&validCommand(payload)){applyCommand(payload);return true;}
      if(role!=='display'||kind!=='frame'||!isDisplay()||!valid(payload)||latest&&payload.seq<=latest.seq)return false;
      const now=performance.now();
      if(!latest||payload.epoch!==latest.epoch||stale)trail=[];
      // Skip missing samples on the unordered channel instead of replaying a
      // movement across a network gap.
      previous=!stale&&latest&&payload.seq===latest.seq+1&&now-lastArrival<100?latest:null;
      latest=payload;lastArrival=now;stale=false;
      if(payload.s.status==='tracking'&&payload.s.reason==='ready'){
        const p=payload.s.position;
        trail.push({t:now,p:[-1.45+p[0],p[1],payload.origin/100+p[2]]});
        trail=trail.filter(x=>now-x.t<=1300).slice(-75);
      } else trail=[];
      clearTimeout(watchdog);watchdog=0;
      if(!raf)raf=requestAnimationFrame(animate);
      return true;
    }
    return {connect,disconnect,receive,command(c){if(role==='display'&&!stale&&latest&&validCommand(c))send('command',c);},
      get connected(){return !!role;},
      get stale(){return stale;},get trail(){return trail;},
      get heldFrame(){return stale&&latest?.s.status==='tracking'?latest:null;},
      read(now){if(stale||!latest)return null;if(!previous)return latest;
        const dt=latest.stamp-previous.stamp;
        const blendTime=Math.min(dt,1000/30);
        return intermediate(previous,latest,blendTime>0?Math.min(1,Math.max(0,(now-lastArrival)/blendTime)):1);}
    };
  }
  const api={create,compact,valid,validCommand,intermediate};
  if(typeof window!=='undefined')window.RubberLanDisplay=api;
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
})();
