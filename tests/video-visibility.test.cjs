'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const G=require('../dist/assets/video-geometry.js');
const P=require('../dist/assets/physics.js');
const {halfLength:L,halfWidth:W}=P.TABLE;
const limits=[L,W];

// This oracle projects the tangent lines of a sphere onto z=0 independently
// in x-z and y-z. Their extrema enclose its entire footprint on the tabletop.
function footprint(eye,p) {
  const d=eye[2]-p[2], den=d*d-P.R*P.R;
  return [0,1].map(i=>{
    const h=p[i]-eye[i], tangent=P.R*Math.sqrt(h*h+den);
    return [-tangent,tangent].map(v=>eye[i]+eye[2]*(h*d+v)/den);
  });
}

test('the opaque tabletop hides a whole sphere but preserves its visible rim at all four edges',()=>{
  for(const eye of [[-4,0,1.5],[2.8,3.4,1.8],[0,0,3],[-38,-1.3,12.2]]) {
    const cal={camera:{center:eye}};
    function ballThrough(x,y,z=-.30) {
      const t=(eye[2]-z)/eye[2];
      return [eye[0]+t*(x-eye[0]),eye[1]+t*(y-eye[1]),z];
    }
    for(const [edge,sign] of [[0,-1],[0,1],[1,-1],[1,1]]) {
      const limit=limits[edge];
      for(const inset of [.25,.002,-.25]) {
        const xy=[0,0];
        xy[edge]=sign*(limit-inset);
        const p=ballThrough(...xy);
        const intervals=footprint(eye,p);
        const hidden=intervals.every(([lo,hi],i)=>lo>=-limits[i] && hi<=limits[i]);
        if(inset===.002) {
          const [lo,hi]=intervals[edge];
          assert.ok(lo<xy[edge] && xy[edge]<hi);
          assert.ok(lo < -limit || hi > limit,'a visible rim extends past the edge hiding the centre');
        }
        assert.equal(hidden,inset===.25);
        const result=G.tableOcclusion(cal,p);
        assert.equal(!!result,hidden);
        if(result) {
          assert.ok(result.depth>0);
          assert.ok(Math.abs(Math.hypot(...result.axis)-1)<1e-9);
          const outside=P.vec.minus(p,P.vec.scale(result.axis,result.depth+.0001));
          assert.equal(G.tableOcclusion(cal,outside),null,'depth and axis locate the nearest silhouette boundary');
        }
      }
    }
    assert.equal(G.tableOcclusion(cal,ballThrough(0,0,.10)),null);
  }
});

// The camera looks from the near end at the table origin. The synthetic image
// observations contain ellipse centres and area-equivalent diameters only.
const center=[-4,0,1.5], width=1920, height=1080, focal=1800;
const forward=P.vec.unit([4,0,-1.5]), right=[0,-1,0], down=P.vec.cross(forward,right);
function exposure(p,radius) {
  const ray=P.vec.minus(p,center);
  const [x,y,z]=[right,down,forward].map(axis=>P.vec.dot(axis,ray));
  const den=z*z-radius*radius;
  const u=width/2+focal*x*z/den, v=height/2+focal*y*z/den;
  const diameterPx=2*focal*radius/Math.sqrt(den)*((x*x+y*y+den)/den)**.25;
  return {u,v,diameterPx,diameterSigmaPx:.5,diameterKind:'area',manual:true};
}
const corners=[[-L,W],[-L,-W],[L,-W],[L,W]].map(([x,y])=>{
  const {u,v}=exposure([x,y,0],0);
  return [u,v];
});
const cal=G.calibrate(corners,width,height,{focalPx:focal});

function flightOutsideEndLine(x) {
  const truth=[],points=[];
  let state={p:[x,-.2,-.26],v:[0,2,.65],w:[0,0,0],t:0};
  for(let i=0;i<16;i++) {
    truth.push(state.p);
    points.push({t:state.t,...exposure(state.p,P.R)});
    state=P.advance(state,.012,P.defaults.air);
  }
  return {truth,points};
}

test('a low visible flight in front of the near end retains its metric position',()=>{
  const {truth,points}=flightOutsideEndLine(-2.10);
  assert.ok(truth.every(p=>footprint(center,p)[0][1]<-L));
  const [physical]=G.fitPhysicalGroups(cal,[points]);
  assert.equal(physical.accepted,true);
  for(const fit of [G.fitFlight(cal,points),physical]) {
    assert.ok(fit.ok,fit.reason);
    for(const [i,{t}] of points.entries()) {
      assert.ok(P.vec.length(P.vec.minus(P.atTime(fit.samples,t).p,truth[i]))<.01);
    }
  }
});

test('observations fabricated from a fully hidden flight cannot establish that flight as visible',()=>{
  const {truth,points}=flightOutsideEndLine(1.65);
  for(const p of truth) {
    assert.ok(p[0]>L+P.R && p[2]<-P.R);
    assert.ok(footprint(center,p).every(([lo,hi],i)=>lo>-limits[i] && hi<limits[i]));
  }
  assert.equal(G.fitFlight(cal,points).ok,false);
  assert.equal(G.fitPhysicalGroups(cal,[points])[0].ok,false);
});
