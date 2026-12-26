// node tests/validate-video-occlusion.cjs [path/to/dist/assets] [--details] [--varied]
// Deterministic image-only benchmark. Ground truth is never given to the detector.
// Counts metric cameras per fixed shot, separately from per-exposure proposals.
'use strict';
const path=require('node:path');
const width=640,height=360,aa=2;
const threshold=.01*Math.hypot(width,height);
const L=1.37,W=.7625,net=.1525;
const world=[[-L,W,0],[-L,-W,0],[L,-W,0],[L,W,0]];
const cameras=[
  ['end',[-4.15,.04,1.60],610,[25,83,141]],
  ['oblique',[-3.45,-1.6,1.75],570,[22,105,91]],
  ['side',[-.32,-4.1,1.52],600,[36,93,136]],
  ['low',[-3.6,1.9,1.20],610,[34,74,114]]
];
function pinhole(eye,focal) {
  const unit=v=>v.map(x=>x/Math.hypot(...v));
  const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
  const cross=([x,y,z],[u,v,w])=>[y*w-z*v,z*u-x*w,x*v-y*u];
  const forward=unit(eye.map(x=>-x)),right=unit(cross(forward,[0,0,1])),down=cross(forward,right);
  return p=>{
    const v=p.map((x,i)=>x-eye[i]),k=focal/dot(forward,v);
    return [width/2+k*dot(v,right),height/2+k*dot(v,down)];
  };
}

// Supersampled scanline rasterization in source pixels. The renderer does not
// use the production camera calibration, geometry or edge detection code.
function canvas(source) {
  const w=width*aa,h=height*aa;
  const pixels=source?source.slice():new Uint32Array(w*h);
  const rgb=([r,g,b])=>r+(g<<8)+(b<<16);
  if(!source) for(let y=0;y<h;y++) {
    const k=Math.floor(26*y/h);
    pixels.fill(rgb(y<h*.21?[50+k,45+k,49+k]:[97+k,60+k,46+k]),w*y,w*(y+1));
  }
  function polygon(points,color) {
    const ys=points.map(p=>p[1]),fill=rgb(color);
    const start=Math.max(0,Math.floor(Math.min(...ys)*aa)),end=Math.min(h,Math.ceil(Math.max(...ys)*aa));
    for(let j=start;j<end;j++) {
      const y=(j+.5)/aa,xs=[];
      for(let i=0;i<points.length;i++) {
        const [x1,y1]=points[i],[x2,y2]=points[(i+1)%points.length];
        if((y1>y)!==(y2>y)) xs.push(Math.round(aa*(x1+(x2-x1)*(y-y1)/(y2-y1))));
      }
      xs.sort((a,b)=>a-b);
      for(let i=1;i<xs.length;i+=2) {
        const left=Math.max(0,xs[i-1]),right=Math.min(w,xs[i]);
        if(right>left)pixels.fill(fill,w*j+left,w*j+right);
      }
    }
  }
  function line([x,y],[u,v],size,color) {
    const f=.5*size/Math.hypot(u-x,v-y),a=(y-v)*f,b=(u-x)*f;
    polygon([[x-a,y-b],[u-a,v-b],[u+a,v+b],[x+a,y+b]],color);
  }
  function frame(seed) {
    const data=new Uint8ClampedArray(width*height*4);
    for(let y=0;y<height;y++) for(let x=0;x<width;x++) {
      const i=aa*(y*w+x),k=4*(y*width+x);
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      const grain=(seed>>>29)-4+8*x/width;
      for(let c=0;c<3;c++){
        const shift=c*8,read=j=>(pixels[j]>>>shift)&255;
        data[k+c]=(read(i)+read(i+1)+read(i+w)+read(i+w+1))/4+grain;
      }
      data[k+3]=255;
    }
    return {width,height,data};
  }
  return {pixels,polygon,line,frame};
}

function court(project,paint,empty=false) {
  const {pixels,polygon,line}=canvas();
  const poly=(points,color)=>polygon(points.map(project),color);
  const bar=(a,b,thickness,color)=>line(project(a),project(b),thickness,color);
  const white=[226,230,220],metal=[54,54,51];
  for(let i=0;i<4;i++)line([0,120+73*i],[width,85+73*i],1,[107,68,60]);
  if(empty) {
    // A courtside advertising panel with a bright stripe and a similar colour.
    polygon([[46,188],[71,88],[545,91],[590,189]],paint);
    line([62,121],[559,123],3,white);
    return pixels;
  }
  for(const x of [-1,1]) for(const y of [-.57,.57])bar([x,y,0],[x,y,-.76],7,metal);
  for(let i=0;i<4;i++){
    const a=world[i],b=world[(i+1)%4];
    poly([a,b,[b[0],b[1],-.045],[a[0],a[1],-.045]],metal);
  }
  poly(world,white);
  poly(world.map(([x,y])=>[x-Math.sign(x)*.02,y-Math.sign(y)*.02,0]),paint);
  poly([[-L,-.0015,0],[L,-.0015,0],[L,.0015,0],[-L,.0015,0]],white);
  const span=W+net,mesh=[52,64,71];
  for(let y=-span;y<span;y+=.023)bar([0,y,0],[0,y,net],.6,mesh);
  for(let z=.02;z<net;z+=.025)bar([0,-span,z],[0,span,z],.6,mesh);
  for(const y of [-span,span])bar([0,y,-.03],[0,y,net],3,metal);
  bar([0,-span,net],[0,span,net],2,white);
  return pixels;
}

function person({polygon,line},[x,y],radius,flip) {
  const point=([u,v])=>[x+u*radius*flip,y+v*radius];
  const shirt=flip>0?[142,48,38]:[102,51,102],skin=[187,131,95],dark=[40,39,45];
  const limb=(a,b,w,color)=>line(point(a),point(b),radius*w,color);
  for(const s of [-1,1]) {
    limb([.4*s,.43],[.7*s,2.1],.54,dark);
    limb([.7*s,2],[.95*s,3.6],.42,skin);
    limb([.7*s,-1.18],[1.14*s,-.05],.38,skin);
  }
  polygon([[-1,-1.4],[.88,-1.5],[1.25,-.7],[.8,-.6],[.65,.78],[-.75,.78],[-.88,-.6],[-1.32,-.8]].map(point),shirt);
  polygon(Array.from({length:20},(_,j)=>point([.39*Math.cos(j*Math.PI/10),-1.89+.52*Math.sin(j*Math.PI/10)])),skin);
  limb([-.35,-2.22],[.28,-2.22],.28,dark);
}

function shots() {
  return {
    clear:[[],[],[]],
    fixedCorner:[[0],[0],[0]],
    fixedPair:[[0,1],[0,1],[0,1]],
    movingCorner:[[0],[1],[2],[3]],
    movingPair:[[0,2],[1,3],[0,3],[1,2]],
    mixed:[[],[0],[0,1],[1],[]],
    noTable:[[0],[1],[]]
  };
}

// A raw quadrilateral can start on any corner in either winding. A calibrated
// rectangle must also have the right playing axes, modulo a 180-degree turn.
function error(corners,truth,oriented) {
  if(!corners?.length)return null;
  let max=Infinity;
  for(const sign of oriented?[1]:[1,-1]) for(let k=0;k<4;k+=oriented?2:1) {
    const distances=truth.map(([x,y],i)=>{
      const p=corners[(k+i*sign+4)%4];
      return p?Math.hypot(x-p[0],y-p[1]):Infinity;
    });
    max=Math.min(max,Math.max(...distances));
  }
  return max;
}
function summarize(errors) {
  const sorted=errors.filter(x=>x!==null).sort((a,b)=>a-b);
  const correct=sorted.filter(x=>x<=threshold).length;
  const ratio=(n,d)=>d?+(n/d).toFixed(4):null;
  const q=p=>sorted.length?+sorted[Math.ceil(sorted.length*p)-1].toFixed(2):null;
  return {total:errors.length,returned:sorted.length,correct,wrong:sorted.length-correct,
    coverage:ratio(sorted.length,errors.length),precision:ratio(correct,sorted.length),
    success:ratio(correct,errors.length),medianMaxPx:q(.5),p90MaxPx:q(.9)};
}
// An additional sweep of poses, paint, foreground scale and offsets. Keep
// it separate from the small named views used to develop the corner tests.
function variedViews() {
  let seed=872321;
  const draw=()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296);
  return Array.from({length:20},(_,i)=>{
    const a=(draw()-.5)*Math.PI,d=3.95+draw()*.90;
    const eye=[-d*Math.cos(a),-d*Math.sin(a),1.22+draw()*.9];
    const paint=[17+draw()*24,73+draw()*40,80+draw()*65];
    return ['pose-'+i,eye,505+draw()*110,paint,22+draw()*25,24*draw()-12];
  });
}
function run(assets,details=false,varied=false) {
  const D=require(path.join(assets,'video-detection.js')),A=require(path.join(assets,'video-autocal.js'));
  const G=require(path.join(assets,'video-geometry.js'));
  const records=[];
  const cases=varied?{movingCorner:shots().movingCorner}:shots();
  for(const [view,eye,focal,paint,radius,offset=0] of varied?variedViews():cameras) {
    const project=pinhole(eye,focal),truth=world.map(project);
    const table=court(project,paint),banner=court(project,paint,true);
    for(const [scenario,sequence] of Object.entries(cases)) {
      const negative=scenario==='noTable',raw=[],observations=[];
      for(const [i,hidden] of sequence.entries()) {
        const image=canvas(negative?banner:table);
        for(const j of hidden) {
          const [x,y]=truth[j],dx=scenario.startsWith('fixed')?0:(i-1.5)*4;
          person(image,[x+dx+offset,y],radius ?? (j<2?34:26),j%2?-1:1);
        }
        const frame=image.frame(41+13*i);
        const detections=D.detectTables(frame);
        raw.push(error(detections[0]?.corners,truth,false));
        const {measurement}=A.observeTables(frame,detections,i*.12,width,height);
        if(measurement)observations.push(measurement);
      }
      const fit=A.select(observations,width,height);
      const projected=fit.ok && fit.cal?.camera?world.map(p=>G.project(fit.cal,p)):null;
      records.push({view,scenario,negative,raw,camera:error(projected,truth,true),reason:fit.reason});
    }
  }
  function stats(rows) {
    return {frames:summarize(rows.flatMap(x=>x.raw)),shots:summarize(rows.map(x=>x.camera))};
  }
  const positive=records.filter(r=>!r.negative),negative=records.filter(r=>r.negative);
  const blocked=positive.filter(r=>!['clear','mixed'].includes(r.scenario));
  const fp=errors=>({total:errors.length,falsePositive:errors.filter(e=>e!==null).length});
  return {width,height,thresholdPx:threshold,all:stats(positive),alwaysOccluded:stats(blocked),
    negative:{frames:fp(negative.flatMap(x=>x.raw)),shots:fp(negative.map(x=>x.camera))},
    scenarios:Object.fromEntries(Object.keys(cases).filter(k=>k!=='noTable').map(k=>[k,stats(positive.filter(r=>r.scenario===k))])),
    ...(details?{records}:{})};
}
module.exports={shots,canvas,pinhole,court,person,cameras,error,world,width,height,threshold};
if(require.main===module) {
  const arg=process.argv.slice(2).find(s=>!s.startsWith('--'));
  const assets=arg?path.resolve(arg):path.resolve(__dirname,'../dist/assets');
  console.log(JSON.stringify(run(assets,process.argv.includes('--details'),process.argv.includes('--varied')),null,2));
}
