// Both the hosted site and the single-file download use the same worker and models.
(() => {
  'use strict';
  const scriptUrl = document.currentScript?.src || new URL('assets/video-ai.js', document.baseURI).href;
  const types = {
    'video-ai-worker.js': 'text/javascript',
    'ort.wasm.min.js': 'text/javascript',
    'ort-wasm-simd-threaded.mjs': 'text/javascript',
    'ort-wasm-simd-threaded.wasm': 'application/wasm',
    'ballnet.onnx': 'application/octet-stream',
    'tablenet.onnx': 'application/octet-stream'
  };
  const cancelled = () => new DOMException('Video analysis stopped', 'AbortError');

  async function create({signal, originalBallModel=false} = {}) {
    if (signal?.aborted) throw cancelled();
    const embedded = JSON.parse(document.getElementById('video-ai-files')?.textContent || '{}');
    const blobs = new Map();
    function asset(name) {
      if (!embedded[name]) return new URL(name, scriptUrl).href;
      // A file: worker has its own opaque origin. Other blob URLs created by
      // the document are unreachable from it. Send the binaries by transfer.
      if (name !== 'video-ai-worker.js' && types[name] === 'text/javascript') {
        return 'data:text/javascript;base64,'+embedded[name];
      }
      const binary = atob(embedded[name]);
      const bytes = new Uint8Array(binary.length);
      for (let i=0; i<bytes.length; i++) bytes[i] = binary.charCodeAt(i);
      if (name !== 'video-ai-worker.js') return bytes;
      const url = URL.createObjectURL(new Blob([bytes], {type:types[name]}));
      blobs.set(name,url);
      return url;
    }

    let worker, pending, terminal, serial = 0, generation = 0, tableReady = false;
    function close(error = cancelled()) {
      if (terminal) return;
      terminal = error;
      clearTimeout(pending?.timer);
      signal?.removeEventListener('abort', abort);
      worker?.terminate();
      pending?.reject(error);
      pending = null;
      for (const url of blobs.values()) URL.revokeObjectURL(url);
      blobs.clear();
    }
    const abort = () => close();
    function request(message) {
      if (terminal) return Promise.reject(terminal);
      if (pending) return Promise.reject(new Error('Await the preceding model request first'));
      return new Promise((resolve, reject) => {
        const id = ++serial;
        const timer = setTimeout(() => {
          const error = new Error('Video model request timed out');
          if (message.action === 'table') {
            pending = null;
            reject(error);
          } else close(error);
        }, 90000);
        pending = {id, timer, resolve, reject};
        try {
          // Structured cloning keeps the caller's ImageData available for geometry and review.
          const binaries = Object.values(message).filter(v => v instanceof Uint8Array).map(v => v.buffer);
          worker.postMessage({...message, id}, binaries);
        } catch (error) {
          clearTimeout(timer);
          pending = null;
          reject(error);
        }
      });
    }
    try {
      worker = new Worker(asset('video-ai-worker.js'), {name: 'video-models'});
      signal?.addEventListener('abort', abort, {once: true});
      worker.onerror = event => close(new Error(event.message || 'Video model worker failed'));
      worker.onmessageerror = () => close(new Error('Unreadable video model worker response'));
      worker.onmessage = ({data}) => {
        const call = pending;
        if (!call || call.id !== data.id) return;
        pending = null;
        clearTimeout(call.timer);
        if (data.error) call.reject(new Error(data.error));
        else call.resolve(data.value);
      };
      await request({action:'load', runtime:asset('ort.wasm.min.js'),
        mjs:asset('ort-wasm-simd-threaded.mjs'), wasm:asset('ort-wasm-simd-threaded.wasm'),
        ball:asset(originalBallModel?'ballnet-original.onnx':'ballnet.onnx')});
    } catch (error) {
      close(error);
      throw error;
    }
    return {
      async detect(frame, t, detailed=false) {
        const current = generation;
        const result = await request({action:'ball', frame, t, detailed});
        return generation === current ? result : null;
      },
      async tableMask(frame) {
        if (terminal) throw terminal;
        const mask = await request({action:'table', frame, model:tableReady ? undefined : asset('tablenet.onnx')});
        tableReady = true;
        return mask;
      },
      reset() {
        if (terminal) return;
        generation++;
        worker.postMessage({action:'reset'});
      },
      close
    };
  }

  window.RubberVideoAI = {create};
})();
