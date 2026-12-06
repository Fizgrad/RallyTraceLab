const test=require('node:test');
const assert=require('node:assert/strict');
const P=require('../dist/assets/physics.js');
const S=require('../dist/assets/spin.js');
const R=require('../dist/assets/rallies.js');
const rallies=Object.fromEntries(R.list.map(r=>[r.id,R.build(r.id)]));
const distance=(a,b)=>P.vec.length(P.vec.minus(a,b));
const same=(a,b,tol=1e-8)=>assert.ok(distance(a,b)<tol,JSON.stringify([a,b]));

test('standard and long rallies resolve the first floor impact and reach a stationary ball on the mat',()=>{
  for(const {id} of R.list) for(const variant of ['standard','long']) {
    const r=variant==='standard'?rallies[id]:R.build(id,{},undefined,variant);
    const floor=r.events.filter(e=>e.kind==='floor'),last=r.points.at(-1);
    assert.ok(floor.length>1 && floor[0].t>r.strokes.at(-1).t,id);
    assert.ok(floor[0].after && floor[0].before.v[2]<0 && floor[0].after.v[2]>0);
    assert.ok(floor.every((e,i)=>!i || e.t>floor[i-1].t+1e-7),'no doubled floor impulses');
    assert.ok(r.duration>floor.at(-1).t && r.duration===last.t);
    assert.deepEqual(last.v,[0,0,0]);assert.deepEqual(last.w,[0,0,0]);
    assert.ok(Math.abs(last.p[2]+P.TABLE.height-P.R)<1e-8);
    assert.ok(r.runout.points.some(s=>s.surface==='floor' && s.phase==='roll'));
    assert.ok(r.points.every(s=>s.p[2]>=P.R-P.TABLE.height-2e-7),'solid floor');
  }
});

test('recorded rallies alternate players, clear the net, and bounce on the required side before each return',()=>{
  assert.deepEqual(Object.keys(rallies),['loop','chop','deepchop','lob','serve','block','short']);
  for(const r of Object.values(rallies)){
    assert.ok(r.strokes.length>=6 && r.runout.points[0].t>4 && r.runout.points[0].t<9,r.id);
    assert.ok(r.events.every(e=>e.kind==='table'||e.kind==='floor'));
    assert.equal(r.events.at(-1).kind,'floor');
    for(const [i,h] of r.strokes.entries()){
      assert.equal(h.side,i%2===0?-1:1);
      assert.ok(h.point[0]*h.side>0 && h.normal[0]*h.side<0 && h.player.feet[0]*h.side>P.TABLE.halfLength);
      const until=r.strokes[i+1]?.t??Infinity;
      const contacts=r.events.filter(e=>e.kind==='table' && e.t>h.t && e.t<until);
      assert.deepEqual(contacts.map(e=>e.side),h.type==='serve'?[h.side,-h.side]:[-h.side],r.id+' #'+i);
      same(h.before.p,h.after.p);same(h.point,h.before.p);
      same(h.point,P.vec.plus(h.contactPoint,P.vec.scale(h.normal,P.R)));
      const response=P.collide(h.before,h.normal,h.racketVelocity,h.response);
      same(h.after.v,response.v);same(h.after.w,response.w);
    }
    for(const e of r.events.filter(e=>e.kind==='table')){
      const reb=P.tableRebound(e.before,e.normal,P.defaults);same(reb.w,e.after.w);same(reb.v,e.after.v);
      assert.ok(Math.abs(e.p[2]-P.R)<1e-8);
    }
    for(let i=1;i<r.points.length && r.points[i].t<=r.runout.points[0].t;i++){
      const a=r.points[i-1],b=r.points[i],dt=b.t-a.t;
      assert.ok(dt>=0 && dt<=P.STEP+1e-10);
      if(dt===0) {same(a.p,b.p);continue;}
      const next=P.advance(a,dt,P.defaults.air);
      same(next.p,b.p);same(next.v,b.v);same(next.w,b.w);
      if(a.p[0]*b.p[0]<0){
        const f=-a.p[0]/(b.p[0]-a.p[0]);
        assert.ok(P.vec.lerp(a.p[2],b.p[2],f)-P.R>P.TABLE.net+.02);
      }
    }
  }
});

test('deep long-pips rallies return descending topspin several metres behind the end line',()=>{
  const original=R.build('chop',{},undefined,'long'),deep=R.build('deepchop',{},undefined,'long');
  const chops=r=>r.strokes.filter(hit=>hit.type==='chop');
  assert.ok(chops(original).every(h=>P.endLineDistance(h.point,h.side)<.80));
  for(const r of [rallies.deepchop,deep]) {
    const defender=chops(r);
    assert.ok(defender.length>=4 && defender.some(h=>P.endLineDistance(h.point,h.side)>2.5));
    for(const [i,h] of r.strokes.entries()) {
      assert.ok(!h.player.outsideReach && h.clearance>.02);
      assert.deepEqual(P.referenceCoverage(h.config,-h.contact.vn,h.contact.slip).outsideSamples,[]);
      if(h.type!=='chop') continue;
      const bounce=r.events.findLast(e=>e.t<h.t && e.t>r.strokes[i-1].t);
      assert.equal(bounce.kind,'table');assert.equal(bounce.side,h.side);assert.ok(h.before.v[2]<0);
      assert.ok(P.endLineDistance(h.point,h.side)>=2 && P.endLineDistance(h.player.feet,h.side)>2.4);
      assert.equal(h.rubber,'long');
      assert.ok(S.summarize(h.before).top>15 && S.summarize(h.after).top< -15);
    }
  }
});

test('the service starts from a vertical spin-free release and strikes behind the endline on descent',()=>{
  const r=rallies.serve,toss=r.toss,serve=r.strokes[0],flick=r.strokes[1];
  assert.equal(serve.type,'serve');assert.equal(flick.type,'flick');
  same(r.points[0].p,toss.release);same(r.points[0].w,[0,0,0]);
  assert.ok(toss.apexPoint[2]-toss.release[2]>=.16 && toss.apexTime>0 && toss.apexTime<serve.t);
  assert.ok(r.points.filter(s=>s.t<serve.t).every(s=>s.p[0]===toss.release[0] && s.p[1]===toss.release[1]));
  assert.ok(serve.before.v[2]<0 && serve.point[0]<-P.TABLE.halfLength && serve.point[2]>0);
  assert.ok(flick.point[0]>0 && flick.point[0]<P.TABLE.halfLength);
  const issued=S.summarize(serve.after),received=S.summarize(flick.after);
  assert.ok(issued.top<-5 && Math.abs(issued.side)>8);
  assert.ok(received.top>10 && Math.abs(received.side)>8);
});

test('different points actually produce their advertised action and spin',()=>{
  for(const h of rallies.loop.strokes) assert.ok(S.summarize(h.after).top>15 && h.racketVelocity[2]>0);
  for(const h of rallies.chop.strokes){
    if(h.type==='chop'){
      assert.ok(S.summarize(h.after).top<-15 && h.racketVelocity[2]<0 && h.before.v[2]<.3);
    }else assert.ok(S.summarize(h.after).top>15);
  }
  for(const h of rallies.short.strokes.filter(h=>h.type==='push')) assert.ok(S.summarize(h.after).top<-7);
  for(const h of rallies.block.strokes.filter(h=>h.type==='block')) assert.ok(P.vec.length(h.racketVelocity)<2.1);
  assert.throws(()=>R.build('unknown'),RangeError);
});

test('per-stroke edits retain the earlier flight and propagate a new contact through subsequent returns',()=>{
  const base=rallies.serve,original=base.strokes[2],edits={2:{speed:1.8}};
  const changed=R.build('serve',edits,base),hit=changed.strokes[2];
  assert.equal(changed.custom,true);assert.equal(changed.plannedStrokes,base.strokes);
  assert.equal(hit.t,original.t);same(hit.before.v,original.before.v);same(hit.before.w,original.before.w);
  assert.deepEqual(changed.points.filter(s=>s.t<hit.t),base.points.filter(s=>s.t<hit.t));
  assert.ok(distance(hit.after.v,original.after.v)>.01);
  assert.ok(distance(changed.strokes[3].before.v,base.strokes[3].before.v)>.01);
  assert.equal(original.speed,2.05);
  for(let i=1;i<changed.points.length && changed.points[i].t<=changed.runout.points[0].t;i++) {
    const a=changed.points[i-1],b=changed.points[i],dt=b.t-a.t;
    if(dt===0) {same(a.p,b.p);continue;}
    const predicted=P.advance(a,dt,P.defaults.air);
    same(predicted.p,b.p);same(predicted.v,b.v);same(predicted.w,b.w);
  }
  // Re-entering the published parameters is a physical no-op.
  const replay=R.build('serve',{2:{speed:original.speed,face:original.face}},base);
  assert.deepEqual(replay.points,base.points);
});

test('edited sponge and material affect the selected strike and a missed serve adds no outgoing impact',()=>{
  const base=rallies.serve;
  const changed=R.build('serve',{1:{rubber:'long',sponge:0,spongeHard:63}},base);
  same(changed.strokes[0].after.v,base.strokes[0].after.v);
  const h=changed.strokes[1];
  assert.equal(h.rubber,'long');assert.equal(h.config.sponge,0);assert.equal(h.config.spongeHard,63);
  const r=P.collide(h.before,h.normal,h.racketVelocity,P.materialResponse(h.config,-h.contact.vn,h.contact.slip));
  same(r.v,h.after.v);same(r.w,h.after.w);
  assert.notDeepEqual(h.after.v,base.strokes[1].after.v);
  assert.ok(changed.strokes.length<base.strokes.length);
  const missed=R.build('serve',{0:{face:35,speed:0}},base);
  assert.equal(missed.endReason,'miss');assert.equal(missed.strokes.length,0);
  assert.equal(missed.attempts.length,1);assert.equal(missed.attempts[0].after,missed.attempts[0].before);
  assert.equal(missed.events.at(-1).kind,'floor');
  assert.ok(missed.duration>missed.attempts[0].t);
});

test('each 20-stroke extension continues the standard opening with legal contacts and no resets',()=>{
  for(const {id} of R.list) {
    const base=rallies[id],r=R.build(id,{},undefined,'long');
    assert.equal(r.variant,'long');assert.equal(R.strokeCount(id,'long'),20);
    assert.equal(r.strokes.length,20);assert.ok(r.runout.points[0].t>base.runout.points[0].t*2);
    for(const [i,shot] of r.strokes.entries()) {
      assert.equal(shot.side,i%2===0?-1:1);
      if(i<base.strokes.length) {
        const short=base.strokes[i];assert.equal(shot.t,short.t);same(shot.after.v,short.after.v);same(shot.after.w,short.after.w);
      }
      const end=r.strokes[i+1]?.t??Infinity;
      const bounces=r.events.filter(e=>e.kind==='table' && e.t>shot.t && e.t<end);
      assert.deepEqual(bounces.map(e=>e.side),shot.type==='serve'?[shot.side,-shot.side]:[-shot.side]);
      assert.ok(shot.clearance>0,id+' shot '+(i+1));
    }
    for(let i=1;i<r.points.length && r.points[i].t<=r.runout.points[0].t;i++){
      const a=r.points[i-1],b=r.points[i],dt=b.t-a.t;
      assert.ok(dt>=0 && dt<=P.STEP+1e-9);
      if(dt===0) {same(a.p,b.p);continue;}
      const expected=P.advance(a,dt,P.defaults.air);same(expected.p,b.p);same(expected.v,b.v);same(expected.w,b.w);
    }
    const last=r.strokes.at(-1),edited=R.build(id,{19:{speed:last.speed*.9}},r,'long');
    assert.equal(edited.strokes[19].t,last.t);assert.ok(distance(edited.strokes[19].after.v,last.after.v)>.01);
    assert.equal(R.build(id).strokes.length,base.strokes.length);
  }
});

test('edited serve uses the shared upper-edge impact and preserves its outgoing state',()=>{
  assert.equal(P.isPlayingSurface([1,0,0]),false);
  assert.equal(P.isPlayingSurface([1,0,.0005]),true);
  const rally=R.build('serve',{0:{face:73,speed:5.5}});
  const edge=rally.events.find(e=>e.kind==='table' && e.normal[2]>.9 && e.normal[2]<.99);
  assert.ok(edge?.after);
  assert.deepEqual(edge.after,P.tableRebound(edge.before,edge.normal,P.defaults));
  assert.ok(rally.events.some(e=>e.t>edge.t));
});

test('high-ball drill links each genuinely high lob to a reachable forehand smash after the rebound apex',()=>{
  for(const variant of ['standard','long']) {
    const rally=R.build('lob',{},undefined,variant);
    assert.equal(rally.strokes.length,variant==='long'?20:6);
    for(const [i,h] of rally.strokes.entries()) {
      assert.equal(h.type,i%2?'smash':'lob');
      assert.equal(h.player.outsideReach,false);
      assert.deepEqual(P.referenceCoverage(h.config,-h.contact.vn,h.contact.slip).outsideSamples,[]);
      if(h.type==='smash') {
        assert.ok(h.before.v[2]<0 && h.point[2]>.70);
        assert.ok(h.after.v[2]<0 && P.vec.length(h.after.v)>12);
        continue;
      }
      const smash=rally.strokes[i+1];
      const bounce=rally.events.find(e=>e.t>h.t && e.t<smash.t && e.kind==='table');
      const highBall=rally.points.filter(s=>s.t>=h.t && s.t<bounce.t);
      const rebound=rally.points.filter(s=>s.t>bounce.t && s.t<smash.t);
      assert.ok(P.endLineDistance(h.point,h.side)>2);
      assert.ok(h.after.v[2]>0 && h.clearance>1);
      assert.ok(highBall.some(s=>s.p[2]>1.50) && highBall.at(-1).v[2]<0);
      assert.ok(rebound[0].v[2]>0 && rebound.at(-1).v[2]<0);
    }
  }
});
