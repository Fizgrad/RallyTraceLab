'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const G = require('../dist/assets/video-geometry.js');

const width=1920,height=1080;
const table=[[-1.37,.7625,0],[-1.37,-.7625,0],[1.37,-.7625,0],[1.37,.7625,0]];
const sub=(a,b)=>a.map((x,i)=>x-b[i]);
const add=(a,b)=>a.map((x,i)=>x+b[i]);
const mul=(a,s)=>a.map(x=>x*s);
const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
const unit=a=>mul(a,1/Math.hypot(...a));
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const near=(a,b,tol)=>assert.ok(Math.abs(a-b)<tol,`${a} differs from ${b} by > ${tol}`);
const dist=(a,b)=>Math.hypot(...sub(a,b));

// Independently construct a perspective camera with a look-at basis. Outline
// size uses the tangent cone of a sphere, not the inverse code under test.
function realCamera(pos=[-3.4,-2.1,2.1],target=[.1,.02,.10],f=1250) {
  const forward=unit(sub(target,pos));
  const right=Math.abs(forward[2])>.99999 ? [0,-1,0] : unit(cross(forward,[0,0,1]));
  const down=cross(forward,right);
  function lens(p){
    const d=sub(p,pos);
    return [dot(right,d),dot(down,d),dot(forward,d)];
  }
  function pixel(p){
    const [x,y,z]=lens(p);
    return [width/2+f*x/z,height/2+f*y/z];
  }
  function sphere(p){
    const [x,y,z]=lens(p), r=.02;
    const den=z*z-r*r;
    const small=f*r/Math.sqrt(den);
    const large=f*r*Math.sqrt(x*x+y*y+den)/den;
    return {u:width/2+f*x*z/den,v:height/2+f*y*z/den,
      diameterPx:2*Math.sqrt(small*large),diameterSigmaPx:.5,diameterKind:'area'};
  }
  const corners=table.map(pixel);
  return {pos,f,corners,pixel,sphere,cal:G.calibrate(corners,width,height)};
}

// A separate midpoint integrator with fixed C_D=0.44 intentionally differs from
// the lab's empirical drag curves and RK4 implementation.
function track(cam,p,v,dt=.0125,n=25) {
  const points=[];
  const acceleration=v=>{
    const a=mul(v,-.5*1.204*Math.PI*.02**2/.0027*.44*Math.hypot(...v));
    a[2]-=9.80665; return a;
  };
  for(let i=0;i<n;i++){
    points.push({t:1+i*dt,p,...cam.sphere(p)});
    for(let k=0;k<8;k++){
      const h=dt/8;
      const mid=add(v,mul(acceleration(v),h/2));
      p=add(p,mul(mid,h)); v=add(v,mul(acceleration(mid),h));
    }
  }
  return points;
}

test('calibration reproduces a known camera, off-plane positions and table coordinates',()=>{
  const cam=realCamera(), {cal}=cam;
  assert.ok(cal.ok && cal.camera);
  near(cal.camera.focalPx,cam.f,.01);
  assert.ok(dist(cal.camera.center,cam.pos)<.0001);
  const top=[-.52,.36,.55], on=[1.02,-.33,0];
  assert.ok(dist(G.project(cal,top),cam.pixel(top))<.001);
  assert.ok(dist(G.tablePoint(cal,cam.pixel(on)),on)<1e-9);
  assert.ok(dist(G.atHeight(cal,cam.pixel(top),top[2]),top)<.0001);
});

test('top-down view retains the metric plane, focal metadata or a net reference can constrain 3D',()=>{
  const cam=realCamera([0,0,4],[0,0,0]);
  assert.equal(cam.cal.camera,null);
  assert.equal(cam.cal.reason,'weak-perspective');
  assert.ok(dist(G.tablePoint(cam.cal,cam.pixel([.9,.23,0])),[.9,.23,0])<1e-10);
  assert.equal(G.project(cam.cal,[0,0,.5]),null);
  const known=G.calibrate(cam.corners,width,height,{focalPx:cam.f});
  assert.ok(dist(known.camera.center,cam.pos)<1e-9);
  // A net directly beneath the optical centre has no off-plane parallax.
  assert.equal(G.calibrate(cam.corners,width,height,{netTop:cam.pixel([0,0,.1525])}).camera,null);
  const offset=realCamera([1.15,-.75,2.4],[1.15,-.75,0]);
  const extra=G.calibrate(offset.corners,width,height,{netTop:offset.pixel([0,0,.1525])});
  assert.ok(extra.camera);
  near(extra.camera.focalPx,offset.f,.01);
});

test('invalid quadrilateral, inconsistent net and mirrored ordering are rejected for 3D',()=>{
  const {corners}=realCamera();
  assert.equal(G.calibrate([corners[0],corners[2],corners[1],corners[3]],width,height).ok,false);
  assert.equal(G.calibrate(corners,width,height,{netTop:[40,30],focalPx:1250}).camera,null);
  assert.equal(G.calibrate([...corners].reverse(),width,height).camera,null);
});

test('40 mm outline gives metric range on and off axis, ranges scale along a ray',()=>{
  const cam=realCamera();
  for(const p of [[0,.2,.45],[1.5,1.8,.15],[-1.2,.46,.8]]) {
    const farther=add(cam.pos,mul(sub(p,cam.pos),1.6));
    const a=G.sizePosition(cam.cal,cam.sphere(p)),b=G.sizePosition(cam.cal,cam.sphere(farther));
    assert.ok(a.ok && b.ok);
    near(a.range,dist(cam.pos,p),.00002);
    near(b.range/a.range,1.6,.00002);
    assert.ok(dist(a.p,p)<.00002 && a.rangeMin<a.range && a.rangeMax>a.range);
    const coarse=G.sizePosition(cam.cal,{...cam.sphere(p),diameterSigmaPx:1});
    assert.ok(coarse.sigmaRange>a.sigmaRange);
  }
});

test('unreliable outlines do not produce depth',()=>{
  const cam=realCamera(),o=cam.sphere([0,0,.25]);
  for(const change of [{diameterPx:3},{diameterSigmaPx:10},{diameterReliable:false},{blurred:true}])
    assert.equal(G.sizePosition(cam.cal,{...o,...change}).reason,'diameter');
  assert.equal(G.sizePosition({plane:{}},o).reason,'camera');
});

test('reconstructs independent drag flight and tolerates a gross ball-centre outlier',()=>{
  const cam=realCamera(), obs=track(cam,[-1,-.25,.34],[7,1.4,1.15]);
  const dirty=obs.map((o,i)=>({...o,u:o.u+(i===9?45:.35*Math.sin(i)),v:o.v+.2*Math.cos(i)}));
  const fit=G.fitFlight(cam.cal,dirty);
  assert.ok(fit.ok,JSON.stringify(fit));
  assert.equal(fit.spin,null);
  assert.equal(fit.inliers,obs.length-1);
  assert.equal(fit.sizeInliers,obs.length);
  assert.ok(dist(fit.samples[0].p,obs[0].p)<.07);
  assert.ok(dist(fit.samples.at(-1).p,obs.at(-1).p)<.07);
  assert.ok(fit.rmsPx<1.5);
});

test('an unresolved short centre-only clip has no 3D solution; diameters restore scale',()=>{
  const cam=realCamera(), short=track(cam,[-.6,-.1,.5],[5,.7,.8],.012,7);
  const pixels=short.map(({t,u,v})=>({t,u,v}));
  assert.equal(G.fitFlight(cam.cal,pixels).reason,'short-track');
  const sized=G.fitFlight(cam.cal,short);
  assert.ok(sized.ok,JSON.stringify(sized));
  assert.ok(dist(sized.samples[0].p,short[0].p)<.05);
});

test('table contact at departure or arrival constrains a centre-only track',()=>{
  const cam=realCamera(),obs=track(cam,[-.9,-.32,.02],[6.2,1.2,2.2],.01,22);
  const strip=obs.map(({t,u,v})=>({t,u,v})); strip[0].bounce=true;
  let fit=G.fitFlight(cam.cal,strip);
  assert.ok(fit.ok,JSON.stringify(fit));
  near(fit.samples[0].p[2],.02,1e-10);
  assert.ok(dist(fit.samples.at(-1).p,obs.at(-1).p)<.1);
  // Integrate backwards from a real terminal contact independently.
  const reversed=track(cam,[.65,-.15,.02],[4.2,.5,-2.6],-.01,22).reverse();
  const landing=reversed.map(({t,u,v})=>({t,u,v})); landing.at(-1).bounce=true;
  fit=G.fitFlight(cam.cal,landing);
  assert.ok(fit.ok,JSON.stringify(fit));
  near(fit.samples.at(-1).p[2],.02,1e-10);
  assert.ok(fit.samples[0].t<fit.samples.at(-1).t);
  assert.ok(dist(fit.samples[0].p,reversed[0].p)<.1);
});

test('a telephoto camera beyond 35 metres can reconstruct a flight over the table',()=>{
  const cam=realCamera([-38.2,-1.3,12.2],[0,0,0],6400);
  const cal=G.calibrate(cam.corners,width,height,{focalPx:cam.f});
  const path=track(cam,[-1.15,-.2,.02],[5,.6,2.2],.01,55);
  const landing=path.findIndex((s,i)=>i>0 && s.p[2]<=.02);
  const a=path[landing-1],b=path[landing];
  const frac=(.02-a.p[2])/(b.p[2]-a.p[2]);
  const p=add(a.p,mul(sub(b.p,a.p),frac)),t=a.t+(b.t-a.t)*frac;
  path.splice(landing,path.length-landing,{t,p,...cam.sphere(p)});
  const points=path.map(({t,u,v})=>({t,u,v,manual:true}));
  points[0].bounce=points.at(-1).bounce=true;
  const noSpin=G.fitFlight(cal,points);
  const [physical]=G.fitPhysicalGroups(cal,[points]);
  for(const fit of [noSpin,physical]) {
    assert.ok(fit.ok,fit.reason);
    near(fit.samples[0].p[2],.02,1e-7);
    assert.ok(dist(fit.samples.at(-1).p,path.at(-1).p)<.14);
  }
});

test('bad event segmentation, missing time, incompatible diameter or out-of-table anchor',()=>{
  const cam=realCamera(),obs=track(cam,[-.9,-.32,.02],[6.2,1.2,2.2],.01,22);
  assert.equal(G.fitFlight(cam.cal,obs.map((o,i)=>({...o,bounce:i===10}))).reason,'split-flight');
  assert.equal(G.fitFlight(cam.cal,[...obs.slice(0,4),obs[1]]).reason,'observations');
  const absurd=obs.map(o=>({...o,diameterPx:2.4*o.diameterPx,diameterSigmaPx:.5}));
  absurd[0].bounce=true;
  assert.equal(G.fitFlight(cam.cal,absurd).ok,false);
  const off=track(cam,[-2,.2,.02],[6,.5,2]); off[0].bounce=true;
  assert.equal(G.fitFlight(cam.cal,off).reason,'bounce-anchor');
});

test('a long curved centre-only flight recovers metric scale without a diameter',()=>{
  const cam=realCamera(), obs=track(cam,[-1.05,-.31,.38],[4.9,1.15,2.6],.0125,38);
  const pixels=obs.map(({u,v,t},i)=>({t,u:u+.2*Math.sin(i),v:v+.3*Math.cos(i)}));
  const fit=G.fitFlight(cam.cal,pixels);
  assert.ok(fit.ok,JSON.stringify(fit));
  assert.equal(fit.sizeCount,0);
  assert.ok(dist(fit.samples[0].p,obs[0].p)<.16);
  assert.ok(dist(fit.samples.at(-1).p,obs.at(-1).p)<.16);
});

test('top-down vertical flight with coincident rays is unobservable from centres alone',()=>{
  const cam=realCamera([0,0,4],[0,0,0]);
  const cal=G.calibrate(cam.corners,width,height,{focalPx:cam.f});
  const obs=track(cam,[0,0,.1],[0,0,3],.02,21);
  assert.equal(G.fitFlight(cal,obs.map(({t,u,v})=>({t,u,v}))).reason,'weak-depth');
  const fit=G.fitFlight(cal,obs);
  assert.ok(fit.ok,JSON.stringify(fit));
  assert.ok(dist(fit.samples.at(-1).p,obs.at(-1).p)<.08);
});

test('noisy side-view calibration refits pose in pixel space',()=>{
  const cam=realCamera([.28,-4.08,.95],[-.08,0,.15],1420);
  const noise=[[1.5,-1],[-2,1],[1.3,-1.7],[-.5,2.3]];
  const clicks=cam.corners.map((uv,i)=>add(uv,noise[i]));
  const cal=G.calibrate(clicks,width,height);
  assert.ok(cal.camera);
  assert.ok(cal.camera.rmsPx<3 && cal.camera.focalRelativeSigma<.12);
  assert.ok(dist(G.project(cal,[.7,.17,.23]),cam.pixel([.7,.17,.23]))<5);
});

test('ray-depth preview interpolates compatible ball outlines in a short, strictly unresolved flight',()=>{
  const cam=realCamera();
  const truth=track(cam,[-.8,-.1,.45],[3.4,.5,1.1],.015,8);
  const obs=truth.map((o,i)=>i===1 || i===6 ? o : {t:o.t,u:o.u,v:o.v});
  const approximate=G.estimateFlight(cam.cal,obs);
  assert.equal(approximate.model,'ray-depth-estimate');
  assert.equal(approximate.depthSource,'optical');
  assert.equal(approximate.opticalAnchors,2);
  assert.equal(approximate.heldDepthSamples,2);
  assert.equal(approximate.samples.length,obs.length);
  assert.ok(dist(approximate.samples[4].p,truth[4].p)<.035);
  approximate.samples.forEach(({t,p,v},i)=>{
    near(t,obs[i].t,1e-10);
    assert.ok(dist(G.project(cam.cal,p),[obs[i].u,obs[i].v])<1e-6);
    assert.equal(v,undefined);
  });
});

test('a centre-only preview exposes its table-centre depth assumption without claiming a strict fit',()=>{
  const cam=realCamera(), obs=track(cam,[-.8,-.1,.4],[4,.3,1],.015,4)
    .map(({t,u,v})=>({t,u,v}));
  assert.equal(G.fitFlight(cam.cal,obs).ok,false);
  const a=G.estimateFlight(cam.cal,obs);
  assert.equal(a.depthSource,'table-reference');
  assert.equal(a.assumedDepth,true);
  for(const [i,{p}] of a.samples.entries()) assert.ok(dist(G.project(cam.cal,p),[obs[i].u,obs[i].v])<1e-7);
  assert.equal(a.spin,null);
  assert.equal(G.estimateFlight({plane:cam.cal.plane},obs).ok,false);
});

test('a probable bounce uses the finite table face and retains its inferred flag',()=>{
  const cam=realCamera(),arr=track(cam,[-.7,-.1,.02],[4,.4,2],.015,6);
  const obs=arr.map(({u,v,t})=>({u,v,t}));
  Object.assign(obs[0],{event:'bounce',inferred:true});
  const run=G.estimateFlight(cam.cal,obs);
  assert.equal(run.depthSource,'contact');
  assert.equal(run.inferredContacts,1);
  near(run.samples[0].p[2],.02,1e-7);
  const outside=cam.pixel([-3,.4,.02]);
  const bad=G.estimateFlight(cam.cal,[{...obs[0],u:outside[0],v:outside[1]},...obs.slice(1)]);
  assert.equal(bad.contactAnchors,0);
  assert.equal(bad.rejectedContacts,1);
  assert.equal(bad.depthSource,'table-reference');
  const measured=arr.map((o,i)=>i===0?{...o,event:'bounce'}:obs[i]);
  const shared=G.estimateFlight(cam.cal,measured);
  assert.equal(shared.availableOpticalAnchors,1);
  assert.equal(shared.opticalAnchors,0);
  assert.equal(shared.depthSource,'contact');
});

test('estimation preserves event boundaries, measured timestamps and duplicate exposure handling',()=>{
  const cam=realCamera(), obs=track(cam,[-.8,-.1,.4],[3,.4,1],.015,7);
  for(const change of [{event:'hit'},{event:'bounce'},{excluded:true}]) {
    const dirty=obs.map((o,i)=>i===3?{...o,...change}:o);
    assert.equal(G.estimateFlight(cam.cal,dirty).reason,'split-flight');
  }
  const gap=obs.map((o,i)=>({...o,t:o.t+(i>2?.7:0)}));
  assert.equal(G.estimateFlight(cam.cal,gap).reason,'split-flight');
  const times=obs.map(o=>o.t);
  const duplicated=[...obs.slice(0,2),{...obs[1],t:obs[1].t+.005,duplicateExposure:true},...obs.slice(2)];
  assert.deepEqual(G.estimateFlight(cam.cal,duplicated).samples.map(s=>s.t),times);
  assert.equal(G.estimateFlight(cam.cal,[]).reason,'short-track');
});

test('one spurious ball diameter does not dominate six mutually compatible depth anchors',()=>{
  const cam=realCamera(), obs=track(cam,[-.8,-.1,.45],[3,.4,1],.015,7);
  const corrupt=obs.map((o,i)=>i===3?{...o,diameterPx:o.diameterPx*1.8}:o);
  const est=G.estimateFlight(cam.cal,corrupt);
  assert.equal(est.opticalAnchors,7);
  assert.ok(dist(est.samples[3].p,obs[3].p)<.10);
});

test('a common observed turn has one depth bracketed by actual silhouettes on its two arms',()=>{
  const cam=realCamera(), source=track(cam,[-.88,-.1,.6],[5.6,.4,1.1],.02,9);
  const obs=source.map((o,i)=>i===1 || i===7 ? o : {t:o.t,u:o.u,v:o.v});
  const groups=[obs.slice(0,5),obs.slice(4)];
  const raw=groups.map(g=>G.estimateFlight(cam.cal,g));
  assert.ok(dist(raw[0].samples.at(-1).p,raw[1].samples[0].p)>.1);
  const aligned=G.alignFlightEstimates(cam.cal,groups,[],raw);
  assert.deepEqual(aligned[0].samples.at(-1).p,aligned[1].samples[0].p);
  assert.equal(aligned[0].sharedDepthAnchors[0].source,'bracketed');
  assert.deepEqual(aligned[0].samples[1].p,raw[0].samples[1].p);
  assert.deepEqual(aligned[1].samples[3].p,raw[1].samples[3].p);
  for(const [i,a] of aligned.entries()) {
    for(const [j,s] of a.samples.entries()) {
      const o=groups[i][j];
      assert.ok(dist(G.project(cam.cal,s.p),[o.u,o.v])<1e-6);
    }
  }
  assert.ok(dist(aligned[0].samples.at(-1).p,source[4].p)<.04);
});

test('shared-depth alignment preserves real time gaps and distinct observations',()=>{
  const cam=realCamera(),obs=track(cam,[-.7,-.1,.5],[4,.4,.8],.02,9);
  for(const groups of [[obs.slice(0,4),obs.slice(5)],
    [obs.slice(0,5),[{...obs[4],u:obs[4].u+12},...obs.slice(5)]]]) {
    const a=groups.map(g=>G.estimateFlight(cam.cal,g));
    assert.deepEqual(G.alignFlightEstimates(cam.cal,groups,[],a),a);
  }
});

test('an estimate joins a compatible strict endpoint without modifying the physical flight',()=>{
  const cam=realCamera(),source=track(cam,[-.8,-.1,.5],[4,.7,.8],.02,9);
  const obs=source.map(({t,u,v})=>({t,u,v})),groups=[obs.slice(0,5),obs.slice(4)];
  const fit={model:'gravity-drag-no-spin',samples:source.slice(0,5).map(({t,p})=>({t,p}))};
  const original=JSON.stringify(fit),approx=G.estimateFlight(cam.cal,groups[1]);
  const [joined]=G.alignFlightEstimates(cam.cal,groups,[fit],[approx]);
  assert.equal(joined.sharedDepthAnchors[0].source,'strict');
  assert.deepEqual(joined.samples[0].p,fit.samples.at(-1).p);
  assert.equal(JSON.stringify(fit),original);
  const bad={...fit,samples:fit.samples.map(s=>({...s,p:add(s.p,[0,1,0])}))};
  assert.deepEqual(G.alignFlightEstimates(cam.cal,groups,[bad],[approx]),[approx]);
});

const P=require('../dist/assets/physics.js');

// Truth is generated forward from prescribed launch states. The inverse solver
// receives only camera measurements at the retained exposure times.
function spinningFlight(cam,state,n=33,dt=.01) {
  const truth=[];
  let s=state;
  for(let i=0;i<n;i++) {
    const t=state.t+i*dt;
    while(s.t<t-1e-10)s=P.advance(s,Math.min(.0005,t-s.t),P.defaults.air);
    truth.push({t,p:s.p,uv:cam.pixel(s.p),silhouette:cam.sphere(s.p)});
  }
  return truth;
}

function checkSinglePhysicalFlight(fit) {
  assert.ok(fit.ok,JSON.stringify({reason:fit.reason}));
  assert.equal(fit.model,'gravity-drag-magnus');
  let state=fit.samples[0];
  for(const sample of fit.samples.slice(1)) {
    while(state.t<sample.t-1e-10)state=P.advance(state,Math.min(.001,sample.t-state.t),P.defaults.air);
    assert.ok(dist(state.p,sample.p)<.0003,'a continuous fit must replay directly by integrating its initial state');
    assert.ok(dist(state.v,sample.v)<.004);
    assert.deepEqual(sample.w,fit.samples[0].w);
  }
}

test('spin search integrates a single free flight past erroneous observations and predicts withheld centres',()=>{
  const cam=realCamera(),state={p:[-.95,-.12,.62],v:[7.2,0,1.7],t:.18,w:[0,35*2*Math.PI,22*2*Math.PI]};
  const truth=spinningFlight(cam,state),input=[],held=[];
  for(const [i,s] of truth.entries()) {
    if(i%4===2){held.push(s);continue;}
    const o={t:s.t,u:s.uv[0]+.2*Math.sin(i),v:s.uv[1]+.2*Math.cos(i),confidence:.97};
    if(i%4===0) Object.assign(o,{diameterPx:s.silhouette.diameterPx,diameterSigmaPx:.5,manual:true});
    if(i===9 || i===13) {o.u+=31;o.v-=18;o.confidence=.15;}
    input.push(o);
  }
  const [fit]=G.fitPhysicalGroups(cam.cal,[input]);
  checkSinglePhysicalFlight(fit);
  const search=fit.spinSearch;
  assert.ok(search.candidates.some(c=>c.topRps===0&&c.sideRps===0));
  assert.ok(search.candidates.length>2);
  const zero=search.candidates.find(c=>c.topRps===0&&c.sideRps===0);
  let start=zero.initial;
  const selected=[],control=[];
  for(const target of held){
    while(start.t<target.t-1e-10)start=P.advance(start,Math.min(.001,target.t-start.t),P.defaults.air);
    selected.push(dist(cam.pixel(P.atTime(fit.samples,target.t).p),target.uv));
    control.push(dist(cam.pixel(start.p),target.uv));
  }
  const rms=a=>Math.sqrt(a.reduce((s,v)=>s+v*v,0)/a.length);
  assert.ok(rms(selected)<1.5,'withheld centres should agree with physically generated flight');
  assert.ok(rms(selected)<rms(control)*.75,'unknown spin must earn its cost on unused observations');
  assert.ok(Math.abs(search.best.topRps)>1 || Math.abs(search.best.sideRps)>1);
});

test('four nearly collinear observations cannot distinguish a spin magnitude',()=>{
  const cam=realCamera(),source=spinningFlight(cam,{p:[-.4,0,.4],v:[4,.1,1],w:[0,200,0],t:0},4,.008);
  const input=source.map(s=>({t:s.t,u:s.uv[0],v:s.uv[1],confidence:.95}));
  const [fit]=G.fitPhysicalGroups(cam.cal,[input]);
  checkSinglePhysicalFlight(fit);
  assert.equal(fit.accepted,false);
  assert.equal(fit.assumedDepth,true);
  assert.equal(fit.spinSearch.identifiable,false);
});

test('an unstable backward spin trial cannot discard the other fits from a broadcast shot',()=>{
  const cal=G.calibrate([[470,307],[800,313],[809,220],[517,216]],1280,720);
  // A moving shoe near the bottom of the picture gives a poor depth seed.
  // Some reversed launches diverge while profiling the common junction.
  const points=[[4.405,536,585],[4.471,517,578],[4.605,473,576],[4.738,457,595],
    [4.772,446,596],[4.905,388,605]].map(([t,u,v])=>({t,u,v,event:'flight'}));
  const results=G.fitPhysicalGroups(cal,[points.slice(0,4),points.slice(3)]);
  assert.equal(results.length,2);
  for(const r of results) {
    assert.ok(!r.accepted);
    if(r.ok)checkSinglePhysicalFlight(r);
  }
});

test('an unmeasured junction cannot pull a clear broadcast arc away from its observed centres',()=>{
  // Three adjoining runs from BV11TbJznEUj. Both image turns have unknown depth.
  const cal=G.calibrate([[468,307],[801,313],[810,219],[516,215]],1280,720);
  const pixelGroups=[
    [[2669,354,298],[2703,363,285],[2770,391,265]],
    [[2770,391,265],[2803,413,248],[2836,434,234],[2870,453,222],[2903,471,212],
     [2936,490,204],[2970,507,198],[3003,524,192],[3036,540,189],[3070,556,188],
     [3103,571,187],[3137,586,189],[3170,600,192],[3203,614,196],[3237,628,202],
     [3270,642,210],[3303,655,217],[3337,669,218]],
    [[3337,669,218],[3370,678,205],[3404,688,192],[3437,697,181],[3470,707,173],
     [3504,715,166],[3537,724,161],[3570,733,159],[3604,742,158]]
  ];
  const groups=pixelGroups.map(g=>g.map(([ms,u,v])=>({t:ms/1000,u,v,confidence:.95,appearance:26})));
  const [,fit]=G.fitPhysicalGroups(cal,groups);
  checkSinglePhysicalFlight(fit);
  assert.ok(fit.unresolvedJunction && !fit.accepted && !fit.spinSearch.identifiable);
  assert.ok(fit.samples[0].t>groups[1][0].t && fit.samples.at(-1).t<groups[1].at(-1).t);
  for(const o of groups[1].slice(2,-2)) {
    const uv=G.project(cal,P.atTime(fit.samples,o.t).p);
    assert.ok(Math.hypot(uv[0]-o.u,uv[1]-o.v)<3);
  }

  // A weak extra detection can obscure the first turn. It must not determine
  // the depth of the subsequent well-observed arc.
  const joined=groups[0].slice(0,2).concat({t:2.736,u:370,v:291},groups[1])
    .map(o=>o.t<2.803?{...o,confidence:null,appearance:0}:o);
  const [interior]=G.fitPhysicalGroups(cal,[joined,groups[2]]);
  checkSinglePhysicalFlight(interior);
  assert.ok(interior.unresolvedJunction && !interior.accepted && interior.rmsPx<2);
});

for(const [label,top,side] of [['backspin',-35,0],['sidespin',0,40]]) {
  test('a known '+label+' flight curves in the measured direction under the camera projection',()=>{
    const cam=realCamera(),state={p:[-.95,-.12,.62],v:[7.2,0,1.7],w:[0,top*2*Math.PI,side*2*Math.PI],t:0};
    const source=spinningFlight(cam,state),held=source.filter((s,i)=>i%4===2);
    const input=source.filter((s,i)=>i%4!==2).map(s=>({...s.silhouette,t:s.t,manual:true}));
    const [fit]=G.fitPhysicalGroups(cam.cal,[input]);
    checkSinglePhysicalFlight(fit);
    const best=fit.spinSearch.best,c=side?best.sideRps:best.topRps;
    assert.equal(Math.sign(c),Math.sign(side||top));
    const errors=held.map(s=>dist(cam.pixel(P.atTime(fit.samples,s.t).p),s.uv));
    assert.ok(Math.max(...errors)<.5);
  });
}

test('adjoining physical arcs at the same observed bounce share position and allow the velocity impulse',()=>{
  const cam=realCamera();
  const contact={t:1,p:[-.85,.04,P.R],v:[5,.3,-2],w:[0,12*2*Math.PI,0]};
  let pre=contact;
  for(let k=0;k<80;k++)pre=P.advance(pre,-.0015,P.defaults.air);
  const forward=spinningFlight(cam,pre,13,.01);
  const rebound=P.tableRebound(contact,[0,0,1],P.defaults);
  const after=spinningFlight(cam,rebound,13,.01);
  const input=arr=>arr.map(s=>({...s.silhouette,t:s.t,manual:true}));
  const a=input(forward),b=input(after);
  a[a.length-1]=b[0]={...b[0],t:1,event:'bounce'};
  const [f,g]=G.fitPhysicalGroups(cam.cal,[a,b]);
  checkSinglePhysicalFlight(f);checkSinglePhysicalFlight(g);
  const last=f.samples.at(-1),first=g.samples[0];
  near(last.p[2],P.R,.002);near(first.p[2],P.R,.002);
  assert.ok(dist(last.p,first.p)<.002);
  assert.ok(last.v[2]<0 && first.v[2]>0);
  assert.equal(g.incomingBounce.plausible,true);
  assert.deepEqual(f.outgoingBounce,g.incomingBounce);

  // A passive horizontal table cannot more than double the normal rebound
  // speed. Each of these two arcs is individually consistent with free flight.
  const overpowered=input(spinningFlight(cam,{...rebound,v:[...rebound.v.slice(0,2),4.5]},13,.01));
  overpowered[0]=a.at(-1);
  const [incoming,outgoing]=G.fitPhysicalGroups(cam.cal,[a,overpowered]);
  assert.ok(!incoming.accepted && !outgoing.accepted);
  if(incoming.ok && outgoing.ok)assert.equal(outgoing.incomingBounce.plausible,false);
});

test('dense silhouettes below the regulation net cannot earn an accepted crossing flight',()=>{
  const cam=realCamera(),state={p:[-.25,.04,P.R],v:[5,.3,1.8],w:[0,75,0],t:0};
  const obs=spinningFlight(cam,state,13,.01).map(s=>({...s.silhouette,t:s.t,manual:true}));
  obs[0].event='bounce';
  const [fit]=G.fitPhysicalGroups(cam.cal,[obs]);
  assert.ok(!fit.accepted,'the synthetic path hits the net about 50 ms after the bounce');
  if(!fit.ok)return;
  for(let i=1;i<fit.samples.length;i++){
    const a=fit.samples[i-1].p,b=fit.samples[i].p;
    if(a[0]*b[0]>0)continue;
    const frac=-a[0]/(b[0]-a[0]);
    const y=a[1]+frac*(b[1]-a[1]),z=a[2]+frac*(b[2]-a[2]);
    assert.ok(Math.abs(y)>P.TABLE.netHalf || z>=P.TABLE.net+P.R-.001);
  }
});

test('a ball moving away from the net must clear the mesh by its own radius at the first exposure',()=>{
  const cam=realCamera();
  function launch(x){
    const state={p:[x,.04,P.R],v:[5,.3,1.8],w:[0,75,0],t:0};
    const input=spinningFlight(cam,state,13,.01).map(s=>({...s.silhouette,t:s.t,manual:true}));
    input[0].event='bounce';
    return G.fitPhysicalGroups(cam.cal,[input])[0];
  }
  assert.ok(!launch(.005).accepted,'the sphere overlaps the mesh by 15 mm');
  assert.ok(launch(.025).accepted,'this rebound clears the net by 5 mm');
});

test('a true zero-spin flight retains the zero candidate and stays within exposure precision',()=>{
  const cam=realCamera(),source=spinningFlight(cam,{p:[-.8,.1,.5],v:[6,-.2,2.1],w:[0,0,0],t:0},31,.012);
  const input=source.filter((_,i)=>i%5!==3).map(s=>({...s.silhouette,t:s.t,manual:true}));
  const [fit]=G.fitPhysicalGroups(cam.cal,[input]);
  checkSinglePhysicalFlight(fit);
  const zero=fit.spinSearch.candidates.find(c=>!c.topRps && !c.sideRps);
  assert.ok(zero);
  const errors=source.filter((_,i)=>i%5===3).map(s=>dist(cam.pixel(P.atTime(fit.samples,s.t).p),s.uv));
  assert.ok(Math.max(...errors)<1);
  assert.ok(!fit.spinSearch.identifiable || Math.hypot(fit.spinSearch.best.topRps,fit.spinSearch.best.sideRps)<5,
    'a resolvable nonzero spin cannot be inferred from zero-spin observations');
});

test('high-quality anchors retain priority against a more numerous offset track of weak peaks',()=>{
  const cam=realCamera(),source=spinningFlight(cam,{p:[-.95,-.15,.6],v:[6.5,.4,1.75],w:[0,0,0],t:0},25,.012);
  const input=source.map((s,i)=>i%3===0 ? {...s.silhouette,t:s.t,manual:true,confidence:.98} :
    {t:s.t,u:s.uv[0]+14,v:s.uv[1]-9,confidence:.08});
  const [fit]=G.fitPhysicalGroups(cam.cal,[input]);
  checkSinglePhysicalFlight(fit);
  const anchorErrors=source.filter((s,i)=>i%3===0).map(s=>dist(cam.pixel(P.atTime(fit.samples,s.t).p),s.uv));
  assert.ok(Math.max(...anchorErrors)<2.5,'consistent manual centres must outweigh offset low-confidence peaks');
});

test('a centre-only telephoto arc can clear the net with an alternative, provisional depth',()=>{
  const cam=realCamera([-20,0,5],[0,0,0],3900);
  const cal=G.calibrate(cam.corners,width,height,{focalPx:cam.f});
  const source=track(cam,[-.85,.16,.28],[3,.9,.2],1/30,6);
  const input=source.map(({t,u,v})=>({t,u,v}));
  const [fit]=G.fitPhysicalGroups(cal,[input]);
  checkSinglePhysicalFlight(fit);
  assert.ok(fit.assumedDepth && fit.depthOffset && fit.qualityIssues.includes('no-scale'));
  assert.equal(fit.accepted,false);
  assert.equal(fit.spinSearch.identifiable,false);
  assert.ok(fit.rmsPx<.1 && fit.samples.every(s=>s.p[0]<-P.R && s.p[2]>=P.R));
  // Diameter anchors are not displaced to rescue a collision.
  const [anchored]=G.fitPhysicalGroups(cal,[source]);
  assert.ok(anchored.ok && !anchored.assumedDepth && !anchored.depthOffset);
});

test('a telephoto camera retains the shared racket contact of two fitted flights',()=>{
  const cam=realCamera([-38.2,-1.3,12.2],[0,0,0],6400);
  const cal=G.calibrate(cam.corners,width,height,{focalPx:cam.f});
  const incoming=track(cam,[-.9,-.05,.43],[6.5,.5,.9],.012,12);
  const contact=incoming.at(-1);
  const outgoing=track(cam,contact.p,[-5,-.8,2.5],.012,12);
  function observation(p,t) { return {t,...cam.sphere(p),manual:true}; }
  const [before,after]=G.fitPhysicalGroups(cal,[
    incoming.map(s=>observation(s.p,s.t)),
    outgoing.map(s=>observation(s.p,contact.t+(s.t-outgoing[0].t)))
  ]);
  for(const fit of [before,after]) {
    assert.ok(fit.ok,fit.reason);
    assert.equal(fit.junctionDepthProfiles.length,1);
    const profile=fit.junctionDepthProfiles[0];
    near(profile.observedT,contact.t,1e-9);
    near(profile.rangeM,dist(cam.pos,contact.p),.10);
  }
  const entry=before.samples.at(-1).p,exit=after.samples[0].p;
  assert.ok(dist(entry,exit)<.001);
  assert.ok(dist(entry,contact.p)<.10);
});
