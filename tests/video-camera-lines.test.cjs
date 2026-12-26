'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const auto=require('../dist/assets/video-autocal.js');
const G=require('../dist/assets/video-geometry.js');
const width=960,height=540;
const world=[[-1.37,.7625,0],[-1.37,-.7625,0],[1.37,-.7625,0],[1.37,.7625,0]];
const distance=(a,b)=>Math.hypot(...a.map((v,k)=>v-b[k]));
const rms=a=>Math.hypot(...a)/Math.sqrt(a.length);
const rotate=(q,k)=>q.slice(k).concat(q.slice(0,k));

// An independent look-at camera. Draw a white perimeter inside each physical
// boundary and a raised net, with a foreground occluder moving between frames.
function view(eye) {
  const unit=a=>a.map(v=>v/Math.hypot(...a));
  const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
  const cross=(a,b)=>a.map((_,i)=>a[(i+1)%3]*b[(i+2)%3]-a[(i+2)%3]*b[(i+1)%3]);
  const z=unit(eye.map(v=>-v)),x=unit(cross(z,[0,0,1])),y=cross(z,x);
  function pixel(p) {
    const v=p.map((s,i)=>s-eye[i]);
    return [width/2+790*dot(v,x)/dot(v,z),height/2+790*dot(v,y)/dot(v,z)];
  }
  const corners=world.map(pixel);
  const data=new Uint8ClampedArray(width*height*4);
  // Rasterize the projected quadrilaterals on the integer pixel-centre grid.
  function polygon(q,colour) {
    for(let v=0;v<height;v++) {
      const hits=[];
      for(const [i,a] of q.entries()) {
        const b=q[(i+1)%q.length];
        if((v>=a[1])!==(v>=b[1]))hits.push(a[0]+(v-a[1])*(b[0]-a[0])/(b[1]-a[1]));
      }
      if(hits.length!==2)continue;
      for(let u=Math.ceil(Math.min(...hits));u<Math.max(...hits);u++)data.set(colour,4*(v*width+u));
    }
  }
  const white=[232,233,228,255];
  polygon(corners,white);
  polygon(world.map(([a,b])=>pixel([a-.02*Math.sign(a),b-.02*Math.sign(b),0])),[32,95,136,255]);
  polygon([[0,-.9,.1525],[0,.9,.1525],[0,.9,.1405],[0,-.9,.1405]].map(pixel),white);
  function frame(i) {
    const copy=data.slice();
    const u=285+92*i;
    for(let v=0;v<height;v++)copy.fill(0,4*(v*width+u),4*(v*width+u+42));
    return {width,height,data:copy};
  }
  return {corners,pixel,frame};
}

function observations(cam) {
  return Array.from({length:5},(_,i)=>{
    // A consistent 3-pixel far corner bias plus deterministic detection jitter.
    const q=cam.corners.map(([u,v],k)=>[u+.75*Math.sin(3*k+i),v+(k===3?3:0)+.6*Math.cos(5*k+i)]);
    const corners=rotate(q,i%4);
    if(i%2)corners.reverse();
    return auto.observe(cam.frame(i),{corners,confidence:.85,perimeter:true},i/10,width,height);
  });
}
const withoutLines=rows=>rows.map(({lines,measuredTapes,...r})=>r);

for(const eye of [[-3.2,-2,1.8],[-4.2,-.1,1.4],[.2,-4.2,1.4]]) {
  test('repeated rails reduce the projection error of a biased corner at '+eye, t=>{
    const cam=view(eye), rows=observations(cam);
    const old=auto.select(withoutLines(rows),width,height), refined=auto.select(rows,width,height);
    assert.ok(old.ok && refined.ok,old.reason || refined.reason);
    const fit=refined.cal.camera.lineFit;
    assert.ok(fit && fit.rmsPx<fit.beforeRmsPx);
    const grid=[-.9,0,.9].flatMap(x=>[-.45,.45].flatMap(y=>[.02,.5,1].map(z=>[x,y,z])));
    const error=r=>rms(grid.map(p=>distance(cam.pixel(p),G.project(r.cal,p))));
    const corner=r=>rms(r.corners.map((p,k)=>distance(p,cam.corners[k])));
    t.diagnostic(JSON.stringify({corner:[corner(old),corner(refined)],grid:[error(old),error(refined)],fit}));
    assert.ok(corner(refined)<.5*corner(old));
    assert.ok(error(refined)<.5*error(old));
    if(eye[0]<0)assert.ok(fit.tapeSupport>=2);
    const p=[.6,.2,0];
    assert.ok(distance(G.tablePoint(refined.cal,G.project(refined.cal,p)),p)<1e-6);
  });
}

test('a duplicate, inherited rails or a conflicting parallel border cannot move the camera',()=>{
  const rows=observations(view([-3.2,-2,1.8]));
  const select=r=>auto.select(r,width,height);
  const single=[rows[0],rows[0],...withoutLines(rows.slice(1))];
  const copies=rows.map((row,i)=>({...row,inherited:i>0}));
  const conflict=rows.slice(0,4).map((row,i)=>({...row,lines:row.lines.map(line=>
    line?.map(([u,v])=>[u+(i%2?10:-10),v+(i%2?10:-10)]))}));
  for(const data of [single,copies,conflict]) {
    const result=select(data);
    assert.ok(result.ok);
    assert.equal(result.cal.camera.lineFit,undefined);
    assert.deepEqual(result.corners,select(withoutLines(data)).corners);
  }
});

test('a brighter parallel frame border beside the end line is excluded at image sampling',()=>{
  const cam=view([-4.2,-.1,1.4]),frame=cam.frame(0);
  const [a,b]=cam.corners;
  const probe=()=>auto.observe(frame,{corners:cam.corners,confidence:.9,perimeter:true},0,width,height);
  assert.ok(probe().lines[0]);
  for(let u=Math.ceil(a[0]);u<b[0];u++) {
    const v=Math.round(a[1]+(u-a[0])*(b[1]-a[1])/(b[0]-a[0]));
    for(const offset of [4,5,6])frame.data.set([255,255,255,255],4*((v+offset)*width+u));
  }
  assert.equal(probe().lines[0],undefined);
});

test('line refinement never replaces supplied intrinsics or manufactures depth on a flat view',()=>{
  const q=world.map(([x,y])=>[width/2+150*x,height/2-150*y]);
  const rails=q.map((a,i)=>[0,1].map(()=>[a,q[(i+1)%4]]));
  const flat=G.calibrate(q,width,height),known=G.calibrate(q,width,height,{focalPx:790});
  assert.ok(!flat.camera && known.camera);
  assert.equal(G.refineCameraLines(flat,q,rails),null);
  assert.equal(G.refineCameraLines(known,q,rails),null);
});
