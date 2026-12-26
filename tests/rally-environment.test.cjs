const test=require('node:test');
const assert=require('node:assert/strict');
const P=require('../dist/assets/physics.js');
const V=require('../dist/assets/rally-video.js');
const R=require('../dist/assets/rallies.js');
const F=require('../dist/assets/rally-runout.js');
const environment={air:1.1,tableE:.82,tableMu:.18};

function replay(end,settings) {
  const start=P.advance(end,-.01,environment.air);
  return V.create({flights:[{samples:[start,end]}],environment:settings});
}

test('the imported environment is a validated shot snapshot and stays separate from racket settings',()=>{
  const end={p:[-1.48,0,.3],v:[-6,0,0],w:[0,50,0],t:14};
  const settings={...environment,rubber:'long'};
  const video=replay(end,settings);
  settings.tableE=.9;
  assert.deepEqual(video.environment,environment);
  assert.deepEqual(V.trialContact(video.selected,video.events).environment,environment);
  for(const invalid of [null,{air:1.2},{...environment,air:Infinity},{...environment,tableE:1},
    {...environment,tableMu:0},{...environment,air:'1.2'}]) {
    assert.equal(replay(end,invalid).environment,null);
  }
});

test('video return, subsequent strokes and racket edits all use the shot air and table',()=>{
  const reference=R.build('loop');
  const end={...reference.strokes[0].before,t:7.2};
  const video=replay(end,environment),contact=V.trialContact(video.selected,video.events);
  const rally=R.build('loop',{},undefined,'standard',contact);
  assert.deepEqual(rally.strokes[0].after.v,reference.strokes[0].after.v);
  assert.notEqual(rally.events[0].t,reference.events[0].t);
  assert.ok(rally.strokes.length>=2);
  const edited=R.build('loop',{1:{speed:3}},rally,'standard',contact);
  assert.deepEqual(edited.attempts[1].before,rally.strokes[1].before);
  for(const result of [rally,edited]) {
    for(const stroke of result.strokes) assert.deepEqual(P.videoEnvironment(stroke.config),environment);
    const bounce=result.events[0];
    assert.equal(bounce.kind,'table');
    assert.deepEqual(bounce.after,P.tableRebound(bounce.before,bounce.normal,environment));
    const expected=P.advance(result.points[1],P.STEP,environment.air);
    assert.deepEqual(result.points[2],expected);
  }
});

test('prediction to rest uses shot air and tabletop friction while preserving the floor material',()=>{
  const end={p:[.5,.1,.4],v:[1,0,-1.5],w:[0,-300,0],t:3.5};
  const video=replay(end,environment),last=video.selected.samples.at(-1);
  const prediction=F.simulate(last,null,video.environment),base=F.simulate(last);
  const first=prediction.events[0];
  assert.equal(first.kind,'table');
  assert.notEqual(first.t,base.events[0].t);
  const rebound=P.tableRebound(first.before,first.normal,environment);
  assert.deepEqual(first.after.v,rebound.v);
  assert.deepEqual(first.after.w,rebound.w);
  assert.equal(prediction.rest.phase,'rest');
  assert.deepEqual(last,end);
  const slide={...end,p:[.35,0,P.R],v:[.3,0,0],w:[0,0,0]};
  const slower=F.simulate(slide,null,{...environment,tableMu:.03});
  assert.ok(slower.rest.p[0]>F.simulate(slide,null,environment).rest.p[0]);
  const floor={...slide,p:[2,0,P.R-P.TABLE.height]};
  assert.deepEqual(F.simulate(floor,null,{...environment,tableMu:.03}),F.simulate(floor,null,environment));
});
