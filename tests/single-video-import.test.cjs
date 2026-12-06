const test=require('node:test');
const assert=require('node:assert/strict');
const P=require('../dist/assets/physics.js');
const {prepare,withTechnique}=require('../dist/assets/single-video-import.js');

const base=P.makePreset('loop');
function track(state,count=5) {
  const samples=[state];
  while(samples.length<count) samples.push(P.advance(samples.at(-1),.012,P.defaults.air));
  return {samples,accepted:true,spinIdentifiable:false};
}
function close(a,b,tolerance=1e-7) {
  assert.equal(a.length,b.length);
  a.forEach((v,i)=>assert.ok(Math.abs(v-b[i])<tolerance,`${v} differs from ${b[i]}`));
}
function payload(flight) {
  return {sourceName:'practice.mp4',selectedIndex:0,flights:[flight],events:[]};
}

test('the single shot reuses the fitted centre, velocity and all spin components at the chosen video time',()=>{
  const flight=track({p:[-1.30,.14,.41],v:[-6.2,.91,-.26],w:[8,-74,128],t:4});
  const time=4.031,config=prepare(payload(flight),base,time);
  const contact=P.advance(flight.samples[2],time-flight.samples[2].t,P.defaults.air);
  const result=P.simulate(config);
  assert.equal(config.videoSource.halfTurn,false);
  assert.equal(config.videoSource.identifiable,false);
  assert.equal(result.incomingBoundary,'video');
  close(result.hit.before.v,contact.v);close(result.hit.before.w,contact.w);close(result.hit.before.p,contact.p);
  close(result.incoming[0].p,flight.samples[0].p);
  assert.ok(Math.abs(result.incoming[0].t-(4-time))<1e-10);
  assert.equal(result.incoming.at(-1).t,0);
  const other=P.simulate({...config,...P.rubberDefaults('anti')});
  assert.equal(other.incomingBoundary,'video');close(other.hit.before.v,result.hit.before.v);
  assert.ok(P.vec.length(P.vec.minus(other.hit.after.v,result.hit.after.v))>.01);
  assert.notEqual(P.simulate({...config,elevation:16}).incomingBoundary,'video');
});

test('a far-side receiver rotates the position, velocity and angular velocity by the same proper rotation',()=>{
  const flight=track({p:[1.25,.32,.44],v:[7.2,-2.1,.2],w:[43,123,-114],t:0});
  const config=prepare(payload(flight),base),result=P.simulate(config);
  const s=flight.samples.at(-1),turn=([x,y,z])=>[-x,-y,z];
  assert.equal(config.videoSource.halfTurn,true);
  for(const key of ['p','v','w']) close(result.hit.before[key],turn(s[key]));
  assert.equal(result.incomingBoundary,'video');
  close(result.incoming[0].w,turn(flight.samples[0].w));
  assert.ok(result.hit.hit);
});

test('single shot includes the preceding flight only when a shared table contact is recorded',()=>{
  const bounced={p:[-.9,.1,P.R],v:[-6,.2,-2],w:[22,-54,12],t:2.1};
  const prev=track({...bounced,t:2},2);
  prev.samples[1]=bounced;
  const exit=P.tableRebound(bounced,[0,0,1],base);
  const next=track(exit,7),input={sourceName:'bounce',flights:[prev,next],events:[{t:2.1,type:'bounce',inferred:true}],selectedIndex:1};
  const result=P.simulate(prepare(input,base));
  assert.equal(result.incomingBoundary,'video');
  close(result.incoming[0].p,prev.samples[0].p);
  assert.ok(Math.abs(result.incomingBounce.t+6*.012)<1e-8);
  assert.ok(result.incoming.some(s=>s.t===result.incomingBounce.t && s.v[2]<0));
  assert.ok(result.incoming.some(s=>s.t===result.incomingBounce.t && s.v[2]>0));
  assert.equal(prepare({...input,events:[]},base).videoIncoming.incomingBounce,null);
});

test('a bounce endpoint uses a nearby clearance sample and labels the chosen strike time',()=>{
  const incoming=track({p:[-1.03,.2,.12],v:[-4,0,-2],w:[0,-40,10],t:1},5);
  const config=prepare(payload(incoming),base);
  assert.ok(config.videoSource.strikeTime<incoming.samples.at(-1).t);
  assert.ok(config.videoSource.shifted);
  assert.ok(P.initialStates(config).before.p[2]>=.06-1e-6);
  assert.equal(prepare(payload({samples:[{}]}),base),null);
});

test('switching the receiving stroke keeps the source, video strike time, spin and full incoming arc',()=>{
  const flight=track({p:[-1.30,.14,.41],v:[-6.2,.91,-.26],w:[8,-74,128],t:4});
  const imported=prepare(payload(flight),base,4.031);
  const next=withTechnique(imported,'chop');
  assert.equal(next.presetKey,'chop');
  assert.equal(next.videoSource,imported.videoSource);
  assert.equal(next.videoIncoming,imported.videoIncoming);
  const a=P.simulate(imported),b=P.simulate(next);
  assert.deepEqual(a.incoming,b.incoming);
  for(const key of ['p','v','w']) close(a.hit.before[key],b.hit.before[key]);
  assert.notDeepEqual(a.hit.after.v,b.hit.after.v);
  const manual={...imported,incoming:3.1};
  delete manual.videoIncoming;
  const other=withTechnique(manual,'block');
  assert.equal(other.incoming,3.1);
  assert.equal(other.videoIncoming,undefined);
  assert.equal(other.videoSource.strikeTime,manual.videoSource.strikeTime);
});
