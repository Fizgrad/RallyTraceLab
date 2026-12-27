// node tests/validate-video-bilibili.cjs [--assets path/to/dist/assets] [--check]
// Use the repository's Bilibili annotations without downloading the videos.
'use strict';
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const index=process.argv.indexOf('--assets');
const assets=index<0?path.join(__dirname,'../dist/assets'):path.resolve(process.argv[index+1]);
const G=require(path.join(assets,'video-geometry.js'));
const P=require(path.join(assets,'physics.js'));
const E=require(path.join(assets,'video-events.js'));

// The supplied CSVs contain one physical line per record. Source titles
// and visibility notes can contain commas or doubled quotes.
function csv(name) {
  const raw=fs.readFileSync(path.join(__dirname,'../model/ball-tracking',name),'utf8');
  const [header,...lines]=raw.trim().split(/\r?\n/);
  const keys=header.split(',');
  return lines.map(line=>{
    const fields=Array.from((','+line).matchAll(/,(?:"((?:[^"]|"")*)"|([^,]*))/g),
      m=>m[2]??m[1].replaceAll('""','"'));
    assert.equal(fields.length,keys.length,name);
    return Object.fromEntries(keys.map((key,i)=>[key,fields[i]]));
  });
}

function* sequences() {
  const seen=new Set(),order=['near_left','near_right','far_right','far_left'];
  for(const collection of ['broadcast','hundred','two-hundred']) {
    const broadcast=collection==='broadcast';
    const sources=csv(broadcast?'broadcast-clips.csv':collection+'/sources.csv');
    const labels=csv(broadcast?'broadcast-labels.csv':collection+'/labels.csv');
    for(const source of sources) {
      const clip=source.clip_id??source.bvid,bvid=source.source_bvid??source.bvid;
      // Keep distinct time clips of a broadcast. Do not count paired crops
      // or the same BV in another annotation set a second time.
      if(source.paired_with || (!broadcast && seen.has(bvid))) continue;
      const width=+source.source_width_px,height=+source.source_height_px;
      const frames=new Map(),balls=[];
      for(const o of labels) {
        if((o.clip_id??o.bvid)!==clip || o.status!=='visible') continue;
        const t=+(o.clip_pts_s??o.t),frame=+(o.clip_frame_0based??o.frame);
        const u=+(o.u_px??o.u),v=+(o.v_px??o.v);
        if(o.landmark==='ball_center') balls.push({frame,t,u,v});
        else {
          if(!frames.has(t)) frames.set(t,{});
          frames.get(t)[o.landmark]=[u,v];
        }
      }
      const views=[...frames].filter(([,view])=>order.every(key=>view[key]));
      if(!views.length) continue;
      const runs=[];
      for(const point of balls.sort((a,b)=>a.t-b.t)) {
        const previous=runs.at(-1)?.at(-1);
        if(!previous || point.frame!==previous.frame+1 || point.t-previous.t>.08) runs.push([]);
        runs.at(-1).push(point);
      }
      for(const points of runs) {
        if(points.length<5) continue;
        assert.equal(+(source.source_sar??1),1,'Need to convert non-square pixels first');
        const mid=points[Math.floor(points.length/2)].t;
        const [,view]=views.sort(([a],[b])=>Math.abs(a-mid)-Math.abs(b-mid))[0];
        seen.add(bvid);
        yield {bvid,clip,split:source.split,width,height,points,corners:order.map(k=>view[k])};
      }
    }
  }
}

function measure(g,cal,train,target) {
  const {groups}=E.analyze(train,cal,{width:g.width,height:g.height});
  const fits=G.fitPhysicalGroups(cal,groups).filter(f=>f.ok);
  for(const f of fits) if(f.depthOffset) {
    assert.ok(!f.accepted && !f.spinSearch.identifiable && f.qualityIssues.includes('no-scale'));
  }
  const tolerance=Math.max(3,.0082*Math.hypot(g.width,g.height));
  const errors=[];
  for(const point of target) {
    const f=fits.find(f=>point.t>=f.samples[0].t-1e-9 && point.t<=f.samples.at(-1).t+1e-9);
    if(!f) continue;
    const [u,v]=G.project(cal,P.atTime(f.samples,point.t).p);
    errors.push(Math.hypot(u-point.u,v-point.v));
  }
  return {total:target.length,covered:errors.length,hits:errors.filter(e=>e<=tolerance).length,
    accepted:fits.filter(f=>f.accepted).length,retries:fits.filter(f=>f.depthOffset).length};
}
function sum(rows,key) {
  return rows.reduce((n,row)=>n+row[key],0);
}
function tally(rows) {
  return Object.fromEntries(['total','covered','hits','accepted','retries'].map(k=>[k,sum(rows,k)]));
}
const data=[...sequences()],records=[];
for(const g of data) {
  const cal=G.calibrate(g.corners,g.width,g.height);
  if(!cal.camera) continue;
  const full=measure(g,cal,g.points,g.points);
  // Four disjoint folds over interior points. Repeat event detection and
  // reconstruction without each fold. Neither stage sees its coordinates.
  const folds=[];
  for(let k=0;k<4;k++) {
    const held=g.points.filter((_,i)=>i>0 && i<g.points.length-1 && i%4===k);
    if(held.length) folds.push(measure(g,cal,g.points.filter(o=>!held.includes(o)),held));
  }
  const held=tally(folds);
  assert.equal(held.total,full.total-2);
  records.push({clip:g.clip,split:g.split,frame:g.points[0].frame,full,held});
}
const summary=rows=>({sequences:rows.length,full:tally(rows.map(r=>r.full)),held:tally(rows.map(r=>r.held))});
const all=summary(records);
const splits=Object.fromEntries([...new Set(records.map(r=>r.split))].map(key=>
  [key,summary(records.filter(r=>r.split===key))]));
console.log(JSON.stringify({sources:new Set(data.map(g=>g.bvid)).size,sequences:data.length,
  uncalibrated:data.length-records.length,all,splits,records:process.argv.includes('--details')?records:undefined,
  method:'Manual corners and centres. Hits include provisional projections within 0.82% of the source diagonal (minimum 3 px). Missing projections are misses. The four folds count fit instances separately. No 3D reference or detector is used.'},null,2));
if(process.argv.includes('--check')) {
  assert.equal(data.length,88);
  assert.ok(all.full.hits>=450 && all.held.hits>=310);
  assert.ok(all.full.retries>0);
}
