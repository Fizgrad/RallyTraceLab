(() => {
  'use strict';
  const P=typeof window!=='undefined'?window.RubberPhysics:require('./physics.js'), {TABLE:T,R}=P;
  const {plus,minus,scale,unit,cross,dot,clamp,lerp,rad}=P.vec;
  const TAU=Math.PI*2;
  const tr=value=>globalThis.RubberI18n?.t(value)??value;
  const ink='#122522', lime='#d5ff68', incomingColor='#ffad80';
  function path(ctx,pts,close=false) {
    ctx.beginPath();
    pts.forEach((p,i)=>i ? ctx.lineTo(p[0],p[1]) : ctx.moveTo(p[0],p[1]));
    if(close) ctx.closePath();
  }
  function line(ctx,pts,color,width=1,dash=[]) {
    path(ctx,pts); ctx.strokeStyle=color; ctx.lineWidth=width; ctx.setLineDash(dash); ctx.stroke(); ctx.setLineDash([]);
  }
  function polygon(ctx,pts,color,edge) {
    path(ctx,pts,true); ctx.fillStyle=color; ctx.fill();
    if(edge) {ctx.strokeStyle=edge; ctx.lineWidth=0.65; ctx.stroke();}
  }
  function disc(ctx,x,y,r,color) {
    ctx.beginPath(); ctx.arc(x,y,Math.max(0.1,r),0,TAU); ctx.fillStyle=color; ctx.fill();
  }
  function gradient(ctx,from,to,a,b) {
    const g=ctx.createLinearGradient(...from,...to); g.addColorStop(0,a); g.addColorStop(1,b); return g;
  }
  // Clip a convex polygon to a half-space, in world or screen coordinates.
  function clipPolygon(points,insideDistance) {
    const result=[];
    if(points.length===0) return result;
    let prev=points.at(-1),dp=insideDistance(prev);
    for(const p of points) {
      const d=insideDistance(p);
      if((d<0)!==(dp<0)) result.push(p.map((x,i)=>lerp(prev[i],x,dp/(dp-d))));
      if(d>=0) result.push(p);
      prev=p;dp=d;
    }
    return result;
  }
  function boxMesh(center,u,v,w,colors) {
    const pts=[];
    for(const z of [-1,1]) for(const y of [-1,1]) for(const x of [-1,1])
      pts.push(plus(center,plus(scale(u,x),plus(scale(v,y),scale(w,z)))));
    return [[0,1,3,2],[0,1,5,4],[2,3,7,6],[0,2,6,4],[1,3,7,5],[4,5,7,6]].map((ids,i)=>({points:ids.map(j=>pts[j]),color:colors[i]}));
  }
  const steel=['#132221','#293c3b','#182b2b','#35504e','#253b39','#506462'];
  const darkSteel=['#101f1f','#233632','#172927','#2a423d','#223832','#40554e'];
  function frameMeshes() {
    const mesh=[];
    function box(x,y,z,l,d,h,colors=steel) {mesh.push(...boxMesh([x,y,z],[l/2,0,0],[0,d/2,0],[0,0,h/2],colors));}
    function beam(a,b,size) {
      const axis=minus(b,a), e=unit(axis);
      const side=unit(cross(e,Math.abs(e[2])>0.95 ? [1,0,0] : [0,0,1]));
      mesh.push(...boxMesh(scale(plus(a,b),0.5),scale(axis,0.5),scale(side,size/2),scale(cross(e,side),size/2),steel));
    }
    for(const end of [-1,1]) for(const side of [-1,1]) {
      const x=end*1.09, y=side*0.58;
      box(x,y,-0.377,0.055,0.055,0.66);
      box(x,y,-0.716,0.077,0.078,0.045,darkSteel);
      box(x,y,-0.749,0.091,0.086,0.023,darkSteel);
      box(x,y,-0.086,0.115,0.073,0.074,darkSteel);
      beam([x,y,-0.50],[end*0.56,y,-0.085],0.028);
    }
    for(const end of [-1,1]) {
      box(end*1.09,0,-0.60,0.034,1.19,0.037);
      box(end*1.20,0,-0.063,0.048,1.42,0.085,darkSteel);
    }
    for(const side of [-1,1]) {
      box(0,side*0.60,-0.24,2.20,0.037,0.047,darkSteel);
      box(0,side*0.737,-0.061,2.69,0.038,0.077,steel);
    }
    return mesh;
  }
  const FRAME=frameMeshes();
  function paddleOrigin(hit,time) {
    return P.clearRacketTable(P.racketPose(hit,time),Math.abs(time)).origin;
  }
  // A round printed dot only needs its outward normal. Each segment rotates
  // the previous normal around the current world-space angular velocity.
  function rotateMark(mark,omega,dt) {
    const speed=Math.hypot(...omega);
    if(!speed || !dt) return mark;
    const axis=scale(omega,1/speed), angle=speed*dt, c=Math.cos(angle);
    return plus(plus(scale(mark,c),scale(cross(axis,mark),Math.sin(angle))),scale(axis,dot(axis,mark)*(1-c)));
  }
  function spinPhases(sim) {
    const phases=[];
    for(const states of [sim.incoming,sim.points]) for(const {t,w} of states) {
      const last=phases.at(-1);
      if(last && w.every((x,i)=>x===last.w[i])) continue;
      // The absolute printed orientation is free at the first incoming frame.
      // Consecutive samples at the same impact time share a mark as w jumps.
      const mark=last?rotateMark(last.mark,last.w,t-last.t):unit([-.46,-.67,.59]);
      phases.push({t,w,mark});
    }
    return phases;
  }
  // Both laboratories use the same pointer geometry. Each camera owns its
  // angular limits and redraw schedule.
  function bindOrbitInput(canvas,rotate,scaleZoom) {
    const pointers=new Map();
    canvas.addEventListener('pointerdown',e=>{
      if(e.button!==0 || pointers.size>=2) return;
      canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId,[e.clientX,e.clientY]);
    });
    const release=e=>pointers.delete(e.pointerId);
    for(const event of ['pointerup','pointercancel','lostpointercapture']) canvas.addEventListener(event,release);
    canvas.addEventListener('pointermove',e=>{
      const previous=pointers.get(e.pointerId);
      if(!previous) return;
      const current=[e.clientX,e.clientY];
      if(pointers.size===2) {
        const other=Array.from(pointers).find(([id])=>id!==e.pointerId)[1];
        const distance=p=>Math.hypot(p[0]-other[0],p[1]-other[1]);
        if(distance(previous)>3 && distance(current)>3) scaleZoom(distance(current)/distance(previous));
      } else {
        const dx=current[0]-previous[0],dy=current[1]-previous[1];
        if(Math.abs(dx)+Math.abs(dy)<1) return;
        rotate(dx,dy);
      }
      pointers.set(e.pointerId,current);
    });
    canvas.addEventListener('wheel',e=>{
      e.preventDefault();
      const dy=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?canvas.clientHeight:1);
      scaleZoom(Math.exp(-dy*.0012));
    },{passive:false});
  }
  class Court {
    constructor(canvas,onOrbit) {
      this.canvas=canvas; this.ctx=canvas.getContext('2d'); this.buffer=document.createElement('canvas');
      this.view='perspective'; this.yaw=rad(28); this.pitch=rad(20); this.zoom=1; this.time=0;
      this.showIncoming=true; this.showBounce=true; this.onOrbit=onOrbit;
      this.size=new ResizeObserver(()=>{this.resize();}); this.size.observe(canvas);
      this.bindOrbit();
    }
    resize() {
      const rect=this.canvas.getBoundingClientRect();
      if(rect.width<1 || rect.height<1) return;
      this.width=rect.width; this.height=rect.height; this.dpr=Math.min(window.devicePixelRatio||1,2);
      this.canvas.width=Math.round(this.width*this.dpr); this.canvas.height=Math.round(this.height*this.dpr);
      this.buffer.width=this.canvas.width; this.buffer.height=this.canvas.height;
      this.drawBase();
    }
    setSimulation(config,sim,time) {
      if(sim!==this.sim) this.spinPhases=spinPhases(sim);
      this.config=config; this.sim=sim; this.time=time; this.drawBase();
    }
    ballMarkAt(time) {
      const phase=this.spinPhases.findLast(p=>p.t<=time)||this.spinPhases[0];
      return rotateMark(phase.mark,phase.w,time-phase.t);
    }
    setView(v) {
      this.view=v; this.zoom=1;
      const angles={perspective:[28,20],side:[0,0],top:[0,90]};
      [this.yaw,this.pitch]=angles[v].map(rad); this.drawBase();
    }
    bindOrbit() {
      bindOrbitInput(this.canvas,(dx,dy)=>{
        this.yaw-=dx*.007;this.pitch=clamp(this.pitch+dy*.006,rad(4),rad(85));
        if(this.view!=='perspective') {this.view='perspective';this.onOrbit?.();}
        this.drawBase();
      },factor=>{
        this.zoom=clamp(this.zoom*factor,.55,2.4);
        this.drawBase();
      });
    }
    startTime() { return this.sim.incoming[0].t; }
    endTime(sim=this.sim) {
      return this.showBounce ? sim.duration : (sim.events[0]?.t ?? sim.duration);
    }
    setReference(sim) {
      this.reference=sim?.hit.hit?sim:null;
      this.drawBase();
    }
    setCamera() {
      const w=this.width,h=this.height, isSide=this.view==='side',isTop=this.view==='top';
      const sy=Math.sin(this.yaw),cy=Math.cos(this.yaw),sp=Math.sin(this.pitch),cp=Math.cos(this.pitch);
      this.right=[cy,-sy,0]; this.down=[-sy*sp,-cy*sp,-cp]; this.forward=[sy*cp,cy*cp,-sp];
      const bounds=[[-T.halfLength,-T.halfWidth,-T.height],[T.halfLength,T.halfWidth,0.42]];
      const include=p=>p.forEach((v,i)=>{bounds[0][i]=Math.min(bounds[0][i],v);bounds[1][i]=Math.max(bounds[1][i],v);});
      const flight=this.sim.points.filter(p=>p.t<=this.endTime()+1e-8).map(p=>p.p);
      const all=flight.concat(this.sim.incoming.map(s=>s.p));
      if(this.showIncoming) for(const path of this.sim.incomingBounce?.alternatives||[]) for(const s of path) include(s.p);
      if(this.reference) {
        const end=this.endTime(this.reference);
        for(const s of this.reference.points) {if(s.t>end+1e-8) break;all.push(s.p);}
      }
      const [contactX,contactY]=this.sim.hit.before.p;
      all.push([contactX,contactY,0]);
      // Include both ends of the stroke. Hiding an overlay leaves the animated
      // objects in frame, including the ball on its way to the racket.
      for(const t of [this.startTime(),0,this.endTime()]) {
        const {origin,normal,right,up}=P.clearRacketTable(P.racketPose(this.sim.hit,t),Math.abs(t));
        all.push(plus(origin,scale(up,.091)),minus(origin,scale(up,.20)),
          plus(origin,scale(right,.077)),minus(origin,scale(right,.077)),plus(origin,scale(normal,.18)));
      }
      all.forEach(include);
      this.target=bounds[0].map((v,i)=>(v+bounds[1][i])/2);
      const extent=bounds[1].map((v,i)=>v-bounds[0][i]);
      this.distance=Math.max(5.5,Math.hypot(...extent)*1.55);
      this.ortho=isSide||isTop;
      this.s=1; this.cx=0; this.cy=0;
      for(const x of [-T.halfLength,T.halfLength]) for(const y of [-T.halfWidth,T.halfWidth]) for(const z of [-T.height,0]) all.push([x,y,z]);
      const projected=all.map(p=>this.project(p));
      const xs=projected.map(p=>p[0]), ys=projected.map(p=>p[1]);
      const l=Math.min(...xs),r=Math.max(...xs),t=Math.min(...ys),b=Math.max(...ys);
      const padX=w<460 ? 0.09 : 0.105;
      this.s=Math.min(w*(1-2*padX)/Math.max(r-l,0.5),h*(isTop?0.69:0.78)/Math.max(b-t,0.5))*this.zoom;
      this.cx=w/2-(r+l)/2*this.s; this.cy=h*0.53-(b+t)/2*this.s;
      this.setTableMasks();
    }
    setTableMasks() {
      // Visible faces of the tabletop slab can occlude the moving racket.
      const near=[-T.halfLength,-T.halfWidth,-.035],far=[T.halfLength,T.halfWidth,0];
      const eye=minus(this.target,scale(this.forward,this.distance));
      this.tableMasks=[];
      for(let axis=0;axis<3;axis++) for(const sign of [-1,1]) {
        const plane=sign===1?far[axis]:near[axis];
        const towardEye=this.ortho?-this.forward[axis]:eye[axis]-plane;
        if(sign*towardEye<=1e-6) continue;
        const u=(axis+1)%3,v=(axis+2)%3;
        const quad=[[near[u],near[v]],[far[u],near[v]],[far[u],far[v]],[near[u],far[v]]].map(([a,b])=>{
          const vertex=[0,0,0];vertex[axis]=plane;vertex[u]=a;vertex[v]=b;return this.project(vertex);
        });
        const winding=Math.sign((quad[1][0]-quad[0][0])*(quad[2][1]-quad[0][1])-(quad[1][1]-quad[0][1])*(quad[2][0]-quad[0][0]));
        this.tableMasks.push({axis,sign,plane,quad,winding});
      }
    }
    project(p) {
      const q=minus(p,this.target), d=dot(q,this.forward);
      const k=this.ortho ? 1 : this.distance/Math.max(this.distance*0.12,this.distance+d);
      return [this.cx+this.s*dot(q,this.right)*k,this.cy+this.s*dot(q,this.down)*k,d];
    }
    drawBase() {
      if(!this.sim||!this.width) return;
      this.setCamera();
      const ctx=this.buffer.getContext('2d'), w=this.width,h=this.height, pr=p=>this.project(p);
      ctx.setTransform(this.dpr,0,0,this.dpr,0,0); ctx.clearRect(0,0,w,h); ctx.lineJoin='round';ctx.lineCap='round';
      const bg=ctx.createRadialGradient(w*0.48,h*0.26,0,w*0.47,h*0.58,Math.max(w*0.72,h));
      bg.addColorStop(0,'#273e3a'); bg.addColorStop(0.48,'#1a302e'); bg.addColorStop(1,'#101f20');
      ctx.fillStyle=bg; ctx.fillRect(0,0,w,h);
      this.drawGrid(ctx);
      if(this.view==='perspective' && this.width>=480) {
        const y=-T.halfWidth-0.20,z=-T.height+.003, a=pr([-T.halfLength,y,z]),b=pr([T.halfLength,y,z]);
        line(ctx,[a,b],'rgba(171,195,171,.31)',.7);
        for(const x of [-T.halfLength,T.halfLength]) line(ctx,[pr([x,y-.035,z]),pr([x,y+.035,z])],'#627c70',.85);
        const at=pr([0,y-.06,z]);ctx.save();ctx.translate(at[0],at[1]);ctx.rotate(Math.atan2(b[1]-a[1],b[0]-a[0]));
        ctx.font='10px ui-monospace,monospace';ctx.textAlign='center';ctx.fillStyle='#93a99a';ctx.fillText('2.74 m',0,9);ctx.restore();
      }
      // Contact shadows projected onto the floor under the table.
      for(let i=0;i<13;i++) {
        const f=1-i*0.028;
        const pts=Array.from({length:64},(_,j)=>pr([Math.cos(TAU*j/64)*1.58*f,Math.sin(TAU*j/64)*0.86*f,-T.height+0.002]));
        polygon(ctx,pts,'rgba(4,14,15,0.037)');
      }
      this.drawTableAssembly(ctx);
      if(this.showIncoming && this.sim.status!=='invalidPlacement') {
        for(const path of this.sim.incomingBounce?.alternatives||[]) this.drawTrack(ctx,path,'alternative');
        this.drawTrack(ctx,this.sim.incoming,'in');
      }
      if(this.sim.hit.hit) this.drawTrack(ctx,this.sim.points,'out');
      else if(this.showIncoming && this.sim.status==='miss') this.drawTrack(ctx,this.sim.points,'miss');
      if(this.reference) {
        this.drawTrack(ctx,this.reference.points,'reference');
        const e=this.reference.landing;
        if(e && e.t<=this.endTime(this.reference)+1e-8 && !this.hiddenBelowTop(e.p)) {
          const [x,y]=this.project(e.p), r=6;
          line(ctx,[[x,y-r],[x+r,y],[x,y+r],[x-r,y],[x,y-r]],'#97e9ed',1.6);
        }
      }
      this.drawMarkers(ctx);
      this.drawAxis(ctx); this.drawTime(this.time);
    }
    drawTableAssembly(ctx) {
      const pr=p=>this.project(p);
      const meshes=FRAME.map(f=>({pts:f.points.map(pr),color:f.color}));
      meshes.sort((a,b)=>b.pts.reduce((v,p)=>v+p[2],0)-a.pts.reduce((v,p)=>v+p[2],0));
      meshes.forEach(f=>polygon(ctx,f.pts,f.color));
      this.drawTable(ctx); this.drawNet(ctx);
    }
    drawGrid(ctx) {
      if(this.view==='side') {
        const y=this.project([0,0,-T.height])[1];
        line(ctx,[[0,y],[this.width,y]],'#334947',0.8); return;
      }
      const p=(x,y)=>this.project([x,y,-T.height-0.006]);
      const span=Math.max(5,this.distance*0.78),step=this.distance>14?1:0.35;
      const count=Math.ceil(span/step);
      for(let i=-count;i<=count;i++) {
        const pos=i*step, fade=1-Math.abs(i)/(count+1),a=(i%4===0?0.15:0.085)*fade;
        const c='rgba(154,187,172,'+a+')';
        line(ctx,[p(-span,pos),p(span,pos)],c,0.75);
        line(ctx,[p(pos,-span),p(pos,span)],c,0.75);
      }
    }
    drawTable(ctx) {
      const pr=p=>this.project(p), l=T.halfLength,w=T.halfWidth;
      const pts=[[-l,-w,0],[l,-w,0],[l,w,0],[-l,w,0]];
      const sides=[];
      for(let i=0;i<4;i++) {
        const a=pts[i],b=pts[(i+1)%4], poly=[a,b,[b[0],b[1],-0.035],[a[0],a[1],-0.035]].map(pr);
        sides.push({poly,depth:poly[0][2]+poly[1][2]});
      }
      sides.sort((a,b)=>b.depth-a.depth).forEach(s=>polygon(ctx,s.poly,'#234943','#152e2b'));
      const near=pr([-l,-w,0]), far=pr([l,w,0]);
      for(const side of [-1,1]) {
        const x=side*l;
        const quad=[[0,-w,0],[x,-w,0],[x,w,0],[0,w,0]].map(pr);
        polygon(ctx,quad,gradient(ctx,near.slice(0,2),far.slice(0,2),side<0?'#19756b':'#1b7168',side<0?'#286e65':'#296c63'));
      }
      const z=0.001;
      const stripe=(x0,y0,x1,y1,col)=>polygon(ctx,[[x0,y0,z],[x1,y0,z],[x1,y1,z],[x0,y1,z]].map(pr),col);
      stripe(-l,-w,l,-w+0.018,'#d3e6dc'); stripe(-l,w-0.018,l,w,'#c6ded4');
      stripe(-l,-w,-l+0.02,w,'#dae9de'); stripe(l-0.02,-w,l,w,'#d5e5db');
      stripe(-l,-0.0028,l,0.0028,'#c4dcd1'); stripe(-0.002,-w,0.002,w,'#1a524d');
      // Mesh and tape cast a narrow shadow across the far half of the table.
      const dx=0.077,dy=0.036;
      polygon(ctx,[pr([0,-w,0.002]),pr([dx,-w+dy,0.002]),pr([dx,w,0.002]),pr([0,w,0.002])],'rgba(9,47,44,.12)');
      for(let j=0;j<=52;j++) {
        const y=-w+j*(2*w-dy)/52;
        line(ctx,[pr([0,y,0.002]),pr([dx,y+dy,0.002])],'rgba(9,43,40,.16)',.6);
      }
      // Small silkscreen on the front apron.
      if(this.view!=='top' && Math.cos(this.yaw)>0.35) {
        const p=pr([-0.96,-w,-0.062]), dir=pr([-0.8,-w,-0.062]), size=clamp(this.s*0.031,4,10);
        ctx.save();ctx.translate(p[0],p[1]);ctx.rotate(Math.atan2(dir[1]-p[1],dir[0]-p[0]));
        ctx.fillStyle='#b9c9bc';ctx.font='700 '+size+'px "Noto Sans CJK SC","Microsoft YaHei",sans-serif';ctx.fillText(tr('拍迹实验室'),0,0);ctx.restore();
      }
    }
    drawNet(ctx) {
      const p=(y,z)=>this.project([0,y,z]), n=T.netHalf, h=T.net;
      polygon(ctx,[p(-n,0.004),p(n,0.004),p(n,h),p(-n,h)],'rgba(12,31,30,0.61)');
      for(let i=0;i<=72;i++){const y=-n+2*n*i/72;line(ctx,[p(y,0.005),p(y,h)],'rgba(197,218,201,0.48)',0.58);}
      for(let i=0;i<=6;i++){const z=h*i/6;line(ctx,[p(-n,z),p(n,z)],'rgba(187,210,192,0.52)',0.64);}
      polygon(ctx,[p(-n,h-0.011),p(n,h-0.011),p(n,h),p(-n,h)],'#dae3d4');
      for(const y of [-n,n]) {
        const a=p(y,-0.045),b=p(y,h+0.006);
        line(ctx,[a,b],'#142b29',Math.max(2.4,this.s*0.019));
        line(ctx,[[a[0]-0.8,a[1]],[b[0]-0.8,b[1]]],'#8da59b',1.1);
        line(ctx,[p(y,-0.042),p(Math.sign(y)*(T.halfWidth-0.015),-0.042)],'#2a423d',3.8);
      }
    }
    hiddenBelowTop(p) {
      if(p[2]>=0 || this.view==='side' || this.pitch<0.01) return false;
      const eye=minus(this.target,scale(this.forward,this.distance));
      const dir=this.ortho ? scale(this.forward,-1) : minus(eye,p);
      if(dir[2]<=0) return false;
      const f=-p[2]/dir[2];
      return Math.abs(p[0]+dir[0]*f)<T.halfLength && Math.abs(p[1]+dir[1]*f)<T.halfWidth;
    }
    drawTrack(ctx,states,mode) {
      const isIn=mode==='in'||mode==='alternative',isReference=mode==='reference',color=isIn?incomingColor:lime;
      const sim=isReference?this.reference:this.sim;
      const end=isIn?0:this.endTime(sim), first=(isIn?sim.incomingBounce:sim.events[0])?.t ?? end;
      const groups=[]; let pts=[], prevPost=false;
      for(let i=0;i<states.length;i++) {
        const s=states[i]; if(s.t>end+1e-8) break;
        if(i%2 && i!==states.length-1 && Math.abs(s.t-first)>1e-7) continue;
        if(this.hiddenBelowTop(s.p)){if(pts.length) groups.push({pts,post:prevPost});pts=[];continue;}
        const post=!isIn && s.t>first+1e-8;
        if(post!==prevPost&&pts.length){groups.push({pts,post:prevPost});pts=[pts.at(-1)];}
        pts.push(this.project(s.p));prevPost=post;
      }
      if(pts.length) groups.push({pts,post:prevPost});
      groups.forEach(({pts,post})=>{
        if(mode==='alternative') {line(ctx,pts,'rgba(255,192,147,.76)',1.3,[2,4]);return;}
        if(mode==='miss') {line(ctx,pts,incomingColor,1.9,[5,5]);return;}
        if(isReference) {line(ctx,pts,'rgba(151,233,237,.82)',1.8,[7,5]);return;}
        if(!isIn&&!post) {
          ctx.save();ctx.shadowBlur=9;ctx.shadowColor='rgba(205,255,87,.35)';
          line(ctx,pts,'rgba(198,249,105,.13)',5);ctx.restore();
        }
        line(ctx,pts,post?'#d6ebaf':color,isIn?1.9:post?2.1:2.55,isIn?[5,5]:post?[5,4]:[]);
      });
      if(mode==='out' && first>0.06) {
        for(let t=0.055;t<first-0.02;t+=0.055) {
          const p=this.project(P.atTime(states,t).p); disc(ctx,p[0],p[1],1.7,'#e6ffae');
        }
      }
      if(mode==='in' && states.length>5) {
        const t=states[0].t*0.5, a=this.project(P.atTime(states,t).p),b=this.project(P.atTime(states,t+0.002).p);
        const ang=Math.atan2(b[1]-a[1],b[0]-a[0]);
        ctx.save();ctx.translate(a[0],a[1]);ctx.rotate(ang);line(ctx,[[-4,-2.5],[0,0],[-4,2.5]],color,1.6);ctx.restore();
      }
    }
    paintWorldPolygon(ctx,points,fill,edge) {
      ctx.save();
      for(const {axis,sign,plane,quad,winding} of this.tableMasks) {
        const behind=p=>sign*(plane-p[axis]);
        if(!points.some(p=>behind(p)>0)) continue;
        if(points.every(p=>behind(p)>=0)) {
          // Clip to the whole nearer table face. Subtracting an object's
          // own silhouette would leave an antialiased outline under the slab.
          path(ctx,quad,true);ctx.rect(-1,-1,this.width+2,this.height+2);ctx.clip('evenodd');continue;
        }
        let hidden=clipPolygon(points,behind).map(p=>this.project(p));
        // Let the occlusion mask cover the antialias fringe on the object's
        // contour. The solid table face below still limits this expansion.
        if(hidden.length) {
          const cx=hidden.reduce((s,p)=>s+p[0],0)/hidden.length,cy=hidden.reduce((s,p)=>s+p[1],0)/hidden.length;
          hidden=hidden.map(p=>[p[0]+Math.sign(p[0]-cx),p[1]+Math.sign(p[1]-cy)]);
        }
        for(let j=0;j<4 && hidden.length;j++) {
          const a=quad[j],b=quad[(j+1)%4];
          hidden=clipPolygon(hidden,p=>winding*((b[0]-a[0])*(p[1]-a[1])-(b[1]-a[1])*(p[0]-a[0])));
        }
        if(hidden.length<3) continue;
        path(ctx,hidden,true);ctx.rect(-1,-1,this.width+2,this.height+2);ctx.clip('evenodd');
      }
      polygon(ctx,points.map(p=>this.project(p)),fill,edge);
      ctx.restore();
    }
    drawPaddle(ctx,pose) {
      const {origin,normal:n,right:x,up:z}=pose;
      const p=(a,b,depth=0)=>plus(origin,plus(scale(x,a),plus(scale(z,b),scale(n,depth))));
      const oval=d=>Array.from({length:48},(_,i)=>{const a=i*TAU/48;return p(0.077*Math.cos(a),0.091*Math.sin(a),d);});
      this.paintWorldPolygon(ctx,P.RACKET_HANDLE.map(([a,b])=>p(a,b,-0.005)),'#ba8956','#403b2d');
      this.paintWorldPolygon(ctx,[p(-.007,-.105),p(-.003,-.105),p(-.010,-.19),p(-.014,-.19)],'#e2b27a');
      const toEye=this.ortho?scale(this.forward,-1):minus(minus(this.target,scale(this.forward,this.distance)),origin);
      const front=dot(n,toEye)>=0;
      const nearD=front?0:-0.013,farD=front?-0.013:0;
      const far=oval(farD),face=oval(nearD);
      this.paintWorldPolygon(ctx,far,front?'#b84232':'#202725');
      // Join the rubbers with the blade edge. The thickness remains visible
      // when the camera looks along the plane and both ellipses collapse.
      for(let i=0;i<face.length;i++) {
        const j=(i+1)%face.length,angle=(i+.5)*TAU/face.length;
        const rim=plus(scale(x,Math.cos(angle)/.077),scale(z,Math.sin(angle)/.091));
        if(dot(rim,toEye)>0) this.paintWorldPolygon(ctx,[far[i],far[j],face[j],face[i]],'#ccb187');
      }
      const a=front?'#56636a':'#f57a5c',b=front?'#1d2426':'#ae3c30';
      const g=gradient(ctx,this.project(face[6]).slice(0,2),this.project(face[30]).slice(0,2),a,b);
      this.paintWorldPolygon(ctx,face,g,front?'#7e8882':'#f79b79');
    }
    drawFaceNormal(ctx,pose,toEye) {
      // Offset the arrow tail on the striking rubber so the ball at its center
      // remains readable. A dot/cross resolves the head-on projection.
      const base=plus(pose.origin,scale(pose.up,.052));
      if(this.hiddenBelowTop(base)) return;
      const a=this.project(base),b=this.project(plus(base,scale(pose.normal,.18)));
      const dx=b[0]-a[0],dy=b[1]-a[1],length=Math.hypot(dx,dy);
      const cosine=dot(pose.normal,unit(toEye)), color='#74e6ef';
      ctx.save();
      if(Math.abs(cosine)>.991 || length<1) {
        disc(ctx,a[0],a[1],4.4,'#16393b');
        ctx.strokeStyle=color;ctx.lineWidth=1.1;ctx.stroke();
        if(cosine>0) disc(ctx,a[0],a[1],1.4,color);
        else {
          line(ctx,[[a[0]-1.6,a[1]-1.6],[a[0]+1.6,a[1]+1.6]],color,1);
          line(ctx,[[a[0]-1.6,a[1]+1.6],[a[0]+1.6,a[1]-1.6]],color,1);
        }
      }else{
        ctx.translate(a[0],a[1]);ctx.rotate(Math.atan2(dy,dx));
        const end=clamp(length,9,38);
        line(ctx,[[0,0],[end,0]],'#18383a',3.5);
        line(ctx,[[0,0],[end,0]],color,1.5);
        polygon(ctx,[[end+1,0],[end-4,-2.7],[end-4,2.7]],color);
        disc(ctx,0,0,1.6,color);
      }
      ctx.restore();
    }
    marker(ctx,world,label,color,dx,dy) {
      const text=tr(label);
      const p=this.project(world);
      const w=this.width, h=this.height, tight=w<470;
      ctx.save();ctx.font=(tight?'10':'11')+'px "Noto Sans CJK SC","Microsoft YaHei",sans-serif';
      const tw=ctx.measureText(text).width, tx=clamp(p[0]+dx,7,w-tw-25),ty=clamp(p[1]+dy,37,h-48);
      const bw=tw+16,bh=tight?20:22;
      const endX=clamp(p[0],tx+4,tx+bw-4),endY=ty+(dy<0?bh:0);
      line(ctx,[[p[0],p[1]],[lerp(p[0],endX,0.55),endY],[endX,endY]],color,0.8);
      ctx.beginPath();ctx.roundRect(tx,ty,bw,bh,4);ctx.fillStyle='rgba(20,39,36,0.92)';ctx.fill();ctx.strokeStyle=color;ctx.globalAlpha=.48;ctx.lineWidth=.65;ctx.stroke();ctx.globalAlpha=1;
      ctx.fillStyle=color;ctx.textBaseline='middle';ctx.fillText(text,tx+8,ty+bh/2);ctx.restore();
    }
    drawMarkers(ctx) {
      const s=this.sim, pr=p=>this.project(p), small=this.width<470;
      if(this.showIncoming && s.incomingBounce) {
        const [x,y]=s.incomingBounce.p;
        const ring=Array.from({length:33},(_,i)=>pr([x+.052*Math.cos(TAU*i/32),y+.052*Math.sin(TAU*i/32),.002]));
        polygon(ctx,ring,'rgba(255,173,128,.18)');line(ctx,ring,incomingColor,1.1);
        const center=pr([x,y,.002]);disc(ctx,center[0],center[1],2.4,incomingColor);
        this.marker(ctx,[x,y,.002],'来球落点',incomingColor,small?2:9,small?15:20);
      }
      const hit=s.hit.before.p,h=pr(hit),base=pr([hit[0],hit[1],0]);
      const dx=base[0]-h[0],dy=base[1]-h[1],span=Math.hypot(dx,dy);
      // z is the height of the ball center relative to the tabletop plane.
      // In a top view the ends coincide and the label carries the measurement.
      if(span>1.5) {
        line(ctx,[h,base],'rgba(245,188,148,.77)',.9,[2.5,2.5]);
        const x=3*dy/span,y=-3*dx/span;
        line(ctx,[[base[0]-x,base[1]-y],[base[0]+x,base[1]+y]],'#dfac8c',.9);
      }
      disc(ctx,h[0],h[1],3.2,'#ffe1bf');
      const kind=s.status==='invalidPlacement'?'位置待修正':s.hit.hit?'击球点':'设定位置';
      const cm=Math.abs(hit[2]*100).toFixed(1);
      const side=cm==='0.0'?'台面':hit[2]<0?'台面下':'台面上';
      this.marker(ctx,hit,kind+' · '+side+' '+cm+' cm','#efbc9c',small?-18:-48,small?-33:-39);
      if(!s.events[0]) return;
      const e=s.events[0], isTable=e.kind==='table'&&P.isPlayingSurface(e.normal),warn=s.status!=='in', color=warn?'#ffb69a':lime;
      if(isTable) {
        const [x,y,surfaceZ]=minus(e.p,scale(e.normal,R)),z=surfaceZ+.001;
        const ring=radius=>Array.from({length:49},(_,i)=>pr([x+radius*Math.cos(TAU*i/48),y+radius*Math.sin(TAU*i/48),z]));
        polygon(ctx,ring(.075),'rgba(206,255,101,0.17)');line(ctx,ring(.075),color,1.05);line(ctx,ring(.045),color,1);
        const p=pr([x,y,z]);disc(ctx,p[0],p[1],2,color);
      }
      this.marker(ctx,e.p,isTable?(s.hit.hit?'回球落点':'来球落点'):e.kind==='table'?'触及台侧':e.kind==='net'?'触网点':'落地点',color,small?4:14,small?-35:-40);
      const last=s.events.at(-1);
      if(this.showBounce && last!==e && !this.hiddenBelowTop(last.p)) {
        const end=pr(last.p), label=last.kind==='floor'?'落地':last.kind==='net'?'触网':'台面接触';
        disc(ctx,end[0],end[1],2.7,'#e3efc5');
        this.marker(ctx,last.p,label,'#d6e6c1',small?-24:-16,small?-28:-34);
      }
    }
    drawAxis(ctx) {
      const x=this.width<450?31:39,y=this.height-31,s=14;
      const dirs=[[1,0,0,'X','#c5e18e'],[0,1,0,'Y','#7fbab2'],[0,0,1,'Z','#aebead']];
      ctx.font='9px ui-monospace,monospace';ctx.textAlign='center';
      dirs.forEach(v=>{
        const end=[x+s*dot(v,this.right),y+s*dot(v,this.down)];line(ctx,[[x,y],end],v[4],1.25);
        ctx.fillStyle=v[4];ctx.fillText(v[3],x+(end[0]-x)*1.45,y+(end[1]-y)*1.45+2);
      });
      disc(ctx,x,y,1.7,'#d5dece');ctx.textAlign='start';
    }
    drawTime(t) {
      this.time=t; if(!this.sim||!this.width) return;
      const ctx=this.ctx; ctx.setTransform(1,0,0,1,0,0);ctx.drawImage(this.buffer,0,0);
      ctx.setTransform(this.dpr,0,0,this.dpr,0,0);
      const time=clamp(t,this.startTime(),this.endTime());
      const pose=P.clearRacketTable(P.racketPose(this.sim.hit,time),Math.abs(time)),origin=pose.origin;
      if(this.sim.status==='invalidPlacement') return;
      const states=time<0?this.sim.incoming:this.sim.points;
      const b=P.atTime(states,time);
      const inBounce=this.sim.incomingBounce;
      const phaseStart=time<0?(inBounce && time>=inBounce.t?inBounce.t:this.startTime()):(this.sim.events.filter(e=>e.t<=time).at(-1)?.t??0);
      const trail=Math.min(.031,time-phaseStart);
      if(trail>0.001) {
        let last=P.atTime(states,time-trail).p;
        for(let i=1;i<=5;i++) {
          const next=P.atTime(states,time-trail*(1-i/5)).p;
          if(!this.hiddenBelowTop(last) && !this.hiddenBelowTop(next)) {
            const color=time<0||!this.sim.hit.hit?'255,184,137':phaseStart>0?'220,237,194':'216,249,150';
            line(ctx,[this.project(last),this.project(next)],'rgba('+color+','+(i*.10)+')',.8+i*.5);
          }
          last=next;
        }
      }
      const eyeDirection=this.ortho?scale(this.forward,-1):minus(minus(this.target,scale(this.forward,this.distance)),origin);
      const n=pose.normal;
      // If the eye and the ball are on opposite sides of the blade, its face
      // masks the ball where their outlines overlap.
      const paddleInFront=dot(n,eyeDirection)*dot(n,minus(b.p,origin))<0;
      if(!paddleInFront) this.drawPaddle(ctx,pose);
      if(!this.hiddenBelowTop(b.p)) this.drawBall(ctx,b);
      if(paddleInFront) this.drawPaddle(ctx,pose);
      this.drawFaceNormal(ctx,pose,eyeDirection);
    }
    drawBall(ctx,b) {
      const p=this.project(b.p);
      const k=this.ortho?1:this.distance/(this.distance+p[2]), radius=Math.max(3.4,R*this.s*k);
      if(b.p[2]>=0 && Math.abs(b.p[0])<T.halfLength && Math.abs(b.p[1])<T.halfWidth) {
        const shadow=this.project([b.p[0],b.p[1],0.001]);
        ctx.beginPath();ctx.ellipse(shadow[0],shadow[1],radius*(1+0.6*b.p[2]),radius*0.48,0,0,TAU);ctx.fillStyle='rgba(7,36,33,0.29)';ctx.fill();
      }
      const grad=ctx.createRadialGradient(p[0]-radius*.32,p[1]-radius*.38,0,p[0],p[1],radius*1.1);
      grad.addColorStop(0,'#fffff6');grad.addColorStop(.45,'#f5f5dc');grad.addColorStop(.8,'#d8dfc8');grad.addColorStop(1,'#94a596');
      ctx.save();ctx.shadowBlur=5;ctx.shadowColor='rgba(224,243,192,.4)';disc(ctx,p[0],p[1],radius,grad);ctx.restore();
      const mark=this.ballMarkAt(b.t);
      const toEye=this.ortho?scale(this.forward,-1):unit(minus(minus(this.target,scale(this.forward,this.distance)),b.p));
      const facing=dot(mark,toEye);
      if(facing<=0) return;
      // Project the circular ink spot onto the visible hemisphere. Its width
      // along the radial direction shrinks to zero at the apparent limb.
      const right=unit(cross(toEye,this.down)),down=cross(right,toEye);
      const mx=dot(mark,right),my=dot(mark,down),inkRadius=clamp(radius*.24,.95,3);
      const centerOffset=Math.sqrt(radius*radius-inkRadius*inkRadius);
      ctx.beginPath();
      ctx.ellipse(p[0]+mx*centerOffset,p[1]+my*centerOffset,inkRadius*facing,inkRadius,Math.atan2(my,mx),0,TAU);
      ctx.fillStyle='#354843';ctx.fill();
    }
  }

  // Isometric material specimen. The exposed pips and sponge are generated from
  // the chosen geometry, including the zero-sponge (OX) configuration.
  function drawMaterial(canvas,c) {
    const rect=canvas.getBoundingClientRect(); if(!rect.width||!rect.height) return;
    const dpr=Math.min(window.devicePixelRatio||1,2),w=rect.width,h=rect.height;
    canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);
    const ctx=canvas.getContext('2d');ctx.scale(dpr,dpr);ctx.clearRect(0,0,w,h);
    const size=Math.min(w/1.85,h/1.14), ox=w*.53,oy=h*.47;
    const px=(x,y,z)=>[ox+size*(.89*x-.70*y),oy+size*(.32*x+.43*y-z)];
    const mat=P.materials[c.rubber], sponge=c.sponge*0.037, skin=0.028+c.sheet*.014;
    const pips=c.pipLength*0.043, topZ=0.05, pipUp=!mat.inward;
    const topCorners=[[-.5,-.5],[.5,-.5],[.5,.5],[-.5,.5]];
    const face=(z)=>topCorners.map(([x,y])=>px(x,y,z));
    ctx.save();ctx.translate(ox,oy+size*.28);ctx.scale(1,.36);disc(ctx,0,0,size*.90,'rgba(41,53,35,.08)');ctx.restore();
    function slab(base,depth,topCol,front,right) {
      const a=face(base),b=face(base-depth);
      polygon(ctx,[a[1],a[2],b[2],b[1]],right);
      polygon(ctx,[a[2],a[3],b[3],b[2]],front);
      polygon(ctx,a,topCol);
    }
    const support=topZ-skin-pips, spongeTop=support-0.015;
    slab(spongeTop-sponge,0.052,'#d9bf8c','#ac8552','#8c6844');
    for(let j=0;j<3;j++) {
      const z=spongeTop-sponge-0.01-j*.013;line(ctx,[px(-.5,.5,z),px(.5,.5,z),px(.5,-.5,z)],j===1?'#d1b383':'#886c4b',.55);
    }
    if(sponge>0) {
      slab(spongeTop,sponge,'#edb666','#dc9b54','#c38240');
      for(let j=0;j<100;j++) {
        const u=((j*131+17)%101)/101, f=((j*31+5)%103)/103;
        const z=spongeTop-sponge*(.06+.90*f);
        const a=j%2 ? px(u-.5,.501,z) : px(.501,u-.5,z);
        ctx.fillStyle=j%3?'#a7733b':'#f3c07b';
        ctx.fillRect(a[0],a[1],Math.max(.7,size*.009),Math.max(.5,size*.005));
      }
    }
    const count=clamp(Math.round(15/(c.diameter+c.gap)),4,12),pitch=.93/count;
    const radP=pitch*c.diameter/(c.diameter+c.gap)*.5, bottom=pipUp ? topZ-pips : support;
    function stud(x,y,z) {
      const topR=radP*({flat:1,round:.84,taper:.66}[c.top]);
      const circ=(rr,zz)=>Array.from({length:13},(_,i)=>px(x+rr*Math.cos(i*TAU/12),y+rr*Math.sin(i*TAU/12),zz));
      const low=circ(radP,z),hi=circ(topR,z+pips);
      for(let i=0;i<6;i++) polygon(ctx,[low[i],low[i+1],hi[i+1],hi[i]],i<3?'#9e4134':'#bb5444');
      polygon(ctx,hi,c.top==='round'?'#e68068':'#da6d57');
      if(c.texture!=='smooth') {const a=px(x,y,z+pips);ctx.fillStyle='#954434';ctx.fillRect(a[0]-.7,a[1],1.5,.6);}
    }
    if(pipUp) slab(bottom,skin,'#ce614e','#ac493c','#943f32');
    for(let sum=0;sum<2*count-1;sum++) for(let i=0;i<count;i++) {
      const j=sum-i;if(j<0||j>=count) continue;
      stud(-.465+(i+.5)*pitch,-.465+(j+.5)*pitch,bottom);
    }
    if(!pipUp) {
      const top=face(topZ), tint=c.surface==='tacky'?'#ec8b73':'#df7762';
      slab(topZ,skin,gradient(ctx,top[3],top[1],tint,'#b85446'),'#ac463a','#903d33');
      ctx.save();path(ctx,top,true);ctx.clip();
      let seed=1741;
      const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
      for(let j=0;j<1100;j++) {
        const x=random()-.5,y=random()-.5;
        const a=px(x,y,topZ);ctx.fillStyle=j%3?'rgba(88,35,27,.18)':'rgba(255,207,175,.34)';
        ctx.fillRect(a[0],a[1],.6,.52);
      }ctx.restore();
    }
  }
  const api={Court,drawMaterial,paddleOrigin,spinPhases,bindOrbitInput};
  if(typeof module!=='undefined' && module.exports) module.exports=api;
  if(typeof window!=='undefined') window.RubberScene=api;
})();
