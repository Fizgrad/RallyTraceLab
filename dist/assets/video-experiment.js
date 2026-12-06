// Copy one calibrated camera shot into the experiments. All times stay on the
// source video clock. Positions are table-centred metres and spin is in rad/s.
(() => {
  'use strict';
  const P=typeof window==='undefined'?require('./physics.js'):window.RubberPhysics;

  function snapshot(record,selected,sourceName,playheadTime,scope='shot') {
    const ordered=[...record.fits,...record.estimates].sort((a,b)=>a.samples[0].t-b.samples[0].t);
    const index=ordered.indexOf(selected);
    if(index<0) return null;
    // The single-shot lab can also use the incoming arm of a shared table bounce.
    const paths=scope==='single'?ordered.slice(Math.max(0,index-1),index+1):ordered;
    const selectedIndex=paths.indexOf(selected);
    const flights=paths.map(f=>{
      const spinIdentifiable=f.accepted && !!f.spinSearch?.identifiable;
      return {samples:f.samples.map(({t,p,v,w})=>({t,p:p.slice(),v:v.slice(),w:w.slice()})),
        accepted:f.accepted,spinIdentifiable,spinSearch:{identifiable:spinIdentifiable},
        assumedDepth:f.assumedDepth,depthSource:f.depthSource,rmsPx:f.rmsPx,trustedRmsPx:f.trustedRmsPx};
    });
    const events=[];
    const from=paths[0].samples[0].t, to=paths.at(-1).samples.at(-1).t;
    for(const mark of record.bounces) {
      if(mark.t<from || mark.t>to) continue;
      events.push({type:'bounce',event:'bounce',t:mark.t,inferred:mark.inferred,
        p:[mark.p[0],mark.p[1],P.R]});
    }
    for(const mark of record.events.values()) {
      if(mark.event!=='hit' || mark.t<from || mark.t>to) continue;
      const flight=flights.find(f=>f.samples[0].t<=mark.t && f.samples.at(-1).t>=mark.t);
      const hit={t:mark.t,type:'hit',event:'hit',inferred:!!mark.inferred};
      if(flight) hit.p=P.atTime(flight.samples,mark.t).p.slice();
      events.push(hit);
    }
    events.sort((a,b)=>a.t-b.t);
    return {sourceName,selectedIndex,flights,events,playheadTime,startTime:selected.samples[0].t};
  }
  const api={snapshot};
  if(typeof module!=='undefined' && module.exports) module.exports=api;
  if(typeof window!=='undefined') window.RubberVideoExperiment=api;
})();
