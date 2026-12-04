/* Encrypted rendezvous for static installations. PeerServer routes short-lived
   signaling messages. The two native RTCDataChannels never use this socket. */
(() => {
  'use strict';
  const protocol = 'rtl-pair-v1', life = 180000, handshake = 12000;
  const endpoint = 'wss://0.peerjs.com/peerjs';
  const secureOrigin = globalThis.isSecureContext ?? (globalThis.location?.protocol === 'https:' ||
    ['localhost', '127.0.0.1', '[::1]'].includes(globalThis.location?.hostname));
  const supported = Boolean(secureOrigin && globalThis.crypto?.subtle &&
    typeof globalThis.WebSocket === 'function' && typeof TextEncoder === 'function');
  const error = code => Object.assign(new Error(code), {code});
  const bytes = n => crypto.getRandomValues(new Uint8Array(n));
  const hex = data => Array.from(data, b => b.toString(16).padStart(2, '0')).join('');
  function encode(data) {
    return btoa(String.fromCharCode(...new Uint8Array(data))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  }
  function decode(data) {
    if (typeof data !== 'string' || !/^[\w-]+$/.test(data)) throw error('invalid-invite');
    return Uint8Array.from(atob(data.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));
  }
  function pending() {
    let resolve, reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    // A room can be cancelled before its caller starts awaiting the answer.
    promise.catch(() => {});
    return {promise, resolve, reject};
  }
  async function invitation(token) {
    if (!supported) throw error('signal-unavailable');
    if (typeof token !== 'string' || !/^[\w-]{22}$/.test(token)) throw error('invalid-invite');
    const raw = decode(token);
    if (encode(raw) !== token) throw error('invalid-invite');
    const [key, digest] = await Promise.all([
      crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']),
      crypto.subtle.digest('SHA-256', new TextEncoder().encode(protocol + '/host/' + token))
    ]);
    return {key, hostId: 'rtl-h-' + hex(new Uint8Array(digest))};
  }
  function parameters(iv, src, dst) {
    return {name:'AES-GCM', iv, additionalData:new TextEncoder().encode([protocol, src, dst].join('/'))};
  }
  function room(id, key, signal, receive, onEnd, lostPeer) {
    if (signal?.aborted) throw error('cancelled');
    const opened = pending(), expiresAt = Date.now() + life;
    let ended = false, heartbeat, expiry, timeout, socket;
    const cancel = () => close('cancelled');
    function close(code = 'cancelled') {
      if (ended) return;
      ended = true;
      clearTimeout(timeout); clearTimeout(expiry); clearInterval(heartbeat);
      signal?.removeEventListener('abort', cancel);
      if (socket) {
        socket.onmessage = socket.onclose = socket.onerror = null;
        try { socket.close(); } catch { /* Already closed. */ }
      }
      const failure = error(code);
      opened.reject(failure);
      onEnd(failure);
    }
    async function send(dst, message) {
      const iv = bytes(12);
      const box = await crypto.subtle.encrypt(parameters(iv, id, dst), key, new TextEncoder().encode(JSON.stringify(message)));
      if (Date.now() >= expiresAt) close('invite-expired');
      if (ended || socket.readyState !== 1) throw error('signal-unavailable');
      // The public PeerServer validates its wire schema and preserves application
      // metadata on OFFER. This constant placeholder has no ICE or DTLS details.
      socket.send(JSON.stringify({type:'OFFER', dst, payload:{
        type:'data', connectionId:'dc_rtl_pair', label:protocol, reliable:true, serialization:'json',
        browser:'RallyTrace', sdp:{type:'offer', sdp:'v=0\r\n'}, metadata:{protocol, iv:encode(iv), box:encode(box)}
      }}));
    }
    function receivePacket(event) {
      if (Date.now() >= expiresAt) { close('invite-expired'); return; }
      if (typeof event.data !== 'string' || event.data.length > 90000) return;
      let packet;
      try { packet = JSON.parse(event.data); } catch { return; }
      if (packet?.type === 'OPEN') {
        if (heartbeat) return;
        clearTimeout(timeout);
        heartbeat = setInterval(() => {
          try { socket.send(JSON.stringify({type:'HEARTBEAT'})); } catch { close('signal-unavailable'); }
        }, 5000);
        opened.resolve();
        return;
      }
      if (['ERROR','ID-TAKEN','INVALID-KEY'].includes(packet?.type)) { close('signal-unavailable'); return; }
      if (lostPeer && packet?.src === lostPeer && ['LEAVE', 'EXPIRE'].includes(packet.type)) {
        close('invite-unavailable'); return;
      }
      const payload = packet?.payload?.metadata;
      if (packet?.type !== 'OFFER' || (packet.dst && packet.dst !== id) ||
          typeof packet.src !== 'string' || !/^rtl-[hp]-[a-f0-9]{32,64}$/.test(packet.src) ||
          payload?.protocol !== protocol || typeof payload.iv !== 'string' || payload.iv.length !== 16 ||
          typeof payload.box !== 'string' || payload.box.length > 87000) return;
      let iv, box;
      try { iv = decode(payload.iv); box = decode(payload.box); } catch { return; }
      // Reject invalid authentication tags without allowing an outsider to claim
      // an invitation or interrupt a legitimate phone by sending a bad frame.
      crypto.subtle.decrypt(parameters(iv, packet.src, id), key, box).then(plain => {
        let message;
        try { message = JSON.parse(new TextDecoder().decode(plain)); } catch { return; }
        if (!ended && Date.now() < expiresAt && message && typeof message === 'object') {
          Promise.resolve(receive(packet.src, message, send)).catch(() => close('signal-unavailable'));
        }
      }, () => {});
    }
    try {
      // This PeerServer reconnection token is random and independent of the QR key.
      socket = new WebSocket(endpoint + '?key=peerjs&id=' + id + '&token=' + hex(bytes(16)) + '&version=1.5.5');
      socket.onmessage = receivePacket;
      socket.onerror = socket.onclose = () => close('signal-unavailable');
      timeout = setTimeout(() => close('signal-unavailable'), handshake);
      expiry = setTimeout(() => close('invite-expired'), life);
      signal?.addEventListener('abort', cancel, {once:true});
    } catch { close('signal-unavailable'); }
    return {opened:opened.promise, close, send, expiresAt};
  }
  const isDescription = (value, type) => value?.type === type && typeof value.sdp === 'string' &&
    value.sdp.length > 0 && value.sdp.length <= 24576;
  async function host(offer, signal) {
    if (!isDescription(offer, 'offer')) throw error('invalid-description');
    const invite = encode(bytes(16)), {key, hostId} = await invitation(invite);
    const answer = pending();
    let claimant = '', accepted = false;
    const session = room(hostId, key, signal, async (src, message, send) => {
      if (!src.startsWith('rtl-p-')) return;
      if (message.kind === 'hello') {
        if (claimant && claimant !== src) { await send(src, {kind:'busy'}); return; }
        if (!claimant) {
          claimant = src;
          await send(src, {kind:'offer', description:offer});
        }
      } else if (src === claimant && !accepted && message.kind === 'answer' && isDescription(message.description, 'answer')) {
        accepted = true;
        await send(src, {kind:'ack'});
        answer.resolve(message.description);
      }
    }, answer.reject);
    await session.opened;
    return {invite, expiresAt:session.expiresAt, answer:answer.promise, close:session.close};
  }
  async function join(token, signal) {
    const {key, hostId} = await invitation(token);
    const offer = pending(), reply = pending();
    let received = false, sent = false, wait;
    const session = room('rtl-p-' + hex(bytes(16)), key, signal, (src, message) => {
      if (src !== hostId) return;
      if (message.kind === 'busy') { session.close('invite-claimed'); return; }
      if (!received && message.kind === 'offer' && isDescription(message.description, 'offer')) {
        received = true;
        clearTimeout(wait);
        offer.resolve(message.description);
      } else if (sent && message.kind === 'ack') {
        clearTimeout(wait);
        reply.resolve();
      }
    }, failure => {
      clearTimeout(wait);
      offer.reject(failure);
      reply.reject(failure);
    }, hostId);
    try {
      await session.opened;
      wait = setTimeout(() => session.close('invite-unavailable'), handshake);
      await session.send(hostId, {kind:'hello'});
      const description = await offer.promise;
      async function respond(answer) {
        if (sent || !isDescription(answer, 'answer')) throw error('invalid-description');
        sent = true;
        wait = setTimeout(() => session.close('signal-unavailable'), handshake);
        try {
          await session.send(hostId, {kind:'answer', description:answer});
          await reply.promise;
        } finally { session.close(); }
      }
      return {offer:description, respond, close:session.close};
    } catch (e) { session.close(); throw e; }
  }

  const api = {supported, host, join};
  if (typeof window !== 'undefined') window.RubberLanCloud = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
