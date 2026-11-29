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
    velocity += P.vec.length(P.vec.minus(predicted.v,row.slice(11,14)));
    spin += P.vec.length(P.vec.minus(predicted.w,row.slice(5,8))) / (2*Math.PI);
  }
  const count = lines.length-1;
  total.count += count; total.velocity += velocity; total.spin += spin;
  rows.push({id, count, velocity: +(velocity/count).toFixed(3), spin: +(spin/count).toFixed(3)});
}
console.table(rows);
console.log('Samples:',total.count,'Mean velocity vector error (m/s):',(total.velocity/total.count).toFixed(3),
  'Mean spin vector error (r/s):',(total.spin/total.count).toFixed(3));
