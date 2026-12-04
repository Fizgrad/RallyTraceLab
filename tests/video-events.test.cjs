'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const E=require('../dist/assets/video-events.js');
const G=require('../dist/assets/video-geometry.js');
const P=require('../dist/assets/physics.js');

const width=1920,height=1080;
const cal=G.calibrate([[556,518],[354,636],[1482,658],[1344,536]],width,height);
const impactTime=.31, incoming=[4.3,.2,-2.8], outgoing=[3.95,.30,2.1];
function trajectory(fps,{origin=[.25,.08,P.R],before=incoming,after=outgoing,sized=false}={}) {
  return Array.from({length:Math.round(fps*.62+1)},(_,i)=>{
    // Deliberately straddle the impact between frames and jitter their timing.
    const t=(i+Math.sin(13*i)*.05)/fps, dt=t-impactTime;
    const speed=dt<0?before:after;
    const pos=origin.map((x,k)=>x+dt*speed[k]-(k===2?.5*P.G*dt*dt:0));
    const uv=G.project(cal,pos);
    const o={t,u:uv[0]+.5*Math.sin(34*i),v:uv[1]+.6*Math.cos(51*i+.3),event:'flight'};
    if(sized) {
      const c=cal.camera;
      const z=c.translation[2]+c.axes.reduce((s,a,k)=>s+a[2]*pos[k],0);
      // Angular diameter, with the area-equivalent off-axis correction.
      const range=Math.hypot(...pos.map((x,k)=>x-c.center[k]));
      o.diameterPx=2*P.R*c.focalPx/z*Math.sqrt(range/z);
      o.diameterKind='area';o.diameterSigmaPx=.5;
    }
    return o;
  });
}

test('automatic table contacts split a VFR track into two flights at common video rates',()=>{
  for(const fps of [24,30,60,120]) {
    const points=trajectory(fps);
    const result=E.analyze(points,cal);
    assert.equal(result.events.length,1,'contact count at '+fps);
    const [contact]=result.events;
    assert.equal(contact.event,'bounce');
    assert.ok(contact.inferred);
    assert.ok(Math.abs(contact.t-impactTime)<=1/fps);
    assert.equal(result.groups.length,2,'segment count at '+fps);
    assert.equal(result.groups[0].at(-1),contact);
    assert.equal(result.groups[1][0],contact);
    assert.ok(points.every(p=>p.event==='flight' && !p.inferred));
  }
});

test('a smooth apex stays within a single free flight',()=>{
  const result=E.analyze(trajectory(60,{after:incoming}),cal);
  assert.deepEqual(result.events,[]);
  assert.equal(result.groups.length,1);
});

test('a sudden direction reversal behind the table is a candidate racket contact',()=>{
  const result=E.analyze(trajectory(60,{origin:[1.75,.1,.45],before:[5,.1,.6],after:[-5,0,.9]}),cal);
  assert.deepEqual(result.events.map(p=>p.event),['hit']);
  assert.ok(result.events[0].inferred);
});

test('an airborne turn or a missing table calibration cannot anchor a table bounce',()=>{
  const airborne=trajectory(60,{origin:[.25,.08,.40],sized:true});
  assert.ok(E.analyze(airborne,cal).events.every(p=>p.event!=='bounce'));
  assert.ok(E.analyze(trajectory(60),null,{width,height}).events.every(p=>p.event!=='bounce'));
});

test('outlier rejection bridges isolated false positives but separates occlusions and track jumps',()=>{
  const smooth=trajectory(120,{after:incoming});
  const falsePoint={...smooth[14],u:smooth[14].u+95,v:smooth[14].v-48};
  const points=smooth.map((p,i)=>i===14?falsePoint:p);
  const filtered=E.analyze(points,cal);
  assert.deepEqual(filtered.excluded,[falsePoint]);
  assert.equal(filtered.groups.length,1);
  assert.equal(filtered.events.length,0);
  const gap=E.analyze(smooth.filter(p=>p.t<.18 || p.t>.37),cal);
  assert.equal(gap.groups.length,2);
  assert.ok(gap.groups.every(g=>g.at(-1).t<.18 || g[0].t>.37));
  assert.deepEqual(gap.events,[]);
  const jump=E.analyze(smooth.map(p=>p.t<.3?p:{...p,u:p.u+150}),cal);
  assert.equal(jump.groups.length,2);
  assert.deepEqual(jump.events,[]);
});

test('manual event, explicit flight correction, duplicate timestamps and isolated landing are preserved',()=>{
  const obs=trajectory(60), i=obs.findIndex(p=>p.t>=impactTime);
  const moved=E.analyze(obs.map(p=>({...p,manual:true})),cal);
  assert.deepEqual(moved.events.map(p=>p.event),['bounce']);
  const manual={...obs[i],event:'hit',manual:true};
  const corrected=E.analyze([...obs,manual],cal);
  assert.deepEqual(corrected.events,[manual]);
  assert.deepEqual(E.analyze([manual],cal).events,[manual]);
  const veto={...obs[i],event:'flight',manual:true,eventOverride:true};
  assert.deepEqual(E.analyze([...obs,veto],cal).events,[]);
});
