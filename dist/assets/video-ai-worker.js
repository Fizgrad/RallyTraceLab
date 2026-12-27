// BallNet takes three area-resized grayscale frames. TableNet takes one planar RGB frame.
(() => {
  'use strict';
  const width = 480, height = 270, threshold = .46;
  const tableWidth = 256, tableHeight = 144;
  const plane = width * height;
  const stack = new Uint8Array(3 * plane);
  let ball, table, count = 0, lastTime = null, lastDelta = null, lastWidth = 0, lastHeight = 0;

  let previousExposure=null,olderExposure=null;
  const exposures=[];

  function reset() {
    count = 0;
    exposures.length=0;
    lastTime = lastDelta = previousExposure = olderExposure = null;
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

  // At broadcast frame rates a fast white ball often forms a translucent streak.
  // Measure pixels that brighten in the middle exposure and clear again in the
  // following exposure. A stable background on both sides of the streak helps
  // distinguish it from a moving white sleeve, shoe or lettering.
  const pulseMask=new Uint8Array(plane), pulseQueue=new Int32Array(plane);
  const ringDirections=Array.from({length:20},(_,i)=>[Math.cos(i*Math.PI/10),Math.sin(i*Math.PI/10)]);
  function temporalPulses(before,mid,after,srcW,srcH) {
    for(let i=0;i<plane;i++) {
      const gain=mid[i]-Math.max(before[i],after[i]);
      pulseMask[i]=gain>11 && mid[i]>=53?gain:0;
    }
    const candidates=[];
    for(let i=0;i<plane;i++) {
      if(!pulseMask[i])continue;
      let size=1,mass=0,mx=0,my=0,xx=0,xy=0,yy=0,peak=0,backgroundChange=0,light=0;
      let minX=width,minY=height,maxX=0,maxY=0;
      pulseMask[i]=0;pulseQueue[0]=i;
      for(let j=0;j<size;j++) {
        const k=pulseQueue[j],x=k%width,y=Math.floor(k/width);
        const gain=mid[k]-Math.max(before[k],after[k]);
        peak=Math.max(peak,gain);mass+=gain;mx+=x*gain;my+=y*gain;
        xx+=x*x*gain;xy+=x*y*gain;yy+=y*y*gain;
        backgroundChange+=Math.abs(before[k]-after[k]);light+=mid[k];
        minX=Math.min(x,minX);maxX=Math.max(x,maxX);minY=Math.min(y,minY);maxY=Math.max(y,maxY);
        for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++) {
          const neighbor=k+dx+dy*width;
          if(x+dx>=0 && y+dy>=0 && x+dx<width && y+dy<height && pulseMask[neighbor]) {
            pulseMask[neighbor]=0;pulseQueue[size++]=neighbor;
          }
        }
      }
      const bw=maxX-minX+1,bh=maxY-minY+1;
      const extended=size>430 || Math.max(bw,bh)>29;
      if(size<3 || size>850 || peak<16 || !minX || !minY || maxX===width-1 || maxY===height-1 ||
         Math.max(bw,bh)>65 || Math.min(bw,bh)<2)continue;
      const x=mx/mass,y=my/mass,vx=xx/mass-x*x,vy=yy/mass-y*y,cov=xy/mass-x*y;
      const disc=Math.hypot(vx-vy,2*cov);
      const minor=Math.sqrt(1/12+(vx+vy-disc)/2),major=Math.sqrt(1/12+(vx+vy+disc)/2);
      if(major/minor>16 || minor<.42 || (extended && major<2.4*minor))continue;
      const r=Math.max(4.5,major*2.4,minor*4);
      let motion=0,outsideLight=0,active=0,count=0;
      for(const radius of [r+1,r*1.7,r*2.5])for(const [cos,sin] of ringDirections) {
        const u=Math.round(x+radius*cos),v=Math.round(y+radius*sin);
        if(u<0 || v<0 || u>=width || v>=height)continue;
        const k=v*width+u,delta=Math.abs(before[k]-after[k]);
        motion+=Math.min(70,delta);active+=Number(delta>15);outsideLight+=mid[k];count++;
      }
      const gain=mass/size,noise=backgroundChange/size,contrast=light/size-outsideLight/count;
      // A dim ball can cross a nearly uniform background without a strong
      // absolute peak. Pass these only as compact, isolated temporal evidence.
      // The path solver separately requires sustained motion across exposures.
      const weak=peak<24;
      if(weak && (size<6 || size>72 || major>2.4*minor || noise>gain*.20 ||
         motion/count>4 || active/count>.08 || contrast<12)) continue;
      const score=(gain*.55+peak*.20+Math.min(50,contrast)*.36)*Math.min(1,size/7)*Math.min(1,minor/.65)/
        (1+noise*.06+motion/count*.13+active/count*3);
      // Long exposure streaks are acceptable when the flanking frames show
      // the same background under the ball. A moving sleeve usually fails
      // this check even if its bright edge forms an elongated component.
      if(score<=6 || ((extended || major>10*minor) && (noise>gain*.40 || score<10)))continue;
      const pulse={x,y,score,radius:2*minor,ratio:major/minor,angle:.5*Math.atan2(2*cov,vx-vy),clean:noise<gain*.40};
      if(weak) pulse.weak=true;
      candidates.push({x:(x+.5)*srcW/width-.5,y:(y+.5)*srcH/height-.5,
        radius:pulse.radius*Math.sqrt(srcW*srcH/plane),pulse});
    }
    return candidates.sort((a,b)=>Number(!!a.pulse.weak)-Number(!!b.pulse.weak) ||
      b.pulse.score-a.pulse.score).slice(0,20);
  }

  // Isolate compact bright centres with evidence of motion across a longer
  // interval. Near a toss apex the ball can overlap itself in adjacent frames.
  // These weak features are used only to extend tracks with stronger evidence.
  function compactSpots(before,mid,after,srcW,srcH) {
    const list=[];
    for(let y=4;y<height-4;y++)for(let x=4;x<width-4;x++) {
      const i=y*width+x,peak=mid[i];
      if(peak<105 || Math.max(peak-before[i],peak-after[i])<13 || mid[i-1]>=peak || mid[i+1]>peak ||
         mid[i-width]>=peak || mid[i+width]>peak || mid[i-width-1]>peak || mid[i+width-1]>peak ||
         mid[i-width+1]>peak || mid[i+width+1]>peak)continue;
      const values=[mid[i-4],mid[i+4],mid[i-4*width],mid[i+4*width],mid[i+3*width+3],mid[i+3*width-3],mid[i-3*width+3],mid[i-3*width-3]].sort((a,b)=>a-b);
      if(peak-values[5]<33 || peak-values[6]<22)continue;
      const floor=values[4]+.25*(peak-values[4]);let mx=0,my=0,m=0,mxx=0,myy=0,mxy=0;
      for(let dy=-3;dy<=3;dy++)for(let dx=-3;dx<=3;dx++){
        const v=Math.max(0,mid[i+dy*width+dx]-floor);m+=v;mx+=v*dx;my+=v*dy;mxx+=v*dx*dx;myy+=v*dy*dy;mxy+=v*dx*dy;
      }
      mx/=m;my/=m;mxx=mxx/m-mx*mx;myy=myy/m-my*my;mxy=mxy/m-mx*my;
      if(Math.hypot(mx,my)>1.5)continue;
      const tr=mxx+myy,d=Math.hypot(mxx-myy,2*mxy),minor=Math.sqrt(1/12+(tr-d)/2),major=Math.sqrt(1/12+(tr+d)/2);
      if(minor<.36 || major/minor>2.4 || major>2)continue;
      const score=(peak-values[5])/(1+.5*(major/minor-1));
      list.push({x:(x+mx+.5)*srcW/width-.5,y:(y+my+.5)*srcH/height-.5,
        radius:2*minor*Math.sqrt(srcW*srcH/plane),spot:score});
    }
    return list.sort((a,b)=>b.spot-a.spot).slice(0,32);
  }

  function sameExposure(a,b,older) {
    let changed=0,strong=0,total=0;
    for(let i=0;i<plane;i++) {
      const d=Math.abs(a[i]-b[i]);
      if(d>8 && ++changed>4 && !older) return false;
      if(changed>plane*.004 || (d>28 && ++strong>4)) return false;
      total+=d;
    }
    if(changed<=4) return total<plane*.6;
    // A 25/30 Hz broadcast exported at 60 Hz may repeat a frame with fresh
    // codec noise. Require a sharp reduction in *both* change measures from
    // the previous distinct pair. A few dim moving pixels alone are not
    // evidence of recompression, particularly on a quiet background.
    if(!older || total>plane*.30) return false;
    // Two small local patches may be a dim ball departing and arriving.
    // Compression artefacts along distant edges are more widely dispersed.
    const patches=[];
    for(let i=0;i<plane && patches.length<3;i++) {
      if(Math.abs(a[i]-b[i])<=8) continue;
      const x=i%width,y=Math.floor(i/width);
      if(!patches.some(p=>Math.abs(x-p.x)<18 && Math.abs(y-p.y)<18)) patches.push({x,y});
    }
    if(patches.length<3) return false;
    let priorChanged=0,priorTotal=0;
    for(let i=0;i<plane;i++) {
      const d=Math.abs(b[i]-older[i]);
      if(d>8) priorChanged++;
      priorTotal+=d;
    }
    return priorChanged>changed*5 && priorTotal>total*4;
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
    let preceding=null,centered=false,delayed=null;
    if(detailed && count) {
      const older=count>=2 && delta<1/42 && t-previousExposure<.06 ? stack.subarray(plane,2*plane) : null;
      if(sameExposure(grayscale,last,older)) return {duplicate:true};
      candidates=motionDiscs(grayscale,last,frame.width,frame.height);
      if(count===1) preceding=motionDiscs(last,grayscale,frame.width,frame.height);
      if(count>=2 && t-previousExposure>=1/48 && previousExposure-olderExposure>=1/48) {
        // These belong to the preceding frame, whose before/after images now exist.
        centered=true;
        preceding=temporalPulses(stack.subarray(plane,2*plane),last,grayscale,frame.width,frame.height);
        if(exposures.length===6 && t-exposures[0].t<.5) {
          const left=exposures[0].image,middle=exposures[3],args=[left,middle.image,grayscale,frame.width,frame.height];
          const compact=temporalPulses(...args).filter(p=>
            p.pulse.clean && p.pulse.ratio<2.7 && p.pulse.radius<2.9 && p.pulse.score>8);
          for(const p of compact)p.pulse.wide=true;
          delayed={t:middle.t,candidates:[...compact,...compactSpots(...args)]};
        }
      }
    }
    if(detailed) {exposures.push({t,image:grayscale});if(exposures.length>6)exposures.shift();}
    olderExposure=previousExposure;previousExposure=t;
    stack.copyWithin(0, plane);
    stack.set(grayscale,2*plane);
    count = Math.min(3,count+1);
    if (count < 3) return detailed ? {candidates,preceding,primary:null} : null;
    const input = new ort.Tensor('uint8', stack, [1,3,height,width]);
    let output,middle;
    try {
      ({heatmap:output,middle} = await ball.run({frames:input}));
      if (output.dims.join() !== '1,135,240') throw Error('Unexpected ball heatmap shape');
      const primary=peak(output.data, frame.width, frame.height);
      if(!detailed) return primary;
      if(middle && centered) {
        const mid=peak(middle.data,frame.width,frame.height);
        if(mid) preceding.push({...mid,temporalCenter:true});
      }
      return {primary,candidates:[...candidates,...alternatives(output.data,frame.width,frame.height)],preceding,centered,delayed};
    } finally { input.dispose(); output?.dispose(); middle?.dispose(); }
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
