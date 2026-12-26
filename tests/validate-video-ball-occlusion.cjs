// node tests/validate-video-ball-occlusion.cjs [older/dist/assets]
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

function interrupted(fps,hidden,dx,mask=false) {
  const rows=[],truth=[];
  for(let i=0;i<16;i++){
    const t=(i+.04*Math.sin(i))/fps;
    const x=130+dx*t*fps,y=102+.055*(i-8)**2;
    const missing=i>=4 && i<4+hidden;
    const glint=i>=4 && i<6+hidden;
    const primary=glint ? {x:375+.3*Math.sin(i),y:148,confidence:.99} : {x,y,confidence:.92};
    const candidates=[primary];
    if(glint && !missing) candidates.push({x:x+.4,y:y-.2,confidence:.37});
    if(mask && missing) candidates.push({x,y,confidence:.95,neighbour:true});
    rows.push({t,primary,candidates,acceptBall:mask?p=>!p.neighbour:null});
    truth.push({t,missing,x,y});
  }
  return {rows,truth};
}

function classicFrames(i,dx=6,contrast=26,glint=false) {
  const width=320,height=180,data=new Uint8ClampedArray(width*height*4).fill(70);
  if(i!=null) for(let u=-2;u<=2;u++) for(let v=-2;v<=2;v++) {
    if(u*u+v*v>4)continue;
    const k=4*((80+v)*width+70+dx*i+u);
    data.fill(70+contrast,k,k+3);
    if(glint)data.fill(220,k+4*width*12,k+4*width*12+3);
  }
  return {width,height,data};
}

// Exercise the actual three-frame pixel analysis without depending on the
// output of a particular ONNX model. No heatmap ever selects the faint disc.
async function weakFrames(assets,active=true) {
  let reply;
  const self={postMessage:r=>{reply=r;}};
  class Tensor {
    constructor(type,data,dims) {Object.assign(this,{data,dims});}
    dispose(){}
  }
  const empty=new Float32Array(135*240).fill(-30);
  const ort={Tensor,env:{wasm:{}},InferenceSession:{async create(){return {
    async run(){return {heatmap:new Tensor('float32',empty,[1,135,240])};}
  };}}};
  vm.runInNewContext(fs.readFileSync(path.join(assets,'video-ai-worker.js'),'utf8'),
    {ort,self,importScripts(){},Math,Number,Uint8Array});
  await self.onmessage({data:{action:'load',ball:'ball',wasm:'wasm',mjs:'mjs'}});
  const rows=[],width=480,height=270;
  for(let i=0;i<14;i++) {
    const data=new Uint8ClampedArray(width*height*4).fill(70);
    const x=active ? 116+i*8 : 120+i%2;
    if(i!==6 && i!==7) {
      for(let dx=-2;dx<=2;dx++)for(let dy=-2;dy<=2;dy++) if(dx*dx+dy*dy<=4) {
        const k=4*((92+dy)*width+x+dx);
        data.fill(90,k,k+3);
      }
    }
    // Moving background detail makes each occluded exposure distinct.
    for(let j=0;j<10;j++)data.fill(38,4*(210*width+i*10+j),4*(210*width+i*10+j)+3);
    await self.onmessage({data:{action:'ball',frame:{width,height,data},t:i/30,detailed:true}});
    if(reply.error)throw Error(reply.error);
    const e=reply.value;
    if(e.preceding) {
      rows.at(-1).candidates.push(...e.preceding);
      rows.at(-1).centered=!!e.centered;
    }
    if(e.delayed)rows[i-3].candidates.push(...e.delayed.candidates);
    rows.push({t:i/30,primary:e.primary,candidates:[...e.candidates]});
  }
  return rows;
}

async function score(assets) {
  const {resolve}=require(path.join(assets,'video-ball-path.js'));
  const {detectBall}=require(path.join(assets,'video-detection.js'));
  const score={visible:0,hits:0,hidden:0,falseDetections:0,wrongTarget:0,
    classicHits:0,classicTotal:0,classicGlintHits:0,classicGlintWrong:0};
  for(const fps of [60,120])for(const hidden of [1,2,3,4])for(const dx of [4,7,-5]) {
    const {rows,truth}=interrupted(fps,hidden,dx);
    const selected=new Map(resolve(rows,480).map(p=>[p.t,p]));
    for(const p of truth) {
      const q=selected.get(p.t);
      if(p.missing) {score.hidden++;if(q)score.falseDetections++;}
      else {
        score.visible++;
        if(q && Math.hypot(q.x-p.x,q.y-p.y)<1)score.hits++;
        else if(q)score.wrongTarget++;
      }
    }
  }
  for(const gap of [1,2,3])for(const dx of [5,8])for(const contrast of [24,28,32]) {
    const history=[0,1,2].map(i=>({t:i/60,x:70+dx*i,y:80}));
    const i=3+gap,frame=classicFrames(i,dx,contrast);
    const p=detectBall(frame,classicFrames(null),{history,t:i/60});
    score.classicTotal++;
    if(p && Math.hypot(p.x-70-dx*i,p.y-80)<1)score.classicHits++;
    const glint=detectBall(classicFrames(i,dx,contrast,true),classicFrames(null),{history,t:i/60});
    if(glint && Math.hypot(glint.x-70-dx*i,glint.y-80)<1)score.classicGlintHits++;
    else if(glint)score.classicGlintWrong++;
  }
  const faint=resolve(await weakFrames(assets),480);
  // The first and last exposure have no two-sided temporal measurement.
  score.faintVisible=10;
  score.faintHits=faint.filter(p=>Math.hypot(p.x-116-8*Math.round(p.t*30),p.y-92)<1).length;
  score.faintFalse=faint.length-score.faintHits;
  score.jitterFalse=resolve(await weakFrames(assets,false),480).length;
  return score;
}
if(require.main===module) (async()=>{
  for(const dir of [path.resolve(__dirname,'../dist/assets'),...process.argv.slice(2)])
    console.log(dir,await score(path.resolve(dir)));
})();
module.exports={interrupted,classicFrames,weakFrames};
