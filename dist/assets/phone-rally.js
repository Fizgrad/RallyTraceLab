/* One real-time receive. The programmed feed ends at launch. All later contacts
   use the live measured paddle and the same SI ball / rubber model as the lab. */
(() => {
  'use strict';
  const P=typeof window!=='undefined'?window.RubberPhysics:require('./physics.js');
  const {plus,minus,scale,dot,cross,length,unit,clamp,lerp}=P.vec;
  // Match Court.drawPaddle: the tracked centre lies on the front rubber.
  const width=.077, height=.091, depth=.013, handleZ=-.005;
  const size=Math.max(...P.RACKET_HANDLE.map(([x,y])=>Math.hypot(x,y,handleZ)),Math.hypot(height,depth));
  const maxContactInterval=.05; // Sampling policy for swept incoming racket contacts, in seconds.
  const zero=()=>[0,0,0],finite=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);
  const mix=(a,b,f)=>a.map((x,i)=>lerp(x,b[i],f));
  const feeds={slow:{speed:3.6,spin:6},fast:{speed:6.7,spin:27}};
  const empty=()=>({phase:'idle',outcome:null,fault:null,t:0,ball:null,trail:[],hit:null,landing:null,
    incomingBounce:null,target:null,targetTime:null,feed:null,events:[]});

  // Use unit quaternions to interpolate the actual sampled poses through edge-on
  // orientations. The input columns describe blade width, length and front normal.
  function quaternion(right,up,n) {
    const m=[right,up,n],d=[right[0],up[1],n[2]],trace=d[0]+d[1]+d[2];
    if(trace>0) {
      const f=Math.sqrt(1+trace)*2;
      return [(up[2]-n[1])/f,(n[0]-right[2])/f,(right[1]-up[0])/f,f/4];
    }
    const i=d.indexOf(Math.max(...d)),j=(i+1)%3,k=(i+2)%3;
    const f=Math.sqrt(1+d[i]-d[j]-d[k])*2,q=[0,0,0,0];
    q[i]=f/4;q[j]=(m[i][j]+m[j][i])/f;q[k]=(m[i][k]+m[k][i])/f;q[3]=(m[j][k]-m[k][j])/f;
    return q;
  }
  function samplePose(p) {
    if(!p?.valid || !finite(p.center)||!finite(p.normal)||!finite(p.up)) return null;
    const n=unit(p.normal),right=unit(cross(p.up,n));
    if(length(n)<.99 || length(right)<.99) return null;
    return {center:p.center.slice(),q:quaternion(right,cross(n,right),n)};
  }
  function rotate(q,v) {
    const axis=q.slice(0,3),twice=scale(cross(axis,v),2);
    return plus(v,plus(scale(twice,q[3]),cross(axis,twice)));
  }
  function sweep(a,b,dt) {
    let qb=b.q;
    let product=a.q.reduce((sum,x,i)=>sum+x*qb[i],0);
    if(product<0) {qb=qb.map(v=>-v);product=-product;}
    const angle=Math.acos(clamp(product,0,1)),sine=Math.sin(angle);
    const av=a.q.slice(0,3),bv=qb.slice(0,3);
    const axis=plus(minus(scale(bv,a.q[3]),scale(av,qb[3])),cross(av,bv));
    const derivedOmega=scale(unit(axis),2*angle/dt),derivedV=scale(minus(b.center,a.center),1/dt);
    return {
      centreAt:f=>mix(a.center,b.center,f), maxSpeed:length(derivedV)+2*angle/dt*size,
      at(f) {
        const q=sine<1e-7?a.q:a.q.map((v,i)=>(v*Math.sin((1-f)*angle)+qb[i]*Math.sin(f*angle))/sine);
        // Differentiate the same sampled centre path and orientation used in the sweep.
        return {center:mix(a.center,b.center,f),n:rotate(q,[0,0,1]),right:rotate(q,[1,0,0]),
          up:rotate(q,[0,1,0]),v:derivedV,omega:derivedOmega};
      }
    };
  }
  // Closest point on a finite elliptical cylinder, including its rounded
  // sphere contact at the rim. Outside the ellipse the Lagrange multiplier
  // increases monotonically, so bisection stays stable near both principal axes.
  function bladeDistance(ball,pose) {
    const offset=minus(ball,pose.center),u=dot(offset,pose.right),v=dot(offset,pose.up),z=dot(offset,pose.n);
    let x=u,y=v;
    if((u/width)**2+(v/height)**2>1) {
      const a2=width**2,b2=height**2;
      let lo=0,hi=Math.hypot(width*u,height*v);
      for(let i=0;i<25;i++) {
        const l=(lo+hi)/2;
        if((u*width/(a2+l))**2+(v*height/(b2+l))**2>1) lo=l;else hi=l;
      }
      x=u*a2/(a2+hi);y=v*b2/(b2+hi);
    }
    let face=(u/width)**2+(v/height)**2>1?'edge':z>=-depth/2?'front':'back';
    let d=clamp(z,-depth,0);
    const bladeDistSq=(u-x)**2+(v-y)**2+(z-d)**2;
    // The visible handle is a flat polygon behind the front rubber. Use the
    // same outline for contact, including the tapered shoulders and pommel.
    if(v<-.05 && (z-handleZ)**2<bladeDistSq) {
      const points=P.RACKET_HANDLE;
      let inside=false,best=Infinity,hx=0,hy=0;
      for(let i=0,j=points.length-1;i<points.length;j=i++) {
        const [a,b]=points[j],[c,e]=points[i],dx=c-a,dy=e-b;
        if((b>v)!==(e>v) && u<a+(v-b)*dx/dy) inside=!inside;
        const f=clamp(((u-a)*dx+(v-b)*dy)/(dx*dx+dy*dy),0,1);
        const px=a+f*dx,py=b+f*dy,ds=(u-px)**2+(v-py)**2;
        if(ds<best){hx=px;hy=py;best=ds;}
      }
      if(inside){hx=u;hy=v;best=0;}
      if(best+(z-handleZ)**2<bladeDistSq){x=hx;y=hy;d=handleZ;face='handle';}
    }
    const point=plus(pose.center,plus(scale(pose.right,x),plus(scale(pose.up,y),scale(pose.n,d))));
    const delta=minus(ball,point),dist=length(delta);
    return {gap:dist-P.R,point,n:dist?scale(delta,1/dist):pose.n,face};
  }
  function bladeImpact(s,h,frame,frameAt,frameStep,rho) {
    const f0=clamp(frameAt/frameStep,0,1),center=frame.centreAt(f0);
    const speed=length(s.v)+frame.maxSpeed+2;
    if(length(minus(s.p,center))>P.R+size+speed*h) return null;
    function probe(dt) {
      const ball=dt===0?s:P.advance(s,dt,rho);
      const pose=frame.at(clamp((frameAt+dt)/frameStep,0,1)),at=bladeDistance(ball.p,pose);
      return {dt,ball,pose,at};
    }
    function impact(sample) {
      const {ball,pose,at}=sample;
      const u=plus(pose.v,cross(pose.omega,minus(at.point,pose.center)));
      const contact=P.contactState(ball,at.n,u);
      return contact.vn< -1e-5?{...sample,u,contact}:null;
    }
    let dt=0;
    for(let i=0;i<72 && dt<=h;i++) {
      const sample=probe(dt);
      if(sample.at.gap<=2e-7) return impact(sample);
      // Distance to a moving rigid body cannot shrink faster than the sum
      // of ball speed, centre speed and tip rotation speed.
      dt+=sample.at.gap/speed;
    }
    // At a glancing approach the conservative advances can be very short.
    // Bracket residual penetration at intervals of at most 1/5 ball radius,
    // then bisect to the first contacting pose without stepping through it.
    const stride=P.R/(5*speed);
    while(dt<h) {
      const next=Math.min(h,dt+stride);
      let candidate=probe(next);
      if(candidate.at.gap<=2e-7) {
        let lo=dt,hi=next;
        for(let j=0;j<20;j++) {
          const mid=(lo+hi)/2,at=probe(mid);
          if(at.at.gap<=2e-7) {hi=mid;candidate=at;} else lo=mid;
        }
        return impact(candidate);
      }
      dt=next;
    }
    return null;
  }

  function makeFeed(center,feed) {
    const [x,y,z]=[clamp(center[0],-1.82,-1.18),clamp(center[1],-.48,.48),clamp(center[2],.22,.38)];
    const c={...P.makePreset('loop'),incoming:feed.speed,spin:feed.spin,spinAxis:0,axialTilt:0,approach:0,
      reachForward:x-P.defaults.playerX,reachAcross:y-P.defaults.playerY,reachVertical:z-(P.defaults.playerHeight/100*.82-P.TABLE.height)};
    // Recover a launch toward this fixed receive point. Screen candidates for
    // a valid over-net approach and exactly one rebound on the receiving half.
    for(const elevation of [6,10,0,14,-5,18,-10,23,-15,27,31]) {
      const sim=P.simulate({...c,elevation}),first=sim.incoming[0],b=sim.incomingBounce;
      if(!b || first.p[0]<.7 || first.p[2]<.07 || sim.incomingBoundary==='net') continue;
      return {initial:{...first,t:0},target:sim.hit.before.p,targetTime:-first.t};
    }
    return null;
  }
  class Session {
    constructor({feed='slow',rubber='inverted'}={}) {
      this.feed=Object.hasOwn(feeds,feed)?feed:'slow';
      const material=Object.hasOwn(P.materials,rubber)?rubber:'inverted';
      this.config={...P.defaults,...P.rubberDefaults(material)};
      this.stop();
    }
    stop() {this.state=empty();this.previous=null;this.sampleTime=null;return this.state;}
    start(pose,time=0) {
      this.stop();
      const next=samplePose(pose);if(!next || !Number.isFinite(time)) return false;
      const feed=makeFeed(next.center,feeds[this.feed]);if(!feed) return false;
      this.previous=next;this.sampleTime=time;
      Object.assign(this.state,{phase:'incoming',ball:feed.initial,target:feed.target,targetTime:feed.targetTime,feed:this.feed});
      this.remember(true);
      return true;
    }
    remember(force=false) {
      const s=this.state,b=s.ball,last=s.trail.at(-1);
      if(!last || b.t-last.t>=1/75 || (force && b.t!==last.t)) s.trail.push({p:b.p,t:b.t});
      s.t=b.t;
    }
    finish(outcome) {
      this.state.phase='ended';this.state.outcome=outcome;
      this.remember(true);return this.state;
    }
    strike(impact) {
      const g=this.state,{ball,at,u,pose,contact}=impact;
      if(at.face==='edge' || at.face==='handle') {
        g.ball=ball;g.fault=at.face;
        g.events.push({kind:at.face,t:ball.t,p:ball.p,point:at.point,normal:at.n});
        this.finish('unassessed');return;
      }
      const response=P.materialResponse(this.config,-contact.vn,contact.slip);
      const after=P.collide(ball,at.n,u,response);
      g.ball=after;g.phase='outgoing';
      if(!g.incomingBounce) {g.outcome='out';g.fault='volley';}
      g.hit={t:ball.t,p:ball.p,point:at.point,normal:at.n,face:at.face,before:ball,after,response,
        contactVelocity:u,racketSpeed:length(u),centerVelocity:pose.v,angularVelocity:scale(pose.omega,180/Math.PI),
        speed:length(after.v),spin:length(after.w)/(2*Math.PI),rubber:this.config.rubber};
      g.events.push({kind:'racket',t:ball.t,p:ball.p});this.remember(true);
    }
    surface(impact,kind) {
      const g=this.state,b=impact.state,normal=impact.normal,top=P.isPlayingSurface(normal);
      const event={kind,t:b.t,p:b.p,normal,before:b,after:null};
      g.events.push(event);g.ball=b;this.remember(true);
      if(kind==='net') {this.finish(g.outcome||'net');return;}
      if(kind==='floor') {
        if(g.hit && !g.landing) {g.landing=event;g.fault=g.fault||'floor';}
        this.finish(g.outcome||(g.hit?'out':'miss'));return;
      }
      if(!top) {
        if(g.hit && !g.landing) {g.landing=event;g.fault=g.fault||'tableSide';}
        this.finish(g.outcome||(g.hit?'out':'miss'));return;
      }
      event.after=P.tableRebound(b,normal,this.config);g.ball=event.after;
      if(!g.hit) {
        if(g.incomingBounce || b.p[0]>=0) this.finish('miss');else g.incomingBounce=event;
      } else if(g.landing) this.finish(g.outcome);
      else {
        g.landing=event;
        if(b.p[0]<=0) g.fault=g.fault||'ownTable';
        g.outcome=g.outcome||(b.p[0]>0?'in':'out');
      }
    }
    sample(time,pose) {
      if(!Number.isFinite(time) || this.sampleTime===null || time<=this.sampleTime) return this.state;
      const dt=time-this.sampleTime;
      this.sampleTime=time;
      return this.step(dt,pose);
    }
    step(dt,pose) {
      const g=this.state;
      if(g.phase==='idle'||g.phase==='ended') return g;
      const next=samplePose(pose);
      if(!Number.isFinite(dt) || (!g.hit && (!next || dt>maxContactInterval+1e-9))) return this.finish('interrupted');
      if(dt<=0) return g;
      // The endpoint is refined after this IMU interval. Only the physical
      // motion up to that instant may contribute to impact velocity.
      const sweepEnd=next && finite(pose?.uncorrectedCenter)?{...next,center:pose.uncorrectedCenter}:next;
      // Recentring or a lost sensor frame can teleport the tracked origin.
      // Such a discontinuity must never drive a high-speed sweep through a ball.
      if(!g.hit && length(minus(sweepEnd.center,this.previous.center))>.10+45*dt) return this.finish('interrupted');
      const frame=g.hit?null:sweep(this.previous,sweepEnd,dt),start=g.ball.t,end=start+dt;
      this.previous=next;
      while(g.phase!=='ended' && g.ball.t<end-1e-11) {
        const b=g.ball,h=Math.min(P.STEP,end-b.t),full=P.advance(b,h,this.config.air);
        const obstacle=P.nextEvent(b,full);
        const world=obstacle?P.impactState(b,h,obstacle,this.config.air):null;
        const dtMax=world?Math.max(0,world.state.t-b.t):h;
        const paddle=g.hit?null:bladeImpact(b,dtMax,frame,b.t-start,dt,this.config.air);
        if(paddle) this.strike(paddle);
        else if(world) this.surface(world,obstacle.kind);
        else {g.ball=full;this.remember();}
        if(g.ball.t>5 && g.phase!=='ended') this.finish(g.outcome||(g.hit?'out':'miss'));
      }
      if(g.phase==='incoming' && sweepEnd!==next) {
        const physical=frame.at(1);
        if(bladeDistance(g.ball.p,physical).gap>2e-7 &&
            bladeDistance(g.ball.p,{...physical,center:next.center}).gap<=2e-7) {
          // The position update alone introduced an overlap. There is no
          // measured impact time or contact speed, including on the next tick.
          g.fault='positionCorrection';
          return this.finish('unassessed');
        }
      }
      return g;
    }
  }
  const api={Session,maxContactInterval};
  if(typeof module!=='undefined'&&module.exports) module.exports=api;
  if(typeof window!=='undefined') window.RubberPhoneRally=api;
})();
