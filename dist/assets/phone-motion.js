/* Phone IMU tracking, with position relative to calibration or recentering.
   Coordinates are the table's +X toward the far end, +Y left and +Z up.
   Sensor axes are fixed to the physical device, independent of screen rotation.
   Orientation and motion timestamps must share one monotonic clock in seconds.
   https://www.w3.org/TR/orientation-event/#worked-example
*/
(() => {
  'use strict';

  const DEG=Math.PI/180, G=9.80665, calibrationSeconds=1.2, maxStep=.22;
  // Bound unanchored turning. A stationary phone can retain its last
  // orientation indefinitely because the browser may publish only on change.
  const maxGyroPrediction=.35, gyroNoise=.35, maxGyroRate=4000;
  const settleSeconds=.18, restWindow=.25, quietGyro=3, gyroBiasLimit=.8;
  const unbrakedQuietSeconds=1;
  // Endpoint refinement is for short, continuously sampled strokes.
  const maxStrokeSeconds=2.5, maxStrokeStep=.05, maxEndpointShift=.08;
  const zero=()=>[0,0,0];
  const norm=v=>Math.hypot(...v);
  const dot=(a,b)=>a.reduce((sum,x,i)=>sum+x*b[i],0);
  const scale=(v,k)=>v.map(x=>x*k);
  const minus=(a,b)=>a.map((x,i)=>x-b[i]);
  const add=(a,b)=>a.map((x,i)=>x+b[i]);
  const xyz=obj=>obj && [obj.x,obj.y,obj.z].every(Number.isFinite)?[obj.x,obj.y,obj.z]:null;

  // Columns of intrinsic Rz(alpha) Rx(beta) Ry(gamma), device to Earth.
  function orientationAxes(e) {
    if(!e || ![e.alpha,e.beta,e.gamma].every(Number.isFinite)) return null;
    const a=e.alpha*DEG,b=e.beta*DEG,c=e.gamma*DEG;
    const ca=Math.cos(a),sa=Math.sin(a),cb=Math.cos(b),sb=Math.sin(b),cc=Math.cos(c),sc=Math.sin(c);
    return [
      [ca*cc-sa*sb*sc,sa*cc+ca*sb*sc,-cb*sc],
      [-sa*cb,ca*cb,sb],
      [ca*sc+sa*sb*cc,sa*sc-ca*sb*cc,cb*cc]
    ];
  }
  function rotate(axes,v) {
    return axes[0].map((_,i)=>axes[0][i]*v[0]+axes[1][i]*v[1]+axes[2][i]*v[2]);
  }
  // Right-multiply by exp([omega_body]x dt). Unlike adding Euler angle
  // derivatives, this also works at a vertical or inverted paddle pose.
  function gyroStep(axes,rate,dt) {
    const magnitude=norm(rate);
    if(dt<=0 || magnitude<gyroNoise) return axes;
    return turnAbout(axes,scale(rate,1/magnitude),magnitude*DEG*dt);
  }
  function turnAbout(axes,[x,y,z],angle) {
    const s=Math.sin(angle),c=Math.cos(angle),k=1-c;
    return [[c+x*x*k,y*x*k+z*s,z*x*k-y*s],
      [x*y*k-z*s,c+y*y*k,z*y*k+x*s],
      [x*z*k+y*s,y*z*k-x*s,c+z*z*k]].map(axis=>rotate(axes,axis));
  }
  function interpolateAxes(start,end,fraction) {
    // The columns of startᵀ end describe the relative rotation in the first
    // device frame. Follow its short arc across Euler wrap and vertical poses.
    const m=end.map(axis=>start.map(base=>dot(base,axis)));
    const v=[m[1][2]-m[2][1],m[2][0]-m[0][2],m[0][1]-m[1][0]];
    const s=norm(v)/2, c=(m[0][0]+m[1][1]+m[2][2]-1)/2;
    if(s<1e-7)return c>0?start:null; // An exact half-turn has no unique direction.
    return turnAbout(start,scale(v,.5/s),Math.atan2(s,c)*fraction);
  }
  function rotationAngle(oldAxes,newAxes) {
    const trace=oldAxes.reduce((sum,axis,i)=>sum+dot(axis,newAxes[i]),0);
    return Math.acos(Math.max(-1,Math.min(1,(trace-1)*.5)))/DEG;
  }
  function restThreshold(sumSquares,samples,bias,floor) {
    if(!bias || !samples) return null;
    const rms=Math.sqrt(Math.max(0,sumSquares/samples-dot(bias,bias)));
    return Math.max(floor,3*rms);
  }
  function initialState() {
    return {status:'idle',reason:'idle',progress:0,position:zero(),positionBeforeCorrection:null,positionUncertain:false,
      velocity:zero(),acceleration:zero(),
      normal:[0,0,1],longAxis:[1,0,0],rightAxis:[0,-1,0],still:false,source:null,restThreshold:null,
      gyroAvailable:false,angularVelocity:null};
  }

  class Tracker {
    constructor() { this.stop(); }

    stop() {
      this.state=initialState();
      this.pose=null;
      this.anchor=null;
      this.poseAt=-Infinity;
      this.poseHistory=[];
      this.lastMotionAt=null;
      this.recentTurn=-Infinity;
      this.window=null;
      this.heading=null;
      this.restOffset=null;
      this.rebiasAfterMove=false;
      this.sign=1;
      this.linearBias=null;
      this.rawBias=null;
      this.gyroBias=zero();
      this.hasMeasuredTurn=false;
      this.headingCorrection=0;
      this.bodyRate=null;
      this.predictionTime=0;
      this.needAnchor=false;
      this.restSamples=[];
      this.quietFrom=null;
      this.peakSpeed=0;
      this.stroke=null;
      this.hold=null;
      this.prevA=null;
      return this.state;
    }

    start() {
      this.stop();
      this.state.status='calibrating';
      this.state.reason='waitingOrientation';
      return this.state;
    }

    recenter() {
      this.stroke=null;
      this.state.positionBeforeCorrection=null;
      this.state.positionUncertain=false;
      this.state.position=zero();
      this.state.velocity=zero();
      this.prevA=null;
      this.restSamples=[];
      this.quietFrom=null;
      this.peakSpeed=0;
      return this.state;
    }

    orientation(event,t) {
      if(this.state.status==='idle' || !Number.isFinite(t) || t<this.poseAt) return this.state;
      const axes=orientationAxes(event);
      const step=this.anchor && axes ? rotationAngle(this.anchor,axes) : 0;
      if(step>2.5 && t>this.poseAt && step/(t-this.poseAt)>4) this.recentTurn=t;
      this.anchor=axes;
      this.pose=axes;
      const held=this.hold?.pose;
      if(axes && held && this.hasMeasuredTurn && this.bodyRate && norm(this.bodyRate)<gyroBiasLimit &&
          Math.abs(t-this.lastMotionAt)<=maxStep && step<2.5 &&
          Math.hypot(...axes.map((axis,i)=>axis[2]-held[i][2]))<.026) {
        // A credible stationary gyro and unchanged gravity direction can
        // reject slow compass drift. Preserve its offset when the next stroke
        // begins, so the displayed racket does not jump to the drifted heading.
        let k=0;
        for(let i=1;i<3;i++) if(Math.abs(held[i][2])<Math.abs(held[k][2])) k=i;
        this.headingCorrection=Math.atan2(held[k][1],held[k][0])-Math.atan2(axes[k][1],axes[k][0]);
        this.pose=held;
      } else if(axes && this.headingCorrection) {
        const c=Math.cos(this.headingCorrection),s=Math.sin(this.headingCorrection);
        this.pose=axes.map(([x,y,z])=>[c*x-s*y,s*x+c*y,z]);
      }
      this.poseAt=t;
      this.predictionTime=0;
      this.needAnchor=false;
      const history=this.poseHistory;
      if(!axes) {
        history.length=0;
        return this.interrupt('waitingOrientation');
      }
      // Save the measured anchor at its own timestamp, before projecting any
      // late orientation forward to the latest motion callback.
      if(history.length && history.at(-1).t===t)history.pop();
      history.push({t,axes:this.pose});
      while(history.length>1 && (history[1].t<t-maxStep || history.length>96))history.shift();
      if(this.heading) {
        // Event delivery may be interleaved. Align a slightly delayed fused
        // pose to the latest motion sample using only that short interval.
        const lag=this.lastMotionAt-t;
        if(this.bodyRate && lag>0 && lag<=.08 && norm(this.bodyRate)>=gyroNoise) {
          this.pose=gyroStep(this.pose,this.bodyRate,lag);
          this.predictionTime=lag;
        }
        this.reportPose();
      } else if(this.state.reason==='waitingOrientation') {
        this.state.reason='waitingMotion';
      }
      return this.state;
    }

    toTable(v) {
      const [east,north]=this.heading;
      return [east*v[0]+north*v[1],-north*v[0]+east*v[1],v[2]];
    }

    reportPose() {
      [this.state.rightAxis,this.state.longAxis,this.state.normal]=this.pose.map(axis=>this.toTable(axis));
      this.state.angularVelocity=this.bodyRate ? this.toTable(rotate(this.pose,this.bodyRate)) : null;
      if(this.state.still && this.hold && this.bodyRate && norm(this.bodyRate)<gyroBiasLimit)
        this.state.angularVelocity=zero();
    }

    predictPose(gyro,t,dt) {
      const rate=gyro?minus(gyro,this.gyroBias):null;
      const previous=this.bodyRate;
      this.bodyRate=rate;
      const span=Math.max(0,Math.min(dt,t-this.poseAt));
      if(rate && norm(rate)>6) this.hasMeasuredTurn=true;
      const restingGyro=this.state.still && rate && norm(rate)<gyroBiasLimit;
      if(rate && span>0 && !this.needAnchor && !restingGyro) {
        // Use the mean rate after the fused pose if it fell inside this
        // interval. All rates are in body coordinates, in degrees per second.
        const mean=previous?rate.map((w,i)=>w+(previous[i]-w)*.5*span/dt):rate;
        if(norm(mean)>=gyroNoise) {
          const budget=Math.max(0,maxGyroPrediction-this.predictionTime),used=Math.min(budget,span);
          this.pose=gyroStep(this.pose,mean,used);
          this.predictionTime+=used;
          if(span>budget+1e-8) this.needAnchor=true;
        }
      }
      this.reportPose();
    }

    interrupt(reason) {
      this.stroke=null;
      this.state.positionBeforeCorrection=null;
      this.state.reason=reason;
      this.state.acceleration=zero();
      this.state.velocity=zero();
      this.state.still=false;
      if(reason==='waitingOrientation' || reason==='sampleGap') this.state.angularVelocity=null;
      this.prevA=null;
      this.restSamples=[];
      this.quietFrom=null;
      this.peakSpeed=0;
      this.hold=null;
      if(this.state.status==='calibrating') {
        this.window=null;
        this.state.progress=0;
      }
      return this.state;
    }

    calibrate(t,linear,raw,gyro,turnRate) {
      if(this.pose[2][2]<Math.cos(6*DEG)) return this.interrupt('faceUp');
      // The Z component of each device axis is vertical projected into that axis.
      const up=this.pose.map(axis=>axis[2]);
      const vertical=raw?dot(raw,up):0;
      const signedG=Math.sign(vertical)*G;
      // Some clients expose an empty total-acceleration sensor as an all-zero
      // vector even when their gravity-free sensor works.
      const usableRaw=raw && norm(raw)>1;
      if(!usableRaw && !linear) return this.interrupt('waitingMotion');
      const rawBias=usableRaw?minus(raw,scale(up,signedG)):null;
      if(turnRate>4 || (linear && norm(linear)>.6) || (rawBias && norm(rawBias)>1.1) ||
          (this.window && rotationAngle(this.window.pose,this.pose)>2)) {
        return this.interrupt('holdStill');
      }
      if(!this.window) this.window={start:t,pose:this.pose,samples:0,linear:zero(),nLinear:0,
        linearSquares:0,rawSquares:0,raw:zero(),nRaw:0,vertical:0,forward:zero(),gyro:zero(),nGyro:0};
      const w=this.window;
      w.samples++;
      w.forward=add(w.forward,this.pose[1]);
      if(linear){w.linearSquares+=dot(linear,linear);w.linear=add(w.linear,linear);w.nLinear++;}
      if(rawBias){w.rawSquares+=dot(rawBias,rawBias);w.raw=add(w.raw,rawBias);w.nRaw++;w.vertical+=vertical;}
      if(gyro){w.gyro=add(w.gyro,gyro);w.nGyro++;}
      this.state.progress=Math.min(1,(t-w.start)/calibrationSeconds,w.samples/12);
      this.state.reason='sampling';
      if(this.state.progress<1) return this.state;

      this.heading=scale(w.forward,1/Math.hypot(w.forward[0],w.forward[1])).slice(0,2);
      this.linearBias=w.nLinear?scale(w.linear,1/w.nLinear):null;
      this.rawBias=w.nRaw?scale(w.raw,1/w.nRaw):null;
      this.thresholds={linear:restThreshold(w.linearSquares,w.nLinear,this.linearBias,.03),
        gravity:restThreshold(w.rawSquares,w.nRaw,this.rawBias,.06)};
      this.gyroBias=w.nGyro?scale(w.gyro,1/w.nGyro):zero();
      this.bodyRate=gyro?minus(gyro,this.gyroBias):null;
      // Raw and gravity-free readings from the same accelerometer use the same
      // axis convention. Learn polarity from the known face-up resting pose.
      this.sign=w.nRaw?Math.sign(w.vertical)||1:1;
      this.window=null;
      this.state.status='tracking';
      this.state.reason='ready';
      this.state.source=linear?'linear':'gravity';
      this.state.restThreshold=this.thresholds[this.state.source];
      this.state.still=true;
      const base=this.state.source==='linear' ? zero() : scale(up,G);
      this.hold={source:this.state.source,body:base,pose:this.pose,threshold:this.state.restThreshold};
      this.restOffset={body:zero(),pose:this.pose,source:this.state.source};
      this.prevA=zero();
      this.reportPose();
      return this.state;
    }

    refineEndpoint(quietAt,bodyBias,noise,stoppedSpeed) {
      const stroke=this.stroke;
      if(!stroke || this.peakSpeed<.08)return;
      const end=stroke.findIndex(sample=>sample.t===quietAt);
      if(end<2)return;
      const quiet=stroke[end],duration=quiet.t-stroke[0].t;
      if(duration<settleSeconds || norm(quiet.velocity)>stoppedSpeed)return;

      // A weak braking tail can pass the hold threshold while the device is
      // still travelling. Only rewind across a window with a stable signal.
      // Three means also distinguish a symmetric braking pulse from noise.
      const samples=this.restSamples,groupSize=Math.floor(samples.length/3);
      if(groupSize<2)return;
      const groups=[samples.slice(0,groupSize),samples.slice(groupSize,-groupSize),samples.slice(-groupSize)];
      const means=groups.map(group=>scale(group.reduce((sum,s)=>add(sum,s.body),zero()),1/group.length));
      const within=groups.reduce((total,group,i)=>total+group.reduce(
        (sum,s)=>sum+norm(minus(s.body,means[i]))**2,0),0);
      const differenceLimit=Math.max(noise/Math.sqrt(samples.length),
        3*Math.sqrt(2*within/((samples.length-3)*groupSize)));
      if(norm(minus(means[0],means[1]))>differenceLimit || norm(minus(means[1],means[2]))>differenceLimit ||
          norm(minus(means[0],means[2]))>differenceLimit)return;

      // Once rest is confirmed, discard the drift integrated while waiting
      // for that confirmation. There is no constraint on endpoint position.
      let position=quiet.position;
      if(norm(bodyBias)>noise) {
        // Predict how a persistent body-frame bias would have accumulated in
        // this particular stroke, including rotations of the racket.
        let velocityError=zero(),positionError=zero(),last=rotate(stroke[0].axes,bodyBias);
        for(let i=1;i<=end;i++) {
          const a=rotate(stroke[i].axes,bodyBias),dt=stroke[i].t-stroke[i-1].t;
          positionError=positionError.map((p,j)=>p+velocityError[j]*dt+(2*last[j]+a[j])*dt*dt/6);
          velocityError=velocityError.map((v,j)=>v+(last[j]+a[j])*dt/2);
          last=a;
        }
        const predicted=this.toTable(velocityError),speedError=norm(predicted);
        if(speedError>noise*duration) {
          const gain=dot(predicted,quiet.velocity)/(speedError*speedError);
          const mismatch=norm(minus(quiet.velocity,scale(predicted,gain)));
          // Two independent consistency checks: residual speed on stopping
          // must agree with both the size and direction predicted by the bias.
          if(gain>=.35 && gain<=1.65 && mismatch<=Math.max(noise*duration,.35*norm(quiet.velocity)))
            position=minus(position,scale(this.toTable(positionError),Math.min(1,gain)));
        }
      }
      const shift=norm(minus(position,this.state.position));
      if(shift>.0005 && shift<=maxEndpointShift) {
        this.state.positionBeforeCorrection=this.state.position;
        this.state.position=position;
      }
    }

    // Detect rest using the body-frame signal. Fused attitude jitter changes
    // gravity subtraction even when the physical accelerometer is perfectly still.
    assessRest(t,dt,source,body,residual,effective,turnRate,gravityConsistent) {
      const floor=this.thresholds[source];
      const previousQuiet=this.quietFrom;
      this.quietFrom=null;
      const h=this.hold;
      if(h && h.source===source && turnRate<quietGyro &&
          rotationAngle(h.pose,this.pose)<2.5 && norm(minus(body,h.body))<=h.threshold) {
        // Follow tiny changes slowly, so a new acceleration leaves the hold on
        // its first meaningful sample. All learning happens at verified rest.
        const fraction=1-Math.exp(-dt/1.5);
        h.body=add(h.body,scale(minus(body,h.body),fraction));
        if(this.restOffset) this.restOffset.body=add(this.restOffset.body,
          scale(minus(residual,this.restOffset.body),fraction));
        return true;
      }
      if(h) {
        if(rotationAngle(h.pose,this.pose)>=2.5) this.rebiasAfterMove=true;
        this.hold=null;
      }
      if(turnRate>6 || norm(effective)>.8 || t-this.recentTurn<.15) this.rebiasAfterMove=true;
      // A small, constant acceleration measured from a clean level calibration
      // remains observable. Relax the absolute magnitude test only after an
      // appreciable stroke or tilt, with stable samples and a plausible gravity.
      const residualLimit=source==='gravity' ? .95 : .40;
      if(turnRate>=quietGyro || norm(effective)>Math.max(residualLimit,2*floor)) {
        this.restSamples=[];
        return false;
      }
      const samples=this.restSamples;
      if(samples.length && (samples[0].source!==source || rotationAngle(samples[0].pose,this.pose)>2.5)) samples.length=0;
      samples.push({t,body,residual,pose:this.pose,source,gravityConsistent});
      // Keep three independent samples even at 5–7 Hz; sample-gap handling
      // already caps the time represented by those last three measurements.
      while(samples.length>3 && t-samples[0].t>restWindow) samples.shift();
      if(samples.length<3 || t-samples[0].t<settleSeconds) return false;
      const mean=(key,list=samples)=>scale(list.reduce((sum,s)=>add(sum,s[key]),zero()),1/list.length);
      // A braking/reversal ramp can have zero average while both halves are
      // moving. Reject a coherent change of acceleration across the window.
      const split=Math.floor(samples.length/2);
      if(norm(minus(mean('body',samples.slice(0,split)),mean('body',samples.slice(split))))>Math.max(.045,floor)) return false;
      const meanBody=mean('body'), meanResidual=mean('residual');
      const oldOffset=minus(residual,effective);
      const meanAcceleration=norm(minus(meanResidual,oldOffset));
      const spread=Math.sqrt(samples.reduce((sum,s)=>sum+norm(minus(s.body,meanBody))**2,0)/samples.length);
      const biasSupported=this.rebiasAfterMove && norm(meanResidual)<=residualLimit &&
        samples.every(s=>s.gravityConsistent);
      if(spread>Math.max(floor,source==='gravity'?.14:.10) || (meanAcceleration>floor && !biasSupported)) return false;
      // Quiet accelerometers also occur during a constant-velocity stroke. A
      // small remaining velocity is plausible after a measured deceleration.
      // Without it, preserve the integrated motion over a short glide. The
      // longer dwell bounds drift if the braking samples were never observed.
      const velocityNoise=Math.min(.05,Math.max(.01,2*floor*settleSeconds));
      const stoppedSpeed=Math.max(velocityNoise,Math.min(.18,.30*this.peakSpeed));
      this.quietFrom=previousQuiet??samples[0].t;
      if(norm(this.state.velocity)>stoppedSpeed && t-this.quietFrom<unbrakedQuietSeconds) return false;
      if(t-this.quietFrom<unbrakedQuietSeconds)
        this.refineEndpoint(samples[0].t,minus(meanResidual,oldOffset),floor,stoppedSpeed);
      else if(norm(this.state.velocity)>stoppedSpeed)
        this.state.positionUncertain=true;
      this.restOffset={body:meanResidual,pose:this.pose,source};
      this.hold={body:meanBody,pose:this.pose,source,threshold:Math.max(floor,3*spread)};
      this.restSamples=[];
      this.rebiasAfterMove=false;
      this.peakSpeed=0;
      return true;
    }

    motion(event,t) {
      if(this.state.status==='idle' || !Number.isFinite(t) ||
          (this.lastMotionAt!==null && t<=this.lastMotionAt)) return this.state;
      const sampleGap=this.lastMotionAt!==null && t-this.lastMotionAt>maxStep;
      if(t>=this.poseAt || !this.pose || sampleGap)return this.measure(event,t);

      // Motion and fused orientation arrive on separate streams. The newest
      // display pose may be in the future of this acceleration measurement.
      const history=this.poseHistory, i=history.findIndex(sample=>sample.t>=t);
      const left=history[i-1], right=history[i];
      let axes=null;
      if(right?.t===t)axes=right.axes;
      else if(left && right && right.t-left.t<=maxStep)
        axes=interpolateAxes(left.axes,right.axes,(t-left.t)/(right.t-left.t));
      if(!axes) {
        this.lastMotionAt=t;
        return this.interrupt('waitingOrientation');
      }
      const latest=this.pose;
      this.pose=axes;
      try {
        // The game consumes this timestamped snapshot. The renderer reads
        // state and retains the newer pose as soon as this callback finishes.
        return {...this.measure(event,t)};
      } finally {
        this.pose=latest;
        if(this.heading) {
          const validRate=this.state.angularVelocity!==null;
          this.reportPose();
          if(!validRate)this.state.angularVelocity=null;
        }
      }
    }

    measure(event,t) {
      this.state.positionBeforeCorrection=null;
      const dt=this.lastMotionAt===null?0:t-this.lastMotionAt;
      this.lastMotionAt=t;
      const linear=xyz(event?.acceleration),raw=xyz(event?.accelerationIncludingGravity),r=event?.rotationRate;
      // DeviceMotionEventRotationRate §6.3.2: alpha, beta, gamma are body
      // X, Y, Z rates. The orientation Euler angles instead use Z, X, Y.
      // Gyroscope signs are right-handed, independent of accelerometer polarity.
      const values=r?[r.alpha,r.beta,r.gamma]:[],given=values.filter(Number.isFinite);
      const rawTurn=norm(given),gyro=given.length===3 && rawTurn<=maxGyroRate?values:null;
      this.state.gyroAvailable=!!gyro;
      this.state.angularVelocity=null;
      if(!this.pose) return this.interrupt('waitingOrientation');
      if(dt>maxStep) {
        this.bodyRate=null;
        if(this.state.status==='tracking' && (rawTurn>4 || this.predictionTime>0) && t-this.poseAt>.18) this.needAnchor=true;
        return this.interrupt('sampleGap');
      }
      if(this.state.status==='calibrating') {
        if(!linear && !raw) return this.interrupt('waitingMotion');
        return this.calibrate(t,linear,raw,gyro,rawTurn);
      }
      this.predictPose(gyro,t,dt);
      if(this.needAnchor || (!gyro && rawTurn>4 && t-this.poseAt>.18)) return this.interrupt('waitingOrientation');
      if(!linear && !raw) return this.interrupt('waitingMotion');
      const turnRate=this.bodyRate?norm(this.bodyRate):rawTurn;

      const source=linear && this.linearBias?'linear':raw && this.rawBias?'gravity':null;
      if(!source) return this.interrupt('waitingMotion');
      const offset=source==='linear'?this.linearBias:this.rawBias;
      const body=scale(minus(source==='linear'?linear:raw,offset),this.sign);
      const up=this.pose.map(axis=>axis[2]);
      const residual=source==='gravity'?minus(body,scale(up,G)):body;
      if(this.restOffset && (this.restOffset.source!==source || rotationAngle(this.restOffset.pose,this.pose)>5)) {
        this.restOffset=null;
      }
      const effective=this.restOffset ? minus(residual,this.restOffset.body) : residual;
      const acc=this.toTable(rotate(this.pose,effective));
      const gravityConsistent=!raw || !this.rawBias || (source==='linear' && norm(raw)<.1) ||
        Math.abs(norm(minus(raw,this.rawBias))-G)<.35;
      const previous=this.state.source===source?this.prevA:null;
      const startPose=this.state.still?this.hold?.pose:null;
      const continuous=previous && dt>0 && dt<=maxStrokeStep+1e-9;
      if(!continuous || (this.stroke && (t-this.stroke[0].t>maxStrokeSeconds || this.stroke.length>=512)))this.stroke=null;
      const still=this.assessRest(t,dt,source,body,residual,effective,turnRate,gravityConsistent);
      this.state.reason='ready';
      this.state.still=still;
      this.state.source=source;
      this.state.restThreshold=this.hold?.threshold ?? this.thresholds[source];
      this.state.acceleration=still?zero():acc;
      if(still) {
        this.stroke=null;
        this.state.velocity=zero();
        this.prevA=zero();
        if(gyro && turnRate<gyroBiasLimit) {
          const fraction=1-Math.exp(-dt/3);
          this.gyroBias=add(this.gyroBias,scale(minus(gyro,this.gyroBias),fraction));
          this.state.angularVelocity=zero();
        }
      } else {
        // Integrate only measured, continuous intervals. Piecewise-linear
        // acceleration gives exact velocity and displacement on each ramp.
        if(previous && dt>0) {
          const v0=this.state.velocity, p0=this.state.position;
          if(continuous && startPose)
            this.stroke=[{t:t-dt,axes:startPose,position:p0,velocity:v0}];
          this.state.velocity=v0.map((v,i)=>v+(previous[i]+acc[i])*.5*dt);
          this.state.position=p0.map((p,i)=>p+v0[i]*dt+(2*previous[i]+acc[i])*dt*dt/6);
          this.peakSpeed=Math.max(this.peakSpeed,norm(this.state.velocity));
          if(this.stroke)this.stroke.push({t,axes:this.pose,position:this.state.position,velocity:this.state.velocity});
        }
        this.prevA=acc;
      }
      return this.state;
    }
  }

  const api={Tracker};
  if(typeof module!=='undefined' && module.exports) module.exports=api;
  if(typeof window!=='undefined') window.RubberPhoneMotion=api;
})();
