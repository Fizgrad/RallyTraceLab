// Image evidence for end-on tables with two visible, converging white sidelines.
(function (root) {
  'use strict';
  function detect(frame,mask=null) {
    return trace(frame,mask,false) || trace(frame,mask,true);
  }
  function trace(frame,mask,allowNeutral) {
    const {width:w,height:h,data}=frame;
    if(w<80 || h<60 || data.length!==w*h*4) return null;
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
          const stripe=light>93 && Math.max(data[i],data[i+1],data[i+2])-light<Math.max(48,light*.56) &&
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
    function consistentCentre(corners) {
      const [nl,nr,fr,fl]=corners;
      const cross=(a,b)=>a[0]*b[1]-a[1]*b[0],diff=(a,b)=>[a[0]-b[0],a[1]-b[1]];
      const near=diff(nr,nl),far=diff(fr,fl),between=diff(fl,nl),den=cross(near,far);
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
      return other<11 || middle>=other*.62;
    }
    // Hough lines may be supported above or below the proposed corners. Check the
    // painted rail itself at evenly spaced points along its finite segment.
    // Occlusion of one edge is allowed, but two crossing fragments and the net
    // cord cannot independently establish a table perimeter.
    function markedPerimeter(corners) {
      const reach=Math.max(2,w*.003),flank=Math.max(4,w*.006);
      const intensity=i=>Math.min(data[i],data[i+1],data[i+2]);
      const pixel=(x,y)=>4*(Math.round(y)*w+Math.round(x));
      let supported=0,minScore=1,total=0;
      for(let side=0;side<4;side++) {
        const a=corners[side],b=corners[(side+1)%4],dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy);
        // corners are clockwise in mathematical coordinates, so the playing
        // surface lies to the right of the oriented segment.
        const nx=dy/len,ny=-dx/len;
        let hits=0,border=0;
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
              if(Math.hypot(data[outside]-data[inside],data[outside+1]-data[inside+1],data[outside+2]-data[inside+2])>36) border++;
              break;
            }
          }
        }
        if(hits<6 || (side%2 && border<7)) return 0;
        const edgeScore=(hits+.45*border)/(28*1.45);
        minScore=Math.min(minScore,edgeScore);
        total+=edgeScore;
        if(hits>=14) supported++;
      }
      return supported>=3 ? minScore*.6+total*.1 : 0;
    }
    let best=null;
    for(const a of left) for(const b of right) {
      const xAt=(line,y)=>line.c+line.slope*(y-mid);
      const overlap=Math.min(a.high,b.high)-Math.max(a.low,b.low);
      if(overlap<minSpan || overlap<Math.max(a.span,b.span)*.65) continue;
      // Independently measure both end lines. A net can make a bright horizontal
      // ridge inside the surface, but the sidelines extend beyond it.
      function endLine(near,reference,level=null) {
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
      // A jersey or post can extend one fitted sideline beyond the baseline.
      // Use either visible tip to seed a second straight-line measurement.
      const near=endLine(true) || endLine(true,null,Math.min(a.high,b.high));
      const far=near && (endLine(false,near) || endLine(false,null,Math.max(a.low,b.low)));
      if(!near || !far) continue;
      const [nl,nr]=near.ends,[fl,fr]=far.ends;
      const nw=nr[0]-nl[0],fw=fr[0]-fl[0];
      if(fw<=0 || nw<Math.max(45,w*.12) || nw>fw*5 || nw<fw*1.035) continue;
      const corners=[nl,nr,fr,fl];
      if(corners.some(([x,y])=>!(x>1 && x<w-2 && y>1 && y<h-2))) continue;
      if(!consistentCentre(corners)) continue;
      const marking=markedPerimeter(corners);
      if(!marking) continue;
      const rank=(near.support+far.support)*.5*Math.sqrt(nw*overlap)*(1+.3*maskContrast(corners))*marking;
      if(!best || rank>best.rank) best={rank,marking,corners,confidence:.64+.26*Math.min(near.support,far.support)};
    }
    if(best) return {corners:best.corners,confidence:best.confidence,perimeter:true,marking:best.marking};
    return null;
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
    return edges.every(p=>p.length>=5)?{width,height,edges,proposal,scene:scenePatches(frame,proposal.corners)}:null;
  }

  function agrees(data,{indices,colors},offset,tolerance) {
    let difference=0;
    for(let j=0;j<indices.length;j++) {
      const k=indices[j]+offset,base=3*j;
      difference+=Math.abs(data[k]-colors[base])+Math.abs(data[k+1]-colors[base+1])+Math.abs(data[k+2]-colors[base+2]);
    }
    return difference<tolerance*colors.length;
  }

  function edgeMatches(frame,ref,dx,dy) {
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

  function sameScene(frame,ref) {
    if(!ref || frame.width!==ref.width || frame.height!==ref.height) return false;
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
    if(corners.some(([u,v])=>u<0 || u>=frame.width || v<0 || v>=frame.height))return null;
    return {...ref.proposal,corners,inherited:true};
  }
  // Keep a bounded history of small colour images while a player obscures one
  // or more baselines. A later complete perimeter can be checked against each
  // earlier image. A hard cut clears this history.
  function thumbnail(frame) {
    const ratio=Math.min(1,440/frame.width),width=Math.round(frame.width*ratio);
    const height=Math.round(frame.height*ratio),data=new Uint8ClampedArray(width*height*4);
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
  function lookBack(frame,proposal,recent,allowPartial=false) {
    if(!recent.length) return [];
    const small=thumbnail(frame),sx=small.width/frame.width,sy=small.height/frame.height;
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
  const api={detect,reference,stillVisible,sameScene,occluded,follow,thumbnail,lookBack};
  if(typeof module==='object' && module.exports) module.exports=api;
  if(root) root.RubberVideoTableLines=api;
})(typeof window!=='undefined'?window:null);
