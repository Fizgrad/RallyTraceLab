// Keep dist/index.html, assets, and videos usable as the static offline source.
// Publish a self-contained ES module so the same URLs work through the Worker.
import {mkdir, readFile, readdir, writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join, extname} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('.',import.meta.url));
const dist = join(root,'dist');
const types = {'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8',
  '.css':'text/css; charset=utf-8','.txt':'text/plain; charset=utf-8','.svg':'image/svg+xml','.jpg':'image/jpeg','.mp4':'video/mp4',
  '.mjs':'text/javascript; charset=utf-8','.wasm':'application/wasm','.onnx':'application/octet-stream'};
const paths = ['index.html'];
for (const dir of ['assets','videos']) {
  for (const entry of (await readdir(join(dist,dir),{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name,'en')))
    if (entry.isFile()) paths.push(dir+'/'+entry.name);
}
const assets = {};
for (const path of paths) {
  let bytes = await readFile(join(dist,path));
  if (path === 'index.html') {
    // This deployment serves the pairing API and can issue one-time QR invitations.
    const html = bytes.toString('utf8').replace('</head>', '  <meta name="rallytrace-pairing" content="server">\n</head>');
    bytes = Buffer.from(html);
  }
  const type = types[extname(path)] || 'application/octet-stream';
  assets['/'+path] = {type,size:bytes.length,etag:'"'+createHash('sha256').update(bytes).digest('base64url')+'"',base64:bytes.toString('base64')};
}
const source = await readFile(join(root,'worker/index.mjs'),'utf8');
const marker = '/* STATIC_ASSET_MAP */ {}';
if (!source.includes(marker)) throw Error('The Worker asset map placeholder is missing.');
await mkdir(join(dist,'server'),{recursive:true});
await writeFile(join(dist,'server/index.js'),source.replace(marker,()=>JSON.stringify(assets)));
console.log('Built pairing Worker with '+paths.length+' browser assets.');
