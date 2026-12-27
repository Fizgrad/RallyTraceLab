// Shooting fit for a calibrated single camera. State and dynamics use SI throughout.
(function(root,factory) {
  if(typeof module==='object' && module.exports) module.exports=factory;
  else root.RubberVideoPhysicalFit=factory;
})(typeof window==='undefined'?globalThis:window,function(P,G) {
  'use strict';
  const {plus,minus,scale,dot,length}=P.vec;
  const radiansPerTurn=2*Math.PI, maxRps=120, maxSpeed=30;
  const {halfLength,halfWidth,height,net,netHalf}=P.TABLE;
  const netBounds=[[0,-netHalf,0],[0,netHalf,net]];
  const median=a=>a.length?a.slice().sort((x,y)=>x-y)[Math.floor(a.length/2)]:0;
  const xyz=(a,b)=>length(minus(a,b));
  const onTable=p=>Math.abs(p[0])<=halfLength+P.R && Math.abs(p[1])<=halfWidth+P.R;
  // The centre clears a rounded table edge at a height below R. Expanding
  // the rectangle by R in both axes incorrectly blocks those trajectories.
  function clearanceHeight(p) {
    const dx=Math.max(0,Math.abs(p[0])-halfLength),dy=Math.max(0,Math.abs(p[1])-halfWidth);
    const r2=P.R*P.R-dx*dx-dy*dy;
    return r2>0?Math.sqrt(r2):P.R-height;
  }
  const isBounce=o=>o.bounce || o.event==='bounce';
  const isContact=o=>isBounce(o) || o.event==='hit';
  const endpoints=(samples)=>[samples[0],samples[samples.length-1]];
  const bad=reason=>({ok:false,reason});
  const huber=x=>x<=2?.5*x*x:2*x-2;
  const robust=x=>2*Math.log1p(x*x/4);  // bounded influence for isolated bad detections


  // First-order sensitivity of an independent scale anchor to the fitted
  // rotation, translation and log focal length. The viewing ray varies with
  // focal length. A table point must also remain on the contact plane.
  function cameraNoise(camera,p,contact) {
    const cov=camera.poseCovariance;
    if(!cov) return null;
    const {axes,translation}=camera;
    const q=translation.map((t,i)=>t+dot(axes.map(axis=>axis[i]),p));
    const [x,y,z]=minus(q,translation),relative=minus(p,camera.center);
    const changes=[[0,z,-y],[-z,0,x],[y,-x,0],[-1,0,0],[0,-1,0],[0,0,-1]];
    if(cov.length===7) {
      // At fixed outline area, differentiate f (|q|²-R²)^.25 / (Z²-R²)^.75.
      const r2=dot(q,q),z2=q[2]*q[2],r=1/(r2-P.R*P.R);
      const dz=contact?0:(1-.5*(r2-z2)*r)/(1.5*z2/(z2-P.R*P.R)-.5*r2*r);
      changes.push([q[0]*(dz-1),q[1]*(dz-1),q[2]*dz]);
    }
    const world=changes.map(change=>{
      const dp=axes.map(axis=>dot(axis,change));
      return contact?minus(dp,scale(relative,dp[2]/relative[2])):dp;
    });
    const variance=cov.reduce((s,col,i)=>s+col.reduce((v,a,j)=>v+a*dot(world[i],world[j]),0),0);
    return Math.sqrt(Math.max(0,variance));
  }

  function observations(cal,group) {
    if(!Array.isArray(group) || group.some((o,i)=>!o || ![o.t,o.u,o.v].every(Number.isFinite) ||
       (i>0 && o.t<=group[i-1].t))) return null;
    const filtered=group.filter(o=>!o.excluded && (!o.duplicateExposure || o.manual || o.eventOverride));
    if(filtered.length<2 || filtered.slice(1,-1).some(isContact) ||
       filtered.some((o,i)=>i && o.t-filtered[i-1].t>.15) ||
       filtered.at(-1).t-filtered[0].t>5) return null;
    const baseline=Math.max(1.25,cal.plane.size*.0014,cal.camera.rmsPx);
    const ranked=filtered.some(o=>o.manual || Number.isFinite(o.confidence) || o.appearance>0);
    return filtered.map(o=>{
      const size=G.sizePosition(cal,o);
      const corroborated=o.confidence>=.75 && o.appearance>=22;
      const trusted=!!(o.manual || size.ok || corroborated || !ranked);
      const sigma=baseline*(o.manual ? .65 : trusted ? 1 : o.confidence>=.75 ? 1.65 : 2.7);
      const surface=isBounce(o)?G.atHeight(cal,[o.u,o.v],P.R):null;
      return {o,t:o.t,size,trusted,sigma,contact:surface&&onTable(surface)?surface:null};
    });
  }

  // Positions used here only initialize the nonlinear fit and shared contact depth.
  // No interpolated or per-ray position is emitted as a point on a fitted flight.
  function prepare(cal,rows) {
    const paths=rows.map(r=>r?.map(x=>x.o) || []);
    const initial=paths.map(path=>G.estimateFlight(cal,path));
    const aligned=G.alignFlightEstimates(cal,paths,[],initial.filter(r=>r.ok));
    const byTime=new Map(aligned.map(r=>[r.samples[0].t,r]));
    return rows.map((obs,i)=>{
      if(!obs) return null;
      const guess=byTime.get(obs[0].t);
      if(!guess?.ok) return null;
      const [a,b]=endpoints(obs),[p0,p1]=endpoints(guess.samples).map(s=>s.p);
      const shared=(point,other)=>point && other && point.t===other.t && point.o.u===other.o.u && point.o.v===other.o.v;
      const prev=rows[i-1]?.at(-1),next=rows[i+1]?.[0];
      return {obs,guess,start:a.contact || (shared(a,prev)?p0:null),end:b.contact || (shared(b,next)?p1:null)};
    });
  }

  function solveSegment(cal,segment,preview=false,depthOffset=0) {
    const {guess,start,end}=segment, camera=cal.camera;
    const integrate=(s,times)=>G.simulate(s,times,maxSpeed*1.25,cal.environment?.air);
    const tStart=segment.startTime ?? segment.obs[0].t,tEnd=segment.endTime ?? segment.obs.at(-1).t;
    const obs=segment.obs.filter(d=>d.t>=tStart-1e-9 && d.t<=tEnd+1e-9);
    const n=obs.length,duration=tEnd-tStart;
    if(n<2 || duration<=0) return bad('short-track');
    const backward=!start && !!end, sign=backward?-1:1;
    const data=backward?obs.slice().reverse():obs;
    const fixed=backward?end:start, target=start && end?end:null;
    const times=data.map(d=>d.t),t0=backward?tEnd:tStart,delta=sign*duration;
    const cameraRows=[0,1,2].map(k=>camera.axes.map(axis=>axis[k]));
    const [a,b]=endpoints(guess.samples).map(s=>{
      if(!depthOffset) return s.p;
      // Change optical depth along each observed ray, preserving its pixel.
      const relative=minus(s.p,camera.center);
      return plus(s.p,scale(relative,depthOffset/dot(cameraRows[2],relative)));
    });
    const opt=data.filter(d=>d.size.ok), trusted=data.filter(d=>d.trusted);
    const contactCount=segment.obs.filter(d=>d.contact).length;
    const unanchored=!opt.length && !contactCount && !fixed;
    // The existing camera/zero-spin fit supplies a scale seed for long clips with
    // no diameter. The weak table-depth prior is used only if this seed fails.
    const strict=unanchored&&!depthOffset?G.fitFlight(cal,obs.map(d=>({...d.o,bounce:false}))):null;
    const assumedDepth=unanchored&&!strict?.ok;
    const initial=backward?b:a,terminal=backward?a:b;
    const travel=minus(b,a);
    if(Math.hypot(travel[0],travel[1])<.005 && !opt.length && !fixed) return bad('weak-depth');
    const flat=Math.hypot(travel[0],travel[1]);
    const direction=flat>1e-5?[travel[0]/flat,travel[1]/flat,0]:[1,0,0];
    const spinVector=(top,side)=>[-direction[1]*top*radiansPerTurn,direction[0]*top*radiansPerTurn,side*radiansPerTurn];
    const pSeed=fixed || strict?.samples?.[0]?.p || initial;
    const vSeed=strict?.samples?.[0]?.v || [
      (terminal[0]-pSeed[0])/delta,(terminal[1]-pSeed[1])/delta,(terminal[2]-pSeed[2])/delta+.5*P.G*delta];
    const dim=fixed?3:6;
    const foreground=trusted.length>0?Math.min(1,trusted.length/Math.max(1,n-trusted.length)):1;
    const xyWeight=d=>d.trusted?1:foreground;
    function seed(p,v) {return fixed?scale(v,delta):[...p,...scale(v,delta)];}
    const gravitySeed=seed(pSeed,vSeed);
    function state(params,w) {
      return {p:fixed || params.slice(0,3),v:scale(params.slice(-3),1/delta),w,t:t0};
    }
    // Solve for small initial-position and velocity corrections by linearizing
    // the camera, then re-integrate the full nonlinear flight after every update.
    function evaluate(params,w,linear=false,warm=false,derivatives=null) {
      const s0=state(params,w);
      if(!s0.p.every(Number.isFinite)||!s0.v.every(Number.isFinite)||length(s0.v)>maxSpeed*1.25) return null;
      const states=integrate(s0,times), residuals=[],rows=[],weights=[],errors=[],sizeErrors=[],sizeRows=[];
      if(!states) return null;
      let cost=0, trustedCost=0,physicalPenalty=0;
      function row(axis,i,err,weight) {
        if(!linear) return;
        if(derivatives) rows.push(derivatives.map(path=>dot(axis,path[i])));
        else {
          const jv=scale(axis,(times[i]-t0)/delta);
          rows.push(fixed?jv:[...axis,...jv]);
        }
        residuals.push(err);weights.push(weight);
      }
      for(let i=0;i<n;i++) {
        const d=data[i],p=states[i].p,v=states[i].v;
        if(!p.every(Number.isFinite)||length(v)>maxSpeed*1.25) return null;
        const relative=minus(p,camera.center), depth=dot(cameraRows[2],relative);
        if(depth<.10 || !G.withinCourtRange(p)) return null;
        const u=dot(cameraRows[0],relative)/depth, vv=dot(cameraRows[1],relative)/depth;
        const dx=(camera.cx+camera.focalPx*u-d.o.u)/d.sigma,dy=(camera.cy+camera.focalPx*vv-d.o.v)/d.sigma;
        const err=Math.hypot(dx,dy),weight=xyWeight(d),loss=(warm?huber:robust)(err);
        cost+=weight*loss; if(d.trusted) trustedCost+=loss;
        errors.push(err*d.sigma);
        if(linear) {
          const sw=warm?Math.min(1,2/(err||1)):1/(1+.25*err*err),factor=camera.focalPx/(depth*d.sigma);
          row(scale(minus(cameraRows[0],scale(cameraRows[2],u)),factor),i,dx,weight*sw);
          row(scale(minus(cameraRows[1],scale(cameraRows[2],vv)),factor),i,dy,weight*sw);
        }
        if(d.size.ok) {
          // Standardize in the measured domain. Converting diameter noise to a
          // symmetric range error systematically overweights large silhouettes.
          const den=depth*depth-P.R*P.R,radial=dot(relative,relative)-P.R*P.R;
          const diameter=2*camera.focalPx*P.R*(radial/den)**.25/Math.sqrt(den);
          const sigma=d.size.diameterSigmaPx,e=(diameter-d.size.diameterPx)/sigma;
          const sw=warm?Math.min(1,2/(Math.abs(e)||1)):1/(1+.25*e*e);
          cost+=(warm?huber:robust)(Math.abs(e));sizeErrors.push(e);
          if(linear) {
            sizeRows.push({index:rows.length,sigma});
            row(scale(minus(scale(relative,1/radial),scale(cameraRows[2],3*depth/den)),diameter/(2*sigma)),i,e,sw);
          }
        }
        const hidden=G.tableOcclusion(cal,p);
        if(hidden) {
          const e=hidden.depth/.008;
          physicalPenalty+=e*e;
          row(scale(hidden.axis,125),i,e,2);
        }
        const floor=clearanceHeight(p);
        if(p[2]<floor-.0005) {
          const e=(p[2]-floor)/.008;
          physicalPenalty+=e*e;
          const overflow=(x,half)=>Math.sign(x)*Math.max(0,Math.abs(x)-half);
          row(floor>0?[125*overflow(p[0],halfLength)/floor,125*overflow(p[1],halfWidth)/floor,125]:[0,0,125],i,e,2);
        }
      }
      if(assumedDepth) {
        const sigma=Math.abs(depthOffset) || Math.max(.20,.20*length(minus(pSeed,camera.center)));
        const e=dot(cameraRows[2],minus(states[0].p,pSeed))/sigma;
        cost+=e*e*.5;row(scale(cameraRows[2],1/sigma),0,e,1);
      }
      return {params,states,errors,sizeErrors,cost:cost+physicalPenalty,trustedCost,residuals,rows,weights,sizeRows};
    }

    // Differentiate the integrated positions for the final solve. The cheap
    // constant-velocity Jacobian above is used only to search the coarse grid.
    function linearize(candidate,withSpin) {
      const {result,axisRadS,topRps,sideRps}=candidate;
      const {params,states}=result,derivatives=[];
      for(let j=0;j<dim+(withSpin?2:0);j++) {
        const dp=params.slice(),eps=j<dim?1e-5:.01;
        if(j<dim) dp[j]+=eps;
        const w=j<dim?axisRadS:spinVector(topRps+(j===dim?eps:0),sideRps+(j===dim?0:eps));
        const shifted=integrate(state(dp,w),times);
        if(!shifted) return null;
        derivatives.push(shifted.map((s,i)=>scale(minus(s.p,states[i].p),1/eps)));
      }
      const {rows,residuals,weights,sizeRows}=evaluate(params,axisRadS,true,false,derivatives);
      return {...G.normalEquations(rows,scale(residuals,-1),weights),derivatives,rows,weights,sizeRows};
    }

    // Both shared endpoints are fixed by the same camera record. Shoot with
    // velocity as the unknown so mid-flight positions are never post-warped.
    function closeEndpoint(params,w) {
      let v=state(params,w).v;
      for(let i=0;i<15;i++) {
        const s0={p:fixed,v,w,t:t0};
        const arrival=integrate(s0,[t0+delta]);
        if(!arrival) return null;
        const diff=minus(target,arrival[0].p);
        if(length(diff)<2e-8) return seed(fixed,v);
        if(!diff.every(Number.isFinite) || length(v)>maxSpeed*1.25) return null;
        v=plus(v,scale(diff,1/delta));
      }
      return null;
    }
    function optimize(starting,w) {
      if(target) {
        const p=closeEndpoint(starting,w);
        return p?evaluate(p,w):null;
      }
      let params=starting,best=null;
      for(let k=0;k<12;k++) {
        const warm=k<2;
        const curr=evaluate(params,w,true,warm);
        if(!curr) return best;
        if(!warm && (!best||curr.cost<best.cost)) best=curr;
        const {matrix,rhs}=G.normalEquations(curr.rows,scale(curr.residuals,-1),curr.weights);
        for(let j=0;j<dim;j++) matrix[j][j]+=1e-7*(matrix[j][j]+1);
        const step=G.solve(matrix,rhs);
        if(!step||length(step)<2e-6) {if(!warm) break;continue;}
        let updated=false;
        for(let h=1;h>=.03125;h/=2) {
          const trial=plus(params,scale(step,h)),next=evaluate(trial,w,false,warm);
          if(next && next.cost<curr.cost-1e-8) {params=trial;updated=true;break;}
        }
        if(!updated&&!warm) break;
      }
      const final=evaluate(params,w);
      return !best || (final && final.cost<best.cost)?final:best;
    }
    const runList=[],evaluated=new Set();
    function trySpin(top,side,starting,refined=false) {
      const key=top+','+side;
      if(evaluated.has(key)||Math.hypot(top,side)>maxRps+.01) return;
      evaluated.add(key);
      const w=spinVector(top,side),result=refined?evaluate(starting,w):optimize(starting,w);
      if(!result) return;
      // A flight may pass behind the table between exposures. A consistent
      // observed centre must leave at least part of the ball visible.
      if(result.states.some((s,i)=>result.errors[i]<=3*data[i].sigma &&
          (G.tableOcclusion(cal,s.p)?.depth||0)>.001)) return;
      // Check the entire simulated flight, including between sparse image points.
      const count=Math.ceil(duration*90);
      const dense=integrate(state(result.params,w),Array.from({length:count+1},(_,i)=>t0+delta*i/count));
      if(!dense) return;
      let feasible=true;
      for(let i=0;i<dense.length;i++) {
        const s=dense[i],p=s.p;
        const zMin=clearanceHeight(p);
        if(length(s.v)>maxSpeed || p[2]<zMin-.001) {feasible=false;break;}
        // Above R minus the same 1 mm integration/fit tolerance used for
        // samples, no point of a straight chord can penetrate the rim further.
        if(i && Math.min(p[2],dense[i-1].p[2])<P.R-.001) {
          // Reuse the forward model's swept sphere to catch a thin rim that
          // falls entirely between samples. Endpoint contacts are permitted.
          const hit=P.sweepBox(dense[i-1].p,p,P.tableBox);
          if(hit && hit.fraction<1-1e-5) {feasible=false;break;}
        }
        const netDistance=Math.hypot(p[0],Math.max(0,Math.abs(p[1])-netHalf),Math.max(0,-p[2],p[2]-net));
        if(netDistance<P.R-1e-7 || (i && P.sweepBox(dense[i-1].p,p,netBounds))) {feasible=false;break;}
      }
      if(!feasible) return;
      if(backward) dense.reverse();
      const good=result.errors.map((e,i)=>e<=3*data[i].sigma);
      const trustedErrors=result.errors.filter((_,i)=>data[i].trusted);
      const rms=xs=>xs.length?Math.sqrt(xs.reduce((s,x)=>s+x*x,0)/xs.length):null;
      runList.push({topRps:top,sideRps:side,axisRadS:w,cost:result.cost,trustedCost:result.trustedCost,
        trustedRmsPx:rms(trustedErrors),rmsPx:rms(result.errors),inliers:good.filter(Boolean).length,
        goodTrusted:good.filter((ok,i)=>ok&&data[i].trusted).length,
        sizeInliers:result.sizeErrors.filter(x=>Math.abs(x)<=3).length,initial:dense[0],
        result,samples:dense});
    }
    trySpin(0,0,gravitySeed);
    const initialParams=runList[0]?.result.params || gravitySeed;
    for(const mag of (preview?[35,75]:[30,75,120])) for(let i=0;i<8;i+=preview?2:1) {
      const phi=i*Math.PI/4;
      const component=x=>Math.abs(x)<1e-5?0:Math.round(x*1e6)/1e6;
      trySpin(component(mag*Math.cos(phi)),component(mag*Math.sin(phi)),initialParams);
    }
    const byCost=(a,b)=>a.cost-b.cost || Math.hypot(a.topRps,a.sideRps)-Math.hypot(b.topRps,b.sideRps);
    // Screen physical flights on the reliable centres FIRST. The allowed
    // increase is 1/4 robust-loss unit per trusted exposure (at least 1.5 units
    // for small sets); these are standardized loss units, not pixel distances.
    function trustedLimit() {
      return Math.min(...runList.map(c=>c.trustedCost))+Math.max(1.5,.25*trusted.length);
    }
    for(const step of (preview?[]:[12,4])) {
      const limit=trustedLimit();
      const best=runList.filter(c=>c.trustedCost<=limit).sort(byCost)[0];
      if(!best) break;
      for(const [dt,ds] of [[0,1],[0,-1],[1,0],[-1,0],[1,1],[-1,-1],[-1,1],[1,-1]])
        trySpin(best.topRps+dt*step,best.sideRps+ds*step,best.result.params);
    }
    if(!runList.length) return {ok:false,reason:'no-physical-flight',assumedDepth};
    // Use a damped joint step in launch state and spin to resolve the spaces
    // between grid points. Each trial must still pass the full collision tests.
    if(!preview && !target) {
      for(let it=0;it<5;it++) {
        const limit=trustedLimit(),best=runList.filter(c=>c.trustedCost<=limit).sort(byCost)[0];
        const system=linearize(best,true);
        if(!system) break;
        const {matrix,rhs}=system;
        for(let j=0;j<matrix.length;j++) matrix[j][j]+=1e-6*matrix[j][j]+(j<dim?1e-8:1e-5);
        const step=G.solve(matrix,rhs);
        if(!step || length(step)<1e-4) break;
        let improved=false;
        for(let h=Math.min(1,20/length(step.slice(dim)));h>=.005;h/=2) {
          const params=plus(best.result.params,scale(step.slice(0,dim),h));
          const count=runList.length;
          trySpin(best.topRps+step[dim]*h,best.sideRps+step[dim+1]*h,params,true);
          if(runList.length>count && runList.at(-1).trustedCost<=limit && runList.at(-1).cost<best.cost-1e-6) {
            improved=true;break;
          }
        }
        if(!improved) break;
      }
    }
    const trustedCostLimit=trustedLimit();
    for(const row of runList) row.trustedEligible=row.trustedCost<=trustedCostLimit;
    const byPriority=(a,b)=>Number(b.trustedEligible)-Number(a.trustedEligible) || byCost(a,b);
    runList.sort(byPriority);
    if(preview) return {ok:true,cost:runList[0].cost,options:runList.filter(row=>row.trustedEligible)};
    function describe(best,boundaryCosts,compatible=()=>true) {
      const r=best.result;
      // Profile across refitted initial states, not spins at a fixed launch. This
      // is an ambiguity diagnostic on the searched grid, not a confidence interval.
      const profile=runList.map((row,i)=>row.cost+boundaryCosts[i]);
      const minimum=profile[runList.indexOf(best)];
      const equivalents=runList.filter((row,i)=>row.trustedEligible && profile[i]<=minimum+3);
      const spread=Math.max(...equivalents.map(row=>Math.hypot(row.topRps-best.topRps,row.sideRps-best.sideRps)));
      const noSpin=runList.find(row=>!row.topRps&&!row.sideRps);
      const sizeCount=opt.length;
      // A conflicting hand-edited endpoint must stay in the fit and prevent
      // publishing speed, even when most of the other exposures agree.
      const editedEndsAgree=[0,n-1].every(i=>!(data[i].o.manual || data[i].o.eventOverride) ||
        r.errors[i]<=3*data[i].sigma);
      const useful=editedEndsAgree && best.inliers>=Math.max(4,Math.ceil(.73*n)) && best.goodTrusted>=.72*trusted.length &&
        (sizeCount<3 || best.sizeInliers>=.65*sizeCount) && median(r.errors)<=2*baselineSigma();
      function baselineSigma(){return median(data.map(d=>d.sigma));}
      const identifiable=!!(useful && duration>=.16 && n>=8 && !assumedDepth && spread<25 &&
        noSpin && profile[runList.indexOf(noSpin)]>minimum+6 && Math.hypot(best.topRps,best.sideRps)<maxRps-5);
      const effectiveRange=equivalents.map(row=>[row.topRps,row.sideRps]);
      const summaries=runList.map(({result,samples,...summary},i)=>({...summary,
        flightCost:summary.cost,boundaryCost:boundaryCosts[i],cost:profile[i],
        equivalent:summary.trustedEligible && profile[i]<=minimum+3,
        compatible:compatible(i)
      })).sort(byPriority);
      const selected=summaries.find(c=>c.topRps===best.topRps && c.sideRps===best.sideRps);
      const observedErrors=trusted.length?r.errors.filter((_,i)=>data[i].trusted):r.errors;
      if(median(observedErrors)>Math.max(cal.plane.size*.018,8*baselineSigma())) return bad('poor-fit');
      const zeroInit=noSpin?.initial;
      // Conditional position noise, and the separate influence of a common
      // half-pixel diameter error (which does not average away with more frames).
      function positionUncertainty() {
        if(target) return {positionSigma:null,halfPixelShiftM:0};
        const system=linearize(best,false);
        if(!system) return {};
        const {matrix,rows,weights,sizeRows,derivatives}=system;
        const cov=matrix.map((_,i)=>G.solve(matrix,Array.from({length:dim},(_,k)=>Number(k===i))));
        if(cov.some(c=>!c)) return {};
        const force=Array(dim).fill(0);
        for(const {index,sigma} of sizeRows)
          rows[index].forEach((a,j)=>force[j]+=.5*a*weights[index]/sigma);
        const inner=(x,y)=>x.reduce((s,a,j)=>s+a*y[j],0);
        const shift=cov.map(c=>inner(c,force));
        let variance=0,halfPixelShiftM=0;
        for(let i=0;i<n;i++) {
          const jac=[0,1,2].map(k=>derivatives.map(path=>path[i][k]));
          const local=jac.reduce((s,j)=>s+inner(j,cov.map(c=>inner(c,j))),0);
          variance=Math.max(variance,local);
          halfPixelShiftM=Math.max(halfPixelShiftM,length(jac.map(j=>inner(j,shift))));
        }
        return {positionSigma:Math.sqrt(variance)*Math.max(1,median(r.errors)/baselineSigma()),halfPixelShiftM};
      }
      const {positionSigma=null,halfPixelShiftM=null}=positionUncertainty();
      let positionSpreadM=0,speedSpreadMps=0;
      for(const row of equivalents) for(const [i,s] of row.samples.entries()) {
        positionSpreadM=Math.max(positionSpreadM,xyz(s.p,best.samples[i].p));
        speedSpreadMps=Math.max(speedSpreadMps,Math.abs(length(s.v)-length(best.samples[i].v)));
      }
      // A shallow ray through the observed contact amplifies marking error.
      // Evaluate ±1 reading sigma on the table plane, including fixed-end fits.
      let contactShiftM=0;
      for(const d of segment.obs.filter(d=>d.contact)) for(const [x,y] of [[1,0],[-1,0],[0,1],[0,-1]]) {
        const other=G.atHeight(cal,[d.o.u+x*d.sigma,d.o.v+y*d.sigma],P.R);
        contactShiftM=Math.max(contactShiftM,other?xyz(other,d.contact):Infinity);
      }
      const timingShiftM=Math.max(segment.startTiming?.shiftM || 0,segment.endTiming?.shiftM || 0);
      const anchors=segment.obs.filter(d=>d.contact || d.size.ok);
      const cameraSigmaM=camera.poseCovariance && anchors.length?Math.max(...anchors.map(d=>
        cameraNoise(camera,d.contact || d.size.p,!!d.contact))):null;
      const uncertainty={positionSpreadM,speedSpreadMps,halfPixelShiftM,contactShiftM,timingShiftM,cameraSigmaM};
      // Shared non-contact range is estimated jointly; a flat range profile is
      // visible even when both endpoints make a local covariance undefined.
      const junctionDepthProfiles=[segment.startDepthProfile,segment.endDepthProfile].filter(Boolean);
      const uncertainJunction=junctionDepthProfiles.some(p=>p.gridMaxM-p.gridMinM>.6);
      const qualityIssues=[];
      if(!useful || n<4 || duration<.045) qualityIssues.push('weak-observations');
      // A gravity-only fit can seed a preview. Its curvature is not a second
      // independent measurement of scale when spin is unknown.
      if(assumedDepth || (!contactCount && best.sizeInliers<2)) qualityIssues.push('no-scale');
      if(uncertainJunction || (!target && !(positionSigma!=null && positionSigma<.30)) ||
         Math.max(contactShiftM,timingShiftM,halfPixelShiftM)>=.30 ||
         Math.hypot(cameraSigmaM,positionSigma)>=.30) qualityIssues.push('unstable-depth');
      const speed=median(best.samples.map(s=>length(s.v)));
      if(positionSpreadM>=.30 || speedSpreadMps>Math.max(1,.35*speed)) qualityIssues.push('ambiguous-motion');
      const accepted=qualityIssues.length===0;
      return {ok:true,accepted:!!accepted,model:'gravity-drag-magnus',samples:best.samples,
        rmsPx:best.rmsPx,trustedRmsPx:best.trustedRmsPx,trustedCount:trusted.length,
        inliers:best.inliers,total:n,duration,depthSource:guess.depthSource,assumedDepth,depthOffset,junctionDepthProfiles,
        inferredContacts:guess.inferredContacts,contactAnchors:contactCount,opticalAnchors:sizeCount,positionSigma,
        uncertainty,qualityIssues,
        spinSearch:{best:selected,candidates:summaries,equivalentCount:equivalents.length,identifiable:accepted && identifiable,
          trustedCostLimit,trustedEligibleCount:runList.filter(c=>c.trustedEligible).length,
          referenceDirection:direction,referenceTime:t0,maxRps,searchedCount:evaluated.size,effectiveRange,zeroInitial:zeroInit||null}};
    }
    return {ok:true,runList,describe};
  }

  // With no size or contact, a telephoto view from behind the table can
  // place the entire depth seed inside the net. If every trial failed,
  // retry at the centres of the near and far halves of the depth interval
  // spanned by the tabletop. Both solutions remain provisional. Each must
  // pass the original swept-sphere checks and agree with the observations.
  function solveFlight(cal,segment) {
    if(!segment) return bad('short-track');
    const result=solveSegment(cal,segment);
    if(!result.assumedDepth || segment.obs.length<4) return result;
    const [x,y]=cal.camera.axes;
    const step=.5*(halfLength*Math.abs(x[2])+halfWidth*Math.abs(y[2]));
    if(step<P.R || cal.camera.translation[2]<=step+.10) return result;
    const retries=[-step,step].map(d=>solveSegment(cal,segment,false,d))
      .filter(s=>s.ok && s.runList[0].inliers>=.8*segment.obs.length);
    return retries.sort((a,b)=>a.runList[0].cost-b.runList[0].cost)[0] || result;
  }

  function sharedPoint(a,b) {
    if(!a?.end || !b?.start) return null;
    const l=a.obs.at(-1),r=b.obs[0];
    return l.t===r.t && l.o.u===r.o.u && l.o.v===r.o.v?l:null;
  }

  // A clip can end just after a return, before enough frames are available
  // to classify the hit. A robust loss limits the influence of that tail on
  // the fit, but extrapolating the previous flight through it is still wrong.
  // Test both time directions, only at a free end opposite a measured bounce.
  function limitUnsupportedEnds(cal,segments) {
    for(const segment of segments) {
      if(!segment || !!segment.start===!!segment.end) continue;
      const backward=!!segment.end;
      const data=backward?segment.obs.slice().reverse():segment.obs;
      if(!data[0].contact || data.length<8) continue;
      const optional=d=>!d.o.manual && !d.o.eventOverride && !isContact(d.o) && !d.size.ok;
      if(!optional(data.at(-1))) continue;
      // Smooth acceleration or an imperfect spin grid can cause residual
      // drift. Require a separate jump in the measured image velocity.
      const earliest=Math.ceil(.75*data.length);
      function abrupt(i) {
        const [a,b,c]=data.slice(i-2,i+1).map(d=>d.o);
        const k=(c.t-b.t)/(b.t-a.t);
        return Math.hypot(c.u-b.u-k*(b.u-a.u),c.v-b.v-k*(b.v-a.v))>4*data[i].sigma;
      }
      if(!data.some((_,i)=>i>=earliest && abrupt(i))) continue;
      const preview=solveSegment(cal,segment,true);
      if(!preview.ok) continue;
      const best=preview.options[0];
      // Only drop consecutive automatic centres rejected by every plausible
      // spin. Leave the raw measurements intact for inspection and editing.
      const near=preview.options.filter(row=>row.cost<=best.cost+3);
      const unsupported=i=>optional(data[i]) &&
        near.every(row=>row.result.errors[i]>3*data[i].sigma);
      let n=data.length;
      while(n>earliest && unsupported(n-1)) n--;
      if(n===data.length || !abrupt(n) ||
        Math.abs(data[n-1].t-data[0].t)<.045 ||
        best.result.errors.slice(0,n).some((e,i)=>e>3*data[i].sigma)) continue;
      const obs=data.slice(0,n);
      if(backward) obs.reverse();
      const guess=G.estimateFlight(cal,obs.map(d=>d.o));
      if(guess.ok) Object.assign(segment,{obs,guess});
    }
  }

  // Search within the actual exposure midpoints, including irregular cadence.
  // Refit BOTH arms and their shared impact location for each trial. Only the
  // automatic timestamp may move. A sampled centre belongs to just one arm
  // after a sub-frame shift, never to a fictitious frame at the new instant.
  function refineBounceTimes(cal,segments) {
    for(let i=1;i<segments.length;i++) {
      const a=segments[i-1],b=segments[i],mark=sharedPoint(a,b);
      if(!mark?.contact || !mark.o.inferred || mark.o.manual || mark.o.eventOverride ||
         a.obs.length<4 || b.obs.length<4) continue;
      const prev=a.obs.at(-2),next=b.obs[1],profile=[],seen=new Set();
      let best=null;
      function trial(fraction,dx=0,dy=0) {
        const key=[fraction,dx,dy].join('/');
        if(Math.abs(fraction)>.5 || seen.has(key)) return;
        seen.add(key);
        const dt=fraction*(fraction>0?next.t-mark.t:mark.t-prev.t),t=mark.t+dt;
        const side=dt>=0?prev:next,k=dt/(mark.t-side.t);
        const uv=[mark.o.u+k*(mark.o.u-side.o.u)+dx,mark.o.v+k*(mark.o.v-side.o.v)+dy];
        const p=G.atHeight(cal,uv,P.R);
        if(!p || !onTable(p)) return;
        const left=solveSegment(cal,{...a,end:p,endTime:t},true);
        if(!left.ok) return;
        const right=solveSegment(cal,{...b,start:p,startTime:t},true);
        if(!right.ok) return;
        let cost=Infinity;
        for(const incoming of left.options) {
          const before=incoming.samples.at(-1);
          if(before.v[2]>=-.02) continue;
          const rebound=P.tableRebound(before,[0,0,1],cal.environment || P.defaults);
          for(const outgoing of right.options) {
            if(outgoing.initial.v[2]<=0) continue;
            const dv=minus(outgoing.initial.v,rebound.v);
            const normal=dv[2]/(.12+.12*Math.abs(before.v[2]));
            const lateral=Math.hypot(dv[0],dv[1])/(.5+.25*Math.abs(before.v[2]));
            cost=Math.min(cost,incoming.cost+outgoing.cost+huber(Math.abs(normal))+.5*robust(lateral));
          }
        }
        if(!Number.isFinite(cost)) return;
        cost+=.5*(fraction*fraction+(dx*dx+dy*dy)/(mark.sigma*mark.sigma));
        const entry={p,t,cost,fraction,dx,dy};
        profile.push(entry);
        if(!best || cost<best.cost) best=entry;
      }
      for(const f of [0,-.25,.25,-.5,.5]) trial(f);
      if(!best) continue;
      for(const step of [.125,.0625,.03125,.015625]) {
        const {fraction,dx,dy}=best;
        trial(fraction-step,dx,dy);trial(fraction+step,dx,dy);
        if(step===.0625 || step===.015625) {
          const d=mark.sigma*(step===.0625?.5:.2);
          for(const [u,v] of [[d,0],[-d,0],[0,d],[0,-d]]) trial(best.fraction,dx+u,dy+v);
        }
      }
      a.end=b.start=best.p;a.endTime=b.startTime=best.t;
      const near=profile.filter(x=>x.cost<=best.cost+3);
      a.endTiming=b.startTiming={minT:Math.min(...near.map(x=>x.t)),maxT:Math.max(...near.map(x=>x.t)),
        shiftM:Math.max(...near.map(x=>xyz(best.p,x.p)))};
    }
  }

  // An unconfirmed turn changes velocity but does not measure range. Profile a
  // single depth on its image ray against the dynamics on BOTH sides. The table
  // contact/diameter data used for initialization are not hard knots here.
  function refineJunctions(cal,segments) {
    for(let i=1;i<segments.length;i++) {
      const a=segments[i-1],b=segments[i];
      if(!a?.end || !b?.start) continue;
      const l=a.obs.at(-1),r=b.obs[0], cam=cal.camera;
      if(l.t!==r.t || l.o.u!==r.o.u || l.o.v!==r.o.v || l.contact || r.contact) continue;
      const origin=cam.center,delta=minus(b.start,origin),ref=length(delta),axis=scale(delta,1/ref);
      let best=null;
      const seen=new Set(),profile=[];
      function trial(range) {
        if(!Number.isFinite(range) || range<.20 || seen.has(range.toFixed(5))) return;
        seen.add(range.toFixed(5));
        const p=plus(origin,scale(axis,range));
        if(!G.withinCourtRange(p) || p[2]<clearanceHeight(p)-.00001) return;
        const left=solveSegment(cal,{...a,end:p},true);
        if(!left.ok) return;
        const right=solveSegment(cal,{...b,start:p},true);
        if(!right.ok) return;
        const cost=left.cost+right.cost;
        profile.push({range,cost});
        if(!best || cost<best.cost) best={p,range,cost};
      }
      for(const frac of [1,.9,1.1,.78,1.24]) trial(ref*frac);
      // A low ray can skim the tabletop at its physical boundary.
      const tangent=G.atHeight(cal,[l.o.u,l.o.v],P.R);
      if(tangent && onTable(tangent)) trial(xyz(tangent,origin));
      if(l.size.ok) trial(l.size.range);
      for(const step of [.05,.022,.01]) {
        if(!best) break;
        const base=best.range;
        trial(base-ref*step);trial(base+ref*step);
      }
      if(best) {
        a.end=b.start=best.p;
        const alternatives=profile.filter(x=>x.cost<=best.cost+3).map(x=>x.range);
        a.endDepthProfile=b.startDepthProfile={observedT:l.t,rangeM:best.range,
          gridMinM:Math.min(...alternatives),gridMaxM:Math.max(...alternatives)};
      }
    }
  }

  return function fitPhysicalGroups(cal,groups) {
    if(!Array.isArray(groups)) return [];
    if(!cal?.camera) return groups.map(()=>bad('camera'));
    if(cal.environment) cal={...cal,environment:P.videoEnvironment(cal.environment)};
    const rows=groups.map(g=>observations(cal,g)),segments=prepare(cal,rows);
    limitUnsupportedEnds(cal,segments);
    refineBounceTimes(cal,segments);
    refineJunctions(cal,segments);
    const solved=segments.map(segment=>solveFlight(cal,segment));
    const choices=solved.map(s=>s.ok?s.runList:[]);
    const link=(i,j,k)=>{
      const before=choices[i-1][j].samples.at(-1),after=choices[i][k].initial;
      const reference=P.tableRebound(before,[0,0,1],cal.environment || P.defaults);
      const predicted=reference.v,vin=before.v[2],vout=after.v[2],ratio=vin<-.02?vout/-vin:null;
      const normalPlausible=ratio!=null && vout>0 && ratio>=.5 && ratio<=1.001;
      // Compare the velocity and spin impulses in world coordinates. The
      // vertical spin is unchanged by friction on a horizontal plane (no twist
      // in our table model). Longitudinal spin was not observed, so only compare
      // the transverse horizontal component when the headings agree closely.
      const vertical=(vout-predicted[2])/(.12+.12*Math.abs(vin));
      const tangentialVelocityError=Math.hypot(after.v[0]-predicted[0],after.v[1]-predicted[1]);
      const horizontal=tangentialVelocityError/(.5+.25*Math.abs(vin));
      const dw=minus(after.w,reference.w),sideSpinErrorRps=Math.abs(dw[2])/radiansPerTurn;
      const hi=Math.hypot(before.v[0],before.v[1]),ho=Math.hypot(after.v[0],after.v[1]);
      const aligned=hi>.5 && ho>.5 && (before.v[0]*after.v[0]+before.v[1]*after.v[1])/(hi*ho)>.98;
      const transverseSpinErrorRps=aligned
        ? Math.abs((before.v[0]*dw[1]-before.v[1]*dw[0])/hi)/radiansPerTurn : null;
      // These widths allow for grid spacing and uncertainty in the friction of
      // the filmed table. They are modelling tolerances, not sensor accuracy.
      const sidePenalty=huber(sideSpinErrorRps/12);
      const transversePenalty=transverseSpinErrorRps===null?0:.55*robust(transverseSpinErrorRps/14);
      const impulsePlausible=sideSpinErrorRps<=24 && horizontal<=3 &&
        (transverseSpinErrorRps===null || transverseSpinErrorRps<=36);
      const plausible=normalPlausible && impulsePlausible;
      const penalty=(normalPlausible?0:24)+(impulsePlausible?0:8)+huber(Math.abs(vertical))+.5*robust(horizontal)+sidePenalty+transversePenalty;
      return {normalRestitution:ratio,normalPlausible,impulsePlausible,plausible,
        tangentialVelocityError,sideSpinErrorRps,transverseSpinErrorRps,penalty};
    };
    const costs=[],parents=[],links=[];
    for(let i=0;i<choices.length;i++) {
      const shared=i?sharedPoint(segments[i-1],segments[i]):null;
      const coupled=!!shared?.contact && choices[i-1].length && choices[i].length;
      const v=[],indices=[];
      links[i]=coupled?choices[i-1].map((_,j)=>choices[i].map((_,k)=>link(i,j,k))):null;
      for(const [k,c] of choices[i].entries()) {
        if(!c.trustedEligible) {v.push(Infinity);indices.push(-1);continue;}
        let min=0,which=-1;
        if(coupled) {
          min=Infinity;
          for(let j=0;j<choices[i-1].length;j++) {
            const objective=costs[i-1][j]+links[i][j][k].penalty;
            if(objective<min) {min=objective;which=j;}
          }
        }
        v.push(c.cost+min);indices.push(which);
      }
      costs.push(v);parents.push(indices);
    }
    const picked=[];
    for(let i=solved.length-1;i>=0;i--) {
      if(!choices[i].length) continue;
      if(picked[i]==null) picked[i]=costs[i].indexOf(Math.min(...costs[i]));
      if(links[i]) picked[i-1]=parents[i][picked[i]];
    }
    // Min-marginals over the whole connected chain. A different spin can
    // require different neighbours. Holding those fixed understates ambiguity.
    const future=[];
    for(let i=solved.length-1;i>=0;i--) {
      future[i]=choices[i].map((_,j)=>!links[i+1]?0:Math.min(...choices[i+1].map((c,k)=>
        c.trustedEligible?links[i+1][j][k].penalty+c.cost+future[i+1][k]:Infinity)));
    }
    const fits=solved.map((s,i)=>{
      if(!s.ok) return s;
      const boundaryCosts=choices[i].map((c,j)=>{
        const past=links[i]?Math.min(...choices[i-1].map((_,k)=>costs[i-1][k]+links[i][k][j].penalty)):0;
        return past+future[i][j];
      });
      // Only transfer a single alternative into the receiving lab if it is
      // compatible with the ACTUAL neighbouring arcs retained in the snapshot.
      function compatible(j) {
        const incoming=links[i]?.[picked[i-1]]?.[j],outgoing=links[i+1]?.[j]?.[picked[i+1]];
        return (!incoming || incoming.plausible) && (!outgoing || outgoing.plausible);
      }
      return s.describe(choices[i][picked[i]],boundaryCosts,compatible);
    });
    for(let i=1;i<fits.length;i++) {
      if(!links[i] || !fits[i-1].ok || !fits[i].ok) continue;
      const mark=sharedPoint(segments[i-1],segments[i]), check=links[i][picked[i-1]][picked[i]];
      const contact=fits[i].samples[0],checked={observedT:mark.t,t:contact.t,p:contact.p,inferred:!!mark.o.inferred,
        ...check,timingProfile:segments[i].startTiming || null};
      fits[i-1].outgoingBounce=fits[i].incomingBounce=checked;
      if(!check.plausible) for(const fit of [fits[i-1],fits[i]]) {
        fit.accepted=false;fit.spinSearch.identifiable=false;fit.qualityIssues.push('bounce-impulse');
      }
    }
    // A change of image velocity can separate two flights without measuring
    // the distance at their junction. If those shared depths force an arc away
    // from the image, leave a gap at the unresolved junction and fit the
    // supported interior independently. Never detach a marked contact.
    for(const [i,segment] of segments.entries()) {
      if(!segment || segment.obs.length<8 || fits[i].accepted) continue;
      const obs=segment.obs,first=obs[0],last=obs.at(-1);
      if(first.contact || last.contact || first.o.event==='hit' || last.o.event==='hit') continue;
      const trimStart=!!segment.start,trimEnd=!!segment.end;
      if(!trimStart && !trimEnd) continue;
      if(trimStart && (first.o.manual || first.o.eventOverride || first.size.ok)) continue;
      if(trimEnd && (last.o.manual || last.o.eventOverride || last.size.ok)) continue;
      const sigma=median(obs.filter(d=>d.trusted).map(d=>d.sigma)) || median(obs.map(d=>d.sigma));
      const original=fits[i];
      const interior=obs.slice(trimStart?1:0,trimEnd?-1:undefined);
      const trusted=interior.filter(d=>d.trusted);
      if(original.ok) {
        const errors=(trusted.length?trusted:interior).map(d=>{
          const uv=G.project(cal,P.atTime(original.samples,d.t).p);
          return uv ? Math.hypot(uv[0]-d.o.u,uv[1]-d.o.v) : Infinity;
        });
        if(median(errors)<=3*sigma) continue;
      }
      // First retain all interior measurements. If weak samples extend across
      // another impulse, retry the interval bounded by corroborated centres.
      const windows=[interior];
      if(trusted.length>=Math.max(6,Math.ceil(interior.length/2)) &&
         (trusted[0]!==interior[0] || trusted.at(-1)!==interior.at(-1))) {
        windows.push(interior.slice(interior.indexOf(trusted[0]),interior.indexOf(trusted.at(-1))+1));
      }
      let result;
      for(const window of windows) {
        const guess=G.estimateFlight(cal,window.map(d=>d.o));
        if(!guess.ok) continue;
        const free=solveSegment(cal,{obs:window,guess});
        if(!free.ok) continue;
        const fit=free.describe(free.runList[0],free.runList.map(()=>0));
        if(fit.ok && fit.inliers>=.8*fit.total && (fit.trustedRmsPx ?? fit.rmsPx)<=2*sigma) {
          result=fit;break;
        }
      }
      if(!result) continue;
      result.accepted=false;
      result.spinSearch.identifiable=false;
      result.unresolvedJunction=true;
      result.qualityIssues.push('unresolved-junction');
      fits[i]=result;
    }
    return fits;
  };
});
