const test=require('node:test');
const assert=require('node:assert/strict');
const P=require('../dist/assets/physics.js');
const F=require('../dist/assets/optical-flight.js');
const env={...P.defaults,tableE:.875,tableMu:.23};
const near=(a,b,tolerance)=>assert.ok(Math.abs(a-b)<tolerance,`${a} differs from ${b}`);

// Generate observations independently of the local fitting code. The impact is
// deliberately between exposures. The fitter receives neither contact state.
function experiment({v=[6,.5,-2.7],w=[30,20,50],x=.3,noise=0,settings=env}={}) {
  const before={p:[x,.1,P.R],v,w,t:.1032};
  const after=P.tableRebound(before,[0,0,1],settings);
  function sample(t) {
    let s=t<before.t?before:after;
    while(Math.abs(t-s.t)>1e-10) s=P.advance(s,Math.sign(t-s.t)*Math.min(.001,Math.abs(t-s.t)),settings.air);
    return s;
  }
  const track=Array.from({length:60},(_,i)=>{
    const t=i/240,p=sample(t).p.map((value,j)=>value+noise*Math.sin((j+3)*i));
    return {t,p};
  });
  return {before,track,w,sample};
}

test('contact time and normal and sliding coefficients recover a synthetic bounce without a table prior',()=>{
  const {before,track,w}=experiment({noise:.0004});
  const result=F.measureTable(track,w);
  assert.ok(result.ok,result.reason);
  near(result.t,before.t,.0002);
  near(result.approach,-before.v[2],.02);
  near(result.tableE,env.tableE,.005);
  near(result.tableMu,env.tableMu,.005);
  assert.deepEqual(result,F.measureTable(track,w,{...P.defaults,tableMu:.4,tableE:.6}));
});

test('seven-frame curvature correction resists a bad initial centre and does not consume future observations',()=>{
  const {track,w,sample}=experiment();
  track[0].p[0]+=.01;
  const base=F.compare(track,w,env),fit=F.compare(track,w,env,{refine:true});
  const error=result=>P.vec.length(P.vec.minus(result.initial.v,sample(result.initial.t).v));
  assert.ok(fit.refined && error(fit)<.02 && error(fit)<error(base)/5);
  for(const o of track.slice(7)) o.p[1]+=.04;
  const changed=F.compare(track,w,env,{refine:true});
  assert.deepEqual(fit.initial,changed.initial);
  assert.deepEqual(fit.predictedBounce,changed.predictedBounce);
  assert.notEqual(fit.landingError,changed.landingError);
});

test('independent resting-ball reference fixes a CSV height offset while an unverified shift prevents calibration',()=>{
  const {track,w}=experiment();
  const csv=['t,x,y,z',...track.map(({t,p:[x,y,z]})=>[t,x,y,z-.02].join(','))].join('\n');
  assert.equal(F.measureTable(F.parseTrack(csv),w).ok,false);
  const corrected=F.parseTrack(csv,0),fit=F.compare(corrected,w,env,{refine:true});
  assert.ok(fit.measurement.ok && fit.landingError<.0001);
  assert.ok(fit.landingError<F.compare(corrected,w,env).landingError/10);
  assert.throws(()=>F.parseTrack(csv,NaN));
});

test('vertical drops and sticking rebounds cannot identify kinetic friction',()=>{
  for(const x of [0,2]) {
    const {track,w}=experiment({v:[x,0,-2.3],w:[0,0,0]});
    const result=F.measureTable(track,w);
    assert.ok(result.ok,result.reason);
    near(result.tableE,env.tableE,.001);
    assert.equal(result.tableMu,null);
  }
});

test('sparse, discontinuous, weak, clipped and near-edge observations do not provide applicable coefficients',()=>{
  const {track,w}=experiment();
  const broken=structuredClone(track);
  broken[F.bounceObservation(track)].p[0]+=.012;
  const rejected=[{track:track.slice(0,14),w},{track:track.slice(0,30),w},{track:broken,w},
    experiment({x:1.36}),experiment({v:[2,0,-.46]}),
    experiment({v:[0,0,-1.2],w:[0,0,0],settings:{...env,tableE:.97}})];
  for(const entry of rejected) {
    const result=F.measureTable(entry.track,entry.w);
    assert.ok(!result.ok && result.reason && !result.tableE && !result.tableMu,JSON.stringify(result));
  }
});
