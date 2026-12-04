/* One browser-to-browser LAN connection. The pairing service exchanges only
   complete SDP descriptions; frames and commands use the established channels. */
(() => {
  'use strict';
  const FRAME = 'rubberbox.frame.v1', CONTROL = 'rubberbox.control.v1';
  const serverPairing = globalThis.document?.querySelector('meta[name="rallytrace-pairing"]')?.content === 'server'
    && /^https?:$/.test(globalThis.location?.protocol);
  const cloud = globalThis.window?.RubberLanCloud;
  const qrPairing = serverPairing || Boolean(cloud?.supported);
  const SDP_LIMIT = 24576, FRAME_LIMIT = 16384, CONTROL_LIMIT = 4096;
  const validToken = value => typeof value === 'string' && /^[\w-]{22}$/.test(value);
  const problem = code => Object.assign(new Error(code), {code});
  const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

  function to64(bytes) {
    return btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
  }
  function randomKey() { return to64(crypto.getRandomValues(new Uint8Array(16))); }
  function description(value,type) {
    if(value?.type!==type || typeof value.sdp!=='string' || value.sdp.length>SDP_LIMIT ||
       !value.sdp.startsWith('v=0') || !/^m=application [^\r\n]*webrtc-datachannel/im.test(value.sdp) ||
       (value.sdp.match(/^m=/gm)||[]).length!==1 || !/^a=fingerprint:/im.test(value.sdp)) {
      throw problem('invalid-description');
    }
    return {type,sdp:value.sdp};
  }
  function encode(desc,key) {
    const tag=desc.type==='offer'?'O':'A';
    return 'RB1'+tag+'.'+key+'.'+to64(new TextEncoder().encode(desc.sdp));
  }
  function decode(code,type) {
    if(typeof code!=='string' || code.length>SDP_LIMIT*2) throw problem('invalid-code');
    const [tag,key,data,...extra]=code.trim().split('.');
    if(extra.length || tag!==(type==='offer'?'RB1O':'RB1A') || !validToken(key) || !/^[\w-]+$/.test(data||'')) {
      throw problem('invalid-code');
    }
    try {
      const raw=atob(data.replaceAll('-','+').replaceAll('_','/'));
      const sdp=new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(raw,c=>c.charCodeAt(0)));
      return {key,description:description({type,sdp},type)};
    } catch { throw problem('invalid-code'); }
  }
  async function request(action,body,signal) {
    const ac=new AbortController(), cancel=()=>ac.abort();
    if(signal?.aborted) throw problem('cancelled');
    signal?.addEventListener('abort',cancel,{once:true});
    const timeout=setTimeout(cancel,6000);
    try {
      const response=await fetch('/api/pair/'+action,{method:'POST',credentials:'same-origin',cache:'no-store',
        headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:ac.signal});
      if(!response.ok) {
        if(response.status===404) throw problem('invite-unavailable');
        if(response.status===409) throw problem('invite-claimed');
        throw problem('signal-unavailable');
      }
      return await response.json();
    } catch(e) {
      if(signal?.aborted) throw problem('cancelled');
      throw e.code && typeof e.code==='string'?e:problem('signal-unavailable');
    } finally {
      clearTimeout(timeout);signal?.removeEventListener('abort',cancel);
    }
  }
  async function gather(session,type) {
    const {pc,abort}=session;
    const proposed=type==='offer'?await pc.createOffer():await pc.createAnswer();
    await pc.setLocalDescription(proposed);
    if(pc.iceGatheringState!=='complete' && !abort.signal.aborted) {
      // Use a complete description for single-copy pairing as well as HTTP.
      // If a browser lingers on an interface, keep the candidates already found.
      await new Promise(resolve=>{
        function finish() {
          clearTimeout(timer);
          pc.removeEventListener('icegatheringstatechange',changed);
          abort.signal.removeEventListener('abort',finish);
          resolve();
        }
        function changed() {if(pc.iceGatheringState==='complete') finish();}
        const timer=setTimeout(finish,5000);
        pc.addEventListener('icegatheringstatechange',changed);
        abort.signal.addEventListener('abort',finish,{once:true});
        changed();
      });
    }
    if(abort.signal.aborted) throw problem('cancelled');
    const desc=description(pc.localDescription,type);
    if(!/^a=candidate:/im.test(desc.sdp)) throw problem('no-local-network');
    return desc;
  }

  class Peer extends EventTarget {
    constructor() {
      super();
      this.current=null;
      this.phase='idle';this.reason='';this.role=null;
    }
    setStatus(phase,reason='',role=this.current?.role||null) {
      if(this.phase===phase && this.reason===reason && this.role===role) return;
      this.phase=phase;this.reason=reason;this.role=role;
      this.dispatchEvent(new CustomEvent('status',{detail:{phase,reason,role:this.role}}));
    }
    begin(role) {
      this.close();
      if(typeof RTCPeerConnection!=='function') {
        this.setStatus('error','unsupported');throw problem('unsupported');
      }
      let pc;
      try {pc=new RTCPeerConnection({iceServers:[]});}
      catch {this.setStatus('error','unsupported');throw problem('unsupported');}
      const s={pc,role,abort:new AbortController(),frame:null,control:null,room:null,
        tx:0,rx:-1,timer:0,pollTimer:0,grace:0,applying:null,everConnected:false};
      this.current=s;
      const connectionChanged=()=>{
        if(this.current!==s)return;
        const state=pc.connectionState, ice=pc.iceConnectionState;
        if(state==='failed'||ice==='failed') {this.fail(s,'direct-connect-failed');return;}
        if(state==='closed'||ice==='closed') {this.fail(s,'peer-closed');return;}
        if(state==='disconnected'||ice==='disconnected') {
          if(!s.grace) s.grace=setTimeout(()=>this.fail(s,'peer-closed'),4000);
          if(s.everConnected) this.setStatus('connecting','recovering');
        } else {
          clearTimeout(s.grace);s.grace=0;this.connected(s);
        }
      };
      pc.onconnectionstatechange=connectionChanged;
      pc.oniceconnectionstatechange=connectionChanged;
      if(role==='phone') pc.ondatachannel=e=>this.attach(s,e.channel);
      this.setStatus('preparing');
      return s;
    }
    active(s) {if(this.current!==s)throw problem('cancelled');}
    attach(s,ch) {
      const name=ch.label===FRAME?'frame':ch.label===CONTROL?'control':null;
      if(!name || this.current!==s || s[name]) {ch.close();return;}
      s[name]=ch;
      ch.onopen=()=>this.connected(s);
      ch.onclose=()=>this.fail(s,'peer-closed');
      ch.onerror=()=>this.fail(s,'channel-error');
      ch.onmessage=e=>{
        if(this.current!==s || (name==='frame' && s.role!=='host') || typeof e.data!=='string') return;
        if(e.data.length>(name==='frame'?FRAME_LIMIT:CONTROL_LIMIT))return;
        try {
          const msg=JSON.parse(e.data);
          if(!object(msg) || !object(msg.value))return;
          if(name==='frame') {
            if(!Number.isSafeInteger(msg.seq)||msg.seq<0||msg.seq<=s.rx)return;
            s.rx=msg.seq;
          }
          this.dispatchEvent(new CustomEvent(name,{detail:msg.value}));
        } catch { /* Ignore malformed or unrelated data channel messages. */ }
      };
      this.connected(s);
    }
    connected(s) {
      if(this.current!==s || s.grace || s.frame?.readyState!=='open' || s.control?.readyState!=='open')return;
      s.everConnected=true;
      clearTimeout(s.timer);clearTimeout(s.pollTimer);
      this.releaseRoom(s);
      this.setStatus('connected');
    }
    startConnecting(s) {
      if(s.everConnected || this.current!==s)return;
      this.setStatus('connecting');
      clearTimeout(s.timer);
      s.timer=setTimeout(()=>this.fail(s,'direct-connect-failed'),24000);
    }
    releaseRoom(s) {
      const room=s.room;s.room=null;
      if(!room)return;
      if(room.close)room.close();
      else request('close',{invite:room.invite,hostKey:room.hostKey}).catch(()=>{});
    }
    dispose(s) {
      s.abort.abort();
      clearTimeout(s.timer);clearTimeout(s.pollTimer);clearTimeout(s.grace);
      this.releaseRoom(s);
      s.pc.ondatachannel=s.pc.onconnectionstatechange=s.pc.oniceconnectionstatechange=null;
      for(const ch of [s.frame,s.control]) if(ch) {
        ch.onmessage=ch.onopen=ch.onclose=ch.onerror=null;
        ch.close();
      }
      s.pc.close();
    }
    fail(s,code) {
      if(this.current!==s)return;
      this.current=null;
      this.dispose(s);
      this.setStatus(s.everConnected || code==='peer-closed'?'disconnected':'error',code,s.role);
    }
    close() {
      const s=this.current;
      this.current=null;
      if(s)this.dispose(s);
      this.setStatus('idle');
    }
    async host() {
      const s=this.begin('host');
      try {
        s.manualKey=randomKey();
        this.attach(s,s.pc.createDataChannel(FRAME,{ordered:false,maxRetransmits:0}));
        this.attach(s,s.pc.createDataChannel(CONTROL));
        const offer=await gather(s,'offer');
        this.active(s);
        if(serverPairing) {
          try {
            const room=await request('create',{offer},s.abort.signal);
            if(validToken(room.invite)&&validToken(room.hostKey)&&Number.isFinite(room.expiresAt)) s.room=room;
            if(this.current!==s)this.releaseRoom(s);
          } catch { /* The manual offer remains usable if the service is unavailable. */ }
        } else if(cloud?.supported) {
          try {
            const room=await cloud.host(offer,s.abort.signal);
            if(this.current===s)s.room=room;
            else room.close();
          } catch { /* A blocked WebSocket still leaves a complete manual offer. */ }
        }
        this.active(s);
        const room=s.room;
        this.setStatus('waiting',room?'':'manual-only');
        if(room?.answer)this.cloudAnswer(s,room);
        else if(room)this.poll(s);
        return {token:room?.invite||null,expiresAt:room?.expiresAt||null,offer:encode(offer,s.manualKey)};
      } catch(e) {return this.rejectSetup(s,e);}
    }
    async cloudAnswer(s,room) {
      try {
        const answer=await room.answer;
        if(this.current!==s || s.room!==room || s.pc.remoteDescription)return;
        await this.applyAnswer(s,description(answer,'answer'));
      } catch(e) {
        if(this.current!==s || s.room!==room || s.pc.remoteDescription)return;
        this.releaseRoom(s);
        this.setStatus('waiting',e.code==='invite-expired'?'invite-expired':'signal-unavailable');
      }
    }
    async poll(s) {
      if(this.current!==s || !s.room || s.everConnected || s.pc.remoteDescription)return;
      if(Date.now()>=s.room.expiresAt) {this.releaseRoom(s);this.setStatus('waiting','invite-expired');return;}
      try {
        const {invite,hostKey}=s.room;
        const result=await request('poll',{invite,hostKey},s.abort.signal);
        if(this.current!==s || s.pc.remoteDescription)return;
        if(result.answer) {
          await this.applyAnswer(s,description(result.answer,'answer'));
          return;
        }
      } catch(e) {
        if(this.current!==s || s.pc.remoteDescription)return;
        if(e.code==='invite-unavailable') {this.releaseRoom(s);this.setStatus('waiting','invite-expired');return;}
        if(e.code!=='signal-unavailable') {this.fail(s,e.code||'invalid-description');return;}
      }
      s.pollTimer=setTimeout(()=>this.poll(s),850);
    }
    async applyAnswer(s,answer) {
      this.active(s);
      if(s.pc.remoteDescription)throw problem('already-answered');
      if(s.applying)return s.applying;
      s.applying=(async()=>{
        await s.pc.setRemoteDescription(answer);
        this.active(s);
        clearTimeout(s.pollTimer);
        this.startConnecting(s);
      })();
      try {await s.applying;} finally {s.applying=null;}
    }
    async answerManual(code) {
      const s=this.current;
      if(!s || s.role!=='host')throw problem('no-host');
      const reply=decode(code,'answer');
      if(reply.key!==s.manualKey)throw problem('wrong-invitation');
      await this.applyAnswer(s,reply.description);
      this.releaseRoom(s);
    }
    async join(token) {
      if(!qrPairing)throw problem('manual-only');
      if(!validToken(token))throw problem('invalid-invite');
      const s=this.begin('phone');
      try {
        if(!serverPairing) {
          const claim=await cloud.join(token,s.abort.signal);
          if(this.current!==s){claim.close();throw problem('cancelled');}
          s.room=claim;
          await s.pc.setRemoteDescription(description(claim.offer,'offer'));
          const answer=await gather(s,'answer');
          this.active(s);
          this.startConnecting(s);
          try {await claim.respond(answer);}
          catch(e) {if(!s.everConnected)throw e;}
          this.active(s);
          return;
        }
        const clientKey=randomKey(),auth={invite:token,clientKey};
        let claim;
        try {claim=await request('join',auth,s.abort.signal);}
        catch(e) {
          if(e.code!=='signal-unavailable')throw e;
          this.active(s);
          claim=await request('join',auth,s.abort.signal);
        }
        this.active(s);
        await s.pc.setRemoteDescription(description(claim.offer,'offer'));
        const answer=await gather(s,'answer');
        this.active(s);
        this.startConnecting(s);
        // The endpoint is idempotent for this phone and exact answer. A
        // transient HTTP failure should not throw away an already claimed room.
        try {await request('answer',{...auth,answer},s.abort.signal);}
        catch(e) {
          if(this.current!==s)throw e;
          if(!s.everConnected && e.code==='signal-unavailable')await request('answer',{...auth,answer},s.abort.signal);
          else if(!s.everConnected)throw e;
        }
        this.active(s);
      } catch(e) {return this.rejectSetup(s,e);}
    }
    async joinManual(code) {
      const received=decode(code,'offer'),s=this.begin('phone');
      try {
        await s.pc.setRemoteDescription(received.description);
        const answer=await gather(s,'answer');
        this.active(s);
        // Allow time to copy/paste the response on the computer.
        this.setStatus('waiting','manual-answer');
        s.timer=setTimeout(()=>this.fail(s,'manual-expired'),180000);
        return encode(answer,received.key);
      } catch(e) {return this.rejectSetup(s,e);}
    }
    rejectSetup(s,e) {
      if(this.current!==s)throw problem('cancelled');
      const code=typeof e.code==='string'?e.code:'connection-error';
      this.fail(s,code);
      throw problem(code);
    }
    send(name,value) {
      const s=this.current,ch=s?.[name],limit=name==='frame'?FRAME_LIMIT:CONTROL_LIMIT;
      if(!object(value)||this.phase!=='connected'||ch?.readyState!=='open'||
         (name==='frame' && s.role!=='phone') || ch.bufferedAmount>limit*3)return false;
      try {
        const text=JSON.stringify(name==='frame'?{seq:++s.tx,value}:{value});
        if(text.length>limit)return false;
        ch.send(text);return true;
      } catch {return false;}
    }
    sendFrame(value) {return this.send('frame',value);}
    sendControl(value) {return this.send('control',value);}
  }
  const api={Peer,validToken,serverPairing,qrPairing};
  if(typeof window!=='undefined')window.RubberLan=api;
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
})();
