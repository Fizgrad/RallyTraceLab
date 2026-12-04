'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {inRange,inBox,nearest,limitShift,timeBounds,defaultScope,pathLinks}=require('../dist/assets/video-point-editor.js');

const points=[
  {t:.015,u:16,v:9},
  {t:.042,u:26,v:13},
  {t:.089,u:30,v:13},
  {t:.143,u:29,v:24,excluded:true},
  {t:.201,u:26,v:13}
];

test('time and rectangular selections include their boundaries and excluded points',()=>{
  assert.deepEqual(inRange(points,.042,.143),[.042,.089,.143]);
  assert.deepEqual(inRange(points,.05,.075),[]);
  const top={u:26,v:13},bottom={u:29,v:24};
  assert.deepEqual(inBox(points,top,bottom),[.042,.143,.201]);
  assert.deepEqual(inBox(points,bottom,top),inBox(points,top,bottom));
  assert.deepEqual(inBox(points,top,top),[.042,.201]);
});

test('hit testing uses display pixels and selects the nearest frame when tracks cross',()=>{
  assert.equal(nearest(points,{u:26,v:13},.3,.3,6,.19).t,.201);
  assert.equal(nearest(points,{u:26,v:13},.3,.3,6,.03).t,.042);
  assert.equal(nearest(points,{u:8,v:9},.5,.7,4,.01).t,.015);
  assert.equal(nearest(points,{u:8,v:9},.5,.7,3,.01),null);
});

test('a rigid shift in source pixels clamps all selected centres as one group',()=>{
  const sel=new Set([.042,.089,.143]);
  assert.deepEqual(limitShift(points,sel,-53,21,40,35),[-26,10]);
  assert.deepEqual(limitShift(points,sel,12,-45,40,35),[9,-13]);
  assert.deepEqual(limitShift(points,sel,.75,-.25,40,35),[.75,-.25]);
  assert.deepEqual(limitShift(points,new Set(),3,8,40,35),[0,0]);
  assert.deepEqual(points.map(p=>[p.u,p.v]),[[16,9],[26,13],[30,13],[29,24],[26,13]]);
});

test('a dense shot opens on a time window and inclusive binary bounds keep only visible points',()=>{
  const long=Array.from({length:2100},(_,i)=>({t:i/60,u:i%1920,v:42}));
  assert.equal(defaultScope(long),'near');
  assert.equal(defaultScope(long.slice(0,48)),'all');
  assert.equal(defaultScope(long.slice(0,130).map(p=>({...p,t:p.t/3}))),'all');
  const bounds=timeBounds(long,4.5,5.5);
  const visible=long.slice(...bounds);
  assert.deepEqual([visible[0].t,visible.at(-1).t,visible.length],[4.5,5.5,61]);
  assert.deepEqual(timeBounds(long,100,110),[long.length,long.length]);
});

test('paths restrict connections to analysis groups even for spatially close strokes',()=>{
  const p=[0,.01,.02,.03].map((t,i)=>({t,u:i,v:1}));
  const allowed=pathLinks(p,[[p[0],p[1]],[p[2],p[3]]],100,50);
  assert.equal(allowed.get(p[1].t),p[0]);
  assert.equal(allowed.get(p[3].t),p[2]);
  assert.equal(allowed.has(p[2].t),false);
  assert.equal(pathLinks(p,[],100,50).size,0);
  const near=pathLinks([...p,{t:.04,u:42,v:1},{t:.20,u:43,v:1}],null,100,50);
  assert.deepEqual([...near.keys()],[.01,.02,.03]);
});
