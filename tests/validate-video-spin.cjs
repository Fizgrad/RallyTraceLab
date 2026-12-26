// Run against the pinned SpinDOE CSVs from tests/fetch-benchmarks.py.
// The solver sees single-camera projections and sparse ideal silhouettes only.
// Neither held-out positions nor the independently recorded spins enter its inputs.
'use strict';
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const G=require('../dist/assets/video-geometry.js');
const P=require('../dist/assets/physics.js');
const {bounceObservation}=require('../dist/assets/optical-flight.js');
const {minus,scale,dot,cross,unit,length}=P.vec;
const width=1920,height=1080,focal=1250;
const eye=[-3.4,-2.1,2.1],forward=unit(minus([.1,.02,.1],eye));
const right=unit(cross(forward,[0,0,1])),down=cross(forward,right);
const rotate=([x,y,z])=>[-y,x,z];
function lens(p) {
  const q=minus(p,eye);
  return [dot(q,right),dot(q,down),dot(q,forward)];
}
function pixel(p) {
  const [x,y,z]=lens(p);
  return [width/2+focal*x/z,height/2+focal*y/z];
}
function silhouette(p) {
  const [x,y,z]=lens(p),den=z*z-P.R*P.R;
  const minor=focal*P.R/Math.sqrt(den),major=focal*P.R*Math.sqrt(x*x+y*y+den)/den;
  return 2*Math.sqrt(minor*major);
}
const corners=[[-1.37,.7625,0],[-1.37,-.7625,0],[1.37,-.7625,0],[1.37,.7625,0]];
const imageCorners=corners.map(pixel);
const cal=G.calibrate(imageCorners,width,height);
const read=(dir,file,sep)=>fs.readFileSync(path.join(dir,file),'utf8').trim().split(/\r?\n/).map(row=>row.split(sep));

function summary(values) {
  if(!values.length)return {count:0,median:null,p90:null,rms:null};
  const sorted=values.slice().sort((a,b)=>a-b);
  const quantile=q=>{
    const i=q*(sorted.length-1),lower=Math.floor(i);
    return sorted[lower]+(sorted[Math.ceil(i)]-sorted[lower])*(i-lower);
  };
  return {count:values.length,median:quantile(.5),p90:quantile(.9),
    rms:Math.sqrt(values.reduce((s,v)=>s+v*v,0)/values.length)};
}

function crossesRegulationNet(segment) {
  for(let i=1;i<segment.length;i++){
    const a=segment[i-1].p,b=segment[i].p;
    if(a[0]===b[0] || a[0]*b[0]>0)continue;
    const k=-a[0]/(b[0]-a[0]);
    if(Math.abs(a[1]+k*(b[1]-a[1]))<=P.TABLE.netHalf+P.R && a[2]+k*(b[2]-a[2])<P.TABLE.net+P.R)return true;
  }
  return false;
}

function advanceTo(s,t) {
  while(s.t<t-1e-10)s=P.advance(s,Math.min(.001,t-s.t),P.defaults.air);
  return s;
}

function readFlights(dir) {
  const index=read(dir,'index.csv',',').slice(1);
  const counts={recordings:index.length,invalidTime:0,noBounce:0,shortOrGapped:0,eligible:0};
  const flights=[];
  for(const [id,...spinColumns] of index){
    const track=read(dir,String(id).padStart(3,'0')+'.csv',';').map(row=>{
      const [t,...p]=row.map(Number);return {t,p:rotate(p)};
    });
    if(track.some((p,i)=>i&&p.t<=track[i-1].t)){counts.invalidTime++;continue;}
    const bounce=bounceObservation(track);
    if(bounce===null){counts.noBounce++;continue;}
    // Omit the closest pre-bounce sample as well as the detected contact and all
    // later samples. The measured spin supplied by SpinDOE is pre-impact.
    const segment=track.slice(0,bounce-1);
    if(segment.length<16 || segment.some((p,i)=>i&&p.t-segment[i-1].t>.15)){counts.shortOrGapped++;continue;}
    counts.eligible++;
    const held=[],input=[];
    for(const [i,s] of segment.entries()){
      if(i%4===2 && i<segment.length-1){held.push(s);continue;}
      const [u,v]=pixel(s.p),o={t:s.t,u,v,confidence:.95};
      if(i%5===0 || i===segment.length-1){
        o.diameterPx=silhouette(s.p);o.diameterSigmaPx=.5;o.diameterKind='area';
      }
      input.push(o);
    }
    flights.push({id,spinColumns,segment,held,input,crossesNet:crossesRegulationNet(segment)});
  }
  return {counts,flights};
}

// The target pixels are always from the original camera. In a calibration
// stress test, reproject the fitted position through the perturbed camera.
function heldErrors(fit,held,reproject=pixel) {
  return held.map(s=>{
    const p=P.atTime(fit.samples,s.t).p;
    return {world:length(minus(p,s.p)),image:length(minus(reproject(p),pixel(s.p)))};
  });
}

function run(dir) {
  const dataset=readFlights(dir);
  const counts={...dataset.counts,estimated:0,heldOut:0,scored:0,strict:0,identifiable:0,
    pairedWithZero:0,strictPairedWithZero:0,measuredPathsThroughRegulationNet:0,noFitOfThoseThroughNet:0};
  const metric={},add=(key,value)=>(metric[key]??=[]).push(value);
  const records=[];
  for(const {id,spinColumns,segment,held,input,crossesNet} of dataset.flights){
    counts.heldOut+=held.length;
    const [fit]=G.fitPhysicalGroups(cal,[input]);
    if(crossesNet){
      counts.measuredPathsThroughRegulationNet++;
      if(!fit.ok)counts.noFitOfThoseThroughNet++;
    }
    const row={id,input:input.length,heldOut:held.length,measuredPathThroughNet:crossesNet,
      mode:fit.reason??fit.model,accepted:!!fit.accepted};
    records.push(row);
    if(!fit.ok)continue;
    counts.estimated++; if(fit.accepted)counts.strict++;
    const centroids=heldErrors(fit,held);
    counts.scored+=held.length;
    for(const e of centroids){
      add('held3dMetres',e.world);add('heldImagePx',e.image);
      const tier=fit.accepted?'strict':'preview';
      add(tier+'Held3dMetres',e.world);add(tier+'HeldImagePx',e.image);
    }
    row.held3dRmsM=summary(centroids.map(e=>e.world)).rms;
    const est=fit.spinSearch, initial=fit.samples[0];
    const measured=rotate(spinColumns.map(Number)), transverse=unit(minus(segment.at(-1).p,segment[0].p));
    // The full spin includes a longitudinal component. Compare the observable
    // part by projecting the vector difference perpendicular to the flight chord.
    if(est?.best){
      const delta=minus(est.best.axisRadS,measured);
      const spinError=length(minus(delta,scale(transverse,dot(delta,transverse))))/(2*Math.PI);
      add('bestCandidateTransverseSpinErrorRps',spinError);
      if(fit.accepted)add('strictTransverseSpinErrorRps',spinError);
      row.bestTransverseSpinErrorRps=spinError;row.identifiable=est.identifiable;
      if(est.identifiable){add('distinguishedCandidateTransverseSpinErrorRps',spinError);counts.identifiable++;}
    }
    const zero=est?.candidates.find(c=>c.topRps===0 && c.sideRps===0);
    if(zero?.initial){
      counts.pairedWithZero++;
      if(fit.accepted)counts.strictPairedWithZero++;
      let zeroState=zero.initial,selectedState=est.best.initial;
      const distances=[];
      for(const target of held){
        zeroState=advanceTo(zeroState,target.t);
        selectedState=advanceTo(selectedState,target.t);
        for(const [candidate,s] of [['Zero',zeroState],['Selected',selectedState]]){
          const d=length(minus(s.p,target.p)),image=length(minus(pixel(s.p),pixel(target.p)));
          add('paired'+candidate+'3dMetres',d);add('paired'+candidate+'ImagePx',image);
          if(fit.accepted){
            add('strictPaired'+candidate+'3dMetres',d);add('strictPaired'+candidate+'ImagePx',image);
          }
          if(candidate==='Zero')distances.push(d);
        }
      }
      row.zeroHeld3dRmsM=summary(distances).rms;
    }
    if(fit.samples.length>=2){
      let s=initial,worst=0;
      for(const next of fit.samples.slice(1)){
        s=advanceTo(s,next.t);
        worst=Math.max(worst,length(minus(s.p,next.p)));
      }
      add('dynamicsReplayMaxMetresPerFlight',worst);
    }
  }
  return {counts,metric:Object.fromEntries(Object.entries(metric).map(([k,v])=>[k,summary(v)])),records,
    sources:['https://github.com/cogsys-tuebingen/spindoe/tree/ebc8a9eac32e42cdbe2978767ef0134d67dfc123/data/trajectories'],
    method:'Real optical 3D tracks up to the first resolved on-table V, and independently measured marked-ball spin. A known virtual camera provides projected centroids and sparse ideal 40 mm silhouettes. Every fourth interior position is withheld. Both candidate initial states are re-integrated at 1 ms to the same exposure times. Aggregate and accepted-only metrics keep separate denominators. Virtual image measurements exclude additional video detector and calibration errors. A contact before the first resolved on-table V may remain inside a segment.'};
}
module.exports={readFlights,heldErrors,summary,cal,imageCorners,width,height,pixel,silhouette};
if(require.main===module){
  if(!process.argv[2])throw Error('Pass the directory containing the extracted SpinDOE CSVs.');
  const result=run(process.argv[2]);
  console.log(JSON.stringify(result,null,2));
  if(process.argv.includes('--check')){
    const {counts,metric}=result;
    assert.deepEqual([counts.recordings,counts.eligible,counts.heldOut],[232,113,759]);
    assert.ok(counts.strict>=60 && metric.strictPairedSelected3dMetres.count>=300);
    assert.ok(metric.strictPairedSelected3dMetres.median<.020 && metric.strictPairedSelected3dMetres.p90<.070);
    assert.ok(metric.strictPairedSelected3dMetres.median<.85*metric.strictPairedZero3dMetres.median);
    assert.ok(metric.dynamicsReplayMaxMetresPerFlight.p90<.0003);
  }
}
