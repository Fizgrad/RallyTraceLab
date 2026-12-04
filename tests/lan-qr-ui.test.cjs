const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const vm=require('node:vm');
const source=readFileSync(require.resolve('../dist/assets/lan-ui.js'),'utf8');
const token='a'.repeat(22);

function openPage(href,{server=false,qr=true}={}) {
  const window=new EventTarget(),document=new EventTarget(),elements=new Map(),scans=[],joins=[];
  function element(id) {
    if(!elements.has(id)) {
      const node=Object.assign(new EventTarget(),{children:[],classList:{contains:()=>false},
        getContext:()=>({fillRect(){}})});
      elements.set(id,node);
    }
    return elements.get(id);
  }
  class Peer extends EventTarget {
    async host(){this.phase='waiting';return {token:qr?token:null,offer:'manual-offer'};}
    async join(key){joins.push(key);this.phase='connecting';}
    close(){}
  }
  document.getElementById=element;
  Object.assign(window,{RTCPeerConnection:class {},RubberPhoneMirror:{disconnect(){}},
    RubberLan:{Peer,qrPairing:qr,serverPairing:server,validToken:value=>/^[A-Za-z0-9_-]{22}$/.test(value)}});
  const qrcodegen={QrCode:{Ecc:{MEDIUM:1},encodeText(link){scans.push(link);return {size:1,getModule:()=>true};}}};
  vm.runInNewContext(source,{location:new URL(href),document,window,URL,URLSearchParams,qrcodegen});
  return {scans,joins,element,window};
}

test('opening a scanned invitation joins once without a tap, and a plain controller never claims a room',()=>{
  const base='https://site.test/RallyTraceLab/';
  const phone=openPage(base+'#phone-join='+token);
  phone.window.dispatchEvent(new Event('hashchange'));
  assert.deepEqual(phone.joins,[token]);
  assert.deepEqual(openPage(base+'#phone-controller').joins,[]);
  assert.deepEqual(openPage(base+'#phone-join=bad').joins,[]);
});

test('QR links keep a reachable project URL and language and omit other query parameters',async()=>{
  const urls=[
    ['https://host.test/RallyTraceLab/',false,'https://host.test/RallyTraceLab/'],
    ['http://127.0.0.1:8080/test/',false,'https://fizgrad.github.io/RallyTraceLab/'],
    ['file:///tmp/test.html',false,'https://fizgrad.github.io/RallyTraceLab/'],
    ['http://127.0.0.1:8080/test/',true,'http://127.0.0.1:8080/test/']
  ];
  for(const [base,server,destination] of urls) {
    const page=openPage(base+'?lang=en&tab=private#phone-display',{server});
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(page.scans,[destination+'?lang=en#phone-join='+token]);
    assert.equal(page.element('lan-code-view').hidden,false);
  }
  const fallback=openPage('https://host.test/RallyTraceLab/#phone-display',{qr:false});
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(fallback.scans,[]);
  assert.equal(fallback.element('lan-manual').open,true);
  assert.equal(fallback.element('lan-out').value,'manual-offer');
});
