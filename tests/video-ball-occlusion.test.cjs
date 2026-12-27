'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {resolve}=require('../dist/assets/video-ball-path.js');
const {detectBall}=require('../dist/assets/video-detection.js');
const {interrupted,classicFrames,weakFrames}=require('./validate-video-ball-occlusion.cjs');
const assets=require('node:path').resolve(__dirname,'../dist/assets');

function transient(x,y,score) {
  return {x,y,radius:2,pulse:{x,y,radius:2,ratio:1,angle:0,clean:true,score}};
}

function approach() {
  return Array.from({length:9},(_,i)=>{
    const x=100+8*i,y=70;
    const candidates=i>0 && i<=4 ? [{x,y,confidence:.9},transient(x,y,45)] : [];
    return {t:i/30,primary:null,centered:true,candidates};
  });
}

test('alternating 2:3 frame repeats preserve a fast trajectory and the original timestamps',()=>{
  const rows=[],expected=[];
  for(let i=0;i<6;i++) {
    const x=70+40*i;
    for(let j=0;j<2+i%2;j++) {
      const t=rows.length/60;
      rows.push(j ? {t,duplicate:true} : {t,centered:true,candidates:[transient(x,70,19)]});
      expected.push([t,x,j>0]);
    }
  }
  assert.deepEqual(resolve(rows,480).map(p=>[p.t,p.x,!!p.duplicateExposure]),expected);
});

test('a single held frame at 25 or 30 Hz does not shift the preceding exposure',()=>{
  for(const fps of [25,30]) for(const held of [1,2]) {
    const rows=Array.from({length:7},(_,i)=>i===held ? {t:i/fps,duplicate:true} :
      {t:i/fps,centered:true,candidates:[transient(80+30*i,70,19)]});
    const expected=rows.map((r,i)=>[r.t,80+30*(i===held?i-1:i),i===held]);
    assert.deepEqual(resolve(rows,480).map(p=>[p.t,p.x,!!p.duplicateExposure]),expected);
  }
});

test('one-sided prediction cannot replace a clean transient confirmed by a bright spot',()=>{
  const rows=approach();
  // The incoming trajectory leads to a plausible but unrelated neural peak.
  rows[5].candidates.push({x:140.25,y:70,confidence:.67});
  for(let i=5;i<rows.length;i++) rows[i].candidates.push(transient(198+7*(i-5),120,i===6?10:25));
  const contact=()=>resolve(rows,480).find(p=>p.t===rows[5].t);
  assert.equal(contact().x,140.25);
  rows[5].candidates.push({x:198,y:120,spot:74});
  const selected=contact();
  assert.deepEqual([selected.x,selected.y],[198,120]);
  assert.ok(selected.pulse.clean && !selected.confidence);
});

test('two supported centres can recover one measured peak but cannot propagate along weak peaks',()=>{
  const rows=approach();
  rows[5].candidates.push({x:140.25,y:70,confidence:.4});
  rows[6].candidates.push({x:148.25,y:70,confidence:.4});
  rows.splice(6,0,{t:11/60,duplicate:true});
  const path=resolve(rows,480);
  assert.deepEqual(path.map(p=>p.x),[108,116,124,132,140.25,140.25]);
  assert.equal(path.at(-1).t,11/60);
  assert.ok(path.at(-1).duplicateExposure && !path.at(-1).diameterPx);
  rows[5].acceptBall=()=>false;
  assert.deepEqual(resolve(rows,480).map(p=>p.x),[108,116,124,132]);
});

test('a weak peak just before a reversal follows the incoming path only when measured',()=>{
  const rows=approach();
  for(let i=6;i<rows.length;i++) {
    const x=148-10*(i-6),y=70+6*(i-6);
    rows[i].candidates.push({x,y,confidence:.87},transient(x,y,45));
  }
  const incoming=()=>resolve(rows,480).find(p=>p.t===rows[5].t);
  assert.equal(incoming(),undefined);
  rows[5].candidates.push({x:140.25,y:70,confidence:.38});
  assert.equal(incoming().x,140.25);
});

test('a sharp reversal needs separate temporal evidence and rejects a persistent stationary highlight',()=>{
  const rows=approach(),peak={x:96,y:82,confidence:.79};
  rows[5].candidates.push(peak,{...peak,temporalCenter:true});
  assert.equal(resolve(rows,480).length,4);
  rows[5].candidates.push(transient(peak.x,peak.y,16));
  assert.deepEqual(resolve(rows,480).map(p=>p.x),[108,116,124,132,96]);
  for(const i of [6,7])rows[i].candidates.push({x:peak.x,y:peak.y,spot:80});
  assert.equal(resolve(rows,480).length,4);
});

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
