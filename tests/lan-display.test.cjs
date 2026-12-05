const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Tracker}=require('../dist/assets/phone-motion.js');
const {Session}=require('../dist/assets/phone-rally.js');
const {materials}=require('../dist/assets/physics.js');
const {create,compact,valid,validCommand,intermediate}=require('../dist/assets/lan-display.js');

function frame() {
  const s=new Tracker().state;
  return {s,phase:'idle',message:'校准位置是本次挥拍的位移原点。',practiceNote:'',origin:27,seq:1,stamp:20,epoch:0,shotId:0,
    hz:0,centered:false,moved:false,canServe:false,feed:'slow',rubber:'inverted',game:null,countdown:0};
}

test('telemetry retains SI values, spin, exact hit and landing through a whole measured-paddle return',()=>{
  const f=frame(),session=new Session({feed:'fast'});
  const pose={valid:true,center:[-1.45,0,.27],normal:[1,0,0],up:[0,0,1],velocity:[0,0,0],angularVelocity:null};
  f.game=session.state;
  assert.ok(valid(compact(f)));
  assert.ok(session.start(pose));
  f.game=session.state;
  for(let i=0;i<500&&f.game.phase!=='ended';i++) {
    session.step(1/120,pose);
    const packet=compact(f);
    assert.ok(valid(packet));
    assert.ok(Buffer.byteLength(JSON.stringify(packet))<4096);
  }
  assert.equal(f.game.outcome,'in');
  const {game}=compact(f);
  assert.ok(game.trail.length<=20);
  assert.deepEqual(game.trail.map(e=>e.t),game.trail.map(e=>e.t).sort((a,b)=>a-b));
  for(const mark of [game.incomingBounce,game.hit,game.landing]) {
    assert.deepEqual(game.trail.find(p=>p.t===mark.t)?.p,mark.p);
  }
  assert.deepEqual(game.ball.w,f.game.ball.w.map(x=>Math.round(x*1e4)/1e4));
  assert.equal(game.hit.speed,f.game.hit.speed);
  assert.equal(game.hit.spin,f.game.hit.spin);
});

test('wire frames reject malformed geometry and impossible data and cover the lab materials',()=>{
  const f=compact(frame());
  const uncertain=frame();uncertain.s.positionUncertain=true;
  assert.equal(compact(uncertain).s.positionUncertain,true);
  assert.ok(valid({...f,s:{...f.s,positionUncertain:undefined}}));
  assert.equal(valid({...f,s:{...f.s,positionUncertain:'yes'}}),false);
  for(const rubber of Object.keys(materials))assert.ok(valid({...f,rubber}));
  for(const bad of [null,{}, {...f,seq:-1},{...f,s:{...f.s,position:[NaN,1,2]}},
    {...f,s:{...f.s,longAxis:f.s.normal}},{...f,game:{phase:'outgoing',trail:[]}}])assert.equal(valid(bad),false);
  assert.ok(validCommand({action:'settings',rubber:'long',feed:'fast'}));
  assert.equal(validCommand({action:'settings',rubber:'unknown',feed:'slow'}),false);
  assert.equal(validCommand({action:'calibrate'}),false);
});

test('interpolation keeps a physical paddle frame and never interpolates across a shot, reset or contact',()=>{
  const a=compact(frame()), b=structuredClone(a);
  b.s.normal=[1,0,0];b.s.longAxis=[0,0,-1];b.s.position=[.2,0,0];b.stamp+=30;
  a.game={phase:'incoming',ball:{t:.3,p:[.5,0,.25]}};b.game={phase:'incoming',ball:{t:.33,p:[.4,0,.2]}};
  const middle=intermediate(a,b,.5);
  assert.ok(Math.abs(Math.hypot(...middle.s.normal)-1)<1e-8);
  assert.ok(Math.abs(Math.hypot(...middle.s.longAxis)-1)<1e-8);
  assert.ok(Math.abs(middle.s.normal.reduce((v,x,i)=>v+x*middle.s.longAxis[i],0))<1e-8);
  assert.deepEqual(middle.s.position,[.1,0,0]);assert.equal(middle.game.ball.p[0],.45);
  for(const update of [{epoch:1},{shotId:1},{stamp:a.stamp+500}]) {
    const next={...b,...update};assert.equal(intermediate(a,next,.5),next);
  }
  b.game.incomingBounce={t:.32,p:[.41,0,.02]};
  assert.equal(intermediate(a,b,.5).game,b.game);
});

test('role, packet ordering, timeout, commands and reconnection share one writer',t=>{
  let tick;
  global.requestAnimationFrame=fn=>{tick=fn;return 1;};global.cancelAnimationFrame=()=>{};
  let display=true;
  const received=[],sent=[],g=create({capture:frame,redraw:()=>{},applyCommand:c=>received.push(c),
    isDisplay:()=>display,isController:()=>!display});
  t.after(()=>{g.disconnect();delete global.requestAnimationFrame;delete global.cancelAnimationFrame;});
  const transmit=(k,p)=>sent.push([k,p]),f=compact(frame());
  assert.equal(g.connect('controller',transmit),false);assert.ok(g.connect('display',transmit));
  assert.equal(g.receive('command',{action:'feed'}),false);assert.ok(g.receive('frame',f));
  assert.ok(g.receive('frame',{...f,seq:3,stamp:60}));assert.equal(g.receive('frame',{...f,seq:2}),false);
  g.command({action:'recenter'});assert.deepEqual(sent.shift(),['command',{action:'recenter'}]);
  tick(performance.now()+1500);assert.equal(g.stale,true);assert.equal(g.read(performance.now()),null);
  g.command({action:'feed'});assert.equal(sent.length,0);
  assert.ok(g.receive('frame',{...f,seq:4}));assert.equal(g.stale,false);
  g.disconnect();assert.equal(g.connected,false);assert.equal(g.receive('frame',f),false);
  assert.ok(g.connect('display',transmit));assert.ok(g.receive('frame',f));
  display=false;assert.ok(g.connect('controller',transmit));
  assert.equal(sent[0][0],'frame');assert.ok(valid(sent[0][1]));
  assert.equal(g.receive('frame',f),false);assert.ok(g.receive('command',{action:'end'}));
  assert.deepEqual(received,[{action:'end'}]);
  g.disconnect();
});

test('a stop and a restart use the measured pose immediately, including after loss',t=>{
  let tick;
  global.requestAnimationFrame=fn=>{tick=fn;return 1;};global.cancelAnimationFrame=()=>{};
  const g=create({capture:frame,redraw:()=>{},applyCommand:()=>{},isDisplay:()=>true,isController:()=>false});
  t.after(()=>{g.disconnect();delete global.requestAnimationFrame;delete global.cancelAnimationFrame;});
  g.connect('display',()=>{});
  const base=compact(frame());
  function packet(seq,x,still){
    return {...base,phase:'active',seq,stamp:seq*33,s:{...base.s,status:'tracking',reason:'ready',still,
      position:[x,.15,.12],velocity:[still?0:1.25,0,0]}};
  }
  const moving=packet(1,.2,false),rest=packet(2,.23,true),restart=packet(3,.27,false);
  g.receive('frame',moving);
  g.receive('frame',rest);
  assert.deepEqual(g.read(0).s.position,rest.s.position);
  assert.deepEqual(g.read(performance.now()+700).s.position,rest.s.position);
  g.receive('frame',restart);
  assert.deepEqual(g.read(0).s.position,restart.s.position);
  const afterLoss=packet(5,.34,false);
  g.receive('frame',afterLoss);
  assert.deepEqual(g.read(0).s.position,afterLoss.s.position);
  assert.equal(g.receive('frame',packet(4,.30,false)),false);
  tick(performance.now()+1500);
  assert.equal(g.read(performance.now()),null);
  assert.deepEqual(g.heldFrame.s.position,afterLoss.s.position);
  const resumed=packet(6,.37,false);
  g.receive('frame',resumed);
  assert.equal(g.heldFrame,null);
  assert.deepEqual(g.read(0).s.position,resumed.s.position);
  g.disconnect();
  assert.equal(g.heldFrame,null);
});

test('display preserves rest threshold and reports an unassessed handle contact without a fictitious return',()=>{
  const f=frame(),game=new Session({feed:'slow'});
  const pose={valid:true,center:[-1.45,0,.27],normal:[1,0,0],up:[0,0,1]};
  game.start(pose);
  game.state.ball={p:[-1.38,0,.12],v:[-6,0,0],w:[0,0,0],t:.1};
  f.game=game.step(.025,pose);
  f.s.restThreshold=.08;
  const packet=compact(f);
  assert.ok(valid(packet));
  assert.equal(packet.s.restThreshold,.08);
  assert.equal(packet.game.outcome,'unassessed');assert.equal(packet.game.fault,'handle');
  assert.equal(packet.game.hit,null);assert.equal(packet.game.landing,null);
});
