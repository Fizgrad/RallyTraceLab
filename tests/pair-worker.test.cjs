// Exercise the real bound SQL against SQLite, including competing phone claims.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {execFile}=require('node:child_process');
const {mkdtemp,rm,readFile}=require('node:fs/promises');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const execute=require('node:util').promisify(execFile);
const sqlite=`
import sys, sqlite3, json
db=sqlite3.connect(sys.argv[1])
db.row_factory=sqlite3.Row
query=json.loads(sys.argv[2]); rows=[]
with db:
    for sql, params in query:
        rows=[dict(r) for r in db.execute(sql,params)]
print(json.dumps(rows))`;

function database(file) {
  async function run(queries) {
    const {stdout}=await execute('python3',['-c',sqlite,file,JSON.stringify(queries)]);
    return JSON.parse(stdout);
  }
  function prepare(sql,values=[]) {
    const args=[sql,values];
    return {args,bind:(...next)=>prepare(sql,next),run:()=>run([args]),
      first:async()=>(await run([args]))[0]||null};
  }
  return {prepare,batch:statements=>run(statements.map(s=>s.args))};
}

const sdp='v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\na=ice-ufrag:sample\r\na=ice-pwd:sample-password\r\na=fingerprint:sha-256 01:02\r\na=sctp-port:5000\r\n';
const offer={type:'offer',sdp},answer={type:'answer',sdp};
const sampleKey=()=>require('node:crypto').randomBytes(16).toString('base64url');

test('first-party signaling authorizes each side, handles retries and expires abandoned offers',async t=>{
  const tmp=await mkdtemp(join(tmpdir(),'rb-pair-sql-'));
  t.after(()=>rm(tmp,{recursive:true,force:true}));
  const DB=database(join(tmp,'db.sqlite'));
  const schema=await readFile(join(__dirname,'../drizzle/0000_pair_rooms.sql'),'utf8');
  await DB.batch(schema.split('--> statement-breakpoint').map(sql=>DB.prepare(sql)));
  const {default:worker}=await import('../worker/index.mjs');
  async function send(action,data,headers={}) {
    const req=new Request('https://rb.test/api/pair/'+action,{method:'POST',
      headers:{'Content-Type':'application/json',Origin:'https://rb.test',...headers},body:JSON.stringify(data)});
    const result=await worker.fetch(req,{DB});
    assert.equal(result.headers.get('Cache-Control'),'no-store');
    return {status:result.status,data:await result.json()};
  }

  assert.equal((await send('create',{offer},{Origin:'https://other.test'})).status,403);
  assert.equal((await send('create',{offer:{type:'offer',sdp:'not a session'}})).status,400);
  const created=await send('create',{offer});
  assert.equal(created.status,201);
  const {invite,hostKey,expiresAt}=created.data;
  assert.match(invite,/^[A-Za-z0-9_-]{22}$/);
  assert.ok(expiresAt>Date.now() && expiresAt<=Date.now()+180_000);
  assert.notEqual(hostKey,invite);
  const clients=[sampleKey(),sampleKey()];
  const joined=await Promise.all(clients.map(clientKey=>send('join',{invite,clientKey})));
  assert.deepEqual(joined.map(r=>r.status).sort(),[200,409]);
  const winner=joined.findIndex(r=>r.status===200);
  assert.deepEqual(joined[winner].data.offer,offer);
  const clientKey=clients[winner],other=clients[1-winner];
  assert.equal((await send('join',{invite,clientKey})).status,200);
  assert.equal((await send('answer',{invite,clientKey:other,answer})).status,404);
  assert.equal((await send('poll',{invite,hostKey})).data.answer,null);
  assert.equal((await send('poll',{invite,hostKey:clientKey})).status,404);
  assert.equal((await send('answer',{invite,clientKey,answer})).status,200);
  assert.equal((await send('answer',{invite,clientKey,answer})).status,200);
  assert.equal((await send('answer',{invite,clientKey,answer:{...answer,sdp:sdp+'a=sendrecv\r\n'}})).status,409);
  assert.deepEqual((await send('poll',{invite,hostKey})).data.answer,answer);
  await send('close',{invite,hostKey:other});
  assert.equal((await send('poll',{invite,hostKey})).status,200);
  await send('close',{invite,hostKey});
  assert.equal((await send('poll',{invite,hostKey})).status,404);

  const old=(await send('create',{offer})).data;
  await DB.prepare('UPDATE pair_rooms SET expires = 0').run();
  assert.equal((await send('join',{invite:old.invite,clientKey:sampleKey()})).status,404);
  assert.equal((await send('poll',old)).status,404);
  await send('create',{offer});
  assert.equal((await DB.prepare('SELECT count(*) AS count FROM pair_rooms').first()).count,1);
});
