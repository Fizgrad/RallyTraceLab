// node evaluate.cjs <dist> <prepared work/frames> <dev|check> <output.json> [model.onnx]
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {cdp, pause, server} = require('../../ball-tracking/hundred/capture.cjs');

async function measure(row, dataURL) {
  const image = new Image();
  image.src = dataURL;
  await image.decode();
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 960 / Math.max(image.width, image.height));
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  const ctx = canvas.getContext('2d', {willReadFrequently: true});
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const frame = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const start = performance.now();
  const mask = await window.tableExperiment.tableMask(frame);
  const maskMs = performance.now() - start;
  const raw = RubberVideoDetection.tableFromMask(frame, mask);
  const proposal = RubberVideoDetection.detectTable(frame, mask);
  const names = ['near_left', 'near_right', 'far_right', 'far_left'];
  const corners = names.filter(name => row[name + '_u'] !== '').map(name =>
    [Number(row[name + '_u']), Number(row[name + '_v'])]);
  function native(points) {
    return points?.corners.map(([x,y]) => [x * image.width / frame.width, y * image.height / frame.height]) || null;
  }
  let iou = null;
  if (corners.length === 4) {
    let intersection = 0, union = 0;
    for (let y = 0; y < mask.height; y++) {
      for (let x = 0; x < mask.width; x++) {
        const u = (x + .5) * image.width / mask.width;
        const v = (y + .5) * image.height / mask.height;
        const cross = corners.map(([ax,ay], i) => {
          const [bx,by] = corners[(i + 1) % 4];
          return (bx - ax) * (v - ay) - (by - ay) * (u - ax);
        });
        const inside = cross.every(a => a >= 0) || cross.every(a => a <= 0);
        const selected = mask.data[y * mask.width + x] !== 0;
        if (inside || selected) union++;
        if (inside && selected) intersection++;
      }
    }
    iou = intersection / union;
  }
  return {bvid:row.bvid, frame:+row.frame, knownCorners:corners.length, iou, maskMs,
          maskCorners:native(raw), proposal:native(proposal)};
}

async function run() {
  const [dist, frames, split, output, model] = process.argv.slice(2);
  assert.ok(dist && frames && ['dev','check'].includes(split) && output,
            'Expected site dist, frame cache, split and output file');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'rally-table-study-'));
  const profile = path.join(directory, 'profile');
  const site = path.join(directory, 'site');
  const modelDir = path.join(site, 'assets');
  await fs.mkdir(modelDir, {recursive:true});
  let host, browser;
  try {
    for (const name of await fs.readdir(dist)) {
      if (name !== 'assets') await fs.symlink(path.resolve(dist, name), path.join(site, name));
    }
    for (const name of await fs.readdir(path.join(dist, 'assets'))) {
      const file = name === 'tablenet.onnx' && model ? model : path.join(dist, 'assets', name);
      await fs.symlink(path.resolve(file), path.join(modelDir, name));
    }
    host = await server(site);
    browser = cdp(profile);
    const {targetId} = await browser.send('Target.createTarget', {url:host.url});
    const {sessionId} = await browser.send('Target.attachToTarget', {targetId, flatten:true});
    async function evaluate(expression) {
      const response = await browser.send('Runtime.evaluate', {expression, awaitPromise:true, returnByValue:true}, sessionId);
      if (response.exceptionDetails) throw Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
      return response.result.value;
    }
    for (let i=0; i<300 && !await evaluate('!!window.RubberVideoAI'); i++) await pause(50);
    await evaluate('(async()=>{window.tableExperiment=await RubberVideoAI.create();return true;})()');
    const [header,...lines] = (await fs.readFile(path.join(__dirname, 'samples.csv'), 'utf8')).trim().split(/\r?\n/);
    // This manifest contains numeric fields, fixed group names and BVIDs.
    const fields = header.split(',');
    const measurements = [];
    for (const line of lines) {
      const values = line.split(',');
      const row = Object.fromEntries(fields.map((name,i) => [name,values[i]]));
      if (row.role !== split) continue;
      const data = await fs.readFile(path.join(frames, row.bvid + '-' + row.frame + '.png'));
      const url = 'data:image/png;base64,' + data.toString('base64');
      measurements.push(await evaluate('(' + measure.toString() + ')(' + JSON.stringify(row) + ',' + JSON.stringify(url) + ')'));
    }
    const chrome = (await browser.send('Browser.getVersion')).product;
    await fs.writeFile(output, JSON.stringify({chrome, split, measurements}, null, 2) + '\n');
  } finally {
    if (browser) {
      await browser.send('Browser.close').catch(() => {});
      browser.child.kill();
    }
    host?.s.close();
    await fs.rm(directory, {recursive:true, force:true, maxRetries:5});
  }
}

run().catch(error => {console.error(error);process.exitCode=1;});
