/* Equivalent fixed-free long pip, SI internally. The quasi-static loading
   states are estimates from the assembled-racket impulse, without individual
   pip measurements, material hysteresis or neighboring-pip contact. */
(() => {
  'use strict';
  const maxAngle=Math.PI/2;
  const clamp=(x,lo,hi)=>Math.max(lo,Math.min(hi,x));
  const mode=s=>s*(2-s);
  // Composite Simpson quadrature in normalized arc length.
  const modes=Array.from({length:17},(_,i)=>({
    f:mode(i/16), weight:(i===0 || i===16?1:i%2?4:2)/48
  }));
  function loadedGeometry(beam,impact,response) {
    const L=beam.lengthMm/1000, d=beam.diameterMm/1000, pitch=beam.pitchMm/1000;
    const dwellMs=clamp(beam.dwellMs,.4,3), tau=dwellMs/1000;
    // Fixed effective footprint at peak. Limit the penetration estimate at
    // the sphere equator. Fractional counts represent an area average.
    const indentation=Math.min(impact.radius,impact.normalSpeed*tau/Math.PI);
    const footprint=Math.PI*indentation*(2*impact.radius-indentation);
    const activePips=Math.max(1,footprint/(pitch*pitch));
    const area=Math.PI*d*d/4;
    const EI=beam.modulusPa*Math.PI*d**4/64*beam.sectionFactor;
    const normalImpulse=impact.mass*(1+response.e)*impact.normalSpeed;
    // A half-sine force pulse of duration tau has impulse 2*tau*F_peak/pi.
    const forcePerImpulse=Math.PI/(2*tau*activePips);
    return {...beam,dwellMs,L,EI,area,activePips,footprintMm2:footprint*1e6,
      criticalForceN:2.5*EI/(L*L),peakNormalForceN:normalImpulse*forcePerImpulse,forcePerImpulse};
  }
  // U = 2 EI beta²/(3 L) + Fn z_tip(beta) - Ft x_tip(beta).
  // At Ft > 0, dU/dbeta starts negative and has at most one positive root.
  // For pure compression the zero-angle stationary point loses stability at
  // 2.5 EI/L², yielding equal left- and right-bending equilibria.
  function energySlope(beam,beta,fn,ft) {
    let slope=4*beam.EI*beta/(3*beam.L);
    for(const {f,weight} of modes) {
      slope-=weight*f*beam.L*(fn*Math.sin(beta*f)+ft*Math.cos(beta*f));
    }
    return slope;
  }
  function equilibrium(beam,fn,ft) {
    if(ft===0 && fn<=beam.criticalForceN) return 0;
    if(energySlope(beam,maxAngle,fn,ft)<=0) return maxAngle;
    let lo=0,hi=maxAngle;
    for(let i=0;i<32;i++) {
      const mid=(lo+hi)/2;
      if(energySlope(beam,mid,fn,ft)>0) hi=mid; else lo=mid;
    }
    return (lo+hi)/2;
  }
  function centerline(length,angle) {
    const points=[[0,0]],segments=16,ds=length/segments;
    for(let i=0;i<segments;i++) {
      const a=angle*mode(i/segments),b=angle*mode((i+.5)/segments),c=angle*mode((i+1)/segments);
      const [x,z]=points[i];
      points.push([x+ds*(Math.sin(a)+4*Math.sin(b)+Math.sin(c))/6,
        z+ds*(Math.cos(a)+4*Math.cos(b)+Math.cos(c))/6]);
    }
    return points;
  }
  function atLoad(peak,fraction) {
    const loadFraction=clamp(fraction,0,1),fn=peak.peakNormalForceN*loadFraction;
    const ft=peak.peakTangentialForceN*loadFraction, angle=equilibrium(peak,fn,ft);
    const line=centerline(peak.lengthMm,angle), [x,z]=line.at(-1);
    return {...peak,loadFraction,normalForceN:fn,tangentialForceN:ft,
      angleDeg:angle*180/Math.PI,tipDisplacementMm:x,tipHeightMm:z,
      centerline:line,symmetric:ft===0 && angle>0};
  }
  function transfer(beam,tangentialImpulse,impact) {
    const fn=beam.peakNormalForceN,ft=tangentialImpulse*beam.forcePerImpulse;
    const angle=equilibrium(beam,fn,ft),line=centerline(beam.L,angle),height=line.at(-1)[1];
    // Incremental lateral compliance on the loaded geometry by virtual work.
    // Under a unit horizontal tip force, the bending moment is the vertical
    // lever arm, and the local axial/shear forces are sin(theta)/cos(theta).
    // This frozen-shape sensitivity omits incremental prestress stiffness.
    const EA=beam.modulusPa*beam.area, shearRigidity=.9*EA/2.98;
    let compliance=0;
    for(let i=0;i<modes.length;i++) {
      const {weight,f}=modes[i],theta=angle*f;
      compliance+=weight*beam.L*((height-line[i][1])**2/beam.EI+
        Math.sin(theta)**2/EA+Math.cos(theta)**2/shearRigidity);
    }
    const arrayStiffness=beam.activePips/compliance;
    // Equivalent spring in series with the inertial stiffness on the
    // half-sine time scale. Only the ratio to the nominal assembly is used.
    const effectiveMass=impact.mass/(1+impact.kappa);
    const inertial=effectiveMass*(Math.PI*1000/beam.dwellMs)**2;
    return arrayStiffness/(arrayStiffness+inertial);
  }
  function impulse(impact,response,et) {
    if(impact.slipSpeed<=1e-10) return 0;
    return impact.mass*Math.min((1+et)*impact.slipSpeed/(1+impact.kappa),
      response.mu*(1+response.e)*impact.normalSpeed);
  }
  function contactResponse(beam,stock,impact,response,calibrated,inspect) {
    const geometry=loadedGeometry(beam,impact,response);
    let et=response.et;
    if(!calibrated && impact.slipSpeed>1e-10 && Object.keys(stock).some(k=>beam[k]!==stock[k])) {
      const reference=loadedGeometry(stock,impact,response);
      const corrected=jt=>clamp((1+response.et)*transfer(geometry,jt,impact)/
        Math.max(1e-12,transfer(reference,jt,impact))-1,-.99,.98);
      // The estimated bending depends on the impulse it transmits. Match the
      // applied load and impulse while respecting the surface friction cap.
      let lo=0,hi=impulse(impact,response,.98);
      for(let i=0;i<22;i++) {
        const mid=(lo+hi)/2;
        if(impulse(impact,response,corrected(mid))>mid) lo=mid; else hi=mid;
      }
      et=corrected((lo+hi)/2);
    }
    const result={...response,et};
    if(inspect) {
      const jt=impulse(impact,response,et);
      result.pipDeformation=atLoad({...geometry,peakTangentialForceN:jt*geometry.forcePerImpulse},1);
    }
    return result;
  }
  const api={atLoad,contactResponse};
  if(typeof module!=='undefined' && module.exports) module.exports=api;
  if(typeof window!=='undefined') window.RubberPipDeformation=api;
})();
