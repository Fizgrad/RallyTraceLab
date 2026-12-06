// Associate measured heatmap peaks and moving discs within one camera shot.
(() => {
  'use strict';

  function candidates(frame, width) {
    const all=frame.candidates || [];
    const neural=all.filter(p=>Number.isFinite(p.confidence));
    const list=neural.map(p=>({...p,primary:p===frame.primary ||
      (frame.primary && Math.hypot(p.x-frame.primary.x,p.y-frame.primary.y)<1)}));
    if(frame.primary) {
      const best=list.find(p=>p.primary);
      if(!best) list.push({...frame.primary,primary:true});
      else if(frame.primary.diameterPx) {best.diameterPx=frame.primary.diameterPx;best.diameterSigmaPx=frame.primary.diameterSigmaPx;}
    }
    for(const disc of all.filter(p=>p.appearance>0)) {
      let near=null, distance=Infinity;
      for(const p of list) {
        if(!p.confidence) continue;
        const d=Math.hypot(p.x-disc.x,p.y-disc.y);
        if(d<distance && d<Math.max(width*.004,disc.radius*.95)) {distance=d;near=p;}
      }
      if(near) {
        if(!(near.appearance>=disc.appearance)) {
          near.appearance=disc.appearance;near.radius=disc.radius;
          if(disc.diameterPx) {near.diameterPx=disc.diameterPx;near.diameterSigmaPx=disc.diameterSigmaPx;}
          // Tiny balls are best localised on the trained subpixel heatmap.
          if(disc.radius>=width*.005) {near.x=disc.x;near.y=disc.y;}
        }
      } else list.push({...disc});
    }
    return list;
  }

  // At tutorial frame rates a single flash, stationary logo or moving highlight
  // can resemble a ball. Look for a locally consistent run of measured centres.
  function hasMotionSupport(frames, points, index, width) {
    const point=points[index], t=frames[index].t;
    const run=[{point,t}];
    const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
    for(const direction of [-1,1]) {
      let last=point, lastTime=t, gaps=0;
      for(let j=index+direction;frames[j] && Math.abs(j-index)<=5;j+=direction) {
        const next=points[j], nextTime=frames[j].t, dt=Math.abs(nextTime-lastTime);
        if(dt>.15 || Math.abs(nextTime-t)>.25) break;
        if(!next) {
          if(++gaps>=2) break;
          continue;
        }
        if(distance(last,next)>width*(.010+2.65*dt)) break;
        run.push({point:next,t:nextTime});
        last=next; lastTime=nextTime; gaps=0;
      }
    }
    if(run.length<3) return false;
    run.sort((a,b)=>a.t-b.t);
    const radius=point.radius || width*.003;
    const travelFromPoint=Math.max(...run.map(sample=>distance(sample.point,point)));
    if(travelFromPoint<Math.max(width*.009,1.4*radius)) return false;
    // Motion blobs alone also follow knuckles and lettering. Without a network
    // detection on this track, require a longer independently visible passage.
    const corroborated=run.some(sample=>sample.point.confidence>=.46);
    if(!corroborated && (run.at(-1).t-run[0].t<.08 || travelFromPoint<Math.max(width*.04,5*radius))) return false;
    for(let j=1;j<run.length-1;j++) {
      const a=run[j-1],b=run[j],c=run[j+1], ratio=(c.t-b.t)/(b.t-a.t);
      const err=Math.hypot(c.point.x-b.point.x-ratio*(b.point.x-a.point.x),
                           c.point.y-b.point.y-ratio*(b.point.y-a.point.y));
      const travel=distance(b.point,c.point)+ratio*distance(a.point,b.point);
      if(err<Math.max(width*.005,radius)+.4*travel) return true;
    }
    return false;
  }

  // Trace the best sequence, including an explicit gap. A gap emits no point.
  // A second-order motion penalty can be exceeded at a bounce or racket contact.
  function resolve(rows,width) {
    const frames=[];
    for(const row of rows) {
      if(row.duplicate && frames.length) {frames.at(-1).copies.push(row.t);continue;}
      frames.push({t:row.t,original:row.primary,choices:candidates(row,width),copies:[]});
    }
    let previous=[];
    const layers=[];
    for(let i=0;i<frames.length;i++) {
      const {t,choices}=frames[i];
      const dt=i?t-frames[i-1].t:0, last=previous;
      previous=[...choices,null].map(point=>{
        const lowRatePair=dt>=1/42 && dt<=1/12;
        const shape=point?Math.min(2.3,(point.appearance||0)/49)*(lowRatePair ? 2 : 1):0;
        const confidence=point?.confidence || 0;
        // A weak heatmap alone must not fill an empty interval.
        const emission=point ? shape+1.55*confidence+(point.primary ? .22 : 0)-1.05 : 0;
        let score=i?-Infinity:emission, parent=-1;
        for(let j=0;j<last.length;j++) {
          const prior=last[j],a=prior.point,b=point;
          let cost=0;
          if(a && b) {
            const d=Math.hypot(b.x-a.x,b.y-a.y)/width;
            if(dt<=0 || dt>.15 || d>.014+3.6*dt) continue;
            cost=.51-1.5*d/(.013+2*dt);
            // At lower camera rates a nearly motionless marking on a player
            // can outscore a blurred travelling ball over many exposures.
            if(lowRatePair) {
              const gate=Math.max(width*.002,.75*Math.min(a.radius||2,b.radius||2));
              cost-=2.6*Math.max(0,1-d*width/gate);
            }
            const prev=i>1?layers[i-2][prior.parent]?.point:null;
            if(prev) {
              const ratio=dt/(frames[i-1].t-frames[i-2].t);
              const err=Math.hypot(b.x-a.x-ratio*(a.x-prev.x),b.y-a.y-ratio*(a.y-prev.y))/width;
              cost+=.6-Math.min(1.9,err/(.003+.24*dt));
            }
          } else if(a || b) cost=-1.05;
          const candidate=prior.score+cost+emission;
          if(candidate>score) {score=candidate;parent=j;}
        }
        return {point,score,parent};
      });
      layers.push(previous);
    }
    if(!layers.length) return [];
    let k=0;
    for(let j=1;j<previous.length;j++) if(previous[j].score>previous[k].score) k=j;
    const chosen=new Array(frames.length);
    for(let i=layers.length-1;i>=0;i--) {
      const node=layers[i][k];
      chosen[i]=node.point;k=node.parent;
    }
    const path=[];
    for(let i=0;i<frames.length;i++) {
      const frame=frames[i], first=Math.max(0,i-5), last=Math.min(frames.length,i+6);
      let repeats=0, largeDiscs=0;
      const intervals=[];
      for(let j=first;j<last;j++) {
        if(frames[j].copies.length) repeats++;
        if(j>first) intervals.push(frames[j].t-frames[j-1].t);
        const p=chosen[j];
        if(p?.appearance>42 && p.radius>width*.009 && p.confidence>=.46) largeDiscs++;
      }
      intervals.sort((a,b)=>a-b);
      const cadence=intervals[Math.floor(intervals.length/2)];
      const lowRate=intervals.length>=4 && cadence>=1/42 && cadence<=1/12;
      // The single-centre heatmap is calibrated on small fast balls. Prefer it
      // unless exposures repeat, the source cadence is low, or large discs agree
      // with the network, where an independent appearance track is warranted.
      const enhanced=lowRate || repeats>=Math.ceil((last-first)*.27) || largeDiscs>=Math.ceil((last-first)*.55);
      const p=enhanced?chosen[i]:frame.original;
      if(!p || (!p.primary && !(p.appearance>=22) && !(p.confidence>=.46))) continue;
      if(lowRate && !hasMotionSupport(frames,chosen,i,width)) continue;
      path.push({...p,t:frame.t});
      for(const t of frame.copies) path.push({...p,t,duplicateExposure:true});
    }
    return path.sort((a,b)=>a.t-b.t);
  }
  // Recover a size only from visible sharp edges of a nearly circular disc.
  // Robust angular fitting allows a net thread or a table stripe to intersect it.
  function discSize(frame,cx,cy,seed) {
    if(!(seed>=3) || !Number.isFinite(cx+cy+seed)) return null;
    const {data,width,height}=frame, n=24;
    const pixel=4*(Math.round(cy)*width+Math.round(cx));
    if(data[pixel]>=250 && data[pixel+1]>=250 && data[pixel+2]>=250) return null;
    const lim=Math.ceil(2.2*seed+3), step=.5;
    if(cx<=lim+2 || cy<=lim+2 || cx+lim+2>=width || cy+lim+2>=height) return null;
    function luma(x,y) {
      const xx=Math.floor(x),yy=Math.floor(y),fx=x-xx,fy=y-yy,i=(yy*width+xx)*4,j=i+width*4;
      const at=k=>data[k]*.299+data[k+1]*.587+data[k+2]*.114;
      return (at(i)*(1-fx)+at(i+4)*fx)*(1-fy)+(at(j)*(1-fx)+at(j+4)*fx)*fy;
    }
    const median=arr=>{const s=arr.slice().sort((a,b)=>a-b),i=s.length>>1;return s.length%2?s[i]:(s[i-1]+s[i])/2;};
    const edges=[];
    for(let j=0;j<n;j++) {
      const angle=j*2*Math.PI/n,dx=Math.cos(angle),dy=Math.sin(angle), samples=[];
      for(let r=0;r<=lim;r+=step) samples.push(luma(cx+r*dx,cy+r*dy));
      const darkening=k=>(samples[k-2]-samples[k+2])/2;
      let kBest=0,sBest=0;
      for(let k=Math.max(4,Math.floor(seed*.40/step));k<samples.length-5;k++) {
        const s=darkening(k);
        if(s>sBest) {sBest=s;kBest=k;}
      }
      if(sBest<7 || samples[kBest-4]-samples[kBest+4]<24) continue;
      const a=darkening(kBest-1),b=darkening(kBest+1),den=a+b-2*sBest;
      const delta=den<-.01 ? Math.max(-.5,Math.min(.5,(a-b)/(2*den))) : 0;
      const r=(kBest+delta)*step;
      edges.push({j,x:r*dx,y:r*dy});
    }
    if(edges.length<18) return null;
    let ox=0,oy=0,r=median(edges.map(p=>Math.hypot(p.x,p.y)));
    let kept=[];
    for(let pass=0;pass<4;pass++) {
      const rows=edges.map(p=>{
        const x=p.x-ox,y=p.y-oy,d=Math.hypot(x,y);
        return {...p,dx:x/d,dy:y/d,offset:d-r};
      });
      const dev=median(rows.map(p=>Math.abs(p.offset)));
      const gate=Math.min((pass? .27:.48)*r+1,Math.max(1.3,dev*2.8));
      kept=rows.filter(p=>Math.abs(p.offset)<=gate);
      if(kept.length<18) return null;
      // Recenter by opposed arc radii. Opposites cancel the radius itself.
      const byAngle=new Map(kept.map(p=>[p.j,p]));
      let xx=0,xy=0,yy=0,bx=0,by=0,pairs=0;
      for(let j=0;j<n/2;j++) {
        const a=byAngle.get(j),b=byAngle.get(j+n/2);
        if(!a || !b) continue;
        const z=(a.offset-b.offset)/2,dx=(a.dx-b.dx)/2,dy=(a.dy-b.dy)/2;
        xx+=dx*dx;xy+=dx*dy;yy+=dy*dy;bx+=dx*z;by+=dy*z;pairs++;
      }
      const det=xx*yy-xy*xy;
      if(pairs<8 || det<1) return null;
      ox+=(yy*bx-xy*by)/det;oy+=(xx*by-xy*bx)/det;
      r=median(kept.map(p=>Math.hypot(p.x-ox,p.y-oy)));
    }
    if(r<3.3 || Math.hypot(ox,oy)>Math.max(3.4,r*.38) || r>seed*1.98) return null;
    const residuals=kept.map(p=>Math.abs(Math.hypot(p.x-ox,p.y-oy)-r)).sort((a,b)=>a-b);
    const p90=residuals[Math.floor(residuals.length*.90)],d=2*r;
    if(median(residuals)>.55+.035*r || p90>.85+.08*r) return null;
    return {diameterPx:d,diameterSigmaPx:Math.max(1.4,.09*d,2.5*p90)};
  }

  const api={resolve,discSize};
  if(typeof window!=='undefined') window.RubberVideoBallPath=api;
  if(typeof module==='object' && module.exports) module.exports=api;
})();
