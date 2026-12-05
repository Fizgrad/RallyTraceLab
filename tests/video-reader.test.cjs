const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

function decoder() {
  let advances=0,disposals=0;
  const track={
    canDecode:async()=>true,getDisplayWidth:async()=>640,getDisplayHeight:async()=>360,
    getFirstTimestamp:async()=>.25
  };
  class Input {
    getPrimaryVideoTrack() {return track;}
    dispose() {disposals++;}
  }
  class CanvasSink {
    async *canvases() {
      const canvas={};
      for(let i=0;i<3;i++) {
        canvas.index=i;advances++;
        yield {canvas,timestamp:.25+i/120};
      }
    }
  }
  const window={VideoDecoder:true,RubberVideoMedia:{Input,CanvasSink,BlobSource:class {}}};
  const code=fs.readFileSync(require.resolve('../dist/assets/video-reader.js'),'utf8');
  vm.runInNewContext(code,{window,performance,setTimeout});
  const read=(signal,inspect)=>window.RubberVideoReader.read({}, {videoWidth:640,videoHeight:360},0,0,1,signal,inspect);
  return {read,get advances(){return advances;},get disposals(){return disposals;}};
}

test('the pooled canvas holds its frame until asynchronous inference has finished',async()=>{
  const source=decoder(),seen=[];
  const done=await source.read(new AbortController().signal,async(canvas,t)=>{
    const before=canvas.index;
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(canvas.index,before);
    assert.ok(Math.abs(t-before/120)<1e-9);
    seen.push(before);
  });
  assert.equal(done,true);
  assert.deepEqual(seen,[0,1,2]);
  assert.equal(source.disposals,1);
});

test('aborting an in-flight frame releases the source without advancing or retrying it',async()=>{
  const source=decoder(),task=new AbortController();
  const done=await source.read(task.signal,async()=>{
    task.abort();
    await new Promise(resolve=>setImmediate(resolve));
  });
  assert.equal(done,false);
  assert.equal(source.disposals,1);
  assert.equal(source.advances,1);
});

test('application inference errors propagate without retrying an already decoded frame',async()=>{
  const source=decoder();
  await assert.rejects(source.read(new AbortController().signal,async()=>{throw Error('inspection failed');}),/inspection failed/);
  assert.equal(source.disposals,1);
  assert.equal(source.advances,1);
});
