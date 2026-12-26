'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const A=require('../dist/assets/video-autocal.js');
const G=require('../dist/assets/video-geometry.js');
const R=require('../dist/assets/video-table-lines.js');
const {cameras,world,pinhole,canvas,court,person,width,height,error,threshold}=require('./validate-video-occlusion.cjs');

function passage(camera=0,empty=false) {
  const [,eye,focal,paint]=cameras[camera],project=pinhole(eye,focal);
  const truth=world.map(project),background=court(project,paint,empty);
  const rows=[0,1,2,3,0].map((j,i)=>{
    const image=canvas(background);
    person(image,truth[j],60,j%2?-1:1);
    return {frame:image.frame(400+i),t:i*.10};
  });
  return {truth,rows};
}

test('recover painted edges across moving people without counting the composite as an exposure',()=>{
  const {truth,rows}=passage();
  const recovery=A.recoverOccluded(rows,width,height);
  assert.ok(recovery);
  const measured=recovery.rows.map(row=>row.measurement);
  assert.deepEqual(measured.map(m=>m.t).sort(),rows.map(s=>s.t));
  assert.ok(measured.every(m=>m.recovered && !m.inherited && m.lines.filter(Boolean).length>=2));
  for(let i=0;i<4;i++)assert.ok(measured.filter(m=>m.lines[i]).length>=2);
  const fit=A.select(measured,width,height);
  assert.ok(fit.ok && error(world.map(v=>G.project(fit.cal,v)),truth,true)<threshold);
  assert.ok(A.supportsCamera(rows[2].frame,fit.corners,width,height));
  assert.ok(!A.supportsCamera(passage(2).rows[2].frame,fit.corners,width,height));
});

test('do not reuse an earlier camera across cuts, timestamp duplicates, gaps or larger tables',()=>{
  const {rows}=passage(),other=passage(2);
  assert.equal(A.recoverOccluded([...rows.slice(0,4),other.rows[4]],width,height),null);
  assert.equal(A.recoverOccluded(rows.map(s=>({...s,t:.1})),width,height),null);
  assert.equal(A.recoverOccluded([...rows.slice(0,4),{...rows[4],t:1.3}],width,height),null);
  const previous={corners:[[0,0],[195,0],[195,345],[0,345]]};
  assert.equal(A.recoverOccluded([...rows.slice(0,4),{...rows[4],previous}],width,height),null);
  assert.equal(A.recoverOccluded(passage(0,true).rows,width,height),null);
});

test('temporal colour samples and segmentation votes preserve only majority evidence',()=>{
  const samples=[[172,40,30,0],[20,70,110,1],[20,70,110,1]].map(([r,g,b,m])=>({
    frame:{width:1,height:1,data:new Uint8ClampedArray([r,g,b,255])},
    mask:{width:2,height:1,data:new Uint8Array([m,1-m])}
  }));
  const {frame,mask}=R.temporalSurface(samples);
  assert.deepEqual([...frame.data],[20,70,110,255]);
  assert.deepEqual([...mask.data],[1,0]);
  samples[1].mask=null;
  assert.equal(R.temporalSurface(samples).mask,null);
});

test('long tracks preserve direct camera observations and ignore drift from inherited corners',()=>{
  const {truth}=passage(),shifted=truth.map(([x,y])=>[x+6,y]);
  const rows=Array.from({length:81},(_,t)=>{
    const inherited=t!==3 && t!==79;
    return {t,inherited,confidence:.95,perimeter:true,corners:inherited?shifted:truth,netEvidence:[1,0]};
  });
  const selected=A.sampleForFit(rows);
  assert.equal(selected.length,9);
  assert.deepEqual(selected.filter(p=>!p.inherited).map(p=>p.t),[3,79]);
  const fit=A.select(selected,width,height);
  assert.ok(fit.ok && error(fit.corners,truth,true)<.1);
});
