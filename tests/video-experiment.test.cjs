const test=require('node:test');
const assert=require('node:assert/strict');
const {snapshot}=require('../dist/assets/video-experiment.js');
const {R}=require('../dist/assets/physics.js');

test('a video experiment keeps the selected flight, video clock, contact positions and gaps after editing',()=>{
  const state=(t,x)=>({t,p:[x,.1,.2],v:[4,.3,-1],w:[-10,40,-8]});
  const earlier={accepted:false,assumedDepth:true,spinSearch:{identifiable:false},samples:[state(8,0),state(8.2,.8)]};
  const selected={accepted:true,spinSearch:{identifiable:true},samples:[state(9,1),state(9.2,.2)]};
  const record={fits:[selected],estimates:[earlier],bounces:[{t:8.192,p:[.7,.1,0],inferred:true}],
    events:new Map([[8.18,{event:'bounce',t:8.18,inferred:true}],[9,{event:'hit',t:9}]])};
  const payload=snapshot(record,selected,'test.mp4',9.11);
  assert.deepEqual([payload.sourceName,payload.selectedIndex,payload.startTime,payload.playheadTime],['test.mp4',1,9,9.11]);
  assert.deepEqual(payload.flights.map(f=>f.samples.map(s=>s.t)),[[8,8.2],[9,9.2]]);
  assert.deepEqual(payload.flights.map(f=>[f.accepted,f.spinIdentifiable]),[[false,false],[true,true]]);
  assert.deepEqual(payload.events.map(e=>[e.type,e.t,e.inferred,e.p]),[
    ['bounce',8.192,true,[.7,.1,R]],['hit',9,false,[1,.1,.2]]]);
  selected.samples[0].v[0]=13;
  selected.samples[0].w[1]=0;
  assert.deepEqual(payload.flights[1].samples[0].v,[4,.3,-1]);
  assert.deepEqual(payload.flights[1].samples[0].w,[-10,40,-8]);
  assert.equal(snapshot(record,{...selected},'another camera',9),null);
});
