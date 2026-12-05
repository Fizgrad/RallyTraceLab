// Offline endpoint benchmark using the unprocessed Ruhr Hand Motion Catalog.
const fs = require('node:fs');
const path = require('node:path');
const [catalog, modulePath] = process.argv.slice(2);
if (!catalog) throw Error('Usage: node tests/validate-phone-catalog.cjs /path/to/Ruhr_HandMotion_CenterOutTask [tracker.cjs]');
const {Tracker} = require(modulePath ? path.resolve(modulePath) : '../dist/assets/phone-motion.js');
const data = path.join(catalog, 'Output', 'measurement');
const lines = file => fs.readFileSync(file, 'utf8').trim().split(/\r?\n/);
const rows = (file, separator) => lines(file).slice(1).map(line =>
  line.split(separator).map(value => value.trim() ? Number(value) : NaN));
const magnitude = v => Math.hypot(...v);
const difference = (a, b) => a.map((v, i) => v - b[i]);
const median = values => quantile(values, 0.5);
function quantile(values, q) {
  if (!values.length) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const i = (sorted.length - 1) * q, f = i % 1;
  return sorted[Math.floor(i)] * (1 - f) + sorted[Math.ceil(i)] * f;
}

function exclusions() {
  const excluded = new Set();
  let hand;
  for (const line of lines(path.join(catalog, 'ExcludedTrials.txt'))) {
    if (line.includes('RIGHT HAND,')) hand = 'R';
    if (line.includes('LEFT HAND,')) hand = 'L';
    const match = line.match(/^\((\d+),\s*(\d+),\s*(\d+)\)/);
    if (match) excluded.add([match[1], hand, match[2], match[3]].join('/'));
  }
  return excluded;
}

function opticalEndpoint(file) {
  const observations = rows(file, ',');
  // Two marker coordinates in mm, scored at each end over 35 Vicon frames.
  const midpoints = frames => frames.map(([, x, y, z, x2, y2, z2]) =>
    [(x + x2) / 2000, (y + y2) / 2000, (z + z2) / 2000]);
  const start = midpoints(observations.slice(0, 35)), end = midpoints(observations.slice(-35));
  const center = pts => [0, 1, 2].map(i => median(pts.map(p => p[i])));
  const points = [start, end];
  if (points.some(pts => pts.length < 35 || pts.some(p => !p.every(Number.isFinite)))) return {reason: 'missingMarker'};
  const centers = points.map(center);
  if (points.some((pts, i) => pts.some(p => magnitude(difference(p, centers[i])) > 0.003))) return {reason: 'movingEndpoint'};
  return {displacement: difference(centers[1], centers[0])};
}

function imuSamples(file) {
  const toDeg = 180 / Math.PI;
  return rows(file, ';').map(row => {
    if (row.length !== 17 || !row.every(Number.isFinite)) throw Error('Invalid Xsens row in ' + file);
    const [t, x, y, z, fx, fy, fz, gx, gy, gz] = row;
    const q = row.slice(13);
    const [w, i, j, k] = q.map(v => v / magnitude(q));
    // Columns of the device-to-Earth rotation from the Xsens fused quaternion.
    const axes = [
      [1-2*(j*j+k*k), 2*(i*j+w*k), 2*(i*k-w*j)],
      [2*(i*j-w*k), 1-2*(i*i+k*k), 2*(j*k+w*i)],
      [2*(i*k+w*j), 2*(j*k-w*i), 1-2*(i*i+j*j)]
    ];
    const [bx, by, bz] = axes;
    const beta = Math.asin(Math.max(-1, Math.min(1, by[2])));
    const singular = Math.abs(Math.cos(beta)) < 1e-8;
    const alpha = singular ? Math.atan2(bx[1], bx[0]) : Math.atan2(-by[0], by[1]);
    const gamma = singular ? 0 : Math.atan2(-bx[2], bz[2]);
    // Xsens free acceleration is Earth-fixed. DeviceMotion requires body axes.
    const [lx, ly, lz] = axes.map(([a, b, c]) => a*fx + b*fy + c*fz);
    return {t, orientation: {alpha: alpha*toDeg, beta: beta*toDeg, gamma: gamma*toDeg},
      acceleration: {x: lx, y: ly, z: lz}, accelerationIncludingGravity: {x, y, z},
      rotationRate: {alpha: gx*toDeg, beta: gy*toDeg, gamma: gz*toDeg}};
  });
}

function replay(calibration, trial, linear) {
  const tr = new Tracker();
  tr.start();
  function step(s, t) {
    tr.orientation(s.orientation, t);
    tr.motion({acceleration: linear ? s.acceleration : null,
      accelerationIncludingGravity: s.accelerationIncludingGravity, rotationRate: s.rotationRate}, t);
  }
  const origin = calibration[0].t;
  for (const sample of calibration) step(sample, sample.t - origin);
  if (tr.state.status !== 'tracking') return null;
  tr.recenter();
  const offset = calibration.at(-1).t - origin + 0.01 - trial[0].t;
  for (const sample of trial) step(sample, sample.t + offset);
  return tr.state;
}

const counts = {paired: 0, calibrationRecords: 0, authorExcluded: 0, missingMarker: 0, movingEndpoint: 0, eligible: 0};
const results = [], opticalLengths = [], excluded = exclusions();
for (const subject of [4, 12]) {
  for (const hand of ['L', 'R']) {
    const session = subject + '_' + hand, dir = path.join(data, String(subject), hand);
    const file = (source, recording) => path.join(dir, source, session + '_' + source + '_rec' + recording + '.csv');
    const targets = lines(path.join(dir, session + '_targets.txt')).map(Number);
    if (targets.length !== 90) throw Error('Incomplete target list in ' + session);
    const repetitions = new Map(), calibration = imuSamples(file('X', 0)).slice(-150);
    for (let i = 0; i < targets.length; i++) {
      const target = targets[i], repetition = repetitions.get(target) || 0;
      repetitions.set(target, repetition + 1);
      if (!fs.existsSync(file('V', i)) || !fs.existsSync(file('X', i))) throw Error('Missing paired files for ' + session + '/' + i);
      counts.paired++;
      if (i === 0) { counts.calibrationRecords++; continue; }
      if (excluded.has([subject, hand, target, repetition].join('/'))) { counts.authorExcluded++; continue; }
      const reference = opticalEndpoint(file('V', i));
      if (reference.reason) { counts[reference.reason]++; continue; }
      const trial = imuSamples(file('X', i)), length = magnitude(reference.displacement);
      counts.eligible++;
      opticalLengths.push(length);
      for (const mode of ['linear', 'gravity']) {
        const state = replay(calibration, trial, mode === 'linear');
        results.push({session, mode, tracked: !!state, still: state?.still, uncertain: state?.positionUncertain,
          lengthError: state && Math.abs(magnitude(state.position) - length) * 100,
          heightError: state && Math.abs(state.position[2] - reference.displacement[2]) * 100});
      }
    }
  }
}

function summarize(records) {
  const valid = records.filter(r => r.tracked), lengths = valid.map(r => r.lengthError);
  const flags = valid.filter(r => typeof r.uncertain === 'boolean');
  return {calibrated: valid.length, stillAtEnd: valid.filter(r => r.still).length,
    uncertainAtEnd: flags.length ? flags.filter(r => r.uncertain).length : null,
    medianLengthErrorCm: median(lengths), p90LengthErrorCm: quantile(lengths, 0.9),
    medianHeightErrorCm: median(valid.map(r => r.heightError))};
}
const reports = {};
for (const mode of ['linear', 'gravity']) {
  const subset = results.filter(r => r.mode === mode);
  reports[mode] = {overall: summarize(subset)};
  for (const session of new Set(subset.map(r => r.session))) {
    reports[mode][session] = summarize(subset.filter(r => r.session === session));
  }
}
console.log(JSON.stringify({counts, medianOpticalDisplacementCm: median(opticalLengths) * 100, reports}, null, 2));
