const {test}=require('node:test');
const assert=require('node:assert/strict');
const {partition,change}=require('../dist/assets/video-shots.js');
const cue=(t,shift=0)=>({t,corners:[[100,200],[500,200],[420,95],[180,95]].map(([x,y])=>[x+shift,y])});

test('a cut gets separate calibrations even if the cameras frame the table similarly',()=>{
  const frames=[cue(.01),cue(.15),cue(.52),cue(.61),cue(.8)];
  const shots=partition(frames,[.60],0,1,640,360);
  assert.deepEqual(shots.map(s=>[s.start,s.end,s.proposals.length]),[[0,.6,3],[.6,1,2]]);
});
test('a long interval without a visible table retains two-dimensional observations only',()=>{
  const shots=partition([cue(.1),cue(.3),cue(7.2,80),cue(7.3,80)],[],0,7.5,640,360);
  assert.equal(shots.length,3);
  assert.equal(shots[1].proposals.length,0);
  assert.ok(shots[1].start<.31 && shots[1].end===7.2);
  assert.equal(shots[0].proposals.length,2);assert.equal(shots[2].proposals.length,2);
});
test('one isolated erroneous outline does not start a new camera',()=>{
  const shots=partition([cue(0),cue(.4,120),cue(.81)],[],0,1,640,360);
  assert.equal(shots.length,1);assert.equal(shots[0].proposals.length,2);
  assert.deepEqual(partition([],[],0,1,640,360),[{start:0,end:1,proposals:[]}]);
});
test('a small scene change requires independent table motion to declare a cut',()=>{
  const a=new Uint8Array(12*8*3),b=a.slice();
  b.fill(70,0,3);assert.equal(change(a,b),0);
  b.fill(70,0,3*16);assert.equal(change(a,b),1);
  b.fill(70);assert.equal(change(a,b),2);
});

test('a slow broadcast zoom cannot share one calibration across both scales',()=>{
  const table=(t,scale)=>({t,perimeter:true,netEvidence:[.9,0],
    corners:[[-100,43],[100,43],[94,-43],[-94,-43]].map(([x,y])=>[480+x*scale,240+y*scale])});
  const zoom=[1,.99,.96,.93,.91,.89].map((k,i)=>table(.15*i,k));
  const groups=partition(zoom,[],0,1,960,480).filter(r=>r.proposals.length);
  assert.deepEqual(groups.map(r=>r.proposals.length),[3,3]);
  const jitter=[1,.99,.92,1,.98].map((k,i)=>table(.15*i,k));
  assert.equal(partition(jitter,[],0,1,960,480).length,1);
});

test('does not calibrate a temporary net-to-baseline rectangle between two matching complete perimeters',()=>{
  const full=t=>({...cue(t),perimeter:true,netEvidence:[.8,.1]});
  const half=t=>({t,corners:[[100,200],[500,200],[460,150],[140,150]]});
  const samples=[full(.05),full(.20),half(.43),half(.56),half(.68),full(.96),full(1.1)];
  const parts=partition(samples,[],0,1.35,640,360);
  assert.equal(parts.length,1);
  assert.equal(parts[0].proposals.length,4);
  const cut=partition(samples,[.4,.9],0,1.35,640,360);
  assert.ok(cut.some(p=>p.proposals.length===3 && p.proposals.every(s=>!s.perimeter)));
});

test('new image checks only extend an existing perimeter into the immediately following empty time range',()=>{
  const measured=t=>({...cue(t),perimeter:true,netEvidence:[.8,.1]});
  const accepted=[measured(.32),measured(.8)];
  const changed=[cue(1.28,45),cue(1.36,45)];
  const original=partition([...accepted,...changed],[],0,1.6,640,360);
  const check=(t,sourceT,dx=0)=>({...cue(t,dx),sourceT});
  const verified=partition([...accepted,...changed],[],0,1.6,640,360,[check(.84,.8)]);
  assert.equal(verified[0].end,.841);assert.equal(verified[1].start,.841);
  assert.deepEqual(verified.map(r=>r.proposals),original.map(r=>r.proposals));
  for(const checks of [[check(.84,.1)],[check(.84,.8,18)],[check(1.15,.8)]])
    assert.deepEqual(partition([...accepted,...changed],[],0,1.6,640,360,checks),original);
  const cut=partition([...accepted,...changed],[.82],0,1.6,640,360,[check(.84,.8)]);
  assert.equal(cut[0].end,.82);
  const hidden=[.99,1.20].map(t=>({...check(t,.8),occluded:true}));
  const extended=partition([...accepted,...changed],[],0,1.6,640,360,hidden);
  assert.ok(Math.abs(extended[0].end-1.201)<1e-9);
  assert.equal(extended[0].occlusionConfirmed,true);
});

test('two-edge occlusion checks extend a later confirmed view backwards without creating a new camera',()=>{
  const measured=t=>({...cue(t),perimeter:true,netEvidence:[.8,.1]});
  const later=[measured(.93),measured(1.09)];
  const hidden=[.71,.49,.27].map(t=>({...cue(t),sourceT:1.09,occluded:true}));
  const ranges=partition(later,[],0,1.55,640,360,hidden);
  assert.equal(ranges.length,2);
  assert.equal(ranges[1].start,.27);
  assert.equal(ranges[1].occlusionConfirmed,true);
  assert.deepEqual(ranges[1].proposals,later);
  const cut=partition(later,[.61],0,1.55,640,360,hidden);
  assert.ok(cut.find(r=>r.proposals.length).start>=.61);
  const copied=partition(later.map(p=>({...p,inherited:true})),[],0,1.55,640,360,hidden);
  assert.equal(copied.find(r=>r.proposals.length).start,.93);
});
