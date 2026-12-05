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
});
