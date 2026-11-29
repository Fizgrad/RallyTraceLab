const test=require('node:test');
const assert=require('node:assert/strict');
const P=require('../dist/assets/physics.js');

const shots=Object.fromEntries(Object.keys(P.presets).map(key=>[key,P.simulate(P.makePreset(key))]));
// Project onto the transverse horizontal axis of this actual outgoing
// flight. Positive means topspin and a horizontal-axis sign change matters
// when comparing incoming vs outgoing spin after a reversal of travel.
function roll(shot) {
  const {v,w}=shot.hit.after;
  return (v[0]*w[1]-v[1]*w[0])/(2*Math.PI*Math.hypot(v[0],v[1]));
}

test('every supported rubber has distinct, cited, playable stroke setups',()=>{
  for(const rubber of Object.keys(P.materials)) {
    const keys=Object.keys(P.presets).filter(k=>P.makePreset(k).rubber===rubber);
    assert.ok(keys.length>=2,rubber);
    const signatures=new Set();
    for(const k of keys) {
      const entry=P.presets[k],c=P.makePreset(k),shot=shots[k];
      assert.ok(entry.name && entry.note && entry.source.label);
      assert.equal(new URL(entry.source.url).protocol,'https:');
      signatures.add([c.incoming,c.spin,c.spinAxis,c.face,c.swing,c.swingLift].join(','));
      assert.equal(shot.status,'in',k);
      if(c.sample) assert.equal(shot.hit.beyondSample,false,k+' reference range');
      assert.ok(shot.clearance>.01 && shot.landing.after && shot.duration>shot.landing.t,k);
      assert.ok(shot.incoming[0].t<-.005,k);
    }
    assert.equal(signatures.size,keys.length);
  }
});

test('all stroke examples include a visible incoming flight across the net, a near-side bounce and then racket contact',()=>{
  for(const [name,s] of Object.entries(shots)) {
    const path=s.incoming,b=s.incomingBounce;
    assert.ok(b && b.t<0 && b.p[0]<0 && Math.abs(b.p[1])<P.TABLE.halfWidth,name);
    assert.ok(path[0].p[0]>.7 && path[0].t<b.t && path.at(-1).t===0,name);
    const k=path.findIndex(point=>point.p[0]<0),a=path[k-1],c=path[k],fraction=-a.p[0]/(c.p[0]-a.p[0]);
    const z=P.vec.lerp(a.p[2],c.p[2],fraction),y=P.vec.lerp(a.p[1],c.p[1],fraction);
    assert.ok(Math.abs(y)<P.TABLE.netHalf && z-P.R>P.TABLE.net+.01 && c.t<b.t,name);
    const rebound=P.tableRebound(b.before,b.normal,P.makePreset(name));
    assert.ok(P.vec.length(P.vec.minus(rebound.v,b.after.v))<1e-8,name);
    assert.ok(P.vec.length(P.vec.minus(rebound.w,b.after.w))<1e-8,name);
  }
});

test('loop, push, flat attack and soft blocking demonstrate different observable outcomes',()=>{
  assert.equal(P.makePreset('openLoop').spinAxis,180);
  assert.ok(roll(shots.openLoop)>35 && roll(shots.chop)<-12);
  assert.ok(roll(shots.shortPush)<-15 && shots.shortPush.speed<4.5);
  const bounces=shots.shortPush.events.filter(e=>e.kind==='table');
  assert.ok(bounces.length>=2 && bounces[0].p[0]<.5 && bounces[1].p[0]>bounces[0].p[0]);
  assert.equal(P.makePreset('flatHit').spin,0);
  assert.ok(shots.flatHit.speed>shots.openLoop.speed && roll(shots.openLoop)>roll(shots.flatHit)+15);
  assert.ok(shots.rawPunch.speed>shots.rawBlock.speed+1 && shots.rawPunch.spin>shots.rawBlock.spin+5);
  assert.equal(P.makePreset('rawPunch').sample,null);
});

test('side-top receive, OX chopping and low-friction receives retain different spin components',()=>{
  assert.ok(Math.abs(shots.mediumAngle.hit.after.w[2])/(2*Math.PI)>7);
  assert.ok(Math.abs(roll(shots.mediumAngle))<5 && roll(shots.mediumLift)>15);
  assert.ok(shots.mediumAngle.landing.p[1]<0 && shots.mediumLift.landing.p[1]>0);
  assert.equal(P.makePreset('longOx').sponge,0);
  assert.ok(roll(shots.longOx)<-20 && roll(shots.longChop)<-30);
  assert.ok(shots.longChop.hit.before.p[0]<shots.longOx.hit.before.p[0]-.6);
  assert.ok(roll(shots.antiPassive)<-12 && roll(shots.antiPress)>5);
});

test('measured-speed demonstrations return mirrored topspin serves down the line into the study target depth',()=>{
  const cases=[['forehandSpeedRef','drive',17.905,1.609],['backhandSpeedRef','backhandDrive',13.546,1.791]];
  const feed=[];
  for(const [key,technique,mean,sd] of cases) {
    const shot=shots[key],cfg=P.makePreset(key),start=shot.incoming[0];
    assert.equal(cfg.motionKey,technique);
    assert.equal(cfg.rubber,'inverted');
    assert.equal(shot.incomingBoundary,'table');
    assert.ok(start.p[0]>.7 && start.p[0]<P.TABLE.halfLength && Math.abs(start.p[2]-P.R)<1e-7);
    assert.ok(shot.incomingBounce.p[0]<-.85 && shot.landing.p[0]>P.TABLE.halfLength-.50);
    assert.ok(Math.abs(shot.landing.p[1]-cfg.lateral)<1e-8);
    assert.ok(Math.abs(shot.speed-mean)<sd);
    assert.ok(!shot.hit.player.outsideReach && !shot.hit.beyondSample);
    feed.push([cfg.incoming,cfg.spin,cfg.elevation,cfg.height,cfg.bladeEI,cfg.sample]);
  }
  assert.deepEqual(feed[0],feed[1]);
});
