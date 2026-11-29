const {test}=require('node:test');
const assert=require('node:assert/strict');
const P=require('../dist/assets/physics.js');
const R=require('../dist/assets/rallies.js');
const data=require('../dist/assets/stroke-motion-data.js');
const {minus,plus,scale,length,cross,dot,unit}=P.vec;
const near=(a,b,tol)=>assert.ok(length(minus(a,b))<tol,JSON.stringify([a,b]));
const examples=new Map();
for(const {id} of R.list) for(const h of R.build(id).strokes)examples.set(h.type,h);

test('all stroke profiles have a curved approach, distinct grip motion and correct central contact tangent',()=>{
  const eps=1e-6;
  assert.equal(examples.size,7);
  for(const [type,hit] of examples) {
    const {before,after}=P.strokeTiming(hit),v=hit.racketVelocity,p=P.racketPose(hit,0);
    assert.ok(before>0 && after>0 && data.profiles[type].sourceIds.length>0,type);
    near(plus(p.origin,scale(p.normal,P.R)),hit.before.p,1e-12);
    near(p.normal,hit.normal,1e-12);
    near(scale(minus(P.racketPose(hit,eps).origin,P.racketPose(hit,-eps).origin),.5/eps),v,1e-5);
    const back=P.racketPose(hit,-before),follow=P.racketPose(hit,after);
    const curvature=length(cross(minus(back.origin,p.origin),unit(v)))+length(cross(minus(follow.origin,p.origin),unit(v)));
    assert.ok(curvature>.001,type+' curved path');
    assert.ok(Math.abs(back.roll-follow.roll)>1,type+' grip rotation');
    for(const pose of [back,p,follow]) {
      near(cross(pose.right,pose.up),pose.normal,1e-10);
      assert.ok(Math.abs(dot(pose.up,pose.right))<1e-10);
    }
    near(back.origin,P.racketPose(hit,-before-1).origin,1e-10);
    near(follow.origin,P.racketPose(hit,after+1).origin,1e-10);
  }
});

test('technique presentation and angle overrides retain the existing impact physics',()=>{
  for(const name of Object.keys(P.presets)) {
    const c=P.makePreset(name),hit=P.initialStates(c);
    assert.ok(data.profiles[hit.motionKey],name);
    const alternate=P.initialStates({...c,motionKey:hit.motionKey==='serve'?'chop':'serve',faceBack:-31,faceFollow:27});
    assert.deepEqual(alternate.after,hit.after);
    const {before,after}=P.strokeTiming(alternate);
    assert.equal(P.racketPose(alternate,-before).face,alternate.face-31);
    assert.equal(P.racketPose(alternate,after).face,alternate.face+27);
  }
});

test('recorded three-axis detail rotates the racket around its center and preserves the three pose anchors',()=>{
  const make=require('../dist/assets/stroke-motion.js');
  const recorded=require('../dist/assets/recorded-motion.js');
  const plain=make(P.vec,data),measured=make(P.vec,data,recorded);
  for(const [key,hit] of examples) {
    const timing=P.strokeTiming(hit);let largest=0;
    for(let step=-40;step<=40;step++){
      const phase=step/40,t=phase*(phase<0?timing.before:timing.after);
      const a=plain.pose(hit,t),b=measured.pose(hit,t);
      near(a.origin,b.origin,1e-10);
      const diff=length(minus(a.normal,b.normal))+length(minus(a.up,b.up));
      if([-40,0,40].includes(step))assert.ok(diff<1e-10,key+' anchor');
      near(cross(b.right,b.up),b.normal,1e-10);
      near(P.vec.direction(b.face-90,b.yaw),b.normal,1e-10);
      largest=Math.max(largest,diff);
    }
    if(['loop','drive','push'].includes(key))assert.ok(largest>.005,key+' recorded detail');
    else assert.ok(largest<1e-10,key+' modeled technique');
  }
});
