// Image evidence for end-on tables with two visible, converging white sidelines.
(function (root) {
  'use strict';
  function detect(frame,mask=null) {
    const {width:w,height:h,data}=frame;
    if(w<80 || h<60 || data.length!==w*h*4) return null;
    const rowStep=Math.max(1,Math.round(h/180)), dx=Math.max(2,Math.round(w*.012));
    const points=[[],[]];
    // Accumulate centres of painted stripes with blue or green surface on the inside.
    for(let y=rowStep;y<h-rowStep;y+=rowStep) {
      for(let side=0;side<2;side++) {
        const offset=side ? -dx : dx, list=points[side];
        let start=0,weight=0;
        for(let x=dx;x<w-dx;x++) {
          const i=4*(y*w+x), j=i+4*offset;
          const light=Math.min(data[i],data[i+1],data[i+2]);
          const cool=Math.max(data[j+1],data[j+2])-data[j];
          const rise=light-Math.min(data[j],data[j+1],data[j+2]);
          const stripe=light>93 && Math.max(data[i],data[i+1],data[i+2])-light<Math.max(48,light*.56) &&
            cool>6 && rise>30;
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
    const mid=h/2, bin=Math.max(2,w/235), minSpan=Math.max(18,h*.11);
    function lines(samples,sign) {
      if(samples.length<10) return [];
      const bins=Math.ceil((w+4*h)/bin)+2;
      const votes=new Uint16Array(bins), peaks=[];
      for(let v=.15;v<3.8;v+=.045) {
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
        out.push({slope,c,low,high,span});
        if(out.length===6) break;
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
    let best=null;
    for(const a of left) for(const b of right) {
      const xAt=(line,y)=>line.c+line.slope*(y-mid);
      const overlap=Math.min(a.high,b.high)-Math.max(a.low,b.low);
      if(overlap<minSpan || overlap<Math.max(a.span,b.span)*.65) continue;
      // Independently measure both end lines. A net can make a bright horizontal
      // ridge inside the surface, but the sidelines extend beyond it.
      function endLine(near, reference) {
        let ay=near?a.high:a.low,by=near?b.high:b.low;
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
            if(Math.max(data[j+1],data[j+2])-data[j]<6 || bright<85) continue;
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
        if(hits.length<12) return null;
        let inliers=[];
        for(let i=0;i<hits.length;i++) for(let j=i+1;j<hits.length;j++) {
          const p=hits[i],q=hits[j],delta=q[0]-p[0];
          if(delta<(bx-ax)*.32) continue;
          const m=(q[1]-p[1])/delta;
          const group=hits.filter(z=>Math.abs(z[1]-p[1]-m*(z[0]-p[0]))<=Math.max(1.3,h*.0035));
          if(group.length>inliers.length) inliers=group;
        }
        if(inliers.length<12 || inliers.at(-1)[0]-inliers[0][0]<(bx-ax)*.53) return null;
        const xm=inliers.reduce((s,p)=>s+p[0],0)/inliers.length, ym=inliers.reduce((s,p)=>s+p[1],0)/inliers.length;
        let xx=0,xy=0;
        for(const [x,y] of inliers){xx+=(x-xm)**2;xy+=(x-xm)*(y-ym);}
        const m=xy/xx;
        function intersect(l) {
          const y=(ym+m*(l.c-l.slope*mid-xm))/(1-m*l.slope);
          return [xAt(l,y),y];
        }
        return {ends:[intersect(a),intersect(b)],support:inliers.length/24};
      }
      const near=endLine(true);
      const far=near && endLine(false,near);
      if(!near || !far) continue;
      const [nl,nr]=near.ends,[fl,fr]=far.ends;
      const nw=nr[0]-nl[0],fw=fr[0]-fl[0];
      if(fw<=0 || nw<w*.20 || nw>fw*5 || nw<fw*1.13) continue;
      const corners=[nl,nr,fr,fl];
      if(corners.some(([x,y])=>!(x>1 && x<w-2 && y>1 && y<h-2))) continue;
      const rank=(near.support+far.support)*.5*Math.sqrt(nw*overlap)*(1+.3*maskContrast(corners));
      if(!best || rank>best.rank) best={rank,corners,confidence:.64+.26*Math.min(near.support,far.support)};
    }
    return best && {corners:best.corners,confidence:best.confidence,perimeter:true};
  }
  // Retain small image patches on each edge. A fixed camera can survive partial
  // occlusion; a pan, zoom or edit must invalidate the evidence at its old pixels.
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
        const colors=indices.flatMap(k=>[data[k],data[k+1],data[k+2]]);
        const levels=indices.map(k=>(data[k]+data[k+1]+data[k+2])/3);
        if(Math.max(...levels)-Math.min(...levels)>18) patches.push({indices,colors});
      }
      return patches;
    });
    return edges.every(p=>p.length>=5)?{width,height,edges,proposal}:null;
  }
  function stillVisible(frame,ref) {
    if(!ref || frame.width!==ref.width || frame.height!==ref.height) return false;
    return ref.edges.every(patches=>{
      let matches=0;
      for(const {indices,colors} of patches) {
        let difference=0;
        indices.forEach((k,i)=>{
          for(let c=0;c<3;c++) difference+=Math.abs(frame.data[k+c]-colors[i*3+c]);
        });
        if(difference/colors.length<12) matches++;
      }
      return matches>=Math.max(4,Math.ceil(patches.length*.55));
    });
  }
  const api={detect,reference,stillVisible};
  if(typeof module==='object' && module.exports) module.exports=api;
  if(root) root.RubberVideoTableLines=api;
})(typeof window!=='undefined'?window:null);
