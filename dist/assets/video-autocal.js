// Select a fixed-camera metric table from independent frame detections.
(function (global) {
  'use strict';
  const G = global ? global.RubberVideoGeometry : require('./video-geometry.js');
  const P = global ? global.RubberPhysics : require('./physics.js');
  const median = values => {
    const a = values.slice().sort((x,y) => x-y), middle = Math.floor(a.length/2);
    return a.length%2 ? a[middle] : (a[middle-1]+a[middle])/2;
  };
  const rotate = (q,k) => q.slice(k).concat(q.slice(0,k));
  const distance = (a,b) => Math.hypot(a[0]-b[0],a[1]-b[1]);

  function ordered(q,width,height) {
    if (!Array.isArray(q) || q.length!==4 || !q.every(p => Array.isArray(p) &&
        p.length===2 && p.every(Number.isFinite) && p[0]>=0 && p[0]<width && p[1]>=0 && p[1]<height)) return null;
    const turns=q.map((a,i)=>{
      const b=q[(i+1)%4],c=q[(i+2)%4];
      return (b[0]-a[0])*(c[1]-b[1])-(b[1]-a[1])*(c[0]-b[0]);
    });
    // The table is observed from above. Preserve the first edge when reversing winding.
    if (turns.every(n=>n<0)) return q;
    if (turns.every(n=>n>0)) return [q[1],q[0],q[3],q[2]];
    return null;
  }

  // In nearly side-on and end-on images both assignments of the short edge
  // can admit convincing pinhole cameras. The physical net runs across the
  // short axis. Look for its projected top band at the known net height.
  function netEvidence(frame,cal) {
    const {width:w,height:h,data}=frame;
    const a=G.project(cal,[0,-P.TABLE.halfWidth,P.TABLE.net]);
    const b=G.project(cal,[0,P.TABLE.halfWidth,P.TABLE.net]);
    if (!a || !b) return 0;
    const len=distance(a,b), step=Math.max(.75,Math.max(w,h)/850);
    if (len<16*step) return 0;
    const nx=(a[1]-b[1])/len*step, ny=(b[0]-a[0])/len*step;
    // At a shallow projected angle the net cord can coincide with the painted
    // doubles stripe. Its brightness is then weak evidence for the baseline
    // direction. Measure their normal separation in the image.
    const top=G.project(cal,[0,0,P.TABLE.net]),foot=G.project(cal,[0,0,0]);
    const separation=top && foot ? Math.abs((top[0]-foot[0])*nx+(top[1]-foot[1])*ny)/step : 0;
    const weight=.55+.45*Math.min(1,separation/(4*step));
    const index=(x,y)=>4*(Math.round(y)*w+Math.round(x));
    const colourDistance=(i,j)=>Math.hypot(data[i]-data[j],data[i+1]-data[j+1],data[i+2]-data[j+2])/Math.sqrt(3);
    let best=0;
    // One coherent offset handles a few pixels of corner error. A bright
    // advertising edge with different colours on either side has low ridge score.
    for (let off=-8; off<=8; off++) {
      let sum=0, marked=0, count=0;
      for (let i=0; i<30; i++) {
        const f=.12+.76*i/29,x=a[0]+(b[0]-a[0])*f+nx*off,y=a[1]+(b[1]-a[1])*f+ny*off;
        if (x<6*step || y<6*step || x>w-1-6*step || y>h-1-6*step) continue;
        const k=index(x,y),lo=index(x-nx*5,y-ny*5),hi=index(x+nx*5,y+ny*5);
        const ridge=(colourDistance(k,lo)+colourDistance(k,hi)-colourDistance(lo,hi))/2;
        sum+=Math.min(60,ridge);
        if (ridge>15) marked++;
        count++;
      }
      if(count>=24) best=Math.max(best,(sum+25*marked)/(85*count));
    }
    return best*weight;
  }

  // A dark, glossy playing surface may be detected as one partial blue patch.
  // On a foreshortened table, use its long visible rails to scan across the
  // surface and fit the two shorter boundaries from many independent rows.
  function extendVisibleEnds(frame,input) {
    const {width:w,height:h,data}=frame;
    const shift=distance(input[0],input[1])+distance(input[2],input[3])>
      distance(input[1],input[2])+distance(input[3],input[0]) ? 1 : 0;
    const q=rotate(input,shift);
    if(Math.min(distance(q[0],q[3]),distance(q[1],q[2])) <
       1.45*Math.max(distance(q[0],q[1]),distance(q[2],q[3]))) return null;
    const mix=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t);
    const rgb=(x,y)=>{
      const k=4*(Math.round(y)*w+Math.round(x));
      return [data[k],data[k+1],data[k+2]];
    };
    const chroma=p=>p.map(value=>value/(15+Math.max(...p)));
    const interior=[];
    for(let r=.20;r<.83;r+=.13) for(let s=.15;s<.90;s+=.10) {
      const uv=mix(mix(q[0],q[1],r),mix(q[3],q[2],r),s);
      interior.push(chroma(rgb(...uv)));
    }
    const paint=[0,1,2].map(i=>median(interior.map(p=>p[i])));
    if(Math.max(paint[1],paint[2])-paint[0]<.18) return null;
    const isTable=p=>Math.max(...p)>27 && Math.hypot(...chroma(p).map((x,i)=>x-paint[i]))<.39;
    const sides=[[],[]], step=Math.max(1,w/1200);
    for(let row=1;row<=29;row++) {
      const t=.07+.86*row/30;
      const endpoints=[mix(q[0],q[1],t),mix(q[3],q[2],t)],len=distance(...endpoints);
      for(let side=0;side<2;side++) {
        const a=endpoints[side],b=endpoints[1-side],dx=(a[0]-b[0])/len,dy=(a[1]-b[1])/len;
        let inside=0,outside=0,edge=0;
        for(let d=-len*.27;d<=w*.20;d+=step) {
          const x=a[0]+dx*d,y=a[1]+dy*d;
          if(x<2 || y<2 || x>w-3 || y>h-3) break;
          if(isTable(rgb(x,y))) {inside++;outside=0;continue;}
          if(!inside) continue;
          if(!outside) edge=d-step*.5;
          // Bridge small scratches, markings and the mesh before accepting an exit.
          if(++outside*step<Math.max(7,w*.012)) continue;
          if(inside>=6) {
            const innerEdge=edge;
            for(let extra=step; extra<w*.01; extra+=step) {
              const sample=rgb(a[0]+dx*(innerEdge+extra),a[1]+dy*(innerEdge+extra));
              const lo=Math.min(...sample),hi=Math.max(...sample);
              if(lo<90 || hi-lo>hi*.33) break;
              edge=innerEdge+extra;
            }
            sides[side].push([t,a[0]+dx*edge,a[1]+dy*edge]);
          }
          break;
        }
      }
    }
    function boundaryLine(points) {
      let best=[];
      for(let i=0;i<points.length;i++) for(let k=i+1;k<points.length;k++) {
        const a=points[i],b=points[k];
        if(b[0]-a[0]<.25) continue;
        const dx=b[1]-a[1],dy=b[2]-a[2],len=Math.hypot(dx,dy);
        if(len<4) continue;
        const inliers=points.filter(p=>Math.abs(dx*(p[2]-a[2])-dy*(p[1]-a[1]))/len<Math.max(1.6,w*.002));
        if(inliers.length>best.length) best=inliers;
      }
      if(best.length<14 || best.at(-1)[0]-best[0][0]<.48) return null;
      const x=best.reduce((s,p)=>s+p[1],0)/best.length,y=best.reduce((s,p)=>s+p[2],0)/best.length;
      let xx=0,yy=0,xy=0;
      for(const p of best) {xx+=(p[1]-x)**2;yy+=(p[2]-y)**2;xy+=(p[1]-x)*(p[2]-y);}
      const angle=Math.atan2(2*xy,xx-yy)/2;
      return {x,y,dx:Math.cos(angle),dy:Math.sin(angle)};
    }
    const lines=sides.map(boundaryLine);
    if(lines.some(s=>!s)) return null;
    function intersection(a,b,line) {
      const dx=b[0]-a[0],dy=b[1]-a[1],den=dx*line.dy-dy*line.dx;
      if(Math.abs(den)<.12*Math.hypot(dx,dy)) return null;
      const t=((line.x-a[0])*line.dy-(line.y-a[1])*line.dx)/den;
      return [a[0]+t*dx,a[1]+t*dy];
    }
    const result=[intersection(q[0],q[3],lines[0]),intersection(q[1],q[2],lines[0]),
      intersection(q[1],q[2],lines[1]),intersection(q[0],q[3],lines[1])];
    if(result.some((p,i)=>!p || distance(p,q[i])>w*.21)) return null;
    return ordered(rotate(result,4-shift),w,h);
  }

  // A hull can join a blue apron, the undercarriage and a patch of flooring.
  // A playing surface has one dominant chromaticity even across a lighting gradient.
  function coherentPaint(frame,q) {
    const colours=[];
    for(let row=1;row<=9;row++) for(let col=1;col<=9;col++) {
      const t=row/10,u=col/10;
      const at=axis=>(1-t)*((1-u)*q[0][axis]+u*q[1][axis])+t*((1-u)*q[3][axis]+u*q[2][axis]);
      const i=4*(Math.round(at(1))*frame.width+Math.round(at(0)));
      const r=frame.data[i],g=frame.data[i+1],b=frame.data[i+2],sum=r+g+b+1;
      colours.push([r/sum,g/sum,b/sum]);
    }
    const paint=[0,1,2].map(k=>median(colours.map(p=>p[k])));
    return colours.filter(p=>Math.hypot(p[0]-paint[0],p[1]-paint[1],p[2]-paint[2])<.10).length>=colours.length*.58;
  }

  // Convert one thumbnail detection to native-pixel evidence. Retain no frame buffers.
  function observe(frame,detection,t,width,height) {
    if (!frame || !frame.data || frame.data.length!==frame.width*frame.height*4 || !detection) return null;
    const q=ordered(detection.corners,frame.width,frame.height);
    if (!q || !Number.isFinite(t) || !(width>0 && height>0)) return null;
    if(!detection.perimeter && !coherentPaint(frame,q)) return null;
    function measure(corners) {
      const cornerError=[];
      const evidence=[0,1].map(k=>{
        const cal=G.calibrate(rotate(corners,k),frame.width,frame.height);
        cornerError.push(cal.camera ? cal.camera.rmsPx/Math.max(frame.width,frame.height) : null);
        return cal.camera ? netEvidence(frame,cal) : 0;
      });
      return {t,corners:corners.map(([u,v])=>[u*width/frame.width,v*height/frame.height]),
        confidence:detection.confidence,perimeter:!!detection.perimeter,netEvidence:evidence,cornerError};
    }
    const original=measure(q);
    // A measured four-line perimeter already supplies the outside of the markings.
    // Extending a complete table by colour can pull a rail onto a shirt or apron.
    if(detection.perimeter) return original;
    const refined=extendVisibleEnds(frame,q);
    if(refined) {
      const alternative=measure(refined);
      if(Math.max(...alternative.netEvidence)>=Math.max(.32,Math.max(...original.netEvidence)-.06)) return alternative;
    }
    return original;
  }

  // Normalize the inherent 180-degree ambiguity. Choose the closer-looking end
  // for end-on views, or the screen-left player when the ends are level.
  function chooseEnd(q) {
    const ys=q.map(p=>p[1]), height=Math.max(...ys)-Math.min(...ys);
    const dy=(q[0][1]+q[1][1]-q[2][1]-q[3][1])/2;
    const flip=Math.abs(dy)>.24*height ? dy<0 : q[0][0]+q[1][0]>q[2][0]+q[3][0];
    return flip ? rotate(q,2) : q;
  }

  function align(reference,q) {
    let best;
    for(let shift=0;shift<4;shift++) {
      const aligned=rotate(q,shift),distances=aligned.map((p,i)=>distance(p,reference[i]));
      const rms=Math.hypot(...distances)/2;
      if(!best || rms<best.rms) best={q:aligned,rms,max:Math.max(...distances),shift};
    }
    return best;
  }

  function select(proposals,width,height) {
    const base={ok:false,reason:'no-table',corners:[],cal:null,t:null,firstT:null,lastT:null,support:0};
    if(!Array.isArray(proposals) || !Number.isFinite(width) || !Number.isFinite(height) || !(width>0 && height>0)) return base;
    let samples=[];
    for(const p of proposals) {
      if (!p || !Number.isFinite(p.t) || !Number.isFinite(p.confidence) || p.confidence<.50 || p.confidence>1) continue;
      const q=ordered(p.corners,width,height);
      if(q && !samples.some(s=>Math.abs(s.t-p.t)<.001)) samples.push({...p,q});
    }
    if(!samples.length) return base;
    // Distractors can recur throughout a shot (e.g. a blue advertisement).
    // Exclude them from consensus when a playable table has visual support.
    const verified=samples.filter(p=>p.netEvidence && Math.max(...p.netEvidence)>=.32);
    if(verified.length) samples=verified;
    const scale=Math.max(width,height);
    // Build consensus about the same physical corners irrespective of detector
    // numbering. The maximum error prevents averaging an occluded far corner
    // from another camera together with three apparently compatible corners.
    function neighborhood(anchor) {
      return samples.map(p=>({...align(anchor.q,p.q),sample:p}))
        .filter(m=>m.rms<=scale*.014 && m.max<=scale*.030);
    }
    const candidates=samples.map(neighborhood).sort((a,b)=>b.length-a.length ||
      median(a.map(m=>m.rms))-median(b.map(m=>m.rms)));
    const group=candidates[0], support=group.length;
    const members=new Set(group.map(m=>m.sample));
    const other=candidates.find(row=>row.length>=2 && row.every(m=>!members.has(m.sample)));
    // Reject competing, equally consistent camera views before attaching a 3D
    // trajectory to the wrong section of the video.
    const firstT=Math.min(...group.map(m=>m.sample.t)),lastT=Math.max(...group.map(m=>m.sample.t));
    const consensus=Array.from({length:4},(_,i)=>[0,1].map(j=>median(group.map(m=>m.q[i][j]))));
    // Choose the frame whose individual corner proposal best represents the fit.
    const discrepancy=m=>Math.hypot(...m.q.map((p,i)=>distance(p,consensus[i])));
    const representative=group.reduce((a,b)=>discrepancy(a)<=discrepancy(b)?a:b);
    const timing={t:representative.sample.t,firstT,lastT,support};
    const pending=(reason, corners=consensus, plane=null)=>({...base,...timing,reason,corners,
      cal:plane ? {ok:true,reason,plane,camera:null} : null});
    if (other) return pending('camera-change');
    if (support<2) return pending('single-frame');
    const confidence=median(group.map(m=>m.sample.confidence));
    const fits=[0,1].map(axis=>{
      // A partially occluded far edge can recur in several frames. Combine
      // accurate visible-edge proposals when at least two independent views
      // better satisfy the metric rectangle. Errors are in units of image width.
      const error=m=>m.sample.cornerError?.[(axis+m.shift)%2];
      const measured=group.filter(m=>Number.isFinite(error(m)));
      const bestError=Math.min(...measured.map(error));
      const sharp=measured.filter(m=>error(m)<=Math.max(.0011,2*bestError));
      const q=sharp.length>=2 ? Array.from({length:4},(_,i)=>
        [0,1].map(j=>median(sharp.map(m=>m.q[i][j])))) : consensus;
      const corners=chooseEnd(rotate(q,axis));
      const cal=G.calibrate(corners,width,height);
      // A short-axis swap changes which predicted net was tested on each frame.
      const evidence=group.map(m=>m.sample.netEvidence?.[(axis+m.shift)%2]).filter(Number.isFinite);
      const net=evidence.length?median(evidence):null;
      return {corners,cal,net};
    });
    const possible=fits.filter(f=>f.cal.camera);
    if(!possible.length) return pending(fits[0].cal.reason || 'camera-mismatch',fits[0].corners,fits[0].cal.plane);
    possible.sort((a,b)=>(b.net ?? 0)-(a.net ?? 0));
    const best=possible[0],otherFit=possible[1];
    if(otherFit && (best.net===null || best.net<.35 || best.net-(otherFit.net ?? 0)<.15))
      return pending('ambiguous-baseline',best.corners);
    // Strong visual boundary evidence can support an oblique, geometrically
    // unique camera even if the net has very little contrast. A simple blue
    // quadrilateral with no supporting line or net is too weak for automatic 3D.
    if((best.net!==null && best.net<.16) || (confidence<.65 && (best.net===null || best.net<.32)))
      return pending('weak-table',best.corners);
    return {...timing,ok:true,reason:null,corners:best.corners,cal:best.cal};
  }

  const api={observe,select};
  if(typeof module==='object' && module.exports) module.exports=api;
  if(global) global.RubberVideoAutoCal=api;
})(typeof window!=='undefined'?window:null);
