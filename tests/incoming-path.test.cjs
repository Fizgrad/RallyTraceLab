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
