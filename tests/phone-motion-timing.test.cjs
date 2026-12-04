const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Tracker}=require('../dist/assets/phone-motion.js');

const G=9.80665,rad=Math.PI/180;
const pose=beta=>({alpha:0,beta,gamma:0});
function reading(beta,rate,forward=0) {
  const c=Math.cos(beta*rad),s=Math.sin(beta*rad);
  return {accelerationIncludingGravity:{x:0,y:forward*c+G*s,z:-forward*s+G*c},
    rotationRate:{alpha:rate,beta:0,gamma:0}};
}
function tracker() {
  const tr=new Tracker();tr.start();tr.orientation(pose(0),0);
  for(let i=0;i<=150;i++)tr.motion(reading(0,0),i/100);
  return tr;
}

test('a 28 cm return stroke uses gravity at the motion timestamp even when the fused pose arrives first',()=>{
  // p(t)=0.28 sin⁴(πt/T) metres and pitch=55 sin⁴(πt/T) degrees. Both
  // start and return to rest. Raw gravity and acceleration have no bias.
  const T=1.2,dt=1/120,k=Math.PI/T;
  function sample(t) {
    if(t<0 || t>T)return {q:0,rate:0,a:0};
    const u=t*k;
    return {q:Math.sin(u)**4,rate:55*k*(Math.sin(2*u)-.5*Math.sin(4*u)),
      a:.56*k*k*(Math.cos(2*u)-Math.cos(4*u))};
  }
  for(const lead of [0,1/60,.0125]) {
    const tr=tracker();
    let peakError=0;
    for(let i=0;i<=212;i++){
      const t=(i-8)*dt,stamp=1.5+i*dt,s=sample(t);
      // Pose and motion use independent cadences. The offset places some
      // motion samples between two already-delivered 60 Hz pose anchors.
      if(i%2===0)tr.orientation(pose(55*sample(t+lead).q),stamp+lead);
      tr.motion(reading(55*s.q,s.rate,s.a),stamp);
      const [x,y,z]=tr.state.position;
      peakError=Math.max(peakError,Math.hypot(x-.28*s.q,y,z));
    }
    assert.ok(peakError<.002,`lead ${lead}: ${peakError} m`);
    assert.ok(tr.state.still);
  }
});

test('the motion callback reports the sampled racket face while the display keeps its latest pose',()=>{
  const tr=tracker();
  tr.orientation(pose(83),1.52);
  tr.orientation(pose(95),1.60);
  const event=reading(89,150);
  event.rotationRate.gamma=5;
  const s=tr.motion(event,1.56);
  const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-9,`${a} vs ${b}`);
  close(s.normal[2],Math.cos(89*rad));close(tr.state.normal[2],Math.cos(95*rad));
  close(s.angularVelocity[2],5*Math.cos(89*rad));
  close(tr.state.angularVelocity[2],5*Math.cos(95*rad));
  assert.ok(Math.hypot(...s.acceleration)<1e-9);
});

test('unbracketed samples and ambiguous half-turns suspend translation and preserve sensor gap semantics',()=>{
  const tr=tracker();
  tr.orientation(pose(0),1.51);
  tr.orientation(pose(180),1.60);
  assert.equal(tr.motion(reading(90,0,8),1.55).reason,'waitingOrientation');
  assert.deepEqual(tr.state.position,[0,0,0]);
  tr.orientation(null,1.61);
  tr.orientation(pose(0),1.64);
  assert.equal(tr.motion(reading(90,0,8),1.62).reason,'waitingOrientation');
  tr.orientation(pose(30),2.22);
  assert.equal(tr.motion(reading(0,0,8),2.2).reason,'sampleGap');
  assert.deepEqual(tr.state.position,[0,0,0]);
});
