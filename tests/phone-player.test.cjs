const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const vm=require('node:vm');
const source=readFileSync(require.resolve('../dist/assets/phone-player.js'),'utf8');

class Element extends EventTarget {
  constructor(){
    super();this.children=new Map();this.classList={toggle(){}};
    this.rows=Array.from({length:3},()=>({cells:Array.from({length:4},()=>({}))}));
  }
  querySelector(id){if(!this.children.has(id))this.children.set(id,new Element());return this.children.get(id);}
  querySelectorAll(){return [];}
  getElementById(id){return this.querySelector(id);}
  add(){} setAttribute(){} removeAttribute(){}
  getBoundingClientRect(){return {top:0};}
  reportValidity(){return true;}
}

async function receive(paintEvery,remote) {
  let now=1000,pendingPaint=null,mirror,sampledNormal;
  const rally=require('../dist/assets/phone-rally.js');
  class ObservedSession extends rally.Session {
    sample(t,pose){sampledNormal=pose?.normal;return super.sample(t,pose);}
  }
  const document=new Element(),window=new EventTarget(),get=id=>document.getElementById(id);
  document.body=new Element();get('phone-origin').valueAsNumber=27;
  get('phone-feed').value='fast';get('phone-rubber').value='inverted';
  Object.assign(window,{isSecureContext:true,DeviceMotionEvent:Event,DeviceOrientationEvent:Event,
    RubberPhysics:require('../dist/assets/physics.js'),RubberPhoneMotion:require('../dist/assets/phone-motion.js'),
    RubberPhoneRally:{...rally,Session:ObservedSession},RubberRallyScene:{drawPhone(){}},RubberRallyPlayer:{route(){}},
    RubberI18n:{t:x=>x},RubberLanDisplay:{create(options){mirror=options;return {disconnect(){}};}}});
  vm.runInNewContext(source,{window,document,location:{hash:remote?'#phone-controller':'#phone'},innerHeight:800,
    performance:{now:()=>now,timeOrigin:1.7e12},Option:class {},Event,clearInterval(){},setInterval(){return 1;},
    requestAnimationFrame(cb){pendingPaint=cb;return 1;},cancelAnimationFrame(){pendingPaint=null;}});
  function event(type,values,stamp=now){
    const e=new Event(type);
    Object.assign(e,values);Object.defineProperty(e,'timeStamp',{value:stamp});
    window.dispatchEvent(e);
  }
  function motion(){
    event('devicemotion',{acceleration:{x:0,y:0,z:0},rotationRate:{alpha:0,beta:0,gamma:0}});
  }
  get('phone-start').dispatchEvent(new Event('click'));
  await new Promise(resolve=>setImmediate(resolve));
  event('deviceorientation',{alpha:0,beta:0,gamma:0});
  for(let i=0;i<135;i++){now+=10;motion();}
  event('deviceorientation',{alpha:0,beta:-90,gamma:0});
  now+=10;motion();
  assert.equal(mirror.capture(now).canServe,true);
  if(remote) mirror.applyCommand({action:'feed'});
  else get('phone-serve').dispatchEvent(new Event('click'));
  for(let i=1;i<=400;i++){
    now+=10;
    if(i===160){
      event('deviceorientation',{alpha:0,beta:-90,gamma:0});
      event('deviceorientation',{alpha:0,beta:-55,gamma:0},now+10);
    }
    if(i===161)event('deviceorientation',{alpha:0,beta:-90,gamma:0});
    motion();
    if(i===160){
      assert.ok(sampledNormal[0]>.999,'the incoming ball sees the face measured at the motion timestamp');
      assert.ok(mirror.capture(now).s.normal[2]>.5,'the screen keeps the newer orientation');
    }
    if(i%paintEvery===0 && pendingPaint){
      const cb=pendingPaint;pendingPaint=null;cb(now);
    }
  }
  const state=mirror.capture(now).game;
  assert.equal(state.phase,'ended');assert.equal(state.outcome,'in');
  const paused=mirror.capture(now+700);
  assert.equal(paused.s.reason,'sampleGap');
  assert.equal(paused.hz,0);assert.equal(paused.canServe,false);
  assert.deepEqual(paused.s.position,mirror.capture(now).s.position);
  assert.equal(mirror.capture(now).s.reason,'ready');
  mirror.applyCommand({action:'recenter'});
  assert.equal(mirror.capture(now).game,null);
  return structuredClone(state);
}

test('production phone controller consumes every event without a paint; desktop feed shares its clock',async()=>{
  const phone=await receive(1,false),remote=await receive(Infinity,true);
  assert.deepEqual(remote.hit,phone.hit);
  assert.deepEqual(remote.landing,phone.landing);
});
