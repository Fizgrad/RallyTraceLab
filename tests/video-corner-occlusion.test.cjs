'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {canvas,pinhole,court,person,cameras,error,world}=require('./validate-video-occlusion.cjs');
const {detectTables,detectTable,tableFromMask}=require('../dist/assets/video-detection.js');

// Every assertion uses one exposure. No unobstructed image is given to the detector.
function scene(view,hidden,empty=false) {
  const [,eye,focal,paint]=cameras.find(v=>v[0]===view),project=pinhole(eye,focal);
  const truth=world.map(project),image=canvas(court(project,paint,empty));
  for(const i of hidden) person(image,truth[i],i<2?34:26,i%2?-1:1);
  return {frame:image.frame(41),truth};
}

// Low-resolution segmentation of the visible blue/green pixels, including
// neither the hidden corners nor the white perimeter.
function visibleMask(frame) {
  const {data}=frame,width=frame.width/4,height=frame.height/4;
  const mask=Uint8Array.from({length:width*height},(_,j)=>{
    const i=4*(frame.width*(Math.floor(j/width)*4+2)+(j%width)*4+2);
    return Number(Math.max(data[i+1],data[i+2])>data[i]+34);
  });
  return {data:mask,width,height};
}

function restored(found,truth,hidden) {
  assert.ok(found?.perimeter,JSON.stringify(found));
  assert.ok(error(found.corners,truth,false)<4,JSON.stringify(found.corners));
  assert.equal(found.occludedCorners?.length,hidden.length);
  for(const j of hidden) {
    const [u,v]=truth[j];
    assert.ok(found.occludedCorners.some(i=>Math.hypot(found.corners[i][0]-u,found.corners[i][1]-v)<4));
  }
}

test('visible outer rails recover one or two obscured corners in image and mask coordinates',()=>{
  for(const [view,hidden] of [['end',[0]],['oblique',[0,1]],['low',[0,1]]]) {
    const {frame,truth}=scene(view,hidden);
    restored(detectTable(frame),truth,hidden);
    restored(tableFromMask(frame,visibleMask(frame)),truth,hidden);
  }
});

test('a player splitting a sideline view leaves a short measurable piece of the baseline',()=>{
  const {frame,truth}=scene('side',[0]);
  restored(detectTable(frame),truth,[0]);
});

test('a mid-edge net post in the colour component does not displace the painted perimeter',()=>{
  const project=pinhole([-2.3,3.8,1.8],562),truth=world.map(project);
  for(const j of [1,3]) {
    const image=canvas(court(project,[41,80,135]));
    person(image,truth[j],32,-1);
    restored(detectTable(image.frame(75)),truth,[j]);
  }
});

test('the larger obstructed table stays separate from a close neighbour with aligned baselines',()=>{
  const big=[[24,312],[310,312],[282,152],[66,152]];
  const small=[[320,312],[593,312],[555,152],[355,152]];
  const image=canvas();
  for(const q of [big,small]) {
    image.polygon(q,[230,230,230]);
    image.polygon(q.map(([x,y],i)=>[x+(i===1||i===2?-4:4),y+(i<2?-3:3)]),[39,94,164]);
  }
  person(image,big[0],36,1);
  const tables=detectTables(image.frame(56));
  assert.equal(tables.length,2);
  restored(tables[0],big,[0]);
  assert.ok(error(tables[1].corners,small,false)<4);
});

test('a fully hidden baseline or an advertising stripe cannot establish a measured perimeter',()=>{
  for(const {frame} of [scene('side',[0,1]),scene('oblique',[0],true)]) {
    for(const t of detectTables(frame,visibleMask(frame))) {
      assert.ok(!t.perimeter && !t.occludedCorners,JSON.stringify(t));
    }
  }
});
