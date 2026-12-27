// node tests/validate-video-events.cjs /path/to/openttgames [--check] [--assets path/to/dist/assets]
// Extract test_2.zip and test_3.zip into matching subdirectories. Score the
// complete annotation timelines, including clips too short for a flight.
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const directory=process.argv[2],index=process.argv.indexOf('--assets');
if(!directory) throw Error('Pass a directory containing test_2 and test_3 annotations.');
const assets=index<0?path.join(__dirname,'../dist/assets'):path.resolve(process.argv[index+1]);
const G=require(path.join(assets,'video-geometry.js'));
const P=require(path.join(assets,'physics.js'));
const E=require(path.join(assets,'video-events.js'));
// Manual native-pixel corners on each fixed camera. No event or ball
// diameter is supplied to either the detector or the physical fit.
const corners={
  test_2:[[556,518],[354,636],[1482,658],[1344,536]],
  test_3:[[554,518],[354,634],[1486,658],[1342,534]]
};
function evaluate(name) {
  const read=kind=>JSON.parse(fs.readFileSync(path.join(directory,name,kind+'_markup.json'),'utf8'));
  const labels=Object.entries(read('events')).filter(([,e])=>e==='bounce').map(([frame])=>+frame);
  const points=Object.entries(read('ball')).filter(([,p])=>p.x>=0 && p.y>=0 && p.x<1920 && p.y<1080)
    .map(([frame,p])=>({frame:+frame,t:frame/120,u:p.x,v:p.y}));
  const cal=G.calibrate(corners[name],1920,1080);
  assert.ok(cal.camera);
  const {events,groups}=E.analyze(points,cal,{width:1920,height:1080});
  const bounces=events.filter(o=>o.event==='bounce');
  const remaining=new Set(labels);
  for(const o of bounces) for(const key of [o.frame,o.frame-1,o.frame+1]) {
    if(remaining.delete(key)) break;
  }
  const matched=labels.length-remaining.size;
  const accepted=G.fitPhysicalGroups(cal,groups).filter(f=>f.accepted);
  const errors=[];
  for(const point of points) {
    const flight=accepted.find(f=>point.t>=f.samples[0].t-1e-9 && point.t<=f.samples.at(-1).t+1e-9);
    if(!flight) continue;
    const [u,v]=G.project(cal,P.atTime(flight.samples,point.t).p);
    errors.push(Math.hypot(point.u-u,point.v-v));
  }
  errors.sort((a,b)=>a-b);
  return {name,labels:labels.length,matched,unmatched:bounces.length-matched,
    acceptedFlights:accepted.length,visiblePoints:points.length,acceptedPoints:errors.length,
    residualP90Px:errors[Math.floor(.9*errors.length)],residualOver8Px:errors.filter(e=>e>8).length};
}
const clips=Object.keys(corners).map(evaluate);
console.log(JSON.stringify({clips,method:'OpenTTGames annotated centres at 120 fps. Bounce matches within one frame, one to one. Reprojection residuals on covered input frames measure consistency, not held-out 3D accuracy.'},null,2));
if(process.argv.includes('--check')) {
  const sum=key=>clips.reduce((s,c)=>s+c[key],0);
  assert.equal(sum('labels'),59);
  assert.ok(sum('matched')>=46 && sum('unmatched')===0);
  assert.ok(sum('acceptedPoints')>=910 && sum('residualOver8Px')<=2);
  assert.ok(clips.every(c=>c.acceptedPoints>0 && c.residualP90Px<5));
}
