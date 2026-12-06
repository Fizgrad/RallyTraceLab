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

  function peak(values, srcW, srcH, index = null) {
    const w = width/2, h = height/2;
    let best = index ?? 0;
    if(index===null) for (let i = 1; i < values.length; i++) if (values[i] > values[best]) best = i;
    const logit = values[best], confidence = 1/(1+Math.exp(-logit));
    if (!Number.isFinite(logit) || (index===null && confidence < threshold)) return null;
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

  const directions = Array.from({length:12}, (_, i) => [Math.cos(i*Math.PI/6), Math.sin(i*Math.PI/6)]);

  function radialContrast(frame, cx, cy, rx, ry) {
    function sample(x, y) {
      x=Math.max(0,Math.min(width-2,x)); y=Math.max(0,Math.min(height-2,y));
      const ix=Math.floor(x), iy=Math.floor(y), k=iy*width+ix, fx=x-ix, fy=y-iy;
      return (frame[k]*(1-fx)+frame[k+1]*fx)*(1-fy)+(frame[k+width]*(1-fx)+frame[k+width+1]*fx)*fy;
    }
    const centre=sample(cx,cy), surround=[];
    let inner=0;
    for(const [ux,uy] of directions) {
      const dx=rx*ux,dy=ry*uy;
      inner+=(centre+sample(cx+.45*dx,cy+.45*dy))/2;
      surround.push((sample(cx+1.55*dx,cy+1.55*dy)+sample(cx+2.12*dx,cy+2.12*dy))/2);
    }
    inner/=directions.length;
    surround.sort((a,b)=>a-b);
    // A stripe or sleeve can have a strong median contrast along only one side.
    // A disc stays brighter than its surroundings in most directions.
    return Math.max(.1,Math.min(1,(inner-surround[8]+10)/(Math.max(10,inner-surround[5])+10)));
  }

  // Detect bright moving discs at several image scales. A reflection can yield a
  // strong temporal heatmap peak but usually has weaker local contrast than the ball.
  function motionDiscs(current, previous, srcW, srcH) {
    const stride=width+1, length=stride*(height+1);
    const lum=new Int32Array(length), abs=new Int32Array(length), rise=new Int32Array(length);
    for(let y=0;y<height;y++) {
      let sum=0,delta=0,positive=0;
      for(let x=0;x<width;x++) {
        const i=y*width+x, j=(y+1)*stride+x+1, change=current[i]-previous[i];
        sum+=current[i];delta+=Math.abs(change);positive+=change;
        lum[j]=lum[j-stride]+sum;abs[j]=abs[j-stride]+delta;rise[j]=rise[j-stride]+positive;
      }
    }
    const score=new Float32Array(plane), radius=new Uint8Array(plane);
    const box=(a,top,bottom,left,right)=>a[bottom+right]-a[top+right]-a[bottom+left]+a[top+left];
    for(const r of [1,2,3,4,6,9,12]) {
      const outer=2*r+1, area=(2*r+1)**2, ring=(2*outer+1)**2-area;
      for(let y=outer;y<height-outer;y++) {
        const top=(y-r)*stride,bottom=(y+r+1)*stride,farTop=(y-outer)*stride,farBottom=(y+outer+1)*stride;
        for(let x=outer;x<width-outer;x++) {
          const i=y*width+x, left=x-r,right=x+r+1;
          if(current[i]<70) continue;
          const total=box(lum,top,bottom,left,right), inside=total/area;
          if(inside<80) continue;
          const outside=(box(lum,farTop,farBottom,x-outer,x+outer+1)-total)/ring, contrast=inside-outside;
          if(contrast<14) continue;
          const change=box(abs,top,bottom,left,right)/area, gain=box(rise,top,bottom,left,right)/area;
          const strength=contrast*Math.min(1,Math.max(.18,(inside-86)/120))*
            Math.min(1,(Math.min(75,change)+Math.max(0,Math.min(55,gain)))/85);
          if(strength>score[i]) {score[i]=strength;radius[i]=r;}
        }
      }
    }
    const maxima=[];
    for(let y=2;y<height-2;y++) for(let x=2;x<width-2;x++) {
      const i=y*width+x, s=score[i];
      if(s<17) continue;
      if(score[i-1]>s || score[i+1]>=s || score[i-width]>s || score[i+width]>=s) continue;
      maxima.push(i);
    }
    maxima.sort((a,b)=>score[b]-score[a]);
    const selected=[];
    for(const i of maxima) {
      const x=i%width, y=Math.floor(i/width), r=radius[i];
      if(selected.some(c=>Math.hypot(x-c.cx,y-c.cy)<Math.max(3,1.6*r,1.6*c.r))) continue;
      // Recenter at the light-weighted centroid inside the local contrast boundary.
      const cover=Math.ceil(r*1.7+1);
      let background=0,count=0;
      for(let dy=-cover;dy<=cover;dy++) for(let dx=-cover;dx<=cover;dx++) {
        if(Math.hypot(dx,dy)>=cover-.5 && x+dx>=0 && x+dx<width && y+dy>=0 && y+dy<height) {
          background+=current[(y+dy)*width+x+dx];count++;
        }
      }
      const floor=background/Math.max(1,count), centre=current[i];
      let sum=0,mx=0,my=0;
      for(let dy=-cover;dy<=cover;dy++) for(let dx=-cover;dx<=cover;dx++) {
        if(dx*dx+dy*dy>cover*cover || x+dx<0 || x+dx>=width || y+dy<0 || y+dy>=height) continue;
        const weight=Math.max(0,current[(y+dy)*width+x+dx]-floor-.26*Math.max(0,centre-floor));
        sum+=weight;mx+=dx*weight;my+=dy*weight;
      }
      const shift=sum ? Math.hypot(mx,my)/sum : 0;
      const cx=x+(sum && shift<=r ? mx/sum : 0), cy=y+(sum && shift<=r ? my/sum : 0);
      selected.push({cx,cy,r,score:score[i]});
      if(selected.length===12) break;
    }
    const aspect=Math.sqrt((srcW/width)/(srcH/height));
    return selected.map(c=>{
      const r=(c.r+.5)*1.3;
      return {x:(c.cx+.5)*srcW/width-.5,y:(c.cy+.5)*srcH/height-.5,
        appearance:c.score*radialContrast(current,c.cx,c.cy,r/aspect,r*aspect),
        radius:r*Math.sqrt(srcW/width*srcH/height)};
    });
  }

  function sameExposure(a,b) {
    let changed=0,total=0;
    for(let i=0;i<plane;i++) {
      const d=Math.abs(a[i]-b[i]);
      if(d>8 && ++changed>4) return false;
      total+=d;
    }
    return total<plane*.6;
  }

  function alternatives(values,srcW,srcH) {
    const w=width/2, h=height/2, peaks=[];
    for(let y=1;y<h-1;y++) for(let x=1;x<w-1;x++) {
      const i=y*w+x,s=values[i];
      if(s<-.85 || values[i-1]>=s || values[i+1]>s || values[i-w]>=s || values[i+w]>s) continue;
      peaks.push(i);
    }
    peaks.sort((a,b)=>values[b]-values[a]);
    const result=[];
    for(const i of peaks) {
      const p=peak(values,srcW,srcH,i);
      if(result.some(q=>Math.hypot(q.x-p.x,q.y-p.y)<srcW/100)) continue;
      result.push(p);if(result.length===6) break;
    }
    return result;
  }

  async function detect(frame, t, detailed=false) {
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
    const grayscale=resize(frame,width,height,false), last=stack.subarray(2*plane);
    let candidates=[];
    let preceding=null;
    if(detailed && count) {
      if(sameExposure(grayscale,last)) return {duplicate:true};
      candidates=motionDiscs(grayscale,last,frame.width,frame.height);
      if(count===1) preceding=motionDiscs(last,grayscale,frame.width,frame.height);
    }
    stack.copyWithin(0, plane);
    stack.set(grayscale,2*plane);
    count = Math.min(3,count+1);
    if (count < 3) return detailed ? {candidates,preceding,primary:null} : null;
    const input = new ort.Tensor('uint8', stack, [1,3,height,width]);
    let output;
    try {
      ({heatmap:output} = await ball.run({frames:input}));
      if (output.dims.join() !== '1,135,240') throw Error('Unexpected ball heatmap shape');
      const primary=peak(output.data, frame.width, frame.height);
      if(!detailed) return primary;
      return {primary,candidates:[...candidates,...alternatives(output.data,frame.width,frame.height)],preceding};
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
        value = await detect(data.frame,data.t,data.detailed);
      } else if (data.action === 'table') {
        value = await tableMask(data.frame,data.model);
      } else throw Error('Unknown model operation');
      self.postMessage({id:data.id, value}, data.action === 'table' ? [value.data.buffer] : []);
    } catch (error) {
      self.postMessage({id:data.id, error:error.message || String(error)});
    }
  };
})();
