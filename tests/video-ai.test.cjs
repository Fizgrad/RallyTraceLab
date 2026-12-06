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
    return {heatmap:new Tensor('float32',values,[1,135,240])};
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
});

test('duplicate-aware association retains measured alternatives through a reflection and avoids inferred points on gaps',()=>{
  const {resolve}=require('../dist/assets/video-ball-path.js');
  const rows=[];
  for(let i=0;i<8;i++) {
    const t=i/30, x=80+i*4, primary=i===4 ? {x:185,y:110,confidence:.94} : {x,y:48,confidence:.92};
    const candidates=[primary,{x:x+.1,y:48,radius:5,appearance:85}];
    rows.push({t,primary,candidates},{t:t+1/60,duplicate:true});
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
