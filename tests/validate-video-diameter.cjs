// Exercise both measurement paths on subpixel discs. No browser or decoding required.
// node tests/validate-video-diameter.cjs [path/to/another/dist/assets]
const path=require('node:path');

// Integrate the moving silhouette over pixel area and shutter time. The image
// contains a weak background gradient and independent quantisation noise.
function exposure({x,y,r,travel,angle,orange,seed,width=64,height=64}) {
  const data=new Uint8ClampedArray(width*height*4);
  const fg=orange?[230,148,46]:[222,228,225];
  const dx=Math.cos(angle)*travel,dy=Math.sin(angle)*travel,steps=travel?11:1;
  const samples=8;
  let state=seed;
  function noise() {state=(1664525*state+1013904223)>>>0;return (state/4294967296-.5)*4;}
  for(let j=0;j<height;j++) for(let i=0;i<width;i++){
    const px=i-x,py=j-y,d=Math.sqrt(px*px+py*py);
    let coverage=0;
    if(d<r-travel/2-1) coverage=1;
    else if(d<r+travel/2+1) {
      for(let t=0;t<steps;t++) {
        const u=(t+.5)/steps-.5,a=px-u*dx,b=py-u*dy;
        for(let row=0;row<samples;row++)for(let col=0;col<samples;col++) {
          const xx=a+(col+.5)/samples-.5,yy=b+(row+.5)/samples-.5;
          if(xx*xx+yy*yy<=r*r)coverage++;
        }
      }
      coverage/=steps*samples*samples;
    }
    const k=4*(j*width+i);
    for(let c=0;c<3;c++) {
      const bg=[26,73,113][c]+px*.3-py*.2;
      data[k+c]=bg+(fg[c]-bg)*coverage+noise();
    }
    data[k+3]=255;
  }
  return {width,height,data};
}

function cases(count) {
  return Array.from({length:count},(_,i)=>{
    const r=3.5+(i%5)*1.65,angle=(i*.74)%Math.PI;
    const travel=[0,1.5,2.6,1.8*r][Math.floor(i/5)%4];
    return {x:31+(i*.53)%1,y:31+(i*.47)%1,r,travel,angle,orange:i%2,seed:i+5,
      offset:[.1,.26,.41][Math.floor(i/20)%3]*r,radius:r*(.94+(i%4)*.04)};
  });
}

function summarize(values) {
  if(!values.length)return {n:0};
  const mean=a=>a.reduce((s,v)=>s+v,0)/a.length;
  const abs=values.map(Math.abs).sort((x,y)=>x-y);
  return {n:values.length,bias:mean(values),mae:mean(abs),p90:abs[Math.floor(abs.length*.9)]};
}
function measure(assets,images) {
  const detector=require(path.resolve(assets,'video-detection.js'));
  const fallback=require(path.resolve(assets,'video-ball-path.js'));
  const error=new Map(),position=[];
  let n=0,streaks=0,falseSizes=0,partialOnly=0,partialFalse=0;
  for(const [item,img] of images) {
    const cx=item.x+item.offset*Math.cos(item.angle+.4),cy=item.y+item.offset*Math.sin(item.angle+.4);
    const detected=detector.measureDiameter(img,cx,cy,item.radius);
    const partial=!detected.diameterPx && fallback.discSize(img,cx,cy,item.radius);
    if(item.travel>item.r) {
      streaks++;
      if(detected.diameterPx) falseSizes++;
      else if(partial) partialFalse++;
      continue;
    }
    n++;
    if(partial)partialOnly++;
    if(!detected.diameterPx)continue;
    error.set(item,detected.diameterPx-item.r*2);
    position.push(Math.hypot((detected.x??cx)-item.x,(detected.y??cy)-item.y));
  }
  const {n:measured,mae:mean,p90}=summarize(position);
  return {assets,error,summary:{n,diameterPx:summarize([...error.values()]),centrePx:{n:measured,mean,p90},
    partialOnly,streaks,falseSizes,partialFalse}};
}
if(require.main===module) {
  const images=cases(120).map(item=>[item,exposure(item)]);
  const runs=[path.resolve(__dirname,'../dist/assets'),...process.argv.slice(2)].map(dir=>measure(dir,images));
  const common=[...runs[0].error.keys()].filter(item=>runs.every(run=>run.error.has(item)));
  for(const {assets,summary,error} of runs) {
    if(runs.length>1)summary.matchedDiameterPx=summarize(common.map(item=>error.get(item)));
    console.log(assets,summary);
  }
}
module.exports={exposure};
