// External SpinDOE flight benchmark. Extract trajectories.zip from
// https://github.com/cogsys-tuebingen/spindoe/tree/ebc8a9eac32e42cdbe2978767ef0134d67dfc123/data/trajectories
// ZIP SHA-256: c2a5e0597117c5af59d0e56a95aa3e35f541ad255b3e2687d92dc3e0c5fb5474
// then run: node site/tests/validate-flight.cjs /path/to/extracted/csvs
// Method and measurement setup: https://arxiv.org/abs/2303.03879, section V.
// This uses the published position + pre-bounce spin files. No model parameter
// is fitted or optimized. The launcher table has no raised net in the published
// coordinate-frame image. No positions, velocities or spins are reset at impact.
const fs=require('node:fs');
const path=require('node:path');
const P=require('../dist/assets/physics.js');
const dir=process.argv[2];
if(!dir) throw Error('Pass the directory containing SpinDOE index.csv and numbered trajectory CSVs.');
const {length,minus,lerp}=P.vec;
const read=(f,sep)=>fs.readFileSync(path.join(dir,f),'utf8').trim().split(/\r?\n/).map(line=>line.split(sep));
const index=read('index.csv',',').slice(1).map(row=>row.map(Number));
const table=[[-P.TABLE.halfLength,-P.TABLE.halfWidth,-.025],[P.TABLE.halfLength,P.TABLE.halfWidth,0]];
// Proper rotation between the published table frame and RubberBox. Z origin
// is used as published, without vertical recalibration from evaluation shots.
const rotate=([x,y,z])=>[-y,x,z];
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
function predict(start,end) {
  let s=start,bounce=null,plane=null;
  while(s.t<end-1e-9) {
    const step=Math.min(P.STEP,end-s.t),next=P.advance(s,step,P.defaults.air);
    if(!plane && s.p[2]>=P.R && next.p[2]<P.R) {
      const fraction=(P.R-s.p[2])/(next.p[2]-s.p[2]);
      plane=P.advance(s,step*fraction,P.defaults.air).p;
    }
    const evt=P.sweepBox(s.p,next.p,table);
    if(!evt){s=next;continue;}
    const dt=step*evt.fraction,impact=P.advance(s,dt,P.defaults.air);
    // A vertical upper-face hit is the scored class; if the prediction misses,
    // the ballistic path is still scored at the observed post-bounce timestamp.
    if(evt.normal[2]<=.01) return {s:null,bounce,plane};
    if(!bounce) bounce=impact;
    const rebound=P.tableRebound(impact,evt.normal,P.defaults);
    s=P.advance(rebound,step-dt,P.defaults.air);
  }
  return {s,bounce,plane};
}
const metrics={free100:[],free100BeyondInput:[],landingXY:[],landingTime:[],post100:[],observedBounceZ:[]};
const missed=[];
const counts={files:0,invalidTime:0,resolved:0,eligible:0,predictedBounces:0,post100Observed:0,post100Terminal:0};
for(const [id,...spin] of index) {
  counts.files++;
  const track=read(String(id).padStart(3,'0')+'.csv',';').map(row=>{
    const [t,...p]=row.map(Number);return {t,p:rotate(p)};
  });
  if(track.some((s,i)=>i && s.t<=track[i-1].t)){counts.invalidTime++;continue;}
  const idx=bounceObservation(track);
  if(idx===null) continue;
  counts.resolved++;
  // Fit the incoming velocity only to the first seven observations (~41 ms).
  // Place that velocity at their centroid. All scoring lies beyond this window.
  if(idx<9 || track[6].t-track[0].t>.06) continue;
  counts.eligible++;
  const initial={...regression(track.slice(0,7)),w:rotate(spin)},obs=track[idx];
  metrics.observedBounceZ.push(obs.p[2]);
  for(const [key,freeTime] of [['free100',initial.t+.1],['free100BeyondInput',track[6].t+.1]]) {
    const freeObs=observedAt(track,freeTime);
    if(freeTime>=obs.t-.007 || !freeObs) continue;
    // Score free flight in isolation up to the measured pre-impact instant.
    let s=initial;
    while(s.t<freeTime-1e-9) s=P.advance(s,Math.min(P.STEP,freeTime-s.t),P.defaults.air);
    metrics[key].push(length(minus(s.p,freeObs)));
  }
  const end=obs.t+.1,pred=predict(initial,end),postObs=observedAt(track,end);
  if(pred.bounce) {
    counts.predictedBounces++;
    metrics.landingXY.push(Math.hypot(pred.bounce.p[0]-obs.p[0],pred.bounce.p[1]-obs.p[1]));
    metrics.landingTime.push(Math.abs(pred.bounce.t-obs.t));
  } else {
    const reason=[];
    if(!pred.plane) reason.push('no-plane-crossing-by-deadline');
    else {
      if(Math.abs(pred.plane[0])>P.TABLE.halfLength) reason.push('end-line');
      if(Math.abs(pred.plane[1])>P.TABLE.halfWidth) reason.push('side-line');
    }
    missed.push({id,reason,observedAfter100ms:!!postObs,projectedXY:pred.plane?.slice(0,2)});
  }
  if(postObs) {
    counts.post100Observed++;
    if(pred.s) metrics.post100.push(length(minus(pred.s.p,postObs)));
    else counts.post100Terminal++;
  }
}
function summary(values) {
  const sorted=values.slice().sort((a,b)=>a-b);
  const quantile=q=>{const i=(sorted.length-1)*q;return lerp(sorted[Math.floor(i)],sorted[Math.ceil(i)],i%1);};
  return {n:values.length,mean:mean(values),median:quantile(.5),p90:quantile(.9)};
}
console.log(JSON.stringify({counts,missed,units:{position:'m',time:'s'},metrics:Object.fromEntries(
  Object.entries(metrics).map(([key,values])=>[key,summary(values)]))},null,2));
