// node tests/capture-video-highlights.cjs videos/ results/ [dist/] [dev|check|audit|test]
// Read one local BV....mp4 per source. Optional sidecars contain split and clip_sha256.
'use strict';
const {readFile,writeFile,readdir,mkdir}=require('node:fs/promises');
const path=require('node:path');
const {createHash}=require('node:crypto');
const assert=require('node:assert/strict');
const {measureBatch}=require('./validate-video-ball-broadcast.cjs');

async function main() {
  const [input,output,dist='dist',split]=process.argv.slice(2);
  if(!output)throw Error('Expected input video directory and capture directory');
  if(path.resolve(input)===path.resolve(output))throw Error('Keep video metadata and captures separate');
  if(split && !['dev','check','audit','test'].includes(split))throw Error('Expected dev, check, audit or test');
  const jobs=Number(process.env.BENCH_JOBS||1);
  if(!Number.isSafeInteger(jobs) || jobs<1)throw Error('BENCH_JOBS must be a positive integer');
  await mkdir(output,{recursive:true});
  const observer=await readFile(path.join(__dirname,'../model/ball-tracking/observe-broadcast.js'),'utf8');
  const sources=(await readdir(input)).filter(s=>/^BV[0-9a-zA-Z]{10}\.mp4$/.test(s));
  if(!sources.length)throw Error('No BV videos found');
  const hash=data=>createHash('sha256').update(data).digest('hex');
  const assets={};
  for(const name of (await readdir(path.join(dist,'assets'))).sort()) {
    if(/^video-.*\.js$|\.onnx$/.test(name))assets[name]=hash(await readFile(path.join(dist,'assets',name)));
  }
  const done=new Set(await readdir(output));
  function run() {
    let current;
    return measureBatch(path.resolve(dist),async r=>{
      if(r) {
        const {source,file,sha256,start}=current;
        assert.equal(r.page.progress,'100%',source);
        assert.equal(r.page.tableBackend,'ai',source);
        assert.ok(r.qa.inputFrames>0 && r.qa.inputFrames===r.frames.length,source);
        assert.equal(r.qa.ranges.length,r.qa.cameras.length,source);
        await writeFile(path.join(output,file),JSON.stringify({source,sha256,assets,...r})+'\n');
        console.log(source,Date.now()-start,r.frames.length,r.cameras.length,r.qa.fits.length);
      }
      while(sources.length) {
        const source=sources.shift(),file=source.replace(/\.mp4$/,'.json');
        const meta=await readFile(path.join(input,file),'utf8').then(JSON.parse,e=>{
          if(e.code!=='ENOENT')throw e;
          if(split)throw Error('Split selection requires a metadata sidecar for '+source);
          return {};
        });
        if(split && meta.split!==split)continue;
        const video=await readFile(path.join(input,source)),sha256=hash(video);
        if(meta.clip_sha256)assert.equal(sha256,meta.clip_sha256);
        if(done.has(file)) {
          const prior=JSON.parse(await readFile(path.join(output,file),'utf8'));
          assert.equal(prior.sha256,sha256,'Stale capture for '+source);
          assert.deepEqual(prior.assets,assets,'Build changed. Use a fresh output directory.');
          continue;
        }
        current={source,file,sha256,start:Date.now()};
        return video;
      }
    },observer);
  }
  await Promise.all(Array.from({length:Math.min(jobs,sources.length)},run));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
