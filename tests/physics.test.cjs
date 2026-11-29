const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../dist/assets/physics.js');
const {plus,minus,dot,length,scale} = P.vec;
const zero = [0,0,0], up=[0,0,1];
const state = (p,v,w=zero)=>({p,v,w,t:0});
const wall = (e,mu=0,et=0)=>({e,mu,et,twist:1});
const near = (a,b,tol=1e-8)=>assert.ok(Math.abs(a-b)<tol, `${a} differs from ${b} by more than ${tol}`);
const energy = s => 0.5*P.MASS*(dot(s.v,s.v)+2/3*P.R**2*dot(s.w,s.w));

test('RK4 recovers a vacuum parabola, including the horizontal displacement',()=>{
  let s=state([0,0,0],[8,1,2],[0,250,0]);
  for(let i=0;i<240;i++) s=P.advance(s,P.STEP,0);
  near(s.p[0],4);near(s.p[1],.5);near(s.p[2],1-P.G/8);near(s.v[2],2-P.G*.5);
});
test('measured drag knots and spin-dependent vertical/lateral accelerations',()=>{
  near(P.aeroCoefficients(12.5,.95*12.5/P.R)[0],.41);
  near(P.aeroCoefficients(7.5,0)[1],.37);
  const fly=w=>P.advance(state([0,0,.3],[8,0,0],w),.001,1.204).v;
  const neutral=fly(zero),top=fly([0,240,0]),back=fly([0,-240,0]),left=fly([0,0,240]),right=fly([0,0,-240]);
  assert.ok(neutral[0]<8 && top[2]<neutral[2] && back[2]>neutral[2]);
  assert.ok(left[1]>0);near(left[1],-right[1]);near(left[0],right[0]);
});
test('moving racket uses relative speed and does not impart an impulse when separating',()=>{
  const s=state([0,0,0],[-6,1,0]),n=[1,0,0],u=[2,0,0];
  const out=P.collide(s,n,u,wall(.75));
  near(dot(minus(out.v,u),n),6);near(out.v[1],1);
  assert.equal(P.collide(out,n,u,wall(.75)),out);
});
test('normal-axis spin loss tends to zero at grazing incidence and vanishes with friction',()=>{
  const n=[1,0,0], response={e:.72,mu:.4,et:.1,twist:.805};
  const onshell=speed=>state(zero,[-speed,6,0],[880,0,0]);
  for(const speed of [1e-6,.001,.03]) {
    const before=onshell(speed), after=P.collide(before,n,zero,response);
    near(before.w[0]-after.w[0],1.5*response.mu*(1+response.e)*speed/P.R);
  }
  const tangent=P.initialStates({...P.defaults,face:90,faceYaw:90,swing:0,spin:0,elevation:0,approach:0});
  assert.equal(tangent.hit,false);assert.equal(tangent.before,tangent.after);
  near(P.collide(onshell(2),n,zero,{...response,mu:0}).w[0],880);
});
test('long-pips evidence follows the contributing specimen and propagates all out-of-range warnings',()=>{
  const base={...P.defaults,...P.referenceConfig('06'),face:90,faceYaw:0,approach:0,elevation:0,swing:0,spin:10,incoming:11.2};
  const fixed={...base,calibrated:true,measuredE:.64,measuredMu:.5,measuredEt:0};
  assert.deepEqual(P.initialStates(base).outsideSamples,[]);
  const mixed=P.initialStates({...base,sponge:.6});
  assert.deepEqual(mixed.referenceSamples,[{id:'06',weight:.5},{id:'05',weight:.5}]);
  assert.deepEqual(mixed.outsideSamples,['05']);
  const full=P.initialStates({...fixed,sponge:1.2});
  assert.deepEqual(full.referenceSamples,[{id:'05',weight:1}]);
  assert.equal(full.beyondSample,true);
  assert.equal(P.coefficientBasis(base),'实验基准');
  assert.equal(P.coefficientBasis({...base,sponge:.6}),'材料估算');
  assert.equal(P.coefficientBasis(fixed),'固定系数（来源未记录）');
  assert.equal(P.coefficientBasis({...fixed,coefficientSource:'model'}),'固定模型系数');
  assert.equal(P.coefficientBasis({...fixed,coefficientSource:'manual'}),'手动固定系数');
});
test('sliding impulse obeys the Coulomb limit and sticking uses hollow-shell inertia',()=>{
  const s=state([0,0,.02],[6,0,-2]);
  const slide=P.collide(s,up,zero,wall(.8,.1));
  near(slide.v[0],6-.36);near(slide.w[1],1.5*.36/P.R);
  const stick=P.collide(s,up,zero,wall(.8,2));
  near(stick.v[0],3.6);near(stick.w[1]*P.R,stick.v[0]);
  assert.ok(energy(slide)<energy(s)&&energy(stick)<energy(s));
});
test('30 cm standard drop rebounds to approximately 23 cm with air drag enabled',()=>{
  let s=state([.3,0,.30+P.R],zero),bounced=false,peak=0;
  for(let i=0;i<480;i++){
    let b=P.advance(s,P.STEP,P.defaults.air);
    if(!bounced){
      const e=P.nextEvent(s,b);
      if(e){assert.equal(e.kind,'table');b=P.advance(s,e.fraction*P.STEP,P.defaults.air);
        const restitution=P.defaults.tableE-.02*(-b.v[2]-2.37);
        b=P.collide(b,e.normal,zero,wall(restitution,.25));bounced=true;}
    }else {peak=Math.max(peak,b.p[2]-P.R);if(b.v[2]<0)break;}
    s=b;
  }
  near(peak,.230,.001);
});
test('swept sphere catches the net tape, the near table edge, and distinguishes an around-net shot',()=>{
  const sweep=(a,b)=>P.nextEvent(state(a,zero),state(b,zero));
  assert.equal(sweep([-.04,0,P.TABLE.net+.015],[.04,0,P.TABLE.net+.015]).kind,'net');
  assert.equal(sweep([-.04,0,P.TABLE.net+.021],[.04,0,P.TABLE.net+.021]),undefined);
  assert.equal(sweep([-.04,P.TABLE.netHalf+.026,.08],[.04,P.TABLE.netHalf+.026,.08]),undefined);
  const edge=sweep([1.38,0,.04],[1.38,0,0]);assert.equal(edge.kind,'table');assert.ok(edge.normal[0]>0&&edge.normal[2]>0);
  assert.equal(sweep([1.4,0,.03],[1.4,0,0]),undefined);
});
test('all four stroke presets land on the opponent half and converge when the step is halved',()=>{
  for(const key of Object.keys(P.presets)) {
    const cfg=P.makePreset(key),r=P.simulate(cfg),fine=P.simulate(cfg,P.STEP/2);
    assert.equal(r.status,'in',key);assert.ok(r.clearance>0);
    assert.ok(length(minus(r.landing.p,fine.landing.p))<.001);
    assert.ok(Math.abs(r.landing.t-fine.landing.t)<.0002);
    assert.ok(r.duration>r.landing.t);near(P.atTime(r.points,r.landing.t).p[0],r.landing.p[0],1e-5);
    const last=r.incoming.at(-1);near(last.t,0);assert.deepEqual(last.p,r.hit.after.p);
  }
});
test('the solver permits net contact, return to the near half, and out-of-bounds shots',()=>{
  const kinds=new Set();
  for(let face=42;face<=128;face+=2)kinds.add(P.simulate({...P.defaults,face}).status);
  for(const name of ['net','in','own','out'])assert.ok(kinds.has(name),name);
});
test('geometry, material hardness and surface shape affect the contact model and calibration overrides it',()=>{
  const c=P.defaults, base=P.materialResponse(c,7,4);
  const changes={sponge:.8,spongeHard:25,sheet:1.25,sheetHard:28,pipLength:1.65,diameter:.95,gap:1.5,pipHard:25,top:'taper',texture:'ribbed',surface:'tacky',bladeEI:2};
  for(const [key,value] of Object.entries(changes)){
    const r=P.materialResponse({...c,[key]:value},7,4);
    assert.ok(Math.abs(r.et-base.et)+Math.abs(r.e-base.e)+Math.abs(r.mu-base.mu)>1e-6,key);
  }
  const a=P.materialResponse({...c,...changes,calibrated:true,measuredE:.7,measuredEt:.15,measuredMu:.3},7,4);
  near(a.e,.7);near(a.et,.15);near(a.mu,.3);
});
test('nominal material settings preserve every assembled-racket measurement grid',()=>{
  const fit=require('../dist/assets/contact-data.js');
  const i=2,j=3,normal=fit.normal[i],slip=fit.slip[j],k=i*fit.slip.length+j;
  for(const id of Object.keys(P.references)) {
    const c={...P.defaults,...P.referenceConfig(id)};
    assert.equal(c.spongeHard,40);assert.equal(c.pipHard,50);assert.equal(c.sheetHard,50);
    const response=P.materialResponse(c,normal,slip),data=fit.samples[id];
    near(response.e,data.e[k]);near(response.et,2.5*data.a[k]-1);near(response.mu,data.mu);
  }
});
test('blade rigidity scales only normal restitution relative to the selected experimental racket',()=>{
  const c={...P.defaults,...P.referenceConfig('03')},normal=7,slip=4;
  const base=P.materialResponse(c,normal,slip);
  for(const bladeEI of [1,4.5,14]) {
    const r=P.materialResponse({...c,bladeEI},normal,slip);
    near(r.e/base.e,(bladeEI/c.bladeEI)**(1/18));
    near(r.et,base.et);near(r.mu,base.mu);
  }
});
test('sponge durometer changes affect foam-backed rubber but have no effect on OX',()=>{
  for(const sponge of [0,1.2]) {
    const cfg={...P.defaults,...P.referenceConfig('05'),sponge};
    const softer=P.materialResponse({...cfg,spongeHard:10},7,4),harder=P.materialResponse({...cfg,spongeHard:90},7,4);
    if(sponge===0) assert.deepEqual(softer,harder);
    else {assert.ok(harder.e>softer.e);assert.ok(harder.et<softer.et);}
  }
});
test('lateral symmetry and zero-sponge long pips remain finite',()=>{
  const c={...P.defaults,...P.referenceConfig('06'),lateral:0,
    faceYaw:0,swingYaw:0,approach:0,spinAxis:45}, left=P.simulate(c), right=P.simulate({...c,spinAxis:-45});
  near(left.speed,right.speed);near(left.landing.p[0],right.landing.p[0]);near(left.landing.p[1],-right.landing.p[1]);
  assert.ok(Math.abs(left.landing.p[1])>.01);
});
test('extreme legal control values keep the simulated state finite and reach an event',()=>{
  for(const key of Object.keys(P.materials)) for(const sign of [-1,1]){
    const c={...P.defaults,...P.rubberDefaults(key),incoming:25,spin:160,spinAxis:sign*90,approach:sign*60,
      face:sign<0?40:135,swing:18,swingLift:sign*80,height:1.1,behind:1.5,air:.65,faceYaw:sign*55};
    const s=P.simulate(c);
    assert.notEqual(s.status,'unfinished');assert.ok(s.points.every(f=>[...f.p,...f.v,...f.w].every(Number.isFinite)));
    assert.ok(s.duration<10);
  }
});
test('full three-axis incoming rotation preserves the requested magnitude, including corkscrew spin',()=>{
  const s=P.initialStates({...P.defaults,spin:52,spinAxis:35,axialTilt:90}).before;
  near(length(s.w)/(2*Math.PI),52);
  near(length(P.vec.cross(s.v,s.w)),0,1e-8);
});
test('the animated face touches the ball at t=0 with the velocity used by the collision solver',()=>{
  for(const swing of [0,4.5,18]) {
    const c={...P.defaults,swing,swingLift:-22,swingYaw:26,face:83,faceYaw:-18};
    const hit=P.initialStates(c);
    near(length(minus(hit.before.p,plus(hit.contactPoint,scale(hit.normal,P.R)))),0);
    near(length(minus(hit.racketVelocity,scale(P.vec.direction(c.swingLift,c.swingYaw),swing))),0);
    assert.deepEqual(P.collide(hit.before,hit.normal,hit.racketVelocity,hit.response),hit.after);
  }
});
test('table slip speeds up an overspinning ball and slows a backspinning ball',()=>{
  const incoming=[4,0,-2],contact=[.2,0,P.R];
  const top=P.tableRebound(state(contact,incoming,[0,300,0]),up,P.defaults);
  const back=P.tableRebound(state(contact,incoming,[0,-200,0]),up,P.defaults);
  assert.ok(top.v[0]>4 && top.w[1]<300);
  assert.ok(back.v[0]<4 && back.w[1]>-200);
  near(top.v[2],back.v[2]);
  for(const [out,wy] of [[top,300],[back,-200]]) {
    const before=state(contact,incoming,[0,wy,0]);
    near(out.w[1]-wy,-1.5*(out.v[0]-4)/P.R);
    assert.ok(energy(out)<energy(before));
  }
});
test('vertical sidespin curves the rebound in flight, while tilted spin also creates lateral table slip',()=>{
  const bounce=w=>P.tableRebound(state([.2,0,P.R],[4,0,-2],w),up,P.defaults);
  for(const wx of [0,75]) {
    const a=bounce([wx,160,220]), b=bounce([-wx,160,-220]);
    near(a.v[0],b.v[0]);near(a.v[1],-b.v[1]);near(a.w[2],220);
    if(wx===0) near(a.v[1],0); else assert.ok(a.v[1]<0);
    const flight=s=>{for(let i=0;i<48;i++) s=P.advance(s,P.STEP,P.defaults.air);return s;};
    const l=flight(a),r=flight(b);
    near(l.p[0],r.p[0]);near(l.p[1],-r.p[1]);near(l.p[2],r.p[2]);
    assert.ok(Math.abs(l.p[1])>.001);
    if(wx===0) assert.ok(l.p[1]>0);
  }
});
test('playback samples a velocity and spin discontinuity at each bounce, then advances that exact rebound state',()=>{
  for(const key of Object.keys(P.presets)) {
    const c=P.makePreset(key),sim=P.simulate(c),hit=sim.landing;
    assert.equal(hit.kind,'table');assert.equal(sim.endReason,'floor');
    const rebound=P.tableRebound(hit.before,hit.normal,c);
    near(hit.before.p[2],P.R,1e-8);
    assert.deepEqual(hit.after,rebound);
    assert.deepEqual(P.atTime(sim.points,hit.t).w,rebound.w);
    assert.ok(length(minus(P.atTime(sim.points,hit.t-1e-9).w,rebound.w))>.01);
    const expected=P.advance(rebound,P.STEP,c.air),actual=P.atTime(sim.points,expected.t);
    near(length(minus(expected.p,actual.p)),0);
    near(length(minus(expected.v,actual.v)),0);
    assert.deepEqual(expected.w,actual.w);
    assert.equal(sim.events.at(-1).after,null);
  }
});
test('low returns can bounce repeatedly until sustained contact while preserving the initial landing classification',()=>{
  const c={...P.defaults,incoming:1,swing:0,spin:0,face:100,height:.12};
  const sim=P.simulate(c);
  assert.equal(sim.endReason,'supported');assert.equal(sim.status,'own');
  assert.equal(sim.landing,sim.events[0]);assert.ok(sim.events.length>2);
  assert.ok(sim.events.every((e,i,es)=>e.kind==='table' && e.after.v[2]>0 && (!i || e.t>es[i-1].t)));
  assert.equal(sim.duration,sim.events.at(-1).t);
});
test('a hop shorter than one requested step advances to the next contact rather than re-hitting at departure',()=>{
  // A future reintroduction of the zero-time loop must not hang the test runner.
  const {execFileSync}=require('node:child_process');
  const result=execFileSync(process.execPath,['-e',`
    const P=require(process.argv[1]);
    const c={...P.defaults,face:131,faceYaw:-5,swing:2.1,swingLift:-52,swingYaw:-7,
      incoming:2.5,elevation:8,approach:-6,spin:12,spinAxis:180,height:.17,lateral:.16,behind:-.55};
    const s=P.simulate(c,.01),fine=P.simulate(c);
    console.log(JSON.stringify({end:s.endReason,drift:Math.abs(s.duration-fine.duration),
      intervals:s.events.slice(1).map((e,i)=>e.t-s.events[i].t)}));
  `,require.resolve('../dist/assets/physics.js')],{timeout:3000,encoding:'utf8'});
  const {end,drift,intervals}=JSON.parse(result);
  assert.equal(end,'supported');assert.ok(drift<.0001);
  assert.ok(intervals.length>2 && intervals.every(t=>t>0) && Math.min(...intervals)<.01);
  for(const step of [0,-1,Infinity,NaN]) assert.throws(()=>P.simulate(P.defaults,step),RangeError);
});
