'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const P=require('../dist/assets/physics.js');
const G=require('../dist/assets/video-geometry.js');

const cal=G.calibrate([[556,518],[354,636],[1482,658],[1344,536]],1920,1080);
const stamp=1, earlier=.013, later=.019;
const offsets=[-.130,-.113,-.096,-.079,-.061,-.044,-.032,-earlier,0,
  later,.036,.052,.067,.088,.109,.123,.135];
const split=offsets.indexOf(0);
const distance=(p,q)=>Math.hypot(...p.map((x,i)=>x-q[i]));

// Start at a known table impact, then integrate backwards and forwards to
// actual exposure times. Only image positions and timestamps go to the fit.
// The shared observation is a genuine airborne ball at t=1, not a contact pixel.
function recording(fraction,flags={}) {
  const t=stamp+fraction*(fraction<0?earlier:later);
  const impact={t,p:[-.85,.04,P.R],v:[5,.3,-2.7],w:[0,0,0]};
  const rebound=P.tableRebound(impact,[0,0,1],P.defaults);
  const observations=offsets.map(offset=>{
    const time=stamp+offset;
    let state=time<t?impact:rebound;
    while(Math.abs(time-state.t)>1e-9) {
      const dt=time-state.t;
      state=P.advance(state,Math.sign(dt)*Math.min(Math.abs(dt),.0005),P.defaults.air);
    }
    const [u,v]=G.project(cal,state.p);
    const mark=offset===0 ? {event:'bounce',inferred:true,...flags} : {};
    return Object.freeze({t:time,u,v,confidence:.96,appearance:37,...mark});
  });
  const [before,after]=G.fitPhysicalGroups(cal,[observations.slice(0,split+1),observations.slice(split)]);
  assert.ok(before.ok && after.ok);
  assert.deepEqual(before.outgoingBounce,after.incomingBounce);
  const bounce=after.incomingBounce;
  assert.equal(bounce.observedT,stamp);
  const a=before.samples.at(-1),b=after.samples[0];
  assert.equal(a.t,bounce.t);
  assert.equal(b.t,bounce.t);
  assert.ok(distance(a.p,b.p)<1e-6 && distance(a.p,bounce.p)<1e-6);
  assert.ok(Math.abs(a.p[2]-P.R)<1e-6 && a.v[2]<0 && b.v[2]>0);
  return {impact,bounce,before,after,mark:observations[split]};
}

for(const fraction of [-.35,.35]) {
  test('an automatic bounce at '+fraction+' of the local frame interval shares one impact across both flights',()=>{
    const {impact,bounce,before,after}=recording(fraction);
    const dt=Math.abs(impact.t-bounce.t),dp=distance(impact.p,bounce.p);
    assert.ok(dt<.0006,`timing error ${dt*1000} ms`);
    assert.ok(dp<.006,`impact error ${dp*1000} mm`);
    assert.ok(before.accepted && after.accepted && bounce.plausible);
    // Once the contact moves, the observed frame belongs to only one flight.
    assert.equal(before.total+after.total,offsets.length);
    assert.equal(before.total,split+Number(fraction>0));
    const {minT,maxT,shiftM}=bounce.timingProfile;
    assert.ok(minT>=stamp-earlier/2 && maxT<=stamp+later/2);
    assert.ok(minT<=bounce.t && maxT>=bounce.t && shiftM>0);
    assert.equal(before.uncertainty.timingShiftM,shiftM);
    assert.equal(after.uncertainty.timingShiftM,shiftM);
  });
}

test('manual measurements and explicit event edits keep the marked timestamp and contact pixel',()=>{
  for(const flags of [{manual:true},{eventOverride:true}]) {
    const {bounce,mark}=recording(.35,flags);
    assert.equal(bounce.t,mark.t);
    assert.equal(bounce.timingProfile,null);
    assert.ok(distance(bounce.p,G.atHeight(cal,[mark.u,mark.v],P.R))<1e-6);
  }
});

test('a bounce-constrained flight stops at the last supported exposure in either direction',()=>{
  const impact={t:1,p:[.75,.1,P.R],v:[7,.5,-2.5],w:[0,0,0]};
  for(const dir of [-1,1]) {
    let s=dir<0?impact:P.tableRebound(impact,[0,0,1],P.defaults);
    const points=[];
    for(let i=0;i<14;i++) {
      const [u,v]=G.project(cal,s.p);
      // A moving distraction or a return appears for only two frames.
      points.push(Object.freeze({t:s.t,u:u-Math.max(i-11,0)*dir*49,v,
        event:i?'flight':'bounce',confidence:.95,appearance:34}));
      s=P.advance(s,dir/120,P.defaults.air);
    }
    const ordered=dir<0?points.slice().reverse():points;
    const [fit]=G.fitPhysicalGroups(cal,[ordered]);
    assert.ok(fit.accepted && fit.rmsPx<.1);
    assert.equal(fit.total,12);
    assert.equal(fit.samples.at(dir<0?0:-1).t,points[11].t);
    assert.equal(ordered.length,14);
    for(const flags of [{manual:true},{eventOverride:true}]) {
      const edited=ordered.map(o=>o===points.at(-1)?{...o,...flags}:o);
      const [protectedFit]=G.fitPhysicalGroups(cal,[edited]);
      assert.equal(protectedFit.total,14);
      assert.equal(protectedFit.accepted,false);
      assert.ok(protectedFit.qualityIssues.includes('weak-observations'));
    }
  }
});
