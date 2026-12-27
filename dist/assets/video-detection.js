// Local, deterministic proposals for a fixed camera. Coordinates are pixels in the input frame.
(function (global) {
  'use strict';

  const paintedTable = global ? global.RubberVideoTableLines : require('./video-table-lines.js');

  function valid(frame) {
    return frame && Number.isInteger(frame.width) && Number.isInteger(frame.height) &&
      frame.width > 4 && frame.height > 4 && frame.data && frame.data.length === frame.width * frame.height * 4;
  }

  function cross(a, b, p) {
    return (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
  }

  function quadFromHull(points,polygon) {
    points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const half = (list) => {
      const h = [];
      for (const p of list) {
        while (h.length >= 2 && cross(h[h.length - 2], h[h.length - 1], p) <= 0) h.pop();
        h.push(p);
      }
      h.pop();
      return h;
    };
    const hull = half(points).concat(half(points.reverse()));
    while (hull.length > 4) {
      let remove = 0, smallest = Infinity;
      for (let i = 0; i < hull.length; i++) {
        const a = hull[(i + hull.length - 1) % hull.length], b = hull[i], c = hull[(i + 1) % hull.length];
        const altitude = Math.abs(cross(a, c, b)) / (Math.hypot(c[0] - a[0], c[1] - a[1]) || 1);
        if (altitude < smallest) { smallest = altitude; remove = i; }
      }
      // Preserve real cut corners, but not the steps from rasterisation.
      if (polygon && !polygon.length && hull.length<=9 && smallest>1.15) polygon.push(...hull);
      hull.splice(remove, 1);
    }
    return hull;
  }

  // Start with the lowest visually horizontal edge, then resolve the baseline.
  // Four image corners alone do not distinguish side cameras or the players' identities.
  function orderQuad(q, w, h) {
    const score = (a, b) => (a[1] + b[1]) / 2 - Math.abs(b[1] - a[1]) * 0.65;
    let k = 0;
    for (let i = 1; i < 4; i++) if (score(q[i], q[(i + 1) % 4]) > score(q[k], q[(k + 1) % 4])) k = i;
    let r = Array.from({length: 4}, (_, i) => q[(k + i) % 4]);
    if (r[0][0] > r[1][0]) r = [r[1], r[0], r[3], r[2]];
    // A diagonal intersection fixes four relative corner depths for a plane.
    // With a centered principal point, orthogonal sides also constrain focal
    // length. Estimate the longer rectangle edge so sideline footage receives
    // baseline labels on its left/right ends rather than on its long sidelines.
    const delta = (a,b)=>a.map((v,i)=>v-b[i]);
    const det = (a,b)=>a[0]*b[1]-a[1]*b[0];
    const ac=delta(r[2],r[0]),bd=delta(r[3],r[1]),ab=delta(r[1],r[0]);
    const denom=det(ac,bd);
    if (Math.abs(denom)<.001) return r;
    const u=det(ab,bd)/denom, v=det(ab,ac)/denom, z=[1-u,1-v,u,v];
    const space=r.map(([x,y],i)=>[(x-w/2)*z[i],(y-h/2)*z[i],z[i]]);
    const a=delta(space[1],space[0]), b=delta(space[3],space[0]);
    const f2=-(a[0]*b[0]+a[1]*b[1])/(a[2]*b[2]), scale=Math.max(w,h);
    const focal=(f2>(.32*scale)**2 && f2<(3*scale)**2) ? Math.sqrt(f2) : scale;
    const length=t=>Math.hypot(t[0],t[1],t[2]*focal);
    if (length(a)>length(b)*1.12) {
      const apparentHeight=Math.max(...r.map(p=>p[1]))-Math.min(...r.map(p=>p[1]));
      const nearlySideOn=Math.abs(r[0][1]+r[3][1]-r[1][1]-r[2][1])<.48*apparentHeight;
      const start=!nearlySideOn && z[1]+z[2]<.96*(z[0]+z[3]) ? 1 : 3;
      r=r.slice(start).concat(r.slice(0,start));
    }
    return r;
  }

  // Estimate a straight edge in local normal coordinates; occluders and jersey
  // highlights can displace a minority of samples well off the playing surface.
  function fitOffsets(offsets, tolerance) {
    if (offsets.length>=12) {
      const slopes=[];
      for (let j=0;j<offsets.length;j++) for (let k=0;k<j;k++) {
        if (offsets[j][0]-offsets[k][0]>.28) slopes.push((offsets[j][1]-offsets[k][1])/(offsets[j][0]-offsets[k][0]));
      }
      if (slopes.length) {
        const slope=median(slopes), intercept=median(offsets.map(([t,d])=>d-t*slope));
        const inliers=offsets.filter(([t,d])=>Math.abs(d-(intercept+slope*t))<tolerance);
        if (inliers.length>=12 && inliers.length>=offsets.length*.62) return {intercept,slope,support:inliers.length/29};
      }
    }
    return {intercept:0,slope:0,support:0};
  }

  function refineCorners(frame, q, step, edgeSupport) {
    const width = frame.width, height = frame.height;
    const reach = Math.max(5, Math.min(32, step*2.3 + Math.min(width,height)*.010));
    const lines = q.map((a, i) => {
      const b = q[(i+1)%4], dx = b[0]-a[0], dy = b[1]-a[1], length = Math.hypot(dx,dy);
      const nx = -dy/length, ny = dx/length;
      const offsets = [];
      for (let k=2; k<=30; k++) {
        const t=k/32, x=a[0]+dx*t, y=a[1]+dy*t;
        const sample = d => {
          const xx=Math.max(0,Math.min(width-2,x+nx*d)), yy=Math.max(0,Math.min(height-2,y+ny*d));
          return rgb(frame,xx,yy);
        };
        const inner = sample(reach), base = Math.min(...inner);
        let peak=base;
        for (let d=reach;d>=-reach;d-=1) {
          const p=sample(d),lo=Math.min(...p),hi=Math.max(...p);
          if (hi-lo<Math.max(44,hi*.48)) peak=Math.max(peak,lo);
        }
        const threshold=base+Math.max(22,(peak-base)*.54);
        let start = null, best = null, strength = 0;
        for (let d=reach;d>=-reach;d-=.5) {
          const p=sample(d), lo=Math.min(...p), hi=Math.max(...p);
          // Outer boundary of a locally bright line on the playing surface.
          const bright = lo > threshold && hi-lo < Math.max(44,hi*.48);
          if (bright && start === null) { start=d; strength=0; }
          if (bright) strength=Math.max(strength,lo-base);
          if (!bright && start !== null) {
            const breadth=start-d;
            if (breadth >= .55 && breadth < reach*1.5 && start < reach-.5) {
              const rank=strength - Math.abs((start+d)/2)*1.4;
              if (!best || rank>best.rank) best={offset:d+.25,rank};
            }
            start=null;
          }
        }
        if (best) offsets.push([t,best.offset]);
        else {
          // A light backdrop can merge visually with the white marking. Locate
          // the colour transition out of the blue/green playing surface instead.
          const back=sample(reach*.75), contrast=p=>Math.hypot(...p.map((v,j)=>v-inner[j]));
          const cutoff=Math.max(36,3.5*contrast(back));
          for(let d=reach*.7;d>-reach+1;d-=.5) {
            if(contrast(sample(d))<=cutoff || contrast(sample(d-1))<=cutoff) continue;
            offsets.push([t,d+.25]); break;
          }
        }
      }
      const fit=fitOffsets(offsets,Math.max(1.5,step*.6));
      if (edgeSupport) edgeSupport.push(fit.support);
      const {intercept,slope}=fit;
      const ax=a[0]+nx*intercept, ay=a[1]+ny*intercept;
      return {x:ax,y:ay,dx:dx+nx*slope,dy:dy+ny*slope};
    });
    return intersectEdges(q,lines,reach*3,width,height);
  }

  function intersectEdges(q,lines,maxMove,width,height) {
    return q.map((p,i)=>{
      const a=lines[(i+3)%4], b=lines[i], det=a.dx*b.dy-a.dy*b.dx;
      if (!det) return p;
      const t=((b.x-a.x)*b.dy-(b.y-a.y)*b.dx)/det;
      const x=a.x+t*a.dx,y=a.y+t*a.dy;
      return Math.hypot(x-p[0],y-p[1])<=maxMove && x>=0 && x<width && y>=0 && y<height ? [x,y] : p;
    });
  }

  // Collect foreground pixels, bridging only narrow horizontal/vertical gaps such as the net.
  function component(mask, seen, queue, j, w, h, xGap, yGap, canBridge) {
    let read = 0, size = 1;
    queue[0] = j; seen[j] = 1;
    while (read < size) {
      const p = queue[read++], x = p % w, y = Math.floor(p / w);
      for (let axis = 0; axis < 4; axis++) {
        const dx = axis === 0 ? -1 : axis === 1 ? 1 : 0, dy = axis === 2 ? -1 : axis === 3 ? 1 : 0;
        const gap = dx ? xGap : yGap;
        for (let d = 1; d <= gap; d++) {
          const xx = x + dx * d, yy = y + dy * d;
          if (xx < 0 || xx >= w || yy < 0 || yy >= h) break;
          const z = yy * w + xx;
          if (!mask[z]) continue;
          if (canBridge && d>1 && !canBridge(x,y,dx,dy,d)) break;
          if (!seen[z]) { seen[z] = 1; queue[size++] = z; }
          break;
        }
      }
    }
    return size;
  }

  // The four surviving hull pixels describe an inscribed quad: rounded corners
  // can pull a whole side inward on a shallow side-on view. Fit the actual mask
  // boundary along each side, then intersect the lines to recover the corners.
  function fitMaskEdges(q, data, w, h) {
    const reach=Math.max(2,Math.min(w,h)*.06);
    const lines=q.map((a,i)=>{
      const b=q[(i+1)%4], c=q[(i+2)%4], e=q[(i+3)%4];
      const dx=b[0]-a[0], dy=b[1]-a[1], length=Math.hypot(dx,dy);
      const nx=-dy/length, ny=dx/length, offsets=[];
      for (let k=2;k<=30;k++) {
        const t=k/32, x=a[0]+dx*t, y=a[1]+dy*t;
        const oppositeX=e[0]+(c[0]-e[0])*t, oppositeY=e[1]+(c[1]-e[1])*t;
        const limit=Math.min(reach,((oppositeX-x)*nx+(oppositeY-y)*ny)*.4);
        let inside=false;
        for (let d=limit;d>=-limit;d-=.5) {
          const u=Math.round(x+nx*d), v=Math.round(y+ny*d);
          const on=u>=0 && u<w && v>=0 && v<h && data[v*w+u];
          if (inside && !on) {offsets.push([t,d+.25]);break;}
          inside=!!on;
        }
      }
      const fit=fitOffsets(offsets,.95);
      return {x:a[0]+nx*fit.intercept,y:a[1]+ny*fit.intercept,
        dx:dx+nx*fit.slope,dy:dy+ny*fit.slope};
    });
    return intersectEdges(q,lines,reach*3,w,h);
  }

  function tableFromMask(frame, mask) {
    return maskedTables(frame,mask)[0] || null;
  }

  function maskedTables(frame,mask) {
    if (!valid(frame) || !mask) return [];
    const {width:w, height:h, data} = mask, n = w*h;
    if (!Number.isInteger(w) || !Number.isInteger(h) || w<5 || h<5 || !data || data.length!==n) return [];
    const seen = new Uint8Array(n), queue = new Int32Array(n);
    const candidates=[];
    const gap = Math.max(2, Math.round(Math.min(w,h)*.017));
    for (let j=0; j<n; j++) {
      if (!data[j] || seen[j]) continue;
      const size = component(data,seen,queue,j,w,h,gap,gap);
      if (size<n*.018 || size>n*.9) continue;
      // A cropped foreground region can have more pixels than every complete
      // table. Check each component before ranking its refined quadrilateral.
      const candidate=maskSurface(frame,mask,queue.subarray(0,size));
      if(candidate) candidates.push(candidate);
    }
    return paintedTable.rankTables(candidates);
  }

  function maskSurface(frame,{width:w,height:h,data},pixels) {
    const left = new Int32Array(h).fill(w), right = new Int32Array(h).fill(-1);
    let touchesFrame=false;
    for (const p of pixels) {
      const x=p%w, y=Math.floor(p/w);
      if (!x || !y || x===w-1 || y===h-1) touchesFrame=true;
      left[y]=Math.min(left[y],x); right[y]=Math.max(right[y],x);
    }
    const boundary=[];
    for (let y=0;y<h;y++) {
      // Thin appendages (net posts, balls) should not set a hull vertex.
      if (right[y]-left[y]<2) continue;
      boundary.push([left[y],y],[right[y],y]);
    }
    const polygon=[],hull=quadFromHull(boundary,polygon);
    if (hull.length!==4) return null;
    const sx=frame.width/w, sy=frame.height/h;
    const toSource=([x,y])=>[(x+.5)*sx-.5,(y+.5)*sy-.5];
    const restored=restoreCorners(frame,polygon.map(toSource),pixels.length*sx*sy,Math.max(sx,sy));
    // An image boundary is not a table marking. Only independently fitted
    // rails can rescue a component that runs off the sensor.
    if(restored || touchesFrame) return restored;
    const q=fitMaskEdges(hull,data,w,h);
    const area=(cross(q[0],q[1],q[2])+cross(q[0],q[2],q[3]))/2;
    const fill=pixels.length/area;
    if (area<w*h*.018 || fill<.68 || fill>1.22) return null;
    if (q.some((p,i)=>Math.hypot(p[0]-q[(i+1)%4][0],p[1]-q[(i+1)%4][1])<Math.min(w,h)*.048)) return null;
    const source=q.map(toSource);
    const support=[];
    const corners=refineCorners(frame,source,Math.max(sx,sy),support);
    // A segmentation boundary alone is insufficient evidence of metric table edges.
    if (support.filter(v=>v>0).length<3) return null;
    const strength=support.reduce((a,b)=>a+b,0)/4;
    const confidence=Math.min(.96,.40+.27*Math.min(fill,1/fill)+.30*strength);
    return checkSurface(frame,corners,confidence);
  }

  function checkSurface(frame,q,confidence) {
    const corners=paintedTable.completePerimeter(frame,q);
    return corners ? {corners:orderQuad(corners,frame.width,frame.height),confidence,surfaceMask:true} : null;
  }

  function restoreCorners(frame,polygon,area,step,complete=false) {
    const result=paintedTable.clippedPerimeter(frame,polygon,area,step,complete);
    if(!result) return null;
    const corners=orderQuad(result.corners,frame.width,frame.height);
    const occludedCorners=result.occludedCorners.map(i=>corners.indexOf(result.corners[i]));
    return {...result,corners,occludedCorners,surfaceMask:true};
  }

  function turnedPerimeters(frame) {
    const {width:w,height:h,data}=frame;
    // The painted-rail detector starts with image rows. Portrait footage can
    // contain a landscape camera image rolled a quarter-turn in either direction.
    if(h<=w) return [];
    const results=[];
    const rgba=new Uint8ClampedArray(data.length);
    for(const clockwise of [false,true]) {
      for(let y=0;y<h;y++) for(let x=0;x<w;x++) {
        const i=4*(y*w+x),j=4*(clockwise?x*h+(h-1-y):(w-1-x)*h+y);
        rgba[j]=data[i];rgba[j+1]=data[i+1];rgba[j+2]=data[i+2];rgba[j+3]=data[i+3];
      }
      for(const proposal of paintedTable.detectAll({width:h,height:w,data:rgba})) {
        const corners=proposal.corners.map(([u,v])=>clockwise?[v,h-1-u]:[w-1-v,u]);
        results.push({...proposal,corners});
      }
    }
    return results;
  }

  function detectTables(frame,maskPrior=null) {
    if (!valid(frame)) return [];
    const outlined=[...paintedTable.detectAll(frame,maskPrior),...turnedPerimeters(frame)]
      .map(p=>({...p,corners:orderQuad(p.corners,frame.width,frame.height)}));
    const masked=maskedTables(frame,maskPrior);
    const tables=paintedTable.rankTables([...masked.filter(t=>t.occludedCorners),...outlined,...masked.filter(t=>!t.occludedCorners)]);
    const {recovered,results}=colourTables(frame,tables);
    const ranked=paintedTable.rankTables([...recovered,...tables,...results]);
    // A similarly coloured floor or curtain can swallow the entire table.
    // Only run the narrower search if the broad passes found no perimeter.
    if(ranked.some(p=>p.perimeter && (p.marking??1)>.60))return ranked;
    const isolated=isolatedTables(frame);
    for(const p of paintedTable.oblique(frame)) {
      isolated.push({...p,corners:orderQuad(p.corners,frame.width,frame.height)});
    }
    if(!isolated.length)return ranked;
    const selected=paintedTable.rankTables([...isolated.filter(p=>ranked.every(q=>
      !q.perimeter || paintedTable.distinct(q.corners,p.corners) || p.marking>q.marking+.08)),...ranked]);
    // At low viewing angles one or two pixels can decide whether the raised
    // net projects onto the tape. Keep a bounded set of alternative fits of
    // the same surface for independent verification, not as additional tables.
    for(const p of selected)if(p.isolated) {
      p.alternatives=[...isolated,...ranked].filter(q=>p!==q &&
        !paintedTable.distinct(p.corners,q.corners)).slice(0,4);
    }
    return selected;
  }

  function detectTable(frame,maskPrior=null) {
    return detectTables(frame,maskPrior)[0] || null;
  }

  // Exclude only points on another detected surface. A lob or an off-table
  // stroke can be far outside the selected quadrilateral.
  function ballFilter(corners,others,sx=1,sy=1) {
    if(!others.length) return null;
    return ({x,y})=>{
      const p=[x/sx,y/sy];
      return paintedTable.contains(corners,p) || !others.some(q=>paintedTable.contains(q,p));
    };
  }

  // Search for repeated paint colours in the central part of the picture.
  // Quantize all three channels: a blue curtain and a blue tabletop can have
  // equal peak intensities but very different red and green components.
  function isolatedTables(frame) {
    const {data,width,height}=frame,step=Math.max(1,Math.ceil(Math.max(width,height)/240));
    const w=Math.ceil(width/step),h=Math.ceil(height/step),n=w*h;
    const hist=new Uint32Array(4096),mask=new Uint8Array(n),seen=new Uint8Array(n),queue=new Int32Array(n);
    for(let y=Math.floor(.24*h);y<.74*h;y++)for(let x=Math.floor(.24*w);x<.76*w;x++) {
      const i=4*step*(width*y+x),r=data[i],g=data[i+1],b=data[i+2],peak=Math.max(g,b);
      if(peak>45 && peak-r>15)hist[((r>>4)<<8)|((g>>4)<<4)|(b>>4)]++;
    }
    const proposals=[],gap=Math.max(2,Math.ceil(.027*Math.max(width,height)/step));
    const colour=k=>[(k>>8)*16+8,((k>>4)&15)*16+8,(k&15)*16+8];
    for(let j=0;j<4;j++) {
      let best=0;
      for(let k=1;k<hist.length;k++)if(hist[k]>hist[best])best=k;
      if(hist[best]<n*.002)break;
      const [r,g,b]=colour(best);
      const diff=(u,v,t)=>(r-u)**2+(g-v)**2+(b-t)**2;
      for(let k=0;k<hist.length;k++)if(hist[k] && diff(...colour(k))<44**2)hist[k]=0;
      for(let y=0,k=0;y<h;y++)for(let x=0;x<w;x++,k++) {
        const i=4*step*(width*y+x);
        mask[k]=Number(diff(data[i],data[i+1],data[i+2])<38**2);
      }
      seen.fill(0);
      for(let k=0;k<n;k++) {
        if(!mask[k] || seen[k])continue;
        const size=component(mask,seen,queue,k,w,h,gap,gap);
        if(size<n*.012 || size>n*.60)continue;
        const left=new Int32Array(h).fill(w),right=new Int32Array(h).fill(-1);
        for(const index of queue.subarray(0,size)) {
          const x=index%w,y=Math.floor(index/w);
          left[y]=Math.min(left[y],x);right[y]=Math.max(right[y],x);
        }
        const points=[],polygon=[];
        for(let y=0;y<h;y++)if(right[y]>=0)points.push([left[y]*step,y*step],[right[y]*step,y*step]);
        const quad=quadFromHull(points,polygon);
        const p=restoreCorners(frame,polygon,size*step*step,step) ||
          restoreCorners(frame,quad,size*step*step,step,true);
        if(p)proposals.push({...p,isolated:true});
      }
    }
    return proposals.sort((a,b)=>b.marking-a.marking);
  }

  function colourTables(frame,known) {
    const step = Math.max(1, Math.ceil(Math.max(frame.width, frame.height) / 280));
    const w = Math.ceil(frame.width / step), h = Math.ceil(frame.height / step);
    const n = w * h, pixels = frame.data, mask = new Uint8Array(n), seen = new Uint8Array(n);
    const queue = new Int32Array(n);
    const maxGap = Math.max(2, Math.round(Math.min(w, h) * .024));
    const candidates=[],recovered=[];
    function recover(left,right,count) {
      // Sparse end rows can be all that remains of a short baseline after
      // occlusion. Inspect untrimmed hull segments before fitting a quad.
      const raw=[],polygon=[];
      for(let y=0;y<h;y++) if(right[y]>left[y]) raw.push([left[y],y],[right[y],y]);
      quadFromHull(raw,polygon);
      const restored=restoreCorners(frame,polygon.map(([x,y])=>[x*step,y*step]),count*step*step,step);
      if(restored) recovered.push(restored);
    }
    // A leg can split the small end of a side-on table into disconnected
    // pieces. For the four-rail test alone allow a slightly wider gap, except
    // across bright paint, e.g. the facing baselines of two tables.
    function recoverFragments() {
      const gap=2*maxGap+1;
      let bridged;
      function canBridge(x,y,dx,dy,d) {
        if(d<=maxGap) return true;
        for(let k=1;k<d*step;k++) {
          const j=4*((y*step+k*dy)*frame.width+x*step+k*dx);
          const lo=Math.min(pixels[j],pixels[j+1],pixels[j+2]);
          if(lo>128 && Math.max(pixels[j],pixels[j+1],pixels[j+2])-lo<58) return false;
        }
        bridged=true;
        return true;
      }
      seen.fill(0);
      for(let j=0;j<n;j++) {
        if(!mask[j] || seen[j]) continue;
        bridged=false;
        const count=component(mask,seen,queue,j,w,h,gap,gap,canBridge);
        if(!bridged || count<n*.035 || count>n*.88) continue;
        const left=new Int32Array(h).fill(w),right=new Int32Array(h).fill(-1);
        for(let k=0;k<count;k++) {
          const p=queue[k],x=p%w,y=Math.floor(p/w);
          left[y]=Math.min(left[y],x);right[y]=Math.max(right[y],x);
        }
        recover(left,right,count);
      }
    }
    // A permissive colour family bridges table illumination gradients. Narrower hue
    // ranges separate adjacent green/blue barriers from the table when necessary.
    // Tournament barriers and curtains often share the table hue. Dominant
    // intensities within the playing region provide additional, narrower masks.
    const levelHistogram = new Uint16Array(16);
    for (let y=Math.floor(h*.32);y<h*.82;y++) for(let x=Math.floor(w*.12);x<w*.88;x++) {
      const i=4*(step*y*frame.width+step*x),r=pixels[i],g=pixels[i+1],b=pixels[i+2],v=Math.max(g,b);
      if (v>42 && v-r>Math.max(15,v*.20)) levelHistogram[Math.floor(v/16)]++;
    }
    const peaks=[];
    for(let pick=0;pick<3;pick++) {
      let k=0;
      for(let i=1;i<16;i++) if(levelHistogram[i]>levelHistogram[k]) k=i;
      if(levelHistogram[k]<n*.003) break;
      peaks.push(k*16+8);
      for(let i=Math.max(0,k-1);i<=Math.min(15,k+1);i++) levelHistogram[i]=0;
    }
    for (let family = 0; family < 3+peaks.length; family++) {
      for (let y = 0, j = 0; y < h; y++) {
        for (let x = 0; x < w; x++, j++) {
          const i = 4 * (y * step * frame.width + x * step), r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
          const cool = Math.max(g, b), spread = cool - r;
          mask[j] = cool > 37 && spread > Math.max(12, cool * .13) &&
            (family === 0 || (family === 1 ? b-g > -spread*.13 :
              family === 2 ? g-b > spread*.13 : Math.abs(cool-peaks[family-3])<Math.max(15,peaks[family-3]*.14))) ? 1 : 0;
        }
      }
      if (family>=3) {
        seen.set(mask);
        for (let y=1;y<h-1;y++) for (let x=1;x<w-1;x++) {
          const j=y*w+x;
          if (!seen[j]) continue;
          let count=0;
          for (let dy=-1;dy<=1;dy++) for (let dx=-1;dx<=1;dx++) count+=seen[j+dx+dy*w];
          if (count<8) mask[j]=0;
        }
      }
      seen.fill(0);
      let pieces=0;
      for (let j = 0; j < n; j++) {
        if (!mask[j] || seen[j]) continue;
        const size = component(mask, seen, queue, j, w, h, family>=3 ? maxGap+3 : maxGap, family>=3 ? 2 : maxGap);
        if(size>=n*.0004) pieces++;
        if (size < n * .035 || size > n * .88) continue;
        const boundary = [], left = new Int32Array(h).fill(w), right = new Int32Array(h).fill(-1), rowCount=new Uint16Array(h);
        for (let k=0; k<size; k++) {
          const p=queue[k], x=p%w, y=Math.floor(p/w);
          left[y]=Math.min(left[y],x); right[y]=Math.max(right[y],x);rowCount[y]++;
        }
        if(family===0 || left.includes(0) || right.includes(w-1) || rowCount[0] || rowCount[h-1])
          recover(left,right,size);
        const peakRow=Math.max(...rowCount), minimumRow=peakRow*.23;
        const activeRows=[];
        for(let y=0;y<h;y++) if(rowCount[y]>=minimumRow) activeRows.push(y);
        if (activeRows.length>=7 && peakRow>activeRows.length*2) {
          // A net, shirt or backdrop can attach to just one end of the mask.
          // Side-camera baselines occupy most rows; robust line fits clip sparse
          // outward protrusions while retaining the sloped end rows of the table.
          const middle=activeRows.slice(Math.floor(activeRows.length*.16),Math.ceil(activeRows.length*.85));
          for (const side of [left,right]) {
            const slopes=[];
            for(let j=0;j<middle.length;j++) for(let k=0;k<j;k++) {
              const y=middle[j],z=middle[k];
              if(y-z>=activeRows.length*.2) slopes.push((side[y]-side[z])/(y-z));
            }
            if (!slopes.length) continue;
            const m=median(slopes), c=median(middle.map(y=>side[y]-m*y));
            const deviations=middle.map(y=>Math.abs(side[y]-(c+m*y)));
            const tolerance=Math.max(2,median(deviations)*3);
            for(const y of activeRows) {
              const pred=c+m*y;
              if((side===left ? pred-side[y] : side[y]-pred)>tolerance) side[y]=Math.round(pred);
            }
          }
        }
        let support=0;
        const trim=family>=3 || peakRow>activeRows.length*2;
        for (let y=0;y<h;y++) if (rowCount[y]>=(trim?minimumRow:1)) {
          boundary.push([left[y],y],[right[y],y]); support+=rowCount[y];
        }
        const q = quadFromHull(boundary);
        if (q.length !== 4 || q.some(p => p[0] < 1 || p[0] >= w - 1 || p[1] < 1 || p[1] >= h - 1)) continue;
        const area = (cross(q[0], q[1], q[2]) + cross(q[0], q[2], q[3])) / 2;
        const fill = support / area;
        if (area < n * .032 || fill < .72 || fill > 1.16) continue;
        if (q.some((p, i) => Math.hypot(p[0] - q[(i+1)%4][0], p[1] - q[(i+1)%4][1]) < Math.min(w,h) * .085)) continue;
        // Look for a light neutral perimeter stripe, sampling both sides of the
        // colour boundary, as the mask can end on either side of the marking.
        let marked = 0;
        for (let i = 0; i < 4; i++) {
          const a = q[i], b = q[(i + 1) % 4], dx = b[0]-a[0], dy = b[1]-a[1], l = Math.hypot(dx,dy);
          for (let k = 1; k <= 12; k++) {
            let light = false;
            for (let d = -2; d <= 2 && !light; d++) {
              const x = Math.round(step*(a[0]+dx*k/13-d*dy/l)), y = Math.round(step*(a[1]+dy*k/13+d*dx/l));
              if (x < 0 || y < 0 || x >= frame.width || y >= frame.height) continue;
              const idx = 4*(y*frame.width+x), min = Math.min(pixels[idx],pixels[idx+1],pixels[idx+2]);
              light = min > 142 && Math.max(pixels[idx],pixels[idx+1],pixels[idx+2])-min < 55;
            }
            if (light) marked++;
          }
        }
        const fraction = area / n;
        const confidence = Math.min(.96, .31 + Math.min(fill, 1) * .22 + Math.min(.12, fraction*.32) + .30*marked/48);
        const rank = confidence + Math.min(.1, fraction*.23);
        candidates.push({rank,confidence,marked,corners:q.map(([x,y]) => [x*step,y*step])});
      }
      if(family===0 && pieces>1) recoverFragments();
    }
    candidates.sort((a,b)=>b.rank-a.rank);
    const results=[];
    for(const candidate of candidates) {
      // Several hue thresholds usually rediscover the same playing surface.
      if(known.some(p=>!paintedTable.distinct(p.corners,candidate.corners)) ||
         results.some(p=>!paintedTable.distinct(p.corners,candidate.corners))) continue;
      const support=[];
      const refined=refineCorners(frame,candidate.corners,step,support);
      // A large plain blue barrier must not displace a marked table.
      if((known.length || results.length) && (candidate.marked<6 || support.filter(v=>v>0).length<3)) continue;
      const checked=checkSurface(frame,refined,candidate.confidence);
      if(checked) results.push(checked);
    }
    return {results,recovered};
  }

  function colour(data, i, whiteFloor) {
    const r = data[i], g = data[i + 1], b = data[i + 2], hi = Math.max(r, g, b), lo = Math.min(r, g, b);
    if (lo >= whiteFloor && hi - lo < 30 + lo * .27) return 1;
    if (r >= Math.max(90,whiteFloor*1.08) && r - g >= 12 && r - g < 145 && g > 57 && g - b >= 20 && r - b >= 65) return 2;
    return 0;
  }

  function rgb(frame, x, y) {
    const xx = Math.floor(x), yy = Math.floor(y), fx = x-xx, fy = y-yy;
    const i = 4*(frame.width*yy+xx), s = 4*frame.width, p = frame.data;
    return [0,1,2].map(c => (p[i+c]*(1-fx)+p[i+4+c]*fx)*(1-fy) + (p[i+s+c]*(1-fx)+p[i+s+4+c]*fx)*fy);
  }

  function median(values) {
    const a = values.slice().sort((x,y) => x-y), i = Math.floor(a.length/2);
    return a.length % 2 ? a[i] : (a[i-1]+a[i])/2;
  }

  // An exposure with a short, centred motion blur preserves total foreground
  // coverage and its centroid even when the half-contrast contour shrinks.
  // Integrate the native pixels only on a locally uniform ball against an
  // approximately planar background. Use luma to avoid 4:2:0 chroma bleed.
  const luma=([r,g,b])=>.299*r+.587*g+.114*b;
  function coverageDisc(frame,cx,cy,r,soft) {
    const {width,height,data}=frame;
    const limit=r+Math.max(1.5,soft+.5),outer=limit+1.5;
    if(cx<outer || cy<outer || cx+outer>=width-1 || cy+outer>=height-1) return null;
    const fg=[],bg=[];
    let gx=0,gy=0;
    for(let j=0;j<24;j++) {
      const a=j*Math.PI/12,dx=Math.cos(a),dy=Math.sin(a);
      const y=luma(rgb(frame,cx+dx*outer,cy+dy*outer));
      gx+=dx*y/(12*outer);gy+=dy*y/(12*outer);
      bg.push(y);
      fg.push(luma(rgb(frame,cx+dx*r*.35,cy+dy*r*.35)));
    }
    const front=median(fg);
    const background=bg.map((v,i)=>v-outer*(gx*Math.cos(i*Math.PI/12)+gy*Math.sin(i*Math.PI/12)));
    const base=median(background),contrast=front-base;
    if(contrast<40 || Math.hypot(gx,gy)*outer>.25*contrast ||
       Math.max(...fg.map(v=>Math.abs(v-front)))>.10*contrast ||
       Math.max(...background.map(v=>Math.abs(v-base)))>.12*contrast) return null;
    let area=0,mx=0,my=0;
    for(let y=Math.ceil(cy-limit);y<=cy+limit;y++) for(let x=Math.ceil(cx-limit);x<=cx+limit;x++) {
      const dx=x-cx,dy=y-cy;
      if(dx*dx+dy*dy>limit*limit) continue;
      const i=4*(y*width+x),level=.299*data[i]+.587*data[i+1]+.114*data[i+2];
      const back=base+gx*dx+gy*dy;
      // Keep signed fluctuations around zero to avoid adding a halo from noise.
      const weight=(level-back)/(front-back);
      // Sharp codec ringing or clipping violates the foreground mixture model.
      if(weight<-.08 || weight>1.08) return null;
      area+=weight;mx+=weight*dx;my+=weight*dy;
    }
    const d=2*Math.sqrt(area/Math.PI);
    if(!(d>=5.5) || Math.abs(d-2*r)>Math.max(.4,r*.07) || Math.hypot(mx,my)>.34*area) return null;
    return {x:cx+mx/area,y:cy+my/area,diameterPx:d};
  }

  // Estimate apparent disc diameter at the half-contrast boundary. Use 12 radial
  // RGB profiles with independent local backgrounds. Opposed diameters must
  // agree; clipping, smears, asymmetric occlusion and weak/soft edges fail closed.
  function discDiameter(frame, cx, cy, seed, axisRatio, recenter = true) {
    const absent = {diameterPx:null,diameterSigmaPx:null};
    if (seed < 2.5 || axisRatio > 1.36) return absent;
    const extent = seed * 1.95 + 2;
    if (cx < extent || cy < extent || cx+extent+1 >= frame.width || cy+extent+1 >= frame.height) return absent;
    const fg = rgb(frame,cx,cy), radii = [], soft = [];
    if (fg.every(v=>v>=250)) return absent; // Clipped whites can bloom beyond the physical disc.
    for (let i = 0; i < 12; i++) {
      const angle = Math.PI*i/6, dx = Math.cos(angle), dy = Math.sin(angle);
      const sample = d => rgb(frame,cx+dx*d,cy+dy*d);
      const bg = sample(extent), bg2 = sample(extent-1);
      const dir = fg.map((v,j)=>v-bg[j]), power = dir.reduce((s,v)=>s+v*v,0);
      if (power < 60*60 || bg.some((v,j)=>Math.abs(v-bg2[j]) > 32)) return absent;
      let prev = 1, r80 = 0, r50 = 0, r20 = 0;
      for (let r=.25; r <= extent; r+=.25) {
        const v = sample(r), val = v.reduce((s,z,j)=>s+(z-bg[j])*dir[j],0)/power;
        const hit = level => r-.25+.25*(prev-level)/(prev-val);
        if (!r80 && val <= .8 && prev > .8) r80 = hit(.8);
        if (!r50 && val <= .5 && prev > .5) r50 = hit(.5);
        if (!r20 && val <= .2 && prev > .2) r20 = hit(.2);
        if (r50 && val > .70) return absent;
        prev = val;
      }
      if (!r80 || !r50 || !r20 || r20-r80 > Math.max(2.1,seed*.40)) return absent;
      radii.push(r50); soft.push(r20-r80);
    }
    if (recenter) {
      // The search frame may have been downscaled. Opposed half-contrast
      // radii recover the native centre displacement to first order.
      let dx=0,dy=0;
      for (let i=0;i<6;i++) {
        const shift=(radii[i]-radii[i+6])/2;
        dx+=shift*Math.cos(i*Math.PI/6)/3;
        dy+=shift*Math.sin(i*Math.PI/6)/3;
      }
      const norm=Math.hypot(dx,dy);
      if (norm>Math.max(1.5,seed*.48)) return absent;
      if (norm>.10) return discDiameter(frame,cx+dx,cy+dy,seed,axisRatio,false);
    }
    const ds = radii.slice(0,6).map((r,i)=>r+radii[i+6]);
    // Polar area = 1/2 integral r(theta)^2 d(theta); express it as a diameter.
    const d = 2*Math.sqrt(radii.reduce((sum,r)=>sum+r*r,0)/radii.length);
    const spread = Math.max(...ds)-Math.min(...ds);
    if (d < 5.5 || spread > Math.max(1.20,d*.13) || radii.some(r=>Math.abs(r-d/2)>Math.max(.85,d*.1))) return absent;
    // Pixel sampling and edge softness bound precision; this interval is an
    // engineering uncertainty allowance, not a calibrated confidence interval.
    const measured=coverageDisc(frame,cx,cy,d/2,Math.max(...soft));
    return {...(measured || {x:cx,y:cy,diameterPx:d}),diameterSigmaPx:Math.max(.85,.06*d,spread,median(soft)*.70)};
  }

  function predict(history, t, width) {
    if (!Array.isArray(history) || !Number.isFinite(t)) return null;
    const latest = history[history.length-1], last = history[history.length-2];
    if (!latest || !Number.isFinite(latest.x) || !Number.isFinite(latest.y)) return null;
    const dt = t-latest.t;
    if (!(dt > 0 && dt <= .1)) return null;
    let x=latest.x,y=latest.y,steady=false;
    const interval=last ? latest.t-last.t : 0;
    // A reacquired ball starts a new velocity estimate. Inferring velocity
    // across a prior gap or camera-wide jump would amplify a spurious match.
    const haveVelocity=interval>.003 && interval<=Math.max(.035,dt*2.5) && interval<.085 &&
      Math.hypot(latest.x-last.x,latest.y-last.y)<width*(.012+interval*4);
    if (haveVelocity) {
      const prev=history.at(-3),priorInterval=prev && last.t-prev.t;
      if(priorInterval>.003 && priorInterval<.085) {
        const ratio=interval/priorInterval,dx=latest.x-last.x,dy=latest.y-last.y;
        const residual=Math.hypot(dx-(last.x-prev.x)*ratio,dy-(last.y-prev.y)*ratio);
        steady=Math.hypot(dx,dy)>width*.004 && residual<width*.002+.25*Math.hypot(dx,dy);
      }
      const bound=steady?4.2:3.2;
      if (dt>Math.max(.045,bound*interval)) return null;
      const f=Math.min(bound,dt/interval);
      x+=(latest.x-last.x)*f; y+=(latest.y-last.y)*f;
    } else if(dt>.055) return null;
    const travel=Math.hypot(x-latest.x,y-latest.y);
    return {x,y,gate:haveVelocity ? width*(.004+.37*dt)+travel*.24 : width*(.014+dt),
      core:steady ? width*(.003+1.2*dt*dt)+.12*travel : 0};
  }

  function detectBall(frame, previous, options = {}) {
    if (!valid(frame) || !valid(previous) || previous.width !== frame.width || previous.height !== frame.height) return null;
    const {width,height,data} = frame, old = previous.data;
    const step = Math.max(1,Math.ceil(Math.sqrt(width*height/1e6)));
    const w = Math.ceil(width/step), h = Math.ceil(height/step), n = w*h;
    const colourMask = new Uint8Array(n), motionMask = new Uint8Array(n), moving = new Uint8Array(n), sceneChange=new Uint8Array(n), queue = new Int32Array(n);
    // Adapt the white threshold to indoor exposure without letting a few clipped
    // lamps or score overlays set it for the entire frame.
    const histogram = new Uint32Array(256);
    let samples = 0;
    const hop = Math.max(2, Math.floor(Math.sqrt(width*height/2400)));
    for (let y=0; y<height; y+=hop) for (let x=0; x<width; x+=hop) {
      const i=4*(y*width+x);
      histogram[Math.max(data[i],data[i+1],data[i+2])]++;
      samples++;
    }
    let top=255, cumulative=0;
    for (;top>0;top--) { cumulative+=histogram[top]; if (cumulative>=samples*.06) break; }
    const whiteFloor = Math.max(59,Math.min(135,top*.55));
    let changed = 0;
    for (let y=0,j=0;y<h;y++) for (let x=0;x<w;x++,j++) {
      const i = 4*(y*step*width+x*step), c = colour(data,i,whiteFloor);
      const change = Math.max(Math.abs(data[i]-old[i]),Math.abs(data[i+1]-old[i+1]),Math.abs(data[i+2]-old[i+2]));
      if (change > 45) changed++;
      sceneChange[j]=change>17?1:0;
      colourMask[j] = c;
      const rise = (data[i]-old[i])*.34+(data[i+1]-old[i+1])*.50+(data[i+2]-old[i+2])*.16;
      if (rise>17) {
        const r=data[i],g=data[i+1],b=data[i+2],low=Math.min(r,g,b);
        const blendedWhite = low>whiteFloor*.64 && Math.max(r,g,b)-low < 47+low*.78 &&
          r-old[i]>13 && g-old[i+1]>15 && b-old[i+2]>-18;
        motionMask[j]=c || (blendedWhite ? 1 : 0);
      }
      moving[j] = motionMask[j] || (c && change >= 23 && (colour(old,i,whiteFloor) !== c || change >= 48)) ? 1 : 0;
    }
    if (changed/n > .37) return null;
    const prior = predict(options.history,options.t,width);
    const maxSize = Math.max(5, Math.min(w,h)*.068), candidates = [];
    for (const mask of [colourMask,motionMask]) for (let j=0;j<n;j++) {
      if (!moving[j] || !mask[j]) continue;
      const c = mask[j];
      queue[0] = j; mask[j] = 0;
      let head=0,size=1,xMin=w,yMin=h,xMax=0,yMax=0,moved=0,xs=0,ys=0,x2=0,y2=0,xy=0,peakRise=0;
      while (head<size) {
        const k = queue[head++], x = k%w, y = Math.floor(k/w);
        const idx=4*(y*step*width+x*step);
        const rise=.34*(data[idx]-old[idx])+.5*(data[idx+1]-old[idx+1])+.16*(data[idx+2]-old[idx+2]);
        peakRise=Math.max(peakRise,rise);
        moved += moving[k]; xs += x; ys += y; x2+=x*x; y2+=y*y; xy+=x*y;
        xMin=Math.min(xMin,x); xMax=Math.max(xMax,x); yMin=Math.min(yMin,y); yMax=Math.max(yMax,y);
        for (let dy=-1;dy<=1;dy++) for (let dx=-1;dx<=1;dx++) {
          const xx=x+dx, yy=y+dy, z=k+dx+dy*w;
          if (xx>=0 && xx<w && yy>=0 && yy<h && mask[z]===c) { mask[z]=0; queue[size++]=z; }
        }
      }
      const bw=xMax-xMin+1,bh=yMax-yMin+1;
      if (size < 3 || Math.max(bw,bh)>maxSize || Math.min(bw,bh)<2 || moved/size<.25 ||
          xMin===0 || yMin===0 || xMax===w-1 || yMax===h-1) continue;
      const fill=size/(bw*bh);
      if (fill<.38) continue;
      const mx=xs/size,my=ys/size, vx=x2/size-mx*mx, vy=y2/size-my*my, cv=xy/size-mx*my;
      const sum=vx+vy+1/6, diff=Math.hypot(vx-vy,2*cv), ratio=Math.sqrt((sum+diff)/Math.max(.01,sum-diff));
      if (ratio>5.6) continue;
      const x=mx*step,y=my*step,dist = prior?Math.hypot(x-prior.x,y-prior.y):0;
      if (prior && dist > prior.gate*1.5) continue;
      const radius=Math.sqrt(size/Math.PI)*step;
      // A free-flying ball changes a small patch amid a quiet neighbourhood.
      // Apparel, fingers and racket highlights tend to move with a larger patch.
      const innerRing=Math.max(5,w*.009,Math.max(bw,bh)*1.12);
      let active=0, sampled=0;
      for (let ring=1;ring<=2;ring++) for(let k=0;k<16;k++) {
        const angle=(k+ring*.36)*Math.PI/8;
        const xx=Math.round(mx+Math.cos(angle)*innerRing*ring), yy=Math.round(my+Math.sin(angle)*innerRing*ring);
        if(xx<0 || xx>=w || yy<0 || yy>=h) continue;
        active+=sceneChange[yy*w+xx]; sampled++;
      }
      const localMotion=active/Math.max(1,sampled);
      if (localMotion>.36) continue;
      const ringDist=Math.max(bw,bh)*step*.78+2, centre=rgb(frame,x,y), contrasts=[], brightness=[];
      for (let k=0;k<8;k++) {
        const xx=Math.round(x+Math.cos(k*Math.PI/4)*ringDist),yy=Math.round(y+Math.sin(k*Math.PI/4)*ringDist);
        if (xx<0 || xx>=width || yy<0 || yy>=height) continue;
        const i=4*(yy*width+xx);
        contrasts.push(Math.max(...centre.map((z,m)=>Math.abs(z-data[i+m]))));
        brightness.push((centre[0]-data[i])*.34+(centre[1]-data[i+1])*.5+(centre[2]-data[i+2])*.16);
      }
      // A tiny dim disc is usable only close to the velocity independently
      // established by three measured centres, with quiet surrounding pixels.
      const expected=prior?.core>0 && dist<=prior.core;
      const compact=expected && mask===motionMask && size>=6 && ratio<2.3 &&
        radius<Math.max(3,width*.012) && localMotion<.16 && moved/size>.75;
      if (contrasts.length<5 || median(contrasts)<(compact?22:34)) continue;
      if (c===1 && median(brightness)<20) continue;
      // Weak temporal highlights on a moving face or arm are ambiguous during
      // reacquisition. Require a discernible arrival above the old background.
      if (peakRise<(prior?20:30)) continue;
      const score = .13 + .16*Math.min(1,moved/size*1.6) + .15/Math.sqrt(ratio) + .055*Math.min(1,Math.max(0,(size-3)/11)) + .11*Math.min(1,size/7) +
        .12*Math.min(1,median(contrasts)/85) + .10*Math.min(1,Math.max(0,median(brightness))/52) +
        (mask===motionMask ? -.025 : 0) - Math.max(0,localMotion-.06)*.36 - Math.max(0,52-peakRise)*.003 + (prior ? .21*Math.exp(-dist*dist/(2*prior.gate*prior.gate)) : 0);
      if (score < .52) continue;
      const hit=candidates.findIndex(cand=>Math.hypot(cand.x-x,cand.y-y)<Math.max(2,Math.min(radius,cand.radius)*1.4));
      if (hit<0) {
        candidates.push({x,y,radius,ratio,score});
        // In a crowded frame only the strongest alternatives can survive the
        // final ambiguity gate. Bound duplicate lookup independently of clutter.
        if (candidates.length>24) {
          candidates.sort((a,b)=>b.score-a.score);
          candidates.length=16;
        }
      }
      else if (score>candidates[hit].score) candidates[hit]={x,y,radius,ratio,score};
    }
    const eligible=options.acceptBall ? candidates.filter(options.acceptBall) : candidates;
    // Resolve competing glints by motion only after the appearance gate. Keep
    // this preference out of the image confidence passed to the physical fit.
    const rank=p=>p.score+(prior?.core ? .27*Math.exp(-.5*((p.x-prior.x)**2+(p.y-prior.y)**2)/prior.core**2) : 0);
    eligible.sort((a,b)=>rank(b)-rank(a));
    const a=eligible[0], b=eligible[1];
    if (!a || a.score < (prior ? .66 : .69) || (b && rank(a)-rank(b) < .052)) return null;
    return {x:a.x,y:a.y,radius:a.radius,confidence:Math.min(.98,a.score),...discDiameter(frame,a.x,a.y,a.radius,a.ratio)};
  }

  // Native-resolution source crops preserve size information after a cheap
  // downscaled centre search. All arguments and returned uncertainties use
  // pixels of this crop (x/y are relative to its top-left).
  function measureDiameter(frame, x, y, radius) {
    if (!valid(frame) || ![x,y,radius].every(Number.isFinite) || radius<=0)
      return {diameterPx:null,diameterSigmaPx:null};
    return discDiameter(frame,x,y,radius,1,true);
  }

  const api = {detectTable,detectTables,tableFromMask,ballFilter,detectBall,measureDiameter};
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (global) global.RubberVideoDetection = api;
})(typeof window !== 'undefined' ? window : null);
