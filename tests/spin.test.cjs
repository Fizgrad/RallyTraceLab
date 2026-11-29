const test=require('node:test');
const assert=require('node:assert/strict');
const P=require('../dist/assets/physics.js');
const S=require('../dist/assets/spin.js');
const near=(a,b,tolerance=1e-9)=>assert.ok(Math.abs(a-b)<tolerance,`${a} differs from ${b}`);

test('one revolution per second has the angular momentum of a 40 mm hollow table tennis ball',()=>{
  const r=S.summarize({v:[1,0,0],w:[0,2*Math.PI,0]});
  near(r.top,1);near(r.side,0);near(r.axial,0);
  near(r.magnitude,1.44*Math.PI);near(r.components[0].value,r.magnitude);
  assert.equal(r.kind,'上旋');
});

test('top, side and forward roll keep signed rates and differ in color and text',()=>{
  const w=[2,-3,4].map(v=>v*2*Math.PI),r=S.summarize({v:[5,0,0],w});
  near(r.top,-3);near(r.side,4);near(r.axial,2);
  assert.deepEqual(r.components.map(c=>c.name),['下旋','左侧旋','正向轴旋']);
  assert.equal(new Set(r.components.map(c=>c.color)).size,3);
  assert.equal(r.dominantColor,r.components[1].color);
  const reverse=S.summarize({v:[5,0,0],w:w.map(t=>-t)});
  assert.deepEqual(reverse.components.map(c=>c.name),['上旋','右侧旋','反向轴旋']);
  r.components.forEach((c,i)=>{near(c.value,-reverse.components[i].value);assert.notEqual(c.color,reverse.components[i].color);});
});

test('the axes stay orthonormal for tilted, vertical and stationary flights',()=>{
  const w=[36,85,-27],expected=P.vec.length(w)/(2*Math.PI);
  for(const v of [[1,-.5,.8],[-8,.3,-4],[0,0,-1],[1e-9,-.5e-8,1],[0,0,0]]) {
    const r=S.summarize({v,w});
    near(Math.hypot(r.top,r.side,r.axial),expected);
    near(Math.hypot(...r.components.map(c=>c.value)),r.magnitude);
    near(r.magnitude,P.vec.length(w)*.72);
  }
  const zero=S.summarize({v:[0,0,0],w:[0,0,0]});
  assert.equal(zero.kind,'近乎不转');assert.equal(zero.magnitude,0);
});

test('angular momentum readouts reflect the impulse at a table bounce and are constant in free flight',()=>{
  const sim=P.simulate(P.makePreset('loop')),landing=sim.landing;
  const before=S.summarize(landing.before),after=S.summarize(landing.after);
  assert.ok(Math.abs(after.magnitude-before.magnitude)>1);
  const later=S.summarize(P.advance(landing.after,.04,P.defaults.air));
  near(after.magnitude,later.magnitude);
});
