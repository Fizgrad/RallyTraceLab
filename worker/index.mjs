// build-worker.mjs inserts the browser assets here for the hosted ESM entrypoint.
const assets = /* STATIC_ASSET_MAP */ {};
const roomLifetime = 180_000;
const maxRequestBytes = 96 * 1024;
const maxSdpLength = 64 * 1024;
const apiPath = '/api/pair/';
const encoder = new TextEncoder();

function json(data, status = 200) {
  return Response.json(data, {status, headers:{'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff'}});
}

function secret() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}

function validSecret(s) {
  return typeof s === 'string' && /^[A-Za-z0-9_-]{22}$/.test(s);
}

async function digest(key) {
  const result = await crypto.subtle.digest('SHA-256', encoder.encode(key));
  return Array.from(new Uint8Array(result), byte => byte.toString(16).padStart(2, '0')).join('');
}

function validSdp(desc, expected) {
  if (!desc || desc.type !== expected || typeof desc.sdp !== 'string') return false;
  const s = desc.sdp;
  return s.length <= maxSdpLength && /^v=0\r?\n/.test(s) &&
    (s.match(/^m=/gm) || []).length === 1 && /^m=application [^\r\n]*DTLS\/SCTP /m.test(s) &&
    /^a=fingerprint:/m.test(s) && /^a=ice-ufrag:/m.test(s) && /^a=ice-pwd:/m.test(s) &&
    /^a=sctp(?:-port|map):/m.test(s);
}

async function readJson(request) {
  if (!request.body || Number(request.headers.get('Content-Length')) > maxRequestBytes) return null;
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxRequestBytes) { await reader.cancel(); return null; }
      chunks.push(value);
    }
    const array = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { array.set(chunk, offset); offset += chunk.byteLength; }
    const obj = JSON.parse(new TextDecoder().decode(array));
    return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : null;
  } catch { return null; }
}

async function signal(request, env, action, url) {
  if (!['create','join','answer','poll','close'].includes(action)) return json({error:'not-found'},404);
  if (request.method !== 'POST') return new Response(null, {status:405, headers:{Allow:'POST'}});
  const origin = request.headers.get('Origin');
  if ((origin && origin !== url.origin) || request.headers.get('Sec-Fetch-Site') === 'cross-site')
    return json({error:'cross-origin'},403);
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type') || ''))
    return json({error:'use-json'},415);
  const body = await readJson(request);
  if (!body) return json({error:'bad-request'},400);
  const now = Date.now();
  const db = env.DB;
  if (!db) return json({error:'signaling-unavailable'},503);
  if (action === 'create') {
    if (!validSdp(body.offer,'offer')) return json({error:'bad-offer'},400);
    const invite = secret(), hostKey = secret(), expiresAt = now + roomLifetime;
    const [room,host] = await Promise.all([digest(invite),digest(hostKey)]);
    // Expiry is enforced on every read/write, and each new pairing clears old rows.
    await db.batch([
      db.prepare('DELETE FROM pair_rooms WHERE expires <= ?').bind(now),
      db.prepare('INSERT INTO pair_rooms (room,host,offer,expires) VALUES (?,?,?,?)')
        .bind(room,host,body.offer.sdp,expiresAt),
    ]);
    return json({invite,hostKey,expiresAt},201);
  }
  const byPhone = action === 'join' || action === 'answer';
  const key = byPhone ? body.clientKey : body.hostKey;
  if (!validSecret(body.invite) || !validSecret(key)) return json({error:'bad-key'},400);
  const [room,who] = await Promise.all([digest(body.invite),digest(key)]);
  const unavailable = () => json({error:'unavailable'},404);
  if (action === 'join') {
    const row = await db.prepare('UPDATE pair_rooms SET client = ? WHERE room = ? AND (client IS NULL OR client = ?) AND expires > ? RETURNING offer, expires')
      .bind(who,room,who,now).first();
    if (row) return json({offer:{type:'offer',sdp:row.offer},expiresAt:row.expires});
    const exists = await db.prepare('SELECT 1 AS ok FROM pair_rooms WHERE room = ? AND expires > ?').bind(room,now).first();
    return exists ? json({error:'already-claimed'},409) : unavailable();
  }
  if (action === 'answer') {
    if (!validSdp(body.answer,'answer')) return json({error:'bad-answer'},400);
    const saved = await db.prepare('UPDATE pair_rooms SET answer = ? WHERE room = ? AND client = ? AND expires > ? AND (answer IS NULL OR answer = ?) RETURNING 1 AS ok')
      .bind(body.answer.sdp,room,who,now,body.answer.sdp).first();
    if (saved) return json({ok:true});
    const owned = await db.prepare('SELECT 1 AS ok FROM pair_rooms WHERE room = ? AND client = ? AND expires > ?').bind(room,who,now).first();
    return owned ? json({error:'answer-already-set'},409) : unavailable();
  }
  if (action === 'close') {
    await db.prepare('DELETE FROM pair_rooms WHERE room = ? AND host = ?').bind(room,who).run();
    return json({ok:true}); // Idempotent cancellation also handles a previously closed room.
  }
  const row = await db.prepare('SELECT answer,expires FROM pair_rooms WHERE room = ? AND host = ? AND expires > ?').bind(room,who,now).first();
  return row ? json({answer:row.answer ? {type:'answer',sdp:row.answer} : null,expiresAt:row.expires}) : unavailable();
}

function serveAsset(request,pathname) {
  if (request.method !== 'HEAD' && request.method !== 'GET')
    return new Response(null, {status:405, headers:{Allow:'GET, HEAD'}});
  const asset = assets[pathname === '/' ? '/index.html' : pathname];
  if (!asset) return new Response('Not found',{status:404});
  const headers = {'Content-Type':asset.type, 'Content-Length':String(asset.size),
    'Accept-Ranges':'bytes','Cache-Control':'private, no-cache', ETag:asset.etag,
    'X-Content-Type-Options':'nosniff'};
  if (request.headers.get('If-None-Match') === asset.etag)
    return new Response(null,{status:304,headers});
  let start = 0, end = asset.size-1, status = 200;
  const range = request.headers.get('Range'), validator = request.headers.get('If-Range');
  if (range && request.method === 'GET' && (!validator || validator === asset.etag)) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (match && (match[1] || match[2])) {
      start = match[1] ? Number(match[1]) : Math.max(0,asset.size-Number(match[2]));
      end = match[1] && match[2] ? Math.min(Number(match[2]),asset.size-1) : asset.size-1;
      if (start > end || start >= asset.size)
        return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+asset.size}});
      status = 206;
      headers['Content-Range'] = 'bytes '+start+'-'+end+'/'+asset.size;
      headers['Content-Length'] = String(end-start+1);
    }
  }
  if (request.method === 'HEAD') return new Response(null,{status,headers});
  // Decode only base64 groups overlapping the requested range.
  const first = Math.floor(start/3), last = Math.ceil((end+1)/3);
  const binary = atob(asset.base64.slice(first*4,last*4));
  const bytes = new Uint8Array(end-start+1);
  for (let i=0; i<bytes.length; i++) bytes[i] = binary.charCodeAt(start%3+i);
  return new Response(bytes,{status,headers});
}

export default {
  async fetch(request,env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith(apiPath)) {
      try { return await signal(request,env,url.pathname.slice(apiPath.length),url); }
      catch { return json({error:'signaling-unavailable'},503); }
    }
    return serveAsset(request,url.pathname);
  },
};
