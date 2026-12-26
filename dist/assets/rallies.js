/* Choreographed examples. All ball states advance in SI units with the single-
   stroke solver. Authored strokes set the paddle velocity and face, never the
   outgoing ball velocity or spin. The local +X swing points toward the opponent. */
(() => {
  'use strict';
  const P=typeof window!=='undefined'?window.RubberPhysics:require('./physics.js');
  const runoutSolver=typeof window!=='undefined'?window.RubberRallyRunout:require('./rally-runout.js');
  const {minus,plus,scale,dot,direction,clamp}=P.vec;
  const list=[
    {id:'loop',name:'正手弧圈对拉',description:'双方以连续的前上挥拍拉出上旋。'},
    {id:'chop',name:'反手削球对弧圈',description:'中台削球练习，削球方站在端线后约 1 m，迎接连续弧圈。'},
    {id:'deepchop',name:'远台长胶削球对弧圈',description:'削球方在端线后约 2.5 至 3 m 站位，等来球落台并开始下降后反手削回。拉球方连续变换落点。'},
    {id:'lob',name:'正手扣杀对放高球',description:'近方退台放高球，远方等球落台反弹到高点后正手扣杀，连续对练。'},
    {id:'serve',name:'侧下旋发球接拧拉',description:'上抛发侧下旋短球，远方在台内反手拧拉接发。'},
    {id:'block',name:'快攻连续挡',description:'近方迎前快攻，远方以短动作借力挡回。'},
    {id:'short',name:'搓球后抢拉',description:'双方先用开放拍面搓下旋，转为抢拉和封挡。'}
  ];
  const types={
    lob:['正手放高球','inverted'],smash:['正手扣杀高球','inverted'],
    loop:['正手弧圈','inverted'],chop:['反手削球','long'],serve:['侧下旋发球','inverted'],
    flick:['反手拧拉','inverted'],drive:['正手快攻','short'],block:['反手挡回','inverted'],push:['搓下旋','inverted']
  };
  // Per stroke: technique, [face pitch, yaw, surface speed, swing elevation,
  // swing yaw] in degrees / m/s, then the receiver's world X position in m.
  // The values were chosen offline; the browser integrates every contact.
  const scripts={
    lob:[
      ['lob',[108.482,0.382,3.75,82.247,15.754],2.12],
      ['smash',[85.572,4.334,9.362,-27.67,14.422],-3.62],
      ['lob',[118.512,4.146,5.067,84.71,6.109],2.28],
      ['smash',[78.365,2.023,8.546,-24.005,-0.954],-3.72],
      ['lob',[127.69,0.089,4.77,84.384,-16.898],2.02],
      ['smash',[85.395,1.81,9.053,-22.822,-12.119],null]
    ],
    loop:[
      ['loop',[70.065,4.868,4.352,59.675,7.785],1.63],
      ['loop',[66.348,4.957,3.691,43.233,-18.468],-1.71],
      ['loop',[71.061,7.128,5.396,37.118,-22.291],1.72],
      ['loop',[65.701,-4.265,5.217,38.111,-29.534],-1.72],
      ['loop',[67.013,-5.159,5.617,46.376,9.388],1.73],
      ['loop',[70.171,7.983,3.213,33.035,5.469],-1.71],
      ['loop',[72.102,1.887,6.349,51.135,27.562],null]
    ],
    chop:[
      ['loop',[74.162,2.393,3.234,61.265,8.624],1.96],
      ['chop',[104.515,5.714,4.668,-42.439,-26.776],-1.6],
      ['loop',[102.34,-8.409,4.709,60.743,18.688],2.05],
      ['chop',[105.423,-0.538,4.199,-42.995,2.902],-1.64],
      ['loop',[103.603,4.176,4.507,67.189,1.917],2.07],
      ['chop',[105.121,0.499,4.792,-37,30.791],-1.71],
      ['loop',[88.242,8.447,6.712,61.196,-22.469],null]
    ],
    deepchop:[
      ['loop',[65.732,4.255,9.65,42.44,-0.629],3.42],
      ['chop',[107.003,3.32,6.487,-55.952,-17.437],-1.63],
      ['loop',[83.464,-2.304,13.708,50.694,8.595],3.63],
      ['chop',[99.389,3.442,5.386,-65.143,9.698],-1.7],
      ['loop',[82.284,-6.023,13.729,50.882,14.843],3.87],
      ['chop',[102.044,3.45,7.065,-59.216,11.72],-1.59],
      ['loop',[93.509,12.439,11.118,33.334,-5.448],3.96],
      ['chop',[102.406,-0.488,4.362,-43.518,-7.613],null]
    ],
    serve:[
      ['serve',[104.898,10.736,4.217,-34.398,-13.179],1.02],
      ['flick',[76.47,9.767,5.012,44.784,-37.855],-1.56],
      ['block',[83.484,-5.425,2.05,6.683,8.859],1.53],
      ['loop',[78.632,14.096,3.97,31.399,-10.231],-1.63],
      ['block',[79.893,-1.862,1.905,0,17.314],1.57],
      ['loop',[78.3,13.934,3.601,32.959,9.741],null]
    ],
    block:[
      ['drive',[79.596,1.663,1.921,36,12.141],1.53],
      ['block',[80.535,1.611,1.829,8.505,14.587],-1.55],
      ['drive',[80.909,10.249,3.597,18.998,-10.798],1.57],
      ['block',[80.416,-6.297,1.746,4.066,-31.205],-1.57],
      ['drive',[76.68,0.983,4.336,35.55,3.611],1.54],
      ['block',[76.22,3.582,1.719,0.936,27.617],-1.58],
      ['drive',[77.012,3.215,4.057,34.631,-3.106],null]
    ],
    short:[
      ['push',[124.509,-13.431,3.4,-27.042,29.426],1.04],
      ['push',[136.032,15.039,3.4,-17.346,3.221],-1.21],
      ['push',[139.439,-0.368,3.4,-4.266,33.364],1.46],
      ['loop',[91.196,16.757,6.196,59.54,-14.632],-1.66],
      ['block',[78.788,-0.476,1.393,0,-11.337],1.62],
      ['loop',[76.363,6.673,4.807,35.155,19.581],null]
    ]
  };
  function playerAt(point,side) {
    const playerX=side*Math.max(1.43,side*point[0]+.42),playerY=point[1]+side*.12;
    const playerHeight=side<0?175:171;
    return P.playerGeometry({...P.defaults,playerX,playerY,playerHeight,reachForward:point[0]-playerX,
      reachAcross:point[1]-playerY,reachVertical:point[2]-(playerHeight/100*.82-P.TABLE.height)});
  }
  function strike(before,side,type,settings,edit={},environment) {
    const [baseFace,heading,baseSpeed,lift,swingHeading]=settings;
    const face=edit.face??baseFace,speed=edit.speed??baseSpeed,yaw=side<0?heading:180+heading;
    const normal=direction(face-90,yaw),racketVelocity=scale(direction(lift,side<0?swingHeading:180+swingHeading),speed);
    const [label,baseRubber]=types[type],rubber=edit.rubber??baseRubber,config={...P.defaults,...environment,...P.rubberDefaults(rubber)};
    config.sponge=edit.sponge??config.sponge;
    config.spongeHard=edit.spongeHard??config.spongeHard;
    const contact=P.contactState(before,normal,racketVelocity);
    const response=P.materialResponse(config,-contact.vn,contact.slip);
    const after=P.collide(before,normal,racketVelocity,response);
    const point=before.p,contactPoint=minus(point,scale(normal,P.R));
    const player=playerAt(point,side);
    return {t:before.t,side,key:type,type,label,rubber,sample:config.sample,point,contactPoint,normal,racketVelocity,
      face,faceYaw:yaw,heading,speed,lift,swingHeading,config,contact,
      faceBack:type==='chop'?12:-10,faceFollow:type==='chop'?-9:8,player,before,after,response};
  }
  function planeTime(s,step,guess,axis,target,air=P.defaults.air) {
    let dt=step*guess;
    for(let i=0;i<3;i++) {
      const b=P.advance(s,dt,air),gap=b.p[axis]-target;
      if(Math.abs(gap)<1e-10 || Math.abs(b.v[axis])<1e-9) return b;
      dt=clamp(dt-gap/b.v[axis],0,step);
    }
    return P.advance(s,dt,air);
  }
  // Record until the receiver intercepts the shot after its legal bounce(s),
  // or the point ends. A net strike/edge/out never becomes a phantom receiver.
  function fly(start,side,receiveX,serve,step=P.STEP,points,events,receiver,environment=P.defaults) {
    const required=serve?2:1,bounces=[];
    let s=start,clearance=null;
    while(s.t-start.t<3) {
      const b=P.advance(s,step,environment.air),e=P.nextEvent(s,b);
      const dx=b.p[0]-s.p[0],f=receiveX===null?Infinity:(receiveX-s.p[0])/dx;
      if(s.p[0]*b.p[0]<=0 && dx!==0) {
        const fNet=-s.p[0]/dx;
        if(Math.abs(s.p[1]+(b.p[1]-s.p[1])*fNet)<=P.TABLE.netHalf)
          clearance=s.p[2]+(b.p[2]-s.p[2])*fNet-P.R-P.TABLE.net;
      }
      if(bounces.length===required && dx*side<0 && f>=0 && f<=1 && (!e||f<e.fraction)) {
        const intercept=planeTime(s,step,f,0,receiveX,environment.air);
        // In an edited run the receiver still has the nominal reach at the
        // scheduled station. If it cannot reach the ball, continue free flight.
        if(!receiver || P.vec.length(minus(intercept.p,receiver.shoulder))<=receiver.armLength+.15) {
          s=intercept;points?.push(s);return {kind:'racket',s,bounces,clearance};
        }
        receiveX=null;
      }
      if(!e){s=b;points?.push(s);continue;}
      const impact=P.impactState(s,step,e,environment.air);
      s=impact.state;
      const top=e.kind==='table' && P.isPlayingSurface(impact.normal);
      points?.push(s);
      const entry={kind:e.kind,t:s.t,p:s.p,normal:impact.normal,side:s.p[0]<0?-1:1,before:s,after:null};
      events?.push(entry);
      if(!top) return {kind:e.kind,s,bounces,clearance};
      bounces.push(entry);s=P.tableRebound(s,impact.normal,environment);entry.after=s;points?.push(s);
      const correctSide=serve && bounces.length===1?side:-side;
      if(entry.side!==correctSide || bounces.length>required) return {kind:'table',s,bounces,clearance};
    }
    return {kind:'timeout',s,bounces,clearance};
  }
  function opening(id) {
    if(id==='serve') {
      const p=[-1.58,-.20,.29],initial={p,v:[0,0,2.65],w:[0,0,0],t:0};
      const points=[initial];let s=initial,apex=initial;
      while(s.t<1) {
        const b=P.advance(s,P.STEP,P.defaults.air);
        if(b.p[2]>apex.p[2]) apex=b;
        if(b.v[2]<0 && b.p[2]<=.29) {
          s=planeTime(s,P.STEP,(.29-s.p[2])/(b.p[2]-s.p[2]),2,.29);
          points.push(s);break;
        }
        points.push(b);s=b;
      }
      return {s,points,events:[],toss:{start:0,release:p,apexTime:apex.t,apexPoint:apex.p,contactTime:s.t,side:-1}};
    }
    // Begin the clip on the previous return's first bounce on the near half.
    // These are the pre-impact conditions; the tabletop supplies the rebound.
    const short=id==='short';
    const lob=id==='lob';
    const before=lob?{p:[-.95,-.17,P.R],v:[-11,.18,-4.65],w:[0,-185,16],t:0}:short?{p:[-.1744212,.2278531,P.R],v:[-4.8651824,-.5113513,-2.0577322],w:[-12.9903944,123.595347,0],t:0}:
      {p:[-.4299932,-.5853114,P.R],v:[-8.7569541,1.8613481,-3.1888426],w:[-11.7065057,-55.074779,0],t:0};
    const points=[],events=[];
    const {s}=fly(before,1,lob?-3.55:short?-.82:-1.49,false,P.STEP,points,events);
    return {s,points,events,toss:null};
  }
  function getScript(id,variant) {
    const standard=scripts[id];if(!Array.isArray(standard)) throw RangeError('Unknown rally '+id);
    if(variant==='standard') return standard;
    if(variant!=='long') throw RangeError('Unknown rally length '+variant);
    const extensions=typeof window!=='undefined'?window.RubberRallyExtensions:require('./rally-extensions.js');
    const continuation=extensions?.[id];
    if(!continuation?.length) throw Error('Missing extended rally '+id);
    return standard.slice(0,-1).concat(continuation);
  }
  function build(id,edits={},baseline,variant='standard',videoContact=null) {
    const script=getScript(id,variant);
    const environment=P.videoEnvironment(videoContact?.environment);
    const custom=Object.keys(edits).length>0;
    if(custom && (baseline?.id!==id || baseline.variant!==variant || baseline.custom)) baseline=build(id,{},undefined,variant,videoContact);
    const openingState=videoContact?{s:videoContact.state,points:[videoContact.state],events:[],toss:null}:opening(id);
    const {points,toss,events,s:initial}=openingState,strokes=[],attempts=[];
    let s=initial,side=videoContact?.side??-1,endReason='';
    const mirror=-side;
    for(const [i,[type,settings,receiveX]] of script.entries()) {
      const hit=strike(s,side,type,settings,edits[i],environment);
      attempts.push(hit);
      if(hit.after===hit.before) {
        if(!custom && !videoContact) throw Error('The two surfaces are separating at '+id+' '+type);
        s=fly(s,side,null,false,P.STEP,points,events,null,hit.config).s;endReason='miss';break;
      }
      strokes.push(hit);points.push(hit.after);
      const receiver=custom?baseline.strokes[i+1]?.player:null;
      const station=receiveX===null?null:mirror*receiveX;
      const segment=fly(hit.after,side,station,type==='serve',P.STEP,points,events,receiver,hit.config);
      hit.clearance=segment.clearance;s=segment.s;
      if(receiveX!==null && segment.kind!=='racket') {
        if(!custom && !videoContact) throw Error('Return missed the receiver in '+id+' '+type);
        endReason=segment.kind;break;
      }
      side=-side;
    }
    // fly() returns an outgoing state for a tabletop bounce, and an incoming
    // one for the first floor, net or side impact. Resolve that contact once.
    const lastEvent=events.at(-1);
    const pending=lastEvent?.before===s && !lastEvent.after?lastEvent:null;
    const runout=runoutSolver.simulate(s,pending,environment);
    if(pending) {
      events.pop();
      points[points.length-1]=runout.points[0];
    }
    return {...list.find(r=>r.id===id),variant,duration:runout.rest.t,runout,
      points:points.concat(runout.points.slice(1)),strokes,events:events.concat(runout.events),toss,attempts,
      plannedStrokes:custom?baseline.strokes:strokes,custom,endReason};
  }
  const api={list,build,playerAt,strokeCount:(id,variant='standard')=>getScript(id,variant).length};
  if(typeof module!=='undefined'&&module.exports) module.exports=api;
  if(typeof window!=='undefined') window.RubberRallies=api;
})();
