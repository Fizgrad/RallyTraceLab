'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {canvas,pinhole,court,person,cameras,error,world}=require('./validate-video-occlusion.cjs');
const {detectTables,detectTable,tableFromMask}=require('../dist/assets/video-detection.js');
const A=require('../dist/assets/video-autocal.js');
const G=require('../dist/assets/video-geometry.js');
const rails=require('../dist/assets/video-table-lines.js');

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

test('low spectator views verify the shallow painted lines against the elevated net',()=>{
  for(const [eye,focal] of [[[-4,4,1.3],600],[[-4,4,1.6],480]]) {
    const project=pinhole(eye,focal),truth=world.map(project);
    const image=canvas(court(project,[39,105,153]));
    const votes=[141,142,143].map((seed,i)=>{
      const frame=image.frame(seed);
      const {measurement}=A.observeTables(frame,detectTables(frame),i*.12,640,360);
      return measurement;
    });
    const camera=A.select(votes,640,360);
    assert.ok(camera.ok,camera.reason);
    assert.ok(error(camera.corners,truth,false)<4,JSON.stringify(camera.corners));
    assert.ok(camera.support<=votes.length,'alternative fits must not duplicate exposure votes');
  }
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

// Symmetric crops preserve the principal point. Neither detector sees any
// of the removed pixels, even when combined with a low-resolution mask.
function crop(view,left,top,seed=1) {
  const [,eye,focal,paint]=cameras.find(v=>v[0]===view),project=pinhole(eye,focal);
  const raw=canvas(court(project,paint)).frame(seed);
  const width=raw.width-2*left,height=raw.height-2*top;
  const data=new Uint8ClampedArray(width*height*4);
  for(let y=0;y<height;y++) {
    const start=4*((y+top)*raw.width+left);
    data.set(raw.data.subarray(start,start+4*width),4*y*width);
  }
  const truth=world.map(project).map(([x,y])=>[x-left,y-top]);
  return {frame:{width,height,data},truth};
}

test('four visible rail fragments localize off-screen corners at different camera angles',()=>{
  for(const [view,left,top] of [['end',196,0],['oblique',0,68],['side',118,0],['low',120,0]]) {
    const {frame,truth}=crop(view,left,top),{width,height}=frame;
    const mask=visibleMask(frame);
    for(const proposal of [detectTable(frame),tableFromMask(frame,mask),detectTable(frame,mask)]) {
      assert.ok(proposal?.cropped && proposal.perimeter,view);
      assert.ok(error(proposal.corners,truth,false)<4,view);
    }
    const rows=[1,2,3].map((seed,i)=>{
      const {frame}=crop(view,left,top,seed);
      return A.observeTables(frame,detectTables(frame,visibleMask(frame)),i/10,2*width,2*height).measurement;
    });
    const fit=A.select(rows,2*width,2*height);
    assert.ok(fit.ok,view+' '+fit.reason);
    const q=world.map(p=>G.project(fit.cal,p).map(x=>x/2));
    assert.ok(error(q,truth,true)<4,view);
  }
});

test('a tracked crop preserves off-screen corners but cannot independently calibrate a camera',()=>{
  const {frame}=crop('end',196,0),{width,height}=frame;
  const proposal=detectTable(frame),ref=rails.reference(frame,proposal);
  const tracked=rails.follow(frame,ref);
  assert.ok(tracked?.inherited && tracked.cropped);
  const first=A.observe(frame,proposal,0,width,height),second=A.observe(frame,tracked,.1,width,height);
  assert.equal(A.select([first,second],width,height).ok,false);
  assert.equal(A.observe(frame,{...proposal,cropped:false},0,width,height),null);
  const weak=[0,.1].map(t=>({...first,t,netEvidence:[.12,.11],bandEvidence:[0,0]}));
  assert.equal(A.select(weak,width,height).reason,'ambiguous-baseline');
});

test('a whole missing rail or an excessively short fragment cannot be replaced by the frame border',()=>{
  for(const [view,left,top] of [['side',160,0],['end',0,98],['end',228,0]]) {
    const {frame,truth}=crop(view,left,top);
    assert.equal(rails.supportedCrop(truth,frame.width,frame.height),false);
    const tables=detectTables(frame,visibleMask(frame));
    assert.ok(tables.every(p=>!p.cropped));
    const rows=[0,.1].map(t=>A.observeTables(frame,tables,t,frame.width,frame.height).measurement);
    assert.equal(A.select(rows,frame.width,frame.height).ok,false);
  }
});

test('a blue floor with the same peak channel as the paint does not hide a partially occluded table',()=>{
  const [,eye,focal]=cameras.find(v=>v[0]==='oblique'),project=pinhole(eye,focal);
  const truth=world.map(project),image=canvas(court(project,[32,85,142]));
  person(image,truth[2],31,1);
  const frame=image.frame(20),{data}=frame;
  for(let i=0;i<data.length;i+=4) {
    if(data[i]>data[i+1] && data[i+1]>data[i+2])data.set([83,105,142],i);
  }
  const p=detectTable(frame);
  assert.ok(error(p.corners,truth,false)<4);
  const measurement=A.observe(frame,p,0,frame.width,frame.height);
  assert.ok(Math.max(...measurement.netEvidence)>.8);
  const empty=canvas().frame(20);
  assert.equal(A.observe(empty,p,0,frame.width,frame.height),null);
});
