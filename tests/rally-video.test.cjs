const {test}=require('node:test');
const assert=require('node:assert/strict');
const V=require('../dist/assets/rally-video.js');
const R=require('../dist/assets/rallies.js');
const P=require('../dist/assets/physics.js');

const state=(t,x,wx=1)=>({t,p:[x,.1,.3],v:[-5,.1,.05],w:[wx,2,0]});
const flight=(...samples)=>({samples,accepted:true});

test('a video rally preserves source seconds, gaps, contact classifications and 3-D states',()=>{
  const a=flight(state(8,-.4),state(8.2,-1.0,5));
  const b=flight(state(8.2,-1.0,20),state(8.4,-1.2,28));
  const c=flight(state(8.5,-1),state(8.6,-.5));
  const d=flight(state(8.6,-.5),state(8.8,-.35));
  const payload={sourceName:'clip.mp4',flights:[b,a,c,d],startTime:8.5,events:[
    {t:8.2,type:'bounce',p:[-1,.1,.02],inferred:true},{t:8.8,type:'hit',inferred:false}]};
  const v=V.create(payload);
  assert.equal(v.selected,v.flights[2]);
  assert.deepEqual(v.events.map(e=>[e.type,e.inferred]),[['bounce',true],['unknown',false],['hit',false]]);
  assert.equal(V.flightAt(v,8.2),1);
  assert.equal(V.flightAt(v,8.45),-1);
  assert.equal(V.flightAt(v,8.81),-1);
  assert.deepEqual(V.stateAt(v.flights[1],8.2),b.samples[0]);
  assert.ok(Math.abs(V.stateAt(v.flights[0],8.1).w[0]-3)<1e-10);
  b.samples[0].p[0]=5; assert.equal(v.flights[1].samples[0].p[0],-1);
  assert.equal(V.create({flights:[a,flight(state(8.1,1),state(8.3,1))]}),null);
  assert.equal(V.create({flights:[flight({...state(1,1),w:null},state(2,2))]}),null);
});

test('the hypothetical racket contact uses a reachable observed state and stays clear of a tabletop bounce',()=>{
  const s=state(2,-1.22),b={...state(2.2,-1.30),p:[-1.30,.1,P.R]};
  const v=V.create({flights:[flight(s,b)],events:[{t:2.2,type:'bounce'}]});
  const hit=V.trialContact(v.flights[0],v.events);
  assert.equal(hit.t,2);assert.equal(hit.side,-1);assert.deepEqual(hit.state,{...s,t:0});
  const noReturn=V.create({flights:[flight(state(1,.85),state(1.1,.95))]});
  assert.equal(V.trialContact(noReturn.flights[0],noReturn.events),null);
});

test('video trial reuses the contact solver, allows racket edits and mirrors far-side receiving stations',()=>{
  const original=R.build('loop');
  for(const side of [-1,1]){
    const before=original.strokes[0].before;
    const rotate=x=>x.map((n,i)=>i<2?n*(-side):n);
    const start={t:0,p:rotate(before.p),v:rotate(before.v),w:rotate(before.w)};
    const contact={t:13,state:start,side};
    const base=R.build('loop',{},undefined,'standard',contact);
    assert.equal(base.strokes.length,original.strokes.length);
    assert.deepEqual(base.strokes[0].before,start);
    for(const [i,h] of base.strokes.entries()){
      assert.equal(h.side,side*(i%2?-1:1));
      assert.deepEqual(h.after,P.collide(h.before,h.normal,h.racketVelocity,h.response));
    }
    const edited=R.build('loop',{0:{face:100,rubber:'long'}},base,'standard',contact);
    assert.deepEqual(edited.attempts[0].before,start);
    assert.notDeepEqual(edited.attempts[0].after,base.attempts[0].after);
    assert.equal(edited.attempts[0].rubber,'long');
  }
});
