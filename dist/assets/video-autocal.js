// Select a fixed-camera metric table from independent frame detections.
(function (global) {
  'use strict';
  const G = global ? global.RubberVideoGeometry : require('./video-geometry.js');
  const P = global ? global.RubberPhysics : require('./physics.js');
  const rails = global ? global.RubberVideoTableLines : require('./video-table-lines.js');
  const detector = global ? global.RubberVideoDetection : require('./video-detection.js');
  const median = values => {
    const a = values.slice().sort((x,y) => x-y), middle = Math.floor(a.length/2);
    return a.length%2 ? a[middle] : (a[middle-1]+a[middle])/2;
  };
  const rotate = (q,k) => q.slice(k).concat(q.slice(0,k));
  const distance = (a,b) => Math.hypot(a[0]-b[0],a[1]-b[1]);

  function parallelEdges(corners,nx,ny) {
    return corners.flatMap((p,i)=>{
      const q=corners[(i+1)%4], len=distance(p,q);
      const x=(p[1]-q[1])/len,y=(q[0]-p[0])/len;
      return Math.abs(x*nx+y*ny)>.94?[{x,y,k:x*p[0]+y*p[1]}]:[];
    });
  }

  function ordered(q,width,height,cropped=false) {
    if (!Array.isArray(q) || q.length!==4 || !q.every(p => Array.isArray(p) &&
        p.length===2 && p.every(Number.isFinite))) return null;
    if(cropped ? !rails.supportedCrop(q,width,height) :
       q.some(([x,y])=>x<0 || x>=width || y<0 || y>=height))return null;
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
  function netEvidence(frame,cal,corners) {
    const {width:w,height:h,data}=frame;
    const a=G.project(cal,[0,-P.TABLE.halfWidth,P.TABLE.net]);
    const b=G.project(cal,[0,P.TABLE.halfWidth,P.TABLE.net]);
    if (!a || !b) return 0;
    const len=distance(a,b), step=Math.max(.75,Math.max(w,h)/850);
    if (len<16*step) return 0;
    const nx=(a[1]-b[1])/len*step, ny=(b[0]-a[0])/len*step;
    const rails=parallelEdges(corners,nx/step,ny/step);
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
    // Asymmetric crops also move the effective principal point. Test a
    // slightly wider strip only for measured off-screen intersections.
    const reach=corners.some(([x,y])=>x<0 || y<0 || x>=w || y>=h)?12:8;
    for (let off=-reach; off<=reach; off++) {
      let sum=0, marked=0, count=0;
      for (let i=0; i<30; i++) {
        const f=.12+.76*i/29,x=a[0]+(b[0]-a[0])*f+nx*off,y=a[1]+(b[1]-a[1])*f+ny*off;
        if (x<6*step || y<6*step || x>w-1-6*step || y>h-1-6*step ||
            rails.some(e=>Math.abs(x*e.x+y*e.y-e.k)<3.5*step)) continue;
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

  // The doubles stripe runs end to end on the tabletop. The cord spans the
  // other axis above it. Sample both lines using the plane homography.
  function marking(frame,corners,plane,raised) {
    const {width:w,height:h,data}=frame, px=Math.max(.75,Math.max(w,h)/960);
    const flat={plane}, {halfLength:L,halfWidth:W,net}=P.TABLE;
    const point=t=>raised?[0,t*W,0]:[t*L,0,0];
    const ends=[-1,1].map(t=>G.project(flat,point(t)));
    if(ends.some(p=>!p)) return null;
    const [a,b]=ends, len=distance(a,b);
    if(len<22*px) return null;
    const nx=(a[1]-b[1])/len, ny=(b[0]-a[0])/len;
    const rise=net*Math.max(...[[.1,0,0],[0,.1,0]].map(p=>
      distance(G.project(flat,p),G.project(flat,p.map(v=>-v)))/.2));
    const widths=[-W,W].map(y=>G.project(flat,[0,y,0]));
    const across=Math.abs(nx*(widths[1][0]-widths[0][0])+ny*(widths[1][1]-widths[0][1]));
    const reach=raised?1.29*rise:Math.min(7*px,.14*across);
    const clear=raised?Math.max(2.5*px,.26*rise):0;
    const flank=Math.max(2*px,raised?.17*rise:2*px);
    const parallel=raised?parallelEdges(corners,nx,ny):[];
    const sample=t=>{
      const [x,y,z]=point(t), uv=G.project(flat,[x,y,z]);
      const slope=1/(1+plane.h[6]*x+plane.h[7]*y);
      return {x:uv[0],y:uv[1],slope};
    };
    const samples=Array.from({length:32},(_,i)=>sample((i+.5)/16*.88-.88));
    const light=(x,y)=>{
      const i=4*(Math.round(y)*w+Math.round(x));
      return Math.min(data[i],data[i+1],data[i+2]);
    };
    let result=null;
    const step=Math.max(.65*px,reach/44);
    for(let k=-Math.floor(reach/step);k<=Math.floor(reach/step);k++) {
      const offset=k*step;
      if(Math.abs(offset)<clear) continue;
      const sections=[0,0,0,0];let strength=0;
      for(let i=0;i<samples.length;i++) {
        if(!raised && (i===15 || i===16)) continue;
        const p=samples[i], x=p.x+nx*offset*p.slope,y=p.y+ny*offset*p.slope;
        // The outer edge estimate can include the apron below the true stripe.
        // A parallel ridge close to that edge cannot independently be the net.
        if(x<flank || y<flank || x>=w-1-flank || y>=h-1-flank ||
           parallel.some(e=>Math.abs(x*e.x+y*e.y-e.k)<Math.max(2.8*px,.42*rise))) continue;
        const peak=light(x,y), lower=light(x-nx*flank,y-ny*flank), upper=light(x+nx*flank,y+ny*flank);
        const contrast=peak-Math.max(lower,upper);
        if(peak>=78 && contrast>=13) {
          strength+=Math.min(1,contrast/45);sections[i>>3]++;
        }
      }
      const hits=sections.reduce((a,b)=>a+b,0);
      if(raised ? hits<18 || Math.min(...sections)<2 : hits<13 || sections[0]+sections[1]<5 || sections[2]+sections[3]<5)
        continue;
      const score=(.55*hits+.45*strength)/32*(raised?1:Math.min(1,len/(100*px)));
      if(!result || score>result.score) result={score,offset};
    }
    if(!result) return null;
    const line=[-1,1].map(t=>{
      const p=sample(t), d=result.offset*p.slope;
      return [p.x+nx*d,p.y+ny*d];
    });
    return {score:result.score,line};
  }

  // A shirt or side curtain joined to a colour mask can produce a quadrilateral
  // with a real net running through it. Check the three finite boundaries needed
  // to separate its playing surface from the surrounding image.
  function visibleBoundary(frame,q) {
    const {width,height,data}=frame,flank=Math.max(3,Math.round(width*.006));
    const at=(x,y)=>4*(Math.round(y)*width+Math.round(x));
    let good=0;
    for(let k=0;k<4;k++) {
      const a=q[k],b=q[(k+1)%4],dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy);
      const nx=dy/len,ny=-dx/len;
      let support=0;
      for(let j=1;j<=24;j++) {
        const x=a[0]+dx*j/25,y=a[1]+dy*j/25;
        if(x<flank+2 || y<flank+2 || x>=width-flank-2 || y>=height-flank-2) continue;
        const inside=at(x+flank*nx,y+flank*ny),outside=at(x-flank*nx,y-flank*ny);
        const contrast=Math.hypot(data[inside]-data[outside],data[inside+1]-data[outside+1],data[inside+2]-data[outside+2]);
        if(contrast>40) {support++;continue;}
        const light=i=>Math.min(data[i],data[i+1],data[i+2]),background=Math.max(light(inside),light(outside));
        for(let d=-2;d<=2;d++) if(light(at(x+d*nx,y+d*ny))>background+24) {support++;break;}
      }
      if(support>=12) good++;
    }
    return good>=3;
  }

  // Sample each painted line in its own normal direction. The perimeter is the
  // outside of the white stripe (interior at positive d). On the elevated tape
  // measure the ridge centre instead.
  function paintedLine(frame,a,b,tape=false) {
    const {width:w,height:h,data}=frame;
    const dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy);
    const px=Math.max(.8,Math.max(w,h)/960);
    const [from,to]=rails.visibleRange(a,b,w,h),span=to-from;
    if(span*len<28*px)return null;
    const nx=dy/len,ny=-dx/len,reach=Math.ceil(9*px);
    const points=[];
    for(let j=0;j<24;j++) {
      const t=from+span*(j+1)/25,x=a[0]+dx*t,y=a[1]+dy*t;
      if(x<reach || y<reach || x>=w-reach-1 || y>=h-reach-1)continue;
      if(!tape) {
        const at=d=>4*(Math.round(y+d*ny)*w+Math.round(x+d*nx));
        const inner=at(reach),outer=at(-reach);
        // Reject markings with the same paint on both sides, including a seam
        // shared by two tables. The net tape can have identical backgrounds.
        if(Math.hypot(data[inner]-data[outer],data[inner+1]-data[outer+1],data[inner+2]-data[outer+2])<32)continue;
      }
      // Bilinear interpolation permits a subpixel crossing even on tilted lines.
      const light=d=>{
        const u=x+d*nx,v=y+d*ny,i=Math.floor(u),k=Math.floor(v),r=u-i,s=v-k;
        const l=p=>Math.min(data[p],data[p+1],data[p+2]);
        const p=4*(i+w*k),q=p+4*w;
        return (1-s)*((1-r)*l(p)+r*l(p+4))+s*((1-r)*l(q)+r*l(q+4));
      };
      const left=light(-reach),right=light(reach);
      let d=0,peak=-Infinity;
      for(let k=1-reach;k<reach;k++) {
        const value=light(k);
        if(value>peak){d=k;peak=value;}
      }
      const flank=Math.max(left,right);
      if(peak<85 || peak<flank+32)continue;
      function crossing(sign,base) {
        const level=(peak+base)/2;
        let last=peak;
        for(let k=d+sign;Math.abs(k)<=reach;k+=sign) {
          const value=light(k);
          if(value<=level)return k-sign*(level-value)/(last-value);
          last=value;
        }
      }
      const outer=crossing(-1,left),inner=crossing(1,right);
      if(inner-outer>reach || inner-outer<.7)continue;
      // Do not snap across the dark gap to a brighter parallel line on a
      // second table, sign or picture border. Discard this section entirely.
      let competing=false;
      for(let k=1-reach;k<reach;k++) {
        if((k<outer-1 || k>inner+1) && light(k)>flank+.4*(peak-flank)){
          competing=true;break;
        }
      }
      if(competing)continue;
      points.push({t,d:tape?(outer+inner)/2:outer});
    }
    if(points.length<10)return null;
    // A sleeve, lettering or net post may obscure a contiguous part of a rail.
    // Find a line spanning the rail, then refit only its supporting sections.
    let inliers=[];
    for(let i=0;i<points.length;i++) for(let j=0;j<i;j++) {
      const l=points[j],r=points[i];
      if(r.t-l.t<.45*span)continue;
      const slope=(r.d-l.d)/(r.t-l.t);
      const fits=p=>Math.abs(p.d-l.d-(p.t-l.t)*slope)<.9*px;
      let count=0;
      for(const p of points)if(fits(p))count++;
      if(count>inliers.length)inliers=points.filter(fits);
    }
    if(inliers.length<Math.max(10,points.length*.65))return null;
    const mean=k=>inliers.reduce((s,p)=>s+p[k],0)/inliers.length;
    const mt=mean('t'),md=mean('d');
    const slope=inliers.reduce((s,p)=>s+(p.t-mt)*(p.d-md),0)/inliers.reduce((s,p)=>s+(p.t-mt)**2,0);
    return [a,b].map(([x,y],t)=>{
      const d=md+slope*(t-mt);
      return [x+d*nx,y+d*ny];
    });
  }

  // Convert one thumbnail detection to native-pixel evidence. Retain no frame buffers.
  function observe(frame,detection,t,width,height) {
    if (!frame || !frame.data || frame.data.length!==frame.width*frame.height*4 || !detection) return null;
    const cropped=!!(detection.perimeter && detection.cropped);
    const q=ordered(detection.corners,frame.width,frame.height,cropped);
    if (!q || !Number.isFinite(t) || !(width>0 && height>0)) return null;
    // A net crossing a half-table is not independent evidence of the scale.
    if(rails.surfaceSplit(frame,q)>=0) return null;
    if(!detection.perimeter && !coherentPaint(frame,q)) return null;
    function measure(corners) {
      const native=([u,v])=>[u*width/frame.width,v*height/frame.height];
      // Pixel centres on the resampled grid have a half-pixel offset at each
      // resolution. Keep the existing corner coordinate convention for inputs.
      const nativeSample=([u,v])=>[(u+.5)*width/frame.width-.5,(v+.5)*height/frame.height-.5];
      const cornerError=[],bandEvidence=[],stripeEvidence=[],tapes=[],measuredTapes=[];
      const lines=detection.inherited?null:corners.map((a,i)=>
        paintedLine(frame,a,corners[(i+1)%4])?.map(nativeSample));
      const evidence=[0,1].map(k=>{
        const q=rotate(corners,k),cal=G.calibrate(q,frame.width,frame.height);
        cornerError.push(cal.camera ? cal.camera.rmsPx/Math.max(frame.width,frame.height) : null);
        const stripe=cal.plane && marking(frame,q,cal.plane,false);
        const tape=cal.plane && detection.perimeter && marking(frame,q,cal.plane,true);
        stripeEvidence.push(stripe?.score ?? 0);
        bandEvidence.push(tape?.score ?? 0);
        tapes.push(tape ? tape.line.map(native) : null);
        const strength=Math.max(tape?.score ?? 0,cal.camera ? netEvidence(frame,cal,q) : 0);
        const netLine=tape?.line || (cal.camera && [-1,1].map(sign=>G.project(cal,[0,sign*P.TABLE.halfWidth,P.TABLE.net])));
        measuredTapes.push(netLine?.every(Boolean) && !detection.inherited && strength>=.52 ?
          paintedLine(frame,...netLine,true)?.map(nativeSample) : null);
        return strength;
      });
      return {t,corners:corners.map(native),lines,measuredTapes,cropped,
        confidence:detection.confidence,perimeter:!!detection.perimeter,netEvidence:evidence,bandEvidence,
        stripeEvidence,tapes,cornerError,inherited:!!detection.inherited};
    }
    const original=measure(q);
    // A colour cluster alone can end on clothing or on the net itself.
    // Require the raised cord in addition to its four painted fragments.
    if(detection.isolated && Math.max(...original.netEvidence)<.45)return null;
    // A measured four-line perimeter already supplies the outside of the markings.
    // Extending a complete table by colour can pull a rail onto a shirt or apron.
    if(detection.perimeter) return original;
    const refined=extendVisibleEnds(frame,q);
    if(refined && rails.surfaceSplit(frame,refined)<0) {
      const alternative=measure(refined);
      if(Math.max(...alternative.netEvidence)>=Math.max(.32,Math.max(...original.netEvidence)-.06) &&
         (!detection.surfaceMask || visibleBoundary(frame,refined))) return alternative;
    }
    return !detection.surfaceMask || visibleBoundary(frame,q) ? original : null;
  }

  // Recheck the ranking after surface validation and any end-line extension.
  // Only one vote per exposure may reach the fixed-camera consensus.
  function observeTables(frame,detections,t,width,height) {
    const valid=[];
    for(let proposal of detections) {
      let measurement=observe(frame,proposal,t,width,height);
      if(!measurement && proposal.alternatives) {
        for(const other of proposal.alternatives) {
          measurement=observe(frame,other,t,width,height);
          if(measurement){proposal=other;break;}
        }
      }
      if(!measurement)continue;
      // A colour or AI mask alone is not a rail reference. Verify the outside
      // of all four painted lines and the net on the actual frame first.
      if(!proposal.perimeter && measurement.lines?.every(Boolean) &&
         Math.max(...measurement.netEvidence)>=.45 && measurement.cornerError.some(Number.isFinite)) {
        const corners=measurement.corners.map(([x,y])=>[x*frame.width/width,y*frame.height/height]);
        valid.push({proposal:{...proposal,corners,perimeter:true},measurement:{...measurement,perimeter:true}});
      } else valid.push({proposal,measurement});
    }
    // A background sign can be larger than the playing area. Discard a
    // colour-only distractor when another surface has measured rails and net.
    if(valid.some(v=>v.proposal.isolated && Math.max(...v.measurement.netEvidence)>=.65)) {
      for(let i=valid.length-1;i>=0;i--)if(!valid[i].proposal.perimeter &&
         Math.max(...valid[i].measurement.netEvidence)<.32)valid.splice(i,1);
    }
    valid.sort((a,b)=>rails.area(b.measurement.corners)-rails.area(a.measurement.corners));
    const best=valid[0];
    return {proposal:best?.proposal ?? detections[0] ?? null,measurement:best?.measurement ?? null,
      others:valid.slice(1).map(p=>p.proposal.corners)};
  }

  // A paused frame may hide both end corners. Keep a known calibration only
  // if this frame still shows its net and two adjoining painted edges.
  function supportsCamera(frame,corners,width,height) {
    const q=corners.map(([x,y])=>[x*frame.width/width,y*frame.height/height]);
    const cropped=q.some(([x,y])=>x<0 || y<0 || x>=frame.width || y>=frame.height);
    const check=observe(frame,{corners:q,perimeter:true,cropped,confidence:1},0,width,height);
    if(!check || check.netEvidence[0]<.50)return false;
    const tolerance=Math.max(2.5,.004*Math.max(frame.width,frame.height))*width/frame.width;
    const visible=check.lines.map((line,i)=>line && line.every((p,j)=>
      distance(p,check.corners[(i+j)%4])<=tolerance));
    return visible.some((ok,i)=>ok && visible[(i+1)%4]);
  }

  // Propose a perimeter on the temporal median, then remeasure it in the
  // source images. Never count the composite itself as a camera observation.
  function recoverOccluded(recent,width,height) {
    const last=recent.at(-1);
    if(!last || recent.length<3)return null;
    const samples=[];
    for(let i=recent.length-1;i>=0 && samples.length<5;i--) {
      const s=recent[i],gap=samples.length?samples.at(-1).t-s.t:0;
      if(last.t-s.t>1.6 || gap>.55 || s.frame.width!==last.frame.width || s.frame.height!==last.frame.height)break;
      if(samples.length && gap<.05)continue;
      samples.push(s);
    }
    if(samples.length<3)return null;
    if(samples.length===4)samples.pop();
    const {frame,mask}=rails.temporalSurface(samples);
    const scene=observeTables(frame,detector.detectTables(frame,mask),last.t,width,height);
    const estimate=scene.measurement;
    if(!estimate?.perimeter || Math.max(...estimate.netEvidence)<.45)return null;
    const corners=estimate.corners.map(([x,y])=>[x*frame.width/width,y*frame.height/height]);
    const proposal={...scene.proposal,corners},ref=rails.reference(frame,proposal);
    if(!ref)return null;
    const rows=[],votes=[0,0,0,0];
    for(const sample of samples) {
      const prev=sample.previous;
      if(prev && rails.largerTable(prev.corners,estimate.corners))return null;
      if(prev?.perimeter && !prev.inherited && Math.max(...prev.netEvidence)>.45 &&
        align(estimate.corners,prev.corners).max>.025*Math.max(width,height) &&
        !rails.largerTable(estimate.corners,prev.corners))return null;
      const support=rails.edgeMatches(sample.frame,ref);
      if(support.filter(v=>v>=.45).length<3)continue;
      const measurement=observe(sample.frame,proposal,sample.t,width,height);
      if(!measurement || Math.max(...measurement.netEvidence)<.32)continue;
      const visible=measurement.lines.map((line,i)=>line && support[i]>=.40);
      if(visible.filter(Boolean).length<2)continue;
      visible.forEach((ok,i)=>{if(ok)votes[i]++;else measurement.lines[i]=null;});
      rows.push({sample,measurement:{...measurement,recovered:true}});
    }
    // A stationary sign, pan, cut, or one short flash of the entire table
    // cannot establish all four painted boundaries in multiple exposures.
    if(rows.length<3 || rows[0].sample!==last || votes.some(n=>n<2))return null;
    if(!select(rows.map(r=>r.measurement),width,height).ok)return null;
    return {proposal,rows,others:scene.others};
  }

  // Preserve measured frames when a long stretch of tracked perimeters
  // would otherwise occupy all nine slots in the camera fit.
  function sampleForFit(samples) {
    const spread=(rows,n)=>Array.from({length:n},(_,i)=>rows[n===1?0:Math.round(i*(rows.length-1)/(n-1))]);
    if(samples.length<=9)return samples;
    const direct=samples.filter(p=>!p.inherited);
    if(direct.length>=9)return spread(direct,9);
    return [...direct,...spread(samples.filter(p=>p.inherited),9-direct.length)].sort((a,b)=>a.t-b.t);
  }

  // Normalize the inherent 180-degree ambiguity. Choose the closer-looking end
  // for end-on views, or the screen-left player when the ends are level.
  function chooseEnd(q) {
    const ys=q.map(p=>p[1]), height=Math.max(...ys)-Math.min(...ys);
    const dy=(q[0][1]+q[1][1]-q[2][1]-q[3][1])/2;
    const flip=Math.abs(dy)>.24*height ? dy<0 : q[0][0]+q[1][0]>q[2][0]+q[3][0];
    return flip ? rotate(q,2) : q;
  }

  const swapAxes=corners=>chooseEnd(rotate(corners,1));

  // The tape line and both end lines share the same vanishing point, including
  // when it is at infinity. Use that direction even if focal length is weak.
  function fromMarkedTape(corners,width,height,options) {
    if(corners.length!==4) return null;
    const fits=[corners,swapAxes(corners)].map(q=>{
      const cal=G.calibrate(q,width,height,options);
      if(!cal.plane) return {corners:q,cal,error:Infinity};
      const [a,b]=options.netLine.map(p=>G.undistortPixel(cal,p));
      if(!a || !b)return {corners:q,cal,error:Infinity};
      const mid=a.map((v,i)=>(v+b[i])/2),dx=b[0]-a[0],dy=b[1]-a[1];
      const {h,size}=cal.plane;
      const x=size*h[1]+h[7]*(width/2-mid[0]), y=size*h[4]+h[7]*(height/2-mid[1]);
      const error=Math.abs(dx*y-dy*x)/(Math.hypot(dx,dy)*Math.hypot(x,y));
      return {corners:q,cal,error};
    }).sort((a,b)=>a.error-b.error);
    return fits[0].error<.24 && fits[1].error-fits[0].error>.20 ? fits[0] : null;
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

  function commonTape(measurements,scale) {
    const candidates=measurements.filter(p=>p.score>=.52 && p.line);
    for(const {line:ref} of candidates) {
      const consistent=candidates.map(({line})=>distance(line[0],ref[0])>distance(line[1],ref[0]) ? line.slice().reverse() : line)
        .filter(line=>line.every((p,i)=>distance(p,ref[i])<=Math.max(3,.008*scale)));
      if(consistent.length>=2)
        return ref.map((_,i)=>[0,1].map(k=>median(consistent.map(line=>line[i][k]))));
    }
    return null;
  }

  // Compare line offsets at both ends of a common segment. A nearby stripe
  // crossing one endpoint, or two competing outlines, must not change the pose.
  function supportingLines(lines,reference,scale) {
    if(lines.length<2 || !reference.every(Boolean))return [];
    const rows=[];
    for(const line of lines) {
      if(!Array.isArray(line) || line.length!==2 || !line.every(Array.isArray))continue;
      const [a,b]=line,len=distance(a,b);
      if(!(len>5))continue;
      const sign=distance(a,reference[0])>distance(b,reference[0])?-1:1;
      const offsets=reference.map(([u,v])=>sign*((u-a[0])*(b[1]-a[1])-(v-a[1])*(b[0]-a[0]))/len);
      if(offsets.every(d=>Math.abs(d)<=Math.max(4,scale*.005)))rows.push({line,offsets});
    }
    if(rows.length<2)return [];
    const center=[0,1].map(i=>median(rows.map(r=>r.offsets[i])));
    const consistent=rows.filter(r=>r.offsets.every((d,i)=>Math.abs(d-center[i])<=Math.max(1,scale*.0013)));
    return consistent.length>=2 && 2*consistent.length>lines.length ? consistent.map(r=>r.line) : [];
  }

  function jointCalibration(group,corners,cal) {
    const frames=group.filter(m=>!m.sample.inherited && m.sample.lines).map(m=>({
      sample:m.sample,shift:align(corners,m.sample.q).shift
    }));
    if(frames.length<2)return null;
    const scale=cal.plane.size;
    const lines=corners.map((a,i)=>supportingLines(
      frames.map(m=>m.sample.lines[(i+m.shift)%4]).filter(Boolean),[a,corners[(i+1)%4]],scale));
    const tapes=supportingLines(
      frames.map(m=>m.sample.measuredTapes?.[m.shift%2]).filter(Boolean),
      [-1,1].map(sign=>G.project(cal,[0,sign*P.TABLE.halfWidth,P.TABLE.net])),scale);
    return G.refineCameraLines(cal,corners,lines,tapes);
  }

  function select(proposals,width,height,{preview=false}={}) {
    const base={ok:false,reason:'no-table',corners:[],cal:null,t:null,firstT:null,lastT:null,support:0};
    if(!Array.isArray(proposals) || !Number.isFinite(width) || !Number.isFinite(height) || !(width>0 && height>0)) return base;
    let samples=[];
    for(const p of proposals) {
      if (!p || !Number.isFinite(p.t) || !Number.isFinite(p.confidence) || p.confidence<.50 || p.confidence>1) continue;
      const q=ordered(p.corners,width,height,p.cropped && p.perimeter);
      if(!q) continue;
      const i=samples.findIndex(s=>Math.abs(s.t-p.t)<.001);
      if(i<0) samples.push({...p,q});
      else if(rails.largerTable(q,samples[i].q)) samples[i]={...p,q};
    }
    if(!samples.length) return base;
    // Distractors can recur throughout a shot (e.g. a blue advertisement).
    // Exclude them from consensus when a playable table has visual support.
    const verified=samples.filter(p=>p.netEvidence && Math.max(...p.netEvidence)>=.32);
    if(verified.length>1) samples=verified;
    const scale=Math.max(width,height);
    // Build consensus about the same physical corners irrespective of detector
    // numbering. The maximum error prevents averaging an occluded far corner
    // from another camera together with three apparently compatible corners.
    function neighborhood(anchor) {
      return samples.map(p=>({...align(anchor.q,p.q),sample:p}))
        .filter(m=>m.rms<=scale*.014 && m.max<=scale*.030);
    }
    const candidates=(verified.length?verified:samples).map(neighborhood).sort((a,b)=>b.length-a.length ||
      median(a.map(m=>m.rms))-median(b.map(m=>m.rms)));
    const group=candidates[0], support=group.length;
    const members=new Set(group.map(m=>m.sample));
    const other=candidates.find(row=>row.length>=2 && row.every(m=>!members.has(m.sample)));
    // Reject competing, equally consistent camera views before attaching a 3D
    // trajectory to the wrong section of the video.
    const firstT=Math.min(...group.map(m=>m.sample.t)),lastT=Math.max(...group.map(m=>m.sample.t));
    const direct=group.filter(m=>!m.sample.inherited);
    const geometry=direct.length>=2?direct:group;
    const consensus=Array.from({length:4},(_,i)=>[0,1].map(j=>median(geometry.map(m=>m.q[i][j]))));
    // Choose the frame whose individual corner proposal best represents the fit.
    const discrepancy=m=>Math.hypot(...m.q.map((p,i)=>distance(p,consensus[i])));
    const representative=group.reduce((a,b)=>discrepancy(a)<=discrepancy(b)?a:b);
    const timing={t:representative.sample.t,firstT,lastT,support};
    const pending=(reason, corners=consensus, plane=null)=>({...base,...timing,reason,corners,
      cal:plane ? {ok:true,reason,plane,camera:null} : null});
    if (other) return pending('camera-change');
    if (!preview && (support<2 || group.every(m=>m.sample.inherited))) return pending('single-frame');
    const cropped=group.some(m=>m.sample.cropped);
    if(cropped && !preview && direct.length<2)return pending('single-frame');
    const confidence=median(group.map(m=>m.sample.confidence));
    const fits=[0,1].map(axis=>{
      // A partially occluded far edge can recur in several frames. Combine
      // accurate visible-edge proposals when at least two independent views
      // better satisfy the metric rectangle. Errors are in units of image width.
      const error=m=>m.sample.cornerError?.[(axis+m.shift)%2];
      const measured=geometry.filter(m=>Number.isFinite(error(m)));
      const bestError=Math.min(...measured.map(error));
      const sharp=measured.filter(m=>error(m)<=Math.max(.0011,2*bestError));
      const q=sharp.length>=2 ? Array.from({length:4},(_,i)=>
        [0,1].map(j=>median(sharp.map(m=>m.q[i][j])))) : consensus;
      const corners=chooseEnd(rotate(q,axis));
      const cal=G.calibrate(corners,width,height);
      const sampleIndex=m=>(axis+m.shift)%2;
      const tape=group.map(m=>({score:m.sample.bandEvidence?.[sampleIndex(m)] ?? 0,line:m.sample.tapes?.[sampleIndex(m)]}));
      const stripe=group.map(m=>m.sample.stripeEvidence?.[sampleIndex(m)] ?? 0);
      // A short-axis swap changes which predicted net was tested on each frame.
      const evidence=group.map(m=>m.sample.netEvidence?.[sampleIndex(m)]).filter(Number.isFinite);
      const net=evidence.length?median(evidence):null;
      return {corners,cal,net,tape,band:median(tape.map(p=>p.score)),stripe:median(stripe)};
    });
    function strong(field,threshold,margin) {
      return fits.find((f,i)=>f[field]>=threshold && f[field]-fits[1-i][field]>=margin);
    }
    // Decide which physical edge is the width before considering depth. A
    // plausible focal length for the swapped rectangle cannot overrule the
    // actual elevated cord or a clear painted longitudinal stripe.
    const band=strong('band',.53,.23), stripe=strong('stripe',.60,.27);
    // Outside the image, a small slope error can produce an apparently
    // plausible rectangle on the wrong axis. Require independent net evidence
    // in that orientation even if only one pinhole solution is possible.
    const netDirection=cropped && strong('net',.45,.15);
    if(cropped && !netDirection)return pending('ambiguous-baseline');
    // A net along the ground can look like the painted stripe on a small
    // table image. Require more continuous paint when the opposite camera
    // hypothesis also projects onto a visible net.
    const contestedStripe=stripe && fits.some(f=>f!==stripe && f.net>=.35 && f.net-(stripe.net ?? 0)>=.17);
    // In a side view, the tape can project almost onto the centre line of
    // the swapped rectangle. One clear raised band plus persistent, strong
    // evidence at its predicted physical height resolves that ambiguity.
    const confirmedTape=contestedStripe && fits.find(f=>f!==stripe && f.cal.camera &&
      f.net>=.78 && stripe.net<.16 && f.tape.some(p=>p.score>=.60 && p.line));
    const oriented=netDirection || band || confirmedTape || (stripe && (!contestedStripe || stripe.stripe>=.78) ? stripe : null);
    function accepted(corners,cal) {
      const refined=jointCalibration(group,corners,cal);
      return {...timing,ok:true,reason:null,...(refined || {corners,cal})};
    }
    if(oriented) {
      let cal=oriented.cal;
      if(!cal.camera && oriented===band) {
        const netLine=commonTape(band.tape,scale);
        if(netLine) cal=G.calibrate(band.corners,width,height,{netLine});
      }
      if(!cal.camera)
        return pending(oriented.cal.reason || 'weak-perspective',oriented.corners,oriented.cal.plane);
      if(band || oriented.net>=.16 || group.filter(m=>m.sample.perimeter).length>=2)
        return accepted(oriented.corners,cal);
      return pending('weak-table',oriented.corners);
    }
    const possible=fits.filter(f=>f.cal.camera);
    if(!possible.length) {
      const choice=fits[1].band>fits[0].band ? fits[1] : fits[0];
      return pending(choice.cal.plane ? 'ambiguous-baseline' : 'camera-mismatch',choice.corners,choice.cal.plane);
    }
    possible.sort((a,b)=>(b.net ?? 0)-(a.net ?? 0));
    const best=possible[0],otherFit=possible[1];
    if(otherFit && (best.net===null || best.net<.35 || best.net-(otherFit.net ?? 0)<.15))
      return pending('ambiguous-baseline',best.corners);
    // Strong visual boundary evidence can support an oblique, geometrically
    // unique camera even if the net has very little contrast. A simple blue
    // quadrilateral with no supporting line or net is too weak for automatic 3D.
    if((best.net!==null && best.net<.16) || (confidence<.65 && (best.net===null || best.net<.32)))
      return pending('weak-table',best.corners);
    return accepted(best.corners,best.cal);
  }

  const api={observe,observeTables,select,sampleForFit,recoverOccluded,supportsCamera,swapAxes,fromMarkedTape};
  if(typeof module==='object' && module.exports) module.exports=api;
  if(global) global.RubberVideoAutoCal=api;
})(typeof window!=='undefined'?window:null);
