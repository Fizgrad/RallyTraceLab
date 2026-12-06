/* Absolute video time in seconds. World positions are metres above the tabletop. */
(() => {
  'use strict';
  const axes={perspective:[28,20],side:[0,0],top:[0,90]};
  const flightColor='#7ce7e6',estimateColor='#ff94b5',opticalColor='#cd9dff',contactColor='#ffc78d';
  const clamp=(x,lo,hi)=>Math.min(hi,Math.max(lo,x));
  const validPosition=p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite);
  const validPoint=s=>Number.isFinite(s?.t)&&validPosition(s.p);

  // A row spans a single uninterrupted flight. Times are absolute video PTS.
  // Interpolate only within its endpoints, even when another row follows closely.
  function positionAt(segments,t) {
    const points=segments.find(s=>s.length>=2&&t>=s[0].t&&t<=s.at(-1).t);
    if(!points)return null;
    let left=0,right=points.length-1;
    while(right-left>1) {
      const mid=(left+right)>>1;
      if(points[mid].t<=t)left=mid;else right=mid;
    }
    const a=points[left],b=points[right],u=(t-a.t)/(b.t-a.t);
    return a.p.map((n,i)=>n+(b.p[i]-n)*u);
  }

  function create(canvas,onViewChange) {
    const table=window.RubberRallyScene.tableLayer,physics=window.RubberPhysics;
    // Reserve a stable working volume when only isolated apparent-size estimates exist.
    const end=physics.TABLE.halfLength+.4;
    const singlePointBounds=[[-end,0,.4],[end,0,.4],[0,0,1.3]];
    let view='perspective',yaw=axes.perspective[0],pitch=axes.perspective[1],zoom=1;
    let segments=[],estimates=[],bounces=[],optical=[],positions=singlePointBounds;
    let time=0,sizePoint=null,base=null,dirty=true;
    const layer=document.createElement('canvas');

    function drawContacts(c,ctx,uiScale) {
      bounces.forEach((mark,i)=>{
        const p=[mark.p[0],mark.p[1],.002];
        if(c.hiddenBelowTop(p))return;
        table.ring(c,ctx,mark,.042,contactColor);
        const [x,y]=c.project(p);
        // Indexed labels also keep contacts legible in an edge-on view.
        ctx.save();ctx.translate(x,y);ctx.scale(uiScale,uiScale);
        ctx.fillStyle='#192e2b';ctx.strokeStyle=contactColor;
        ctx.lineWidth=1.2;ctx.beginPath();ctx.arc(10,-10,8,0,2*Math.PI);ctx.fill();ctx.stroke();
        ctx.font='600 11px system-ui,sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';
        ctx.fillStyle=contactColor;ctx.fillText(String(i+1),10,-10);ctx.restore();
      });
    }
    function draw() {
      const rect=canvas.getBoundingClientRect();
      if(rect.width<1||rect.height<1)return;
      const dpr=Math.min(2,window.devicePixelRatio||1);
      const w=Math.max(1,Math.round(rect.width*dpr)),h=Math.max(1,Math.round(rect.height*dpr));
      if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;dirty=true;}
      if(dirty) {
        base=table.prepare(canvas,positions,view,{yaw,pitch,zoom},layer);
        const ctx=layer.getContext('2d');
        ctx.save();ctx.lineCap='round';
        for(const segment of estimates)table.trace(base.c,ctx,segment.map(s=>s.p),estimateColor,2.5,[8,6]);
        for(const segment of segments)table.trace(base.c,ctx,segment.map(s=>s.p),flightColor,2.8);
        // Diameter observations have independent depths. Leave the space between
        // them empty, even where there are several consecutive observations.
        ctx.fillStyle='rgba(205,157,255,.8)';
        for(const sample of optical) {
          if(base.c.hiddenBelowTop(sample.p)) continue;
          const [u,v,depth]=base.c.project(sample.p);
          if(!base.c.ortho && base.c.distance+depth<=base.c.distance*.12) continue;
          ctx.beginPath();ctx.arc(u,v,2*dpr/base.k,0,2*Math.PI);ctx.fill();
        }
        drawContacts(base.c,ctx,Math.max(1,dpr/base.k));ctx.restore();
        dirty=false;
      }
      const c=base.c,ctx=table.startFrame(canvas,base);
      const fitted=positionAt(segments,time);
      const estimated=fitted?null:positionAt(estimates,time);
      const ball=fitted||estimated||sizePoint;
      if(ball&&!c.hiddenBelowTop(ball)) {
        const [x,y,depth]=c.project(ball);
        if(c.ortho||c.distance+depth>c.distance*.12) {
          const radius=Math.max((fitted?2.6:3.4)*dpr/base.k,physics.R*c.s*(c.ortho?1:c.distance/(c.distance+depth)));
          ctx.fillStyle=fitted?'#ffffef':estimated?'#572d42':opticalColor;
          ctx.strokeStyle=fitted?'#367577':estimated?estimateColor:'#543277';
          ctx.lineWidth=estimated?2:1.2;
          ctx.beginPath();ctx.arc(x,y,radius,0,2*Math.PI);ctx.fill();ctx.stroke();
        }
      }
      const mark=bounces.find(b=>Math.abs(b.t-time)<.045);
      if(mark)table.ring(c,ctx,mark,.065,contactColor);
      ctx.restore();
    }
    function validSegments(rows) {
      return (Array.isArray(rows)?rows:[]).filter(row=>Array.isArray(row)&&row.length>=2&&
        row.every((s,i)=>validPoint(s)&&(i===0||s.t>row[i-1].t)));
    }
    function setData(data={}) {
      segments=validSegments(data.segments);
      estimates=validSegments(data.estimatedSegments);
      bounces=(data.bounces||[]).filter(validPoint).slice().sort((a,b)=>a.t-b.t);
      const paths=segments.concat(estimates);
      positions=(paths.length?paths.flatMap(row=>row.map(s=>s.p)):singlePointBounds).concat(bounces.map(s=>s.p));
      optical=(data.optical||[]).filter(validPoint);
      sizePoint=null;
      dirty=true;draw();
    }
    function setView(next) {
      if(!Object.hasOwn(axes,next))return;
      view=next;[yaw,pitch]=axes[next];zoom=1;
      dirty=true;onViewChange?.(view);draw();
    }
    function rotate(dx,dy) {
      const previous=view;view='perspective';
      yaw=(yaw+dx+360)%360;pitch=clamp(pitch+dy,-80,89);
      if(previous!==view)onViewChange?.(view);
      dirty=true;draw();
    }
    function scaleZoom(factor) {zoom=clamp(zoom*factor,.55,3);dirty=true;draw();}
    const resetView=()=>setView('perspective');
    window.RubberScene.bindOrbitInput(canvas,(dx,dy)=>rotate(-dx*.40,dy*.34),scaleZoom);
    canvas.addEventListener('keydown',event=>{
      if(event.ctrlKey||event.metaKey||event.altKey)return;
      switch(event.key) {
        case 'ArrowLeft': rotate(6,0);break;
        case 'ArrowRight': rotate(-6,0);break;
        case 'ArrowUp': rotate(0,5);break;
        case 'ArrowDown': rotate(0,-5);break;
        case '+': case '=': scaleZoom(1.12);break;
        case '-': scaleZoom(1/1.12);break;
        case 'Home': resetView();break;
        default:return;
      }
      event.preventDefault();
    });
    new ResizeObserver(draw).observe(canvas);draw();
    function setTime(t,sizePosition=null) {
      if(!Number.isFinite(t))return;
      time=t;sizePoint=validPosition(sizePosition)?sizePosition:null;draw();
    }
    return {setData,setTime,setView,resetView,draw};
  }
  if(typeof window!=='undefined')window.RubberVideoReplay={create};
  if(typeof module!=='undefined'&&module.exports)module.exports={positionAt};
})();
