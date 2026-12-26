'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const P=require('../dist/assets/physics.js');
const G=require('../dist/assets/video-geometry.js');
const {snapshot}=require('../dist/assets/video-experiment.js');
const {prepare}=require('../dist/assets/single-video-import.js');
const {cal}=require('./validate-video-spin.cjs');
const distance=(a,b)=>P.vec.length(P.vec.minus(a,b));
const environment={air:.85,tableE:.83,tableMu:.20};

function reading(p,t,offset=0) {
  const [u,v]=G.project(cal,p);
  return {u,v,t,diameterPx:G.sphereDiameter(cal,p)+offset,diameterKind:'area',diameterSigmaPx:.5};
}
function track(count=14,dt=.012) {
  let s={p:[-.8,-.14,.52],v:[5.7,.3,.9],w:[0,68,20],t:0};
  const input=[];
  for(let i=0;i<count;i++) {
    input.push({...reading(s.p,s.t),confidence:.95,appearance:35});
    s=P.advance(s,dt,environment.air);
  }
  return input;
}

test('per-shot calibration uses distinct on-table reference exposures and leaves hand readings unchanged',()=>{
  const ref=[.49,.5,.51,1.75].map((d,i)=>reading([-.9+.42*i,.12,P.R],i,d));
  assert.equal(G.diameterCalibration(cal,[ref[0],ref[0],ref[1],{...ref[2],blurred:true}]).ok,false);
  const correction=G.diameterCalibration(cal,[...ref,reading([2,.1,P.R],4,.6)]);
  assert.ok(correction.ok && correction.count===3);
  assert.ok(Math.abs(correction.biasPx-.5)<1e-8);
  const camera={...cal,diameterCalibration:correction};
  const target=[.46,-.08,.48],raw=Object.freeze(reading(target,.5,.5));
  assert.ok(distance(G.sizePosition(cal,raw).p,target)>.1);
  assert.ok(distance(G.sizePosition(camera,raw).p,target)<.001);
  assert.equal(G.sizePosition(camera,{...raw,diameterKind:null,manual:true}).diameterPx,raw.diameterPx);
  assert.equal(G.sizePosition(camera,{...raw,diameterPx:null}).ok,false);
  assert.ok(Math.abs(G.sizePosition(camera,raw).diameterPx-G.sphereDiameter(cal,target))<1e-8);
  const conflict=[-.65,0,.65].map((bias,t)=>reading([.1,.2,P.R],t,bias));
  assert.equal(G.diameterCalibration(cal,conflict).unstable,true);
});

test('a centre-only curvature estimate and one diameter stay provisional even with a long clean arc',()=>{
  const points=track(33);
  for(const n of [0,1]) {
    const input=points.map((o,i)=>i<n?o:{...o,diameterPx:null});
    const [fit]=G.fitPhysicalGroups({...cal,environment},[input]);
    assert.ok(fit.ok,fit.reason);
    assert.equal(fit.accepted,false);
    assert.ok(fit.qualityIssues.includes('no-scale'));
    assert.equal(fit.spinSearch.identifiable,false);
  }
});

test('equivalent spins keep their own launch state and environment through the single-shot lab',()=>{
  const [flight]=G.fitPhysicalGroups({...cal,environment},[track()]);
  assert.ok(flight.accepted,flight.qualityIssues.join(','));
  const u=flight.uncertainty;
  assert.ok(u.positionSpreadM>0 && u.speedSpreadMps>0 && u.halfPixelShiftM>.08 && u.cameraSigmaM>0);
  const record={fits:[flight],estimates:[],bounces:[],events:new Map(),environment:{...environment}};
  const payload=snapshot(record,flight,'sample.mp4',.071,'single');
  record.environment.air=1.35;
  assert.deepEqual(payload.environment,environment);
  const options=payload.flights[0].alternatives;
  assert.ok(options.length>0 && options.length<=4);
  const c=flight.spinSearch.candidates.find(c=>c.topRps===options[0].topRps && c.sideRps===options[0].sideRps);
  assert.ok(c.equivalent && c.trustedEligible && c.compatible);
  const base=P.makePreset('loop'),selected=prepare(payload,base);
  const alt=prepare(payload,base,.071,1),hit=P.simulate(alt).hit.before;
  assert.equal(alt.videoSource.choice,1);
  assert.deepEqual(P.videoEnvironment(alt),environment);
  assert.ok(distance(hit.w,P.simulate(selected).hit.before.w)>5);
  let s=c.initial;
  while(s.t<.071-1e-9) s=P.advance(s,Math.min(.001,.071-s.t),environment.air);
  const rotate=([x,y,z])=>[-x,-y,z];
  assert.ok(distance(hit.p,rotate(s.p))<.0001);
  assert.ok(distance(hit.v,rotate(s.v))<.0001);
  assert.equal(prepare(payload,base,.071,100),null);
});

test('uncertainty in a common camera pose cannot be averaged away with repeated diameters',()=>{
  const covariance=cal.camera.poseCovariance.map(row=>row.map(x=>x*1e5));
  const shaky={...cal,camera:{...cal.camera,poseCovariance:covariance}};
  const [fit]=G.fitPhysicalGroups(shaky,[track()]);
  assert.ok(fit.ok && !fit.accepted);
  assert.ok(fit.uncertainty.cameraSigmaM>.30);
  assert.ok(fit.qualityIssues.includes('unstable-depth'));
});

test('a ball just outside the rim can leave below the height of a flat tabletop contact',()=>{
  const p=[-P.TABLE.halfLength-.018,-.10,.012],input=[];
  let s={p,t:0,v:[-3,0,1.5],w:[0,0,0]};
  for(let i=0;i<16;i++) {
    input.push({...reading(s.p,s.t),manual:true});
    const next=P.advance(s,.01,P.defaults.air);
    assert.equal(P.sweepBox(s.p,next.p,P.tableBox),null);
    s=next;
  }
  const [fit]=G.fitPhysicalGroups(cal,[input]);
  assert.ok(fit.accepted);
  assert.ok(distance(fit.samples[0].p,p)<.001);
  assert.ok(fit.samples[0].p[2]<P.R);
});
