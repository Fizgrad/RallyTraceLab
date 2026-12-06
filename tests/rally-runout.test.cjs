const test=require('node:test');
const assert=require('node:assert/strict');
const P=require('../dist/assets/physics.js');
const F=require('../dist/assets/rally-runout.js');
const floor=P.R-P.TABLE.height;
const energy=s=>P.G*(s.p[2]-floor)+.5*(P.vec.dot(s.v,s.v)+P.R**2/P.KAPPA*P.vec.dot(s.w,s.w));
const drop=(p,v=[0,0,0],w=[0,0,0])=>({p,v,w,t:1.27});
function checkEnd(q,surface) {
  assert.equal(q.rest,q.points.at(-1));
  assert.equal(q.rest.phase,'rest');
  assert.equal(q.restSurface,surface);
  assert.deepEqual(q.rest.v,[0,0,0]);assert.deepEqual(q.rest.w,[0,0,0]);
  q.points.forEach((s,i)=>{
    assert.ok(s.p[2]>=floor-1e-8);
    assert.ok(i===0 || s.t>=q.points[i-1].t);
  });
}

test('a vertical PVC-floor drop follows the 2.54 m reference height and reaches rest',()=>{
  const initial=drop([3,0,floor+2.54]),q=F.simulate(initial),hit=q.firstFloor;
  checkEnd(q,'floor');
  assert.ok(q.events.every(e=>e.kind==='floor') && q.events.length>3);
  assert.ok(Math.abs(hit.p[2]-floor)<1e-9 && Math.abs(hit.before.v[2]+5.934)<.01);
  assert.ok(Math.abs(hit.after.v[2]/-hit.before.v[2]-F.pvc.e)<1e-10);
  const apex=Math.max(...q.points.filter(s=>s.t>=hit.t && s.t<=q.events[1].t).map(s=>s.p[2]-floor));
  assert.ok(Math.abs(apex-.841)<.003);
  assert.deepEqual(q.rest.p,[3,0,floor]);
});

test('floor slip couples spin to translation and converges to no-slip rolling without adding energy',()=>{
  const q=F.simulate(drop([3,0,floor],[-1,0,0],[0,300,0]));
  checkEnd(q,'floor');
  assert.ok(q.points.some(s=>s.phase==='slide' && s.v[0]>0));
  const rolling=q.points.filter(s=>s.phase==='roll');
  assert.ok(rolling.length>1 && rolling.every(s=>Math.hypot(s.v[0]-P.R*s.w[1],s.v[1]+P.R*s.w[0])<1e-9));
  assert.ok(q.points.every((s,i)=>!i || energy(s)<=energy(q.points[i-1])+1e-8));
  assert.ok(q.rest.p[0]>3);
});

test('pure vertical spin has finite stopping time without horizontal drift',()=>{
  const initial=drop([2,.2,floor],[0,0,0],[0,0,12]),q=F.simulate(initial);
  checkEnd(q,'floor');
  assert.ok(q.points.every(s=>s.p.every((v,i)=>v===initial.p[i])));
  assert.ok(q.points.some(s=>s.phase==='spin' && s.w[2]>0 && s.w[2]<12));
  const alpha=2/3*F.pvc.patchRadius*P.KAPPA*F.pvc.mu*P.G/P.R**2;
  assert.ok(Math.abs(q.rest.t-initial.t-12/alpha)<=1/120+1e-8);
  const settled=F.simulate(q.rest);
  assert.equal(settled.rest.t,q.rest.t);
});

test('a rolling ball leaves a finite rounded tabletop rim but can also stop on the table',()=>{
  const rolling=drop([1.369,.1,P.R],[.15,0,0],[0,.15/P.R,0]);
  const q=F.simulate(rolling);
  checkEnd(q,'floor');assert.ok(q.firstFloor.p[0]>P.TABLE.halfLength+P.R);
  assert.ok(q.points.some(s=>s.p[0]>P.TABLE.halfLength && s.p[2]<P.R && s.phase==='roll'));
  checkEnd(F.simulate(drop([.5,.12,P.R],[.12,0,0],[0,6,0])),'table');
});

test('grazing departures and simultaneous net/rim contact advance without gaining energy',()=>{
  for(const [p,v,yaw] of [
    [[-1.3669,.11557,P.R],[-.34570,.15646,0],-24.4382],
    [[.02389,-.67524,P.R],[-.49877,-.03032,0],-51.3055]
  ]) {
    const q=F.simulate(drop(p,v,[-v[1]/P.R,v[0]/P.R,yaw]));
    checkEnd(q,'floor');
    assert.ok(q.points.every((s,i)=>!i || energy(s)<=energy(q.points[i-1])+1e-8));
  }
});

test('an unhandled floor or net contact applies one physical impulse at the supplied time',()=>{
  const start=drop([2,0,floor],[.25,0,-2],[30,10,7]);
  const original=JSON.stringify(start),ground=F.simulate(start,{kind:'floor',normal:[0,0,1]});
  checkEnd(ground,'floor');assert.equal(JSON.stringify(start),original);
  assert.equal(ground.firstFloor.t,start.t);
  assert.equal(ground.events.filter(e=>e.t===start.t).length,1);
  const netHit=drop([-P.R,.05,.1],[3,.8,-.2]);
  const q=F.simulate(netHit,{kind:'net',normal:[-1,0,0]});
  assert.equal(q.events[0].t,netHit.t);assert.ok(q.events[0].after.v[0]<0);
  assert.ok(q.events.some(e=>e.kind==='table'));
  checkEnd(q,q.firstFloor?'floor':'table');
});
