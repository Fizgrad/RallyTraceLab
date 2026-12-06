'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const auto=require('../dist/assets/video-autocal.js');
const geometry=require('../dist/assets/video-geometry.js');

const width=960,height=540;
const world=[[-1.37,.7625,0],[-1.37,-.7625,0],[1.37,-.7625,0],[1.37,.7625,0]];
const rotate=(q,k)=>q.slice(k).concat(q.slice(0,k));
function view(eye) {
  const unit=v=>v.map(q=>q/Math.hypot(...v));
  const dot=(v,w)=>v.reduce((a,b,i)=>a+b*w[i],0);
  const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  const forward=unit(eye.map(n=>-n)),right=unit(cross(forward,[0,0,1])),down=cross(forward,right);
  function project(p) {
    const v=p.map((q,i)=>q-eye[i]),z=dot(v,forward);
    return [width/2+790*dot(v,right)/z,height/2+790*dot(v,down)/z];
  }
  return {corners:world.map(project),project};
}
const slant=view([-3.2,-2,1.8]);
const side=view([.06,-4.2,1.1]);
const end=view([-4.2,.06,1.1]);
const row=(t,corners,confidence=.82)=>({t,corners,confidence});

function renderNet(cam,visible=true,drawFloor=false) {
  const data=new Uint8ClampedArray(width*height*4);
  const a=cam.project([0,-.7625,.1525]),b=cam.project([0,.7625,.1525]);
  const dx=b[0]-a[0],dy=b[1]-a[1],len2=dx*dx+dy*dy;
  for(let y=0; y<height; y++) for(let x=0; x<width; x++) {
    const u=((x-a[0])*dx+(y-a[1])*dy)/len2;
    const line=visible && u>=0 && u<=1 && Math.hypot(x-a[0]-u*dx,y-a[1]-u*dy)<2;
    const table=!drawFloor || cam.corners.every((p,i)=>{
      const end=cam.corners[(i+1)%4];
      return (end[0]-p[0])*(y-p[1])-(end[1]-p[1])*(x-p[0])<=0;
    });
    data.set(line ? [232,234,235,255] : table ? [24,48,122,255] : [98,74,42,255],4*(y*width+x));
  }
  return {data,width,height};
}

test('independent views of a stationary table fuse despite cyclic labels, reversed winding and one false proposal',()=>{
  const q=slant.corners;
  const translated=q.map(([x,y])=>[x+70,y-38]);
  const points=[row(0,q),row(.08,rotate(q,1)),row(.12,q.slice().reverse()),row(.16,translated)];
  const r=auto.select(points,width,height);
  assert.ok(r.ok,r.reason);
  assert.equal(r.support,3);
  assert.equal(r.firstT,0); assert.equal(r.lastT,.12);
  assert.ok(Math.abs(r.cal.camera.focalPx-790)<.01);
  assert.ok(r.corners.every((p,i)=>Math.hypot(p[0]-q[i][0],p[1]-q[i][1])<1e-6));
});

test('single and duplicate frames stay provisional, and two camera shots are not mixed',()=>{
  const q=slant.corners, displaced=q.map(([x,y])=>[x+65,y-25]);
  assert.equal(auto.select([row(.1,q),row(.100001,q)],width,height).reason,'single-frame');
  assert.equal(auto.select([null,row(.2,[q[0],q[2],q[1],q[3]])],width,height).reason,'no-table');
  const r=auto.select([row(0,q),row(.08,q),row(.2,displaced),row(.28,displaced)],width,height);
  assert.equal(r.ok,false); assert.equal(r.reason,'camera-change');assert.equal(r.cal,null);
});

for (const [name,cam] of [['side-on',side],['end-on',end]]) {
  test(name+' table uses the projected net to identify the physical baselines',()=>{
    const q=cam.corners,frame=renderNet(cam);
    assert.ok(geometry.calibrate(q,width,height).camera);
    if(name==='side-on') {
      assert.ok(geometry.calibrate(rotate(q,1),width,height).camera);
      const absent=auto.select([row(0,q),row(.1,q)],width,height);
      assert.equal(absent.reason,'ambiguous-baseline');
    }
    const samples=[q,rotate(q,1),q.slice().reverse()].map((corners,i)=>
      auto.observe(frame,{corners,confidence:.56},i/20,2*width,2*height));
    const r=auto.select(samples,2*width,2*height);
    assert.ok(r.ok,r.reason);
    assert.ok(Math.abs(r.cal.camera.focalPx-1580)<.1);
    const far=geometry.project(r.cal,[0,.7625,.1525]),other=geometry.project(r.cal,[0,-.7625,.1525]);
    const expected=cam.project([0,.7625,.1525]).map(n=>2*n);
    assert.ok(Math.min(...[far,other].map(p=>Math.hypot(p[0]-expected[0],p[1]-expected[1])))<.01);
  });
}

test('a visible doubles centre line is distinguished from the elevated net in an end-on view',()=>{
  const cam=view([-4.2,.03,.8]),frame=renderNet(cam);
  const a=cam.project([-1.37,0,0]),b=cam.project([1.37,0,0]);
  const dx=b[0]-a[0],dy=b[1]-a[1],lengthSquared=dx*dx+dy*dy;
  for(let y=0;y<height;y++) for(let x=0;x<width;x++) {
    const t=((x-a[0])*dx+(y-a[1])*dy)/lengthSquared;
    if(t>0 && t<1 && Math.hypot(x-a[0]-t*dx,y-a[1]-t*dy)<1.6)
      frame.data.set([236,235,233,255],4*(y*width+x));
  }
  const samples=[0,.12].map(t=>auto.observe(frame,{corners:cam.corners,confidence:.82},t,width,height));
  const found=auto.select(samples,width,height);
  assert.ok(found.ok,found.reason);
  for(let i=0;i<4;i++) assert.ok(Math.hypot(...found.corners[i].map((v,j)=>v-cam.corners[i][j]))<1e-6);
});

test('a featureless quadrilateral fails automatic verification and a top-down plane does not gain fake depth',()=>{
  const frame=renderNet(slant,false),samples=[0,.1].map(t=>auto.observe(frame,
    {corners:slant.corners,confidence:.8},t,width,height));
  assert.equal(auto.select(samples,width,height).reason,'weak-table');
  const flat=[[270,380],[270,150],[683.25,150],[683.25,380]];
  const weak=auto.select([row(0,flat),row(.1,flat)],width,height);
  assert.equal(weak.ok,false); assert.ok(weak.cal?.plane); assert.equal(weak.cal.camera,null);
});

test('a partial table colour region is extended to the visible baseline using independent cross-sections',()=>{
  const full=side.corners,frame=renderNet(side,true,true);
  const partial=full.map((p,i)=>i<2 ? p.map((v,j)=>.8*v+.2*full[3-i][j]) : p);
  const samples=[0,.12,.24].map(t=>auto.observe(frame,{corners:partial,confidence:.58},t,width,height));
  const r=auto.select(samples,width,height);
  assert.ok(r.ok,r.reason);
  for(const p of full) assert.ok(r.corners.some(q=>Math.hypot(q[0]-p[0],q[1]-p[1])<3));
  assert.ok(Math.abs(r.cal.camera.focalPx-790)<18);
});

test('a disconnected mixture of court, apron and crowd colours cannot establish the tabletop',()=>{
  const frame=renderNet(slant);
  const colours=[[36,53,181],[32,134,87],[179,62,47]];
  for(let y=0;y<height;y++) for(let x=0;x<width;x++){
    const k=4*(width*y+x),colour=colours[(Math.floor(x/22)+Math.floor(y/18))%3];
    frame.data.set(colour,k);
  }
  assert.equal(auto.observe(frame,{corners:slant.corners,confidence:.86},0,width,height),null);
});

test('a colour mask intersecting a real net needs finite image boundaries before fixing a camera',()=>{
  const frame=renderNet(slant,true);
  const result=auto.observe(frame,{corners:slant.corners,confidence:.62,surfaceMask:true},0,width,height);
  assert.equal(result,null);
});
