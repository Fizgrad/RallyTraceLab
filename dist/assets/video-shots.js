// Partition the source timeline before applying any metric camera to observations.
(() => {
  'use strict';
  function sameTable(a,b,threshold) {
    return a.corners.every(([x,y])=>b.corners.some(([u,v])=>Math.hypot(x-u,y-v)<=threshold));
  }
  function partition(proposals,cuts,start,end,width,height) {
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
      const batches=[];
      for(let j=0;j<samples.length;j++) {
        const p=samples[j],last=batches.at(-1),prev=last?.at(-1),next=samples[j+1];
        if(prev && !sameTable(prev,p,threshold) && next && next.t-prev.t<1.3 && sameTable(prev,next,threshold)) continue;
        if(prev && p.t-prev.t<=1.55 && sameTable(prev,p,threshold) && sameTable(last[0],p,threshold*1.5)) last.push(p);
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
    return ranges;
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
