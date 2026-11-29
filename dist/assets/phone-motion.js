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
    const [x,y,z]=scale(rate,1/magnitude),angle=magnitude*DEG*dt;
    const s=Math.sin(angle),c=Math.cos(angle),k=1-c;
    return [[c+x*x*k,y*x*k+z*s,z*x*k-y*s],
      [x*y*k-z*s,c+y*y*k,z*y*k+x*s],
      [x*z*k+y*s,y*z*k-x*s,c+z*z*k]].map(axis=>rotate(axes,axis));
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
    return {status:'idle',reason:'idle',progress:0,position:zero(),velocity:zero(),acceleration:zero(),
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
      this.lastMotionAt=null;
      this.recentTurn=-Infinity;
      this.window=null;
      this.heading=null;
      this.sign=1;
      this.linearBias=null;
      this.rawBias=null;
      this.gyroBias=zero();
      this.bodyRate=null;
      this.predictionTime=0;
      this.needAnchor=false;
      this.quietSince=null;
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
      this.state.position=zero();
      this.state.velocity=zero();
      this.prevA=null;
      this.quietSince=null;
      return this.state;
    }

    orientation(event,t) {
      if(this.state.status==='idle' || !Number.isFinite(t) || t<this.poseAt) return this.state;
      const axes=orientationAxes(event);
      if(this.anchor && axes && t>this.poseAt) {
        // Ignore sub-degree event quantization when inferring stationary periods.
        const degrees=rotationAngle(this.anchor,axes);
        if(degrees>.30 && degrees/(t-this.poseAt)>4) this.recentTurn=t;
      }
      this.anchor=this.pose=axes;
      this.poseAt=t;
      this.predictionTime=0;
      this.needAnchor=false;
      if(!axes) return this.interrupt('waitingOrientation');
      if(this.heading) {
        // Event delivery may be interleaved. Align a slightly delayed fused
        // pose to the latest motion sample using only that short interval.
        const lag=this.lastMotionAt-t;
        if(this.bodyRate && lag>0 && lag<=.08 && norm(this.bodyRate)>=gyroNoise) {
          this.pose=gyroStep(axes,this.bodyRate,lag);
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
      this.state.angularVelocity=this.bodyRate?this.toTable(rotate(this.pose,this.bodyRate)):null;
    }

    predictPose(gyro,t,dt) {
      const rate=gyro?minus(gyro,this.gyroBias):null;
      const previous=this.bodyRate;
      this.bodyRate=rate;
      const span=Math.max(0,Math.min(dt,t-this.poseAt));
      if(rate && span>0 && !this.needAnchor) {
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
      this.state.reason=reason;
      this.state.acceleration=zero();
      this.state.velocity=zero();
      this.state.still=false;
      if(reason==='waitingOrientation' || reason==='sampleGap') this.state.angularVelocity=null;
      this.prevA=null;
      this.quietSince=null;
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
      this.quietSince=t;
      this.prevA=zero();
      this.reportPose();
      return this.state;
    }

    motion(event,t) {
      if(this.state.status==='idle' || !Number.isFinite(t) ||
          (this.lastMotionAt!==null && t<=this.lastMotionAt)) return this.state;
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
      const acc=this.toTable(rotate(this.pose,body));
      if(source==='gravity') acc[2]-=G;
      this.state.restThreshold=this.thresholds[source];
      const quiet=norm(acc)<this.state.restThreshold && turnRate<4 && t-this.recentTurn>.12;
      if(quiet && this.quietSince===null) this.quietSince=t;
      if(!quiet) this.quietSince=null;
      const quietTime=quiet?t-this.quietSince:0;
      // ZUPT is a short-stroke heuristic. A constant-velocity glide is
      // indistinguishable from rest with inertial measurements alone.
      const still=quiet && (this.state.still || (quietTime>.23 && norm(this.state.velocity)<.22) || quietTime>1);
      const previous=this.prevA;
      this.state.reason='ready';
      this.state.still=still;
      this.state.source=source;
      this.state.acceleration=acc;
      if(still) {
        this.state.velocity=zero();
        this.prevA=zero();
      } else {
        // Integrate only measured, continuous intervals. Piecewise-linear
        // acceleration gives exact velocity and displacement on each ramp.
        if(previous && dt>0) {
          const v0=this.state.velocity, p0=this.state.position;
          this.state.velocity=v0.map((v,i)=>v+(previous[i]+acc[i])*.5*dt);
          this.state.position=p0.map((p,i)=>p+v0[i]*dt+(2*previous[i]+acc[i])*dt*dt/6);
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
