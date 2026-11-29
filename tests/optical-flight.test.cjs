const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const F=require('../dist/assets/optical-flight.js');
const samples={};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../dist/assets/optical-samples.js'),'utf8'),{window:samples});
const rotate=([x,y,z])=>[-y,x,z];

function compare(id,modify=()=>{}) {
  const sample=samples.RubberOpticalSamples[id];
  const csv=['t,x,y,z',...sample.rows.map(([t,...p])=>[t,...rotate(p)].join(','))].join('\n');
  const track=F.parseTrack(csv);
  modify(track);
  return F.compare(track,rotate(sample.spin));
}

test('bundled optical records retain the measured misses in local CSV comparisons',()=>{
  const a=compare('000'),b=compare('170');
  assert.ok(Math.abs(a.landingError-.06306)<.0001 && Math.abs(a.postError-.09391)<.0001);
  assert.equal(b.landingError,null);assert.ok(b.observedBounce && !b.predictedBounce);
  assert.ok(Math.abs(b.postError-.38429)<.0001);
});

test('new observations after initialization do not feed back into the predicted flight',()=>{
  const original=compare('001');
  const shifted=compare('001',track=>track.slice(7).forEach(s=>{s.p[1]+=.05;}));
  assert.deepEqual(shifted.initial,original.initial);
  assert.deepEqual(shifted.path,original.path);
  assert.notEqual(shifted.postError,original.postError);
});

test('CSV import refuses empty cells and non-increasing or under-sampled initial times',()=>{
  const csv=Array.from({length:11},(_,i)=>i*.008+',1,0,.3').join('\n');
  assert.doesNotThrow(()=>F.parseTrack('t,x,y,z\n'+csv));
  for(const invalid of [csv.replace('1,0,.3','1,,.3'),csv.replace('.008,','0,'),csv.replace('0.048','0.0601')])
    assert.throws(()=>F.parseTrack('t,x,y,z\n'+invalid));
});

test('a measured table setting changes rebound without changing the predicted first landing',()=>{
  const P=require('../dist/assets/physics.js'),sample=samples.RubberOpticalSamples['000'];
  const track=sample.rows.map(([t,...p])=>({t,p:rotate(p)})),w=rotate(sample.spin);
  const base=F.compare(track,w),soft=F.compare(track,w,{...P.defaults,tableE:.5});
  assert.deepEqual(base.predictedBounce,soft.predictedBounce);
  assert.ok(Math.abs(soft.postError-base.postError)>.01);
});
