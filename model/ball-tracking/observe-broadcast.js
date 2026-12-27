// Run once in the video studio console, before a single upload, then save window.qa as JSON.
(() => {
  if (window.qa) throw Error('Reload the studio before starting a new measurement.');
  const qa = window.qa = {points: [], ranges: [], cameras: [], fits: [], inputFrames: 0, independentFrames: 0};
  function observe(api, method, capture) {
    const original = api[method];
    api[method] = function (...args) {
      const result = original.apply(this, args);
      capture(result, args);
      return result;
    };
  }
  function captureFits(fits, camera) {
    for (const fit of fits) {
      if (!fit.ok) continue;
      qa.fits.push({
        accepted: fit.accepted, depth: fit.depthSource, depthOffset: fit.depthOffset,
        unresolvedJunction: !!fit.unresolvedJunction, rmsPx: fit.rmsPx,
        samples: fit.samples.filter((s, i, a) => i === 0 || i === a.length - 1 ||
          s.t - a[i - 1].t >= .008 || i % 3 === 0).map(s => [s.t, ...RubberVideoGeometry.project(camera, s.p)])
      });
    }
  }
  observe(RubberVideoGeometry, 'fitPhysicalGroups', (result, [camera]) => captureFits(result, camera));
  const post = Worker.prototype.postMessage;
  Worker.prototype.postMessage = function (...args) {
    const request = args[0];
    if (request?.cal && Array.isArray(request.groups)) {
      this.addEventListener('message', e => captureFits(e.data, request.cal), {once: true});
    }
    return post.apply(this, args);
  };
  observe(RubberVideoShots, 'partition', ranges => {
    qa.ranges = ranges.map(r => ({from: r.start, to: r.end}));
  });
  observe(RubberVideoAutoCal, 'select', camera => {
    qa.cameras.push({ok: camera.ok, corners: camera.corners, reason: camera.reason, plane: !!camera.cal?.plane});
  });
  if (window.RubberVideoBallPath) {
    observe(RubberVideoBallPath, 'resolve', (_, [frames]) => {
      qa.inputFrames += frames.length;
      qa.independentFrames += frames.filter(frame => !frame.duplicate).length;
    });
  }
  observe(RubberVideoEvents, 'analyze', (result, [observations]) => {
    for (const p of observations) {
      qa.points.push({t: p.t, u: p.u, v: p.v, repeat: !!p.duplicateExposure, excluded: result.excluded.includes(p)});
    }
  });
})();
