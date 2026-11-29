const test=require('node:test');
const assert=require('node:assert/strict');
const P=require('../dist/assets/physics.js');
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-10,`${a} differs from ${b}`);
function nearVector(a,b){for(let i=0;i<3;i++) near(a[i],b[i]);}

test('the four original strokes retain their absolute strike locations at their respective stances',()=>{
  const strikes={loop:[.12,-.36,.27],counter:[.12,.28,.23],chop:[.35,-.12,.24],block:[.12,.27,.26]};
  for(const [key,[behind,lateral,height]] of Object.entries(strikes)) {
    const config=P.makePreset(key),g=P.playerGeometry(config);
    assert.deepEqual(g.feet,[config.playerX,config.playerY,-P.TABLE.height]);
    assert.equal(g.stature,1.75);near(g.shoulderHeight,1.435);near(g.armLength,.77);
    nearVector(g.shoulder,[config.playerX,config.playerY,.675]);
    nearVector(g.contact,[-P.TABLE.halfLength-behind,lateral,height]);
    assert.equal(g.placementIssue,null);
    assert.deepEqual(P.initialStates(config).before.p,g.contact);
    nearVector(P.vec.minus(g.contact,g.shoulder),[g.reachForward,g.reachAcross,g.reachVertical]);
  }
  const legacy={behind:.63,lateral:.21,height:.174};
  assert.deepEqual(P.playerGeometry(legacy).feet,[-2,-.6,-P.TABLE.height]);
  assert.deepEqual(P.playerGeometry(legacy).contact,[-P.TABLE.halfLength-.63,.21,.174]);
});

test('stance and stature carry ball and paddle together, conserving all contact velocities',()=>{
  const c=P.makePreset('loop'),base=P.initialStates(c);
  for(const explicit of [false,true]) {
    const g=base.player;
    const reach=explicit?{reachForward:g.reachForward,reachAcross:g.reachAcross,reachVertical:g.reachVertical}:{};
    const h=P.initialStates({...c,...reach,playerX:-2.3,playerY:.1,playerHeight:185});
    const delta=[-.3,.7,.082];
    nearVector(P.vec.minus(h.before.p,base.before.p),delta);
    nearVector(P.vec.minus(h.contactPoint,base.contactPoint),delta);
    for(const t of [-.25,-.05,0,.07,.25])
      nearVector(P.vec.minus(P.racketPose(h,t).origin,P.racketPose(base,t).origin),delta);
    for(const phase of ['before','after']){
      assert.deepEqual(h[phase].v,base[phase].v);assert.deepEqual(h[phase].w,base[phase].w);
    }
    assert.deepEqual(h.racketVelocity,base.racketVelocity);
  }
  const g=P.playerGeometry({...c,reachForward:.3,reachAcross:0,reachVertical:0});
  nearVector(g.contact,[-1.7,-.6,.675]);
});

test('shot outcome uses the world strike location and the finite table',()=>{
  const c={...P.makePreset('loop'),elevation:4};
  const base=P.simulate(c),far=P.simulate({...c,playerX:-3.4}),side=P.simulate({...c,playerY:1.8});
  near(base.landing.t,.40057041830687823);assert.equal(base.status,'in');
  assert.equal(far.status,'own');near(far.landing.p[0]-base.landing.p[0],-1.4);
  assert.equal(side.status,'out');
  assert.equal(P.simulate({...c,playerHeight:195}).status,'out');
  assert.ok(P.simulate({...c,playerHeight:160}).landing.t<base.landing.t);
});

test('solid overlap and an impossible stance give a diagnostic without a strike or pip load',()=>{
  const c=P.makePreset('block');
  for(const [issue,options] of [
    ['stance',{playerX:-1,playerY:0}],
    ['floor',{reachVertical:-1.5}],
    ['table',{reachForward:1,reachAcross:0,reachVertical:-.675}],
    ['net',{playerX:-.2,playerY:1.1,reachForward:.2,reachAcross:-.3,reachVertical:-.575}]
  ]) {
    const r=P.simulate({...c,...options});
    assert.equal(r.status,'invalidPlacement');assert.equal(r.endReason,'invalidPlacement');
    assert.equal(r.hit.player.placementIssue,issue);assert.equal(r.hit.hit,false);
    assert.equal(r.hit.pipDeformation,null);assert.equal(r.hit.after,r.hit.before);
    assert.equal(r.duration,0);assert.equal(r.landing,null);assert.equal(r.events.length,0);
    assert.equal(r.incoming.length,1);assert.equal(r.points.length,1);
  }
  // The region outside the side edge includes physically possible low hits.
  const offEdge=P.playerGeometry({...c,playerX:-.4,playerY:1.3,reachForward:.1,reachAcross:0,reachVertical:-.8});
  assert.ok(offEdge.contact[2]<0);assert.equal(offEdge.placementIssue,null);
});

test('end-line offsets use each hitter’s longitudinal distance, including contacts in front of the line',()=>{
  for(const side of [-1,1]) {
    near(P.endLineDistance([side*(P.TABLE.halfLength+3.01),1.7,-.76],side),3.01);
    near(P.endLineDistance([side*(P.TABLE.halfLength-.18),-.5,.55],side),-.18);
    near(P.endLineDistance([side*P.TABLE.halfLength,0,.8],side),0);
  }
});
