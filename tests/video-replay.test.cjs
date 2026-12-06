const assert = require('node:assert/strict');
const {positionAt} = require('../dist/assets/video-replay.js');

const flights = [
  [{t:1.25,p:[-1,.2,.3]}, {t:1.50,p:[0,.1,.65]}, {t:1.75,p:[1,0,.25]}],
  [{t:2.25,p:[.8,-.1,.02]}, {t:2.5,p:[0,-.2,.45]}]
];
assert.deepEqual(positionAt(flights,1.25),flights[0][0].p);
assert.deepEqual(positionAt(flights,1.5),flights[0][1].p);
assert.deepEqual(positionAt(flights,1.625),[.5,.05,.45]);
assert.deepEqual(positionAt(flights,2.5),flights[1][1].p);
for (const t of [0,1.751,2,2.249,3]) assert.equal(positionAt(flights,t),null);
assert.equal(positionAt([],1.25),null);

// Exercise the canvas entry point, including changing the camera while paused.
const fs = require('node:fs');
const vm = require('node:vm');
const traces = [], balls = [], dots = [];
let drag, lastBounds;
function context(markers) {
  return {
    save(){},restore(){},beginPath(){},stroke(){},fill(){},
    arc(x,y){markers.push({x,y,fill:this.fillStyle,stroke:this.strokeStyle});}
  };
}
const staticContext=context(dots), frameContext=context(balls);
const canvas={
  width:300,height:200,
  getBoundingClientRect:()=>({width:300,height:200}), addEventListener(){}
};
const window={
  devicePixelRatio:1,
  RubberPhysics:{TABLE:{halfLength:1.37},R:.02},
  RubberScene:{bindOrbitInput:(_canvas,rotate)=>{drag=rotate;}},
  RubberRallyScene:{tableLayer:{
    prepare(_canvas,bounds,_view,orbit){
      lastBounds=bounds;
      return {k:1,c:{s:50,ortho:true,hiddenBelowTop:()=>false,project:p=>[p[0]+orbit.yaw,p[1],0]}};
    },
    trace(_camera,_ctx,path,color,_width,dash){traces.push({path,color,dash});},
    startFrame:()=>frameContext
  }}
};
vm.runInNewContext(fs.readFileSync(require.resolve('../dist/assets/video-replay.js'),'utf8'),{
  window,document:{createElement:()=>({getContext:()=>staticContext})},ResizeObserver:class {observe(){}}
});
const replay=window.RubberVideoReplay.create(canvas);
const estimates=[
  [{t:0,p:[-4,1,.1]},{t:2,p:[0,1,.2]}],
  [{t:3,p:[1,2,.1]},{t:4,p:[2,2,.2]}]
];
replay.setData({segments:flights,estimatedSegments:estimates,optical:[{t:.75,p:[-1,3,.4]}]});
assert.equal(traces.length,4);
assert.deepEqual(Array.from(traces[0].dash),[8,6]);
assert.equal(traces[1].color,traces[0].color);
assert.notEqual(traces[2].color,traces[0].color);
assert.equal(traces[2].dash,undefined);
assert.equal(traces[0].path.length,2);
assert.equal(traces[1].path.length,2);
assert.ok(lastBounds.some(p=>p[0]===-4));
assert.equal(dots.length,1);
replay.setTime(.5);
assert.equal(balls.at(-1).x,25);
assert.equal(balls.at(-1).stroke,traces[0].color);
drag(10,0);
assert.equal(balls.at(-1).x,21); // same video instant, rotated camera
replay.setTime(.75,[-1,3,.4]);
assert.equal(balls.at(-1).y,1); // The animated ball stays on the model curve at a noisy size reading.
assert.equal(balls.at(-1).stroke,traces[0].color);
replay.setTime(1.5,[-1,3,.4]);
assert.equal(balls.at(-1).y,.1); // accepted fit takes precedence
const count=balls.length;
replay.setTime(2.75);
assert.equal(balls.length,count); // a gap in both paths
replay.setTime(2.75,[-1,3,.4]);
assert.equal(balls.at(-1).fill,'#cd9dff'); // independent measured size in a gap
replay.setTime(3.5);
assert.equal(balls.at(-1).y,2);
replay.setData({segments:flights});
assert.equal(balls.length,count+2); // previous shot's estimates were discarded
