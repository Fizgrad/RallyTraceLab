const test=require('node:test');
const assert=require('node:assert/strict');
const P=require('../dist/assets/physics.js');
const normal=[0,0,1];
const near=(a,b,tol=1e-7)=>assert.ok(P.vec.length(P.vec.minus(a,b))<tol);

test('incoming history reproduces both slip and sticking rebound observations with the forward model',()=>{
  for(const c of [{...P.defaults,tableMu:.12,tableE:.91},{...P.defaults,tableMu:.6,tableE:.45}]) {
    for(const w of [[15,20,33],[0,-250,42],[0,-249,42]]) {
      for(const speed of [.4,2.7,8,25]){
        const incident={p:[-.45,.12,P.R],v:[-5,0,-speed],w,t:-.2};
        const original=P.tableRebound(incident,normal,c);
        const inferred=P.beforeTableBounce(original,normal,c);
        assert.ok(inferred.v[2]<0);
        const result=P.tableRebound(inferred,normal,c);
        near(result.v,original.v);near(result.w,original.w);near(result.p,original.p);
      }
    }
  }
});

test('single-shot replay includes the incoming over-net arc, own-half impact and subsequent strike in one timeline',()=>{
  const c={...P.makePreset('loop'),elevation:7},r=P.simulate(c),b=r.incomingBounce;
  assert.ok(b && b.t<0 && b.p[0]<0);
  assert.ok(r.incoming[0].p[0]>P.TABLE.halfLength);
  assert.ok(r.incoming.find(s=>s.p[0]<=0).p[2]>P.TABLE.net+P.R);
  const atBounce=r.incoming.filter(s=>s.t===b.t);
  assert.equal(atBounce.length,2);near(atBounce[0].v,b.before.v);near(atBounce[1].v,b.after.v);
  near(P.atTime(r.incoming,b.t).v,b.after.v);
  near(r.incoming.at(-1).v,r.hit.before.v);
  for(let i=1;i<r.incoming.length;i++){
    const previous=r.incoming[i-1],current=r.incoming[i],dt=current.t-previous.t;
    assert.ok(dt>=0);
    if(dt===0) continue;
    const advanced=P.advance(previous,dt,c.air);
    near(advanced.p,current.p);near(advanced.v,current.v);
  }
});

test('pure rolling has distinct incident histories with an identical forward rebound',()=>{
  const after={p:[-.7,.1,P.R],v:[-4,0,2],w:[0,-200,20],t:0};
  const alternatives=P.rollingAlternatives(after,normal,P.defaults);
  assert.equal(alternatives.length,2);
  for(const history of alternatives) {
    const before=history.at(-1),check=P.tableRebound(before,normal,P.defaults);
    near(check.v,after.v);near(check.w,after.w);near(check.p,after.p);
    assert.ok(history[0].t<-.10);
  }
  assert.ok(P.vec.length(P.vec.minus(alternatives[0][0].p,alternatives[1][0].p))>.15);
  assert.deepEqual(P.rollingAlternatives({...after,w:[0,-190,20]},normal,P.defaults),[]);
  assert.throws(()=>P.rollingAlternatives(after,normal,P.defaults,0),RangeError);
});

test('a moving ball continues after a missed stroke, without return metrics or an injected impulse',()=>{
  const sim=P.simulate({...P.defaults,elevation:-50,face:40,swing:0});
  assert.equal(sim.status,'miss');assert.equal(sim.landing,null);assert.equal(sim.clearance,null);
  assert.ok(sim.duration>.1 && sim.events.length>=1);assert.deepEqual(sim.hit.before,sim.hit.after);
  near(sim.points[1].p,P.advance(sim.hit.before,P.STEP,P.defaults.air).p);
  const g=P.playerGeometry({...P.defaults,playerX:-3.5,playerY:-.6,reachForward:1.5,reachAcross:1.5,reachVertical:0});
  assert.ok(g.outsideReach);
});

test('distant incoming tracks terminate at the table rim or the inverse air-speed boundary, and replay forward',()=>{
  const geometry={...P.makePreset('longChop'),behind:2.7,playerX:-4.52,playerY:.13,height:.11,lateral:.37,
    reachForward:.45,reachAcross:.24,reachVertical:null,approach:0,faceYaw:-4,swingYaw:-5,spin:32};
  for(const [incoming,elevation,boundary] of [[5,-32,'tableRim'],[7.8,-14,'tableRim'],[25,-14,'aeroLimit']]) {
    const config={...geometry,incoming,elevation};
    const sim=P.simulate(config),first=sim.incoming[0];
    assert.equal(sim.incomingBoundary,boundary);
    assert.equal(sim.incomingBounce,null);
    assert.ok(first.t<0 && sim.duration>0);
    if(boundary==='tableRim') {
      assert.ok(first.p[0]<-P.TABLE.halfLength && first.p[2]>0);
      assert.ok(Math.abs(Math.hypot(first.p[0]+P.TABLE.halfLength,first.p[2])-P.R)<1e-8);
    } else {
      assert.ok(Math.abs(P.vec.length(first.v)-30)<1e-7);
    }
    for(let i=1;i<sim.incoming.length;i++){
      const a=sim.incoming[i-1],b=sim.incoming[i];
      assert.ok(b.t>a.t && P.vec.length(a.v)<=30);
      const replay=P.advance(a,b.t-a.t,config.air);
      near(replay.v,b.v);near(replay.p,b.p);
    }
    near(sim.incoming.at(-1).v,sim.hit.before.v);
  }
});
