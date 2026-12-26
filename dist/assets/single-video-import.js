/* Re-express a reconstructed intake in the single-shot receiver's table frame.
   The chosen video time becomes t=0 in the experiment. */
(() => {
  'use strict';
  const P=typeof window!=='undefined'?window.RubberPhysics:require('./physics.js');
  const {length,dot,cross,minus,scale,clamp}=P.vec;
  const degrees=180/Math.PI;
  function validFlight(flight) {
    return Array.isArray(flight?.samples) && flight.samples.length>=2 && flight.samples.every((s,i,all)=>
      Number.isFinite(s?.t) && (!i || s.t>all[i-1].t) && [s.p,s.v,s.w].every(a=>
        Array.isArray(a) && a.length===3 && a.every(Number.isFinite)));
  }
  // The fitted path can end at a table bounce. Reserve a little room for the
  // hypothetical blade above the top if other samples in this flight allow it.
  function clearance(s) {
    return Math.abs(s.p[0])<=P.TABLE.halfLength+P.R && Math.abs(s.p[1])<=P.TABLE.halfWidth+P.R?
      s.p[2]-P.R:s.p[2]+P.TABLE.height-P.R;
  }
  function strikeAt(samples,t,air) {
    const index=samples.findIndex(s=>s.t>=t),next=samples[index];
    if(!next || next.t===t || index===0) return next || samples.at(-1);
    const previous=samples[index-1];
    return P.advance(previous,t-previous.t,air);
  }
  function prepare(payload,c,requestedTime=payload?.playheadTime,choice=0) {
    const index=payload?.selectedIndex,flight=payload?.flights?.[index];
    if(!validFlight(flight)) return null;
    const candidate=choice===0?flight:flight.alternatives?.[choice-1];
    if(!validFlight(candidate)) return null;
    const environment=P.videoEnvironment(payload.environment);
    const samples=candidate.samples,first=samples[0],end=samples.at(-1);
    const requested=Number.isFinite(requestedTime) && requestedTime>=first.t && requestedTime<=end.t?requestedTime:end.t;
    let strike=strikeAt(samples,requested,environment?.air ?? P.defaults.air);
    if(clearance(strike)<.04) {
      const available=samples.filter(s=>clearance(s)>=.04);
      strike=available.length?available.reduce((a,b)=>Math.abs(a.t-requested)<=Math.abs(b.t-requested)?a:b):
        samples.reduce((a,b)=>clearance(a)>=clearance(b)?a:b);
    }
    const speed=length(strike.v);
    if(speed<1e-6) return null;
    const turn=strike.v[0]>0;
    const rotate=vec=>turn?[-vec[0],-vec[1],vec[2]]:vec.slice();
    const convert=s=>({t:s.t-strike.t,p:rotate(s.p),v:rotate(s.v),w:rotate(s.w)});
    const contact=convert(strike),velocity=contact.v,forward=scale(velocity,1/speed);
    const approach=Math.atan2(forward[1],-forward[0]);
    // Inverse of the exact spin/travel basis used by Physics.initialStates.
    const top=[-Math.sin(approach),-Math.cos(approach),0],side=cross(forward,top);
    const spin=length(contact.w),pitch=Math.atan2(forward[2],Math.hypot(forward[0],forward[1]));
    const previous=payload.flights[index-1],mark=(payload.events || []).find(e=>e.type==='bounce' && Math.abs(e.t-first.t)<1e-4);
    const joins=!!mark && validFlight(previous) && Math.abs(previous.samples.at(-1).t-first.t)<1e-4 &&
      length(minus(previous.samples.at(-1).p,first.p))<.002;
    const lead=joins?previous.samples.slice(0,-1).filter(s=>s.t<first.t).map(convert):[];
    if(joins) lead.push({...convert(previous.samples.at(-1)),t:first.t-strike.t});
    const history=lead.concat(samples.filter(s=>s.t<strike.t-1e-8).map(convert),contact);
    const bounce=mark?{t:first.t-strike.t,p:rotate(first.p),inferred:!!mark.inferred}:null;

    // Keep a reachable existing stance. Otherwise place a receiver behind the
    // end line or beside the table, whichever puts the shoulder closest.
    const g=P.playerGeometry(c),p=contact.p;
    let [px,py]=g.feet;
    if(g.placementIssue==='stance' || length(minus(p,g.shoulder))>g.armLength+.15) {
      const behind=[Math.min(-P.TABLE.halfLength-.15,p[0]-.35),p[1]];
      const side=[Math.min(0,p[0]-.18),Math.sign(p[1] || py || 1)*Math.max(P.TABLE.halfWidth+.15,Math.abs(p[1])+.12)];
      [px,py]=Math.hypot(behind[0]-p[0],behind[1]-p[1])<=Math.hypot(side[0]-p[0],side[1]-p[1])?behind:side;
    }
    return {...c,...environment,incoming:speed,elevation:pitch*degrees,approach:approach*degrees,spin:spin/(2*Math.PI),
      spinAxis:spin?Math.atan2(dot(contact.w,side),dot(contact.w,top))*degrees:0,
      axialTilt:spin?Math.asin(clamp(dot(contact.w,forward)/spin,-1,1))*degrees:0,
      playerX:px,playerY:py,reachForward:p[0]-px,reachAcross:p[1]-py,reachVertical:p[2]-g.shoulder[2],
      videoIncoming:{incoming:history,incomingBounce:bounce,incomingBoundary:'video'},
      videoSource:{name:typeof payload.sourceName==='string'?payload.sourceName:'',start:first.t,end:end.t,choice,
        strikeTime:strike.t,shifted:Math.abs(strike.t-requested)>.00001,halfTurn:turn,accepted:!!flight.accepted,
        identifiable:!!flight.accepted && !!flight.spinIdentifiable,estimatedLead:joins && !previous.accepted}};
  }
  function withTechnique(current,key) {
    if(!current.videoSource || !Object.hasOwn(P.presets,key)) return null;
    const next=P.makePreset(key);
    // Preserve the actual intake and receiver, including manual edits made
    // after import. The template supplies the stroke, swing and equipment.
    for(const field of ['incoming','elevation','approach','spin','spinAxis','axialTilt','playerX','playerY','playerHeight',
      'reachForward','reachAcross','reachVertical','air','tableE','tableMu','videoSource','videoIncoming'])
      next[field]=current[field];
    return next;
  }
  if(typeof module!=='undefined' && module.exports) module.exports={prepare,withTechnique};
  if(typeof window!=='undefined') window.RubberSingleVideo={prepare,withTechnique};
})();
