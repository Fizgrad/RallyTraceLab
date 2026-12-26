// External SpinDOE flight benchmark. Extract trajectories.zip from
// https://github.com/cogsys-tuebingen/spindoe/tree/ebc8a9eac32e42cdbe2978767ef0134d67dfc123/data/trajectories
// ZIP SHA-256: c2a5e0597117c5af59d0e56a95aa3e35f541ad255b3e2687d92dc3e0c5fb5474
// then run: node tests/validate-flight.cjs /path/to/extracted/csvs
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
const {regression,bounceObservation,observedAt,predict,compare}=require('../dist/assets/optical-flight.js');
const mean=a=>a.reduce((sum,value)=>sum+value,0)/a.length;
const rotate=([x,y,z])=>[-y,x,z];
function summary(values) {
  const sorted=values.slice().sort((a,b)=>a-b);
  const quantile=q=>{const i=(sorted.length-1)*q;return lerp(sorted[Math.floor(i)],sorted[Math.ceil(i)],i%1);};
  return {n:values.length,mean:mean(values),median:quantile(.5),p90:quantile(.9)};
}
function score(refine=false) {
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
    const first=track.slice(0,7),w=rotate(spin),obs=track[idx];
    // The optional launch fit sees the same seven positions and spin. Keep the
    // observed bounce frame and table parameters identical in both arms.
    const initial=refine?compare(first,w,P.defaults,{refine:true}).initial:{...regression(first),w};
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
  return {counts,missed,metrics:Object.fromEntries(Object.entries(metrics).map(([key,values])=>[key,summary(values)]))};
}
const {counts,missed,metrics:report}=score();
if(process.argv.includes('--check')) {
  const assert=require('node:assert/strict');
  assert.deepEqual([counts.files,counts.invalidTime,counts.resolved,counts.eligible,counts.post100Observed],[232,4,152,148,135]);
  assert.ok(counts.predictedBounces>=143 && counts.post100Terminal===0,'Flight coverage regressed');
  for(const [name,minCount,medianMax,p90Max] of [
    ['free100BeyondInput',77,.026,.067],['landingXY',143,.080,.190],['post100',135,.090,.190],
    ['landingTime',143,.012,.028]
  ]) {
    const m=report[name];
    assert.ok(m.n>=minCount && m.median<=medianMax && m.p90<=p90Max,name+' release tolerance exceeded');
  }
}
// Keep the release check on the published baseline. Report the experimental
// initializer separately, including any additional missed bounces.
const refinedLaunch=process.argv.includes('--compare-launch')?score(true):undefined;
console.log(JSON.stringify({counts,missed,units:{position:'m',time:'s'},metrics:report,refinedLaunch},null,2));
