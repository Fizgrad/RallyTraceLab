/* Metric single-view reconstruction. Camera coordinates are right, down, forward.
   World coordinates follow RubberPhysics: x toward the far end, z above the tabletop. */
(() => {
  'use strict';
  const P = typeof window === 'undefined' ? require('./physics.js') : window.RubberPhysics;
  const {plus, minus, scale, dot, cross, unit, length} = P.vec;
  const {halfLength: L, halfWidth: W, net} = P.TABLE;
  const cornersWorld = [[-L,W,0],[-L,-W,0],[L,-W,0],[L,W,0]];
  // Numerical search volume in metres around the table origin, including run-out.
  // Its size is independent of the distance to a telephoto camera in the stands.
  const withinCourtRange = p => length(p) <= 35;
  const finite = Number.isFinite;
  const point2 = p => Array.isArray(p) && p.length >= 2 && finite(p[0]) && finite(p[1]);
  const distance = (a,b) => Math.hypot(...a.map((v,i) => v-b[i]));
  const failure = reason => ({ok:false, reason});
  const median = values => values.slice().sort((a,b) => a-b)[Math.floor(values.length/2)];

  function solve(matrix, values) {
    const n = values.length;
    const a = matrix.map((row,i) => [...row, values[i]]);
    const largest = Math.max(...matrix.flat().map(Math.abs));
    for (let k=0; k<n; k++) {
      let best = k;
      for (let i=k+1; i<n; i++) if (Math.abs(a[i][k])>Math.abs(a[best][k])) best=i;
      if (!finite(a[best][k]) || Math.abs(a[best][k])<=largest*1e-12) return null;
      [a[k],a[best]] = [a[best],a[k]];
      const pivot = a[k][k];
      for (let j=k; j<=n; j++) a[k][j] /= pivot;
      for (let i=0; i<n; i++) if (i!==k) {
        const ratio=a[i][k];
        for (let j=k; j<=n; j++) a[i][j]-=ratio*a[k][j];
      }
    }
    return a.map(row=>row[n]);
  }

  function normalEquations(rows, targets, weights) {
    const n=rows[0].length;
    const matrix=Array.from({length:n},()=>Array(n).fill(0)), rhs=Array(n).fill(0);
    rows.forEach((row,i) => {
      const w=weights ? weights[i] : 1;
      for (let j=0; j<n; j++) {
        rhs[j]+=w*row[j]*targets[i];
        for (let k=0; k<n; k++) matrix[j][k]+=w*row[j]*row[k];
      }
    });
    return {matrix,rhs};
  }

  function imageToTable(plane, uv) {
    const {h, width, height, size}=plane;
    const u=(uv[0]-width/2)/size, v=(uv[1]-height/2)/size;
    const xy=solve([[h[0]-u*h[6],h[1]-u*h[7]],[h[3]-v*h[6],h[4]-v*h[7]]],
      [u-h[2],v-h[5]]);
    return xy && [...xy,0];
  }

  // The supplied focal length and principal point are in source pixels.
  // For k1<0, r+k1*r^3 turns at r=1/sqrt(-3*k1). The increasing branch
  // must cover the entire sensor, including the farthest *distorted* corner.
  function validLens(lens,focalPx,width,height) {
    if(!lens || ![lens.cx,lens.cy,lens.k1,focalPx,width,height].every(finite) ||
       !(focalPx>0 && lens.cx>=0 && lens.cx<width && lens.cy>=0 && lens.cy<height))return false;
    const rd=Math.hypot(Math.max(lens.cx,width-lens.cx),Math.max(lens.cy,height-lens.cy))/focalPx;
    const c=lens.k1*rd*rd;
    return finite(c) && c> -4/27;
  }

  // All solvers operate on one centred, undistorted pinhole view. Invert the
  // radial law on its monotone branch, solving for the scale ru / rd.
  function undistortPixel(cal,uv) {
    if(!point2(uv))return null;
    const lens=cal?.plane?.lens;
    if(!lens)return uv;
    const x=uv[0]-lens.cx,y=uv[1]-lens.cy;
    const c=lens.k1*((x/lens.focalPx)**2+(y/lens.focalPx)**2);
    if(!finite(c) || c<= -4/27)return null;
    let s=1;
    if(c!==0) {
      let lo=c>0?0:1,hi=c>0?Math.min(1,Math.cbrt(1/c)):1.5;
      for(let i=0;i<44;i++) {
        s=(lo+hi)/2;
        if(s*(1+c*s*s)<1)lo=s;else hi=s;
      }
    }
    return [cal.plane.width/2+x*s,cal.plane.height/2+y*s];
  }

  function sensorPixel(lens,x,y) {
    const k=lens.k1*((x/lens.focalPx)**2+(y/lens.focalPx)**2);
    if(!finite(k) || 1+3*k<=0)return null;
    return [lens.cx+x*(1+k),lens.cy+y*(1+k)];
  }

  // Tangential and radial stretches of the distortion map. The equivalent
  // diameter of a small disc scales with the square root of the determinant.
  const diameterScale=k=>Math.sqrt((1+k)*(1+3*k));

  function pinhole(cal) {
    const {lens,...plane}=cal.plane;
    const camera={...cal.camera,cx:plane.width/2,cy:plane.height/2,k1:0};
    return {...cal,plane,camera,diameterCalibration:null};
  }

  function rectifyObservation(cal,o) {
    const uv=o && undistortPixel(cal,[o.u,o.v]);
    if(!uv)return null;
    const [u,v]=uv,p={...o,u,v};
    if(!finite(o.diameterPx))return p;
    const {width,height,lens}=cal.plane;
    const k=lens.k1*(((u-width/2)/lens.focalPx)**2+((v-height/2)/lens.focalPx)**2);
    const scale=diameterScale(k);
    // Detector bias is additive in native pixels. Subtract before changing
    // scale and clear it in pinhole() so nested fits cannot apply it twice.
    const d=correctedDiameter(cal,o);
    const sigma=o.diameterSigmaPx ?? 1;
    if(d<4 || !finite(sigma) || !(sigma>0 && scale>0))return {...p,diameterPx:null};
    p.diameterPx=d/scale;
    // A hand-picked diameter has no recorded direction. Account for the
    // difference between the two local stretches in its uncertainty.
    const angular=o.diameterKind==='area'?0:d*Math.abs(k)/scale;
    p.diameterSigmaPx=Math.hypot(sigma,angular)/scale;
    return p;
  }

  function rectifyGroup(cal,group) {
    return Array.isArray(group)?group.map(o=>rectifyObservation(cal,o)):group;
  }

  function tablePoint(cal, uv) {
    const pixel=cal?.plane && undistortPixel(cal,uv);
    return pixel ? imageToTable(cal.plane,pixel) : null;
  }

  function cameraProjection(camera,p) {
    const {axes,translation,focalPx,cx,cy}=camera;
    const q = translation.map((v,i)=>v+axes.reduce((sum,axis,k)=>sum+axis[i]*p[k],0));
    return q[2]>1e-6 ? [cx+focalPx*q[0]/q[2],cy+focalPx*q[1]/q[2]] : null;
  }

  function project(cal,p) {
    if (!cal?.plane || !Array.isArray(p) || p.length!==3 || !p.every(finite)) return null;
    const lens=cal.plane.lens;
    if (cal.camera) {
      const uv=cameraProjection(cal.camera,p);
      return lens && uv?sensorPixel(lens,uv[0]-lens.cx,uv[1]-lens.cy):uv;
    }
    if (p[2]!==0) return null;
    const {h,width,height,size}=cal.plane, [x,y]=p, d=h[6]*x+h[7]*y+1;
    if(!(Math.abs(d)>1e-10))return null;
    const u=size*(h[0]*x+h[1]*y+h[2])/d,v=size*(h[3]*x+h[4]*y+h[5])/d;
    return lens?sensorPixel(lens,u,v):[width/2+u,height/2+v];
  }

  function makeCamera(plane, f) {
    const {h,size,width,height}=plane;
    const a=[h[0]/f,h[3]/f,h[6]], b=[h[1]/f,h[4]/f,h[7]];
    const factor=2/(length(a)+length(b));
    // The normalized sum and difference are orthogonal for exact equal-length axes.
    const na=unit(a), nb=unit(b), sum=unit(plus(na,nb)), diff=unit(minus(na,nb));
    const x=scale(plus(sum,diff),Math.SQRT1_2), y=scale(minus(sum,diff),Math.SQRT1_2);
    const axes=[x,y,cross(x,y)], translation=scale([h[2]/f,h[5]/f,1],factor);
    return {focalPx:f*size,cx:width/2,cy:height/2,axes,translation,
      center:axes.map(axis=>-dot(axis,translation))};
  }

  // Refit the rigid camera directly against measured image points. A homography
  // passes exactly through all four clicks, and converting that noisy homography
  // to a rotation alone can amplify one-pixel errors on a distant edge.
  function refineCamera(initial,residual,known) {
    const dims=known ? 6 : 7;
    const squared=r=>r.reduce((sum,x)=>sum+x*x,0);
    function move(camera,delta) {
      const omega=delta.slice(0,3), angle=length(omega);
      const rotate=v=>{
        if(angle<1e-14) return v;
        const axis=scale(omega,1/angle);
        return plus(plus(scale(v,Math.cos(angle)),scale(cross(axis,v),Math.sin(angle))),
          scale(axis,dot(axis,v)*(1-Math.cos(angle))));
      };
      const axes=camera.axes.map(rotate), translation=plus(camera.translation,delta.slice(3,6));
      return {...camera,axes,translation,center:axes.map(axis=>-dot(axis,translation)),
        focalPx:camera.focalPx*Math.exp(delta[6]||0)};
    }
    let camera=initial, errors=residual(initial), cost=squared(errors), damping=.0001;
    function derivatives() {
      const columns=Array.from({length:dims},(_,i)=>{
        const step=Array.from({length:dims},(_,j)=>i===j ? 1e-5 : 0);
        return residual(move(camera,step)).map((e,k)=>(e-errors[k])/1e-5);
      });
      return errors.map((_,i)=>columns.map(col=>col[i]));
    }
    for(let i=0;i<30;i++) {
      const {matrix,rhs}=normalEquations(derivatives(),scale(errors,-1));
      const damped=matrix.map((row,j)=>row.map((v,k)=>v+(j===k?damping*(1+v):0)));
      const step=solve(damped,rhs);
      if(!step) break;
      const next=move(camera,step), nextErrors=residual(next), nextCost=squared(nextErrors);
      if(nextCost<cost) {
        const converged=cost-nextCost<1e-9*(1+cost);
        camera=next; errors=nextErrors; cost=nextCost; damping=Math.max(1e-9,damping/3);
        if(converged) break;
      } else {
        damping*=6;
        if(damping>1e6) break;
      }
    }
    const {matrix}=normalEquations(derivatives(),errors);
    const noise2=Math.max(1,cost/Math.max(1,errors.length-dims));
    // The log-focal and pose terms are strongly correlated. Preserve the
    // off-diagonals so a shift of the camera centre is not counted twice.
    const cov=matrix.map((_,i)=>solve(matrix,matrix.map((_,j)=>i===j?noise2:0)));
    camera.poseCovariance=cov.every(Boolean)?cov:null;
    const focalRelativeSigma=known?0:cov[6]?.[6]>0?Math.sqrt(cov[6][6]):Infinity;
    return {camera,focalRelativeSigma};
  }

  function calibrate(corners,width,height,options={}) {
    const invalid={ok:false,reason:'corners',plane:null,camera:null};
    if (!(finite(width)&&finite(height)&&width>0&&height>0) || !Array.isArray(corners) ||
        corners.length!==4 || !corners.every(point2)) return invalid;
    if(options.lens!=null) {
      const {lens,focalPx,netTop,netLine}=options;
      if(!validLens(lens,focalPx,width,height))return {...invalid,reason:'invalid-lens'};
      const {cx,cy,k1}=lens,plane={width,height,lens:{cx,cy,k1,focalPx}};
      const rectify=uv=>undistortPixel({plane},uv);
      const opts={...options,lens:null};
      if(netTop!=null)opts.netTop=rectify(netTop) || [];
      if(Array.isArray(netLine))opts.netLine=netLine.map(rectify);
      const result=calibrate(corners.map(rectify),width,height,opts);
      if(result.plane)result.plane.lens=plane.lens;
      if(result.camera)Object.assign(result.camera,{cx,cy,k1});
      return result;
    }
    const size=Math.max(width,height), sign=[];
    for (let i=0; i<4; i++) {
      const a=corners[i], b=corners[(i+1)%4], c=corners[(i+2)%4];
      if (distance(a,b)<5) return invalid;
      sign.push((b[0]-a[0])*(c[1]-b[1])-(b[1]-a[1])*(c[0]-b[0]));
    }
    if (!(sign.every(s=>s>4) || sign.every(s=>s< -4)) ||
        sign.reduce((s,v)=>s+Math.abs(v),0)<size*size*.002) return invalid;
    const rows=[], targets=[];
    corners.forEach(([u,v],i)=>{
      const [x,y]=cornersWorld[i], a=(u-width/2)/size, b=(v-height/2)/size;
      rows.push([x,y,1,0,0,0,-a*x,-a*y],[0,0,0,x,y,1,-b*x,-b*y]);
      targets.push(a,b);
    });
    const h=solve(rows,targets);
    if (!h) return invalid;
    const plane={h,width,height,size};
    const result={ok:true,reason:null,plane,camera:null};
    const fail=reason=>({...result,reason});
    const refs=cornersWorld.slice(), pixels=corners.slice();
    if (options.netTop!=null) {
      if (!point2(options.netTop)) return fail('camera-mismatch');
      refs.push([0,0,net]); pixels.push(options.netTop);
    }
    let tape=null;
    if (options.netLine!=null) {
      const line=options.netLine;
      if(!Array.isArray(line) || line.length!==2 || !line.every(point2)) return fail('camera-mismatch');
      const [a,b]=line, dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy);
      if(len<5) return fail('camera-mismatch');
      tape={a,n:[-dy/len,dx/len]};
    }
    const netEnds=[[0,W,net],[0,-W,net]];
    function residual(camera) {
      const points=refs.flatMap((p,i)=>{
        const uv=cameraProjection(camera,p);
        return uv ? minus(uv,pixels[i]) : [1e6,1e6];
      });
      if(!tape) return points;
      // The two clicks can be anywhere along the cord. Only use distance to
      // its image line, since neither click identifies a particular world point.
      return points.concat(netEnds.map(p=>{
        const uv=cameraProjection(camera,p);
        return uv ? (uv[0]-tape.a[0])*tape.n[0]+(uv[1]-tape.a[1])*tape.n[1] : 1e6;
      }));
    }
    // Fit f using the two metric constraints on the plane axes (orthogonality,
    // equal length), measured after projection in pixels. The optional off-plane
    // net observation adds an independent constraint. Search in log focal length.
    const residuals = logF => residual(makeCamera(plane,Math.exp(logF)));
    const cost=logF=>residuals(logF).reduce((s,r)=>s+r*r,0);
    let logF, focalSource;
    const known=options.focalPx!=null;
    if (known) {
      if (!finite(options.focalPx) || options.focalPx<=0) return fail('camera-mismatch');
      logF=Math.log(options.focalPx/size);
      focalSource='provided';
    } else {
      const lo=Math.log(.20), hi=Math.log(8), step=(hi-lo)/80;
      let best=lo;
      for(let i=1;i<=80;i++) {
        const next=lo+step*i;
        if(cost(next)<cost(best)) best=next;
      }
      if (best<=lo+1e-7 || best>=hi-1e-7) return fail('weak-perspective');
      let a=best-step,b=best+step;
      for(let i=0;i<35;i++) {
        const l=(2*a+b)/3,r=(a+2*b)/3;
        if(cost(l)<=cost(r)) b=r; else a=l;
      }
      logF=(a+b)/2;
      const sensitivity=distance(residuals(logF-.02),residuals(logF+.02))/.04;
      if(sensitivity<1e-3) return fail('weak-perspective');
      focalSource=options.netTop || tape ? 'table-and-net' : 'table';
    }
    const {camera,focalRelativeSigma}=refineCamera(makeCamera(plane,Math.exp(logF)),residual,known);
    const errors=residual(camera);
    const errs=refs.map((_,i)=>Math.hypot(errors[2*i],errors[2*i+1])).concat(errors.slice(2*refs.length).map(Math.abs));
    camera.rmsPx=Math.sqrt(errs.reduce((s,r)=>s+r*r,0)/errs.length);
    if(camera.center[2]<=0 || Math.max(...errs)>Math.max(4, size*.0045))
      return fail('camera-mismatch');
    if(!known && (focalRelativeSigma>.20 || camera.focalPx<size*.2 || camera.focalPx>size*8))
      return fail('weak-perspective');
    return {...result,camera:{...camera,focalSource,focalRelativeSigma}};
  }

  // A complete metric solution fixes the baseline assignment first. Refine that
  // pose using signed distances to repeatedly observed outer rails and net tape.
  // A line only measures the normal component. Its sampled endpoints need not
  // coincide with physical corners, especially under partial occlusion.
  function refineCameraLines(cal,corners,rails,tapes=[]) {
    if(!cal?.camera || !cal.plane || cal.camera.focalSource==='provided' ||
       !Array.isArray(corners) || corners.length!==4 || !corners.every(point2) ||
       !Array.isArray(rails) || rails.length!==4)return null;
    const groups=[...rails,tapes];
    if(!groups.every(row=>Array.isArray(row) && row.length!==1 &&
       row.every(line=>Array.isArray(line) && line.length===2 && line.every(point2) && distance(...line)>5)))return null;
    // Preserve the independent height constraint that enabled a weak view.
    if(cal.camera.focalSource==='table-and-net' && !tapes.length)return null;
    // A single border or two parallel markings cannot constrain both axes.
    if(!(rails[0].length || rails[2].length) || !(rails[1].length || rails[3].length))return null;
    const {size,width,height}=cal.plane;
    const lines=groups.flatMap((group,i)=>group.map(([a,b])=>{
      const len=distance(a,b);
      const normal=[(a[1]-b[1])/len,(b[0]-a[0])/len];
      // Repeated measurements of the same line have correlated errors. Cap
      // their combined weight, regardless of how many frames survived.
      const weight=(i===4?1:2)/Math.sqrt(group.length);
      return {i,weight,error:uv=>normal[0]*(uv[0]-a[0])+normal[1]*(uv[1]-a[1])};
    }));
    const netEnds=[[0,W,net],[0,-W,net]];
    const projectCorners=c=>cornersWorld.map(p=>cameraProjection(c,p));
    function residual(c) {
      const q=projectCorners(c),tape=netEnds.map(p=>cameraProjection(c,p));
      if(q.includes(null)||tape.includes(null))return Array(8+2*lines.length).fill(1e6);
      const residuals=q.flatMap((p,i)=>minus(p,corners[i]));
      for(const {i,weight,error} of lines) {
        const [a,b]=i===4?tape:[q[i],q[(i+1)%4]];
        residuals.push(weight*error(a),weight*error(b));
      }
      return residuals;
    }
    const {camera,focalRelativeSigma}=refineCamera(cal.camera,residual,false);
    if(!(camera.center[2]>0 && camera.focalPx>=size*.20 && camera.focalPx<=size*8 &&
       Math.abs(camera.focalPx/cal.camera.focalPx-1)<.15 && focalRelativeSigma<=.20))return null;
    const q=projectCorners(camera);
    // Keep the displacement bound for extrapolated intersections, too.
    // Only a corner that was already off-screen may finish outside the frame.
    const outside=([u,v])=>u<0 || v<0 || u>=width || v>=height;
    if(q.some((p,i)=>!p || (outside(p) && !outside(corners[i])) ||
        distance(p,corners[i])>Math.max(4,size*.0045)))return null;
    const weight=2*lines.reduce((sum,l)=>sum+l.weight**2,0);
    const lineRms=c=>Math.hypot(...residual(c).slice(8))/Math.sqrt(weight);
    const rmsPx=lineRms(camera),beforeRmsPx=lineRms(cal.camera);
    if(!(rmsPx<beforeRmsPx && rmsPx<Math.max(1.5,size*.0018)))return null;
    // Rebuild the tabletop homography from the same rigid pose used off-plane.
    const [x,y]=camera.axes,t=camera.translation,f=camera.focalPx/size;
    const h=[f*x[0],f*y[0],f*t[0],f*x[1],f*y[1],f*t[1],x[2],y[2]].map(v=>v/t[2]);
    camera.rmsPx=Math.hypot(...residual(camera))/Math.sqrt(4+weight);
    camera.focalRelativeSigma=Math.max(cal.camera.focalRelativeSigma,focalRelativeSigma);
    if(tapes.length)camera.focalSource='table-and-net';
    camera.lineFit={railSupport:rails.map(row=>row.length),tapeSupport:tapes.length,rmsPx,beforeRmsPx};
    return {cal:{...cal,plane:{...cal.plane,h},camera},corners:q};
  }

  // Ray from a true sphere-centre projection (the apparent outline centre differs
  // from it by O((R/Z)^2), negligible for tracking, corrected for size inversion).
  function ray(camera,uv) {
    const q=[(uv[0]-camera.cx)/camera.focalPx,(uv[1]-camera.cy)/camera.focalPx,1];
    return unit(camera.axes.map(axis=>dot(axis,q)));
  }
  function atHeight(cal,uv,z) {
    if(!cal?.camera || !point2(uv) || !finite(z)) return null;
    if(cal.plane?.lens)return atHeight(pinhole(cal),undistortPixel(cal,uv),z);
    const r=ray(cal.camera,uv), c=cal.camera.center, t=(z-c[2])/r[2];
    return finite(t)&&t>0 ? plus(c,scale(r,t)) : null;
  }

  const tableSilhouettes=new WeakMap();
  // Below the table plane, the four planes through the eye and the table edges
  // bound the solid region hidden by the opaque top. Erode it by one ball
  // radius so a silhouette still peeking around an edge remains observable.
  function tableOcclusion(cal,p) {
    const camera=cal?.camera;
    if(!camera || p[2]>=-P.R) return null;
    let planes=tableSilhouettes.get(camera);
    if(!planes) {
      planes=cornersWorld.map((a,i)=>{
        const b=cornersWorld[(i+1)%4];
        const normal=unit(cross(minus(a,camera.center),minus(b,camera.center)));
        const axis=dot(normal,a)>0?scale(normal,-1):normal;
        return {axis,offset:dot(axis,a)};
      });
      tableSilhouettes.set(camera,planes);
    }
    let depth=-p[2]-P.R,axis=[0,0,-1];
    for(const plane of planes) {
      const d=dot(plane.axis,p)-plane.offset-P.R;
      if(d<=0) return null;
      if(d<depth) {depth=d;axis=plane.axis;}
    }
    return {depth,axis};
  }

  // Area-equivalent outline of a sphere with a known centre in world space.
  function sphereDiameter(cal,p) {
    const c=cal?.camera;
    if(!c || !Array.isArray(p) || p.length!==3 || !p.every(finite)) return null;
    const relative=minus(p,c.center),z=dot(c.axes.map(axis=>axis[2]),relative);
    if(z<=P.R) return null;
    const den=z*z-P.R*P.R;
    const d=2*c.focalPx*P.R*((dot(relative,relative)-P.R*P.R)/den)**.25/Math.sqrt(den);
    if(!cal.plane?.lens)return d;
    const k=cal.plane.lens.k1*(dot(relative,relative)/(z*z)-1);
    return 1+3*k>0?d*diameterScale(k):null;
  }

  // Independent exposures of a stationary 40 mm ball on the tabletop, measured
  // by the same detector as the footage. Free flights do not set this offset.
  function diameterCalibration(cal,refs) {
    const offsets=[],seen=new Set();
    for(const o of refs || []) {
      if(!o || ![o.t,o.u,o.v,o.diameterPx].every(finite) || seen.has(o.t) ||
         o.duplicateExposure || o.blurred || o.diameterReliable===false || o.diameterKind!=='area') continue;
      const p=atHeight(cal,[o.u,o.v],P.R);
      if(!p || Math.abs(p[0])>L || Math.abs(p[1])>W) continue;
      const d=sphereDiameter(cal,p),offset=o.diameterPx-d;
      if(!(d>=5 && Math.abs(offset)<=Math.min(2,d*.15))) continue;
      seen.add(o.t);offsets.push(offset);
    }
    const mid=a=>{
      const s=a.slice().sort((x,y)=>x-y);
      return (s[(s.length-1)>>1]+s[s.length>>1])/2;
    };
    if(offsets.length<3) return {ok:false,count:offsets.length};
    const m=mid(offsets),deviation=mid(offsets.map(x=>Math.abs(x-m)));
    const kept=offsets.filter(x=>Math.abs(x-m)<=Math.max(.25,3*deviation));
    if(kept.length<Math.max(3,.65*offsets.length) || deviation>.25)
      return {ok:false,count:offsets.length,unstable:true};
    return {ok:true,count:kept.length,biasPx:mid(kept),scatterPx:1.4826*deviation};
  }

  function correctedDiameter(cal,obs) {
    const bias=cal.diameterCalibration;
    const correct=obs?.diameterKind==='area' && bias?.ok && finite(bias.biasPx);
    return finite(obs?.diameterPx)?obs.diameterPx-(correct?bias.biasPx:0):null;
  }

  function sizePosition(cal,obs) {
    if (!cal?.camera) return failure('camera');
    if(cal.plane?.lens) {
      const ideal=sizePosition(pinhole(cal),rectifyObservation(cal,obs));
      if(!ideal.ok)return ideal;
      // Public readings are in source pixels. Inside the fit the entire shot
      // has already been rectified, so its residuals stay in pinhole pixels.
      const diameterPx=correctedDiameter(cal,obs);
      return {...ideal,diameterPx,diameterSigmaPx:ideal.diameterSigmaPx*diameterPx/ideal.diameterPx};
    }
    const d=correctedDiameter(cal,obs);
    const rawSigma=obs?.diameterSigmaPx ?? 1;
    if (!finite(d)||d<4||!finite(rawSigma)||rawSigma<=0||
        obs.diameterReliable===false||obs.blurred===true) return failure('diameter');
    const c=cal.camera, f=c.focalPx;
    if(!finite(obs.u)||!finite(obs.v)) return failure('diameter');
    const ix=(obs.u-c.cx)/f, iy=(obs.v-c.cy)/f, s2=ix*ix+iy*iy;
    // A sphere projects to an ellipse. If b is its normalized semiminor axis,
    // the major/minor ratio at apparent centre (ix,iy) is sqrt(1+s2/(1+b*b)).
    // For a hand-picked diameter of unknown direction include the ellipse spread.
    const aspect=Math.sqrt(1+s2);
    const sigma=Math.hypot(Math.max(.5,rawSigma),
      obs.diameterKind==='area' ? 0 : d*(Math.sqrt(aspect)-1));
    if (sigma/d>.25 || d>=f*.5) return failure('diameter');
    const locate=diameter=>{
      const k=diameter/(2*f);
      let b=k;
      for(let i=0;i<5;i++) b=k/(1+s2/(1+b*b))**.25;
      const z=P.R*Math.sqrt(1+1/(b*b));
      const optical=[ix*z/(1+b*b),iy*z/(1+b*b),z];
      const delta=c.axes.map(axis=>dot(axis,optical));
      return {range:length(delta),p:plus(c.center,delta)};
    };
    const pos=locate(d), rangeMin=locate(d+sigma).range, rangeMax=locate(d-sigma).range;
    return {ok:true,reason:null,...pos,rangeMin,rangeMax,sigmaRange:(rangeMax-rangeMin)/2,
      diameterPx:d,diameterSigmaPx:sigma};
  }

  // Backward integration reverses aerodynamic damping. Reject a trial as soon
  // as it leaves the fitted speed range, before the next RK4 stage can overflow.
  function simulate(start,times,speedLimit=40,air=P.defaults.air) {
    let s=start;
    if(!(length(s.v)<=speedLimit)) return null;
    const output=[];
    for(const t of times) {
      const n=Math.ceil(Math.abs(t-s.t)*120-1e-10);
      if(n>0) {
        const dt=(t-s.t)/n;
        for(let i=0;i<n;i++) {
          s=P.advance(s,dt,air);
          if(!(length(s.v)<=speedLimit)) return null;
        }
      }
      output.push({t,p:s.p,v:s.v,w:s.w});
    }
    return output;
  }

  function fitFlight(cal,observations) {
    if(!cal?.camera) return failure('camera');
    if(cal.plane?.lens)return fitFlight(pinhole(cal),rectifyGroup(cal,observations));
    if(!Array.isArray(observations) || observations.some((o,i)=>
      !o || ![o.t,o.u,o.v].every(finite) || (i>0 && o.t<=observations[i-1].t)))
      return failure('observations');
    const n=observations.length, first=observations[0], last=observations[n-1];
    if(n<4) return failure('short-track');
    if(observations.slice(1,-1).some(o=>o.bounce)) return failure('split-flight');
    const duration=last.t-first.t;
    if(duration<.045) return failure('short-track');
    if(duration>5) return failure('split-flight');
    // Fit from an annotated endpoint so the centre lies one radius above the
    // surface there. Integration runs backward when the bounce ends the clip.
    const backwards=!first.bounce && !!last.bounce;
    const ordered=backwards ? observations.slice().reverse() : observations;
    const times=ordered.map(o=>o.t), t0=times[0], c=cal.camera, center=c.center;
    const anchorFor=o=>atHeight(cal,[o.u,o.v],P.R);
    const anchor=ordered[0].bounce ? anchorFor(ordered[0]) : null;
    const endAnchor=ordered[n-1].bounce ? anchorFor(ordered[n-1]) : null;
    const onTable=p=>p && Math.abs(p[0])<=L+P.R && Math.abs(p[1])<=W+P.R;
    if ((ordered[0].bounce && !onTable(anchor)) || (ordered[n-1].bounce && !onTable(endAnchor)))
      return failure('bounce-anchor');
    const sizes=ordered.map(o=>sizePosition(cal,o));
    const sizeCount=sizes.filter(s=>s.ok).length;
    if(!anchor && sizeCount<2 && (n<7 || duration<.12)) return failure('short-track');
    const dim=anchor ? 3 : 6;
    const pixSigma=Math.max(1.25,Math.min(4,cal.plane.size*.0009),c.rmsPx);
    const flags=ordered.map((_,i)=>!i || i===n-1);
    // Use a metric gravity-only approximation for initialization. Scale velocity
    // parameters by clip duration to keep them commensurate with position.
    function seed(indices, useSizes, heightGuess) {
      const rows=[],target=[];
      const add=(axis,b,i,w)=>{
        const tau=(times[i]-t0)/duration;
        const row=anchor ? scale(axis,tau) : [...axis,...scale(axis,tau)];
        rows.push(scale(row,w)); target.push(w*b);
      };
      for(const i of indices) {
        const o=ordered[i], dt=o.t-t0, drop=-.5*P.G*dt*dt;
        const q=[(o.u-c.cx)/c.focalPx,(o.v-c.cy)/c.focalPx];
        for(let k=0;k<2;k++) {
          const axis=c.axes.map(a=>a[k]-q[k]*a[2]);
          add(axis,dot(axis,minus(center,anchor||[0,0,0]))-axis[2]*drop,i,1);
        }
        const sized=useSizes && sizes[i].ok ? sizes[i] : null;
        let pos=sized?.p, w=sized ? Math.min(2,.06/sized.sigmaRange) : 0;
        if(endAnchor && i===n-1) { pos=endAnchor; w=4; }
        if(!anchor && !pos && i===0 && heightGuess!=null) {
          pos=atHeight(cal,[o.u,o.v],heightGuess); w=2;
        }
        if(pos) {
          const axis=ray(c,[o.u,o.v]);
          add(axis,dot(axis,minus(pos,anchor||[0,0,0]))-axis[2]*drop,i,w);
        }
      }
      const {matrix,rhs}=normalEquations(rows,target);
      return solve(matrix,rhs);
    }
    const evalParams=(params)=>{
      if(!params || !params.every(finite)) return null;
      const p=anchor||params.slice(0,3), v=scale(params.slice(-3),1/duration);
      if(length(v)>40 || !withinCourtRange(p)) return null;
      const states=simulate({p,v,t:t0,w:[0,0,0]},times,40,cal.environment?.air);
      if(!states) return null;
      const residual=[],xy=[],diameterZ=[];
      for(let i=0;i<n;i++) {
        const uv=cameraProjection(c,states[i].p), o=ordered[i];
        if(!uv || !uv.every(finite)) return null;
        const du=uv[0]-o.u, dv=uv[1]-o.v;
        xy.push(Math.hypot(du,dv)); residual.push(du/pixSigma,dv/pixSigma);
        if(sizes[i].ok) {
          const z=(distance(center,states[i].p)-sizes[i].range)/sizes[i].sigmaRange;
          residual.push(z); diameterZ.push(z);
        }
      }
      // The other marked contact also supplies a measured height.
      if(endAnchor) residual.push((states[n-1].p[2]-P.R)/.012);
      const cost=residual.reduce((s,r)=>s+(Math.abs(r)<=2 ? .5*r*r : 2*Math.abs(r)-2),0);
      return {residual,cost,xy,diameterZ,states};
    };
    const all=times.map((_,i)=>i);
    const seeds=[seed(all,true), seed(all,false),
      seed(all.filter(i=>i%2===0||flags[i]),true),
      seed(all.filter(i=>i%2!==0||flags[i]),true)];
    if(!anchor) seeds.push(...[.12,.5,1.1].map(h=>seed(all,false,h)));
    let params=null, current=null;
    for(const guess of seeds) {
      const attempt=evalParams(guess);
      if(attempt && (!current || attempt.cost<current.cost)) { params=guess; current=attempt; }
    }
    if(!current) return failure('weak-depth');
    function derivatives() {
      const columns=[];
      for(let j=0;j<dim;j++) {
        const perturbed=params.slice(); perturbed[j]+=.00012;
        const shifted=evalParams(perturbed);
        if(!shifted) return null;
        columns.push(shifted.residual.map((r,i)=>(r-current.residual[i])/.00012));
      }
      return current.residual.map((_,i)=>columns.map(col=>col[i]));
    }
    let damping=.0002;
    for(let iter=0;iter<24;iter++) {
      const jac=derivatives();
      if(!jac) return failure('weak-depth');
      const residual=current.residual, weights=residual.map(r=>Math.min(1,2/(Math.abs(r)||1)));
      const {matrix,rhs}=normalEquations(jac,scale(residual,-1),weights);
      let accepted=false, converged=false;
      for(let attempt=0;attempt<8;attempt++) {
        const adjusted=matrix.map((row,j)=>row.map((v,k)=>v+(j===k?damping*(1+matrix[j][j]):0)));
        const delta=solve(adjusted,rhs);
        if(delta) {
          const trial=plus(params,delta), next=evalParams(trial);
          if(next && next.cost<current.cost) {
            converged=current.cost-next.cost<1e-6*(1+current.cost) || length(delta)<2e-6;
            accepted=true; current=next; params=trial; damping=Math.max(1e-8,damping/4);
            break;
          }
        }
        damping*=8;
      }
      if(!accepted || converged) break;
    }
    const good=current.xy.map(err=>err<=3*pixSigma);
    const inliers=good.filter(Boolean).length;
    const sizeInliers=current.diameterZ.filter(z=>Math.abs(z)<=3).length;
    const rmsPx=Math.sqrt(current.xy.reduce((sum,x,i)=>sum+(good[i]?x*x:0),0)/(inliers||1));
    const fitStats={rmsPx,inliers,total:n,duration,sizeInliers,sizeCount};
    if(inliers<Math.max(4,.78*n) || rmsPx>2*pixSigma ||
       (sizeCount>=3 && sizeInliers<.65*sizeCount) ||
       (!good[0] && !good[1]) || (!good[n-1] && !good[n-2]))
      return {...failure('poor-fit'),...fitStats};
    if(endAnchor && Math.abs(current.states[n-1].p[2]-P.R)>.045)
      return {...failure('bounce-anchor'),...fitStats};
    const unsafe=current.states.some((s,i)=>length(s.v)>30 || s.p[2]<-P.TABLE.height-P.R ||
      (good[i] && (tableOcclusion(cal,s.p)?.depth||0)>.001) ||
      (Math.abs(s.p[0])<L && Math.abs(s.p[1])<W && s.p[2]<P.R-.035));
    if(unsafe) return {...failure('poor-fit'),...fitStats};

    // Propagate the local image/diameter noise through the model. This detects
    // nearly collinear rays and weak gravity curvature. It is a conditioning
    // check conditional on calibration and the chosen flight model, not a claim
    // about absolute error in footage of an unknown spinning ball.
    const jac=derivatives();
    if(!jac) return failure('weak-depth');
    const weights=current.residual.map(r=>Math.abs(r)<=3 ? 1 : 0);
    const {matrix}=normalEquations(jac,current.residual,weights);
    const cov=Array.from({length:dim},(_,i)=>solve(matrix,
      Array.from({length:dim},(_,j)=>Number(i===j))));
    if(cov.some(col=>!col)) return {...failure('weak-depth'),...fitStats};
    const noiseScale=Math.max(1,median(current.xy)/(1.177*pixSigma));
    const sign=backwards?-1:1;
    const posVar=(i,tau)=>anchor ? tau*tau*cov[i][i] :
      cov[i][i]+2*tau*cov[i][i+3]+tau*tau*cov[i+3][i+3];
    const positionSigma=Math.max(...[0,sign].map(tau=>noiseScale*
      Math.sqrt(Math.max(0,[0,1,2].reduce((s,i)=>s+posVar(i,tau),0)))));
    if(!finite(positionSigma) || positionSigma>.30)
      return {...failure('weak-depth'),...fitStats,positionSigma};
    const count=Math.ceil(duration*90);
    const renderTimes=Array.from({length:count+1},(_,i)=>t0+sign*duration*i/count);
    const samples=simulate({p:anchor||params.slice(0,3),v:scale(params.slice(-3),1/duration),
      t:t0,w:[0,0,0]},renderTimes,40,cal.environment?.air);
    if(!samples) return failure('poor-fit');
    if(backwards) samples.reverse();
    return {ok:true,reason:null,samples,...fitStats,positionSigma,
      model:'gravity-drag-no-spin',spin:null};
  }

  // The playing surface and floor are one-sided geometric limits; touching this
  // limit during depth estimation does not establish a bounce.
  function limitToSurface(cal,o,p) {
    const aboveTable=Math.abs(p[0])<=L && Math.abs(p[1])<=W;
    const lowerBound=aboveTable ? P.R : P.R-P.TABLE.height;
    return p[2]<lowerBound-1e-6 ? atHeight(cal,[o.u,o.v],lowerBound) : p;
  }

  // This reconstruction has one unknown per centre: depth along the calibrated
  // projection ray. It makes no claim about velocity, flight time, spin or drag.
  function estimateFlight(cal, observations) {
    if(!cal?.camera) return failure('camera');
    if(cal.plane?.lens)return estimateFlight(pinhole(cal),rectifyGroup(cal,observations));
    if(!Array.isArray(observations) || observations.some((o,i)=>
      !o || ![o.t,o.u,o.v].every(finite) || (i>0 && o.t<=observations[i-1].t)))
      return failure('observations');
    const points=observations.filter(o=>!o.duplicateExposure || o.manual || o.eventOverride ||
      o.event==='bounce' || o.event==='hit');
    if(points.length<2) return failure('short-track');
    // analyze() supplies single-camera groups already split at impulses, gaps and
    // outliers. Check contact and gap invariants for callers outside that pipeline.
    if(points.some((o,i)=>o.excluded || (i && o.t-points[i-1].t>.15)) ||
       points.slice(1,-1).some(o=>o.bounce || o.event==='bounce' || o.event==='hit'))
      return failure('split-flight');
    const camera=cal.camera, center=camera.center, forward=camera.axes.map(axis=>axis[2]);
    const knots=[], contacts=new Map(), rays=[];
    let opticalAnchors=0, availableOpticalAnchors=0, contactAnchors=0, inferredContacts=0, rejectedContacts=0;
    for(const o of points) {
      const uv=[o.u,o.v], direction=ray(camera,uv), cosine=dot(direction,forward);
      if(!(cosine>0)) return failure('camera');
      rays.push(scale(direction,1/cosine));
      const optical=sizePosition(cal,o);
      if(optical.ok) availableOpticalAnchors++;
      if(o.bounce || o.event==='bounce') {
        const p=atHeight(cal,uv,P.R);
        if(p && Math.abs(p[0])<=L+P.R && Math.abs(p[1])<=W+P.R) {
          const z=dot(minus(p,center),forward);
          contacts.set(o.t,z);
          knots.push({t:o.t,z,sigma:.015});
          contactAnchors++;
          if(o.inferred) inferredContacts++;
          continue;
        }
        rejectedContacts++;
      }
      if(optical.ok) {
        knots.push({t:o.t,z:dot(minus(optical.p,center),forward),sigma:Math.max(.015,optical.sigmaRange*cosine)});
        opticalAnchors++;
      }
    }

    // An affine change in optical-axis depth is a mild local smoothness prior.
    // A median slope initializes robust reweighting so one poor ball silhouette
    // need not bend an otherwise straight approach. The observed pixel always
    // sets the ray; smoothing the depth cannot shift the path in the image.
    let cursor=0;
    function localDepth(time) {
      if(!knots.length) return camera.translation[2]; // plane through the table centre
      if(knots.length===1) return knots[0].z;
      const t=Math.max(knots[0].t,Math.min(knots.at(-1).t,time));
      while(cursor<knots.length-1 && knots[cursor].t<t) cursor++;
      const start=Math.max(0,Math.min(knots.length-7,cursor-3));
      const local=knots.slice(start,start+7);
      const slopes=[];
      for(let i=0;i<local.length;i++) for(let j=0;j<i;j++)
        slopes.push((local[i].z-local[j].z)/(local[i].t-local[j].t));
      let slope=median(slopes), z=median(local.map(k=>k.z-(k.t-t)*slope));
      const span=Math.max(.02,...local.map(k=>Math.abs(k.t-t)));
      for(let iter=0;iter<2;iter++) {
        let w=0, wt=0, wz=0, wtt=0, wtz=0;
        for(const k of local) {
          const dt=k.t-t;
          const residual=(k.z-z-dt*slope)/k.sigma;
          // A finite distance kernel allows the end intervals to use both anchors.
          const weight=1/((1+4*(dt/span)**2)*(k.sigma*k.sigma)*(1+(residual/2.5)**2));
          w+=weight;wt+=weight*dt;wz+=weight*k.z;wtt+=weight*dt*dt;wtz+=weight*dt*k.z;
        }
        const den=w*wtt-wt*wt;
        if(!(den>1e-15*w*w)) break;
        slope=(w*wtz-wt*wz)/den;
        z=(wz-slope*wt)/w;
      }
      // Holding the nearest supported depth at the ends avoids extrapolating a
      // noisy diameter trend. A local line has no evidence to overshoot its anchors.
      return Math.max(Math.min(...local.map(k=>k.z)),Math.min(Math.max(...local.map(k=>k.z)),z));
    }

    const samples=[];
    let heldDepthSamples=0, surfaceLimitedSamples=0;
    for(const [i,o] of points.entries()) {
      const axis=rays[i], z=contacts.get(o.t) ?? localDepth(o.t);
      if(!(finite(z)&&z>0)) return failure('weak-depth');
      const projected=plus(center,scale(axis,z)),p=limitToSurface(cal,o,projected);
      if(!p?.every(finite)) return failure('weak-depth');
      const surfaceLimited=p!==projected;
      if(surfaceLimited) surfaceLimitedSamples++;
      if(knots.length && (o.t<knots[0].t || o.t>knots.at(-1).t)) heldDepthSamples++;
      samples.push({t:o.t,p,surfaceLimited});
    }
    const depthSource=opticalAnchors ? (contactAnchors?'optical-and-contact':'optical') :
      (contactAnchors?'contact':'table-reference');
    return {ok:true,model:'ray-depth-estimate',depthSource,opticalAnchors,availableOpticalAnchors,contactAnchors,
      inferredContacts,rejectedContacts,assumedDepth:!knots.length,heldDepthSamples,surfaceLimitedSamples,samples,
      duration:points.at(-1).t-points[0].t,spin:null};
  }

  // Only reconcile endpoints that are the same image observation in one camera
  // record. The measured table contact or ball size constrains its depth; if
  // neither exists, the nearest actual depth anchors can bracket the boundary.
  function alignFlightEstimates(cal,groups,fits,estimates) {
    if(!cal?.camera || !estimates?.length || groups.length<2) return estimates || [];
    if(cal.plane?.lens)return alignFlightEstimates(pinhole(cal),groups.map(g=>rectifyGroup(cal,g)),fits,estimates);
    const c=cal.camera,forward=c.axes.map(axis=>axis[2]);
    const depth=p=>dot(minus(p,c.center),forward);
    const onRay=(o,z)=>{
      const d=ray(c,[o.u,o.v]);
      return plus(c.center,scale(d,z/dot(d,forward)));
    };
    const reading=o=>{
      if(o.bounce || o.event==='bounce') {
        const p=atHeight(cal,[o.u,o.v],P.R);
        if(p && Math.abs(p[0])<=L+P.R && Math.abs(p[1])<=W+P.R) return {p,t:o.t,source:'contact'};
      }
      const s=sizePosition(cal,o);
      return s.ok ? {p:onRay(o,depth(s.p)),t:o.t,source:'optical'} : null;
    };
    const key=(a,b)=>a.toFixed(8)+'/'+b.toFixed(8);
    const byRange=new Map([...fits,...estimates].map(f=>[key(f.samples[0].t,f.samples.at(-1).t),f]));
    const arms=groups.filter(g=>g.length>=2).map(g=>({g,
      result:byRange.get(key(g[0].t,g.at(-1).t)),readings:g.map(reading),joins:[]}));
    for(let i=1;i<arms.length;i++) {
      const a=arms[i-1],b=arms[i],o=a.g.at(-1),next=b.g[0];
      if(!a.result || !b.result || o.t!==next.t || o.u!==next.u || o.v!==next.v) continue;
      const aEst=a.result.model==='ray-depth-estimate', bEst=b.result.model==='ray-depth-estimate';
      if(!aEst && !bEst) continue;
      let join;
      if(!aEst || !bEst) {
        const p=aEst?b.result.samples[0].p:a.result.samples.at(-1).p;
        const uv=project(cal,p);
        // A strict fit can reject an endpoint as an outlier. Do not snap an
        // image-based estimate to an incompatible point or alter that strict fit.
        if(!uv || distance(uv,[o.u,o.v])>Math.max(3,c.rmsPx*3,cal.plane.size*.0025)) continue;
        join={p,t:o.t,source:'strict'};
      } else {
        join=a.readings.at(-1) || b.readings[0];
        if(!join) {
          const l=a.readings.filter(Boolean).at(-1),r=b.readings.find(Boolean);
          if(!l && !r) continue; // Both already use the same reference plane.
          const z=l && r ? depth(l.p)+(depth(r.p)-depth(l.p))*(o.t-l.t)/(r.t-l.t) : depth((l||r).p);
          join={p:onRay(o,z),t:o.t,source:l&&r?'bracketed':'single-anchor'};
        }
        const p=limitToSurface(cal,o,join.p);
        if(!p) continue;
        if(p!==join.p) join={...join,p,surfaceLimited:true};
      }
      if(aEst) a.joins.push({atStart:false,join});
      if(bEst) b.joins.push({atStart:true,join});
    }
    const replacements=new Map();
    for(const {g,result,readings,joins} of arms) {
      if(!joins.length) continue;
      const measured=readings.filter(Boolean), first=g[0].t,last=g.at(-1).t;
      const corrections=joins.map(({atStart,join})=>{
        const end=atStart ? measured.find(m=>m.t>first)?.t ?? last :
          measured.filter(m=>m.t<last).at(-1)?.t ?? first;
        const old=result.samples[atStart?0:result.samples.length-1];
        return {join,end,dz:depth(join.p)-depth(old.p)};
      });
      const byTime=new Map(g.map(o=>[o.t,o]));
      const samples=result.samples.map(s=>{
        const endpoint=corrections.find(k=>k.join.t===s.t);
        if(endpoint) return {...s,p:endpoint.join.p,surfaceLimited:!!endpoint.join.surfaceLimited};
        let dz=0;
        for(const k of corrections) {
          const f=(s.t-k.join.t)/(k.end-k.join.t);
          if(f>0 && f<1) dz+=k.dz*(1-f*f*(3-2*f));
        }
        if(Math.abs(dz)<1e-12) return s;
        const o=byTime.get(s.t);
        const projected=onRay(o,depth(s.p)+dz), p=limitToSurface(cal,o,projected);
        return p ? {...s,p,surfaceLimited:p!==projected} : s;
      });
      const times=[...measured.map(k=>k.t),...joins.map(k=>k.join.t)].sort((a,b)=>a-b);
      replacements.set(result,{...result,samples,surfaceLimitedSamples:samples.filter(s=>s.surfaceLimited).length,
        sharedDepthAnchors:joins.map(({join})=>({t:join.t,source:join.source})),
        heldDepthSamples:samples.filter(s=>s.t<times[0] || s.t>times.at(-1)).length});
    }
    return estimates.map(e=>replacements.get(e)||e);
  }

  const api={calibrate,validLens,undistortPixel,refineCameraLines,tablePoint,project,atHeight,tableOcclusion,sizePosition,sphereDiameter,
    diameterCalibration,fitFlight,estimateFlight,alignFlightEstimates};
  const physicalFit=typeof window==='undefined'?require('./video-physical-fit.js'):window.RubberVideoPhysicalFit;
  if(physicalFit) {
    const fit=physicalFit(P,{...api,solve,normalEquations,simulate,withinCourtRange});
    // Rectify the entire shot in one pass. Adjacent flights still share a
    // single fitted contact and use the same detector bias and camera pose.
    api.fitPhysicalGroups=(cal,groups)=>cal?.camera && cal.plane?.lens && Array.isArray(groups)
      ? fit(pinhole(cal),groups.map(g=>rectifyGroup(cal,g))) : fit(cal,groups);
  }
  if(typeof module!=='undefined' && module.exports) module.exports=api;
  if(typeof window!=='undefined') window.RubberVideoGeometry=api;
})();
