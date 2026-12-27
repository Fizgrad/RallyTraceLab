// Associate measured heatmap peaks and moving discs within one camera shot.
(() => {
  'use strict';

  function candidates(frame, width) {
    const all=frame.candidates || [];
    const neural=all.filter(p=>Number.isFinite(p.confidence) && !p.temporalCenter);
    const list=neural.map(p=>({...p,primary:p===frame.primary ||
      (frame.primary && Math.hypot(p.x-frame.primary.x,p.y-frame.primary.y)<1)}));
    if(frame.primary) {
      const best=list.find(p=>p.primary);
      if(!best) list.push({...frame.primary,primary:true});
      else if(frame.primary.diameterPx) {best.diameterPx=frame.primary.diameterPx;best.diameterSigmaPx=frame.primary.diameterSigmaPx;}
    }
    for(const disc of all.filter(p=>p.appearance>0)) {
      let near=null, distance=Infinity;
      for(const p of list) {
        if(!p.confidence) continue;
        const d=Math.hypot(p.x-disc.x,p.y-disc.y);
        if(d<distance && d<Math.max(width*.004,disc.radius*.95)) {distance=d;near=p;}
      }
      if(near) {
        if(!(near.appearance>=disc.appearance)) {
          near.appearance=disc.appearance;near.radius=disc.radius;
          if(disc.diameterPx) {near.diameterPx=disc.diameterPx;near.diameterSigmaPx=disc.diameterSigmaPx;}
          // Tiny balls are best localised on the trained subpixel heatmap.
          if(disc.radius>=width*.005) {near.x=disc.x;near.y=disc.y;}
        }
      } else list.push({...disc});
    }
    return list;
  }

  // At tutorial frame rates a single flash, stationary logo or moving highlight
  // can resemble a ball. Look for a locally consistent run of measured centres.
  function hasMotionSupport(frames, points, index, width) {
    const point=points[index], t=frames[index].t;
    const run=[{point,t}];
    const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
    for(const direction of [-1,1]) {
      let last=point, lastTime=t, gaps=0;
      for(let j=index+direction;frames[j] && Math.abs(j-index)<=5;j+=direction) {
        const next=points[j], nextTime=frames[j].t, dt=Math.abs(nextTime-lastTime);
        if(dt>.15 || Math.abs(nextTime-t)>.25) break;
        if(!next) {
          if(++gaps>=2) break;
          continue;
        }
        if(distance(last,next)>width*(.010+2.65*dt)) break;
        run.push({point:next,t:nextTime});
        last=next; lastTime=nextTime; gaps=0;
      }
    }
    if(run.length<3) return false;
    run.sort((a,b)=>a.t-b.t);
    const radius=point.radius || width*.003;
    const travelFromPoint=Math.max(...run.map(sample=>distance(sample.point,point)));
    if(travelFromPoint<Math.max(width*.009,1.4*radius)) return false;
    // Motion blobs alone also follow knuckles and lettering. Without a network
    // detection on this track, require a longer independently visible passage.
    const corroborated=run.some(sample=>sample.point.confidence>=.46);
    if(!corroborated && (run.at(-1).t-run[0].t<.08 || travelFromPoint<Math.max(width*.04,5*radius))) return false;
    for(let j=1;j<run.length-1;j++) {
      const a=run[j-1],b=run[j],c=run[j+1], ratio=(c.t-b.t)/(b.t-a.t);
      const err=Math.hypot(c.point.x-b.point.x-ratio*(b.point.x-a.point.x),
                           c.point.y-b.point.y-ratio*(b.point.y-a.point.y));
      const travel=distance(b.point,c.point)+ratio*distance(a.point,b.point);
      if(err<Math.max(width*.005,radius)+.4*travel) return true;
    }
    return false;
  }

  // Score a short chain on the 480 × 270 observation grid. Exposure streaks
  // should point along the measured velocity, and most should leave a stable
  // local background. This rejects lettering on moving clothing even when its
  // centre follows a smooth path. The pulse score has units of luma contrast.
  function chainStrength(chain) {
    if(chain.length<3)return 0;
    if(chain.some(h=>h.point.pulse.wide) &&
      chain.filter(h=>!h.point.pulse.wide && h.point.pulse.clean && h.point.pulse.score>16).length<2)return 0;
    const supported=chain.every(h=>h.point.support>=.30);
    if(supported && chain.filter(h=>h.point.support>=.65).length<3)return 0;
    let aligned=0,crosswise=0,isolated=0,span=0;
    const scores=[],start=chain[0].point.pulse;
    for(let i=0;i<chain.length;i++) {
      const a=chain[Math.max(0,i-1)].point.pulse,b=chain[Math.min(chain.length-1,i+1)].point.pulse;
      const p=chain[i].point.pulse,dx=b.x-a.x,dy=b.y-a.y,d=Math.hypot(dx,dy);
      if(!d)return 0;
      const alignment=Math.abs(dx*Math.cos(p.angle)+dy*Math.sin(p.angle))/d;
      const step=d/(i>0 && i<chain.length-1?2:1);
      // A long smear comes from motion during a single exposure. A thin
      // sleeve edge can be much longer than its centre moves between frames.
      if(p.ratio>=6 && p.radius*p.ratio>7 && 2*p.radius*p.ratio>4+1.8*step)return 0;
      if(p.ratio>1.6 && alignment<.69)crosswise++;
      if(p.ratio>1.45 && alignment>.82)aligned++;
      if(p.clean && p.score>16 && (p.ratio<1.7 || alignment>.78) && p.radius*p.ratio<2+2.2*step)isolated++;
      span=Math.max(span,Math.hypot(p.x-start.x,p.y-start.y));scores.push(p.score);
    }
    scores.sort((a,b)=>a-b);
    const middle=chain.length>>1,median=scores[middle];
    if(chain.some(h=>h.point.pulse.weak)) {
      // Reject isolated flicker and short runs of compression noise. A weak
      // track cannot outrank a clean sequence of full-contrast exposures.
      if(chain.length<4 || span<Math.max(10,5*chain[middle].point.pulse.radius) ||
         crosswise || median<12 || !chain.every(h=>h.point.pulse.clean)) return 0;
      return Math.min(16,median)+chain.length;
    }
    if(supported && isolated>=1 && span>Math.max(6,2.5*chain[middle].point.pulse.radius) && median>=10)
      return median+3*chain.length+4;
    if(span<Math.max(7,4*chain[middle].point.pulse.radius) || crosswise>chain.length*.27 ||
       isolated<Math.min(3,Math.ceil(chain.length*.46)) || median<13 || (chain.length===3 && median<27))return 0;
    return median+2.2*chain.length+1.5*Math.min(4,aligned);
  }

  function centeredTracks(frames) {
    const accepted=frames.map(()=>null),strength=new Float32Array(frames.length);
    // A 25 Hz recording converted to 60 Hz can span two or three frames
    // per exposure. An occasional repeat at 25/30 Hz, however, can be a
    // held frame. Keep its original timing when measuring velocity.
    const times=frames.map(f=>{
      const last=f.copies?.at(-1);
      return last>f.t && f.copies[0]-f.t<1/42 && last-f.t<.06 ? (f.t+last)/2 : f.t;
    });
    // Only the last two layers can be parents. Keep at most seven measured
    // exposures per hypothesis, including timestamps across a missed frame.
    const layers=[new Map(),new Map(),new Map()];
    for(let i=0;i<frames.length;i++) {
      const layer=layers[i%3];layer.clear();
      for(let j=Math.max(0,i-2);j<i;j++) {
        const dt=times[i]-times[j];
        if(dt<=0 || dt>.14)continue;
        for(const before of frames[j].pulses)for(const point of frames[i].pulses) {
          const a=before.pulse,b=point.pulse,dx=b.x-a.x,dy=b.y-a.y,d=Math.hypot(dx,dy);
          if(d<.45 || d>2+3400*dt)continue;
          let best=null,score=-Infinity;
          for(const h of layers[j%3].get(before)||[]) {
            const err=Math.hypot(dx-h.vx*dt,dy-h.vy*dt),clear=Math.min(a.score,b.score)>22;
            // A rapidly approaching ball can have appreciable perspective
            // acceleration between consecutive exposures.
            // A close ball can traverse and accelerate across more pixels. Its
            // measured radius sets a projection scale when the network agrees.
            const scale=point.support && before.support ? Math.min(a.radius,b.radius) : 0;
            const gate=1.15+(780+480*scale)*dt*(dt+h.dt)+((clear || scale) ? .46 : .14)*d;
            if(err>gate)continue;
            const merit=Math.min(6,h.chain.length)+Math.min(1,h.average/28)-err/gate;
            if(merit>score){best=h;score=merit;}
          }
          const chain=best?best.chain.slice(-6):[{i:j,point:before}];
          chain.push({i,point});
          const average=chain.reduce((sum,h)=>sum+h.point.pulse.score,0)/chain.length;
          if(!layer.has(point))layer.set(point,[]);
          layer.get(point).push({chain,average,dt,vx:dx/dt,vy:dy/dt});
          const rank=chainStrength(chain);
          for(const h of chain)if(rank>strength[h.i]) {accepted[h.i]=h.point;strength[h.i]=rank;}
        }
      }
    }
    return accepted;
  }

  // A slowly travelling or partially covered ball need not clear its own image
  // in a single exposure. Preserve a conventional track when repeated disc
  // measurements or both neural and temporal evidence corroborate its motion.
  function corroboratedTrack(frames,chosen,centered,width) {
    const evidence=chosen.map((p,i)=>{
      if(!p)return null;
      const pulse=frames[i].pulses.find(q=>!q.pulse.weak && Math.hypot(q.x-p.x,q.y-p.y)<Math.max(width*.0035,p.radius||0));
      return {p,pulse:pulse?.pulse};
    });
    return evidence.map((current,i)=>{
      if(!current)return null;
      const run=[current];
      for(const dir of [-1,1]) {
        let last=current.p,prev=null,lastT=frames[i].t,prevT=0;
        for(let j=i+dir;frames[j] && Math.abs(frames[j].t-frames[i].t)<.29;j+=dir) {
          const dt=Math.abs(frames[j].t-lastT);
          if(dt>.085)break;
          const sample=evidence[j];if(!sample)continue;
          const p=sample.p,dx=p.x-last.x,dy=p.y-last.y,d=Math.hypot(dx,dy);
          if(d>width*(.014+2.7*dt))break;
          if(prev) {
            const ratio=dt/Math.abs(prevT-lastT);
            if(Math.hypot(dx-ratio*(last.x-prev.x),dy-ratio*(last.y-prev.y))>width*(.005+2.2*dt*dt)+d*.44)break;
          }
          // A separate strongly moving object already explains this exposure.
          const other=centered[j];
          if(other && Math.hypot(other.x-p.x,other.y-p.y)>Math.max(width*.012,2*(p.radius||0)))break;
          run.push(sample);prev=last;prevT=lastT;last=p;lastT=frames[j].t;
        }
      }
      if(run.length<3 || !hasMotionSupport(frames,chosen,i,width))return null;
      const sizes=run.map(s=>s.p.diameterPx).filter(Number.isFinite).sort((a,b)=>a-b);
      const middle=sizes[sizes.length>>1];
      const discs=sizes.filter(d=>d>middle*.78 && d<middle*1.28).length;
      const agreement=run.filter(s=>s.pulse && s.p.appearance>=22).length;
      const neural=run.filter(s=>s.p.confidence>=.72 && s.p.appearance>=35 && s.pulse?.clean && s.pulse.score>=13).length;
      const discTrack=discs>=2 && (agreement>=2 || run.some(s=>s.p.confidence>=.7));
      const repeatedShape=discs>=1 && agreement>=4 && agreement>=.7*run.length;
      if(discTrack || repeatedShape || (neural>=2 && agreement>=3))return current.p;
      return null;
    });
  }

  // Three independently measured, similarly sized circles in motion can seed a
  // track even while the single-centre heatmap attends to a different object.
  function measuredDiscs(frames,width) {
    const discs=frames.map(f=>f.choices.filter(p=>p.diameterPx && p.appearance>=38 &&
      f.spots.some(q=>Math.hypot(q.x-p.x,q.y-p.y)<width*.003)));
    const found=frames.map(()=>null);
    for(let i=0;i<discs.length;i++)for(const a of discs[i]) {
      for(let j=i+1;j<=i+2 && discs[j];j++)for(const b of discs[j]) {
        if(Math.abs(a.diameterPx/b.diameterPx-1)>.24)continue;
        for(let k=j+1;k<=j+2 && discs[k];k++)for(const c of discs[k]) {
          const dt=frames[k].t-frames[j].t,ratio=dt/(frames[j].t-frames[i].t);
          if(dt>.1 || Math.abs(c.diameterPx/b.diameterPx-1)>.24)continue;
          const dx=c.x-b.x,dy=c.y-b.y,travel=Math.hypot(dx,dy);
          if(Math.hypot(c.x-a.x,c.y-a.y)<1.25*b.diameterPx || travel>width*2.5*dt)continue;
          if(Math.hypot(dx-(b.x-a.x)*ratio,dy-(b.y-a.y)*ratio)>width*.0028+.35*travel)continue;
          found[i]=a;found[j]=b;found[k]=c;
        }
      }
    }
    return found;
  }

  // Follow compact bright discs through the top of a lob or a foreshortened
  // passage. Each extension starts with two confirmed centres and requires a
  // measured local maximum on every new exposure.
  function extendTracks(frames,anchors,width) {
    const recovered=frames.map(()=>null),errors=frames.map(()=>Infinity);
    for(let i=0;i<frames.length;i++)for(const direction of [-1,1]) {
      let j=i-direction;
      if(!anchors[i] || !anchors[j])continue;
      let prev=anchors[j],current=anchors[i],lastTime=frames[i].t,interval=lastTime-frames[j].t;
      for(j=i+direction;frames[j] && !anchors[j] && Math.abs(frames[j].t-frames[i].t)<.24;j+=direction) {
        const dt=frames[j].t-lastTime;
        if(Math.abs(dt)>.075)break;
        const vx=(current.x-prev.x)*dt/interval,vy=(current.y-prev.y)*dt/interval;
        const gate=width*(.0025+2*dt*dt)+.32*Math.hypot(vx,vy);
        let best=null,error=Infinity;
        for(const spot of frames[j].spots) {
          const d=Math.hypot(spot.x-current.x-vx,spot.y-current.y-vy)/gate;
          if(d<1 && d<error) {best=spot;error=d;}
        }
        if(!best)break;
        if(error<errors[j]) {recovered[j]=best;errors[j]=error;}
        prev=current;current=best;lastTime=frames[j].t;interval=dt;
      }
    }
    return recovered;
  }

  function withMatchingMeasurement(point,choices,width) {
    // The rank of a streak is an appearance score. Only a coincident network
    // detection supplies confidence, and only a separately measured disc
    // supplies its diameter; exposure length is never used as ball size.
    let best=null,dist=Infinity;
    for(const c of choices) {
      const d=Math.hypot(c.x-point.x,c.y-point.y);
      if(d<dist && d<Math.max(width*.0035,point.radius)) {best=c;dist=d;}
    }
    const disc=point.pulse.ratio<1.6 && best?.diameterPx;
    return {...point,confidence:best?.confidence,appearance:point.pulse.score,
      diameterPx:disc?best.diameterPx:null,diameterSigmaPx:disc?best.diameterSigmaPx:null};
  }

  function recordExposure(observed,frame,point) {
    for(const t of [frame.t,...frame.copies]) {
      if(!point) observed.delete(t);
      else observed.set(t,{...point,t,...(t===frame.t?{}:{duplicateExposure:true})});
    }
  }

  // A chain of bright pixels sometimes continues onto a shirt or racket.
  // Recheck only measured features of this exposure, using the original
  // neighbouring observations. Newly recovered points cannot extend a track.
  function reviewExposure(frames,anchors,i,width,stationary) {
    const f=frames[i],old=anchors[i],a=anchors[i-1],b=anchors[i+1];
    const left=f.t-frames[i-1].t,right=frames[i+1].t-f.t;
    if(left<=0 || right<=0 || Math.max(left,right)>.075) return old;
    const distance=(p,q)=>Math.hypot(p.x-q.x,p.y-q.y);
    const near=(p,q)=>p && q && distance(p,q)<Math.max(.0035*width,p.radius||0);
    const reliable=p=>p && (p.confidence>=.65 || p.pulse?.clean && !p.pulse.weak && p.pulse.score>=17);
    const moving=(p,q,dt)=>p && q && distance(p,q)>width*.004 && distance(p,q)<width*(.008+3.4*dt);
    const measured=p=>p.pulse?withMatchingMeasurement(p,f.choices,width):p;
    // At a turn, the two heatmaps and a clean transient can agree on a ball
    // far from the straight path. Require motion on a separate exposure too.
    const mid=f.midpoint;
    if(mid?.confidence>=.65 && !near(old,mid) && (!reliable(old) || old.pulse?.wide) &&
       f.choices.some(p=>p.confidence>=.46 && near(p,mid))) {
      const pulse=f.pulses.find(p=>p.pulse.clean && !p.pulse.weak && !p.pulse.wide && p.pulse.score>=14 && near(p,mid));
      if(pulse && !stationary(pulse,i)) {
        const spot=f.spots.some(q=>near(pulse,q));
        for(const j of [i-1,i+1]) {
          const other=frames[j].midpoint,dt=Math.abs(f.t-frames[j].t);
          if(reliable(anchors[j]) && moving(mid,anchors[j],dt) ||
             spot && other?.confidence>=.65 && moving(mid,other,dt)) return measured(pulse);
        }
      }
    }
    // One missing or displaced centre between two observations. Check
    // velocity on either side, or independent motion under the neural peak.
    const jump=old && a?.pulse && b?.pulse && Math.min(distance(old,a),distance(old,b))>width*.075;
    if((jump || reliable(a) && reliable(b)) && moving(a,b,left+right)) {
      const vx=(b.x-a.x)/(left+right),vy=(b.y-a.y)/(left+right);
      const target={x:a.x+vx*left,y:a.y+vy*left};
      const gate=width*(.0025+1.4*left*right)+.17*Math.min(left,right)*Math.hypot(vx,vy);
      if(old && distance(old,target)<2*gate) return old;
      const agrees=(p,q)=>p && q && q.t>p.t && q.t-p.t<.075 &&
        Math.hypot(q.x-p.x-vx*(q.t-p.t),q.y-p.y-vy*(q.t-p.t))<width*.003+.5*Math.hypot(vx,vy)*(q.t-p.t);
      const flow=agrees(anchors[i-2],a) || agrees(b,anchors[i+2]);
      let best=null,error=gate;
      for(const p of [...f.choices,...f.pulses,...f.spots]) {
        const d=distance(p,target);
        if(d>=error || !(p.confidence>=.30 || p.appearance>=35 || p.spot>=33 ||
           (p.pulse?.clean && !p.pulse.weak && p.pulse.score>=11))) continue;
        if(!flow && !(p.confidence>=.50 && f.pulses.some(q=>near(p,q)))) continue;
        if(!stationary(p,i)) {best=p;error=d;}
      }
      if(best) return measured(best);
    }
    // At a track end, allow one step only from two corroborated detections.
    // An opposing reliable observation may signal an impact instead.
    // A compact transient corroborated by a bright spot already has two
    // independent measurements. Do not let a one-sided prediction replace it.
    const confirmed=old?.pulse?.clean && f.spots.some(q=>q.spot>=33 && near(old,q));
    if(!confirmed && !old?.confidence && !old?.diameterPx) for(const dir of [-1,1]) {
      const q=anchors[i+dir],r=anchors[i+2*dir];
      if(reliable(anchors[i-dir]) || !reliable(q) || !reliable(r) || !moving(q,r,Math.abs(q.t-r.t))) continue;
      const dual=(p,j)=>p.confidence>=.55 || frames[j].midpoint?.confidence>=.65 && near(p,frames[j].midpoint);
      if(!dual(q,i+dir) || !dual(r,i+2*dir)) continue;
      const dt=f.t-q.t,ratio=dt/(q.t-r.t);
      if(!(ratio>=.55 && ratio<=1.8)) continue;
      const target={x:q.x+(q.x-r.x)*ratio,y:q.y+(q.y-r.y)*ratio};
      const gate=width*(.002+dt*dt)+.17*distance(q,target);
      if(old && distance(old,target)<gate*2.7) continue;
      let best=null,error=gate;
      for(const p of [...f.choices,...f.pulses]) {
        if(!(p.confidence>.32 || p.pulse?.clean && !p.pulse.weak && !p.pulse.wide && p.pulse.score>=8))continue;
        const d=distance(p,target);
        if(d<error && !stationary(p,i)) {best=p;error=d;}
      }
      if(best) return measured(best);
    }
    if(!old?.confidence && old?.pulse && !old.pulse.clean && old.pulse.score<12 &&
       !f.spots.some(q=>distance(old,q)<width*.005 && q.spot>=33)) {
      if(!a || !b || distance(old,a)>=width*(.008+1.5*left) || distance(old,b)>=width*(.008+1.5*right)) return null;
    }
    return old;
  }

  // A high-confidence reflection can replace the primary peak for several
  // exposures. Use measured motion on BOTH sides of a short interruption to
  // reconsider alternatives. The chord is a search window only. Never emit it.
  function recoverOcclusions(frames,observed,width) {
    const anchors=frames.map(f=>observed.get(f.t));
    const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
    function stationary(p,i) {
      let repeats=0;
      for(let j=Math.max(0,i-3);j<=Math.min(i+3,frames.length-1);j++) {
        if(i===j || Math.abs(frames[i].t-frames[j].t)>.14) continue;
        const fixed=q=>distance(p,q)<=Math.max(.9,width*.0018);
        if((frames[j].choices.some(fixed) || frames[j].spots.some(fixed)) && ++repeats>=2) return true;
      }
      return false;
    }
    for(let i=1;i+3<frames.length;i++) {
      const a=anchors[i-1],b=anchors[i],left=frames[i].t-frames[i-1].t;
      if(!a || !b || left<=0 || left>.075 || distance(a,b)<width*.003) continue;
      const next=anchors[i+1],ratio=(frames[i+1].t-frames[i].t)/left;
      if(next && Math.hypot(next.x-b.x-ratio*(b.x-a.x),next.y-b.y-ratio*(b.y-a.y))<
           width*.0025+.3*ratio*distance(a,b)) continue;
      for(let j=i+2;j<=i+7 && j+1<frames.length;j++) {
        const span=frames[j].t-frames[i].t;
        if(span>.16) break;
        const c=anchors[j],d=anchors[j+1],right=frames[j+1].t-frames[j].t;
        if(!c || !d || right<=0 || right>.075 || span<=0 || distance(c,d)<width*.003) continue;
        const vx=(c.x-b.x)/span,vy=(c.y-b.y)/span,speed=Math.hypot(vx,vy);
        if(speed>3.6*width || speed*span<width*.009) continue;
        // The two velocities must separately support the same passage. A turn
        // or an impulse at a racket or table must not be straightened out.
        function agrees(p,q,dt) {
          const dx=q.x-p.x,dy=q.y-p.y;
          return dx*vx+dy*vy>.72*speed*distance(p,q) &&
            Math.hypot(dx-vx*dt,dy-vy*dt)<width*.0025+.42*speed*dt;
        }
        if(!agrees(a,b,left) || !agrees(c,d,right)) continue;
        let changed=false;
        for(let k=i+1;k<j;k++) {
          const frame=frames[k],dt=frame.t-frames[i].t,old=anchors[k];
          const expected={x:b.x+vx*dt,y:b.y+vy*dt};
          const gate=width*(.0035+1.7*dt*(span-dt))+.12*speed*Math.min(left,right);
          if(old && distance(old,expected)<=gate && !stationary(old,k)) continue;
          let best=null,error=gate;
          for(const p of [...frame.choices,...frame.spots,...frame.pulses]) {
            const delta=distance(p,expected);
            if(delta>=error || !(p.confidence>=.30 || p.appearance>=22 || p.spot>=33 ||
               (p.pulse?.clean && !p.pulse.weak && p.pulse.score>=14)) || stationary(p,k)) continue;
            best=p;error=delta;
          }
          // A plausible acceleration can bend a true track away from its
          // chord. Remove only clear jumps or a recurrent fixed highlight.
          if(old && distance(old,expected)<3*gate && !stationary(old,k)) continue;
          if(!old && !best) continue;
          const point=best?.pulse ? withMatchingMeasurement(best,frame.choices,width) : best;
          recordExposure(observed,frame,point);
          changed=true;
        }
        // Recovered observations cannot become anchors for further extensions.
        if(changed) {i=j;break;}
      }
    }
    for(let i=1;i+1<frames.length;i++) {
      const f=frames[i];
      if(!f.centered || observed.get(f.t)!==anchors[i]) continue;
      const point=reviewExposure(frames,anchors,i,width,stationary);
      if(point!==anchors[i]) recordExposure(observed,f,point);
    }
  }

  // Trace the best sequence, including an explicit gap. A gap emits no point.
  // A second-order motion penalty can be exceeded at a bounce or racket contact.
  // Match independent causal and centred predictions to a short measured track.
  // The time-normalized displacement check permits depth motion and small curvature.
  function reconcileCentres(frames,path,width) {
    const observed=new Map(path.map(p=>[p.t,p]));
    const original=frames.map(f=>observed.get(f.t));
    const middle=frames.map(f=>f.midpoint);
    const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
    const same=(a,b)=>a && b && distance(a,b)<=Math.max(width*.0035,b.radius||0);
    for(let i=0;i<frames.length;i++) {
      const p=middle[i];
      if(!p || same(p,original[i]))continue;
      const indices=[i];
      for(const sign of [-1,1]) {
        let last=i,older=null;
        for(let j=i+sign;j>=0 && j<frames.length && Math.abs(frames[j].t-frames[i].t)<=.20;j+=sign) {
          const point=middle[j],dt=frames[j].t-frames[last].t;
          if(!point || Math.abs(dt)>.09 || distance(middle[last],point)>width*(.010+2.5*Math.abs(dt)))break;
          if(older!==null) {
            const q=middle[last],a=middle[older],ratio=dt/(frames[last].t-frames[older].t);
            const err=Math.hypot(point.x-q.x-ratio*(q.x-a.x),point.y-q.y-ratio*(q.y-a.y));
            if(err>width*(.003+1.8*dt*dt)+distance(point,q)*.28)break;
          }
          indices.push(j);older=last;last=j;
        }
      }
      if(indices.length<3)continue;
      indices.sort((a,b)=>a-b);
      const span=distance(middle[indices[0]],middle[indices.at(-1)]);
      if(span<width*.007)continue;
      const before=indices[indices.indexOf(i)-1],after=indices[indices.indexOf(i)+1];
      if(before!==undefined && after!==undefined) {
        const q=middle[before],r=middle[after],ratio=(frames[after].t-frames[i].t)/(frames[i].t-frames[before].t);
        if(Math.hypot(r.x-p.x-ratio*(p.x-q.x),r.y-p.y-ratio*(p.y-q.y))>width*.0035+.36*distance(p,r))continue;
      }
      const neighbours=indices.filter(j=>j!==i);
      const anchored=neighbours.filter(j=>same(middle[j],original[j])).length;
      const dual=indices.filter(j=>frames[j].choices.some(q=>q.confidence>=.46 && same(middle[j],q))).length;
      const hasPulse=j=>frames[j].pulses.some(q=>q.pulse?.clean && !q.pulse.weak && same(middle[j],q));
      const silhouettes=indices.filter(hasPulse).length;
      const corroborated=indices.length>=4 && dual>=Math.ceil(indices.length*.65) && silhouettes>=2;
      const clear=indices.filter(j=>hasPulse(j) && middle[j].confidence>=.68).length;
      const repeatedPulse=silhouettes>=3 && silhouettes>=Math.ceil(.75*indices.length) && clear>=2;
      if(original[i]) {
        if(before!==undefined && after!==undefined && same(middle[before],original[before]) && same(middle[after],original[after]) && hasPulse(i)) {
          observed.set(frames[i].t,{...p,t:frames[i].t});
          for(const t of frames[i].copies)observed.set(t,{...p,t,duplicateExposure:true});
          continue;
        }
        if(!corroborated || dual<3 || !frames[i].choices.some(q=>q.confidence>=.46 && same(p,q)))continue;
        if(frames[i].choices.some(q=>q.confidence>=.46 && same(original[i],q)))continue;
      } else if(!(anchored>=2 || corroborated || repeatedPulse))continue;
      observed.set(frames[i].t,{...p,t:frames[i].t});
      for(const t of frames[i].copies)observed.set(t,{...p,t,duplicateExposure:true});
    }
    recoverOcclusions(frames,observed,width);
    return [...observed.values()].sort((a,b)=>a.t-b.t);
  }

  // Filter after delayed and centred detections have joined their exposure.
  // At high frame rates the original peak normally bypasses path scoring.
  // If that peak belonged to another table, use the best eligible network
  // alternative at the same threshold as the primary BallNet detection.
  function onSelectedTable(row) {
    if(!row.acceptBall) return row;
    const candidates=(row.candidates || []).filter(row.acceptBall);
    let primary=row.primary;
    if(primary && !row.acceptBall(primary)) {
      primary=null;
      for(const c of candidates) {
        if(!c.temporalCenter && c.confidence>=.46 && (!primary || c.confidence>primary.confidence)) primary=c;
      }
    }
    return {...row,primary,candidates};
  }

  function resolve(rows,width) {
    const frames=[];
    for(const source of rows) {
      if(source.duplicate && frames.length) {frames.at(-1).copies.push(source.t);continue;}
      const row=onSelectedTable(source);
      frames.push({t:row.t,original:row.primary,choices:candidates(row,width),
        midpoint:(row.candidates||[]).find(p=>p.temporalCenter),
        spots:(row.candidates||[]).filter(p=>p.spot),centered:!!row.centered,pulses:(row.candidates||[]).filter(p=>p.pulse),copies:[]});
    }
    let previous=[];
    const layers=[];
    for(let i=0;i<frames.length;i++) {
      const {t,choices}=frames[i];
      const dt=i?t-frames[i-1].t:0, last=previous;
      previous=[...choices,null].map(point=>{
        const lowRatePair=dt>=1/42 && dt<=1/12;
        const shape=point?Math.min(2.3,(point.appearance||0)/49)*(lowRatePair ? 2 : 1):0;
        const confidence=point?.confidence || 0;
        // A weak heatmap alone must not fill an empty interval.
        const emission=point ? shape+1.55*confidence+(point.primary ? .22 : 0)-1.05 : 0;
        let score=i?-Infinity:emission, parent=-1;
        for(let j=0;j<last.length;j++) {
          const prior=last[j],a=prior.point,b=point;
          let cost=0;
          if(a && b) {
            const d=Math.hypot(b.x-a.x,b.y-a.y)/width;
            if(dt<=0 || dt>.15 || d>.014+3.6*dt) continue;
            cost=.51-1.5*d/(.013+2*dt);
            // At lower camera rates a nearly motionless marking on a player
            // can outscore a blurred travelling ball over many exposures.
            if(lowRatePair) {
              const gate=Math.max(width*.002,.75*Math.min(a.radius||2,b.radius||2));
              cost-=2.6*Math.max(0,1-d*width/gate);
            }
            const prev=i>1?layers[i-2][prior.parent]?.point:null;
            if(prev) {
              const ratio=dt/(frames[i-1].t-frames[i-2].t);
              const err=Math.hypot(b.x-a.x-ratio*(a.x-prev.x),b.y-a.y-ratio*(a.y-prev.y))/width;
              cost+=.6-Math.min(1.9,err/(.003+.24*dt));
            }
          } else if(a || b) cost=-1.05;
          const candidate=prior.score+cost+emission;
          if(candidate>score) {score=candidate;parent=j;}
        }
        return {point,score,parent};
      });
      layers.push(previous);
    }
    if(!layers.length) return [];
    let k=0;
    for(let j=1;j<previous.length;j++) if(previous[j].score>previous[k].score) k=j;
    const chosen=new Array(frames.length);
    for(let i=layers.length-1;i>=0;i--) {
      const node=layers[i][k];
      chosen[i]=node.point;k=node.parent;
    }
    const centered=frames.some(f=>f.centered)?centeredTracks(frames):null;
    // A slower foreground feature must not displace a corroborated ball already
    // visible on adjacent exposures. Keep that comparison independent of the
    // longer temporal baseline.
    const hasWide=centered && frames.some(f=>f.pulses.some(p=>p.pulse.wide));
    const narrow=hasWide?centeredTracks(frames.map(f=>({...f,pulses:f.pulses.filter(p=>!p.pulse.wide)}))):centered;
    const corroborated=centered?corroboratedTrack(frames,chosen,narrow,width):null;
    // When the regular track has a gap, three independent model peaks and
    // clean temporal centres can corroborate a short, accelerating passage.
    const supported=centered?centeredTracks(frames.map(f=>{
      const peaks=f.choices.filter(p=>p.confidence>=.30),pulses=[];
      for(const p of f.pulses) {
        if(!p.pulse.clean || p.pulse.wide)continue;
        const q=peaks.find(q=>Math.hypot(q.x-p.x,q.y-p.y)<Math.max(width*.003,p.radius*.85));
        if(q)pulses.push({...p,support:q.confidence});
      }
      return {t:f.t,copies:f.copies,pulses};
    })):null;
    const measured=centered?measuredDiscs(frames,width):null;
    const extended=centered?extendTracks(frames,centered.map((p,i)=>p || corroborated[i] || measured[i]),width):null;
    const path=[];
    for(let i=0;i<frames.length;i++) {
      const frame=frames[i], first=Math.max(0,i-5), last=Math.min(frames.length,i+6);
      let repeats=0,largeDiscs=0,fastCopies=0,temporalFrames=0;
      const intervals=[];
      for(let j=first;j<last;j++) {
        if(frames[j].centered && frames[j].pulses.length) temporalFrames++;
        if(frames[j].copies.length) {
          repeats++;if(frames[j].copies[0]-frames[j].t<1/42)fastCopies++;
        }
        if(j>first) intervals.push(frames[j].t-frames[j-1].t);
        const p=chosen[j];
        if(p?.appearance>42 && p.radius>width*.009 && p.confidence>=.46) largeDiscs++;
      }
      intervals.sort((a,b)=>a-b);
      const cadence=intervals[Math.floor(intervals.length/2)];
      const lowRate=intervals.length>=4 && cadence>=1/42 && cadence<=1/12;
      // The single-centre heatmap is calibrated on small fast balls. Prefer it
      // unless exposures repeat, the source cadence is low, or large discs agree
      // with the network, where an independent appearance track is warranted.
      const enhanced=lowRate || repeats>=Math.ceil((last-first)*.27) || largeDiscs>=Math.ceil((last-first)*.55);
      let p=enhanced?chosen[i]:frame.original;
      // Broadcasts often repeat each exposure two or three times. Once most
      // distinct frames have before/after measurements, use the actual cadence
      // even though the container timestamps are spaced only 16 ms apart.
      const haveTemporal=fastCopies<Math.ceil((last-first)*.27) || temporalFrames>=(last-first)/2;
      if(centered && lowRate && haveTemporal && frames.slice(first,last).some(f=>f.centered)) {
        if(corroborated[i] && !narrow[i])p=corroborated[i];
        else if(centered[i])p=withMatchingMeasurement(centered[i],frame.choices,width);
        else p=corroborated[i] || measured[i] || extended[i] ||
          (supported[i] && withMatchingMeasurement(supported[i],frame.choices,width));
        if(!p)continue;
      } else {
        if(!p || (!p.primary && !(p.appearance>=22) && !(p.confidence>=.46)))continue;
        if(lowRate && !hasMotionSupport(frames,chosen,i,width))continue;
      }
      path.push({...p,t:frame.t});
      for(const t of frame.copies) path.push({...p,t,duplicateExposure:true});
    }
    return reconcileCentres(frames,path,width);
  }
  // Recover a size only from visible sharp edges of a nearly circular disc.
  // Robust angular fitting allows a net thread or a table stripe to intersect it.
  function discSize(frame,cx,cy,seed) {
    if(!(seed>=3) || !Number.isFinite(cx+cy+seed)) return null;
    const {data,width,height}=frame, n=24;
    const pixel=4*(Math.round(cy)*width+Math.round(cx));
    if(data[pixel]>=250 && data[pixel+1]>=250 && data[pixel+2]>=250) return null;
    const lim=Math.ceil(2.2*seed+3), step=.5;
    if(cx<=lim+2 || cy<=lim+2 || cx+lim+2>=width || cy+lim+2>=height) return null;
    function luma(x,y) {
      const xx=Math.floor(x),yy=Math.floor(y),fx=x-xx,fy=y-yy,i=(yy*width+xx)*4,j=i+width*4;
      const at=k=>data[k]*.299+data[k+1]*.587+data[k+2]*.114;
      return (at(i)*(1-fx)+at(i+4)*fx)*(1-fy)+(at(j)*(1-fx)+at(j+4)*fx)*fy;
    }
    const median=arr=>{const s=arr.slice().sort((a,b)=>a-b),i=s.length>>1;return s.length%2?s[i]:(s[i-1]+s[i])/2;};
    const edges=[];
    for(let j=0;j<n;j++) {
      const angle=j*2*Math.PI/n,dx=Math.cos(angle),dy=Math.sin(angle), samples=[];
      for(let r=0;r<=lim;r+=step) samples.push(luma(cx+r*dx,cy+r*dy));
      const darkening=k=>(samples[k-2]-samples[k+2])/2;
      let kBest=0,sBest=0;
      for(let k=Math.max(4,Math.floor(seed*.40/step));k<samples.length-5;k++) {
        const s=darkening(k);
        if(s>sBest) {sBest=s;kBest=k;}
      }
      if(sBest<7 || samples[kBest-4]-samples[kBest+4]<24) continue;
      const a=darkening(kBest-1),b=darkening(kBest+1),den=a+b-2*sBest;
      const delta=den<-.01 ? Math.max(-.5,Math.min(.5,(a-b)/(2*den))) : 0;
      const r=(kBest+delta)*step;
      // The peak gradient alone can still outline a slowly fading streak.
      // Contrast divided by gradient estimates its transition width in pixels.
      const contrast=Math.max(...samples.slice(0,kBest-2))-Math.min(...samples.slice(kBest+2));
      edges.push({j,x:r*dx,y:r*dy,width:contrast/sBest});
    }
    if(edges.length<18) return null;
    let ox=0,oy=0,r=median(edges.map(p=>Math.hypot(p.x,p.y)));
    let kept=[];
    for(let pass=0;pass<4;pass++) {
      const rows=edges.map(p=>{
        const x=p.x-ox,y=p.y-oy,d=Math.hypot(x,y);
        return {...p,dx:x/d,dy:y/d,offset:d-r};
      });
      const dev=median(rows.map(p=>Math.abs(p.offset)));
      const gate=Math.min((pass? .27:.48)*r+1,Math.max(1.3,dev*2.8));
      kept=rows.filter(p=>Math.abs(p.offset)<=gate);
      if(kept.length<18) return null;
      // Recenter by opposed arc radii. Opposites cancel the radius itself.
      const byAngle=new Map(kept.map(p=>[p.j,p]));
      let xx=0,xy=0,yy=0,bx=0,by=0,pairs=0;
      for(let j=0;j<n/2;j++) {
        const a=byAngle.get(j),b=byAngle.get(j+n/2);
        if(!a || !b) continue;
        const z=(a.offset-b.offset)/2,dx=(a.dx-b.dx)/2,dy=(a.dy-b.dy)/2;
        xx+=dx*dx;xy+=dx*dy;yy+=dy*dy;bx+=dx*z;by+=dy*z;pairs++;
      }
      const det=xx*yy-xy*xy;
      if(pairs<8 || det<1) return null;
      ox+=(yy*bx-xy*by)/det;oy+=(xx*by-xy*bx)/det;
      r=median(kept.map(p=>Math.hypot(p.x-ox,p.y-oy)));
    }
    if(r<3.3 || Math.hypot(ox,oy)>Math.max(3.4,r*.38) || r>seed*1.98) return null;
    if(kept.filter(p=>p.width>Math.max(3.6,.6*r)).length>kept.length/4) return null;
    const residuals=kept.map(p=>Math.abs(Math.hypot(p.x-ox,p.y-oy)-r)).sort((a,b)=>a-b);
    const p90=residuals[Math.floor(residuals.length*.90)],d=2*r;
    if(median(residuals)>.55+.035*r || p90>.85+.08*r) return null;
    return {x:cx+ox,y:cy+oy,diameterPx:d,diameterSigmaPx:Math.max(1.4,.09*d,2.5*p90)};
  }

  const api={resolve,discSize};
  if(typeof window!=='undefined') window.RubberVideoBallPath=api;
  if(typeof module==='object' && module.exports) module.exports=api;
})();
