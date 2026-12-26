// Video times are absolute seconds. Each flight carries the table-frame pose,
// linear velocity and angular velocity of the chosen reconstruction hypothesis.
(() => {
  'use strict';
  const P=typeof window==='undefined'?require('./physics.js'):window.RubberPhysics;
  const R=typeof window==='undefined'?require('./rallies.js'):window.RubberRallies;
  const eps=1e-7;
  const vector=a=>Array.isArray(a) && a.length===3 && a.every(Number.isFinite);
  function create(input) {
    if(!Array.isArray(input?.flights)) return null;
    const flights=[],environment=P.videoEnvironment(input.environment);
    for(const f of input.flights) {
      if(!Array.isArray(f?.samples) || f.samples.length<2 ||
        f.samples.some((s,i)=>!Number.isFinite(s?.t) || ![s.p,s.v,s.w].every(vector) ||
          (i>0 && s.t<=f.samples[i-1].t))) continue;
      const samples=f.samples.map(s=>({t:s.t,p:s.p.slice(),v:s.v.slice(),w:s.w.slice()}));
      flights.push({samples,environment,start:samples[0].t,end:samples.at(-1).t,accepted:f.accepted===true,
        spinIdentifiable:f.spinIdentifiable===true || f.spinSearch?.identifiable===true,
        rmsPx:f.rmsPx,assumedDepth:f.assumedDepth===true});
    }
    if(!flights.length) return null;
    flights.sort((a,b)=>a.start-b.start);
    const start=flights[0].start,end=flights.at(-1).end;
    if(flights.some((f,i)=>i>0 && f.start<flights[i-1].end-eps)) return null;
    const events=[];
    for(const e of input.events||[]) {
      const type=e?.type??e?.event;
      if(!['hit','bounce'].includes(type) || !Number.isFinite(e.t) || e.t<start-eps || e.t>end+eps) continue;
      events.push({type,t:e.t,inferred:e.inferred===true,p:vector(e.p)?e.p.slice():null});
    }
    for(let i=1;i<flights.length;i++) {
      const t=flights[i].start;
      if(Math.abs(t-flights[i-1].end)<=eps && !events.some(e=>Math.abs(e.t-t)<=eps))
        events.push({type:'unknown',t,inferred:false,p:null});
    }
    events.sort((a,b)=>a.t-b.t);
    const selected=flights.find(f=>Number.isFinite(input.startTime) && Math.abs(f.start-input.startTime)<=eps) ||
      flights[input.selectedIndex]||flights[0];
    return {sourceName:String(input.sourceName||''),flights,environment,events,start,end,duration:end-start,selected};
  }
  function flightAt(video,t) {
    // At a shared contact, use the outgoing state. Never bridge a missed interval.
    let lo=0,hi=video.flights.length;
    while(lo<hi) {
      const mid=(lo+hi)>>>1;
      if(video.flights[mid].start<=t+eps) lo=mid+1;else hi=mid;
    }
    const index=lo-1;
    return index>=0 && video.flights[index].end>=t-eps?index:-1;
  }
  function stateAt(flight,time) {
    const samples=flight.samples;
    if(time<=flight.start) return samples[0];
    if(time>=flight.end) return samples.at(-1);
    let lo=0,hi=samples.length-1;
    while(hi-lo>1) {const mid=(lo+hi)>>>1;if(samples[mid].t<=time)lo=mid;else hi=mid;}
    const a=samples[lo],b=samples[hi],r=(time-a.t)/(b.t-a.t);
    const mix=(u,v)=>u.map((n,i)=>n+r*(v[i]-n));
    return {t:time,p:mix(a.p,b.p),v:mix(a.v,b.v),w:mix(a.w,b.w)};
  }
  function trialContact(flight,events) {
    // Give an observed shot priority. Otherwise the trial is a hypothetical
    // return on the receiving half, before the ball comes too near the tabletop.
    const endHit=events.some(e=>e.type==='hit' && Math.abs(e.t-flight.end)<=eps);
    for(let i=flight.samples.length-1;i>=0;i--) {
      const s=flight.samples[i],side=Math.sign(s.p[0]),marked=endHit && i===flight.samples.length-1;
      if(!side || (!marked && side*s.v[0]<=0)) continue;
      const overTable=Math.abs(s.p[0])<=P.TABLE.halfLength+P.R && Math.abs(s.p[1])<=P.TABLE.halfWidth+P.R;
      if(s.p[2]<(overTable?.10:P.R-P.TABLE.height+.08)) continue;
      const stance=R.playerAt(s.p,side);
      if(stance.outsideReach || stance.placementIssue) continue;
      if(events.some(e=>e.type==='bounce' && Math.abs(e.t-s.t)<=eps)) continue;
      return {side,t:s.t,state:{...s,t:0},environment:flight.environment};
    }
    return null;
  }
  const api={create,flightAt,stateAt,trialContact};
  if(typeof window!=='undefined')window.RubberRallyVideo=api;
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
})();
