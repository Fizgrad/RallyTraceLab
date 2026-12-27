// Image evidence for end-on tables with two visible, converging white sidelines.
(function (root) {
  'use strict';
  const sub=(a,b)=>[a[0]-b[0],a[1]-b[1]];
  const cross=(a,b)=>a[0]*b[1]-a[1]*b[0];
  const mix=(a,b,t)=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];
  const area=q=>Math.abs(cross(sub(q[2],q[0]),sub(q[3],q[1])))/2;
  const centre=q=>mix(mix(q[0],q[2],.5),mix(q[1],q[3],.5),.5);
  function contains(q,p) {
    const sides=q.map((a,i)=>cross(sub(q[(i+1)%4],a),sub(p,a)));
    return sides.every(d=>d>=0) || sides.every(d=>d<=0);
  }
  const distinct=(a,b)=>!contains(a,centre(b)) && !contains(b,centre(a));
  const largerTable=(a,b)=>area(a)>area(b) && distinct(a,b);

  // A crop may remove one or two corners. Bound the extrapolation in both
  // image coordinates and distance along each rail. A cut through a whole
  // side must never count as evidence of the missing line.
  function visibleRange([x,y],[u,v],w,h) {
    let start=0,end=1;
    for(const [a,b,size] of [[x,u,w],[y,v,h]]) {
      if(a===b) {
        if(a<0 || a>=size) return [0,0];
        continue;
      }
      const s=-a/(b-a),t=(size-a)/(b-a);
      start=Math.max(start,Math.min(s,t));
      end=Math.min(end,Math.max(s,t));
    }
    return [start,end];
  }
  function supportedCrop(corners,w,h) {
    let outside=0;
    for(const [i,[x,y]] of corners.entries()) {
      if(x<0 || y<0 || x>=w || y>=h) outside++;
      if(x<-.22*w || y<-.22*h || x>1.22*w || y>1.22*h) return false;
      const [u,v]=corners[(i+1)%4];
      const [start,end]=visibleRange([x,y],[u,v],w,h);
      if(end-start<.25 || (end-start)*Math.hypot(u-x,v-y)<18) return false;
    }
    return outside<=2;
  }

  // Input is ordered by edge quality. Keep that ordering for competing fits
  // of the same table (e.g. an apron included by a mask), then compare the
  // projected playing areas of separate tables in the same pixel coordinates.
  function rankTables(candidates) {
    // Parallel tables can share image rows. The left rail of one and right
    // rail of the other sometimes form a spurious outline across the aisle.
    const regions=candidates.map(({corners:q})=>({q,size:area(q),mid:centre(q)}));
    const bySize=regions.slice().sort((a,b)=>a.size-b.size);
    function spansTables({q,size}) {
      let first=null;
      for(const other of bySize) {
        if(other.size>=size) break;
        if(!contains(q,other.mid)) continue;
        if(!first) first=other;
        else if(distinct(first.q,other.q)) return true;
      }
      return false;
    }
    const tables=[];
    for(const [i,item] of candidates.entries()) {
      if(tables.every(t=>distinct(t.corners,item.corners)) && !spansTables(regions[i])) tables.push(item);
    }
    return tables.sort((a,b)=>area(b.corners)-area(a.corners));
  }

  function detectAll(frame,mask=null) {
    // A grey foreground table can coexist with a blue table in the distance.
    const regular=[...trace(frame,mask,false),...trace(frame,mask,true)];
    // On a light blue court, the floor beside a dark sleeve can itself vote
    // for a white line. Refit from bright pixels alone and prefer the result
    // only when its finite, painted segments are better supported.
    const {width,height,data}=frame;
    let bright=0;
    for(let i=0;i<width*height*4;i+=4*19)
      if(data[i]>93 && Math.max(data[i+1],data[i+2])-data[i]>40)bright++;
    if(bright*19>width*height*.12) {
      const clear=trace(frame,mask,false,140).filter(p=>p.marking>=.55 &&
        regular.every(q=>distinct(p.corners,q.corners) || p.marking>q.marking+.02));
      if(clear.length)return rankTables([...clear,...regular]);
    }
    return rankTables(regular);
  }
  function detect(frame,mask=null) {
    return detectAll(frame,mask)[0] || null;
  }

  function normal(a,b,inside) {
    const [dx,dy]=sub(b,a), len=Math.hypot(dx,dy);
    const sign=dy*(inside[0]-a[0])-dx*(inside[1]-a[1])>0 ? 1 : -1;
    return [sign*dy/len,-sign*dx/len];
  }

  function edgePixels(frame,crop=false) {
    const {width:w,height:h,data}=frame;
    const gap=Math.max(2.5,Math.max(w,h)*.0045);
    const at=(x,y)=>{
      x=Math.round(x);y=Math.round(y);
      return x>=0 && x<w && y>=0 && y<h ? 4*(y*w+x) : -1;
    };
    const sample=(p,n,d)=>at(p[0]+d*n[0],p[1]+d*n[1]);
    // Subsampled chroma can turn a one-pixel white line cyan or blue.
    // For a crop use luma, and require a real transition to another material.
    const light=crop ? i=>(data[i]+2*data[i+1]+data[i+2])/4 : i=>Math.min(data[i],data[i+1],data[i+2]);
    const peak=i=>Math.max(data[i],data[i+1],data[i+2]);
    const contrast2=(i,j)=>(data[i]-data[j])**2+(data[i+1]-data[j+1])**2+(data[i+2]-data[j+2])**2;
    const same=(i,j)=>i>=0 && j>=0 && contrast2(i,j)<3*(11+.045*peak(i))**2;
    const paint=i=>i>=0 && (Math.max(data[i+1],data[i+2])-data[i]>7 || peak(i)<128 && peak(i)-light(i)<26);
    const white=i=>i>=0 && light(i)>84 && peak(i)-light(i)<Math.max(34,light(i)*(crop?.60:.36));
    function rail(point,n,d) {
      const i=sample(point,n,d);
      if(!white(i)) return 0;
      const flank=gap*1.45, inner=sample(point,n,d+flank), outer=sample(point,n,d-flank);
      if(!paint(inner) || outer<0 || contrast2(inner,outer)<39**2 || light(i)<light(inner)+19) return 0;
      if(crop && light(i)<light(outer)+9) {
        // The far marking can blend into a bright backdrop. Keep this
        // transition weak so a true ridge always wins the normal search.
        return light(i)>=light(outer)-10 && light(i)>light(inner)+40 &&
          same(inner,sample(point,n,d+2*flank)) ? 18 : 0;
      }
      if(light(i)<light(outer)+9) return 0;
      return light(i)-Math.max(light(inner),light(outer));
    }
    // A quantized normal offset can change a short segment's slope enough
    // to shift an off-screen intersection by several pixels. Measure its
    // outer half-height crossing against the local background.
    function crossing(p,n,d) {
      function value(s) {
        const x=p[0]+s*n[0],y=p[1]+s*n[1],i=Math.floor(x),j=Math.floor(y);
        if(i<0 || j<0 || i+1>=w || j+1>=h)return NaN;
        const k=4*(i+w*j),l=k+4*w,u=x-i,v=y-j;
        return (1-v)*((1-u)*light(k)+u*light(k+4))+v*((1-u)*light(l)+u*light(l+4));
      }
      const span=gap*1.45,outer=value(d-span),inner=value(d+span);
      let peak=value(d),pos=d;
      for(let k=-2;k<=2;k++) {
        const a=d+.5*k,b=value(a);
        if(b>peak){peak=b;pos=a;}
      }
      function halfHeight(sign,base) {
        const half=(peak+base)*.5;
        let last=peak;
        for(let k=.5;k<=span;k+=.5) {
          const v=value(pos+sign*k);
          if(v<=half && last>half)
            return pos+sign*(k-.5*(half-v)/(last-v));
          last=v;
        }
        return null;
      }
      const inside=halfHeight(1,inner);
      if(inside===null)return null;
      return {inside,outside:peak>=outer+24?halfHeight(-1,outer):null};
    }
    return {gap,sample,light,white,same,paint,rail,crossing:crop?crossing:null};
  }

  function continuingBaseline(pixels,start,end,inner) {
    const n=normal(start,end,inner), gap=pixels.gap;
    let hits=0;
    for(let j=1;j<=16;j++) {
      const p=mix(start,end,j/17);
      if([-gap*.6,0,gap*.6].some(d=>pixels.rail(p,n,d)>12)) hits++;
    }
    return hits>=7;
  }

  // A projective reflection, rather than a doubling of pixel distance. The
  // transverse vanishing point on each baseline is f/det (possibly infinite).
  function reflectedRail(a,b,c,d) {
    const u=sub(a,d),v=sub(b,c),e=sub(c,d),det=cross(u,v);
    const f0=cross(e,v),f1=cross(e,u),t0=2*f0/(f0+det),t1=2*f1/(f1+det);
    return t0>1.28 && t1>1.28 && t0<4 && t1<4 ? [mix(d,a,t0),mix(c,b,t1)] : null;
  }

  // A doubles stripe can be a near-perfect line fit, but it does not separate
  // the playing surface from the background. Sample on both sides, away from
  // the stripe itself. A few pixels of overshoot or an isolated shirt are not
  // a second tabletop. Look for a substantial strip of the same playing surface.
  function surfaceSplit(frame,corners,pixels=edgePixels(frame)) {
    const {gap:pixelGap,sample,light,white,same,paint}=pixels;
    // Low-resolution video often has a dark compression halo around the line.
    const gap=Math.max(4.8,pixelGap*1.4);
    let best=null;
    for(let side=0;side<4;side++) {
      const [a,b,c,d]=Array.from({length:4},(_,i)=>corners[(side+i)%4]);
      const n=normal(a,b,d);
      let near=0,wide=0,stripe=0,first=30,last=-1;
      for(let j=0;j<30;j++) {
        const t=.06+.88*(j+.5)/30,p=mix(a,b,t),q=mix(d,c,t);
        const depth=(q[0]-p[0])*n[0]+(q[1]-p[1])*n[1];
        if(depth<4*gap) continue;
        const inner=sample(p,n,gap),outer=sample(p,n,-gap);
        // A brown court and grey table can have similar intensity. The
        // opposite side of a doubles line must also look like table paint.
        if(!paint(inner) || !paint(outer) || !same(inner,outer) ||
           !same(inner,sample(p,n,Math.max(1.6*gap,.13*depth)))) continue;
        near++;
        for(const offset of [-gap*.5,0,gap*.5]) {
          const pixel=sample(p,n,offset);
          if(white(pixel) && light(pixel)>Math.max(light(inner),light(outer))+17) {stripe++;break;}
        }
        const beyond=sample(p,n,-Math.max(2.2*gap,.30*depth));
        if(!paint(beyond) || !same(inner,beyond)) continue;
        wide++;first=Math.min(first,j);last=j;
      }
      const continuous=near>=11 && last-first>=8 && wide>=7 && stripe>=6;
      // With a player on the other half, only the narrow strip may be visible.
      // Then require the painted baseline to continue outside this proposal.
      const extension=!continuous && near>=6 && (wide>=3 || stripe>=2) && reflectedRail(a,b,c,d);
      if(continuous || extension && (continuingBaseline(pixels,a,extension[0],b) ||
         continuingBaseline(pixels,b,extension[1],a))) {
        const strength=wide+stripe*.5;
        if(!best || strength>best.strength) best={side,strength};
      }
    }
    return best?.side ?? -1;
  }

  // Search only along the local normal. A candidate must have a bright stripe,
  // playing surface on its inside and different material on its outside.
  function fitRail(pixels,p,q,n,reach,partial=false) {
    const {gap,sample,light,white,rail}=pixels;
    const step=Math.max(.7,gap*.20), flank=gap*1.45;
    const hits=[];
    for(let j=0;j<32;j++) {
      const t=.04+.92*(j+.5)/32, point=mix(p,q,t);
      let best=null;
      for(let k=-Math.floor(reach/step);k<=Math.floor(reach/step);k++) {
        const offset=k*step,contrast=rail(point,n,offset),strength=contrast-2.1*Math.abs(offset);
        if(strength<=7 || (best && strength<=best.strength)) continue;
        if(pixels.crossing) {
          const edge=pixels.crossing(point,n,offset);
          if(edge)best={t,...edge,strength,ridge:contrast>20};
          continue;
        }
        const ridge=light(sample(point,n,offset));
        let edge=offset;
        for(let z=offset-step;z>=offset-flank;z-=step) {
          const i=sample(point,n,z);
          if(!white(i) || light(i)<ridge-42) break;
          edge=z;
        }
        best={t,d:edge-step*.5,strength};
      }
      if(best) hits.push(best);
    }
    if(pixels.crossing) {
      // The outer half-height shifts where a pale backdrop turns into dark
      // flooring. For short fragments use one robust stripe width measured
      // on the same rail, so that change cannot tilt an extrapolated line.
      const widths=hits.filter(h=>h.outside!=null).map(h=>h.inside-h.outside).sort((a,b)=>a-b);
      const width=widths.length>=5?widths[widths.length>>1]:1;
      const short=Math.hypot(...sub(p,q))<30*gap;
      for(const h of hits)h.d=short || h.outside==null?h.inside-width:h.outside;
    }
    const tolerance=Math.max(1.6,gap*.47);
    let group=[];
    for(let i=0;i<hits.length;i++) for(let j=i+1;j<hits.length;j++) {
      const m=hits[i],r=hits[j];
      if(r.t-m.t<(partial?.20:.34)) continue;
      const slope=(r.d-m.d)/(r.t-m.t),intercept=m.d-slope*m.t;
      if(Math.max(Math.abs(intercept),Math.abs(intercept+slope))>reach+tolerance) continue;
      const inliers=hits.filter(k=>Math.abs(k.d-intercept-slope*k.t)<tolerance);
      if(inliers.length>group.length) group=inliers;
    }
    if(group.length<8) return null;
    const span=group.at(-1).t-group[0].t;
    // With both ends occluded, require either widely separated inliers or a
    // dense, continuous segment long enough to constrain the line direction.
    if(group.length<10 || span<.48) {
      const dense=span*Math.hypot(...sub(p,q))>=12 && group.length>=span*31;
      if(!partial || (span<.8 && !dense)) return null;
    }
    const mt=group.reduce((sum,h)=>sum+h.t,0)/group.length, md=group.reduce((sum,h)=>sum+h.d,0)/group.length;
    const slope=group.reduce((sum,h)=>sum+(h.t-mt)*(h.d-md),0)/group.reduce((sum,h)=>sum+(h.t-mt)**2,0);
    const intercept=md-slope*mt;
    const origin=[p[0]+n[0]*intercept,p[1]+n[1]*intercept],dir=sub(q,p).map((value,k)=>value+n[k]*slope);
    return {origin,dir,first:group[0].t,last:group.at(-1).t,support:group.length/32,
      ridges:group.filter(p=>p.ridge).length};
  }

  // Use the predicted rail as a search window only, then fit an actual
  // paint-to-background boundary on the other side of the seam.
  function completePerimeter(frame,corners) {
    const pixels=edgePixels(frame),side=surfaceSplit(frame,corners,pixels);
    if(side<0) return corners;
    const [a,b,c,d]=Array.from({length:4},(_,i)=>corners[(side+i)%4]);
    const predicted=reflectedRail(a,b,c,d);
    if(!predicted) return null;
    const [p,q]=predicted,n=normal(p,q,a);
    const reach=Math.min(Math.max(frame.width,frame.height)*.052,.37*Math.max(Math.hypot(...sub(a,d)),Math.hypot(...sub(b,c))));
    const line=fitRail(pixels,p,q,n,reach);
    if(!line) return null;
    const {origin,dir}=line;
    function intersection(x,y) {
      const axis=sub(y,x),den=cross(axis,dir);
      if(Math.abs(den)<.16*Math.hypot(...axis)*Math.hypot(...dir)) return null;
      const t=cross(sub(origin,x),dir)/den,point=mix(x,y,t);
      if(t<1.25 || t>4.25) return null;
      return point[0]>1 && point[0]<frame.width-2 && point[1]>1 && point[1]<frame.height-2 ? point : null;
    }
    const aa=intersection(d,a),bb=intersection(c,b);
    if(!aa || !bb) return null;
    // At least one adjacent baseline must continue past the purported seam.
    // An unrelated white line in the background is not enough to widen the table.
    if(!continuingBaseline(pixels,a,aa,b) && !continuingBaseline(pixels,b,bb,a)) return null;
    const extended=corners.slice();
    extended[side]=aa;extended[(side+1)%4]=bb;
    return surfaceSplit(frame,extended)<0 ? extended : null;
  }

  // A person over a corner adds a diagonal to the visible convex hull. Keep
  // these extra vertices until we have found four independent painted rails.
  // Never infer a whole missing edge from a nominal aspect ratio or the net.
  function clippedPerimeter(frame,polygon,pixelArea,step,complete=false) {
    if(polygon.length<(complete?4:5)) return null;
    const {width:w,height:h}=frame;
    const touches=polygon.some(([x,y])=>Math.min(x,y,w-1-x,h-1-y)<2*step);
    const pixels=edgePixels(frame,touches || complete),reach=Math.min(32,2*step+2*pixels.gap);
    const edge=(p,i)=>sub(polygon[(i+1)%polygon.length],p);
    const edges=polygon.map(edge),lengths=edges.map(v=>Math.hypot(...v));
    const perimeter=lengths.reduce((a,b)=>a+b,0);
    const rails=[];
    for(const [i,p] of polygon.entries()) {
      const len=lengths[i];
      if(len<Math.max(15,step*4,touches?0:perimeter*.015)) continue;
      const [dx,dy]=edges[i],n=[-dy/len,dx/len];
      const line=fitRail(pixels,p,polygon[(i+1)%polygon.length],n,reach,true);
      if(line) rails.push(line);
    }
    if(rails.length<4) return null;
    // Several pieces of the same rail can appear either side of a post.
    // Recheck support against the entire reconstructed side in that case.
    function fit(lines,refit=touches || complete) {
      const corners=[];
      for(const [i,b] of lines.entries()) {
        const a=lines[(i+3)%4],den=cross(a.dir,b.dir);
        if(den<.18*Math.hypot(...a.dir)*Math.hypot(...b.dir)) return null;
        const t=cross(sub(b.origin,a.origin),b.dir)/den;
        const x=a.origin[0]+t*a.dir[0],y=a.origin[1]+t*a.dir[1];
        if(!touches && !(x>1 && x<w-2 && y>1 && y<h-2)) return null;
        corners.push([x,y]);
      }
      if(touches && (!supportedCrop(corners,w,h) || lines.filter(l=>l.ridges>=8).length<3))return null;
      const cropped=corners.some(([x,y])=>x<0 || y<0 || x>=w || y>=h);
      const fill=pixelArea/area(corners);
      // A narrow colour band often covers only part of the paint gradient.
      // A complete proposal is remeasured on all four rails below.
      if(fill<(complete?.44:.63) || fill>1.1) return null;
      // A low-resolution hull can split a cropped rail into several short
      // segments. Remeasure across the full visible interval before extending
      // that line beyond the picture. Never sample the image border as a rail.
      if((cropped || complete) && refit) {
        const measured=corners.map((p,i)=>{
          const q=corners[(i+1)%4],[a,b]=visibleRange(p,q,w,h);
          const n=normal(p,q,corners[(i+2)%4]);
          return fitRail(pixels,mix(p,q,a),mix(p,q,b),n,reach,true);
        });
        if(measured.some(l=>!l || l.support<.38))return null;
        return fit(measured,false);
      }
      const missing=[];
      let score=0;
      for(const [i,p] of corners.entries()) {
        const q=corners[(i+1)%4],axis=sub(q,p),len=Math.hypot(...axis);
        if(len<Math.max(17,step*5)) return null;
        // All four lines must bound the same component. In particular reject
        // an interior stripe or the net when the mask continues beyond it.
        // A dark post can join the colour mask and protrude at the net.
        // Allow one isolated tip near mid-edge, never a second surface or
        // an extension at a corner. The four rails must still be measured.
        let post=false;
        for(const v of polygon) {
          const delta=sub(v,p),outside=-cross(axis,delta)/len;
          if(outside<=reach)continue;
          const t=(axis[0]*delta[0]+axis[1]*delta[1])/(len*len);
          if(post || t<.30 || t>.70 || outside>Math.min(.09*len,2*reach))return null;
          post=true;
        }
        const line=lines[i],scale=Math.hypot(...line.dir)/len;
        const span=(line.last-line.first)*scale;
        if(span<.13 || (span<.26 && line.support<.85*(line.last-line.first))) return null;
        score+=line.support*Math.min(1,scale);
        if(p[0]<0 || p[1]<0 || p[0]>=w || p[1]>=h ||
           polygon.some((v,j)=>cross(edges[j],sub(p,v)) < -lengths[j]*Math.max(3*step,3*pixels.gap))) missing.push(i);
      }
      if(missing.length>(cropped?3:2) || score<(complete?2.15:1.65) ||
         surfaceSplit(frame,corners,touches || complete?edgePixels(frame):pixels)>=0) return null;
      return {corners,perimeter:true,cropped,occludedCorners:missing,marking:score/4,confidence:.6+.28*score/4};
    }
    let best=null;
    for(let a=0;a<rails.length-3;a++) for(let b=a+1;b<rails.length-2;b++)
      for(let c=b+1;c<rails.length-1;c++) for(let d=c+1;d<rails.length;d++) {
        const result=fit([rails[a],rails[b],rails[c],rails[d]]);
        if(result && (!best || result.marking>best.marking)) best=result;
      }
    // Do not trade a stronger intact outline for a weaker extrapolation.
    return complete || best?.occludedCorners.length ? best : null;
  }

  // A low spectator camera can project even the end lines almost horizontally.
  // Find the upper and lower silhouettes independently. A net stripe has the
  // same material on both sides, so it cannot vote as an exterior boundary.
  function oblique(frame) {
    const {width:w,height:h,data}=frame;
    if(w<160 || h<90)return [];
    const pix=edgePixels(frame,true),step=Math.max(2,Math.round(w/290));
    const flank=Math.round(pix.gap*1.45),stride=w*4,delta=stride*flank;
    const upper=[],lower=[];
    for(let x=step;x<w;x+=step)for(let y=flank;y<h-flank;y++) {
      const k=y*stride+4*x,l=pix.light(k);
      if(l<95 || !pix.white(k) || l<pix.light(k-stride) || l<=pix.light(k+stride))continue;
      const a=k-delta,b=k+delta;
      if(pix.same(a,b))continue;
      if(l>pix.light(a)+19 && l>pix.light(b)+9 && pix.paint(a))lower.push([x,y]);
      if(l>pix.light(b)+19 && l>pix.light(a)+9 && pix.paint(b))upper.push([x,y]);
    }
    const bin=Math.max(2,w/400),votes=new Uint16Array(Math.ceil((h+w)/bin)+2);
    function lines(points) {
      if(points.length<22 || points.length>2400)return [];
      const peaks=[];
      for(let j=-32;j<=32;j++) {
        const m=j/56;
        votes.fill(0);
        for(const [x,y] of points)votes[Math.round((y-m*(x-w/2)+w/2)/bin)]++;
        for(let i=1;i<votes.length-1;i++)if(votes[i]>=10 &&
           votes[i]>votes[i-1] && votes[i]>=votes[i+1])peaks.push({m,b:i*bin-w/2-m*w/2,n:votes[i]});
      }
      const lines=[];
      for(const {m,b} of peaks.sort((a,b)=>b.n-a.n).slice(0,100)) {
        const hits=points.filter(([x,y])=>Math.abs(y-m*x-b)<bin*1.15);
        let run=[],best=[];
        for(const p of hits) {
          if(run.length && p[0]-run.at(-1)[0]>w*.065) {
            if(run.length>best.length)best=run;
            run=[];
          }
          if(run.at(-1)?.[0]!==p[0])run.push(p);
        }
        if(run.length>best.length)best=run;
        if(best.length<10)continue;
        const lo=best[0][0],hi=best.at(-1)[0],span=hi-lo;
        if(span<w*.05 || best.length*step<span*.42)continue;
        const x=best.reduce((s,p)=>s+p[0],0)/best.length,y=best.reduce((s,p)=>s+p[1],0)/best.length;
        const slope=best.reduce((s,p)=>s+(p[0]-x)*(p[1]-y),0)/best.reduce((s,p)=>s+(p[0]-x)**2,0);
        if(lines.some(a=>Math.abs(a.m-slope)<.05 && Math.abs(a.m*x+a.b-y)<2*bin))continue;
        lines.push({m:slope,b:y-slope*x,lo,hi});
        if(lines.length===12)break;
      }
      return lines;
    }
    const crossAt=(l,r)=>{
      const x=(r.b-l.b)/(l.m-r.m);
      return [x,l.m*x+l.b];
    };
    function pairs(lines,sign) {
      const pairs=[];
      for(const l of lines)for(const r of lines) {
        if((r.m-l.m)*sign<.15 || l.lo>=r.hi)continue;
        const p=crossAt(l,r);
        if(l.lo<p[0]-w*.04 && r.hi>p[0]+w*.04 &&
           p[0]-l.hi<w*.13 && r.lo-p[0]<w*.13)pairs.push({l,r,p});
      }
      return pairs;
    }
    const tops=pairs(lines(upper),1),bottoms=pairs(lines(lower),-1);
    const quads=[];
    for(const top of tops)for(const bottom of bottoms) {
      if(bottom.p[1]-top.p[1]<h*.065 || Math.abs(bottom.p[0]-top.p[0])>w*.35)continue;
      if(bottom.l.m-top.l.m<.15 || top.r.m-bottom.r.m<.15)continue;
      const left=crossAt(top.l,bottom.l),right=crossAt(top.r,bottom.r);
      const q=[left,top.p,right,bottom.p];
      if(q.some(([x,y])=>x<2 || x>w-2 || y<2 || y>h-2) || right[0]-left[0]<w*.20)continue;
      if([top,bottom].some(({l,r,p})=>p[0]-left[0]<w*.06 || right[0]-p[0]<w*.06 ||
         left[0]<l.lo-w*.10 || right[0]>r.hi+w*.10))continue;
      const support=[top,bottom].reduce((sum,{l,r,p})=>sum+
        (Math.min(p[0],l.hi)-Math.max(left[0],l.lo))/(p[0]-left[0])+
        (Math.min(right[0],r.hi)-Math.max(p[0],r.lo))/(right[0]-p[0]),0);
      if(support>2.7)quads.push({q,support});
    }
    const result=[],tried=[];
    for(const {q} of quads.sort((a,b)=>b.support-a.support)) {
      if(tried.some(r=>r.every((p,i)=>Math.hypot(...sub(p,q[i]))<w*.023)))continue;
      tried.push(q);
      const fit=clippedPerimeter(frame,q,area(q),step,true);
      if(fit && fit.marking>=.59)result.push({...fit,isolated:true});
      if(tried.length>=8)break;
    }
    return result.sort((a,b)=>b.marking-a.marking);
  }

  function trace(frame,mask,allowNeutral,whiteFloor=93) {
    const {width:w,height:h,data}=frame;
    if(w<80 || h<60 || data.length!==w*h*4) return [];
    const rowStep=Math.max(1,Math.round(h/180)), dx=Math.max(2,Math.round(w*.012));
    const points=[[],[]];
    // A dark neutral surface is also used in competition. When its hue does
    // not distinguish it from the court, measure the contrast across the rail.
    function playingSide(i,j) {
      const r=data[i],g=data[i+1],b=data[i+2],hi=Math.max(r,g,b),lo=Math.min(r,g,b);
      if(Math.max(g,b)-r>6) return true;
      return allowNeutral && hi<126 && hi-lo<Math.max(27,hi*.22) &&
        Math.max(Math.abs(r-data[j]),Math.abs(g-data[j+1]),Math.abs(b-data[j+2]))>12;
    }
    // Accumulate centres of painted stripes with blue or green surface on the inside.
    for(let y=rowStep;y<h-rowStep;y+=rowStep) {
      for(let side=0;side<2;side++) {
        const offset=side ? -dx : dx, list=points[side];
        let start=0,weight=0;
        for(let x=dx;x<w-dx;x++) {
          const i=4*(y*w+x), j=i+4*offset;
          const light=Math.min(data[i],data[i+1],data[i+2]);

          const rise=light-Math.min(data[j],data[j+1],data[j+2]);
          const stripe=light>whiteFloor && Math.max(data[i],data[i+1],data[i+2])-light<Math.max(48,light*.56) &&
            playingSide(j,i-4*offset) && rise>30;
          if(stripe) {
            if(!weight) start=x;
            weight+=rise;
          } else if(weight) {
            if(x-start<=dx*1.9) list.push([side ? x-.5 : start-.5,y]);
            weight=0;
          }
        }
      }
    }
    const mid=h/2, bin=Math.max(2,w/235), minSpan=Math.max(18,h*.075);
    // An off-centre end camera can put both rails on the same side of vertical.
    // Estimate their slopes independently; the paired baselines must still converge.
    function lines(samples,sign) {
      if(samples.length<10) return [];
      const bins=Math.ceil((w+4*h)/bin)+2;
      const votes=new Uint16Array(bins), peaks=[];
      for(let v=-.75;v<3.8;v+=.045) {
        const slope=sign*v;
        votes.fill(0);
        for(const [x,y] of samples) votes[Math.round((x-slope*(y-mid)+2*h)/bin)]++;
        for(let i=1;i<bins-1;i++) {
          const score=votes[i];
          if(score*rowStep>minSpan*.52 && score>votes[i-1] && score>=votes[i+1])
            peaks.push({slope,c:i*bin-2*h,votes:score});
        }
      }
      peaks.sort((a,b)=>b.votes-a.votes);
      const out=[];
      for(const peak of peaks) {
        if(out.some(l=>Math.abs(l.slope-peak.slope)<.18 && Math.abs(l.c-peak.c)<bin*3)) continue;
        const close=samples.filter(([x,y])=>Math.abs(x-(peak.c+peak.slope*(y-mid)))<bin*1.6);
        // Take the longest supported run, allowing a short stretch behind a post or net.
        let best=[],run=[];
        for(const p of close) {
          if(run.length && p[1]-run.at(-1)[1]>Math.max(rowStep*3,h*.065)) {
            if(run.length>best.length) best=run;
            run=[];
          }
          if(run.at(-1)?.[1]===p[1]) {
            const expected=peak.c+peak.slope*(p[1]-mid);
            if(Math.abs(p[0]-expected)<Math.abs(run.at(-1)[0]-expected)) run[run.length-1]=p;
          } else run.push(p);
        }
        if(run.length>best.length) best=run;
        if(best.length<7) continue;
        const low=best[0][1],high=best.at(-1)[1],span=high-low;
        if(span<minSpan || best.length*rowStep<span*.58) continue;
        const xm=best.reduce((acc,p)=>acc+p[0],0)/best.length,ym=best.reduce((acc,p)=>acc+p[1],0)/best.length;
        let xy=0,yy=0;
        for(const [x,y] of best){xy+=(x-xm)*(y-ym);yy+=(y-ym)**2;}
        const slope=xy/yy,c=xm-slope*(ym-mid);
        if(out.some(l=>Math.abs(l.slope-slope)<.09 && Math.abs(l.c-c)<bin*1.5 &&
             Math.min(l.high,high)-Math.max(l.low,low)>.7*Math.min(l.span,span))) continue;
        out.push({slope,c,low,high,span});
        if(out.length===12) break;
      }
      return out;
    }
    const left=lines(points[0],-1),right=lines(points[1],1);
    // When the CNN merges the playing surface with shirts or signage, use its
    // region as a soft preference between complete image-supported outlines.
    // Uniform or absent masks provide no preference.
    function maskContrast(corners) {
      if(!mask || !mask.width || !mask.height || mask.data?.length!==mask.width*mask.height) return 0;
      const [nl,nr,fr,fl]=corners;
      let inside=0,outside=0,nIn=0,nOut=0;
      for(let row=-2;row<11;row++) for(let col=-2;col<11;col++) {
        const t=(row+.5)/9,s=(col+.5)/9;
        const x=(1-t)*(nl[0]+s*(nr[0]-nl[0]))+t*(fl[0]+s*(fr[0]-fl[0]));
        const y=(1-t)*(nl[1]+s*(nr[1]-nl[1]))+t*(fl[1]+s*(fr[1]-fl[1]));
        const u=Math.floor(x/w*mask.width),v=Math.floor(y/h*mask.height);
        if(u<0 || v<0 || u>=mask.width || v>=mask.height) continue;
        const foreground=mask.data[v*mask.width+u]?1:0;
        if(t>0 && t<1 && s>0 && s<1) {inside+=foreground;nIn++;}
        else {outside+=foreground;nOut++;}
      }
      return nIn && nOut ? Math.max(0,inside/nIn-outside/nOut) : 0;
    }
    // The doubles centre line divides both baselines into equal real lengths.
    // A sleeve can imitate a fourth rail, even with a good net fit. When a clear
    // interior stripe is visible, check its projective location on both halves.
    function consistentCentre(corners,required=false) {
      const [nl,nr,fr,fl]=corners;
      const near=sub(nr,nl),far=sub(fr,fl),between=sub(fl,nl),den=cross(near,far);
      // The midpoint is the harmonic conjugate of the transverse vanishing
      // point. This form also covers parallel image baselines.
      const n=cross(between,far),f=cross(between,near);
      const nc=n/(2*n-den),fc=f/(2*f-den);
      const flank=Math.max(2,Math.round(w/280));
      let middle=0,other=0;
      for(let j=-16;j<=16;j++) {
        const shift=j*.009,nearU=nc+shift,farU=fc+shift;
        const ax=nl[0]+nearU*near[0],ay=nl[1]+nearU*near[1];
        const bx=fl[0]+farU*far[0],by=fl[1]+farU*far[1];
        let white=0;
        for(let k=1;k<=24;k++){
          const t=k/25,x=Math.round(ax+(bx-ax)*t),y=Math.round(ay+(by-ay)*t);
          if(x<flank || x>=w-flank || y<0 || y>=h) continue;
          const i=4*(y*w+x),left=i-4*flank,right=i+4*flank;
          const light=p=>Math.min(data[p],data[p+1],data[p+2]);
          const peak=Math.max(light(i-4),light(i),light(i+4));
          if(peak>=Math.max(light(left),light(right))+19 &&
             Math.min(data[left+1]+data[left+2]-2*data[left],data[right+1]+data[right+2]-2*data[right])>10) white++;
        }
        if(Math.abs(shift)<.037)middle=Math.max(middle,white);else other=Math.max(other,white);
      }
      return (!required || middle>=10) && (other<11 || middle>=other*.62);
    }
    // Hough lines may be supported above or below the proposed corners. Check the
    // painted rail itself at evenly spaced points along its finite segment.
    // Occlusion of one edge is allowed, but two crossing fragments and the net
    // cord cannot independently establish a table perimeter.
    function markedPerimeter(corners) {
      // Sample farther from the compression halo when comparing dark tones.
      const reach=Math.max(2,w*.003),flank=Math.max(4,w*(allowNeutral?.010:.006));
      const intensity=i=>Math.min(data[i],data[i+1],data[i+2]);
      const pixel=(x,y)=>4*(Math.round(y)*w+Math.round(x));
      let supported=0,minScore=1,total=0;
      for(let side=0;side<4;side++) {
        const a=corners[side],b=corners[(side+1)%4],dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy);
        // corners are clockwise in mathematical coordinates, so the playing
        // surface lies to the right of the oriented segment.
        const nx=dy/len,ny=-dx/len;
        let hits=0,border=0,dr=0,dg=0,db=0;
        for(let j=1;j<=28;j++) {
          const x=a[0]+dx*j/29,y=a[1]+dy*j/29;
          if(x<2*flank || y<2*flank || x>w-1-2*flank || y>h-1-2*flank) continue;
          for(let offset=-reach;offset<=reach;offset++) {
            const px=x+offset*nx,py=y+offset*ny;
            const i=pixel(px,py),inside=pixel(px+flank*nx,py+flank*ny),outside=pixel(px-flank*nx,py-flank*ny);
            const light=intensity(i);
            if(light>83 && playingSide(inside,outside) && light-intensity(inside)>17 && light-intensity(outside)>9 &&
               Math.max(data[i+1],data[i+2])-data[i]<Math.max(42,.41*light)) {
              hits++;
              const r=data[outside]-data[inside],g=data[outside+1]-data[inside+1],b=data[outside+2]-data[inside+2];
              const contrast=Math.hypot(r,g,b);
              if(contrast>36) border++;
              // On dark floors an individually weak colour change can still
              // point consistently outwards along most of a painted rail.
              if(allowNeutral && contrast>12) {dr+=r/contrast;dg+=g/contrast;db+=b/contrast;}
              break;
            }
          }
        }
        if(hits<6 || (side%2 && border<7 && Math.hypot(dr,dg,db)<18)) return 0;
        const edgeScore=(hits+.45*border)/(28*1.45);
        minScore=Math.min(minScore,edgeScore);
        total+=edgeScore;
        if(hits>=14) supported++;
      }
      return supported>=3 ? minScore*.6+total*.1 : 0;
    }
    const candidates=[];
    for(const a of left) for(const b of right) {
      const xAt=(line,y)=>line.c+line.slope*(y-mid);
      const overlap=Math.min(a.high,b.high)-Math.max(a.low,b.low);
      if(overlap<minSpan || overlap<Math.max(a.span,b.span)*.65) continue;
      // Independently measure both end lines. A net can make a bright horizontal
      // ridge inside the surface, but the sidelines extend beyond it.
      function endLine(near,reference,level=null,partial=false) {
        let ay=near?a.high:a.low,by=near?b.high:b.low;
        if(level!==null) ay=by=level;
        let ax=xAt(a,ay),bx=xAt(b,by);
        // If one rail disappears behind a player, its supported samples can end
        // early. Start at the more distant visible tip using the near end's roll.
        if(reference) {
          const [u,v]=reference.ends, tilt=(v[1]-u[1])/(v[0]-u[0]);
          const intercept=Math.min(ay-tilt*ax,by-tilt*bx);
          ay=intercept+tilt*ax;by=intercept+tilt*bx;
          ax=xAt(a,ay);bx=xAt(b,by);
        }
        if(bx-ax<w*.10 || Math.abs(by-ay)>.25*(bx-ax)) return null;
        const reach=Math.max(rowStep*3,Math.round(h*.018)), inward=near?-1:1;
        const hits=[];
        for(let k=1;k<=24;k++){
          const t=k/25,x=Math.round(ax+t*(bx-ax)),y0=ay+t*(by-ay);
          if(x<0 || x>=w) continue;
          let strength=0,pick=null;
          for(let y=Math.round(y0)-reach;y<=y0+reach;y++) {
            if((y-y0)*inward>rowStep) continue;
            const dy=Math.max(2,Math.round(h*.009));
            if(y-dy<0 || y+dy>=h) continue;
            const i=4*(y*w+x),j=i+4*w*dy*inward,l=i-4*w*dy*inward;
            const bright=Math.min(data[i],data[i+1],data[i+2]);
            const inner=Math.min(data[j],data[j+1],data[j+2]);
            const outer=Math.min(data[l],data[l+1],data[l+2]);
            if(!playingSide(j,l) || bright<85) continue;
            const contrast=bright-inner;
            const rank=contrast*.7+Math.min(contrast,bright-outer)*.3-3*Math.abs(y-y0);
            if(contrast>16 && rank>strength) {strength=rank;pick=y;}
          }
          if(pick!==null && strength>10) {
            // Fit the outside of the marking rather than its bright central ridge.
            const idx=4*(pick*w+x),peak=Math.min(data[idx],data[idx+1],data[idx+2]);
            const outerY=Math.max(0,Math.min(h-1,pick-inward*Math.max(2,Math.round(h*.012))));
            const outside=4*(outerY*w+x);
            const floor=Math.min(data[outside],data[outside+1],data[outside+2]);
            let edge=pick;
            for(let k=1;k<=Math.ceil(h*.012);k++){
              if(pick-k*inward<0 || pick-k*inward>=h) break;
              const j=idx-4*w*inward*k,light=Math.min(data[j],data[j+1],data[j+2]);
              if(light<floor+(peak-floor)*.5 || light<peak-54) break;
              edge=pick-k*inward;
            }
            hits.push([x,edge-inward*.5,strength]);
          }
        }
        const minHits=partial ? 10 : 12;
        if(hits.length<minHits) return null;
        let inliers=[];
        for(let i=0;i<hits.length;i++) for(let j=i+1;j<hits.length;j++) {
          const p=hits[i],q=hits[j],delta=q[0]-p[0];
          if(delta<(bx-ax)*.32) continue;
          const m=(q[1]-p[1])/delta;
          const group=hits.filter(z=>Math.abs(z[1]-p[1]-m*(z[0]-p[0]))<=Math.max(1.3,h*.0035));
          if(group.length>inliers.length) inliers=group;
        }
        if(inliers.length<minHits || inliers.at(-1)[0]-inliers[0][0]<(bx-ax)*(partial ? .37 : .53)) return null;
        const xm=inliers.reduce((s,p)=>s+p[0],0)/inliers.length, ym=inliers.reduce((s,p)=>s+p[1],0)/inliers.length;
        let xx=0,xy=0;
        for(const [x,y] of inliers){xx+=(x-xm)**2;xy+=(x-xm)*(y-ym);}
        const m=xy/xx;
        function intersect(l) {
          const y=(ym+m*(l.c-l.slope*mid-xm))/(1-m*l.slope);
          return [xAt(l,y),y];
        }
        return {ends:[intersect(a),intersect(b)],support:inliers.length/24,partial};
      }
      // A jersey or post can extend one fitted sideline beyond the baseline.
      // Use either visible tip to seed a second straight-line measurement.
      const near=endLine(true) || endLine(true,null,Math.min(a.high,b.high)) ||
        (Math.abs(a.high-b.high)>Math.max(2*rowStep,h*.012) && endLine(true,null,Math.max(a.high,b.high),true));
      const far=near && (endLine(false,near) || endLine(false,null,Math.max(a.low,b.low)));
      if(!near || !far) continue;
      const [nl,nr]=near.ends,[fl,fr]=far.ends;
      const nw=nr[0]-nl[0],fw=fr[0]-fl[0];
      if(fw<=0 || nw<Math.max(45,w*.10) || nw>fw*5 || nw<fw*1.035) continue;
      const candidate=[nl,nr,fr,fl];
      if(candidate.some(([x,y])=>!(x>1 && x<w-2 && y>1 && y<h-2))) continue;
      const corners=completePerimeter(frame,candidate);
      if(!corners || corners[1][0]-corners[0][0]<Math.max(45,w*.12)) continue;
      const marking=markedPerimeter(corners);
      // A short baseline or a newly recovered rail can align with a jersey.
      // Confirm the implied table width against the visible doubles stripe.
      if(!marking || !consistentCentre(corners,near.partial || corners!==candidate)) continue;
      // When a baseline is only partially visible, prefer the better finite
      // stripe fit to a longer Hough run that may continue on clothing.
      const rank=(near.support+far.support)*.5*Math.sqrt(nw*overlap)*(1+.3*maskContrast(corners))*
        marking*(near.partial ? .68+.47*marking : 1);
      candidates.push({rank,marking,corners,confidence:.64+.26*Math.min(near.support,far.support)});
    }
    return candidates.sort((a,b)=>b.rank-a.rank).map(({corners,confidence,marking})=>
      ({corners,confidence,perimeter:true,marking}));
  }
  // Retain small image patches on each edge. A fixed camera can survive partial
  // occlusion; a pan, zoom or edit must invalidate the evidence at its old pixels.
  function samplePatch(data,indices) {
    return {indices,colors:indices.flatMap(k=>[data[k],data[k+1],data[k+2]])};
  }

  function scenePatches(frame,corners) {
    const {width,height,data}=frame;
    const xs=corners.map(p=>p[0]),ys=corners.map(p=>p[1]);
    const left=Math.min(...xs),right=Math.max(...xs),top=Math.min(...ys),bottom=Math.max(...ys);
    const stride=Math.max(2,Math.round(Math.min(width,height)/120));
    const centres=[[-stride,0],[0,-stride],[0,0],[0,stride],[stride,0]];
    const patches=[];
    for(let row=0;row<10;row++) for(let col=0;col<14;col++) {
      const x=Math.floor((col+.5)*width/14),y=Math.floor((row+.5)*height/10);
      if(x<stride || y<stride || x>=width-stride || y>=height-stride ||
         x>left-stride && x<right+stride && y>top-stride && y<bottom+stride) continue;
      const indices=centres.map(([u,v])=>4*((y+v)*width+x+u));
      const levels=indices.map(i=>(data[i]+data[i+1]+data[i+2])/3);
      if(Math.max(...levels)-Math.min(...levels)<25) continue;
      patches.push({...samplePatch(data,indices),quadrant:(row>=5?2:0)+(col>=7?1:0)});
    }
    return patches;
  }

  // Sample high-contrast features wholly inside the table (net, centre
  // stripe, etc.). On plain walls there may be no usable off-table texture.
  function interiorPatches(frame,corners) {
    const {width,height,data}=frame,step=Math.max(1,Math.round(Math.max(width,height)/300));
    const patches=[];
    for(let j=2;j<19;j++) for(let i=2;i<19;i++) {
      const p=mix(mix(corners[0],corners[1],i/20),mix(corners[3],corners[2],i/20),j/20);
      const x=Math.round(p[0]),y=Math.round(p[1]);
      if(x<step || x>=width-step || y<step || y>=height-step) continue;
      const offsets=[-step*width,-step,0,step,step*width];
      const indices=offsets.map(k=>4*(y*width+x+k));
      const levels=indices.map(k=>Math.min(data[k],data[k+1],data[k+2]));
      if(Math.max(...levels)-Math.min(...levels)<38) continue;
      patches.push({...samplePatch(data,indices),i,j});
    }
    return patches;
  }

  function reference(frame,proposal) {
    const {width,height,data}=frame;
    const step=Math.max(1,width/380);
    const edges=proposal.corners.map((a,i)=>{
      const b=proposal.corners[(i+1)%4],dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy);
      const patches=[];
      for(let j=1;j<=24;j++) {
        const indices=[];
        for(const offset of [-2,-1,0,1,2]) {
          const x=Math.round(a[0]+dx*j/25-offset*step*dy/len);
          const y=Math.round(a[1]+dy*j/25+offset*step*dx/len);
          if(x>=0 && x<width && y>=0 && y<height) indices.push(4*(y*width+x));
        }
        if(indices.length!==5) continue;
        const levels=indices.map(k=>(data[k]+data[k+1]+data[k+2])/3);
        if(Math.max(...levels)-Math.min(...levels)>18) patches.push(samplePatch(data,indices));
      }
      return patches;
    });
    return edges.every(p=>p.length>=5)?{width,height,edges,proposal,scene:scenePatches(frame,proposal.corners),
      interior:interiorPatches(frame,proposal.corners)}:null;
  }

  function agrees(data,{indices,colors},offset,tolerance) {
    let difference=0;
    for(let j=0;j<indices.length;j++) {
      const k=indices[j]+offset,base=3*j;
      difference+=Math.abs(data[k]-colors[base])+Math.abs(data[k+1]-colors[base+1])+Math.abs(data[k+2]-colors[base+2]);
    }
    return difference<tolerance*colors.length;
  }

  function edgeMatches(frame,ref,dx=0,dy=0) {
    const offset=4*(dx+dy*frame.width),data=frame.data;
    return ref.edges.map(patches=>{
      let matches=0;
      for(const p of patches) if(agrees(data,p,offset,15)) matches++;
      return matches/patches.length;
    });
  }

  function edgeAgreement(frame,ref,dx,dy) {
    const scores=edgeMatches(frame,ref,dx,dy).sort((a,b)=>b-a);
    // A player may obscure a whole edge. Three supported edges constrain both
    // image axes; a logo and one long matching horizontal stripe cannot suffice.
    return scores[2]>=.36 && (scores[0]+scores[1]+scores[2])/3>=.55 ?
      scores[0]+scores[1]+scores[2]+.2*scores[3] : 0;
  }
  function stillVisible(frame,ref) {
    return !!ref && frame.width===ref.width && frame.height===ref.height && edgeAgreement(frame,ref,0,0)>0;
  }

  function sameMarkings(frame,ref) {
    let minI=20,minJ=20,maxI=0,maxJ=0,n=0;
    for(const p of ref.interior) {
      if(!agrees(frame.data,p,0,12)) continue;
      n++;minI=Math.min(minI,p.i);maxI=Math.max(maxI,p.i);
      minJ=Math.min(minJ,p.j);maxJ=Math.max(maxJ,p.j);
    }
    return n>=Math.max(6,.50*ref.interior.length) && Math.max(maxI-minI,maxJ-minJ)>=8;
  }
  function sameScene(frame,ref) {
    if(!ref || frame.width!==ref.width || frame.height!==ref.height) return false;
    // Only substitute interior evidence when the reference background itself
    // lacks detail. Never overrule a *disagreement* on a textured background.
    if(ref.scene.length<10) {
      if(sameMarkings(frame,ref))return true;
      // A thin side view can have very few samples away from the edges.
      // In that case require three strong matches at zero displacement.
      return edgeMatches(frame,ref).filter(v=>v>=.75).length>=3;
    }
    const matches=[0,0,0,0];
    for(const p of ref.scene) if(agrees(frame.data,p,0,10)) matches[p.quadrant]++;
    return matches.filter(n=>n>=2).length>=3 && matches.reduce((sum,n)=>sum+n,0)>=Math.max(10,.60*ref.scene.length);
  }

  // Two non-parallel rails and stationary texture away from the table can
  // confirm that the old outline still applies while a player covers its corner.
  // These matches support use of a known camera at this time only.
  function occluded(frame,ref) {
    if(!ref || frame.width!==ref.width || frame.height!==ref.height) return false;
    const scores=edgeMatches(frame,ref,0,0);
    const q=ref.proposal.corners;
    const supported=scores.some((a,i)=>{
      const j=(i+1)%4;
      if(Math.min(a,scores[j])<.50 || a+scores[j]<1.40) return false;
      const b=q[j],c=q[(i+2)%4],dx=b[0]-q[i][0],dy=b[1]-q[i][1],ex=c[0]-b[0],ey=c[1]-b[1];
      return Math.abs(dx*ey-dy*ex)>.23*Math.hypot(dx,dy)*Math.hypot(ex,ey);
    });
    return supported && sameScene(frame,ref);
  }
  // Search a small image translation: a few pixels of pan can displace a thin
  // white marking entirely. Always compare to the last independently detected rails.
  function follow(frame,ref) {
    if(!ref || frame.width!==ref.width || frame.height!==ref.height) return null;
    const stride=Math.max(1,Math.round(frame.width/380)),radius=3*stride;
    let x=0,y=0,best=0;
    function tryOffset(dx,dy) {
      const score=edgeAgreement(frame,ref,dx,dy);
      if(score>best || (score===best && dx*dx+dy*dy<x*x+y*y)) {best=score;x=dx;y=dy;}
    }
    for(let dy=-radius;dy<=radius;dy+=stride) for(let dx=-radius;dx<=radius;dx+=stride) tryOffset(dx,dy);
    const cx=x,cy=y;
    for(let dy=cy-stride+1;dy<cy+stride;dy++) for(let dx=cx-stride+1;dx<cx+stride;dx++) tryOffset(dx,dy);
    if(!best) return null;
    const corners=ref.proposal.corners.map(([u,v])=>[u+x,v+y]);
    if(ref.proposal.cropped ? !supportedCrop(corners,frame.width,frame.height) :
       corners.some(([u,v])=>u<0 || u>=frame.width || v<0 || v>=frame.height))return null;
    return {...ref.proposal,corners,inherited:true};
  }
  // Keep a bounded history of small colour images while a player obscures one
  // or more baselines. A later complete perimeter can be checked against each
  // earlier image. A hard cut clears this history.
  function thumbnail(frame) {
    const ratio=Math.min(1,640/Math.max(frame.width,frame.height)),width=Math.max(1,Math.round(frame.width*ratio));
    const height=Math.max(1,Math.round(frame.height*ratio));
    if(ratio===1)return {width,height,data:new Uint8ClampedArray(frame.data)};
    const data=new Uint8ClampedArray(width*height*4);
    for(let y=0;y<height;y++) {
      const v=(y+.5)*frame.height/height-.5,iv=Math.floor(v),fy=v-iv;
      for(let x=0;x<width;x++) {
        const u=(x+.5)*frame.width/width-.5,iu=Math.floor(u),fx=u-iu;
        const a=4*(iv*frame.width+iu),b=4*(Math.min(iv+1,frame.height-1)*frame.width+iu);
        const step=iu+1<frame.width?4:0,i=4*(y*width+x);
        for(let c=0;c<3;c++)
          data[i+c]=(1-fy)*((1-fx)*frame.data[a+c]+fx*frame.data[a+step+c])+
            fy*((1-fx)*frame.data[b+c]+fx*frame.data[b+step+c]);
      }
    }
    return {width,height,data};
  }
  // Median brightness picks one real RGB triplet per pixel. A passing sleeve
  // then disappears without mixing paint from the shirt into the table.
  function temporalSurface(samples) {
    const {width,height}=samples[0].frame,n=samples.length;
    const pixels=samples.map(s=>s.frame.data),data=new Uint8ClampedArray(width*height*4);
    const light=new Uint16Array(n),index=new Uint8Array(n);
    for(let i=0;i<data.length;i+=4) {
      for(let j=0;j<n;j++) {
        const p=pixels[j],value=p[i]+2*p[i+1]+p[i+2];
        let k=j;
        while(k && light[k-1]>value) {light[k]=light[k-1];index[k]=index[k-1];k--;}
        light[k]=value;index[k]=j;
      }
      const p=pixels[index[n>>1]];
      data[i]=p[i];data[i+1]=p[i+1];data[i+2]=p[i+2];data[i+3]=255;
    }
    let mask=null;
    const m=samples[0].mask;
    if(m && samples.every(s=>s.mask?.width===m.width && s.mask?.height===m.height)) {
      const votes=new Uint8Array(m.width*m.height);
      for(const s of samples)for(let i=0;i<votes.length;i++)if(s.mask.data[i])votes[i]++;
      for(let i=0;i<votes.length;i++) votes[i]=votes[i]>n/2?1:0;
      mask={width:m.width,height:m.height,data:votes};
    }
    return {frame:{width,height,data},mask};
  }
  function lookBack(frame,proposal,recent,allowPartial=false,small=null) {
    if(!recent.length) return [];
    if(!small)small=thumbnail(frame);
    const sx=small.width/frame.width,sy=small.height/frame.height;
    const q={...proposal,corners:proposal.corners.map(([u,v])=>[(u+.5)*sx-.5,(v+.5)*sy-.5])};
    const ref=reference(small,q);
    if(!ref)return [];
    const matched=[];
    for(const sample of recent) {
      const found=follow(sample.frame,ref);
      if(found) matched.push({sample,found});
      else if(allowPartial && occluded(sample.frame,ref)) matched.push({sample,found:q,occluded:true});
    }
    return matched;
  }
  const api={detect,detectAll,rankTables,area,distinct,largerTable,contains,completePerimeter,surfaceSplit,clippedPerimeter,supportedCrop,visibleRange,oblique,
    reference,stillVisible,sameScene,occluded,follow,thumbnail,lookBack,edgeMatches,temporalSurface};
  if(typeof module==='object' && module.exports) module.exports=api;
  if(root) root.RubberVideoTableLines=api;
})(typeof window!=='undefined'?window:null);
