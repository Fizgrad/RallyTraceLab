/* Technique-specific racket kinematics. Positions are metres, times are seconds,
   face/yaw/roll are degrees. The contact solver constrains the tangent at t=0. */
(() => {
  'use strict';
  const presetKeys={
    loop:'loop',openLoop:'loop',counter:'backhandDrive',flatHit:'drive',rawPunch:'backhandDrive',
    forehandSpeedRef:'drive',backhandSpeedRef:'backhandDrive',
    chop:'chop',longChop:'chop',deepChop:'chop',highSmash:'smash',shortPush:'push',antiPress:'antiPush',mediumLift:'pipsLift',
    block:'block',rawBlock:'block',longOx:'block',mediumAngle:'block',antiPassive:'block'
  };
  // Grip roll is a right-handed shakehand illustration. The research profiles
  // give the phase and motion envelope; they do not identify a player's grip.
  const gripRoll={loop:-40,drive:-35,backhandDrive:43,antiPush:-49,pipsLift:-35,serve:-58,smash:-49,lob:-38,chop:48,block:45,flick:62,push:-49};
  const neutral={pre:.24,post:.24,arc:[0,0],turn:[0,0,0,0]};
  const smooth=u=>u*u*u*(10+u*(-15+6*u));
  const slopeBasis=u=>u*(1-u)**3*(1+3*u);
  function create(vec,data,recorded) {
    const {plus,minus,scale,dot,cross,unit,length,direction,rad,clamp,lerp}=vec;
    const cache=new WeakMap();
    function descriptor(hit) {
      const cached=cache.get(hit);if(cached)return cached;
      const key=hit.motionKey||hit.type,profile=data.profiles[key]||neutral;
      const speed=length(hit.racketVelocity),arm=hit.player?.armLength||.77;
      // Keep fast custom swings within the working radius of the arm. The
      // raise-cosine velocity pulse travels speed × duration / 2 on each side.
      const reach=key?arm*.95:.42;
      const before=Math.min(profile.pre,2*reach/Math.max(speed,.001));
      const after=Math.min(profile.post,2*reach/Math.max(speed,.001));
      const y=rad(hit.faceYaw),lateral=[-Math.sin(y),Math.cos(y),0];
      // Tang & Wu, section 3.1: high preparation against incoming topspin.
      // The virtual shoulder is estimated from stature. Retain the current
      // contact, swing direction, and working reach for slower/shorter strokes.
      let chopLift=0;
      if(key==='chop' && hit.player?.shoulder && hit.racketVelocity[2]<0 && hit.before) {
        const [vx,vy]=hit.before.v,spin=dot(hit.before.w,[-vy,vx,0]);
        if(spin>0) {
          const amp=Math.min(1,speed*before/.48);
          const back=plus(plus(hit.contactPoint,scale(hit.racketVelocity,-before/2)),scale(lateral,amp*profile.arc[0]));
          back[2]+=amp*profile.arc[1];
          const shoulder=hit.player.shoulder;
          const radius=Math.max(0,reach*reach-(back[0]-shoulder[0])**2-(back[1]-shoulder[1])**2);
          if(radius>0)chopLift=amp*Math.min(Math.max(0,shoulder[2]-back[2]),speed*before/2);
        }
      }
      const grip=gripRoll[key]??Math.atan2(.48,.88)*180/Math.PI;
      const result={key,profile,before,after,speed,lateral,turn:profile.turn,grip,chopLift};
      cache.set(hit,result);return result;
    }
    function timing(hit) {
      const {before,after}=descriptor(hit);return {before,after};
    }
    // Integrate a shape of relative gyroscope magnitudes, linearly interpolated
    // between observed phases. This clocks rotation only, never displacement.
    function activityPhase(profile,u,back) {
      if(!profile.activity || u<=0 || u>=1)return u;
      const a=profile.activity,mid=(a.length-1)/2;
      const sample=j=>Math.max(0,a[mid+(back?-j:j)]),x=u*mid;
      let total=0,partial=0;
      for(let i=0;i<mid;i++) {
        const from=sample(i),to=sample(i+1),f=clamp(x-i,0,1);
        total+=(from+to)/2;partial+=f*(from+(to-from)*f/2);
      }
      if(total<1e-8)return u;
      return lerp(u,partial/total,.6*smooth(Math.min(1,u/.35)));
    }
    function offset(pre,post,state,u,back) {
      const from=-pre/state.before,to=post/state.after;
      // Same-sense rotation carries through contact. Opposing rotations turn
      // there. The harmonic mean keeps the fit bounded between phase samples.
      let angularSpeed=0;
      if(state.key && from*to>0)angularSpeed=2*from*to/(from+to);
      const signedTime=back?-state.before:state.after;
      return (back?pre:post)*smooth(u)+signedTime*angularSpeed*slopeBasis(u);
    }
    function addRecordedRotation(pose,key,phase) {
      if(!recorded || !['loop','drive','push'].includes(key) || phase===0 || Math.abs(phase)>=1)return pose;
      const v=recorded.offset(key,phase),angle=length(v);
      if(angle<1e-10)return pose;
      // Retarget sensor X/Y/Z to blade width, handle-to-tip and rubber normal.
      // The Rodrigues increment uses one local rotation vector and leaves the
      // central contact point unchanged. Its endpoint values are anchored.
      const axis=scale(plus(scale(pose.right,v[0]),plus(scale(pose.up,v[1]),scale(pose.normal,v[2]))),1/angle);
      const theta=rad(angle),co=Math.cos(theta),si=Math.sin(theta);
      const rotate=q=>plus(scale(q,co),plus(scale(cross(axis,q),si),scale(axis,dot(axis,q)*(1-co))));
      const normal=rotate(pose.normal),up=rotate(pose.up),right=cross(up,normal);
      const rawYaw=Math.atan2(normal[1],normal[0])*180/Math.PI;
      const yaw=pose.yaw+((rawYaw-pose.yaw+540)%360-180);
      const lateral=[-Math.sin(rad(yaw)),Math.cos(rad(yaw)),0],vertical=cross(normal,lateral);
      const roll=Math.atan2(dot(up,lateral),dot(up,vertical))*180/Math.PI;
      return {...pose,normal,up,right,yaw,face:90+Math.asin(clamp(normal[2],-1,1))*180/Math.PI,roll};
    }
    // The shoulder stays fixed in the racket-only view. Ease the lob and
    // smash arcs into reach at the ends while keeping the tangent at impact.
    function withinReach(origin,hit) {
      const shoulder=hit.player?.shoulder;
      if(!shoulder) return origin;
      const atContact=length(minus(hit.contactPoint,shoulder));
      const radius=Math.max(hit.player.armLength+.15,atContact+.02);
      const soft=Math.max(radius*.85,atContact);
      const offset=minus(origin,shoulder),distance=length(offset);
      if(distance<=soft) return origin;
      const width=radius-soft;
      const bounded=soft+width*(-Math.expm1(-(distance-soft)/width));
      return plus(shoulder,scale(offset,bounded/distance));
    }
    function pose(hit,time) {
      const state=descriptor(hit),{profile,before,after,turn,speed,lateral,grip}=state;
      const back=time<0,duration=back?before:after,sign=back?-1:1;
      const u=clamp(Math.abs(time)/duration,0,1),shape=smooth(u);
      const displacement=sign*duration*(u+Math.sin(Math.PI*u)/Math.PI)/2;
      let origin=plus(hit.contactPoint,scale(hit.racketVelocity,displacement));
      // The signed offsets lie in the hitter's lateral and vertical directions.
      // The quintic vanishes with zero velocity and acceleration at impact.
      const amplitude=Math.min(1,speed*duration/.48);
      const level=-sign*shape*amplitude;
      origin=plus(origin,scale(lateral,level*profile.arc[0]));
      origin[2]+=level*profile.arc[1]+(back?shape*state.chopLift:0);
      if(state.key==='smash' || state.key==='lob') origin=withinReach(origin,hit);
      const phase=activityPhase(profile,u,back);
      const face=hit.face+offset(hit.faceBack,hit.faceFollow,state,phase,back);
      const yaw=hit.faceYaw+offset(turn[0],turn[1],state,phase,back);
      const roll=grip+offset(turn[2],turn[3],state,phase,back);
      const normal=time===0?hit.normal:direction(face-90,yaw);
      const side=[-Math.sin(rad(yaw)),Math.cos(rad(yaw)),0],vertical=cross(normal,side);
      const rollRad=rad(roll),right=unit(plus(scale(side,Math.cos(rollRad)),scale(vertical,-Math.sin(rollRad))));
      const base={origin,normal,right,up:cross(normal,right),face,yaw,roll,
        phase:time< -before?'backswing':time<0?'forward':time===0?'impact':time<after?'follow':'finish'};
      return addRecordedRotation(base,state.key,sign*u);
    }
    return {pose,timing,keyForPreset:key=>presetKeys[key]||key};
  }
  if(typeof module!=='undefined'&&module.exports)module.exports=create;
  if(typeof window!=='undefined')window.RubberStrokeMotion=create;
})();
