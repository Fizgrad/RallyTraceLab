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
  function clean(run,noise,excluded) {
    return run.filter((p,i)=>{
      if(protectedPoint(p) || i<2 || i+2>=run.length) return true;
      const l=line(run.slice(i-2,i)),r=line(run.slice(i+1,i+3));
      const a=l.at(p.t),b=r.at(p.t);
      const gap=Math.max(p.t-run[i-1].t,run[i+1].t-p.t);
      if(gap>.065 || distance(a,b)>12*noise) return true;
      if(Math.min(distance(a,pixel(p)),distance(b,pixel(p)))<Math.max(10*noise,2*distance(a,b))) return true;
      excluded.push(p);return false;
    });
  }

  function discontinuity(points,i,noise) {
    const a=points[i-1], b=points[i], dt=b.t-a.t;
    if(i<3 || i+2>=points.length) return false;
    const left=line(points.slice(i-3,i)),right=line(points.slice(i,i+3));
    const dx=b.u-a.u-dt*left.du,dy=b.v-a.v-dt*left.dv;
    const vx=dt*(right.du-left.du),vy=dt*(right.dv-left.dv);
    // Any impact between the samples permits a convex combination of flank
    // velocities. Split only when even that bridge misses by many pixels.
    const f=Math.max(0,Math.min(1,(dx*vx+dy*vy)/(vx*vx+vy*vy || 1)));
    const gapError=Math.hypot(dx-f*vx,dy-f*vy);
    const localSpan=Math.min(a.t-points[i-3].t,points[i+2].t-b.t);
    return gapError>noise*(9+3*dt/localSpan)+.12*dt*Math.min(Math.hypot(left.du,left.dv),Math.hypot(right.du,right.dv));
  }

  // RMS after adding one orthogonalised regressor to the affine pixel model.
  // Compare a velocity impulse (hinge) with ordinary smooth flight curvature.
  function modelResidual(points,baseline,shape) {
    const mean=values=>values.reduce((a,b)=>a+b,0)/values.length;
    const t0=mean(points.map(p=>p.t)), m=mean(shape);
    const dt=points.map(p=>p.t-t0);
    const b=dt.reduce((s,t,i)=>s+t*(shape[i]-m),0)/dt.reduce((s,t)=>s+t*t,0);
    const q=shape.map((z,i)=>z-m-b*dt[i]),q2=q.reduce((s,v)=>s+v*v,0);
    const offsets=points.map(p=>{const [u,v]=baseline.at(p.t);return [p.u-u,p.v-v];});
    let du=0,dv=0;
    for(let i=0;i<q.length;i++){du+=q[i]*offsets[i][0];dv+=q[i]*offsets[i][1];}
    du/=q2;dv/=q2;
    return Math.sqrt(mean(offsets.map(([u,v],i)=>(u-du*q[i])**2+(v-dv*q[i])**2)));
  }

  function turns(run, cadence, noise) {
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
      const smooth=modelResidual(window,baseline,window.map(p=>(p.t-c.t)**2));
      if(smooth<.55*noise) continue;
      let best=Infinity,phase=c.t;
      // The impact often falls between two recorded frames. Search within
      // half a sample of the candidate, retaining actual source observations.
      for(const fraction of [0,-.25,.25,-.49,.49]) {
        const interval=fraction<0?c.t-run[i-1].t:run[i+1].t-c.t;
        const t=c.t+fraction*interval;
        const rms=modelResidual(window,baseline,window.map(p=>Math.abs(p.t-t)));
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
    return chosen.sort((a,b)=>a.i-b.i);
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
        const fit=geometry.fitFlight(cal,arm.map(o=>({...o,bounce:o===p})));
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
    const speedL=Math.hypot(l.du,l.dv),speedR=Math.hypot(r.du,r.dv);
    const cosine=(l.du*r.du+l.dv*r.dv)/(speedL*speedR);
    return cosine<-.40 && Math.min(speedL,speedR)*c.span>12*noise ? 'hit' : null;
  }

  function analyze(points,cal,options={}) {
    const source=(points||[]).filter(p=>[p?.t,p?.u,p?.v].every(Number.isFinite)).slice().sort((a,b)=>a.t-b.t);
    const unique=[];
    for(const p of source) {
      if(unique.length && p.t===unique.at(-1).t) {
        if(protectedPoint(p)) unique[unique.length-1]=p;
      } else unique.push(p);
    }
    const steps=unique.slice(1).map((p,i)=>p.t-unique[i].t).filter(dt=>dt<=.14);
    const cadence=median(steps)||1/30;
    const noise=Math.max(.70,(options.width||cal?.plane?.size||1280)*.00085);
    const maxGap=Math.min(.14,Math.max(.068,3.6*cadence));
    const groups=[],events=[],excluded=[];
    function addRun(run) {
      if(run.length<2) {
        if(run.length && (run[0].event==='bounce' || run[0].event==='hit')) events.push(run[0]);
        return;
      }
      const candidates=turns(run,cadence,noise), boundaries=new Set();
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
      const path=clean(run,noise,excluded);
      let start=0;
      for(let i=1;i<path.length;i++) if(discontinuity(path,i,noise) || path[i].t-path[i-1].t>maxGap) {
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
