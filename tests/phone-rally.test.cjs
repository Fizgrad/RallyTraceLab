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

test('a stationary endpoint adjustment cannot sweep through a ball, and a real movement over the same interval still can',()=>{
  const pose=y=>({...base,normal:[0,1,0],center:[-1.45,y,.27]});
  function atContact() {
    const game=new Session({feed:'fast'});game.start(base);
    const early=game.state.targetTime-.016;
    while(game.state.t<early-1e-9)game.step(Math.min(1/120,early-game.state.t),pose(-.04));
    assert.equal(game.state.hit,null);
    return game;
  }
  const adjusted=atContact(),physical=atContact(),left=pose(-.04),right=pose(.04);
  adjusted.step(.032,{...right,uncorrectedCenter:left.center});
  assert.equal(adjusted.state.hit,null);
  assert.deepEqual(adjusted.previous.center,right.center);
  physical.step(.032,{...left,uncorrectedCenter:right.center});
  assert.ok(physical.state.hit);
  assert.ok(Math.abs(physical.state.hit.centerVelocity[1]-2.5)<1e-8);
});

test('a correction that places a separated racket against the ball leaves the contact unassessed',()=>{
  const game=new Session(),physical={...base,center:[-1.51,0,.27]};
  game.start(physical);
  game.state.ball={...game.state.ball,p:[-1.437,0,.27],v:[-1,0,0],w:[0,0,0]};
  game.step(.001,{...base,uncorrectedCenter:physical.center});
  assert.equal(game.state.outcome,'unassessed');
  assert.equal(game.state.fault,'positionCorrection');
  game.step(.01,base);
  assert.equal(game.state.hit,null);
});

test('timestamped samples resolve a 100 ms excursion and reject duplicates, stale velocity and discontinuities',()=>{
  const excursion=new Session({feed:'fast'}),origin=321;
  excursion.start(base,origin);
  const middle=excursion.state.targetTime-.0031;
  for(let i=1;i<400 && excursion.state.phase!=='ended';i++) {
    const t=i/120,phase=Math.min(1,Math.max(0,(t-middle+.05)/.10));
    const pose={...base,center:[-1.45,.11-.045*Math.sin(phase*Math.PI)**2,.27]};
    excursion.sample(origin+t,pose);
    const before=excursion.state.t;
    excursion.sample(origin+t,base);excursion.sample(origin+t-.01,base);
    assert.equal(excursion.state.t,before);
  }
  assert.equal(excursion.state.outcome,'in');
  assert.ok(excursion.state.hit.t>middle-.05 && excursion.state.hit.t<middle+.05);

  const g=new Session({feed:'slow'});g.start(base,20);
  const stale={...base,velocity:[3,0,0]};
  const to=Math.floor((g.state.targetTime-.06)*120);
  for(let i=1;i<=to;i++) g.sample(20+i/120,stale);
  const time=g.state.t;
  g.sample(20+to/120+.1,stale);
  assert.equal(g.state.outcome,'interrupted');
  assert.equal(g.state.t,time);assert.equal(g.state.hit,null);
  // Even continuous repeated poses cannot transfer a velocity left in a HUD reading.
  assert.deepEqual(play({feed:'slow'},()=>stale).hit.after,play({feed:'slow'}).hit.after);
});

test('blade edge and handle stop at the first contact with no rubber-dependent rebound',()=>{
  for(const rubber of ['inverted','anti']) {
    for(const [part,p,v] of [['edge',[-1.4565,.104,.27],[0,-4,0]],['handle',[-1.38,0,.12],[-6,0,0]]]) {
      const g=new Session({rubber});g.start(base);
      g.state.ball={p,v,w:[0,0,0],t:.1};
      const state=g.step(.025,base);
      assert.equal(state.phase,'ended');assert.equal(state.outcome,'unassessed');
      assert.equal(state.fault,part);assert.equal(state.hit,null);assert.equal(state.landing,null);
      const contact=state.events.at(-1);
      assert.equal(contact.kind,part);
      assert.ok(Math.abs(distance(state.ball.p,contact.point)-P.R)<1e-6);
      assert.ok(state.t>.1 && state.t<.125);
    }
  }
});

test('once contact is measured, the ball reaches the same landing without further poses',()=>{
  const g=new Session({feed:'fast'});g.start(base);
  while(!g.state.hit) g.step(1/120,base);
  g.step(2,null);
  const regular=play({feed:'fast'});
  assert.equal(g.state.outcome,regular.outcome);
  assert.ok(distance(g.state.landing.p,regular.landing.p)<1e-6);
});
