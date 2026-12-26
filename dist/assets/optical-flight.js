// Shared by the optical comparison in the browser and the SpinDOE release test.
(function(root) {
  'use strict';
  const P=typeof module==='object'?require('./physics.js'):root.RubberPhysics;
  const {lerp,plus,minus,scale,cross,dot,length}=P.vec;
  const table=[[-P.TABLE.halfLength,-P.TABLE.halfWidth,-.025],[P.TABLE.halfLength,P.TABLE.halfWidth,0]];
  const mean=a=>a.reduce((s,x)=>s+x,0)/a.length;
  function regression(points) {
    const t=mean(points.map(s=>s.t));
    const p=[0,1,2].map(i=>mean(points.map(s=>s.p[i])));
    const dt2=points.reduce((sum,s)=>sum+(s.t-t)**2,0);
    const v=p.map((p0,i)=>points.reduce((sum,s)=>sum+(s.t-t)*(s.p[i]-p0),0)/dt2);
    return {t,p,v};
  }
  function bounceObservation(track) {
    // First resolved V-shaped reversal within the table and 8 cm of its plane.
    // Require dense descending and ascending samples; no model residual filter.
    for(let i=2;i<track.length-2;i++) {
      const a=track.slice(i-2,i+3),p=a[2].p,z=a.map(s=>s.p[2]);
      if(Math.abs(p[0])>P.TABLE.halfLength || Math.abs(p[1])>P.TABLE.halfWidth || Math.abs(z[2])>.08) continue;
      if(z[0]>z[1] && z[1]>=z[2] && z[2]<z[3] && z[3]<z[4] && a.every((s,j)=>!j || s.t-a[j-1].t<=.02)) return i;
    }
    return null;
  }
  function observedAt(track,t) {
    const j=track.findIndex(s=>s.t>=t);
    if(j<1) return null;
    const a=track[j-1],b=track[j];
    if(b.t-a.t>.02) return null;
    return a.p.map((x,i)=>lerp(x,b.p[i],(t-a.t)/(b.t-a.t)));
  }
  function predict(start,end,positions,environment=P.defaults) {
    let s=start,bounce=null,plane=null;
    while(s.t<end-1e-9) {
      if(positions) positions.push(s);
      const step=Math.min(P.STEP,end-s.t),next=P.advance(s,step,environment.air);
      if(!plane && s.p[2]>=P.R && next.p[2]<P.R) {
        const fraction=(P.R-s.p[2])/(next.p[2]-s.p[2]);
        plane=P.advance(s,step*fraction,environment.air).p;
      }
      const evt=P.sweepBox(s.p,next.p,table);
      if(!evt){s=next;continue;}
      const {state:impact,normal}=P.impactState(s,step,{...evt,kind:'table'},environment.air);
      if(positions) positions.push(impact);
      // An upper-surface hit is the scored class; if the prediction misses,
      // the ballistic path is still scored at the observed post-bounce timestamp.
      if(!P.isPlayingSurface(normal)) return {s:null,bounce,plane};
      if(!bounce) bounce=impact;
      const rebound=P.tableRebound(impact,normal,environment);
      s=P.advance(rebound,Math.max(0,next.t-impact.t),environment.air);
    }
    if(positions) positions.push(s);
    return {s,bounce,plane};
  }

  function parseTrack(csv,restingCenterZ=P.R) {
    if(!Number.isFinite(restingCenterZ) || Math.abs(restingCenterZ)>20) throw Error('请检查静置球心的高度。');
    const rows=csv.trim().replace(/^\uFEFF/,'').split(/\r?\n/);
    if(rows.shift().trim().toLowerCase()!=='t,x,y,z') throw Error('表头应为 t,x,y,z。');
    if(rows.length<10 || rows.length>5000) throw Error('需要 10 至 5000 帧。');
    const track=[];
    for(const row of rows) {
      const cells=row.split(',');
      const [t,x,y,z]=cells.map(Number);
      if(cells.length!==4 || cells.some(v=>!v.trim() || !Number.isFinite(Number(v))) ||
         (track.length && t<=track.at(-1).t) || Math.max(Math.abs(x),Math.abs(y),Math.abs(z))>20)
        throw Error('请检查米制坐标及严格递增的时间。');
      // Only an independently supplied resting ball fixes a vertical offset.
      // The lowest sample of a bounce need not coincide with physical contact.
      track.push({t,p:[x,y,z+(P.R-restingCenterZ)]});
    }
    if(track.at(-1).t-track[0].t>5 || track[6].t-track[0].t>.060000001)
      throw Error('每段最多 5 秒，最初七帧须在 60 ms 内。');
    const origin=track[0].t;
    return track.map(({t,p})=>({t:t-origin,p}));
  }
  function atTime(s,t,air) {
    const count=Math.ceil(Math.abs(t-s.t)/P.STEP),dt=(t-s.t)/(count||1);
    for(let i=0;i<count;i++) s=P.advance(s,dt,air);
    return s;
  }

  // Fit short free-flight windows about their mean time. Subtract the nonlinear
  // RK displacement, then solve the remaining weighted position/velocity fit.
  // For prediction this window is always the first seven observations only.
  function fitArc(points,w,air) {
    let state={...regression(points),w};
    const {t}=state;
    const offsets=points.map(o=>o.t-t);
    for(let iteration=0;iteration<8;iteration++) {
      if(!(length(state.v)<=30)) return null;
      const errors=points.map(o=>minus(o.p,atTime(state,o.t,air).p));
      const sizes=errors.map(length),median=sizes.slice().sort((a,b)=>a-b)[Math.floor(points.length/2)];
      const width=Math.max(.0015,2*median);
      let a=0,b=0,c=0,position=[0,0,0],velocity=[0,0,0];
      for(let i=0;i<points.length;i++) {
        const weight=1/(1+(sizes[i]/width)**2),dt=offsets[i];
        a+=weight;b+=dt*weight;c+=dt*dt*weight;
        position=plus(position,scale(errors[i],weight));
        velocity=plus(velocity,scale(errors[i],weight*dt));
      }
      const det=a*c-b*b;
      if(!(det>1e-12)) return null;
      const dp=scale(minus(scale(position,c),scale(velocity,b)),1/det);
      const dv=scale(minus(scale(velocity,a),scale(position,b)),1/det);
      state={t,p:plus(state.p,dp),v:plus(state.v,dv),w};
      if(length(dp)<1e-9 && length(dv)<1e-7) break;
    }
    if(!(length(state.v)<=30)) return null;
    const errors=points.map(o=>length(minus(o.p,atTime(state,o.t,air).p)));
    const rms=Math.sqrt(mean(errors.map(d=>d*d)));
    const speedNoise=Math.max(.0002,rms/Math.sqrt(3))/Math.sqrt(offsets.reduce((s,dt)=>s+dt*dt,0));
    return {state,rms,speedNoise,maxError:Math.max(...errors)};
  }

  // This is a separate, retrospective measurement. Neither arm is used to
  // update the forward prediction. Leave the nearest exposure out as a check.
  function measureTable(track,w,environment=P.defaults) {
    const reject=reason=>({ok:false,reason});
    const i=bounceObservation(track);
    if(i===null) return reject('实测未识别落台');
    if(bounceObservation(track.slice(i+1))!==null) return reject('请只保留一次落台。');
    const mark=track[i],air=environment.air;
    const left=track.slice(0,i).filter(o=>mark.t-o.t<=.06000001);
    const right=track.slice(i+1).filter(o=>o.t-mark.t<=.06000001);
    const sparse=arm=>arm.length<6 || arm.at(-1).t-arm[0].t<.018 ||
      arm.some((o,j)=>j && o.t-arm[j-1].t>.02000001);
    if(sparse(left)||sparse(right)) return reject('落台前后各需在 60 ms 内至少 6 帧，且各覆盖至少 18 ms。');
    const incoming=fitArc(left,w,air);
    // Reject large residuals even if the robust fit downweighted an outlier.
    const unstable=fit=>!fit || !(fit.rms<=.002 && fit.maxError<=.004);
    const noise='落台附近的速度或位置不稳定，请检查测量和时间戳。';
    if(unstable(incoming)) return reject(noise);
    const up=[0,0,1],rest=[0,0,0];
    let spin=w,before,after,outgoing;
    // The measured horizontal velocity impulse determines post-impact spin
    // under the thin-shell, zero-twist table model. Iterate its effect on lift.
    for(let k=0;k<5;k++) {
      outgoing=fitArc(right,spin,air);
      if(unstable(outgoing)) return reject(noise);
      let lo=left.at(-1).t,hi=right[0].t;
      const gap=t=>atTime(incoming.state,t,air).p[2]-atTime(outgoing.state,t,air).p[2];
      if(!(gap(lo)>=0 && gap(hi)<=0)) return reject(noise);
      for(let j=0;j<22;j++) {
        const mid=(lo+hi)/2;
        if(gap(mid)>0) lo=mid;else hi=mid;
      }
      const t=(lo+hi)/2;
      before=atTime(incoming.state,t,air);after=atTime(outgoing.state,t,air);
      spin=plus(w,scale(cross(up,minus(after.v,before.v)),-P.KAPPA/P.R));
    }
    const contact=scale(plus(before.p,after.p),.5);
    if(Math.abs(contact[2]-P.R)>.004) return reject('接触高度偏离球半径，请用独立测量的静置球心检查高度基准。');
    if(Math.abs(contact[0])>P.TABLE.halfLength-P.R || Math.abs(contact[1])>P.TABLE.halfWidth-P.R)
      return reject('落点太靠近台边，无法标定平面反弹。');
    const check=atTime(mark.t<before.t?before:after,mark.t,air);
    if(length(minus(before.p,after.p))>.004 || length(minus(check.p,mark.p))>.004) return reject(noise);
    const approach=-before.v[2],out=after.v[2],ratio=out/approach;
    const velocityNoise=Math.hypot(incoming.speedNoise,outgoing.speedNoise);
    if(!(approach>.5 && out>0 && velocityNoise/approach<.04)) return reject(noise);
    // Invert the unclipped branch only. A saturated restitution cannot identify
    // the reference coefficient in the environment controls.
    const tableE=ratio+P.tableLossPerSpeed*(approach-P.tableTestSpeed);
    const margin=2*velocityNoise/approach;
    if(!(ratio>.30+margin && ratio<.98-margin && tableE>=.45 && tableE<=.97))
      return reject('反弹速度比超出可标定范围，请核实碰前后球速。');
    const {slip,tangent}=P.contactState(before,up,rest);
    const delta=minus(before.v,after.v);delta[2]=0;
    const impulse=length(delta),limit=slip/(1+P.KAPPA);
    const tolerance=Math.max(.04,3*velocityNoise);
    const projection=slip>0?dot(delta,tangent)/slip:0;
    if(length(minus(delta,scale(tangent,slip>0?Math.max(0,projection)/slip:0)))>tolerance ||
        impulse>limit+tolerance) return reject('切向冲量与实测自旋不符，请检查自旋方向和坐标轴。');
    // A rolling exit supplies at most a lower bound on kinetic friction.
    const mu=impulse/(approach+out);
    const sliding=impulse>tolerance && limit-impulse>tolerance && mu>=.02 && mu<=.60;
    return {ok:true,t:before.t,p:contact,approach,ratio,tableE,tableMu:sliding?mu:null,
      rms:Math.max(incoming.rms,outgoing.rms)};
  }

  function compare(track,w,environment=P.defaults,{refine=false}={}) {
    if(!Array.isArray(w)||w.length!==3||!w.every(Number.isFinite)) throw Error('请填写实测三轴自旋。');
    const first=track.slice(0,7),i=bounceObservation(track);
    const arc=refine?fitArc(first,w,environment.air):null;
    const initial=arc?.state || {...regression(first),w};
    if(i!==null && i<9) throw Error('初始观测太靠近落台，请保留更多落台前的帧。');
    if(initial.v.some(v=>!Number.isFinite(v)) || P.vec.length(initial.v)>60 || P.vec.length(w)>2*Math.PI*500)
      throw Error('输入超出本工具的球速或自旋范围。');
    const measurement=refine?measureTable(track,w,environment):null;
    const observedBounce=measurement?.ok?measurement:i===null?null:track[i];
    const end=Math.min(track.at(-1).t,observedBounce?observedBounce.t+.1:initial.t+.30);
    const path=[],result=predict(initial,end,path,environment);
    const landingError=observedBounce&&result.bounce?Math.hypot(...[0,1].map(k=>observedBounce.p[k]-result.bounce.p[k])):null;
    const postTime=observedBounce?observedBounce.t+.1:null;
    const post=postTime!==null&&end>=postTime-1e-9?observedAt(track,postTime):null;
    const postError=post&&result.s?P.vec.length(P.vec.minus(post,result.s.p)):null;
    return {initial,end,path,predictedBounce:result.bounce,observedBounce,landingError,postError,measurement,refined:!!arc};
  }
  const api={regression,bounceObservation,observedAt,predict,parseTrack,compare,measureTable};
  if(typeof module==='object'&&module.exports) module.exports=api;
  else root.RubberOptical=api;
})(typeof window==='object'?window:globalThis);
