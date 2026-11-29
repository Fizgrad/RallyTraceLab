// Evaluate the exact browser impulse solver on the authors' fixed unseen split.
// node tests/validate-contacts.cjs /path/to/tt_rackets
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const P = require('../dist/assets/physics.js');
const directory = process.argv[2];
if (!directory) throw new Error('Pass the path to the public gossardt/tt_rackets checkout.');
const n = [0,0,1], stationary = [0,0,0];
const rows = [], total = {count:0, velocity:0, spin:0};
const velocityErrors=[],spinErrors=[];
for (const id of Object.keys(P.references).sort()) {
  const cfg = {...P.defaults, ...P.referenceConfig(id)};
  const file = path.join(directory, 'data', 'test', 'racket_' + id + '.csv');
  const lines = fs.readFileSync(file, 'utf8').trim().split(/\r?\n/);
  assert.ok(lines[0].startsWith('racket_angle,traj_dir,spin_before_x'));
  let velocity = 0, spin = 0;
  for (const line of lines.slice(1)) {
    const row = line.split(',').map(Number);
    assert.ok(row.length === 14 && row.every(Number.isFinite));
    const s = {p:[0,0,P.R], t:0, v:row.slice(8,11), w:row.slice(2,5)};
    const contact = P.contactState(s,n,stationary);
    const r = P.materialResponse(cfg,-contact.vn,contact.slip);
    const predicted = P.collide(s,n,stationary,r);
    const vError=P.vec.length(P.vec.minus(predicted.v,row.slice(11,14)));
    const wError=P.vec.length(P.vec.minus(predicted.w,row.slice(5,8))) / (2*Math.PI);
    velocity+=vError;spin+=wError;
    velocityErrors.push(vError);spinErrors.push(wError);
  }
  const count = lines.length-1;
  total.count += count; total.velocity += velocity; total.spin += spin;
  rows.push({id, count, velocity: +(velocity/count).toFixed(3), spin: +(spin/count).toFixed(3)});
}
const p90=errors=>errors.sort((a,b)=>a-b)[Math.ceil(.9*errors.length)-1];
const velocityP90=p90(velocityErrors),spinP90=p90(spinErrors);
console.log('90th percentile vector error (nearest rank):',velocityP90.toFixed(3),'m/s,',spinP90.toFixed(3),'r/s');
if(process.argv.includes('--check')) {
  assert.equal(total.count,1623);
  assert.deepEqual([velocityP90.toFixed(3),spinP90.toFixed(3)],['0.556','7.447'],'Published 90th percentiles changed.');
  assert.ok(total.velocity/total.count<=.335 && total.spin/total.count<=4.55,'Contact release tolerance exceeded');
  const benchmark=require('../dist/assets/contact-benchmark.js');
  for(const {id,count,velocity,spin} of rows)
    assert.deepEqual([count,velocity,spin],benchmark[id],'Published specimen benchmark #'+id+' is out of date.');
}
console.table(rows);
console.log('Samples:',total.count,'Mean velocity vector error (m/s):',(total.velocity/total.count).toFixed(3),
  'Mean spin vector error (r/s):',(total.spin/total.count).toFixed(3));
