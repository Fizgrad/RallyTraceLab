const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Tracker}=require('../dist/assets/phone-motion.js');

// One-way minimum-jerk motion, 30 cm in 0.8 s. Position after braking
// is known independently of the injected accelerometer error.
function straightStroke(hz,{fault,brakingGlitch=false}={}) {
  const tracker=new Tracker(),corrections=[];
  tracker.start();
  tracker.orientation({alpha:0,beta:0,gamma:0},0);
  let positionAtStop;
  for(let sample=0;sample<=4*hz;sample++) {
    const t=sample/hz-1.5,u=Math.max(0,Math.min(1,t/.8));
    if(fault==='gap' && t>.32 && t<.40)continue;
    if(fault==='recenter' && sample===Math.round(1.86*hz))tracker.recenter();
    const a=.30*60*u*(1-u)*(1-2*u)/(.8*.8);
    const bias=brakingGlitch?(t>.76 && t<.8?.75:0):(t>0?.10:0);
    const event={accelerationIncludingGravity:{x:0,y:a,z:9.80665},
      rotationRate:{alpha:0,beta:0,gamma:0}};
    if(!(fault==='source' && t>.32 && t<.40))
      event.acceleration={x:.35*bias,y:a+bias,z:-.25*bias};
    const state=tracker.motion(event,sample/hz);
    if(Math.abs(t-.8)<1e-8)positionAtStop=state.position.slice();
    if(state.positionBeforeCorrection) {
      assert.equal(state.still,true);
      assert.deepEqual(state.velocity,[0,0,0]);
      corrections.push(t);
    }
  }
  return {state:tracker.state,corrections,positionAtStop};
}
const endpointError=p=>Math.hypot(p[0]-.30,p[1],p[2]);

test('a verified stop corrects a persistent offset on a short one-way stroke',()=>{
  for(const hz of [60,120]) {
    const {state,corrections,positionAtStop}=straightStroke(hz);
    assert.equal(corrections.length,1);
    assert.ok(corrections[0]>.8);
    assert.ok(endpointError(positionAtStop)>.025);
    assert.ok(endpointError(state.position)<.007);
  }
});

test('a brief braking glitch is not treated as a bias throughout the stroke',()=>{
  for(const hz of [60,120]) {
    const {state}=straightStroke(hz,{brakingGlitch:true});
    assert.ok(endpointError(state.position)<.004);
  }
});

test('recentring, a sample gap or switching acceleration streams invalidates the stroke history',()=>{
  for(const fault of ['recenter','gap','source'])
    assert.deepEqual(straightStroke(120,{fault}).corrections,[],fault);
});

test('an unresolved terminal velocity marks displacement uncertain until the user restores the origin',()=>{
  const tracker=new Tracker();tracker.start();
  tracker.orientation({alpha:0,beta:0,gamma:0},0);
  for(let i=0;i<400;i++){
    const state=tracker.motion({acceleration:{x:0,y:i>150&&i<170?5:0,z:0}},i/100);
    if(i===230){assert.equal(state.still,false);assert.equal(state.positionUncertain,false);}
    assert.equal(state.positionBeforeCorrection,null);
  }
  assert.equal(tracker.state.still,true);
  assert.equal(tracker.state.positionUncertain,true);
  tracker.recenter();
  assert.equal(tracker.state.positionUncertain,false);
  assert.deepEqual(tracker.state.position,[0,0,0]);
});

test('an asymmetric braking tail does not rewind travel inside the quiet window',()=>{
  // A half-sine acceleration pulse changes velocity by deltaV; displacement
  // during the pulse equals its duration times the average of the end speeds.
  const pulse=(t,duration,deltaV)=>t<=0 || t>=duration ? 0 :
    .5*deltaV*Math.PI*Math.sin(Math.PI*t/duration)/duration;
  for(const hz of [60,120]) for(const tail of [.25,.8]) {
    const tracker=new Tracker();
    tracker.start();
    tracker.orientation({alpha:0,beta:0,gamma:0},0);
    let corrected=false;
    for(let i=0;i<=4.5*hz;i++) {
      const t=i/hz-1.5;
      const a=pulse(t,.20,1)+pulse(t-.20,.25,-.95)+pulse(t-.45,tail,-.05);
      const state=tracker.motion({acceleration:{x:0,y:a,z:0},rotationRate:{alpha:0,beta:0,gamma:0}},i/hz);
      if(state.positionBeforeCorrection)corrected=true;
    }
    const endpoint=.20*.5+.25*.525+tail*.025;
    assert.equal(corrected,false);
    assert.ok(Math.abs(tracker.state.position[0]-endpoint)<(tail===.25?.003:.015));
  }
});
