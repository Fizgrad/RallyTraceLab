// BallNet takes three area-resized grayscale frames. TableNet takes one planar RGB frame.
(() => {
  'use strict';
  const width = 480, height = 270, threshold = .46;
  const tableWidth = 256, tableHeight = 144;
  const plane = width * height;
  const stack = new Uint8Array(3 * plane);
  let ball, table, count = 0, lastTime = null, lastDelta = null, lastWidth = 0, lastHeight = 0;

  function reset() {
    count = 0;
    lastTime = lastDelta = null;
  }

  function resize(frame, w, h, rgb) {
    const {width: srcW, height: srcH, data} = frame;
    if (!Number.isInteger(srcW) || !Number.isInteger(srcH) || srcW <= 0 || srcH <= 0 ||
        data.length !== srcW * srcH * 4) throw Error('Expected an RGBA image');
    const area = w * h;
    const result = new Uint8Array((rgb ? 3 : 1) * area);
    const scaleX = srcW / w, scaleY = srcH / h, invArea = 1 / (scaleX * scaleY);
    // Average the exact input footprint, including partially covered edge pixels.
    for (let y = 0; y < h; y++) {
      const top = y * scaleY, bottom = Math.min(srcH, (y+1) * scaleY);
      for (let x = 0; x < w; x++) {
        const left = x * scaleX, right = Math.min(srcW, (x+1) * scaleX);
        let r = 0, g = 0, b = 0;
        for (let j = Math.floor(top); j < bottom; j++) {
          const dy = Math.min(bottom, j+1) - Math.max(top, j);
          for (let i = Math.floor(left); i < right; i++) {
            const weight = dy * (Math.min(right, i+1) - Math.max(left, i));
            const p = 4 * (j * srcW+i);
            r += weight * data[p]; g += weight * data[p+1]; b += weight * data[p+2];
          }
        }
        const k = y*w + x;
        if (rgb) {
          result[k] = Math.round(r*invArea);
          result[k+area] = Math.round(g*invArea);
          result[k+2*area] = Math.round(b*invArea);
        } else {
          result[k] = Math.round((.299*r + .587*g + .114*b) * invArea);
        }
      }
    }
    return result;
  }

  function peak(values, srcW, srcH) {
    const w = width/2, h = height/2;
    let best = 0;
    for (let i = 1; i < values.length; i++) if (values[i] > values[best]) best = i;
    const logit = values[best], confidence = 1/(1+Math.exp(-logit));
    if (!Number.isFinite(logit) || confidence < threshold) return null;
    const x = best % w, y = Math.floor(best / w);
    let sx = 0, sy = 0, sum = 0;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const u = Math.max(0, Math.min(w-1,x+i)), v = Math.max(0,Math.min(h-1,y+j));
      const weight = Math.exp(1.5 * (values[v*w+u] - logit));
      sx += u*weight; sy += v*weight; sum += weight;
    }
    const u = (2*sx/sum+.5)*srcW/width-.5, v = (2*sy/sum+.5)*srcH/height-.5;
    return {x:Math.max(0,Math.min(srcW-1,u)), y:Math.max(0,Math.min(srcH-1,v)), confidence};
  }

  async function detect(frame, t) {
    if (!Number.isFinite(t)) throw Error('Expected a frame timestamp in seconds');
    const delta = lastTime === null ? null : t-lastTime;
    if (lastWidth !== frame.width || lastHeight !== frame.height ||
        (delta !== null && (delta <= 0 || delta > .15 || (lastDelta && delta > lastDelta*1.8+.001)))) {
      reset();
    } else if (lastDelta && delta < lastDelta/1.8-.001) {
      // A shorter new interval can expose a missed frame in the first pair.
      count = Math.min(count,1);
    }
    lastDelta = lastTime === null ? null : delta;
    lastTime = t; lastWidth = frame.width; lastHeight = frame.height;
    stack.copyWithin(0, plane);
    stack.set(resize(frame,width,height,false),2*plane);
    count = Math.min(3,count+1);
    if (count < 3) return null;
    const input = new ort.Tensor('uint8', stack, [1,3,height,width]);
    let output;
    try {
      ({heatmap:output} = await ball.run({frames:input}));
      if (output.dims.join() !== '1,135,240') throw Error('Unexpected ball heatmap shape');
      return peak(output.data, frame.width, frame.height);
    } finally { input.dispose(); output?.dispose(); }
  }

  async function tableMask(frame, model) {
    if (!table) table = ort.InferenceSession.create(model, {executionProviders:['wasm']});
    const session = await table;
    const input = new ort.Tensor('uint8', resize(frame,tableWidth,tableHeight,true), [1,3,tableHeight,tableWidth]);
    let output;
    try {
      ({mask:output} = await session.run({image:input}));
      if (output.dims.join() !== '1,1,144,256') throw Error('Unexpected table mask shape');
      const data = Uint8Array.from(output.data, logit => logit >= 0 ? 1 : 0);
      return {width:tableWidth, height:tableHeight, data};
    } finally { input.dispose(); output?.dispose(); }
  }

  self.onmessage = async ({data}) => {
    try {
      if (data.action === 'reset') { reset(); return; }
      let value;
      if (data.action === 'load') {
        importScripts(data.runtime);
        ort.env.wasm.numThreads = 1;
        const inline = typeof data.wasm !== 'string';
        const wasm = inline ? URL.createObjectURL(new Blob([data.wasm],{type:'application/wasm'})) : data.wasm;
        // Supply an absolute WASM URL even if the Emscripten module is a data:
        // URL. It resolves its binary location before its first instantiation.
        ort.env.wasm.wasmPaths = {mjs:data.mjs, wasm};
        try { ball = await ort.InferenceSession.create(data.ball, {executionProviders:['wasm']}); }
        finally { if (inline) URL.revokeObjectURL(wasm); }
      } else if (data.action === 'ball') {
        value = await detect(data.frame,data.t);
      } else if (data.action === 'table') {
        value = await tableMask(data.frame,data.model);
      } else throw Error('Unknown model operation');
      self.postMessage({id:data.id, value}, data.action === 'table' ? [value.data.buffer] : []);
    } catch (error) {
      self.postMessage({id:data.id, error:error.message || String(error)});
    }
  };
})();
