// Partition the source timeline before applying any metric camera to observations.
(() => {
  'use strict';
  function sameTable(a,b,threshold) {
    return a.corners.every(([x,y])=>b.corners.some(([u,v])=>Math.hypot(x-u,y-v)<=threshold));
  }
  // A gradual zoom can move each corner less than the frame-wide cut
  // tolerance while substantially changing the scale of a distant table.
  // Require two measurements at the new scale. Translation and corner
  // numbering leave the mean squared distance from the centroid unchanged.
  function zoomed(anchor,current,next) {
    if(![anchor,current,next].every(p=>p?.perimeter && !p.inherited &&
       p.netEvidence?.some(score=>score>=.45)))return false;
    function spread({corners:q}) {
      const cx=q.reduce((s,p)=>s+p[0],0)/4,cy=q.reduce((s,p)=>s+p[1],0)/4;
      return Math.sqrt(q.reduce((s,[x,y])=>s+(x-cx)**2+(y-cy)**2,0)/4);
    }
    const a=spread(anchor),b=spread(current),c=spread(next);
    return Math.abs(a-b)>Math.max(4,a*.065) && (c-a)/(b-a)>.7 && Math.abs(c-b)<b*.05;
  }
  // If two independently observed complete perimeters agree across an occlusion,
  // a smaller rectangle sharing their baseline can be the near half up to the net.
  function partialTable(full,partial,tolerance) {
    const a=full.corners,b=partial.corners;
    const area=q=>Math.abs(q.reduce((s,p,i)=>s+p[0]*q[(i+1)%4][1]-p[1]*q[(i+1)%4][0],0));
    const ratio=area(b)/area(a);
    if(!(ratio>.20 && ratio<.80)) return false;
    const shared=a.map(p=>b.some(v=>Math.hypot(p[0]-v[0],p[1]-v[1])<tolerance));
    if(!shared.some((v,i)=>v && shared[(i+1)%4])) return false;
    return b.every(p=>{
      const sides=a.map((v,i)=>{
        const dx=a[(i+1)%4][0]-v[0],dy=a[(i+1)%4][1]-v[1];
        return (dx*(p[1]-v[1])-dy*(p[0]-v[0]))/Math.hypot(dx,dy);
      });
      return sides.every(d=>d>=-tolerance) || sides.every(d=>d<=tolerance);
    });
  }
  function partition(proposals,cuts,start,end,width,height,edgeChecks=[]) {
    const threshold=Math.max(6,Math.hypot(width,height)*.017);
    const ranges=[];
    let probe=0;
    function add(a,b,items=[]) {
      if(b>a) ranges.push({start:a,end:b,proposals:items});
    }
    const boundaries=[start,...cuts.filter(t=>t>start && t<end),end];
    for(let i=1;i<boundaries.length;i++) {
      const lo=boundaries[i-1],hi=boundaries[i], samples=[];
      while(probe<proposals.length && (proposals[probe].t<hi || i===boundaries.length-1)) {
        samples.push(proposals[probe++]);
      }
      let before=null,afterIndex=0;
      const full=samples.filter(p=>p.perimeter && p.netEvidence?.some(v=>v>=.32));
      const usable=samples.filter(p=>{
        while(afterIndex<full.length && full[afterIndex].t<=p.t) before=full[afterIndex++];
        const after=full[afterIndex];
        return p.perimeter || !before || !after || after.t-before.t>1.55 ||
          !sameTable(before,after,threshold*1.5) || !partialTable(before,p,threshold*1.25);
      });
      const batches=[];
      for(let j=0;j<usable.length;j++) {
        const p=usable[j],last=batches.at(-1),prev=last?.at(-1),next=usable[j+1];
        if(prev && !sameTable(prev,p,threshold) && next && next.t-prev.t<1.3 && sameTable(prev,next,threshold)) continue;
        if(prev && p.t-prev.t<=1.55 && sameTable(prev,p,threshold) && sameTable(last[0],p,threshold*1.5) &&
           !(last.length>=2 && zoomed(last[0],p,next))) last.push(p);
        else batches.push([p]);
      }
      let cursor=lo;
      for(let j=0;j<batches.length;j++) {
        const batch=batches[j],first=batch[0].t,last=batch.at(-1).t;
        const a=!j && first-lo<=.55 ? lo : first;
        const b=j===batches.length-1 && hi-last<=.8 ? hi : Math.min(hi,last+.001);
        add(cursor,a);add(a,b,batch);cursor=b;
      }
      add(cursor,hi);
    }
    if(!edgeChecks.length) return ranges;
    // Rail checks can extend either side of an already measured camera across
    // an empty range. They do not add geometry votes or cross a camera cut.
    const checks=edgeChecks.slice().sort((a,b)=>a.t-b.t);
    let index=0;
    const tolerance=Math.max(2.5,Math.min(5,Math.hypot(width,height)*.006));
    function extend(gap,range,sequence,before) {
      const boundary=before?'end':'start',linked=before?'start':'end';
      if(!range || cuts.includes(gap[boundary])) return;
      const anchors=range.proposals.filter(p=>p.perimeter && p.netEvidence?.some(v=>v>.32));
      if(anchors.length<2 || anchors.every(p=>p.inherited)) return;
      const closest=before?anchors[0]:anchors.at(-1);
      for(const check of sequence) {
        if(Math.abs(check.t-range[linked])>(check.occluded?.26:.18)) break;
        if((before && !check.occluded) || check.t<gap.start || check.t>=gap.end) continue;
        const source=anchors.find(p=>p.t===check.sourceT);
        if(!source || !sameTable(source,check,tolerance) || !sameTable(closest,check,tolerance)) continue;
        gap[boundary]=range[linked]=before?check.t:Math.min(gap.end,check.t+.001);
        if(check.occluded) range.occlusionConfirmed=true;
      }
    }
    for(let j=0;j<ranges.length;j++) {
      const gap=ranges[j];
      if(gap.proposals.length) continue;
      while(index<checks.length && checks[index].t<gap.start) index++;
      const items=[];
      while(index<checks.length && checks[index].t<gap.end) items.push(checks[index++]);
      extend(gap,ranges[j-1],items,false);
      extend(gap,ranges[j+1],items.reverse(),true);
    }
    return ranges.filter(r=>r.end>r.start);
  }

  // A hard picture change is corroborated across many independent image regions.
  function signature(frame) {
    const out=new Uint8Array(12*8*3),{width,height,data}=frame;
    for(let y=0,j=0;y<8;y++) for(let x=0;x<12;x++) {
      const i=4*(Math.floor(height*(y+.5)/8)*width+Math.floor(width*(x+.5)/12));
      out[j++]=data[i];out[j++]=data[i+1];out[j++]=data[i+2];
    }
    return out;
  }
  function change(a,b) {
    if(!a) return 0;
    let changed=0,total=0;
    for(let i=0;i<a.length;i+=3) {
      const diff=(Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2]))/3;
      if(diff>25) changed++; total+=diff;
    }
    if(changed>48 && total/96>32) return 2;
    // A smaller jump prompts an immediate table check before declaring a cut.
    return changed>=8 && total/96>6 ? 1 : 0;
  }
  const api={partition,sameTable,signature,change};
  if(typeof window!=='undefined') window.RubberVideoShots=api;
  if(typeof module!=='undefined' && module.exports) module.exports=api;
})();
