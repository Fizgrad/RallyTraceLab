/* Relative sensor orientations in Tabrizi et al.'s CC BY 4.0 shadow swings.
   The peak angular speed is the phase anchor; the trials contain no ball impact. */
(() => {
  'use strict';
  const samples=typeof window!=='undefined'?window.RubberRecordedSamples:require('./recorded-motion-data.js');
  const unit=q=>{const n=Math.hypot(...q);return q.map(v=>v/n);};
  const conj=([x,y,z,w])=>[-x,-y,-z,w];
  function multiply([x,y,z,w],[a,b,c,d]) {
    return [w*a+x*d+y*c-z*b,w*b-x*c+y*d+z*a,w*c+x*b-y*a+z*d,w*d-x*a-y*b-z*c];
  }
  function interp(track,index) {
    const i=Math.floor(index),a=track[i],b=track[Math.min(i+1,track.length-1)],f=index-i;
    const sign=a.reduce((sum,x,j)=>sum+x*b[j],0)<0?-1:1;
    return unit(a.map((v,j)=>v*(1-f)+sign*b[j]*f));
  }
  const records={};
  for(const [key,sample] of Object.entries(samples)) {
    const track=[[0,0,0,1]];
    for(let i=1;i<sample.gyro.length;i++) {
      // Body angular rates integrated by an exponential step at the midpoint.
      const vector=sample.gyro[i].map((v,j)=>(v+sample.gyro[i-1][j])*Math.PI/(360*sample.hz));
      const theta=Math.hypot(...vector),k=theta===0?.5:Math.sin(theta/2)/theta;
      const q=[...vector.map(v=>v*k),Math.cos(theta/2)];
      track.push(unit(multiply(track[i-1],q)));
    }
    const anchor=conj(interp(track,sample.peakFrame));
    records[key]={track,anchor,peak:sample.peakFrame,before:sample.peakFrame/sample.hz,
      after:(track.length-1-sample.peakFrame)/sample.hz,id:sample.record};
  }
  function orientation(key,phase) {
    const r=records[key];if(!r)return [0,0,0,1];
    const u=Math.max(-1,Math.min(1,phase));
    const index=u<0?r.peak*(1+u):r.peak+(r.track.length-1-r.peak)*u;
    return multiply(r.anchor,interp(r.track,index));
  }
  function rotate(q,p) {return multiply(multiply(q,[...p,0]),conj(q)).slice(0,3);}
  function logDegrees(q) {
    const sign=q[3]<0?-1:1, s=Math.hypot(q[0],q[1],q[2]);
    if(s<1e-10)return [0,0,0];
    const f=sign*2*Math.atan2(s,sign*q[3])*180/(Math.PI*s);
    return [q[0]*f,q[1]*f,q[2]*f];
  }
  function offset(key,phase) {
    const u=Math.abs(phase);
    if(!records[key]||u<=0||u>=1)return [0,0,0];
    // Transfer the recorded departure from the geodesic between phase
    // endpoints, leaving contact, backswing and finish constraints exact.
    const end=orientation(key,Math.sign(phase));
    const arc=logDegrees(end).map(v=>v*u*Math.PI/180);
    const theta=Math.hypot(...arc),k=theta===0?.5:Math.sin(theta/2)/theta;
    const expected=[...arc.map(v=>v*k),Math.cos(theta/2)];
    const dev=logDegrees(multiply(conj(expected),orientation(key,phase)));
    const n=Math.hypot(...dev);
    if(n<1e-9)return [0,0,0];
    const taper=Math.sin(Math.PI*u)**2;
    return dev.map(v=>v*(12*Math.tanh(n/24)/n)*taper);
  }
  const api={records,orientation,rotate,offset};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  if(typeof window!=='undefined')window.RubberRecordedMotion=api;
})();
