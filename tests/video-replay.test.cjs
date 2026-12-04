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
