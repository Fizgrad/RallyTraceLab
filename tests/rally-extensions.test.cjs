const test=require('node:test');
const assert=require('node:assert/strict');
const P=require('../dist/assets/physics.js');
const Spin=require('../dist/assets/spin.js');
const R=require('../dist/assets/rallies.js');
const pairs=R.list.map(({id})=>[R.build(id),R.build(id,{},undefined,'long')]);
const distance=(a,b)=>P.vec.length(P.vec.minus(a,b));

test('all 20-shot rallies preserve every contact and the opening of their original cuts',()=>{
  for(const [original,extended] of pairs) {
    assert.equal(extended.strokes.length,20);
    assert.equal(extended.plannedStrokes.length,20);
    assert.equal(extended.attempts.length,20);
    assert.ok(extended.runout.points[0].t>original.runout.points[0].t);
    assert.deepEqual(original.toss,extended.toss);
    const last=original.strokes.at(-1).t;
    assert.deepEqual(extended.points.filter(s=>s.t<=last),original.points.filter(s=>s.t<=last));
    for(const [i,hit] of original.strokes.entries()) {
      assert.deepEqual(extended.strokes[i].before,hit.before);
      assert.deepEqual(extended.strokes[i].after,hit.after);
      assert.deepEqual(extended.strokes[i].racketVelocity,hit.racketVelocity);
    }
  }
});

test('every additional contact follows a physical crossing and a single legal bounce, with no repeated serve',()=>{
  for(const [original,r] of pairs) {
    const hits=r.strokes;
    assert.equal(hits.filter(h=>h.type==='serve').length,Number(r.id==='serve'));
    assert.equal(r.events.at(-1).kind,'floor');
    for(const [i,h] of hits.entries()) {
      const nextT=hits[i+1]?.t??Infinity;
      const bounces=r.events.filter(e=>e.kind==='table' && e.t>h.t && e.t<nextT);
      assert.deepEqual(bounces.map(e=>e.side),h.type==='serve'?[h.side,-h.side]:[-h.side]);
      assert.equal(h.side,i%2===0?-1:1);
      assert.ok(h.clearance>.02);
      assert.ok(h.contact.vn<0);
      if(i>=original.strokes.length){
        assert.ok(distance(h.point,h.player.shoulder)<=h.player.armLength);
        if(h.type==='smash') assert.ok(h.point[2]>.70 && h.point[2]<1.20);
        else assert.ok(h.point[2]>.13 && h.point[2]<.43);
      }
      const after=P.collide(h.before,h.normal,h.racketVelocity,h.response);
      assert.deepEqual(after,h.after);
      for(const bounce of bounces) assert.deepEqual(P.tableRebound(bounce.before,bounce.normal,P.defaults),bounce.after);
    }
    // Across every discontinuity the position is continuous. Between
    // collisions the single-stroke integrator must reproduce every sample.
    for(let i=1;i<r.points.length && r.points[i].t<=r.runout.points[0].t;i++){
      const a=r.points[i-1],b=r.points[i],dt=b.t-a.t;
      assert.ok(dt>=0 && dt<=P.STEP+1e-10);
      if(dt===0) {assert.deepEqual(a.p,b.p);continue;}
      const ref=P.advance(a,dt,P.defaults.air);
      assert.ok(distance(ref.p,b.p)<1e-8 && distance(ref.v,b.v)<1e-8 && distance(ref.w,b.w)<1e-8);
    }
  }
});

test('long variants vary placement and height while preserving each exercise technique',()=>{
  for(const [original,r] of pairs){
    const added=r.strokes.slice(original.strokes.length);
    const range=axis=>Math.max(...added.map(h=>h.point[axis]))-Math.min(...added.map(h=>h.point[axis]));
    assert.ok(range(1)>.2 && range(2)>.08,r.id);
    const signatures=added.map(h=>[h.face,h.heading,h.speed,h.lift,h.swingHeading].join('/'));
    assert.equal(new Set(signatures).size,added.length);
    for(const h of added) {
      const spin=Spin.summarize(h.after);
      if(h.type==='loop') assert.ok(spin.top>15 && h.racketVelocity[2]>0);
      if(h.type==='chop') assert.ok(spin.top<-15 && h.racketVelocity[2]<0 && h.before.v[2]<.3);
      if(h.type==='block') assert.ok(h.speed<2.1);
    }
  }
});

test('changes to the last extended stroke use the correct long baseline and preserve its entire approach',()=>{
  const [original,extended]=pairs[0],last=extended.strokes.at(-1);
  const replay=R.build('loop',{19:{speed:last.speed}},original,'long');
  assert.equal(replay.plannedStrokes.length,20);
  assert.deepEqual(replay.points,extended.points);
  const changed=R.build('loop',{19:{speed:last.speed+.3}},extended,'long');
  assert.equal(changed.strokes.length,20);
  assert.deepEqual(changed.strokes.at(-1).before,last.before);
  assert.ok(distance(changed.strokes.at(-1).after.v,last.after.v)>1e-3);
});
