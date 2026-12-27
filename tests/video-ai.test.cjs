const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('worker keeps chronological ball inputs across table probes and restarts them at gaps and cuts', async () => {
  const captures = [], sessions = [], replies = [];
  class Tensor {
    constructor(type, data, dims) { Object.assign(this,{data,dims}); }
    dispose() {}
  }
  const ball = {run: async ({frames}) => {
    assert.deepEqual(Array.from(frames.dims),[1,3,270,480]);
    captures.push([0,1,2].map(i => frames.data[i*480*270]));
    const values = new Float32Array(135*240).fill(-30);
    values[20*240+30] = 8;
    const middle = new Float32Array(135*240).fill(-30);
    middle[27*240+40] = 8;
    return {heatmap:new Tensor('float32',values,[1,135,240]),middle:new Tensor('float32',middle,[1,135,240])};
  }};
  const table = {run: async ({image}) => {
    const size = 256*144;
    assert.deepEqual(Array.from(image.dims),[1,3,144,256]);
    assert.deepEqual([0,1,2].map(i=>image.data[i*size]),[10,20,30]);
    const logits = new Float32Array(size).fill(-1);
    logits[27] = .4;
    return {mask:new Tensor('float32',logits,[1,1,144,256])};
  }};
  const self = {postMessage: v=>replies.push(v)};
  const ort = {Tensor,env:{wasm:{}},InferenceSession:{async create(name) {
    sessions.push(name);
    return name==='ball' ? ball : table;
  }}};
  vm.runInNewContext(fs.readFileSync(require.resolve('../dist/assets/video-ai-worker.js'),'utf8'),
    {ort,self,importScripts(){},Math,Number,Uint8Array});
  const send = async data => { await self.onmessage({data}); return replies.pop(); };
  const frame = intensity => ({width:240,height:135,data:new Uint8ClampedArray(240*135*4).fill(intensity)});
  const detect = async (intensity,t) => (await send({action:'ball',frame:frame(intensity),t})).value;
  await send({action:'load',ball:'ball',wasm:'wasm',mjs:'mjs'});
  assert.deepEqual(sessions,['ball']);
  assert.equal(await detect(31,.01),null);
  assert.equal(await detect(61,.02),null);
  const rgb = {width:1,height:1,data:new Uint8ClampedArray([10,20,30,255])};
  const {value:mask} = await send({action:'table',model:'table',frame:rgb});
  assert.deepEqual(sessions,['ball','table']);
  assert.equal(mask.width,256); assert.equal(mask.height,144);
  assert.equal(mask.data[26],0); assert.equal(mask.data[27],1);
  const prediction=await detect(91,.03);
  assert.deepEqual(captures,[[31,61,91]]);
  assert.ok(Math.abs(prediction.x-((60+.5)*240/480-.5))<1e-5);
  assert.ok(Math.abs(prediction.y-((40+.5)*135/270-.5))<1e-5);
  assert.ok(prediction.confidence>.99);
  assert.equal(await detect(100,.11),null);
  assert.equal(await detect(110,.12),null);
  assert.ok(await detect(120,.13));
  assert.deepEqual(captures.at(-1),[100,110,120]);
  await send({action:'reset'});
  assert.equal(await detect(140,.14),null);
  await send({action:'reset'});
  function disc(x) {
    const data=new Uint8ClampedArray(480*270*4);
    for(let y=112;y<=122;y++) for(let u=x-5;u<=x+5;u++) if((u-x)**2+(y-117)**2<=25) {
      data.fill(215,(y*480+u)*4,(y*480+u)*4+3);
    }
    return {data,width:480,height:270};
  }
  const first=disc(104), second=disc(111);
  const evidence=async(frame,t)=>(await send({action:'ball',frame,t,detailed:true})).value;
  assert.equal((await evidence(first,.20)).primary,null);
  const next=await evidence(second,.22);
  assert.ok(next.candidates.some(p=>Math.hypot(p.x-111,p.y-117)<2));
  assert.ok(next.preceding.some(p=>Math.hypot(p.x-104,p.y-117)<2));
  assert.equal((await evidence(second,.24)).duplicate,true);
  await send({action:'reset'});
  await evidence(disc(113),.40);
  await evidence(disc(124),.44);
  const delayed=await evidence(disc(135),.48);
  const central=delayed.preceding.filter(p=>p.temporalCenter);
  assert.equal(central.length,1);
  assert.ok(Math.abs(central[0].x-80)<1e-4 && Math.abs(central[0].y-54)<1e-4);
  assert.equal(delayed.candidates.some(p=>p.temporalCenter),false);

  // A 30 Hz broadcast carried as 60 Hz can contain small differences across
  // several distant edges even between copies of the same exposure.
  await send({action:'reset'});
  const moving=(x,value)=>{
    const frame=disc(x);
    for(let y=20;y<66;y++)for(let u=12;u<164;u++) {
      const i=(y*480+u)*4;
      frame.data.fill(value,i,i+3);
    }
    return frame;
  };
  const noisy=moving(122,90);
  for(const x of [30,90,200,325])for(let u=x;u<x+3;u++) {
    const k=(86*480+u)*4;
    noisy.data.fill(15,k,k+3);
  }
  await evidence(moving(107,40),0);
  await evidence(moving(107,40),1/60);
  await evidence(moving(122,90),2/60);
  assert.equal((await evidence(noisy,3/60)).duplicate,true);
  const nextReal=await evidence(moving(137,130),4/60);
  assert.equal(nextReal.centered,true);
  assert.ok(nextReal.preceding.some(p=>p.pulse && Math.abs(p.x-122)<1));
  // Real low-contrast localized changes must survive on a quiet background.
  const faint=moving(137,130);
  for(let y=175;y<179;y++)for(let u=202;u<206;u++) {
    const k=(y*480+u)*4;
    faint.data.fill(20,k,k+3);
  }
  assert.ok(!(await evidence(faint,5/60)).duplicate);
  await send({action:'reset'});
  await evidence(moving(122,90),0);
  assert.ok(!(await evidence(noisy,1/60)).duplicate);
});

test('repeated broadcast exposures use measured streaks over a moving foreground logo',()=>{
  const {resolve}=require('../dist/assets/video-ball-path.js');
  const rows=[];
  for(let i=0;i<12;i++) {
    const x=130+12*i,y=105,primary={x:280+2*i,y:164,confidence:.98};
    const candidates=[primary,{...primary,confidence:undefined,appearance:90,radius:3}];
    if(i!==5) candidates.push({x,y,radius:2,pulse:{x,y,score:52,radius:2,ratio:1.2,angle:0,clean:true}});
    rows.push({t:i/30,primary,centered:true,candidates},{t:i/30+1/60,duplicate:true});
  }
  const points=resolve(rows,480);
  assert.equal(points.length,22);
  for(const p of points) {
    const i=Math.round(p.t*60);
    assert.equal(!!p.duplicateExposure,!!(i%2));
    assert.equal(p.x,130+12*Math.floor(i/2));
    assert.equal(p.y,105);
    assert.ok(!p.diameterPx && !p.confidence);
  }
});

test('a middle-exposure track needs movement and separate image evidence to fill a gap',()=>{
  const {resolve}=require('../dist/assets/video-ball-path.js');
  function rows(dx,visiblePulse) {
    return Array.from({length:7},(_,i)=>{
      const x=120+i*dx, y=70, candidates=[];
      if(i>=2 && i<=4) {
        candidates.push({x,y,confidence:.82,temporalCenter:true});
        if(visiblePulse) candidates.push({x,y,radius:1,pulse:{x,y,radius:1,ratio:1.1,angle:0,clean:true,score:12}});
      }
      return {t:i/30,primary:null,centered:true,candidates};
    });
  }
  const path=resolve(rows(4,true),480);
  assert.deepEqual(path.map(p=>p.t),[2/30,3/30,4/30]);
  assert.ok(path.every(p=>p.temporalCenter && !p.diameterPx));
  assert.equal(resolve(rows(4,false),480).length,0);
  assert.equal(resolve(rows(0,true),480).length,0);
});

test('duplicate-aware association retains measured alternatives through a reflection and avoids inferred points on gaps',()=>{
  const {resolve}=require('../dist/assets/video-ball-path.js');
  const rows=[];
  for(let i=0;i<8;i++) {
    const t=i/30, x=80+i*4, primary=i===4 ? {x:185,y:110,confidence:.94} : {x,y:48,confidence:.92};
    const candidates=[primary,{x:x+.1,y:48,radius:5,appearance:85}];
    rows.push({t,primary,candidates,centered:i>0 && i<7},{t:t+1/60,duplicate:true});
  }
  const selected=resolve(rows,320);
  assert.equal(selected.length,16);
  assert.equal(selected.filter(p=>p.duplicateExposure).length,8);
  for(let i=0;i<selected.length;i++) assert.ok(Math.abs(selected[i].x-(80+4*Math.floor(i/2)))<.3);
  rows[8]={t:rows[8].t,candidates:[],primary:null};
  assert.equal(resolve(rows,320).filter(p=>p.t>=4/30 && p.t<5/30).length,0);
});

test('independently sampled small-ball recordings preserve the original neural centres',()=>{
  const {resolve}=require('../dist/assets/video-ball-path.js');
  const primary={x:34.2,y:26.1,confidence:.91};
  const rows=Array.from({length:12},(_,i)=>({t:i/120,primary,candidates:[
    primary,{x:32+i*3,y:28,appearance:65,radius:2}]}));
  const result=resolve(rows,512);
  assert.equal(result.length,rows.length);
  assert.ok(result.every(p=>p.x===primary.x && p.y===primary.y));
});

test('a low-rate clip suppresses isolated flashes and jitter on a stationary marking',()=>{
  const {resolve}=require('../dist/assets/video-ball-path.js');
  const rows=Array.from({length:30},(_,i)=>{
    const flash=i===2 || (i>=7 && i<15);
    const moving=i>=19 && i<=26;
    if(!flash && !moving) return {t:i/25,primary:null,candidates:[]};
    const x=moving ? 45+8*(i-19) : (i===2 ? 180 : 120+i%2);
    const primary={x,y:80,confidence:.94};
    return {t:i/25,primary,candidates:[primary,{x,y:80,appearance:96,radius:4}]};
  });
  const observed=resolve(rows,320);
  assert.deepEqual(observed.map(p=>Math.round(p.t*25)),[19,20,21,22,23,24,25,26]);
});

test('native diameter uses opposed image edges and rejects elongated or low-contrast candidates',()=>{
  const {discSize}=require('../dist/assets/video-ball-path.js');
  function image(rx,ry,contrast) {
    const width=96,height=96,data=new Uint8ClampedArray(width*height*4);
    for(let y=0;y<height;y++) for(let x=0;x<width;x++) {
      const distance=Math.hypot((x-48)/rx,(y-48)/ry);
      const value=65+contrast/(1+Math.exp((distance-1)*rx*2.8));
      const i=(y*width+x)*4;
      data[i]=data[i+1]=data[i+2]=value;data[i+3]=255;
    }
    return {width,height,data};
  }
  const sharp=discSize(image(12,12,140),49,47,10);
  assert.ok(Math.abs(sharp.diameterPx-24)<1.2);
  assert.ok(sharp.diameterSigmaPx>=1.4);
  assert.equal(discSize(image(18,8,140),48,48,10),null);
  assert.equal(discSize(image(12,12,12),48,48,10),null);
  assert.equal(discSize(image(12,12,140),2,2,10),null);
});

test('three independent exposures localise a travelling streak and reject a bright stripe moving across it',async()=>{
  const {resolve}=require('../dist/assets/video-ball-path.js');
  const {width,height}={width:480,height:270};
  async function measure(includeBall) {
    let reply,frameIndex=0;
    class Tensor {
      constructor(type,data,dims) {Object.assign(this,{data,dims});}
      dispose() {}
    }
    const heat=new Float32Array(135*240);
    const ort={Tensor,env:{wasm:{}},InferenceSession:{async create(){return {async run() {
      // A high neural score follows the stripe in every exposure.
      heat.fill(-30);heat[70*240+Math.round((80+frameIndex*3)/2)]=5;
      return {heatmap:new Tensor('float32',heat,[1,135,240])};
    }}}}};
    const self={postMessage:msg=>{reply=msg;}};
    vm.runInNewContext(fs.readFileSync(require.resolve('../dist/assets/video-ai-worker.js'),'utf8'),
      {ort,self,importScripts(){},Math,Number,Uint8Array});
    await self.onmessage({data:{action:'load',ball:'ball',wasm:'wasm',mjs:'mjs'}});
    const rows=[];
    for(frameIndex=0;frameIndex<12;frameIndex++) {
      const data=new Uint8ClampedArray(width*height*4).fill(75);
      function paint(x,y,value) {data.fill(value,4*(y*width+x),4*(y*width+x)+3);}
      const shoeX=80+frameIndex*3;
      for(let y=124;y<157;y++)for(let x=shoeX-18;x<shoeX+18;x++)
        paint(x,y,Math.abs(x-shoeX)<2 && Math.abs(y-141)<13?230:45);
      if(includeBall==='long' && frameIndex<8) {
        const cx=55+52*frameIndex,cy=92;
        for(let dy=-2;dy<=2;dy++)for(let dx=-21;dx<=21;dx++)
          if((dx/21)**2+(dy/2.4)**2<=1)paint(cx+dx,cy+dy,170);
      } else if(includeBall===true) {
        const cx=200+frameIndex*7,cy=95+Math.round(.13*(frameIndex-5)**2);
        for(let dy=-2;dy<=2;dy++)for(let dx=-5;dx<=5;dx++)
          if((dx/5)**2+(dy/2.2)**2<=1)paint(cx+dx,cy+dy,155);
      }
      await self.onmessage({data:{action:'ball',frame:{width,height,data},t:frameIndex/30,detailed:true}});
      assert.ifError(reply.error);
      const e=reply.value;
      if(e.preceding) {
        rows.at(-1).candidates.push(...e.preceding);rows.at(-1).centered=!!e.centered;
      }
      if(frameIndex>=6) {
        assert.equal(e.delayed.t,(frameIndex-3)/30);
        rows[frameIndex-3].candidates.push(...e.delayed.candidates);
      }
      rows.push({t:frameIndex/30,candidates:[...e.candidates],primary:e.primary});
    }
    return resolve(rows,width);
  }
  const points=await measure(true);
  assert.ok(points.length>=9);
  for(const p of points) {
    const i=Math.round(p.t*30);
    assert.ok(Math.abs(p.x-(200+i*7))<1 && Math.abs(p.y-(95+Math.round(.13*(i-5)**2)))<1);
    assert.equal(p.diameterPx,null);
  }
  assert.deepEqual(await measure(false),[]);
  const long=await measure('long');
  assert.ok(long.length>=5);
  for(const p of long) {
    assert.ok(Math.abs(p.x-(55+52*Math.round(p.t*30)))<1 && Math.abs(p.y-92)<1);
    assert.ok(!p.diameterPx);
  }
});

test('foreshortened motion can continue on measured discs only while a compact centre remains visible',()=>{
  const {resolve}=require('../dist/assets/video-ball-path.js');
  const positions=[80,87,93,98,102,105,107,108,109,111,114,118];
  const rows=positions.map((x,i)=>{
    const y=110, candidates=[{x:215+i*2,y:128,confidence:.91}];
    if(i<5)candidates.push({x,y,radius:1.4,pulse:{x,y,score:34,radius:1.4,ratio:1.2,angle:0,clean:true}});
    if(i<9)candidates.push({x,y,radius:1.5,spot:60});
    return {t:i/30,primary:candidates[0],centered:true,candidates};
  });
  const path=resolve(rows,480);
  assert.deepEqual(path.map(p=>p.x),positions.slice(0,9));
  assert.ok(path.slice(5).every(p=>!p.diameterPx && !p.confidence));
});


test('cross-modal recovery requires high network scores on three independent exposures',()=>{
  const {resolve}=require('../dist/assets/video-ball-path.js');
  function sample(scores) {
    const positions=[[320,128],[314,136],[307,150]];
    return Array.from({length:8},(_,i)=>{
      const candidates=[];
      if(i>=2 && i<=4) {
        const [x,y]=positions[i-2];
        candidates.push({x,y,radius:3,pulse:{x,y,radius:3,ratio:i===2?1.2:2,score:20,angle:0,clean:true}},
          {x,y,confidence:scores[i-2]});
      }
      return {t:i/30,centered:true,candidates};
    });
  }
  assert.equal(resolve(sample([.82,.91,.86]),480).length,3);
  assert.equal(resolve(sample([.82,.91,.31]),480).length,0);
});
