'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const auto=require('../dist/assets/video-autocal.js');
const geometry=require('../dist/assets/video-geometry.js');

const width=960,height=540;
const world=[[-1.37,.7625,0],[-1.37,-.7625,0],[1.37,-.7625,0],[1.37,.7625,0]];
const rotate=(q,k)=>q.slice(k).concat(q.slice(0,k));
function view(eye,roll=0) {
  const unit=v=>v.map(q=>q/Math.hypot(...v));
  const dot=(v,w)=>v.reduce((a,b,i)=>a+b*w[i],0);
  const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  const forward=unit(eye.map(n=>-n)),right=unit(cross(forward,[0,0,1])),down=cross(forward,right);
  function project(p) {
    const v=p.map((q,i)=>q-eye[i]),z=dot(v,forward);
    const x=790*dot(v,right)/z,y=790*dot(v,down)/z;
    return [width/2+x*Math.cos(roll)-y*Math.sin(roll),height/2+x*Math.sin(roll)+y*Math.cos(roll)];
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

test('simultaneous tables supply one vote for the larger surface, irrespective of candidate order',()=>{
  const q=slant.corners,small=q.map(([x,y])=>[.21*x,.21*y]);
  const scene=auto.observeTables(renderNet(slant),[row(0,small,.97),row(0,q)],0,2*width,2*height);
  assert.ok(scene.measurement.corners.every(([x,y],i)=>Math.hypot(x-2*q[i][0],y-2*q[i][1])<1e-6));
  assert.deepEqual(scene.others,[small]);
  const pair=[row(0,small,.97),row(0,q)];
  assert.equal(auto.select(pair,width,height).reason,'single-frame');
  const chosen=auto.select([...pair,row(.1,q),row(.1,small,.97)],width,height);
  assert.ok(chosen.ok);
  assert.equal(chosen.support,2);
  assert.deepEqual(chosen.corners,q);
});

test('repeated reuse of the same outline cannot create an independent camera',()=>{
  const copies=[0,.1,.2].map(t=>({...row(t,slant.corners),inherited:true}));
  assert.equal(auto.select(copies,width,height).reason,'single-frame');
  assert.ok(auto.select([row(0,slant.corners),...copies.slice(1)],width,height).ok);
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

test('near-symmetric sidelines do not turn the painted doubles stripe into a net',()=>{
  const cam=view([.06,-7,2.2]),frame=renderNet(cam,false,true);
  const a=cam.project([-1.37,0,0]),b=cam.project([1.37,0,0]),dx=b[0]-a[0],dy=b[1]-a[1];
  for(let x=Math.ceil(a[0]);x<b[0];x++){
    const y=Math.round(a[1]+(x-a[0])*dy/dx);
    for(const offset of [-1,0,1])frame.data.set([232,234,235,255],4*((y+offset)*width+x));
  }
  const samples=[0,.1,.2].map(t=>auto.observe(frame,
    {corners:rotate(cam.corners,1),confidence:.84,perimeter:true},t,width,height));
  const found=auto.select(samples,width,height);
  assert.ok(found.ok,found.reason);
  assert.ok(Math.abs(found.cal.camera.focalPx-790)<.01);
  const mid=geometry.project(found.cal,[0,0,0]),x=geometry.project(found.cal,[1,0,0]);
  assert.ok(Math.abs(x[0]-mid[0])>100 && Math.abs(x[1]-mid[1])<2);
});

test('an intermittent raised band distinguishes the net from an apparent full stripe in side views',()=>{
  const line=[-1,1].map(sign=>side.project([0,sign*.7625,.1525]));
  const samples=[0,.08,.16,.24].map(t=>({...row(t,side.corners),perimeter:true,
    netEvidence:[.99,.05],stripeEvidence:[0,.94],bandEvidence:[t===0?.95:0,0],tapes:[t===0?line:null,null]}));
  const result=auto.select(samples,width,height);
  assert.ok(result.ok,result.reason);
  assert.ok(Math.abs(result.cal.camera.focalPx-790)<.01);
});

test('a partially visible stripe does not outweigh a separately observed net across the other axis',()=>{
  const samples=[0,.08,.16].map(t=>({...row(t,side.corners),perimeter:true,
    netEvidence:[.55,.03],stripeEvidence:[0,.67]}));
  const result=auto.select(samples,width,height);
  assert.ok(result.ok,result.reason);
  assert.ok(Math.abs(result.cal.camera.focalPx-790)<.01);
});

for(const [name,eye] of [['side',[-.07,-6,1.8]],['end',[-6,.04,1.8]]]) {
  test('the '+name+'-on net determines the table axes after a quarter-turn of the image',()=>{
    const cam=view(eye,Math.PI/2),frame=renderNet(cam,true,true);
    const samples=[0,.12,.24].map((t,i)=>auto.observe(frame,
      {corners:rotate(cam.corners,i),confidence:.84,perimeter:true},t,width,height));
    const found=auto.select(samples,width,height);
    assert.ok(found.ok,found.reason);
    const actual=geometry.project(found.cal,[0,.7625,.1525]);
    assert.ok(Math.min(...[-.7625,.7625].map(y=>Math.hypot(...cam.project([0,y,.1525]).map((p,i)=>p-actual[i]))))<.1);
  });

  test('two manual tape clicks restore the physical widths in the '+name+'-on view',()=>{
    const cam=view(eye),swapped=rotate(cam.corners,1);
    const netLine=[.58,-.35].map(y=>cam.project([0,y,.1525]));
    const result=auto.fromMarkedTape(swapped,width,height,{netLine});
    assert.ok(result?.cal.camera,result?.cal.reason);
    assert.ok(Math.abs(result.cal.camera.focalPx-790)<.01);
    const end=geometry.project(result.cal,[1.37,0,0]);
    assert.ok(Math.min(...[-1.37,1.37].map(x=>Math.hypot(...cam.project([x,0,0]).map((p,i)=>p-end[i]))))<.01);
  });
}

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
