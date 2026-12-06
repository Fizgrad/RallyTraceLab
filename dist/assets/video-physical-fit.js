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
  const isBounce=o=>o.bounce || o.event==='bounce';
  const isContact=o=>isBounce(o) || o.event==='hit';
  const endpoints=(samples)=>[samples[0],samples[samples.length-1]];
  const bad=reason=>({ok:false,reason});
  const huber=x=>x<=2?.5*x*x:2*x-2;
  const robust=x=>2*Math.log1p(x*x/4);  // bounded influence for isolated bad detections

  function integrate(start,times) {
    return G.simulate(start,times,maxSpeed*1.25);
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

  function solveSegment(cal,segment,preview=false) {
    const {guess,start,end}=segment, camera=cal.camera;
    const tStart=segment.startTime ?? segment.obs[0].t,tEnd=segment.endTime ?? segment.obs.at(-1).t;
    const obs=segment.obs.filter(d=>d.t>=tStart-1e-9 && d.t<=tEnd+1e-9);
    const n=obs.length,duration=tEnd-tStart;
    if(n<2 || duration<=0) return bad('short-track');
    const backward=!start && !!end, sign=backward?-1:1;
    const data=backward?obs.slice().reverse():obs;
    const fixed=backward?end:start, target=start && end?end:null;
    const times=data.map(d=>d.t),t0=backward?tEnd:tStart,delta=sign*duration;
    const [a,b]=endpoints(guess.samples).map(s=>s.p);
    const opt=data.filter(d=>d.size.ok), trusted=data.filter(d=>d.trusted);
    const contactCount=segment.obs.filter(d=>d.contact).length;
    const unanchored=!opt.length && !contactCount && !fixed;
    // The existing camera/zero-spin fit supplies a scale seed for long clips with
    // no diameter. The weak table-depth prior is used only if this seed fails.
    const strict=unanchored?G.fitFlight(cal,obs.map(d=>({...d.o,bounce:false}))):null;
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
    const cameraRows=[0,1,2].map(k=>camera.axes.map(axis=>axis[k]));
    // Solve for small initial-position and velocity corrections by linearizing
    // the camera, then re-integrate the full nonlinear flight after every update.
    function evaluate(params,w,linear=false,warm=false) {
      const s0=state(params,w);
      if(!s0.p.every(Number.isFinite)||!s0.v.every(Number.isFinite)||length(s0.v)>maxSpeed*1.25) return null;
      const states=integrate(s0,times), residuals=[],rows=[],weights=[],errors=[],sizeErrors=[];
      if(!states) return null;
      let cost=0, trustedCost=0,physicalPenalty=0;
      function row(axis,i,err,weight) {
        if(!linear) return;
        const tau=(times[i]-t0)/delta;
        const jv=scale(axis,tau);
        rows.push(fixed?jv:[...axis,...jv]);residuals.push(err);weights.push(weight);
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
          const range=length(relative),e=(range-d.size.range)/d.size.sigmaRange;
          const sw=warm?Math.min(1,2/(Math.abs(e)||1)):1/(1+.25*e*e);
          cost+=(warm?huber:robust)(Math.abs(e));sizeErrors.push(e);
          row(scale(relative,1/(range*d.size.sigmaRange)),i,e,sw);
        }
        const hidden=G.tableOcclusion(cal,p);
        if(hidden) {
          const e=hidden.depth/.008;
          physicalPenalty+=e*e;
          row(scale(hidden.axis,125),i,e,2);
        }
        const floor=onTable(p)?P.R:P.R-height;
        if(p[2]<floor-.0005) {
          const e=(p[2]-floor)/.008;
          physicalPenalty+=e*e;
          row([0,0,125],i,e,2);
        }
      }
      if(assumedDepth) {
        const sigma=Math.max(.20,.20*length(minus(pSeed,camera.center)));
        const e=dot(cameraRows[2],minus(states[0].p,pSeed))/sigma;
        cost+=e*e*.5;row(scale(cameraRows[2],1/sigma),0,e,1);
      }
      return {params,states,errors,sizeErrors,cost:cost+physicalPenalty,trustedCost,residuals,rows,weights};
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
    function trySpin(top,side,starting) {
      const key=top+','+side;
      if(evaluated.has(key)||Math.hypot(top,side)>maxRps+.01) return;
      evaluated.add(key);
      const w=spinVector(top,side),result=optimize(starting,w);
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
        const zMin=onTable(p)?P.R:P.R-height;
        if(length(s.v)>maxSpeed || p[2]<zMin-.001) {feasible=false;break;}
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
    if(!runList.length) return bad('no-physical-flight');
    const trustedCostLimit=trustedLimit();
    for(const row of runList) row.trustedEligible=row.trustedCost<=trustedCostLimit;
    const byPriority=(a,b)=>Number(b.trustedEligible)-Number(a.trustedEligible) || byCost(a,b);
    runList.sort(byPriority);
    if(preview) return {ok:true,cost:runList[0].cost};
    function describe(best,boundaryCosts) {
      const r=best.result;
      // Profile across refitted initial states, not spins at a fixed launch. This
      // is an ambiguity diagnostic on the searched grid, not a confidence interval.
      const equivalents=runList.filter(row=>row.trustedEligible && row.cost<=best.cost+3);
      const spread=Math.max(...equivalents.map(row=>Math.hypot(row.topRps-best.topRps,row.sideRps-best.sideRps)));
      const noSpin=runList.find(row=>!row.topRps&&!row.sideRps);
      const sizeCount=opt.length;
      const useful=best.inliers>=Math.max(4,Math.ceil(.73*n)) && best.goodTrusted>=.72*trusted.length &&
        (sizeCount<3 || best.sizeInliers>=.65*sizeCount) && median(r.errors)<=2*baselineSigma();
      function baselineSigma(){return median(data.map(d=>d.sigma));}
      const identifiable=!!(useful && duration>=.16 && n>=8 && !assumedDepth && spread<25 &&
        noSpin && noSpin.cost>best.cost+6 && Math.hypot(best.topRps,best.sideRps)<maxRps-5);
      const effectiveRange=equivalents.map(row=>[row.topRps,row.sideRps]);
      const summaries=runList.map(({result,samples,...summary},i)=>({...summary,
        flightCost:summary.cost,boundaryCost:boundaryCosts[i],cost:summary.cost+boundaryCosts[i]
      })).sort(byPriority);
      const selected=summaries.find(c=>c.topRps===best.topRps && c.sideRps===best.sideRps);
      const observedErrors=trusted.length?r.errors.filter((_,i)=>data[i].trusted):r.errors;
      if(median(observedErrors)>Math.max(cal.plane.size*.018,8*baselineSigma())) return bad('poor-fit');
      const zeroInit=noSpin?.initial;
      const positionSigma=positionUncertainty();
      function positionUncertainty() {
        // Fit covariance is conditional on calibration. Both fixed endpoints still
        // inherit camera and reading errors; report candidate spread independently.
        if(target) return null;
        const solveAt=evaluate(r.params,best.axisRadS,true);
        const {matrix}=G.normalEquations(solveAt.rows,solveAt.residuals,solveAt.weights);
        const diag=matrix.map((_,i)=>G.solve(matrix,Array.from({length:dim},(_,k)=>Number(k===i))));
        if(diag.some(c=>!c)) return null;
        const variance=[0,1,2].reduce((s,i)=>s+(fixed?diag[i][i]:diag[i][i]+2*diag[i][i+3]+diag[i+3][i+3]),0);
        return Math.sqrt(Math.max(0,variance))*Math.max(1,median(r.errors)/baselineSigma());
      }
      // Shared non-contact range is estimated jointly; a flat range profile is
      // visible even when both endpoints make a local covariance undefined.
      const junctionDepthProfiles=[segment.startDepthProfile,segment.endDepthProfile].filter(Boolean);
      const uncertainJunction=junctionDepthProfiles.some(p=>p.gridMaxM-p.gridMinM>.6);
      const accepted=!uncertainJunction && useful && n>=4 && duration>=.045 && !assumedDepth &&
        (target || (positionSigma!=null && positionSigma<.30)) &&
        (opt.length>=2 || contactCount>0 || strict?.ok);
      return {ok:true,accepted:!!accepted,model:'gravity-drag-magnus',samples:best.samples,
        rmsPx:best.rmsPx,trustedRmsPx:best.trustedRmsPx,trustedCount:trusted.length,
        inliers:best.inliers,total:n,duration,depthSource:guess.depthSource,assumedDepth,junctionDepthProfiles,
        inferredContacts:guess.inferredContacts,contactAnchors:contactCount,opticalAnchors:sizeCount,positionSigma,
        spinSearch:{best:selected,candidates:summaries,equivalentCount:equivalents.length,identifiable,
          trustedCostLimit,trustedEligibleCount:runList.filter(c=>c.trustedEligible).length,
          referenceDirection:direction,referenceTime:t0,maxRps,searchedCount:evaluated.size,effectiveRange,zeroInitial:zeroInit||null}};
    }
    return {ok:true,runList,describe};
  }

  function sharedPoint(a,b) {
    if(!a?.end || !b?.start) return null;
    const l=a.obs.at(-1),r=b.obs[0];
    return l.t===r.t && l.o.u===r.o.u && l.o.v===r.o.v?l:null;
  }

  // An automatic bounce marks the nearest sampled image. Profile contact time
  // between the surrounding exposure midpoints. Its missing contact pixel is
  // extrapolated from the incoming or outgoing observed motion on that side.
  function refineBounceTimes(cal,segments) {
    for(let i=1;i<segments.length;i++) {
      const a=segments[i-1],b=segments[i],mark=sharedPoint(a,b);
      if(!mark?.contact || !mark.o.inferred || mark.o.manual || a.obs.length<4 || b.obs.length<4) continue;
      const prev=a.obs.at(-2),next=b.obs[1];
      let best=null;
      for(const fraction of [0,-.25,.25,-.5,.5]) {
        const span=fraction>0 ? next.t-mark.t : mark.t-prev.t;
        const dt=fraction*span,t=mark.t+dt;
        // If contact occurs later, the marked centre is still incoming; if
        // earlier it is already outgoing. Extrapolate on the corresponding arm.
        const side=dt>=0?prev:next;
        const k=dt/(mark.t-side.t);
        const uv=[mark.o.u+k*(mark.o.u-side.o.u),mark.o.v+k*(mark.o.v-side.o.v)];
        const p=G.atHeight(cal,uv,P.R);
        if(!p || !onTable(p)) continue;
        const left=solveSegment(cal,{...a,end:p,endTime:t},true),right=solveSegment(cal,{...b,start:p,startTime:t},true);
        if(!left.ok || !right.ok) continue;
        // A small timing prior makes a shift earn its cost against both arms.
        const cost=left.cost+right.cost+2*fraction*fraction;
        if(!best || cost<best.cost) best={p,t,cost};
      }
      if(best) {a.end=b.start=best.p;a.endTime=b.startTime=best.t;}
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
        if(!G.withinCourtRange(p) || p[2]<(onTable(p)?P.R:P.R-height)-.00001) return;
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
    const rows=groups.map(g=>observations(cal,g)),segments=prepare(cal,rows);
    refineBounceTimes(cal,segments);
    refineJunctions(cal,segments);
    const solved=segments.map(segment=>segment?solveSegment(cal,segment):bad('short-track'));
    const choices=solved.map(s=>s.ok?s.runList:[]);
    const link=(i,j,k)=>{
      const before=choices[i-1][j].samples.at(-1),after=choices[i][k].initial;
      const reference=P.tableRebound(before,[0,0,1],P.defaults);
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
    const fits=solved.map((s,i)=>{
      if(!s.ok) return s;
      const boundaryCosts=choices[i].map((_,j)=>(links[i]?.[picked[i-1]]?.[j]?.penalty || 0)+
        (links[i+1]?.[j]?.[picked[i+1]]?.penalty || 0));
      return s.describe(choices[i][picked[i]],boundaryCosts);
    });
    for(let i=1;i<fits.length;i++) {
      if(!links[i] || !fits[i-1].ok || !fits[i].ok) continue;
      const mark=sharedPoint(segments[i-1],segments[i]), check=links[i][picked[i-1]][picked[i]];
      const contact=fits[i].samples[0],checked={observedT:mark.t,t:contact.t,p:contact.p,inferred:!!mark.o.inferred,
        ...check};
      fits[i-1].outgoingBounce=fits[i].incomingBounce=checked;
      if(!check.plausible) {fits[i-1].accepted=false;fits[i].accepted=false;}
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
      fits[i]=result;
    }
    return fits;
  };
});
