/* Metric single-view reconstruction. Camera coordinates are right, down, forward.
   World coordinates follow RubberPhysics: x toward the far end, z above the tabletop. */
(() => {
  'use strict';
  const P = typeof window === 'undefined' ? require('./physics.js') : window.RubberPhysics;
  const {plus, minus, scale, dot, cross, unit, length} = P.vec;
  const {halfLength: L, halfWidth: W, net} = P.TABLE;
  const cornersWorld = [[-L,W,0],[-L,-W,0],[L,-W,0],[L,W,0]];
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

  function tablePoint(cal, uv) {
    return cal?.plane && point2(uv) ? imageToTable(cal.plane,uv) : null;
  }

  function cameraProjection(camera,p) {
    const {axes,translation,focalPx,cx,cy}=camera;
    const q = translation.map((v,i)=>v+axes.reduce((sum,axis,k)=>sum+axis[i]*p[k],0));
    return q[2]>1e-6 ? [cx+focalPx*q[0]/q[2],cy+focalPx*q[1]/q[2]] : null;
  }

  function project(cal,p) {
    if (!cal?.plane || !Array.isArray(p) || p.length!==3 || !p.every(finite)) return null;
    if (cal.camera) return cameraProjection(cal.camera,p);
    if (p[2]!==0) return null;
    const {h,width,height,size}=cal.plane, [x,y]=p, d=h[6]*x+h[7]*y+1;
    return Math.abs(d)>1e-10 ? [width/2+size*(h[0]*x+h[1]*y+h[2])/d,
      height/2+size*(h[3]*x+h[4]*y+h[5])/d] : null;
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
  function refineCamera(initial,refs,pixels,known) {
    const dims=known ? 6 : 7;
    const residual=camera=>refs.flatMap((p,i)=>{
      const q=cameraProjection(camera,p);
      return q ? minus(q,pixels[i]) : [1e6,1e6];
    });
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
    let focalRelativeSigma=0;
    if(!known) {
      const {matrix}=normalEquations(derivatives(),errors);
      const col=solve(matrix,[0,0,0,0,0,0,1]);
      const noise=Math.max(1,Math.sqrt(cost/Math.max(1,errors.length-dims)));
      focalRelativeSigma=col && col[6]>0 ? noise*Math.sqrt(col[6]) : Infinity;
    }
    return {camera,focalRelativeSigma};
  }

  function calibrate(corners,width,height,options={}) {
    const invalid={ok:false,reason:'corners',plane:null,camera:null};
    if (!(finite(width)&&finite(height)&&width>0&&height>0) || !Array.isArray(corners) ||
        corners.length!==4 || !corners.every(point2)) return invalid;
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
    // Fit f using the two metric constraints on the plane axes (orthogonality,
    // equal length), measured after projection in pixels. The optional off-plane
    // net observation adds an independent constraint. Search in log focal length.
    const residuals = logF => {
      const camera=makeCamera(plane,Math.exp(logF));
      return refs.flatMap((p,i)=>{
        const uv=cameraProjection(camera,p);
        return uv ? minus(uv,pixels[i]) : [1e6,1e6];
      });
    };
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
      focalSource=options.netTop?'table-and-net':'table';
    }
    const {camera,focalRelativeSigma}=refineCamera(makeCamera(plane,Math.exp(logF)),refs,pixels,known);
    const errs=refs.map((p,i)=>{
      const uv=cameraProjection(camera,p);
      return uv ? distance(uv,pixels[i]) : Infinity;
    });
    camera.rmsPx=Math.sqrt(errs.reduce((s,r)=>s+r*r,0)/errs.length);
    if(camera.center[2]<=0 || Math.max(...errs)>Math.max(4, size*.0045))
      return fail('camera-mismatch');
    if(!known && (focalRelativeSigma>.20 || camera.focalPx<size*.2 || camera.focalPx>size*8))
      return fail('weak-perspective');
    return {...result,camera:{...camera,focalSource,focalRelativeSigma}};
  }

  // Ray from a true sphere-centre projection (the apparent outline centre differs
  // from it by O((R/Z)^2), negligible for tracking, corrected for size inversion).
  function ray(camera,uv) {
    const q=[(uv[0]-camera.cx)/camera.focalPx,(uv[1]-camera.cy)/camera.focalPx,1];
    return unit(camera.axes.map(axis=>dot(axis,q)));
  }
  function atHeight(cal,uv,z) {
    if(!cal?.camera || !point2(uv) || !finite(z)) return null;
    const r=ray(cal.camera,uv), c=cal.camera.center, t=(z-c[2])/r[2];
    return finite(t)&&t>0 ? plus(c,scale(r,t)) : null;
  }

  function sizePosition(cal,obs) {
    if (!cal?.camera) return failure('camera');
    const d=obs?.diameterPx, rawSigma=obs?.diameterSigmaPx ?? 1;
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

  function simulate(start,times) {
    let s=start;
    const output=[];
    for(const t of times) {
      const n=Math.ceil(Math.abs(t-s.t)*120-1e-10);
      if(n>0) {
        const dt=(t-s.t)/n;
        for(let i=0;i<n;i++) s=P.advance(s,dt,P.defaults.air);
      }
      output.push({t,p:s.p,v:s.v});
    }
    return output;
  }

  function fitFlight(cal,observations) {
    if(!cal?.camera) return failure('camera');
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
      if(length(v)>40 || distance(center,p)>35) return null;
      const states=simulate({p,v,t:t0,w:[0,0,0]},times);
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
    const unsafe=current.states.some(s=>length(s.v)>30 || s.p[2]<-P.TABLE.height-P.R ||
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
      t:t0,w:[0,0,0]},renderTimes);
    if(backwards) samples.reverse();
    return {ok:true,reason:null,samples,...fitStats,positionSigma,
      model:'gravity-drag-no-spin',spin:null};
  }

  const api={calibrate,tablePoint,project,atHeight,sizePosition,fitFlight};
  if(typeof module!=='undefined' && module.exports) module.exports=api;
  if(typeof window!=='undefined') window.RubberVideoGeometry=api;
})();
