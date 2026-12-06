// Real-image holdout check for video-geometry, using a local copy of OpenTTGames.
// Source and archive: https://lab.osai.ai/ (test_2.zip, ball_markup.json).
// Event reference: the archive's events_markup.json labels original frame 109 "bounce".
// TTNet data/methods: https://arxiv.org/abs/2004.09927
// Usage: node tests/validate-video-flight.cjs /path/to/ball_markup.json --check
// The JSON may be renamed test_2.json. Supply the original ball-centre annotations.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const assert = require('node:assert/strict');
const geometry = require('../dist/assets/video-geometry.js');
const physics = require('../dist/assets/physics.js');

const input = process.argv.slice(2).find(arg => !arg.startsWith('--'));
if (!input || process.argv.includes('--help')) {
  console.log('Usage: node tests/validate-video-flight.cjs /path/to/ball_markup.json [--check]');
  process.exit(process.argv.includes('--help') ? 0 : 1);
}
const raw = fs.readFileSync(input);
const labels = JSON.parse(raw);
const width = 1920, height = 1080, fps = 120;
const first = 109, last = 121;
// These are manual picks on the fixed-camera original test_2.mp4, in native pixels.
// Sequence: near left, near right, far right, far left, from the left-end player.
const corners = [[556,518],[354,636],[1482,658],[1344,536]];
const cal = geometry.calibrate(corners,width,height);
assert.ok(cal.camera, 'The four native-pixel corners must calibrate a camera');

const eventFile = path.join(path.dirname(input),'events_markup.json');
if (fs.existsSync(eventFile)) {
  const events = JSON.parse(fs.readFileSync(eventFile,'utf8'));
  assert.equal(events[first], 'bounce', 'Expected test_2 table contact at annotation key 109');
}

const train = [], holdout = [];
for (let frame = first; frame <= last; frame++) {
  const point = labels[frame];
  assert.ok(point && Number.isFinite(point.x) && Number.isFinite(point.y) &&
    point.x >= 0 && point.y >= 0 && point.x < width && point.y < height,
    'Expected OpenTTGames test_2 ball-centre annotation at original frame key '+frame);
  // Use dataset keys unchanged. The 0.100 s interval depends on relative frame
  // differences, so it does not depend on a media player's first-frame convention.
  const observation = {frame, t:(frame-first)/fps, u:point.x, v:point.y, bounce:frame===first};
  ((frame-first)%2===0 ? train : holdout).push(observation);
}

const [fit] = geometry.fitPhysicalGroups(cal,[train]);
assert.ok(fit.ok, 'Published clip failed reconstruction ('+fit.reason+')');
const holdoutErrors = holdout.map(point => {
  const projected = geometry.project(cal,physics.atTime(fit.samples,point.t).p);
  assert.ok(projected, 'The held-out ball must project in front of the camera');
  return Math.hypot(projected[0]-point.u,projected[1]-point.v);
});
const holdoutRmsPx = Math.sqrt(holdoutErrors.reduce((sum,e)=>sum+e*e,0)/holdout.length);
const holdoutMaxPx = Math.max(...holdoutErrors);
const report = {
  source:'OpenTTGames test_2.mp4 / test_2.zip · https://lab.osai.ai/',
  annotationSha256:createHash('sha256').update(raw).digest('hex'),
  frames:{width,height,fps,train:train.map(o=>o.frame),holdout:holdout.map(o=>o.frame),
    bounce:first,durationSeconds:(last-first)/fps},
  calibration:{cornersPixels:corners,focalPx:cal.camera.focalPx,rmsPx:cal.camera.rmsPx},
  fit:{model:fit.model,accepted:fit.accepted,bounceCenterHeightM:physics.R,diameterObservations:fit.opticalAnchors,
    inliers:fit.inliers,rmsPx:fit.rmsPx,distinguishesSpin:fit.spinSearch.identifiable,
    equivalentCandidates:fit.spinSearch.equivalentCount},
  holdout:{errorsPx:holdoutErrors,rmsPx:holdoutRmsPx,maxPx:holdoutMaxPx},
  modelEstimates:{startSpeedMps:Math.hypot(...fit.samples[0].v),
    endSpeedMps:Math.hypot(...fit.samples.at(-1).v)},
  reference:'The holdout measures image-plane interpolation error on six frames of one flight. The source provides 2D ball centres and bounce labels. It provides no independent 3D positions, speeds or spin for this comparison.'
};
console.log(JSON.stringify(report,null,2));
if (process.argv.includes('--check')) {
  assert.equal(fit.inliers,7);
  assert.equal(fit.accepted,true);
  assert.equal(fit.spinSearch.identifiable,false,'0.10 s of 2D centres does not establish an independent spin measurement');
  assert.ok(cal.camera.rmsPx<2 && fit.rmsPx<1 && holdoutRmsPx<1 && holdoutMaxPx<1.6,
    'OpenTTGames test_2 image-plane regression tolerance exceeded');
}
