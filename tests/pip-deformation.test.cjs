const test=require('node:test');
const assert=require('node:assert/strict');
const P=require('../dist/assets/physics.js');
const D=require('../dist/assets/pip-deformation.js');
const fit=require('../dist/assets/contact-data.js');
const stock=P.makePreset('block');
const headOn={...stock,face:90,faceYaw:0,swing:0,approach:0,elevation:0,spin:0};
const close=(a,b,tol=1e-9)=>assert.ok(Math.abs(a-b)<=tol,`${a} vs ${b}`);

test('representative forces integrate to the actual impulse and contact area sets pip count',()=>{
  for(const cfg of [stock,{...stock,pipDwell:3},{...stock,diameter:.85,gap:1.7}]) {
    const h=P.initialStates(cfg),s=h.pipDeformation,tau=s.dwellMs/1000;
    const impulse=P.vec.scale(P.vec.minus(h.after.v,h.before.v),P.MASS);
    const jn=P.vec.dot(impulse,h.normal),tangent=P.vec.minus(impulse,P.vec.scale(h.normal,jn));
    close(s.normalForceN*2*tau/Math.PI*s.activePips,jn);
    close(s.tangentialForceN*2*tau/Math.PI*s.activePips,P.vec.length(tangent));
    close(P.vec.dot(tangent,s.shearDirection),-P.vec.length(tangent));
    const depth=Math.min(P.R,h.normalSpeed*tau/Math.PI);
    const area=Math.PI*depth*(2*P.R-depth)*1e6;
    close(s.footprintMm2,area);
    close(s.activePips,Math.max(1,area/(cfg.diameter+cfg.gap)**2));
  }
});

test('loading, peak and unloading shapes preserve length and fixed-base position',()=>{
  const peak=P.initialStates(stock).pipDeformation;
  const unloaded=D.atLoad(peak,0),half=D.atLoad(peak,.5);
  close(unloaded.angleDeg,0);close(unloaded.tipDisplacementMm,0);close(unloaded.tipHeightMm,peak.lengthMm);
  close(half.normalForceN,.5*peak.normalForceN);
  assert.ok(half.angleDeg>0 && half.angleDeg<=peak.angleDeg && peak.angleDeg<=90);
  for(const s of [unloaded,half,peak]) {
    assert.deepEqual(s.centerline[0],[0,0]);
    assert.deepEqual(s.centerline.at(-1),[s.tipDisplacementMm,s.tipHeightMm]);
    let arc=0;
    for(let i=1;i<s.centerline.length;i++) {
      const [x,z]=s.centerline[i],[px,pz]=s.centerline[i-1];
      assert.ok(x>=px && z>=pz);
      arc+=Math.hypot(x-px,z-pz);
    }
    close(arc,peak.lengthMm,.002);
  }
});

test('zero-slip compression buckles symmetrically above the beam threshold',()=>{
  const s=P.initialStates(headOn).pipDeformation;
  close(s.tangentialForceN,0);assert.equal(s.shearDirection,null);
  const critical=s.criticalForceN/s.normalForceN;
  assert.ok(critical>0 && critical<1);
  assert.equal(D.atLoad(s,.98*critical).angleDeg,0);
  const above=D.atLoad(s,1.02*critical);
  assert.ok(above.angleDeg>2 && above.angleDeg<90 && above.symmetric);
  const beta=above.angleDeg*Math.PI/180;
  function potential(q) {
    let z=0;
    for(let i=0;i<400;i++) {
      const u=(i+.5)/400;
      z+=s.L*Math.cos(q*u*(2-u))/400;
    }
    return 2*s.EI*q*q/(3*s.L)+above.normalForceN*z;
  }
  close(potential(beta),potential(-beta),1e-14);
  assert.ok(potential(beta)<potential(0) && potential(beta)<potential(beta+.01) && potential(beta)<potential(beta-.01));
  const stiff=P.initialStates({...headOn,diameter:2.6,pipLength:.4,pipHard:78}).pipDeformation;
  assert.ok(stiff.normalForceN<stiff.criticalForceN && !stiff.symmetric && stiff.angleDeg===0);
});

test('opposite surface spin selects opposite shear directions, with identical angle and rebound magnitude',()=>{
  const a=P.initialStates({...headOn,spin:18,pipDwell:3}),b=P.initialStates({...headOn,spin:-18,pipDwell:3});
  assert.ok(a.slip>.5 && a.pipDeformation.angleDeg>0 && !a.pipDeformation.symmetric);
  close(a.pipDeformation.angleDeg,b.pipDeformation.angleDeg);
  close(P.vec.dot(a.pipDeformation.shearDirection,b.pipDeformation.shearDirection),-1);
  close(a.after.w[1],-b.after.w[1]);
});

test('loaded geometry and duration change the predicted angular impulse with fixed incident motion',()=>{
  const normal=P.initialStates(stock),soft=P.initialStates({...stock,pipLength:2.2,pipHard:20,diameter:.7});
  const stiff=P.initialStates({...stock,pipLength:.7,pipHard:75,diameter:2.3});
  const spinChange=h=>P.vec.length(P.vec.minus(h.after.w,h.before.w));
  assert.ok(soft.pipDeformation.tipDisplacementMm>stiff.pipDeformation.tipDisplacementMm);
  assert.ok(spinChange(soft)<spinChange(normal) && spinChange(normal)<spinChange(stiff));
  const longer=P.initialStates({...stock,pipDwell:3});
  assert.ok(longer.pipDeformation.normalForceN<normal.pipDeformation.normalForceN);
  assert.ok(Math.abs(spinChange(longer)-spinChange(normal))>1);
  close(soft.response.mu,normal.response.mu);close(stiff.response.mu,normal.response.mu);
});

test('explicit collision calibration controls the rebound while geometry still estimates the shape',()=>{
  const cfg={...stock,calibrated:true,measuredMu:.28,measuredE:.62,measuredEt:.13};
  const a=P.initialStates(cfg),b=P.initialStates({...cfg,pipDwell:3,pipLength:.7,pipHard:75});
  assert.deepEqual(a.after,b.after);
  close(b.response.e,.62);close(b.response.mu,.28);close(b.response.et,.13);
  assert.ok(a.pipDeformation.angleDeg>b.pipDeformation.angleDeg);
});

test('stock OX and sponge-backed long pips retain the complete measured response grids',()=>{
  for(const id of ['05','06']) {
    const config=P.referenceConfig(id),sample=fit.samples[id];
    assert.equal(config.pipDwell,1);
    for(const [i,vn] of fit.normal.entries()) for(const [j,slip] of fit.slip.entries()) {
      const r=P.materialResponse(config,vn,slip),k=i*fit.slip.length+j;
      close(r.e,sample.e[k]);close(r.et,2.5*sample.a[k]-1);close(r.mu,sample.mu);
    }
  }
});

test('only an actual long-pip impact produces a deformation result',()=>{
  const miss=P.initialStates({...headOn,incoming:2,swing:10,swingYaw:180});
  assert.equal(miss.hit,false);assert.equal(miss.pipDeformation,null);
  for(const key of Object.keys(P.materials).filter(k=>k!=='long'))
    assert.equal(P.initialStates({...stock,...P.rubberDefaults(key)}).pipDeformation,null);
});
