// Infer changes of flight from image observations at their actual presentation times.
(() => {
  'use strict';
  const geometry=typeof window==='undefined'?require('./video-geometry.js'):window.RubberVideoGeometry;
  const physics=typeof window==='undefined'?require('./physics.js'):window.RubberPhysics;
  const median=values=>values.slice().sort((a,b)=>a-b)[Math.floor(values.length/2)];
  const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
  const pixel=p=>[p.u,p.v];
  const protectedPoint=p=>p.manual || p.eventOverride || p.event==='hit' || p.event==='bounce';

  function line(points) {
    const mean=k=>points.reduce((s,p)=>s+p[k],0)/points.length;
    const t=mean('t'), u=mean('u'), v=mean('v');
    let tt=0,tu=0,tv=0;
    for(const p of points) {
      const dt=p.t-t;
      tt+=dt*dt;tu+=dt*(p.u-u);tv+=dt*(p.v-v);
    }
    const du=tu/tt,dv=tv/tt;
    return {du,dv,at:time=>[u+(time-t)*du,v+(time-t)*dv]};
  }

  // A continuous image path may bend sharply at impact. A point far from both
  // independent extrapolations, whose neighbours agree, is a tracking outlier.
  // A screen recording can hold an exposure across multiple presentation times.
  // For detecting path changes only, compare the sample to a short interval on
  // the local tangent. Orthogonal errors and the original timestamps are preserved.
  function residualWithTime(dx,dy,vx,vy,slack) {
    const shift=Math.max(-slack,Math.min(slack,(dx*vx+dy*vy)/(vx*vx+vy*vy || 1)));
    return Math.hypot(dx-shift*vx,dy-shift*vy);
  }

  function clean(run,noise,excluded,slack=0) {
    return run.filter((p,i)=>{
      if(protectedPoint(p) || i<2 || i+2>=run.length) return true;
      const l=line(run.slice(i-2,i)),r=line(run.slice(i+1,i+3));
      const a=l.at(p.t),b=r.at(p.t);
      const gap=Math.max(p.t-run[i-1].t,run[i+1].t-p.t);
      if(gap>.065 || distance(a,b)>12*noise) return true;
      const leftError=residualWithTime(p.u-a[0],p.v-a[1],l.du,l.dv,slack);
      const rightError=residualWithTime(p.u-b[0],p.v-b[1],r.du,r.dv,slack);
      if(Math.min(leftError,rightError)<Math.max(10*noise,2*distance(a,b))) return true;
      excluded.push(p);return false;
    });
  }

  function discontinuity(points,i,noise,slack=0) {
    const a=points[i-1], b=points[i], dt=b.t-a.t;
    if(i<3 || i+2>=points.length) return false;
    const left=line(points.slice(i-3,i)),right=line(points.slice(i,i+3));
    // Several missed exposures can conceal a racket or table contact. Compare
    // smooth curvature with a change of velocity inside the unobserved interval.
    // Leave the gap open when the latter explains both flanks much better.
    const cadence=(a.t-points[i-3].t+points[i+2].t-b.t)/4;
    if(dt>=2.5*cadence && !protectedPoint(a) && !protectedPoint(b)) {
      const sides=points.slice(i-3,i+3),baseline=line(sides);
      const smooth=modelResidual(sides,baseline,sides.map(p=>(p.t-a.t)**2),slack);
      if(smooth>2*noise) {
        const bestKink=Math.min(...[.25,.5,.75].map(fraction=>modelResidual(sides,baseline,
          sides.map(p=>Math.max(0,p.t-a.t-fraction*dt)),slack)));
        if(bestKink<.55*smooth && smooth-bestKink>noise) return true;
      }
    }
    const dx=b.u-a.u-dt*left.du,dy=b.v-a.v-dt*left.dv;
    const vx=dt*(right.du-left.du),vy=dt*(right.dv-left.dv);
    // Any impact between the samples permits a convex combination of flank
    // velocities. Split only when even that bridge misses by many pixels.
    const f=Math.max(0,Math.min(1,(dx*vx+dy*vy)/(vx*vx+vy*vy || 1)));
    const gapError=residualWithTime(dx-f*vx,dy-f*vy,(1-f)*left.du+f*right.du,(1-f)*left.dv+f*right.dv,slack);
    const localSpan=Math.min(a.t-points[i-3].t,points[i+2].t-b.t);
    return gapError>noise*(9+3*dt/localSpan)+.12*dt*Math.min(Math.hypot(left.du,left.dv),Math.hypot(right.du,right.dv));
  }

  // RMS after adding one orthogonalised regressor to the affine pixel model.
  // Compare a velocity impulse (hinge) with ordinary smooth flight curvature.
  function modelResidual(points,baseline,shape,slack=0) {
    const mean=values=>values.reduce((a,b)=>a+b,0)/values.length;
    const t0=mean(points.map(p=>p.t)), m=mean(shape);
    const dt=points.map(p=>p.t-t0);
    const b=dt.reduce((s,t,i)=>s+t*(shape[i]-m),0)/dt.reduce((s,t)=>s+t*t,0);
    const q=shape.map((z,i)=>z-m-b*dt[i]),q2=q.reduce((s,v)=>s+v*v,0);
    const offsets=points.map(p=>{const [u,v]=baseline.at(p.t);return [p.u-u,p.v-v];});
    let du=0,dv=0;
    for(let i=0;i<q.length;i++){du+=q[i]*offsets[i][0];dv+=q[i]*offsets[i][1];}
    du/=q2;dv/=q2;
    return Math.sqrt(mean(offsets.map(([u,v],i)=>{
      const lo=Math.max(0,i-1),hi=Math.min(i+1,points.length-1);
      const dq=(q[hi]-q[lo])/(points[hi].t-points[lo].t);
      return residualWithTime(u-du*q[i],v-dv*q[i],baseline.du+du*dq,baseline.dv+dv*dq,slack)**2;
    })));
  }

  // Fit the transverse image displacement against along-track distance. This
  // preserves a directional impulse when a screen recording advances the ball
  // by uneven distances between exposure times. The time-domain test handles
  // reversals where a single spatial coordinate is unsuitable.
  function spatialImpulse(points,i,noise) {
    const first=points[0],last=points.at(-1),center=points[i];
    const dx=last.u-first.u,dy=last.v-first.v,travel=Math.hypot(dx,dy);
    if(travel<24*noise) return null;
    const x=points.map(p=>((p.u-center.u)*dx+(p.v-center.v)*dy)/(travel*travel));
    if(x.some((v,j)=>j && v<=x[j-1]) || Math.min(-x[0],x.at(-1))<.20) return null;
    const residual=points.map(p=>((p.v-center.v)*dx-(p.u-center.u)*dy)/travel);
    const basis=[],leverage=points.map(()=>0);
    // PRESS predicts each omitted exposure from the others. A single bad
    // centre or a high-leverage endpoint cannot justify a new flight boundary.
    function addColumn(values) {
      for(const q of basis) {
        const proj=values.reduce((sum,v,j)=>sum+v*q[j],0);
        values=values.map((v,j)=>v-proj*q[j]);
      }
      const norm=Math.hypot(...values);
      if(norm<1e-8) return null;
      const q=values.map(v=>v/norm),coef=q.reduce((sum,v,j)=>sum+v*residual[j],0);
      for(let j=0;j<q.length;j++) {residual[j]-=coef*q[j];leverage[j]+=q[j]*q[j];}
      basis.push(q);
      return coef/norm;
    }
    const predictionError=()=>Math.sqrt(residual.reduce((sum,r,j)=>
      sum+(r/Math.max(.001,1-leverage[j]))**2,0)/points.length);
    addColumn(x.map(()=>1));addColumn(x);addColumn(x.map(v=>v*v));
    const smooth=predictionError();
    if(smooth<3*noise) return null;
    const change=addColumn(x.map(v=>Math.max(0,v)));
    const kink=predictionError();
    if(change===null || kink>2.5*noise || kink>.52*smooth ||
       Math.abs(change)*Math.min(-x[0],x.at(-1))<10*noise) return null;
    const l=line(points.slice(0,i+1)),r=line(points.slice(i));
    return {score:(smooth-kink)/(noise+kink),kick:[r.du-l.du,r.dv-l.dv],l,r};
  }

  function turns(run, cadence, noise,slack=0) {
    const candidates=[];
    const span=Math.max(.052,Math.min(.135,4.2*cadence));
    for(let i=2;i+2<run.length;i++) {
      const c=run[i];
      if(c.eventOverride || c.event==='hit' || c.event==='bounce') continue;
      let a=i,b=i;
      while(a>0 && c.t-run[a-1].t<=span) a--;
      while(b+1<run.length && run[b+1].t-c.t<=span) b++;
      if(i-a<2 || b-i<2) continue;
      const window=run.slice(a,b+1);
      if(window.some(p=>p!==c && (p.event && p.event!=='flight' ||
        p.eventOverride && Math.abs(p.t-c.t)<=Math.min(.06,2*cadence)))) continue;
      const before=c.t-run[a].t,after=run[b].t-c.t;
      if(Math.min(before,after)<.36*span || c.t-run[i-1].t>2.8*cadence || run[i+1].t-c.t>2.8*cadence) continue;
      const baseline=line(window);
      const smooth=modelResidual(window,baseline,window.map(p=>(p.t-c.t)**2),slack);
      if(smooth<.55*noise) continue;
      let best=Infinity,phase=c.t;
      // The impact often falls between two recorded frames. Search within
      // half a sample of the candidate, retaining actual source observations.
      for(const fraction of [0,-.25,.25,-.49,.49]) {
        const interval=fraction<0?c.t-run[i-1].t:run[i+1].t-c.t;
        const t=c.t+fraction*interval;
        const rms=modelResidual(window,baseline,window.map(p=>Math.abs(p.t-t)),slack);
        if(rms<best) {best=rms;phase=t;}
      }
      const left=window.filter(p=>p.t<=phase), right=window.filter(p=>p.t>=phase);
      const l=line(left),r=line(right);
      const kick=[r.du-l.du,r.dv-l.dv], magnitude=Math.hypot(...kick);
      if(magnitude*Math.min(before,after)<12*noise) continue;
      const score=(smooth-best)/(noise+.4*best);
      if(score<.38 || best>noise*3.2 || distance(l.at(phase),r.at(phase))>noise*6) continue;
      candidates.push({i,score,span,kick,l,r});
    }
    const chosen=[];
    for(const c of candidates.sort((a,b)=>b.score-a.score))
      if(chosen.every(d=>Math.abs(run[c.i].t-run[d.i].t)>span+.5*cadence)) chosen.push(c);
    const spatialSpan=Math.min(.20,Math.max(.080,5.7*cadence)),extra=[];
    for(let i=3;i+3<run.length;i++) {
      const c=run[i];
      if(chosen.some(k=>Math.abs(c.t-run[k.i].t)<=spatialSpan)) continue;
      let a=i,b=i;
      while(a>0 && c.t-run[a-1].t<=spatialSpan) a--;
      while(b+1<run.length && run[b+1].t-c.t<=spatialSpan) b++;
      const window=run.slice(a,b+1),j=i-a;
      if(window.length<9 || j<3 || window.length-j-1<3 ||
        window.some(p=>p.eventOverride || (p.event && p.event!=='flight')) ||
        window.filter(p=>p.manual || (p.confidence>=.75 && p.appearance>=22)).length<6) continue;
      const candidate=spatialImpulse(window,j,noise);
      if(candidate) extra.push({...candidate,i,span:spatialSpan});
    }
    for(const c of extra.sort((a,b)=>b.score-a.score))
      if(chosen.every(d=>Math.abs(run[c.i].t-run[d.i].t)>spatialSpan)) chosen.push(c);
    return chosen.sort((a,b)=>a.i-b.i);
  }

  // A sharp upward image impulse can reverse an end-on track in the image
  // even while the world-horizontal motion continues toward the camera.
  // Independently measured ball diameters can corroborate a near-table low
  // point if a separate neighbouring exposure sees the ball appreciably higher.
  function opticalRebound(run,c,cal,upward) {
    if(upward<.85 || c.score<.65) return false;
    const p=run[c.i], nearby=run.filter(o=>Math.abs(o.t-p.t)<=c.span+.000001);
    const height=o=>{
      const size=geometry.sizePosition(cal,o);
      if(!size.ok) return null;
      const vertical=Math.abs(size.p[2]-cal.camera.center[2])/size.range;
      const sigma=Math.hypot(.012,vertical*size.sigmaRange);
      return {height:size.p[2],sigma};
    };
    const measured=nearby.map(o=>({o,h:height(o)})).filter(item=>item.h);
    let bottom=measured.find(item=>item.o===p)?.h;
    if(!bottom) {
      // A blurred or net-obscured ball can lack a size at the candidate.
      // Use only bracketing diameters over the same short window. Inverse
      // apparent diameter approximately follows optical depth. This inferred
      // size is used only for classifying the turn, never as an observation.
      const left=measured.filter(item=>item.o.t<p.t).at(-1)?.o;
      const right=measured.find(item=>item.o.t>p.t)?.o;
      if(!left || !right || left.diameterKind!=='area' || right.diameterKind!=='area') return false;
      const f=(p.t-left.t)/(right.t-left.t);
      const diameter=1/((1-f)/left.diameterPx+f/right.diameterPx);
      const sigma=Math.hypot(Math.max(left.diameterSigmaPx,right.diameterSigmaPx),
        .25*Math.abs(right.diameterPx-left.diameterPx));
      bottom=height({...p,diameterPx:diameter,diameterSigmaPx:sigma,diameterKind:'area'});
    }
    if(!bottom || bottom.sigma>.10 || Math.abs(bottom.height-physics.R)>.025+1.8*bottom.sigma)
      return false;
    return measured.some(({o,h})=>Math.abs(o.t-p.t)>=.035 &&
      h.height-bottom.height>Math.max(.04,1.5*Math.hypot(bottom.sigma,h.sigma)));
  }

  function classify(run,c,cal,noise) {
    const p=run[c.i], {l,r,kick}=c;
    const anchor=geometry.atHeight(cal,pixel(p),physics.R);
    const onTable=anchor && Math.abs(anchor[0])<=physics.TABLE.halfLength && Math.abs(anchor[1])<=physics.TABLE.halfWidth;
    if(onTable) {
      // Compare the image impulse with the local projected world vertical.
      // An ellipse giving a clear height above the table vetoes a table contact.
      const above=geometry.project(cal,[anchor[0],anchor[1],physics.R+.20]);
      const contact=geometry.project(cal,anchor);
      if(!above || !contact) return null;
      const up=[above[0]-contact[0],above[1]-contact[1]];
      const upward=(up[0]*kick[0]+up[1]*kick[1])/(Math.hypot(...up)*Math.hypot(...kick));
      if(upward<.77) return null;
      const size=geometry.sizePosition(cal,p);
      if(size.ok) {
        const rayVertical=Math.abs(size.p[2]-cal.camera.center[2])/size.range;
        if(Math.abs(size.p[2]-physics.R)>.055+2*rayVertical*size.sigmaRange) return null;
      }
      if(opticalRebound(run,c,cal,upward)) return 'bounce';
      const agreement=(l.du*r.du+l.dv*r.dv)/(Math.hypot(l.du,l.dv)*Math.hypot(r.du,r.dv));
      if((agreement<-.10 && !size.ok) || c.score<.45) return null;
      // Anchor each flank on the table and require a physically plausible
      // vertical velocity away from/toward the table on a supported flank.
      const valid=[];
      for(const dir of [-1,1]) {
        const arm=[p];
        for(let j=c.i+dir;j>=0 && j<run.length && Math.abs(run[j].t-p.t)<=.125;j+=dir) {
          arm.push(run[j]); if(run[j].event && run[j].event!=='flight') break;
        }
        if(dir<0) arm.reverse();
        const verify=points=>geometry.fitFlight(cal,points.map(o=>({...o,bounce:o===p})));
        let fit=verify(arm);
        // A short return may reach the racket inside the 125 ms window.
        // Recheck a strong impulse on its local flank, before a second
        // velocity change can invalidate the whole free-flight fit.
        if(!fit.ok && c.score>=.65) {
          const local=arm.filter(o=>Math.abs(o.t-p.t)<=.08);
          if(local.length>=4 && local.length<arm.length) fit=verify(local);
        }
        if(!fit.ok) continue;
        const state=dir<0?fit.samples.at(-1):fit.samples[0];
        if(dir*state.v[2]<.18 || Math.hypot(...state.v)>26) return null;
        valid.push(state.v);
      }
      if(!valid.length) return null;
      if(valid.length===2) {
        const [v,w]=valid;
        const horizontalDot=v[0]*w[0]+v[1]*w[1];
        if(horizontalDot+.20<.4*Math.hypot(v[0],v[1])*Math.hypot(w[0],w[1]) ||
          w[2]>1.45*Math.abs(v[2])+.8) return null;
      }
      return 'bounce';
    }
    // A high ball above the playing area can project outside the table outline.
    // In that case a reversal in image space alone cannot place a racket there.
    const inside=run.filter(o=>Math.abs(o.t-p.t)<=c.span).filter(o=>{
      const size=geometry.sizePosition(cal,o);
      return size.ok && Math.abs(size.p[0])+2*size.sigmaRange<physics.TABLE.halfLength &&
        Math.abs(size.p[1])+2*size.sigmaRange<physics.TABLE.halfWidth;
    });
    if(inside.some(o=>o.t<=p.t) && inside.some(o=>o.t>=p.t)) return null;
    const speedL=Math.hypot(l.du,l.dv),speedR=Math.hypot(r.du,r.dv);
    const cosine=(l.du*r.du+l.dv*r.dv)/(speedL*speedR);
    return cosine<-.40 && Math.min(speedL,speedR)*c.span>12*noise ? 'hit' : null;
  }

  function analyze(points,cal,options={}) {
    const source=(points||[]).filter(p=>[p?.t,p?.u,p?.v].every(Number.isFinite)).slice().sort((a,b)=>a.t-b.t);
    const unique=[], repeatedSteps=[];
    for(const [i,p] of source.entries()) {
      if(i && p.duplicateExposure && !protectedPoint(p)) {
        const dt=p.t-source[i-1].t;
        if(dt>0 && dt<=.05) repeatedSteps.push(dt);
        continue;
      }
      if(unique.length && p.t===unique.at(-1).t) {
        if(protectedPoint(p)) unique[unique.length-1]=p;
      } else unique.push(p);
    }
    const steps=unique.slice(1).map((p,i)=>p.t-unique[i].t).filter(dt=>dt<=.14);
    const cadence=median(steps)||1/30;
    // A single duplicate gives no evidence of a repeating capture cadence.
    const slack=repeatedSteps.length>=3 ? Math.min(cadence/2,median(repeatedSteps)) : 0;
    const noise=Math.max(.70,(options.width||cal?.plane?.size||1280)*.00085);
    const maxGap=Math.min(.14,Math.max(.068,3.6*cadence));
    const groups=[],events=[],excluded=[];
    function addRun(run) {
      if(run.length<2) {
        if(run.length && (run[0].event==='bounce' || run[0].event==='hit')) events.push(run[0]);
        return;
      }
      const candidates=turns(run,cadence,noise,slack), boundaries=new Set();
      for(const c of candidates) {
        const event=classify(run,c,cal,noise);
        // An unresolved impulse still separates the two free-flight fits.
        boundaries.add(c.i);
        if(event) run[c.i]={...run[c.i],event,inferred:true};
      }
      let start=0;
      for(let i=0;i<run.length;i++) {
        if(run[i].event==='bounce' || run[i].event==='hit') {
          events.push(run[i]); boundaries.add(i);
        }
        if(boundaries.has(i)) {
          if(i>start) groups.push(run.slice(start,i+1));
          start=i;
        }
      }
      if(run.length-start>=2) groups.push(run.slice(start));
    }
    function process(run) {
      const path=clean(run,noise,excluded,slack);
      let start=0;
      for(let i=1;i<path.length;i++) if(discontinuity(path,i,noise,slack) || path[i].t-path[i-1].t>maxGap) {
        addRun(path.slice(start,i));start=i;
      }
      addRun(path.slice(start));
    }
    let start=0;
    for(let i=1;i<unique.length;i++) if(unique[i].t-unique[i-1].t>maxGap) {
      process(unique.slice(start,i));start=i;
    }
    process(unique.slice(start));
    return {groups,events,excluded};
  }

  const api={analyze};
  if(typeof module!=='undefined' && module.exports) module.exports=api;
  if(typeof window!=='undefined') window.RubberVideoEvents=api;
})();
