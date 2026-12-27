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

test('a fast return inside the verification window does not erase a measured table turn',()=>{
  const impact={t:1,p:[.8,.1,P.R],v:[6,0,-1.7],w:[0,0,0]};
  const rebound=P.tableRebound(impact,[0,0,1],P.defaults);
  const points=[];
  for(let frame=-4;frame<=12;frame++) {
    let state=frame<0?impact:rebound;
    for(let j=0;j<Math.abs(frame);j++) {
      if(frame>0 && j===9) state={...state,v:[-7,.4,1]};
      state=P.advance(state,Math.sign(frame)/120,P.defaults.air);
    }
    const [u,v]=G.project(cal,state.p);
    points.push({u,v,t:state.t});
  }
  const result=E.analyze(points,cal,{width,height});
  const bounces=result.events.filter(e=>e.event==='bounce');
  assert.equal(bounces.length,1);
  assert.equal(bounces[0].t,impact.t);
  const veto=points.map(o=>o.t===impact.t?{...o,event:'flight',eventOverride:true}:o);
  assert.ok(!E.analyze(veto,cal,{width,height}).events.some(e=>e.event==='bounce'));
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

test('an unobserved change of velocity leaves a gap while smooth curvature keeps one interval',()=>{
  const times=[.934,.968,1.001,1.101,1.135,1.168,1.201];
  const pixels=[[687,258],[686,258],[685,262],[689,261],[695,247],[700,236],[706,227]];
  const result=E.analyze(times.map((t,i)=>({t,u:pixels[i][0],v:pixels[i][1]})),null,{width:1280});
  assert.deepEqual(result.groups.map(g=>[g[0].t,g.at(-1).t]),[[.934,1.001],[1.101,1.201]]);
  assert.deepEqual(result.events,[]);
  const smooth=times.map(t=>({t,u:600+150*(t-1),v:250+700*(t-1.04)**2}));
  assert.equal(E.analyze(smooth,null,{width:1280}).groups.length,1);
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

test('repeated video exposures supply one geometric observation per pose and preserve edited repeats',()=>{
  const independent=trajectory(30,{sized:true});
  const screen=independent.flatMap((p,i)=>{
    const time=i/30;
    return [{...p,t:time},{...p,t:time+1/60,duplicateExposure:true}];
  });
  const result=E.analyze(screen,cal,{width,height});
  assert.deepEqual(result.events.map(p=>p.event),['bounce']);
  assert.ok(result.groups.flat().every(p=>!p.duplicateExposure));
  assert.equal(new Set(result.groups.flat().map(p=>p.t)).size,independent.length);
  const manual={...screen[5],manual:true,event:'hit'};
  const corrected=E.analyze(screen.map((p,i)=>i===5?manual:p),cal,{width,height});
  assert.ok(corrected.events.includes(manual));
});

test('a captured track can advance unevenly along its tangent while a transverse tracking jump still splits runs',()=>{
  const source=Array.from({length:26},(_,i)=>{
    const capture=i/30+[0,1/120,-1/120][i%3];
    return {t:i/30,u:320+720*capture,v:200+70*capture,event:'flight'};
  });
  const screen=points=>points.flatMap(p=>[p,{...p,t:p.t+1/60,duplicateExposure:true}]);
  const low=E.analyze(screen(source),null,{width:1280});
  assert.equal(low.groups.length,1);assert.equal(low.excluded.length,0);
  const jump=source.map((p,i)=>i<14?p:{...p,v:p.v+100});
  const changed=E.analyze(screen(jump),null,{width:1280});
  assert.equal(changed.groups.length,2);assert.equal(changed.events.length,0);
});

test('an end-on image turn needs metric corroboration when the capture clock is uneven',()=>{
  const endOn=G.calibrate([[272,842],[1637,861],[1241,515],[678,507]],width,height);
  function recording(contactHeight,sizes) {
    const points=[];
    for(let i=0;i<26;i++) {
      const t=i/30, dt=t+[0,.012,-.012][i%3]-.33;
      const velocity=dt<0 ? [-2.2,.25,-2.15] : [-1.97,.23,1.45];
      const pos=[.06,.16,contactHeight].map((origin,k)=>
        origin+dt*velocity[k]-(k===2?.5*P.G*dt*dt:0));
      const [u,v]=G.project(endOn,pos);
      const o={t,u,v,event:'flight'};
      // The contact frame is blurred. Only its two flanks provide size measurements.
      if(sizes && Math.abs(dt)>.039) {
        const camera=endOn.camera;
        const depth=camera.translation[2]+camera.axes.reduce((sum,axis,k)=>sum+axis[2]*pos[k],0);
        const range=Math.hypot(...pos.map((x,k)=>x-camera.center[k]));
        Object.assign(o,{diameterPx:2*P.R*camera.focalPx/depth*Math.sqrt(range/depth),
          diameterSigmaPx:.9,diameterKind:'area'});
      }
      points.push(o,{...o,t:t+1/60,duplicateExposure:true});
    }
    return E.analyze(points,endOn,{width,height});
  }
  const measured=recording(P.R,true);
  assert.deepEqual(measured.events.map(e=>e.event),['bounce']);
  assert.equal(measured.events[0].diameterPx,undefined);
  assert.equal(measured.groups.length,2);
  const unsized=recording(P.R,false);
  assert.deepEqual(unsized.events,[]);assert.equal(unsized.groups.length,2);
  const airborne=recording(.35,true);
  assert.deepEqual(airborne.events,[]);assert.equal(airborne.groups.length,2);
});

test('uneven screen motion with a supported spatial turn separates two free flights',()=>{
  // Observations from BV1JC4y1y7UL in the previous video regression set.
  const pixels=[
    [1.633,864,158],[1.700,844,163],[1.767,831,174],[1.833,811,193],
    [1.900,772,219],[1.933,748,241],[1.967,723,265],[2.000,711,280],
    [2.033,689,287],[2.067,670,286],[2.100,658,287],[2.133,639,291],
    [2.167,620,299],[2.200,609,304],[2.233,590,317],[2.267,573,331],
    [2.300,563,341],[2.333,546,361],[2.367,529,383],[2.400,520,385],
  ];
  const points=pixels.map(([t,u,v],i)=>({t,u,v,confidence:i>=4 && i<=17?.96:.3,appearance:35}));
  const result=E.analyze(points,null,{width:1280});
  assert.deepEqual(result.groups.map(g=>[g[0].t,g.at(-1).t]),[[1.633,2],[2,2.4]]);
  assert.deepEqual(result.events,[]);

  const smooth=points.map(p=>({...p,v:145+.0015*(p.u-800)**2}));
  assert.equal(E.analyze(smooth,null,{width:1280}).groups.length,1);
  const weak=points.map(p=>({...p,confidence:.2}));
  assert.equal(E.analyze(weak,null,{width:1280}).groups.length,1);
});
