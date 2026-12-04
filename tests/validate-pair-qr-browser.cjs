// Usage: node tests/validate-pair-qr-browser.cjs <site-url>.
// Test-only dependencies: playwright-core, pngjs and jsqr. Chrome is selected by CHROME_BIN.
const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const {PNG}=require('pngjs');
const jsQR=require('jsqr');

async function scan(page,selector) {
  const qr=page.locator(selector);
  await qr.waitFor({state:'visible',timeout:25000});
  // Use the element at its displayed CSS size, including any scaling. Reading
  // its backing canvas or the invitation string would miss unreadable layouts.
  const png=PNG.sync.read(await qr.screenshot());
  const decoded=jsQR(new Uint8ClampedArray(png.data),png.width,png.height);
  assert.ok(decoded,`Could not decode the displayed ${png.width} × ${png.height} QR`);
  return decoded.data;
}

async function checkMobileFullscreen(page) {
  const original=page.url(),button=page.locator('#lan-fullscreen'),sizes=[];
  await page.setViewportSize({width:390,height:844});
  await button.click();
  for(const viewport of [{width:390,height:844},{width:844,height:390}]) {
    await page.setViewportSize(viewport);
    await page.waitForFunction(()=>{
      const canvas=document.getElementById('phone-canvas'),rect=canvas.getBoundingClientRect();
      return document.body.classList.contains('lan-overlay-open') &&
        Math.abs(canvas.width/canvas.height-rect.width/rect.height)<.01;
    });
    const panel=await page.locator('#phone-scene').boundingBox(),court=await page.locator('#phone-canvas').boundingBox(),
      exit=await button.boundingBox();
    assert.deepEqual(panel,{x:0,y:0,...viewport});
    assert.equal(court.width,viewport.width);assert.ok(court.height>viewport.height*.6);
    assert.ok(exit.x>=0 && exit.y>=0 && exit.x+exit.width<=viewport.width && exit.y+exit.height<=viewport.height);
    assert.equal(await page.evaluate(()=>document.fullscreenElement),null);
    assert.equal(await button.getAttribute('aria-pressed'),'true');
    sizes.push(`${Math.round(court.width)}×${Math.round(court.height)}`);
  }
  await page.goBack();
  await page.waitForFunction(()=>!document.body.classList.contains('lan-overlay-open'));
  assert.equal(page.url(),original);
  await button.click();await button.click();
  await page.waitForFunction(()=>!history.state?.phonePreview&&!document.body.classList.contains('lan-overlay-open'));
  assert.equal(page.url(),original);
  assert.equal(await button.getAttribute('aria-pressed'),'false');
  return sizes.join(' / ');
}

async function check(base) {
  const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/usr/bin/google-chrome',
    args:['--no-sandbox','--disable-background-timer-throttling','--disable-renderer-backgrounding']});
  try {
    const desktop=await browser.newContext();
    const mobile=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    const host=await desktop.newPage(),phone=await mobile.newPage(),errors=[];
    for(const page of [host,phone]) page.on('pageerror',error=>errors.push(error.message));
    const address=new URL(base);
    address.hash='phone';
    await phone.goto(address.href);
    const soloCourts=await checkMobileFullscreen(phone);
    address.hash='phone-display';
    await host.goto(address.href);
    const invite=new URL(await scan(host,'#lan-qr'));
    const local=/^(localhost|127\.[\d.]+|\[::1\])$/i.test(address.hostname)||address.protocol==='file:';
    const firstParty=await host.evaluate(()=>window.RubberLan.serverPairing);
    const phoneSite=local&&!firstParty?new URL('https://fizgrad.github.io/RallyTraceLab/'):address;
    assert.equal(invite.origin,phoneSite.origin);
    assert.equal(invite.pathname,phoneSite.pathname);
    assert.match(invite.hash,/^#phone-join=[A-Za-z0-9_-]{22}$/);
    const requestedLanguage=address.searchParams.get('lang');
    if(['zh','en'].includes(requestedLanguage)) assert.equal(invite.searchParams.get('lang'),requestedLanguage);
    const scannedAt=Date.now();
    await phone.goto(invite.href);
    // A system camera opens the URL. The phone should not need a pairing tap,
    // clipboard access, or access to the host browser's storage.
    try {
      await Promise.all([phone.waitForFunction(()=>window.RubberPhoneMirror?.connected),
        host.waitForFunction(()=>window.RubberPhoneMirror?.read(performance.now())?.seq>0)]);
    } catch(error) {
      const status=await Promise.all([host,phone].map(page=>page.locator('#lan-message').textContent()));
      throw new Error(`Scan did not establish a peer connection. Desktop: ${status[0]} Phone: ${status[1]}`,{cause:error});
    }
    const connectedMs=Date.now()-scannedAt;
    const previous=await host.evaluate(()=>window.RubberPhoneMirror.read(performance.now()).seq);
    const pairedCourts=await checkMobileFullscreen(phone);
    await host.waitForFunction(seq=>window.RubberPhoneMirror.read(performance.now())?.seq>seq,previous);
    assert.ok(await phone.evaluate(()=>window.RubberPhoneMirror.connected));
    await host.locator('#lan-fullscreen').click();
    await host.waitForFunction(()=>document.fullscreenElement?.id==='phone-scene');
    await host.locator('#lan-fullscreen').click();
    await host.waitForFunction(()=>!document.fullscreenElement);
    // Exercise the reliable control channel, then verify its effect returns
    // through a fresh absolute snapshot on the unordered telemetry channel.
    const feed=host.locator('#phone-feed');
    const next=await feed.inputValue()==='slow'?'fast':'slow';
    await feed.selectOption(next);
    await phone.waitForFunction(value=>document.getElementById('phone-feed').value===value,next);
    await host.waitForFunction(value=>window.RubberPhoneMirror.read(performance.now())?.feed===value,next);
    await host.locator('#lan-disconnect').click();
    await Promise.all([host.waitForFunction(()=>!window.RubberPhoneMirror.connected),
      phone.waitForFunction(()=>!window.RubberPhoneMirror.connected)]);
    await phone.reload();
    await phone.waitForFunction(()=>{
      const state=document.getElementById('lan-state')?.textContent;
      return ['未连接','Not connected'].includes(state)&&!window.RubberPhoneMirror?.connected;
    });
    assert.deepEqual(errors,[]);
    process.stdout.write(`QR decoded from the rendered desktop page. Phone connected in ${connectedMs} ms. Two-way data, disconnect and expired invitation passed.\n`);
    process.stdout.write(`Phone fullscreen canvases (portrait / landscape): local ${soloCourts}, paired ${pairedCourts}. Browser Back, exit button and native desktop fullscreen passed.\n`);
  } finally {await browser.close();}
}

if(!process.argv[2]) throw Error('Provide the site URL, including its GitHub Pages project path.');
check(process.argv[2]).catch(error=>{console.error(error);process.exitCode=1;});
