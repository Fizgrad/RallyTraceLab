'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {resolve}=require('../dist/assets/video-ball-path.js');
const {detectBall}=require('../dist/assets/video-detection.js');
const {interrupted,classicFrames,weakFrames}=require('./validate-video-ball-occlusion.cjs');
const assets=require('node:path').resolve(__dirname,'../dist/assets');

test('a short occlusion drops a persistent reflection and resumes at measured secondary peaks',()=>{
  for(const [fps,hidden] of [[30,1],[60,3],[120,4]]) {
    const {rows,truth}=interrupted(fps,hidden,7,true);
    const observations=resolve(rows,480);
    assert.deepEqual(observations.map(p=>p.t),truth.filter(q=>!q.missing).map(q=>q.t));
    for(const p of observations) {
      const row=rows.find(q=>q.t===p.t);
      assert.ok(row.candidates.some(c=>!c.neighbour && c.x===p.x && c.y===p.y));
      assert.ok(p.x<300 && !p.diameterPx);
    }
    assert.equal(observations.filter(p=>p.confidence===.37).length,2);
  }
});

test('discarded or recovered glints are handled consistently on duplicate exposures',()=>{
  const {rows,truth}=interrupted(120,2,-5);
  const repeated=rows.flatMap(p=>[p,{t:p.t+1/240,duplicate:true}]);
  const hits=resolve(repeated,480);
  assert.equal(hits.length,2*truth.filter(p=>!p.missing).length);
  for(let i=0;i<hits.length;i+=2) {
    assert.ok(!hits[i].duplicateExposure && hits[i+1].duplicateExposure);
    assert.equal(hits[i+1].x,hits[i].x);
    assert.ok(hits[i].x<200);
  }
});

test('turns and long gaps do not promote dim peaks along a straight chord',()=>{
  for(const turn of [true,false]) {
    const rows=Array.from({length:12},(_,i)=>{
      const t=i/60+(!turn && i>=6?.25:0);
      if(i===5)return {t,primary:null,candidates:[{x:105,y:60,confidence:.38}]};
      const x=turn && i>5 ? 110-5*(i-6) : 80+5*i;
      const primary={x,y:60,confidence:.95};
      return {t,primary,candidates:[primary]};
    });
    assert.deepEqual(resolve(rows,480).map(p=>p.x),rows.filter(r=>r.primary).map(r=>r.primary.x));
  }
});

test('a weak compact disc can follow three measured centres but cannot initiate a classic track',()=>{
  const history=[0,1,2].map(i=>({t:i/60,x:70+6*i,y:80}));
  const before=classicFrames(null),frame=classicFrames(5,6,26,true);
  const p=detectBall(frame,before,{history,t:5/60});
  assert.ok(p && Math.hypot(p.x-100,p.y-80)<1 && !p.diameterPx);
  assert.equal(detectBall(classicFrames(5),before),null);
  assert.equal(detectBall(frame,frame,{history,t:5/60}),null);
  assert.equal(detectBall(classicFrames(5),before,{history,t:5/60,acceptBall:()=>false}),null);
});

test('dim motion needs repeated isolated exposures, with no points behind an occluder',async()=>{
  const rows=await weakFrames(assets);
  const hits=resolve(rows,480);
  assert.deepEqual(hits.map(p=>Math.round(p.t*30)),[1,2,3,4,5,8,9,10,11,12]);
  for(const p of hits) {
    assert.ok(Math.abs(p.x-(116+8*Math.round(p.t*30)))<1);
    assert.ok(!p.diameterPx && !p.confidence && p.pulse.weak);
  }
  assert.deepEqual(resolve(rows.slice(0,4),480),[]);
  assert.deepEqual(resolve(await weakFrames(assets,false),480),[]);
});
