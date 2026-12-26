const test=require('node:test');
const assert=require('node:assert/strict');
const {measureDiameter,detectBall}=require('../dist/assets/video-detection.js');
const {discSize}=require('../dist/assets/video-ball-path.js');
const {exposure}=require('./validate-video-diameter.cjs');

const base={x:31.2,y:31.69,r:8,travel:1.2,angle:.9,orange:false,seed:13};

test('integrated native pixels recover the area and centroid despite a displaced seed and short exposure smear',()=>{
  for(const r of [3.6,5.8,9]) for(const orange of [false,true]) for(const travel of [0,2.4]) {
    const frame=exposure({...base,r,orange,travel});
    const p=measureDiameter(frame,base.x+.37*r,base.y-.15*r,r*.96);
    assert.ok(Math.abs(p.diameterPx-2*r)<.09,JSON.stringify({p,r,orange,travel}));
    assert.ok(Math.hypot(p.x-base.x,p.y-base.y)<.1);
    assert.ok(p.diameterSigmaPx>=.85);
  }
});

test('the classic detector returns the measured centre in the frame coordinate system',()=>{
  const before=exposure({...base,width:180,height:180,x:9,y:24,r:4.3,travel:0});
  const current=exposure({...base,width:180,height:180,r:4.3,travel:0});
  const point=detectBall(current,before);
  assert.ok(point && point.diameterPx);
  assert.ok(Math.hypot(point.x-base.x,point.y-base.y)<.08);
  assert.ok(Math.abs(point.diameterPx-8.6)<.1);
});

test('a long exposure with near-circular half-contrast edges fails both size gates',()=>{
  for(const angle of [0,.71,1.5,2.5]) {
    const frame=exposure({...base,r:3.5,travel:6.3,angle,orange:true});
    assert.equal(measureDiameter(frame,31.6,31.3,3.5).diameterPx,null);
    assert.equal(discSize(frame,31.6,31.3,3.5),null);
  }
});

test('a narrow net thread still allows a partial-edge estimate with larger uncertainty',()=>{
  const frame=exposure(base);
  for(let x=0;x<frame.width;x++) frame.data.set([211,211,211],4*(25*frame.width+x));
  assert.equal(measureDiameter(frame,32,32,8).diameterPx,null);
  const point=discSize(frame,32,32,8);
  assert.ok(Math.abs(point.diameterPx-16)<.35);
  assert.ok(Math.hypot(point.x-base.x,point.y-base.y)<.25);
  assert.ok(point.diameterSigmaPx>=1.4);
});
