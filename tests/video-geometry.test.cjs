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
