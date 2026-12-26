const test = require('node:test');
const assert = require('node:assert/strict');
const {detectTable, detectTables, tableFromMask, detectBall, measureDiameter, ballFilter} = require('../dist/assets/video-detection.js');

function image(width, height, paint) {
  const data = new Uint8ClampedArray(width*height*4);
  for (let y=0; y<height; y++) for (let x=0; x<width; x++) {
    data.set([...paint(x,y),255],4*(width*y+x));
  }
  return {width,height,data};
}

const nearView = [[62,252],[378,242],[286,73],[151,82]];
const sideView = [[62.60,176.93],[368.45,200.39],[344.11,118.03],[118.26,105.36]];
const dist = (a,b) => Math.hypot(a[0]-b[0],a[1]-b[1]);

function court(corners,tableColour) {
  return image(440,287,(x,y)=>{
    const edges = corners.map((p,i)=>{
      const q=corners[(i+1)%4];
      return ((q[0]-p[0])*(p[1]-y)-(q[1]-p[1])*(p[0]-x))/dist(p,q);
    });
    const depth=Math.min(...edges), grain=((5*x+7*y)%8)-4;
    if (depth<0) return [73+grain,59+grain,49+grain];
    if (depth<2 || Math.abs(y-152)<1) return [218,226,221];
    return tableColour.map((v,i)=>v+grain+.06*y-i*.005*x);
  });
}

test('recovers the outer white perimeter despite a transverse net stripe and lighting gradient',()=>{
  for (const color of [[32,91,142],[28,107,72]]) {
    const table=detectTable(court(nearView,color));
    assert.ok(table);
    for (let i=0;i<4;i++) {
      assert.ok(dist(table.corners[i],nearView[i])<3, JSON.stringify(table.corners));
    }
  }
});

test('locates the baselines in sideline footage and rejects dominant blue or empty frames',()=>{
  const table=detectTable(court(sideView,[20,54,114]));
  assert.ok(table);
  for (const p of sideView) assert.ok(table.corners.some(q=>dist(p,q)<4));
  assert.ok(dist(table.corners[0],table.corners[1])<120,'baseline is the short edge');
  for (const color of [[15,70,118],[91,90,92]]) assert.equal(detectTable(image(64,48,()=>color)),null);
  assert.equal(detectTable({width:20,height:20,data:[]}),null);
});

test('a quarter-turned perimeter is returned in the original portrait pixels',()=>{
  const upright=court(nearView,[32,91,142]);
  for(const clockwise of [true,false]){
    const frame=image(upright.height,upright.width,(x,y)=>{
      const u=clockwise?y:upright.width-1-y, v=clockwise?upright.height-1-x:x;
      const i=4*(v*upright.width+u);
      return upright.data.slice(i,i+3);
    });
    const found=detectTable(frame);
    assert.ok(found?.perimeter);
    for(const [u,v] of nearView){
      const expected=clockwise?[upright.height-1-v,u]:[v,upright.width-1-u];
      assert.ok(found.corners.some(q=>dist(expected,q)<3),JSON.stringify(found));
    }
  }
});

function lowResMask(inside, value=1) {
  const width=128, height=72;
  const data=Uint8Array.from({length:width*height},(_,j)=>{
    const x=j%width, y=Math.floor(j/width);
    return inside((x+.5)*440/width-.5,(y+.5)*287/height-.5,x,y) ? value : 0;
  });
  return {width,height,data};
}

function insideTable(corners, x, y) {
  return corners.every((a,i)=>{
    const b=corners[(i+1)%4];
    return (b[0]-a[0])*(y-a[1])-(b[1]-a[1])*(x-a[0])<=0;
  });
}

const far=[[265,124],[426,118],[382,31],[303,33]];
const near=[[15,267],[258,260],[220,142],[72,140]];
function twoTables(big,small,colour=[32,90,148]) {
  const frame=court(big,colour),other=court(small,[30,94,151]);
  for(let y=0;y<frame.height;y++) for(let x=0;x<frame.width;x++) {
    if(!insideTable(small,x,y)) continue;
    const k=4*(y*frame.width+x);
    frame.data.set(other.data.subarray(k,k+4),k);
  }
  return frame;
}
function assertTable(found,expected) {
  assert.ok(found && expected.every(p=>found.corners.some(q=>dist(p,q)<4)),JSON.stringify(found));
}

test('a larger neutral table wins over stronger blue rails in the same frame',()=>{
  const lines=require('../dist/assets/video-table-lines.js');
  const frame=twoTables(near,far,[72,72,72]);
  const mask=lowResMask((x,y)=>insideTable(far,x,y));
  assertTable(lines.detect(frame),near);
  for(const prior of [null,mask]) {
    const tables=detectTables(frame,prior);
    assert.equal(tables.length,2);
    assertTable(tables[0],near);
    assertTable(tables[1],far);
    assert.ok(tables[0].confidence<tables[1].confidence);
  }
});

test('a large side view beats a smaller end-on perimeter with AI and with colour alone',()=>{
  const big=[[21,253],[278,253],[278,148],[21,148]];
  const frame=twoTables(big,far);
  const mask=lowResMask((x,y)=>insideTable(big,x,y));
  for(const prior of [null,mask]) assertTable(detectTable(frame,prior),big);
});

test('three tables in portrait and landscape use the same largest surface',()=>{
  const left=[[16,110],[157,106],[125,37],[45,41]];
  const frame=twoTables(near,far),other=court(left,[32,98,81]);
  const portrait=image(frame.height,frame.width,(u,v)=>{
    const x=v,y=frame.height-1-u,k=4*(y*frame.width+x);
    if(insideTable(left,x,y)) frame.data.set(other.data.subarray(k,k+4),k);
    return frame.data.subarray(k,k+3);
  });
  const tables=detectTables(frame);
  assert.equal(tables.length,3);
  assertTable(tables[0],near);
  assertTable(detectTable(portrait),near.map(([x,y])=>[frame.height-1-y,x]));
});

test('mask components are validated before comparison and ranked by area, not foreground count',()=>{
  const big=[[15,261],[227,261],[205,193],[43,193]], frame=twoTables(big,far);
  const mask=lowResMask((x,y)=>insideTable(far,x,y) ||
    insideTable(big,x,y) && !(x>67 && x<186 && y>214 && y<240));
  const area=mask.width*45;
  const count=a=>a.reduce((s,x)=>s+x,0);
  assert.ok(count(mask.data.subarray(0,area))>count(mask.data.subarray(area)));
  assertTable(tableFromMask(frame,mask),big);
  const cropped=lowResMask((x,y)=>insideTable(far,x,y) || (x<247 && y<120));
  assertTable(tableFromMask(frame,cropped),far);
});

test('aligned baselines do not join two tables across the aisle',()=>{
  const big=[[13,254],[223,254],[193,152],[36,152]],small=[[238,254],[426,254],[395,152],[264,152]];
  const frame=twoTables(big,small);
  const tables=detectTables(frame);
  assert.equal(tables.length,2);
  assertTable(tables[0],big);
  assertTable(tables[1],small);
});

test('projection area is independent of labels and a loose outline of the same table cannot win',()=>{
  const lines=require('../dist/assets/video-table-lines.js');
  const wide={corners:[[0,100],[200,100],[106,0],[94,0]]};
  const big={corners:[[260,0],[380,0],[380,100],[260,100]]};
  const apron={corners:[[250,0],[390,0],[390,150],[250,150]]};
  assert.deepEqual(lines.rankTables([wide,big,apron]),[big,wide]);
  assert.ok(lines.largerTable(big.corners,wide.corners.slice().reverse()));
  assert.ok(!lines.largerTable(apron.corners,big.corners));
});

test('refines low-resolution AI masks against image edges, bridging the net and ignoring a small island',()=>{
  for (const [q,value] of [[nearView,1],[sideView,255]]) {
    const mask=lowResMask((x,y,u,v)=>v!==35 && insideTable(q,x,y) || u>1 && u<8 && v>3 && v<7,value);
    const found=tableFromMask(court(q,[46,83,109]),mask);
    assert.ok(found && found.confidence>.65);
    for (const point of q) assert.ok(found.corners.some(p=>dist(point,p)<4),JSON.stringify(found.corners));
  }
});

test('restores rounded segmentation corners from the visible straight edges of a shallow table',()=>{
  const shallow=[[46,187],[388,199],[291,148],[134,141]];
  const mask=lowResMask((x,y)=>insideTable(shallow,x,y) && shallow.every(([u,v])=>Math.hypot(x-u,y-v)>12));
  const found=tableFromMask(court(shallow,[46,83,109]),mask);
  assert.ok(found);
  for (const point of shallow) assert.ok(found.corners.some(p=>dist(point,p)<5),JSON.stringify(found.corners));
});

function splitCourt(q,hiddenRail=false) {
  const G=require('../dist/assets/video-geometry.js');
  const flat={plane:G.calibrate(q,440,287).plane};
  const [n,f]=[-1.37,1.37].map(x=>G.project(flat,[x,0,0]));
  const half=[q[0],n,f,q[3]];
  const original=court(q,[44,86,158]);
  const dx=f[0]-n[0],dy=f[1]-n[1],len=Math.hypot(dx,dy);
  const frame=image(440,287,(x,y)=>{
    const signed=(dx*(y-n[1])-dy*(x-n[0]))/len;
    if(hiddenRail && signed>56 || !hiddenRail && y>172 && signed>7 && signed<80)
      return [150+(x+y)%14,54,38];
    if(insideTable(q,x,y) && Math.abs(signed)<1.4) return [230,234,225];
    return original.data.subarray(4*(y*440+x),4*(y*440+x)+3);
  });
  return {frame,half,n,f};
}

test('an AI mask that stops at the doubles line must recover the true opposite rail',()=>{
  const rails=require('../dist/assets/video-table-lines.js');
  const q=[[49,218],[361,229],[307,90],[94,80]];
  const {frame,half}=splitCourt(q);
  assert.equal(rails.surfaceSplit(frame,half),1);
  const full=rails.completePerimeter(frame,half);
  assert.ok(full);
  for(let i=0;i<4;i++) assert.ok(dist(full[i],q[i])<4,JSON.stringify(full));
  assert.equal(rails.surfaceSplit(frame,q),-1);
  const mask=lowResMask((x,y)=>insideTable(half,x,y));
  for(const found of [tableFromMask(frame,mask),detectTable(frame,mask)]) {
    assert.ok(found);
    for(const p of q) assert.ok(found.corners.some(v=>dist(v,p)<5),JSON.stringify(found));
  }
  const turned=image(frame.height,frame.width,(u,v)=>{
    const k=4*((frame.height-1-u)*frame.width+v);
    return frame.data.subarray(k,k+3);
  });
  const turn=p=>[frame.height-1-p[1],p[0]];
  const other=rails.completePerimeter(turned,half.slice().reverse().map(turn));
  assert.ok(other);
  for (const p of q) assert.ok(other.some(v=>dist(v,turn(p))<4),JSON.stringify(other));
});

test('an internal stripe cannot fix a metric camera without a visible outer rail',()=>{
  const rails=require('../dist/assets/video-table-lines.js'),auto=require('../dist/assets/video-autocal.js');
  const q=[[49,218],[361,229],[307,90],[94,80]];
  const {frame,half}=splitCourt(q,true);
  assert.equal(rails.surfaceSplit(frame,half),1);
  assert.equal(rails.completePerimeter(frame,half),null);
  const mask=lowResMask((x,y)=>insideTable(half,x,y));
  assert.equal(tableFromMask(frame,mask),null);
  for (const evidence of [{perimeter:true},{surfaceMask:true},{perimeter:true,inherited:true}])
    assert.equal(auto.observe(frame,{corners:half,confidence:.95,...evidence},0,880,574),null);
});

test('rejects cropped, empty, sparse, round and unsupported AI table masks',()=>{
  const frame=court(nearView,[46,83,109]);
  const truncated=[[0,252],...nearView.slice(1)];
  const invalid=[null,{width:32,height:32,data:[]},lowResMask(()=>false),
    lowResMask((x,y)=>Math.hypot(x-195,y-120)<4),
    lowResMask((x,y)=>insideTable(truncated,x,y) || x<4 && y>246 && y<254),
    lowResMask((x,y)=>Math.hypot((x-220)/1.8,y-165)<64)];
  for (const bad of invalid) assert.equal(tableFromMask(frame,bad),null);
  const plausible=lowResMask((x,y)=>insideTable(nearView,x,y));
  assert.equal(tableFromMask(image(440,287,()=>[77,77,77]),plausible),null);
});

function balls(discs=[], background=[28,70,101]) {
  return image(320,200,(x,y)=>{
    const base=background.map(v=>v+(x*3+y*7)%3);
    if (x===40 || x===41) return [225,226,222];  // stationary table marking
    for (const b of discs) {
      const dx=x-b.x,dy=y-b.y,angle=b.angle||0;
      const u=dx*Math.cos(angle)+dy*Math.sin(angle),v=-dx*Math.sin(angle)+dy*Math.cos(angle);
      const d=(Math.hypot(u/b.rx,v/(b.ry||b.rx))-1)*b.rx;
      const weight=Math.max(0, Math.min(1,.5-d/(b.blur||1)));
      if (weight>0 && (b.clip==null || dx<b.clip)) {
        return (b.fill||[225,231,229]).map((z,i)=>base[i]+weight*(z-base[i]));
      }
    }
    return base;
  });
}

test('reports a subpixel centre, an apparent disc diameter in frame pixels, and a conservative diameter uncertainty',()=>{
  for (const fill of [[225,231,229],[238,153,54]]) {
    const old=balls([{x:67,y:84,rx:4.5,fill}]);
    const found=detectBall(balls([{x:84.2,y:81.7,rx:4.5,fill}]),old);
    assert.ok(found);
    assert.ok(Math.hypot(found.x-84.2,found.y-81.7)<.7);
    assert.ok(Math.abs(found.diameterPx-9)<1);
    assert.ok(found.diameterSigmaPx>=.8);
  }
});

test('does not convert motion streak, partly masked disc, defocus, undersampling or clipped whites into a metric-size observation',()=>{
  for (const shape of [{rx:5.8,ry:2.5,angle:.6},{rx:5,clip:1},{rx:4.8,blur:6},{rx:2},{rx:4,fill:[255,255,255]}]) {
    const found=detectBall(balls([{x:93,y:70,...shape}]),balls([{x:79,y:70,...shape}]),
      {history:[{x:79,y:70,t:1}],t:1.02});
    assert.ok(found,JSON.stringify(shape));
    assert.equal(found.diameterPx,null,JSON.stringify(shape));
    assert.equal(found.diameterSigmaPx,null);
  }
});

test('static lines, a camera cut and equal candidates yield gaps, while a recent track can disambiguate',()=>{
  const bg=balls(), a={x:95,y:75,rx:4}, b={x:225,y:110,rx:4};
  assert.equal(detectBall(bg,null),null);
  assert.equal(detectBall(bg,bg),null);
  assert.equal(detectBall(balls(),balls([],[199,203,171])),null);
  assert.equal(detectBall(balls([a,b]),bg),null);
  const tracked=detectBall(balls([a,b]),bg,{history:[{x:89,y:73,t:.25}],t:.28});
  assert.ok(tracked && Math.abs(tracked.x-a.x)<1);
});

test('neighbouring table distractors are removed before classic and temporal selection, leaving lobs visible',()=>{
  const {resolve}=require('../dist/assets/video-ball-path.js');
  const target=[[20,120],[170,120],[140,50],[60,50]],other=[[195,130],[260,130],[250,90],[200,90]];
  const acceptBall=ballFilter(target,[other]);
  const found=detectBall(balls([{x:95,y:75,rx:4},{x:225,y:110,rx:4}]),balls(),{acceptBall});
  assert.ok(found && Math.abs(found.x-95)<1);
  assert.ok(acceptBall({x:125,y:18}));
  const native=ballFilter(target,[other],2,2);
  const rows=Array.from({length:8},(_,i)=>{
    const primary={x:440+2*i,y:220,confidence:.99};
    const candidates=[primary,{...primary,temporalCenter:true}];
    if(i!==3) candidates.push({x:170+5*i,y:150,confidence:.76});
    return {t:i/60,primary,candidates,acceptBall:native};
  });
  const selected=resolve(rows,640);
  assert.equal(selected.length,7);
  assert.ok(selected.every(p=>p.x<220 && p.t!==3/60));
  assert.equal(ballFilter(target,[]),null);
});

test('native crop measurement recovers a resolvable diameter after an approximate centre search',()=>{
  const frame=balls([{x:153.4,y:92.3,rx:6}]);
  const result=measureDiameter(frame,152.7,92.9,5.7);
  assert.ok(Math.abs(result.diameterPx-12)<.8);
  assert.equal(measureDiameter(frame,1,2,5).diameterPx,null);
  assert.equal(measureDiameter(balls([{x:80,y:60,rx:8,ry:3}]),80,60,5).diameterPx,null);
});

test('finds all four painted outer edges on a warm green end-on table with a net and a misleading backdrop',()=>{
  const painted=require('../dist/assets/video-table-lines.js');
  const quad=[[57,245],[385,249],[280,154],[166,152]];
  const frame=court(quad,[102,123,82]);
  for(let y=0;y<frame.height;y++) for(let x=0;x<frame.width;x++){
    const i=4*(y*frame.width+x);
    if(y<144) frame.data.set([89,118,128,255],i);
    if(y>=169 && y<=171 && x>=128 && x<=327) frame.data.set([241,244,229,255],i);
    if(y<25 || y>272 || x<20 || x>416) frame.data.set([23,31,35,255],i);
  }
  const found=painted.detect(frame);
  assert.ok(found);
  for(const point of quad) assert.ok(found.corners.some(p=>dist(p,point)<4),JSON.stringify(found.corners));
  // A picture clipped above the far edge has no four-corner calibration.
  const clipped={width:frame.width,height:95,data:frame.data.slice(164*frame.width*4,259*frame.width*4)};
  assert.equal(painted.detect(clipped),null);
});

test('confirms a stationary painted perimeter and discards it when its edges disappear',()=>{
  const lines=require('../dist/assets/video-table-lines.js');
  const frame=court(nearView,[32,91,142]),quad=lines.detect(frame);
  const ref=lines.reference(frame,quad);
  assert.ok(ref && lines.stillVisible(frame,ref));
  const moved=court(nearView.map(([x,y])=>[x+26,y-9]),[32,91,142]);
  assert.equal(lines.stillVisible(moved,ref),false);
  assert.equal(lines.stillVisible(image(440,287,()=>[88,123,120]),ref),false);
});

test('full image markings recover a distant off-axis table even when the AI mask includes its apron',()=>{
  const q=[[115,181],[318,184],[324,125],[144,123]];
  const frame=court(q,[52,105,121]);
  for(let y=186;y<243;y++) for(let x=140;x<291;x++){
    const i=4*(y*frame.width+x);
    frame.data.set([36,46,192,255],i);
  }
  const apron=[[116,242],[301,242],q[2],q[3]];
  const mask=lowResMask((x,y)=>insideTable(apron,x,y));
  const found=detectTable(frame,mask);
  assert.ok(found?.perimeter);
  for(const p of q) assert.ok(found.corners.some(v=>dist(p,v)<3),JSON.stringify(found));
});

test('recognises a translated perimeter with one edge occluded using its other three markings',()=>{
  const lines=require('../dist/assets/video-table-lines.js');
  const original=court(nearView,[32,91,142]),ref=lines.reference(original,lines.detect(original));
  const moved=court(nearView.map(([x,y])=>[x+3,y-2]),[32,91,142]);
  for(let y=20;y<272;y++) for(let x=0;x<151;x++) moved.data.set([164,74,43,255],4*(y*moved.width+x));
  const tracked=lines.follow(moved,ref);
  assert.ok(tracked);
  assert.equal(tracked.inherited,true);
  for(const p of nearView) assert.ok(tracked.corners.some(v=>dist([p[0]+3,p[1]-2],v)<3));
});

test('stationary off-table texture confirms a known corner when only two non-parallel rails remain',()=>{
  const lines=require('../dist/assets/video-table-lines.js');
  const original=court(nearView,[39,82,144]),{width,height,data}=original;
  for(let y=0;y<height;y++) for(let x=0;x<width;x++){
    if(x>=48 && x<=391 && y>=65 && y<=263) continue;
    const light=((Math.floor(x/5)+Math.floor(y/7)*3)%5)*39+31;
    data.set([light,light,light,255],4*(y*width+x));
  }
  const ref=lines.reference(original,{corners:nearView,perimeter:true});
  assert.ok(ref && lines.sameScene(original,ref));
  const hidden={...original,data:data.slice()};
  for(let y=68;y<223;y++)for(let x=55;x<279;x++)hidden.data.set([212,73,25,255],4*(y*width+x));
  assert.equal(lines.follow(hidden,ref),null);
  assert.equal(lines.occluded(hidden,ref),true);

  const differentBackground={...hidden,data:hidden.data.slice()};
  for(let y=0;y<height;y++) for(let x=0;x<width;x++){
    if(x>=48 && x<=391 && y>=65 && y<=263) continue;
    differentBackground.data.set([170,36,41,255],4*(y*width+x));
  }
  assert.equal(lines.occluded(differentBackground,ref),false);
  const missing={...hidden,data:hidden.data.slice()};
  for(let y=175;y<254;y++)for(let x=287;x<393;x++)missing.data.set([129,31,24,255],4*(y*width+x));
  assert.equal(lines.occluded(missing,ref),false);
});

test('a distant table can occupy less than a fifth of the frame width with four measured boundaries',()=>{
  const lines=require('../dist/assets/video-table-lines.js');
  const quad=[[178,211],[262,211],[256,155],[184,155]];
  for(const pigment of [[35,76,131],[34,30,34]]) {
    const frame=court(quad,pigment);
    const found=lines.detect(frame);
    assert.ok(found,JSON.stringify(pigment));
    for(const p of quad) assert.ok(found.corners.some(c=>dist(p,c)<3),JSON.stringify(found.corners));
  }
});

test('revisiting a thumbnail returns the same history record on every perimeter confirmation',()=>{
  const lines=require('../dist/assets/video-table-lines.js');
  const frame=court(nearView,[32,91,142]),proposal=lines.detect(frame);
  const sample={t:.08,frame:lines.thumbnail(frame),previous:null,confirmed:false};
  const history=[sample];
  const [first]=lines.lookBack(frame,proposal,history);
  assert.strictEqual(first.sample,sample);
  first.sample.previous={t:sample.t,corners:first.found.corners};
  first.sample.confirmed=true;
  const [second]=lines.lookBack(frame,proposal,history);
  assert.strictEqual(second.sample.previous,first.sample.previous);
  assert.equal(second.sample.confirmed,true);
  assert.equal(lines.lookBack(frame,proposal,history.filter(s=>!s.confirmed)).length,0);
});
