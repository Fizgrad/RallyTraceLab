const {test}=require('node:test');
const assert=require('node:assert/strict');
const P=require('../dist/assets/physics.js');
const {Session}=require('../dist/assets/phone-rally.js');
const base={valid:true,center:[-1.45,0,.27],normal:[1,0,0],up:[0,0,1],velocity:[0,0,0],angularVelocity:null};
const distance=(a,b)=>P.vec.length(P.vec.minus(a,b));
function play(options,poseAt=()=>base,first=base,step=1/120) {
  const s=new Session(options);assert.ok(s.start(first));const aim=s.state.targetTime;
  for(let i=1;i<1200 && s.state.phase!=='ended';i++) s.step(step,poseAt(i*step,aim));
  assert.equal(s.state.phase,'ended');return s.state;
}

test('practice feed starts with a measured valid pose, crosses the net and bounces on the near side; misses stay misses',()=>{
  const empty=new Session();
  assert.equal(empty.start({...base,valid:false}),false);assert.equal(empty.state.ball,null);
  assert.equal(empty.start({...base,normal:[0,0,0]}),false);
  for(const feed of ['slow','fast']) {
    const game=new Session({feed});
    assert.ok(game.start(base));
    const initial=game.state.ball,target=game.state.target.slice();
    assert.ok(initial.p[0]>.7);
    const wide={...base,center:[-1.45,.4,.27]};
    for(let i=0;i<750 && game.state.phase!=='ended';i++)game.step(1/120,wide);
    const s=game.state;
    assert.equal(s.outcome,'miss');
    assert.deepEqual(s.target,target);assert.equal(s.hit,null);
    assert.ok(s.incomingBounce.p[0]<0);
    const across=s.trail.findIndex(q=>q.p[0]<0),a=s.trail[across-1].p,b=s.trail[across].p;
    assert.ok(P.vec.lerp(a[2],b[2],-a[0]/(b[0]-a[0]))-P.R>P.TABLE.net);
    assert.ok(s.events.at(-1).kind==='floor' || s.events.at(-1).kind==='table');
    assert.ok(game.start(base));assert.deepEqual(game.state.ball,initial);
    assert.equal(game.state.outcome,null);assert.equal(game.state.incomingBounce,null);
    assert.equal(game.step(.4,base).outcome,'interrupted');
    game.start(base);assert.equal(game.step(.01,{...base,valid:false}).outcome,'interrupted');
    assert.equal(game.stop().phase,'idle');
  }
});

test('moving the paddle up and forward in a slow feed creates one rubber impact and a live legal rebound',()=>{
  const swing=(t,aim)=>{
    const h=Math.min(.10,Math.max(0,t-(aim-.07)));
    return {...base,center:[-1.45+1.4*h,0,.27+.6*h],velocity:h>0&&h<.1?[1.4,0,.6]:[0,0,0]};
  };
  const game=play({feed:'slow'},swing),hit=game.hit;
  assert.equal(game.outcome,'in');assert.ok(game.landing.p[0]>0 && game.landing.after);
  assert.ok(hit.speed>5 && hit.spin>0 && hit.racketSpeed>1 && hit.face==='front');
  assert.ok(game.incomingBounce.t<hit.t && hit.t<game.landing.t);
  assert.equal(game.events.filter(e=>e.kind==='racket').length,1);
  assert.deepEqual(P.collide(hit.before,hit.normal,hit.contactVelocity,hit.response),hit.after);
  assert.deepEqual(P.tableRebound(game.landing.before,game.landing.normal,P.defaults),game.landing.after);
  assert.ok(game.trail.some(x=>x.t>game.landing.t+.04 && x.p[2]>P.R+.03));
  const other=play({feed:'slow',rubber:'anti'},swing);
  assert.ok(other.hit);assert.equal(other.hit.rubber,'anti');
  assert.ok(distance(hit.after.v,other.hit.after.v)>.01 && distance(hit.after.w,other.hit.after.w)>.1);
  const passive=play({feed:'slow'});
  assert.equal(passive.outcome,'out');assert.ok(passive.hit.speed<hit.speed);
});

test('opposite rubber faces, net faults and the offset from the wrist all use physical contact geometry',()=>{
  const front=play({feed:'fast'}),backPose={...base,normal:[-1,0,0]};
  const back=play({feed:'fast'},()=>backPose,backPose);
  assert.equal(front.hit.face,'front');assert.equal(back.hit.face,'back');
  assert.equal(front.outcome,'in');assert.equal(back.outcome,'in');
  assert.ok(Math.abs(front.hit.point[0]-base.center[0])<1e-7);
  assert.ok(Math.abs(back.hit.point[0]-base.center[0]-.013)<1e-7);
  const pitch=-15*Math.PI/180,closed={...base,normal:[Math.cos(pitch),0,Math.sin(pitch)],up:[-Math.sin(pitch),0,Math.cos(pitch)]};
  const net=play({feed:'fast'},()=>closed,closed);
  assert.equal(net.outcome,'net');assert.equal(net.events.at(-1).kind,'net');
  assert.equal(net.landing,null);

  const turn=(t,aim,withGyro)=>{
    const rate=4,theta=(t-aim)*rate;
    return {...base,center:[-1.45,.042,.27],normal:[Math.cos(theta),Math.sin(theta),0],
      angularVelocity:withGyro?[0,0,rate*180/Math.PI]:null};
  };
  const measured=play({feed:'fast'},(t,aim)=>turn(t,aim,true)),
    inferred=play({feed:'fast'},(t,aim)=>turn(t,aim,false));
  assert.ok(measured.hit && inferred.hit);
  assert.ok(Math.abs(measured.hit.contactVelocity[0]-.168)<.012);
  assert.ok(distance(measured.hit.contactVelocity,inferred.hit.contactVelocity)<1e-7);
  assert.ok(distance(measured.hit.after.w,inferred.hit.after.w)<1e-7);
});

test('continuous finite-face sweep catches a fast pass entirely between two samples while an off-edge paddle misses',()=>{
  const g=new Session({feed:'fast'});g.start(base);
  const aim=g.state.targetTime,span=.032;
  const p=y=>({...base,normal:[0,1,0],center:[-1.45,y,.27],velocity:[0,.45/span,0]});
  const early=aim-span/2;
  while(g.state.t<early-1e-9)g.step(Math.min(1/120,early-g.state.t),p(-.225));
  assert.equal(g.state.hit,null);
  g.step(span,p(.225));
  assert.ok(g.state.hit && g.state.hit.t>early && g.state.hit.t<early+span);
  assert.ok(g.state.hit.contactVelocity[1]>13);
  const at=(t,aim)=>({...base,center:[-1.45,Math.min(.13,t*.95),.27]});
  assert.equal(play({feed:'fast'},at).hit,null);
});
