'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const G=require('../dist/assets/video-geometry.js');
const P=require('../dist/assets/physics.js');
const auto=require('../dist/assets/video-autocal.js');
const {pixel,silhouette,imageCorners,width,height}=require('./validate-video-spin.cjs');
const focalPx=1250;
const near=(a,b,tol)=>assert.ok(Math.abs(a-b)<tol,`${a} differs from ${b}`);
const close=(a,b,tol)=>near(Math.hypot(...a.map((v,i)=>v-b[i])),0,tol);

// Forward sensor, independent of the lens inversion and scale code.
function sensor(k1) {
  const lens={cx:830,cy:614,k1};
  function warp([u,v]) {
    const x=u-width/2,y=v-height/2;
    const a=1+k1*(x*x+y*y)/(focalPx*focalPx);
    return [lens.cx+a*x,lens.cy+a*y];
  }
  function measure(p) {
    const [x,y]=pixel(p),[u,v]=warp([x,y]),h=.001;
    // Finite-difference the local image area stretch.
    const a=warp([x+h,y]),b=warp([x,y+h]);
    const scale=Math.sqrt(((a[0]-u)*(b[1]-v)-(b[0]-u)*(a[1]-v))/(h*h));
    return {u,v,diameterKind:'area',diameterPx:silhouette(p)*scale,diameterSigmaPx:.65*scale};
  }
  const options={focalPx,lens},corners=imageCorners.map(warp);
  const cal=G.calibrate(corners,width,height,options);
  return {warp,measure,options,corners,cal};
}

for(const k1 of [-.13,0,.32]) {
  test('source projections, table plane, heights and ball silhouettes with shifted principal point and k1='+k1,()=>{
    const {warp,measure,cal,options,corners}=sensor(k1);
    assert.ok(cal.camera,cal.reason);
    near(cal.camera.cx,options.lens.cx,1e-10);
    near(cal.camera.cy,options.lens.cy,1e-10);
    close(cal.camera.center,[-3.4,-2.1,2.1],1e-6);
    const planeOnly={plane:cal.plane};
    for(const p of [[.7,.45,0],[-1.15,.63,.4],[1.2,-.68,.96]]) {
      const uv=warp(pixel(p));
      close(G.project(cal,p),uv,1e-6);
      close(G.undistortPixel(cal,uv),pixel(p),1e-6);
      close(G.atHeight(cal,uv,p[2]),p,1e-6);
      if(p[2]===0) {
        close(G.tablePoint(cal,uv),p,1e-6);
        close(G.project(planeOnly,p),uv,1e-6);
      }
      const obs=measure(p);
      near(G.sphereDiameter(cal,p),obs.diameterPx,1e-5);
      const measured=G.sizePosition(cal,obs);
      close(measured.p,p,.0002);
      near(measured.diameterPx,obs.diameterPx,1e-10);
      near(measured.diameterSigmaPx,obs.diameterSigmaPx,1e-10);
    }
    const netLine=[.65,-.35].map(y=>warp(pixel([0,y,P.TABLE.net])));
    const marked=auto.fromMarkedTape(auto.swapAxes(corners),width,height,{...options,netLine});
    assert.ok(marked?.cal.camera);
    close(marked.cal.camera.center,cal.camera.center,1e-6);
    const top=G.calibrate(corners,width,height,{...options,netTop:warp(pixel([0,0,P.TABLE.net]))});
    close(top.camera.center,cal.camera.center,1e-6);
  });
}

test('lens requires valid known intrinsics and a monotone radial branch covering every pixel',()=>{
  const {corners,options,cal}=sensor(-.13);
  const {lens}=options;
  assert.ok(G.validLens(lens,focalPx,width,height));
  for(const changed of [{lens},{...options,focalPx:0},{...options,focalPx:NaN},
    ...[{cx:-1},{cy:height},{k1:Infinity},{k1:-.2},{cx:'950'},{k1:undefined}]
      .map(fields=>({focalPx,lens:{...lens,...fields}}))]) {
    const result=G.calibrate(corners,width,height,changed);
    assert.equal(result.reason,'invalid-lens');
    assert.equal(result.camera,null);
  }
  assert.equal(G.atHeight(cal,[1e6,1e6],P.R),null);
  assert.equal(G.tablePoint(cal,[1e6,1e6]),null);
  assert.equal(G.estimateFlight(cal,[{t:0,u:1e6,v:1e6},{t:.1,u:0,v:0}]).ok,false);
});

test('stationary detector offset is removed once in native pixels across both arms of a bounce',()=>{
  const {cal,measure}=sensor(.32);
  const refs=[[-.9,-.5],[.9,.5],[-1.2,.56],[.72,-.41]].map(([x,y],t)=>{
    const o=measure([x,y,P.R]);
    return {...o,t,diameterPx:o.diameterPx+.5};
  });
  const diameterCalibration=G.diameterCalibration(cal,refs);
  assert.ok(diameterCalibration.ok);
  near(diameterCalibration.biasPx,.5,1e-5);
  // Exercise the same structured-clone boundary as the browser's fit worker.
  const calibrated=structuredClone({...cal,diameterCalibration});
  const contact={p:[-.88,.14,P.R],v:[4.9,.3,-2.25],t:1,w:[0,0,0]};
  const rebound=P.tableRebound(contact,[0,0,1],P.defaults);
  const obs=s=>{
    const o=measure(s.p);
    return {t:s.t,manual:true,...o,diameterPx:o.diameterPx+.5};
  };
  const mark={...obs(contact),event:'bounce',bounce:true};
  const before=[mark],after=[mark];
  let l=contact,r=rebound;
  for(let i=0;i<12;i++) {
    l=P.advance(l,-.01,P.defaults.air);r=P.advance(r,.01,P.defaults.air);
    before.unshift(obs(l));after.push(obs(r));
  }
  const groups=[before,after],saved=structuredClone(groups);
  const reading=G.sizePosition(calibrated,before[0]);
  close(reading.p,l.p,.0002);
  near(reading.diameterPx,before[0].diameterPx-diameterCalibration.biasPx,1e-10);
  const estimate=G.estimateFlight(calibrated,before);
  assert.ok(estimate.ok && estimate.contactAnchors===1);
  close(estimate.samples.at(-1).p,contact.p,.00001);
  const noSpin=G.fitFlight(calibrated,before);
  assert.ok(noSpin.ok,noSpin.reason);
  close(noSpin.samples[0].p,l.p,.001);
  const [a,b]=G.fitPhysicalGroups(calibrated,groups);
  assert.ok(a.ok && b.ok);
  assert.ok(a.outgoingBounce?.plausible);
  assert.deepEqual(a.outgoingBounce,b.incomingBounce);
  close(a.samples.at(-1).p,contact.p,.00001);
  close(a.samples[0].p,l.p,.01);
  close(b.samples.at(-1).p,r.p,.01);
  assert.deepEqual(groups,saved);
  assert.deepEqual(calibrated.diameterCalibration,diameterCalibration);
});
