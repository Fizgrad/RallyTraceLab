// After the point ends, use the same flight solver and finite-size table/net
// sweeps. Positions are metres above the tabletop, angular velocities rad/s.
(() => {
  'use strict';
  const P=typeof window==='undefined'?require('./physics.js'):window.RubberPhysics;
  const {plus,minus,scale,dot,cross,length,unit,clamp}=P.vec;
  const {R,KAPPA,TABLE}=P;
  const up=[0,0,1],zero=[0,0,0],floorZ=R-TABLE.height;
  // e is a ball/floor estimate between the drop-tested plastic mat and court
  // proxies. Friction, effective rolling deceleration/g and contact patch are
  // modelling assumptions for a clean, level indoor PVC sports floor.
  const pvc=Object.freeze({e:.73,mu:.3,rolling:.025,patchRadius:.0006});
  const table=Object.freeze({rolling:.012,patchRadius:.0003});
  const net=Object.freeze({e:.10,mu:.35,rolling:.04,patchRadius:.0006});
  const materials={floor:pvc,table,net};
  const freeStep=1/240,supportStep=1/120,samplePeriod=1/60;
  const hopHeight=.0001;  // below 0.1 mm, resolve sustained contact instead
  const projection=(v,n)=>minus(v,scale(n,dot(v,n)));
  const trace=(s,phase,surface=null)=>({...s,phase,surface});
  function geometry(surface,p) {
    if(surface==='floor') return {n:up,p:[p[0],p[1],floorZ],box:null};
    const box=surface==='table'?P.tableBox:P.netBox;
    const nearest=p.map((x,i)=>clamp(x,box[0][i],box[1][i]));
    const n=unit(minus(p,nearest));
    return {n,box,p:plus(nearest,scale(n,R))};
  }
  function load(s,frame,a) {
    // A rounded edge can support only the part of the required inward
    // centripetal acceleration provided by gravity/aerodynamics.
    const {box,n}=frame;
    let curvature=0;
    if(box) for(let i=0;i<3;i++) {
      if(s.p[i]<box[0][i] || s.p[i]>box[1][i] ||
        (s.p[i]===box[0][i] && s.v[i]<0) || (s.p[i]===box[1][i] && s.v[i]>0))
        curvature+=s.v[i]*s.v[i]/R;
    }
    return -dot(a,n)-curvature;
  }
  function reduceSigned(value,amount) {
    return Math.sign(value)*Math.max(0,Math.abs(value)-amount);
  }
  function contactPhase(s,n) {
    if(P.contactState(s,n,zero).slip>1e-8) return 'slide';
    if(length(s.v)>1e-10) return 'roll';
    return length(s.w)>1e-9?'spin':'rest';
  }
  function supported(s,surface,h,environment) {
    const frame=geometry(surface,s.p),n=frame.n,m=materials[surface];
    const a=P.acceleration(s.v,s.w,environment.air),normalLoad=load(s,frame,a);
    if(normalLoad<=0) return null;
    const tangent=projection(s.v,n);
    let v=plus(tangent,scale(projection(a,n),h));
    const arm=scale(n,-R),slip=projection(plus(v,cross(s.w,arm)),n),slipSpeed=length(slip);
    const mu=surface==='table'?environment.tableMu:m.mu;
    const stickImpulse=slipSpeed/(1+KAPPA),frictionBudget=mu*normalLoad*h;
    const impulse=scale(unit(slip),-Math.min(stickImpulse,frictionBudget));
    v=plus(v,impulse);
    let w=plus(s.w,scale(cross(arm,impulse),KAPPA/(R*R)));
    // For a uniformly loaded circular contact, the mean moment arm is 2a/3.
    // Reserve only unused Coulomb capacity for a resisting twist torque.
    const available=Math.sqrt(Math.max(0,frictionBudget**2-dot(impulse,impulse)));
    const yaw=dot(w,n),newYaw=reduceSigned(yaw,2/3*m.patchRadius*KAPPA*available/(R*R));
    w=plus(w,scale(n,newYaw-yaw));
    const rolls=stickImpulse<=frictionBudget;
    if(rolls) {
      const speed=length(v);
      v=scale(unit(v),Math.max(0,speed-m.rolling*normalLoad*h));
      w=plus(scale(cross(n,v),1/R),scale(n,newYaw));
    }
    // Constrain the centre to the offset surface as it rolls around a table
    // rim; loss of normal load on the next step releases it into free flight.
    const next=geometry(surface,plus(frame.p,scale(plus(tangent,v),h/2)));
    if(dot(n,next.n)<1-1e-14) {
      // Parallel transport the tangent velocity around the curved contact.
      const sum=plus(n,next.n);
      v=minus(v,scale(sum,dot(v,next.n)/(1+dot(n,next.n))));
    }
    const phase=rolls?(length(v)>1e-12?'roll':Math.abs(newYaw)>1e-9?'spin':'rest'):'slide';
    if(phase==='rest') {v=zero.slice();w=zero.slice();}
    return trace({p:next.p,v,w,t:s.t+h},phase,surface);
  }

  function simulate(initial,pendingImpact=null,settings=null) {
    const environment=P.videoEnvironment(settings)||P.defaults;
    if(!Number.isFinite(initial?.t) || ![initial.p,initial.v,initial.w].every(a=>
      Array.isArray(a) && a.length===3 && a.every(Number.isFinite)))
      throw new TypeError('Runout requires finite position, velocity, spin and time');
    let s=trace({t:initial.t,p:initial.p.slice(),v:initial.v.slice(),w:initial.w.slice()},'flight');
    if(s.p[2]<floorZ || pendingImpact?.kind==='floor') s.p[2]=floorZ;
    const points=[s],events=[];
    let surface=null,step=freeStep;
    function save(next,force=false) {
      s=next;
      if(force || s.phase!==points.at(-1).phase || s.t-points.at(-1).t>=samplePeriod-1e-9)
        points.push(s);
    }
    function land(kind,n) {
      const hit=s;
      const material=materials[kind];
      let out=kind==='table'?P.tableRebound(hit,n,environment):
        P.collide(hit,n,zero,{e:material.e,mu:material.mu,et:0,twist:1});
      // Deplete vertical-axis spin on impact only with the unused friction
      // impulse. This retains the lab's calibrated table rebound exactly.
      if(kind!=='table') {
        const dv=minus(out.v,hit.v),jn=Math.max(0,dot(dv,n)),jt=projection(dv,n);
        const free=Math.sqrt(Math.max(0,(material.mu*jn)**2-dot(jt,jt)));
        const yaw=dot(out.w,n);
        const reduced=reduceSigned(yaw,2/3*material.patchRadius*KAPPA*free/(R*R));
        out={...out,w:plus(out.w,scale(n,reduced-yaw))};
      }
      const vz=dot(out.v,n),a=P.acceleration(out.v,out.w,environment.air);
      const tangent=projection(out.v,n);
      const frame=geometry(kind,out.p);
      const normalLoad=load({...out,v:tangent},frame,a);
      const sustained=normalLoad>0 && vz*vz<2*normalLoad*hopHeight;
      surface=sustained?kind:null;
      // A taut-net proxy gives the ball a dissipative normal/tangential
      // impulse. It may subsequently fall onto either half of the tabletop.
      let phase='flight';
      if(sustained) {
        out={...out,p:frame.p,v:tangent};
        phase=contactPhase(out,n);
        if(phase==='rest') {
          if(length(projection(a,n))>material.rolling*normalLoad) phase='roll';
          else out={...out,v:zero.slice(),w:zero.slice()};
        }
      }
      const after=trace(out,phase,surface);
      events.push({kind,t:hit.t,p:hit.p,normal:n,side:hit.p[0]<0?-1:1,before:hit,after});
      save(after,true);
      step=vz>0 && normalLoad>0?Math.min(freeStep,vz/normalLoad):freeStep;
    }
    const onTop=Math.abs(s.p[0])<=TABLE.halfLength && Math.abs(s.p[1])<=TABLE.halfWidth &&
      s.p[2]>=0 && s.p[2]<=R+1e-9;
    const plane=s.p[2]<=floorZ+1e-9?'floor':onTop?'table':null;
    if(pendingImpact && materials[pendingImpact.kind]) land(pendingImpact.kind,pendingImpact.normal || up);
    else if(plane) {
      const normalLoad=-P.acceleration(s.v,s.w,environment.air)[2];
      s.p[2]=plane==='floor'?floorZ:R;
      if(s.v[2]<-1e-9) land(plane,up);
      else if(normalLoad>0 && s.v[2]**2<2*normalLoad*hopHeight) {
        surface=plane;
        s.v[2]=0;s.phase=contactPhase(s,up);s.surface=plane;
        if(s.phase==='rest') {s.v=zero.slice();s.w=zero.slice();}
      } else if(normalLoad>0) step=Math.min(freeStep,s.v[2]/normalLoad);
    }

    while(s.phase!=='rest') {
      if(surface) {
        const next=supported(s,surface,supportStep,environment);
        if(next) {
          // A ball rolling on the table can still meet the net. Keep supporting
          // the ball on the tabletop after the lateral impulse.
          if(surface!=='floor') {
            const other=surface==='table'?'net':'table';
            const collision=P.sweepBox(s.p,next.p,other==='net'?P.netBox:P.tableBox);
            if(collision) {
              const n=collision.normal,at=supported(s,surface,supportStep*collision.fraction,environment);
              if(other==='net' && Math.abs(n[0])>.999 && -dot(at.v,n)<.04) {
                // The rolling ball can press the mesh against its floor/table
                // support. Resolve this as sustained unilateral contact, avoiding
                // an endless sequence of microscopic lateral impacts.
                const constrained=P.collide(next,n,zero,{e:0,mu:net.mu,et:0,twist:1});
                const tableNormal=geometry('table',next.p).n;
                const held={...constrained,p:[n[0]*R,next.p[1],next.p[2]],
                  v:projection([0,constrained.v[1],constrained.v[2]],tableNormal)};
                held.phase=contactPhase(held,tableNormal);
                if(held.phase==='rest') {held.v=zero.slice();held.w=zero.slice();}
                save(held,held.phase==='rest');continue;
              }
              save(at,true);land(other,n);
              if(other==='net' && Math.abs(s.p[2]-R)<1e-8 && Math.abs(s.v[2])<1e-8) surface='table';
              continue;
            }
          }
          save(next,next.phase==='rest');
          continue;
        }
        surface=null;step=freeStep;
      }
      const next=P.advance(s,step,environment.air),event=P.nextEvent(s,next);
      if(!event) {save(trace(next,'flight'));step=freeStep;continue;}
      const {state,normal}=P.impactState(s,step,event,environment.air);
      // At a grazing departure from a rounded edge, the RK arc can entirely
      // miss an obstacle intersected by its chord. Refine the interval, never
      // repeatedly colliding at the previous time with an already outgoing ball.
      const boundary=geometry(event.kind,state.p);
      const gap=dot(minus(state.p,boundary.p),boundary.n);
      const outgoing=dot(state.v,normal)>=-1e-9;
      if(gap>1e-8 || (outgoing && state.t<=s.t+1e-12 &&
         load(state,boundary,P.acceleration(state.v,state.w,environment.air))<=0)) {
        if(step>1e-5) step/=2;
        else {save(trace(next,'flight'));step=freeStep;}
        continue;
      }
      if(event.kind==='floor') state.p[2]=floorZ;
      save(trace(state,'flight'),true);land(event.kind,normal);
    }
    return {points,events,rest:s,restSurface:s.surface,firstFloor:events.find(e=>e.kind==='floor')||null};
  }
  const api={simulate,pvc};
  if(typeof module!=='undefined' && module.exports) module.exports=api;
  if(typeof window!=='undefined') window.RubberRallyRunout=api;
})();
