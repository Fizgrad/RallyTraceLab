// Shared by the optical comparison in the browser and the SpinDOE release test.
(function(root) {
  'use strict';
  const P=typeof module==='object'?require('./physics.js'):root.RubberPhysics;
  const {lerp}=P.vec;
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

  function parseTrack(csv) {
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
      track.push({t,p:[x,y,z]});
    }
    if(track.at(-1).t-track[0].t>5 || track[6].t-track[0].t>.060000001)
      throw Error('每段最多 5 秒，最初七帧须在 60 ms 内。');
    const origin=track[0].t;
    return track.map(({t,p})=>({t:t-origin,p}));
  }
  function compare(track,w,environment=P.defaults) {
    if(!Array.isArray(w)||w.length!==3||!w.every(Number.isFinite)) throw Error('请填写实测三轴自旋。');
    const initial={...regression(track.slice(0,7)),w},i=bounceObservation(track);
    if(i!==null && i<9) throw Error('初始观测太靠近落台，请保留更多落台前的帧。');
    if(initial.v.some(v=>!Number.isFinite(v)) || P.vec.length(initial.v)>60 || P.vec.length(w)>2*Math.PI*500)
      throw Error('输入超出本工具的球速或自旋范围。');
    const observedBounce=i===null?null:track[i];
    const end=Math.min(track.at(-1).t,observedBounce?observedBounce.t+.1:initial.t+.30);
    const path=[],result=predict(initial,end,path,environment);
    const landingError=observedBounce&&result.bounce?Math.hypot(...[0,1].map(k=>observedBounce.p[k]-result.bounce.p[k])):null;
    const postTime=observedBounce?observedBounce.t+.1:null;
    const post=postTime!==null&&end>=postTime-1e-9?observedAt(track,postTime):null;
    const postError=post&&result.s?P.vec.length(P.vec.minus(post,result.s.p)):null;
    return {initial,end,path,predictedBounce:result.bounce,observedBounce,landingError,postError};
  }
  const api={regression,bounceObservation,observedAt,predict,parseTrack,compare};
  if(typeof module==='object'&&module.exports) module.exports=api;
  else root.RubberOptical=api;
})(typeof window==='object'?window:globalThis);
