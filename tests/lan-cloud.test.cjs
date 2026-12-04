const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {webcrypto}=require('node:crypto');

// Only the public signaling transport is simulated. Each endpoint runs the
// shipped pairing code and authenticates the other endpoint using Web Crypto.
function peerServer() {
  const wires=[],clients=new Map(),relay={};
  class Socket {
    constructor(url) {
      this.url=String(url);this.id=new URL(url).searchParams.get('id');
      this.readyState=0;wires.push(this.url);
      setImmediate(()=>{
        if(this.readyState!==0)return;
        this.readyState=1;this.onopen?.();
        if(clients.has(this.id)){this.receive({type:'ID-TAKEN'});return;}
        clients.set(this.id,this);this.receive({type:'OPEN'});
      });
    }
    receive(message) {if(this.readyState===1)this.onmessage?.({data:JSON.stringify(message)});}
    send(text) {
      assert.equal(this.readyState,1);wires.push(text);
      const msg=JSON.parse(text);
      if(!msg.dst)return;
      const dst=relay.destination?.(msg)||msg.dst;
      const target=clients.get(dst);
      setImmediate(()=>{
        if(target) {
          // The hosted PeerServer forwards PeerJS OFFER fields and drops
          // arbitrary payload properties. User metadata survives the hop.
          const fields=['type','sdp','connectionId','label','reliable','serialization','browser','metadata'];
          const payload=Object.fromEntries(fields.filter(k=>k in msg.payload).map(k=>[k,msg.payload[k]]));
          target.receive({type:msg.type,dst,src:this.id,payload});relay.delivered?.(dst);
        } else this.receive({type:'EXPIRE',src:msg.dst});
      });
    }
    close() {
      if(this.readyState===3)return;
      this.readyState=3;if(clients.get(this.id)===this)clients.delete(this.id);
      this.onclose?.();
    }
  }
  return Object.assign(relay,{Socket,wires,clients});
}

const source=fs.readFileSync(path.join(__dirname,'../dist/assets/lan-cloud.js'),'utf8');
function browser(server,overrides={}) {
  const context={WebSocket:server.Socket,crypto:webcrypto,location:new URL('https://example.test/project/'),
    isSecureContext:true,TextEncoder,TextDecoder,URL,AbortController,setTimeout,clearTimeout,setInterval,clearInterval,atob,btoa,...overrides};
  context.window=context;
  vm.runInNewContext(source,context);
  return context.RubberLanCloud;
}
function signal(t) {
  const control=new AbortController();t.after(()=>control.abort());return control;
}
function description(type,marker) {
  return {type,sdp:'v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\na=ice-pwd:'+marker+
    '\r\na=fingerprint:sha-256 AA:BB\r\na=candidate:1 1 udp 1 192.168.1.42 3123 typ host\r\n'};
}
const offer=description('offer','private-desktop-credential');
const answer=description('answer','private-phone-credential');

test('the invitation exchanges exactly one pair of encrypted descriptions', {timeout:2500},async t=>{
  const server=peerServer(),host=browser(server),phone=browser(server);
  const room=await host.host(offer,signal(t).signal);t.after(()=>room.close());
  const received=room.answer;received.catch(()=>{});
  const first=await phone.join(room.invite,signal(t).signal);t.after(()=>first.close());
  assert.equal(first.offer.type,'offer');assert.equal(first.offer.sdp,offer.sdp);

  await assert.rejects(phone.join(room.invite,signal(t).signal),{code:'invite-claimed'});
  await first.respond(answer);
  const accepted=await received;
  assert.equal(accepted.type,'answer');assert.equal(accepted.sdp,answer.sdp);

  const wire=server.wires.join('\n');
  for(const secret of [room.invite,'192.168.1.42','a=fingerprint',offer.sdp,answer.sdp,
    'private-desktop-credential','private-phone-credential'])assert.ok(!wire.includes(secret));
  for(const message of server.wires.filter(value=>value.startsWith('{')).map(JSON.parse)) {
    if(!message.dst)continue;
    assert.equal(message.type,'OFFER');
    assert.deepEqual(message.payload.sdp,{type:'offer',sdp:'v=0\r\n'});
    assert.deepEqual(Object.keys(message.payload.metadata).sort(),['box','iv','protocol']);
    const bytes=Buffer.from(message.payload.metadata.box,'base64url');
    assert.ok(bytes.length>=16);
    assert.ok(!bytes.includes(Buffer.from('a=ice-pwd:')) && !bytes.includes(Buffer.from(room.invite)));
  }
});

test('misdirected claims with another QR key leave the real invitation usable', {timeout:2500},async t=>{
  const server=peerServer(),host=browser(server),phone=browser(server);
  const room=await host.host(offer,signal(t).signal);t.after(()=>room.close());
  room.answer.catch(()=>{});
  const hostId=server.clients.keys().next().value;
  const wrong=(room.invite[0]==='A'?'B':'A')+room.invite.slice(1);
  // Deliver the other QR's first claim to the real host ID. Even a relay that
  // redirects packets must not be able to claim the correct invitation.
  const forwarded=new Promise(resolve=>{server.delivered=resolve;});
  server.destination=msg=>{if(!server.clients.has(msg.dst))return hostId;};
  const bad=signal(t);
  const refused=assert.rejects(phone.join(wrong,bad.signal));
  await forwarded;
  const good=await phone.join(room.invite,signal(t).signal);t.after(()=>good.close());
  assert.equal(good.offer.sdp,offer.sdp);
  await good.respond(answer);assert.equal((await room.answer).sdp,answer.sdp);
  bad.abort();await refused;
});

test('aborting an invitation rejects its pending answer and releases the relay registration', {timeout:2500},async t=>{
  const server=peerServer(),host=browser(server),controller=signal(t);
  const room=await host.host(offer,controller.signal);
  const cancelled=assert.rejects(room.answer,{code:'cancelled'});
  assert.equal(server.clients.size,1);
  controller.abort();await cancelled;
  assert.equal(server.clients.size,0);
  room.close();
});

test('a valid phone answer delivered after invitation expiry cannot complete pairing', {timeout:2500},async t=>{
  let now=Date.now();
  const clock={Date:class extends Date {static now(){return now;}}};
  const server=peerServer(),host=browser(server,clock),phone=browser(server);
  const room=await host.host(offer,signal(t).signal);
  const expired=assert.rejects(room.answer,{code:'invite-expired'});
  const claim=await phone.join(room.invite,signal(t).signal);t.after(()=>claim.close());
  now=room.expiresAt;
  const refused=assert.rejects(claim.respond(answer));
  await expired;
  claim.close();await refused;
});
