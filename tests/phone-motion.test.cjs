const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Tracker}=require('../dist/assets/phone-motion.js');

const G=9.80665;
const faceUp={alpha:0,beta:0,gamma:0};
const vec=([x,y,z])=>({x,y,z});
const linear=(v,sign=1)=>({acceleration:vec(v.map(x=>x*sign))});
const total=(v,sign=1)=>({accelerationIncludingGravity:vec(v.map(x=>x*sign))});
const zero=[0,0,0];
function near(actual,expected,tol=1e-8) {
  actual.forEach((x,i)=>assert.ok(Math.abs(x-expected[i])<tol,`axis ${i}: ${x} vs ${expected[i]}`));
}
function calibrated({orientation=faceUp,reading=linear(zero)}={}) {
  const tracker=new Tracker();
  tracker.start();
  // Browsers may only emit orientation events when the angle changes.
  tracker.orientation(orientation,0);
  for(let i=0;i<=130;i++) tracker.motion(reading,i/100);
  assert.equal(tracker.state.status,'tracking');
  assert.equal(tracker.state.still,true);
  return tracker;
}

test('calibration requires complete sensors and uninterrupted level rest',()=>{
  const tracker=new Tracker();
  assert.equal(tracker.start().reason,'waitingOrientation');
  for(let i=0;i<20;i++) tracker.motion(linear(zero),i/50);
  assert.equal(tracker.state.reason,'waitingOrientation');
  tracker.orientation({...faceUp,alpha:null},.4);
  assert.equal(tracker.motion(linear(zero),.4).reason,'waitingOrientation');
  tracker.orientation({...faceUp,beta:180},.41);
  assert.equal(tracker.motion(linear(zero),.42).reason,'faceUp');
  tracker.orientation(faceUp,.43);
  assert.equal(tracker.motion({acceleration:{x:0,y:null,z:0}},.44).reason,'waitingMotion');
  for(let i=45;i<101;i++) tracker.motion(linear(zero),i/100);
  assert.ok(tracker.state.progress>0 && tracker.state.progress<1);
  assert.equal(tracker.motion(linear([.8,0,0]),1.02).reason,'holdStill');
  assert.equal(tracker.state.progress,0);
  tracker.motion(linear(zero),1.03);
  assert.equal(tracker.motion(linear(zero),1.5).reason,'sampleGap');
  assert.equal(tracker.state.progress,0);
  for(let i=151;i<300;i++) tracker.motion(linear(zero),i/100);
  assert.equal(tracker.state.status,'tracking');
});

test('heading zero has face up, long axis forward, screen right toward -Y; relative yaw crosses 360°',()=>{
  const tracker=calibrated({orientation:{...faceUp,alpha:345}});
  near(tracker.state.normal,[0,0,1]);
  near(tracker.state.rightAxis,[0,-1,0]);
  near(tracker.state.longAxis,[1,0,0]);
  tracker.orientation({...faceUp,alpha:75},1.32);
  near(tracker.state.longAxis,[0,1,0]);
  near(tracker.state.rightAxis,[1,0,0]);
  tracker.orientation({alpha:345,beta:90,gamma:0},1.34);
  near(tracker.state.normal,[-1,0,0]);
  near(tracker.state.longAxis,[0,0,1]);
});

test('all-zero total acceleration cannot calibrate gravity while a complete linear sensor alone can calibrate',()=>{
  const tracker=new Tracker();
  tracker.start();
  tracker.orientation(faceUp,0);
  for(let i=0;i<160;i++) tracker.motion(total(zero),i/100);
  assert.equal(tracker.state.status,'calibrating');
  assert.equal(tracker.state.reason,'waitingMotion');
  assert.equal(tracker.state.progress,0);
  const full=calibrated({reading:{...total(zero),...linear(zero)}});
  assert.equal(full.motion(total(zero),1.31).reason,'waitingMotion');
  near(full.state.position,zero);
});

test('all Euler axes and polarity agree for native linear and gravity-only acceleration',()=>{
  // Independently chosen analytic pose and sensor values: a +90° pitch
  // puts the top edge vertically up and the screen normal toward the player.
  for(const sign of [1,-1]) {
    for(const useLinear of [false,true]) {
      const rest=total([0,0,G],sign);
      if(useLinear) Object.assign(rest,linear(zero,sign));
      const tracker=calibrated({reading:rest});
      tracker.orientation({alpha:0,beta:90,gamma:0},1.31);
      const moving=total([1,G+2,3],sign);
      if(useLinear) Object.assign(moving,linear([1,2,3],sign));
      const state=tracker.motion(moving,1.31);
      assert.equal(state.source,useLinear?'linear':'gravity');
      near(state.acceleration,[-3,-1,2]);
      tracker.orientation({alpha:0,beta:0,gamma:90},1.32);
      const tilted=total([-G,0,0],sign);
      if(useLinear) Object.assign(tilted,linear(zero));
      near(tracker.motion(tilted,1.32).acceleration,zero);
    }
  }
});

test('SI short stroke integrates an analytical acceleration pulse, holds the end position and recenters',()=>{
  const tracker=calibrated();
  // 2 m/s² trapezoidal forward pulse over .20 s, followed by its mirror.
  // Net velocity is zero. Area under v(t) is integral (T-t)*a(t)=.076 m.
  for(let j=1;j<=40;j++) {
    const ay=j<=19?2:j===20?0:j<=39?-2:0;
    tracker.motion(linear([0,ay,0]),1.3+j/100);
  }
  near(tracker.state.velocity,zero);
  near(tracker.state.position,[.076,0,0]);
  for(let j=41;j<=80;j++) tracker.motion(linear(zero),1.3+j/100);
  assert.equal(tracker.state.still,true);
  near(tracker.state.position,[.076,0,0]);
  near(tracker.recenter().position,zero);
  assert.equal(tracker.state.status,'tracking');
  assert.equal(tracker.stop().status,'idle');
  tracker.motion(linear([20,0,0]),4);
  near(tracker.state.position,zero);
  assert.equal(tracker.start().progress,0);
});

test('constant body-frame biases do not become spurious translation after tilting',()=>{
  const bias=[.14,-.22,.09];
  const reading={...linear(bias),...total([bias[0],bias[1],G+bias[2]])};
  const tracker=calibrated({reading});
  tracker.orientation({alpha:0,beta:90,gamma:0},1.31);
  // Native linear data vanish on this sample. Still use the independently
  // calibrated raw triad without introducing a coordinate discontinuity.
  for(let i=131;i<200;i++) {
    const state=tracker.motion(total([bias[0],G+bias[1],bias[2]]),i/100);
    assert.equal(state.source,'gravity');
    near(state.acceleration,zero);
  }
  near(tracker.state.position,zero);
});

test('missing, delayed and out-of-order samples cannot inject an interval of displacement',()=>{
  const tracker=calibrated();
  tracker.motion(linear([0,4,0]),1.32);
  assert.ok(tracker.state.velocity[0]>0);
  const p=tracker.state.position.slice();
  assert.equal(tracker.motion(linear([0,4,0]),10).reason,'sampleGap');
  near(tracker.state.position,p);
  near(tracker.state.velocity,zero);
  tracker.motion(linear([0,100,0]),9.8);
  near(tracker.state.position,p);
  const rotating={...linear([0,20,0]),rotationRate:{alpha:25,beta:null,gamma:null}};
  assert.equal(tracker.motion(rotating,10.01).reason,'waitingOrientation');
  tracker.orientation(faceUp,10.02);
  assert.equal(tracker.motion(rotating,10.02).reason,'ready');
  near(tracker.state.position,p);
  assert.equal(tracker.motion({},10.03).reason,'waitingMotion');
  near(tracker.state.velocity,zero);
  tracker.start();
  tracker.orientation(faceUp,10.04);
  tracker.motion({acceleration:null,accelerationIncludingGravity:{x:null,y:0,z:G}},10.04);
  assert.equal(tracker.state.reason,'waitingMotion');
});

function gyroscope(x,y,z) {return {rotationRate:{alpha:x,beta:y,gamma:z}};}
const gyroSample=(x,y,z)=>({...linear(zero),...gyroscope(x,y,z)});
test('device gyroscope X/Y/Z map to table axes; anchored prediction integrates right-handed body rotations',()=>{
  const scenarios=[
    {rate:[90,0,0],angular:[0,-90,0],normal:[-1,0,0],axis:'normal'},
    {rate:[0,90,0],angular:[90,0,0],normal:[0,-1,0],axis:'normal'},
    {rate:[0,0,90],angular:[0,0,90],normal:[0,1,0],axis:'longAxis'}
  ];
  for(const {rate,angular,normal,axis} of scenarios) {
    const tracker=calibrated();
    assert.equal(tracker.state.gyroAvailable,false);
    assert.equal(tracker.state.angularVelocity,null);
    tracker.orientation(faceUp,1.3);
    for(let i=1;i<=25;i++) tracker.motion(gyroSample(...rate),1.3+i/100);
    const s=tracker.state;
    assert.equal(s.gyroAvailable,true);
    near(s.angularVelocity,angular);
    const angle=22.5*Math.PI/180;
    const start=axis==='normal'?[0,0,1]:[1,0,0];
    near(s[axis],start.map((v,i)=>v*Math.cos(angle)+normal[i]*Math.sin(angle)));
    tracker.orientation(faceUp,1.55);
    near(s.normal,[0,0,1]);near(s.longAxis,[1,0,0]);
    // Absolute pose unconditionally re-anchors even a previously inverted pose.
    tracker.orientation({alpha:180,beta:180,gamma:0},1.56);
    near(s.normal,[0,0,-1]);
  }
});

test('a long quiet anchor is usable, gyro bias is removed, and overlong prediction freezes until a new anchor',()=>{
  const bias=[.8,-.4,.3],tracker=calibrated({reading:{...gyroSample(...bias),...total([0,0,-G])}});
  assert.equal(tracker.state.gyroAvailable,true);
  near(tracker.state.angularVelocity,zero);
  for(let i=1;i<=100;i++) tracker.motion(gyroSample(...bias),1.3+i/100);
  near(tracker.state.normal,[0,0,1]);
  // The measured resting accelerometer polarity does not flip gyro signs.
  for(let i=1;i<=10;i++) tracker.motion(gyroSample(bias[0],bias[1],bias[2]+100),2.3+i/100);
  near(tracker.state.angularVelocity,[0,0,100]);
  assert.ok(tracker.state.longAxis[1]>.15);
  for(let i=11;i<=50;i++) tracker.motion(gyroSample(bias[0],bias[1],bias[2]+100),2.3+i/100);
  assert.equal(tracker.state.reason,'waitingOrientation');
  assert.equal(tracker.state.angularVelocity,null);
  const frozen=tracker.state.longAxis.slice();
  tracker.motion(gyroSample(...bias),2.82);
  near(tracker.state.longAxis,frozen);
  tracker.orientation({...faceUp,alpha:90},2.83);
  tracker.motion(gyroSample(...bias),2.83);
  near(tracker.state.longAxis,[0,1,0]);
  assert.equal(tracker.state.reason,'ready');
  near(tracker.state.angularVelocity,zero);
});

test('a late fused orientation replaces previous prediction; only the fractional interval after an anchor is integrated',()=>{
  const tr=calibrated();
  tr.orientation(faceUp,1.3);
  tr.motion(gyroSample(0,0,100),1.32);
  tr.orientation({...faceUp,alpha:20},1.31);
  const heading=()=>Math.atan2(tr.state.longAxis[1],tr.state.longAxis[0])*180/Math.PI;
  assert.ok(Math.abs(heading()-21)<1e-8);
  tr.orientation({...faceUp,alpha:23},1.33);
  tr.motion(gyroSample(0,0,100),1.34);
  assert.ok(Math.abs(heading()-24)<1e-8);
  tr.motion(gyroSample(0,0,100),2);
  assert.equal(tr.state.reason,'sampleGap');
  assert.ok(Math.abs(heading()-24)<1e-8);
  tr.motion(gyroSample(0,0,100),2.01);
  assert.equal(tr.state.reason,'waitingOrientation');
  tr.orientation(faceUp,2.02);
  tr.motion({...linear(zero),...gyroscope(null,2,null)},2.02);
  assert.equal(tr.state.gyroAvailable,false);assert.equal(tr.state.angularVelocity,null);
  tr.motion(gyroSample(0,8000,0),2.03);
  assert.equal(tr.state.gyroAvailable,false);
  near(tr.state.normal,[0,0,1]);
});

test('calibration distinguishes a slow 10 cm translation from measured stationary noise',()=>{
  const tr=calibrated();
  assert.equal(tr.state.restThreshold,.03);
  for(let i=1;i<=200;i++)tr.motion(linear([0,i<=100?.1:-.1,0]),1.3+i/100);
  tr.motion(linear(zero),3.31);
  near(tr.state.position,[.1,0,0],1e-6);near(tr.state.velocity,zero);

  const noisy=new Tracker();noisy.start();noisy.orientation(faceUp,0);
  for(let i=0;i<=150;i++) noisy.motion(linear([i%2?.06:-.06,0,0]),i/100);
  assert.ok(Math.abs(noisy.state.restThreshold-.18)<.001);
  for(let i=151;i<230;i++) noisy.motion(linear([0,i%2?.09:-.09,0]),i/100);
  assert.equal(noisy.state.still,true);near(noisy.state.position,zero);
});
