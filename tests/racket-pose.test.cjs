const test=require('node:test');
const assert=require('node:assert/strict');
const P=require('../dist/assets/physics.js');
const S=require('../dist/assets/scene.js');
const {plus,minus,scale,dot,cross,length,direction}=P.vec;

function nearVector(actual,expected,tolerance=1e-10) {
  assert.ok(length(minus(actual,expected))<tolerance);
}

test('the rendered striking face is tangent to the ball with the solver normal at contact',()=>{
  for(const face of [40,75,90,135]) for(const faceYaw of [-55,0,33,55]) {
    const hit=P.initialStates({...P.defaults,face,faceYaw});
    const pose=P.racketPose(hit,0);
    assert.equal(pose.face,face);
    assert.equal(pose.yaw,faceYaw);
    nearVector(pose.normal,direction(face-90,faceYaw));
    nearVector(pose.normal,hit.normal);
    nearVector(plus(pose.origin,scale(pose.normal,P.R)),hit.before.p);
    nearVector(cross(pose.right,pose.up),hit.normal);
    assert.ok(Math.abs(dot(pose.up,pose.right))<1e-12);
  }
});

test('angle offsets control the backswing and follow-through independently',()=>{
  const c={...P.defaults,face:82,faceYaw:-19,faceBack:-34,faceFollow:29};
  const hit=P.initialStates(c),fixed=P.initialStates({...c,faceBack:0,faceFollow:0});
  assert.deepEqual(hit.after,fixed.after);
  for(const [t,face] of [[-1,48],[0,82],[1,111]]) {
    const pose=P.racketPose(hit,t);
    assert.equal(pose.face,face);
    nearVector(pose.normal,direction(face-90,-19));
    assert.equal(P.racketPose(fixed,t).face,82);
  }
  assert.ok(P.racketPose(hit,-.06).face<82);
  assert.ok(P.racketPose(hit,.06).face>82);
});

test('every point on the rotating rubber has the specified velocity at impact',()=>{
  for(const swing of [0,.5,5,18]){
    const hit=P.initialStates({...P.defaults,swing,swingLift:-37,swingYaw:24,faceBack:-35,faceFollow:35});
    const eps=1e-6;
    const point=t=>{
      const pose=P.racketPose(hit,t);
      return plus(pose.origin,plus(scale(pose.up,.07),scale(pose.right,.03)));
    };
    const velocity=scale(minus(point(eps),point(-eps)),.5/eps);
    nearVector(velocity,hit.racketVelocity,1e-6);
    nearVector(P.racketPose(hit,1).origin,P.racketPose(hit,2).origin);
    nearVector(P.racketPose(hit,-1).normal,P.racketPose(hit,-2).normal);
  }
});

test('the court marks the actual ball center and measures its height to the tabletop plane',()=>{
  for(const [config,expected] of [
    [{},'击球点 · 台面上 27.0 cm'],
    [{height:-.083},'击球点 · 台面下 8.3 cm'],
    [{height:0},'击球点 · 台面 0.0 cm'],
    [{playerX:-.6,playerHeight:185},'位置待修正 · 台面上 35.2 cm']
  ]) {
    const sim=P.simulate({...P.defaults,...config}),hit=sim.hit.before.p;
    for(const top of [false,true]) {
      const projected=[],dashes=[],labels=[];
      const ctx={
        beginPath(){},moveTo(){},lineTo(){},stroke(){},arc(){},fill(){},
        setLineDash(dash){if(dash.length) dashes.push(dash);}
      };
      const court={
        width:360,sim:{...sim,events:[]},
        project(point) {projected.push(point);return [point[0]*100,(top?point[1]:point[2])*100];},
        marker(context,point,label) {labels.push({point,label});}
      };
      S.Court.prototype.drawMarkers.call(court,ctx);
      assert.deepEqual(labels,[{point:hit,label:expected}]);
      assert.deepEqual(projected,[hit,[hit[0],hit[1],0]]);
      assert.equal(dashes.length,!top && hit[2]!==0 ? 1 : 0);
    }
  }
});
