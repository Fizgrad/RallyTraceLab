const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../dist/assets/lan-peer.js'),'utf8');
// Signaling and cancellation run with a controlled clock boundary. Actual ICE
// negotiation is exercised separately with two independent browser processes.
const sdp='v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\na=fingerprint:sha-256 AA:BB\r\na=candidate:1 1 udp 1 host.local 3456 typ host\r\n';
class Connection extends EventTarget {
  constructor(config) {super();assert.equal(config.iceServers.length,0);this.iceGatheringState='complete';this.channels=[];}
  createDataChannel(label,options={}) {
    const ch={label,options,readyState:'connecting',bufferedAmount:0,sent:[],
      close(){this.readyState='closed';},send(text){this.sent.push(text);}};
    this.channels.push(ch);return ch;
  }
  async createOffer(){return {type:'offer',sdp};}
  async createAnswer(){return {type:'answer',sdp};}
  async setLocalDescription(desc){this.localDescription=desc;}
  async setRemoteDescription(desc){this.remoteDescription=desc;}
  close(){this.closed=true;}
}
function createAPI(Rtc=Connection,fetch,server=false) {
  const context={window:{},document:{querySelector:selector=>server && selector==='meta[name="rallytrace-pairing"]'?{content:'server'}:null},EventTarget,CustomEvent,crypto:require('node:crypto').webcrypto,atob,btoa,
    TextEncoder,TextDecoder,AbortController,setTimeout,clearTimeout,fetch,
    location:{protocol:fetch?'https:':'file:'},RTCPeerConnection:Rtc};
  vm.runInNewContext(source,context);return context.window.RubberLan;
}
function listen(peer,type) {
  const seen=[];peer.addEventListener(type,e=>seen.push(e.detail));return seen;
}
function open(ch) {ch.readyState='open';ch.onopen();}
test('manual offers identify their host, rejecting swapped or malformed answers before applying SDP',async t=>{
  const {Peer}=createAPI();const host=new Peer(),other=new Peer(),phone=new Peer();
  t.after(()=>[host,other,phone].forEach(p=>p.close()));
  const a=await host.host(),b=await other.host();
  assert.equal(a.token,null);assert.equal(host.reason,'manual-only');
  assert.notEqual(a.offer,b.offer);const answer=await phone.joinManual(a.offer);
  await assert.rejects(host.answerManual(a.offer),{code:'invalid-code'});
  await assert.rejects(other.answerManual(answer),{code:'wrong-invitation'});
  assert.equal(other.phase,'waiting');assert.equal(other.current.pc.remoteDescription,undefined);
  await host.answerManual(answer);assert.equal(host.phase,'connecting');
  assert.equal(host.current.pc.remoteDescription.type,'answer');
  assert.equal(phone.current.pc.remoteDescription.type,'offer');
});
test('static HTTPS displays and controllers pair directly without signaling requests',async t=>{
  const calls=[];
  const {Peer,serverPairing}=createAPI(Connection,async path=>{calls.push(path);});
  assert.equal(serverPairing,false);
  const display=new Peer(),phone=new Peer();t.after(()=>{display.close();phone.close();});
  const invitation=await display.host();
  assert.equal(invitation.token,null);
  await assert.rejects(phone.join('x'.repeat(22)),{code:'manual-only'});
  const reply=await phone.joinManual(invitation.offer);
  await display.answerManual(reply);
  assert.equal(display.phase,'connecting');
  assert.deepEqual(calls,[]);
});
test('both channels must be open; old frames, duplicate sequence numbers, and malformed messages are discarded',async t=>{
  const {Peer}=createAPI();const host=new Peer();t.after(()=>host.close());await host.host();
  const {frame,control}=host.current;
  assert.equal(frame.options.ordered,false);assert.equal(frame.options.maxRetransmits,0);
  open(frame);assert.equal(host.phase,'waiting');open(control);assert.equal(host.phase,'connected');
  const frames=listen(host,'frame');const commands=listen(host,'control');
  for(const seq of [2,1,2,4])frame.onmessage({data:JSON.stringify({value:{id:seq},seq})});
  frame.onmessage({data:'null'});frame.onmessage({data:'{'});
  frame.onmessage({data:JSON.stringify({seq:5,value:'bad'})});
  frame.onmessage({data:'x'.repeat(16385)});
  assert.deepEqual(frames.map(f=>f.id),[2,4]);
  assert.equal(host.sendControl({action:'feed'}),true);
  assert.equal(host.sendFrame({id:2}),false);
  control.onmessage({data:'{"value":{"action":"settings"}}'});assert.equal(commands[0].action,'settings');
  control.bufferedAmount=99999;
  assert.equal(host.sendControl({action:'feed'}),false);
  const oldFrame=frame.onmessage;host.close();oldFrame({data:'{"value":{"id":9},"seq":9}'});
  assert.equal(frames.length,2);
});
test('a cancelled offer cannot overwrite a replacement session when its ICE operation settles',async t=>{
  let count=0,release;const gate=new Promise(r=>{release=r;});
  class Slow extends Connection {async createOffer(){if(++count===1)await gate;return super.createOffer();}}
  const {Peer}=createAPI(Slow);const host=new Peer();t.after(()=>host.close());
  const old=host.host();const pc=host.current.pc;
  const next=await host.host();assert.ok(next.offer);release();
  await assert.rejects(old,{code:'cancelled'});assert.equal(pc.closed,true);
  assert.equal(host.phase,'waiting');assert.equal(host.current.pc.closed,undefined);
});
test('disconnect handlers can reopen the host immediately',async t=>{
  const {Peer}=createAPI();const host=new Peer();t.after(()=>host.close());await host.host();
  const previous=host.current;open(previous.frame);open(previous.control);
  let restarted;
  host.addEventListener('status',e=>{if(e.detail.phase==='disconnected')restarted=host.host();});
  previous.control.onclose();await restarted;
  assert.equal(host.phase,'waiting');assert.notEqual(host.current,previous);assert.ok(previous.pc.closed);
});
test('lost claim and answer responses retry with the same phone credential and exact SDP',async t=>{
  const calls={join:[],answer:[]}, invite='x'.repeat(22);
  async function signal(path,options) {
    const op=path.split('/').pop();
    const body=JSON.parse(options.body);
    calls[op].push(body);
    if(calls[op].length===1)throw new TypeError('response lost after commit');
    return {ok:true,json:async()=>op==='join'?{offer:{type:'offer',sdp},expiresAt:Date.now()+180000}:{ok:true}};
  }
  const {Peer}=createAPI(Connection,signal,true);const phone=new Peer();t.after(()=>phone.close());
  await phone.join(invite);
  assert.equal(phone.phase,'connecting');
  assert.deepEqual(calls.join[0],calls.join[1]);assert.deepEqual(calls.answer[0],calls.answer[1]);
  assert.equal(calls.join[0].clientKey,calls.answer[0].clientKey);
  assert.equal(calls.answer[0].answer.sdp,sdp);
});
