// Image-space observation editing. The host owns observations, refits and history.
// A gesture previews locally and submits exactly one timestamp-keyed edit on release.
(() => {
  'use strict';
  const words={
    '点选与拖动':'Pick and drag','框选':'Box select',
    '移动选中点':'Move selection','追加选择':'Add to selection','全选':'Select all',
    '清除选择':'Clear selection','时间范围（秒）':'Time range (s)','开始时间':'From','结束时间':'To',
    '选择时间段':'Select interval','批量偏移（原片像素）':'Offset in source pixels','应用偏移':'Apply offset',
    '排除选中点':'Exclude selected','恢复选中点':'Include selected','删除选中点':'Delete selected',
    '撤销编辑':'Undo edit','重做编辑':'Redo edit','观测点选区':'Observation selection',
    '观测点画布':'Observation canvas','点选模式':'Selection mode',
    '点击球心跳到对应帧。拖动球心可调整位置，左右方向键可逐点选择。':'Tap a centre to seek to its frame. Drag a point to reposition it. Left and right arrow keys select neighbouring observations.',
    '拖出矩形选取区域内的观测点。':'Drag a rectangle to select observations inside it.',
    '在画面上拖动可一起平移选中的观测点。':'Drag on the image to move the selected observations together.',
    '点位':'Observation','当前帧':'Current frame','已选择':'Selected','已排除':'Excluded',
    '落台或击球':'Bounce or racket contact','批量操作':'Batch actions',
    '起始时间不能晚于结束时间。':'The start must be earlier than or equal to the end.',
    '请输入有效的像素偏移。':'Enter a valid pixel offset.',
    '偏移已达到画面边界。':'The selection has reached the image boundary.',
    '编辑器等待观测点':'Waiting for observations',
    '显示范围':'Show observations','当前时刻附近':'Around current time','所选时间范围':'Selected interval','整个镜头':'Entire shot',
    '全选可见点':'Select all visible','可见点':'Visible','全选和框选作用于当前视图。超出显示范围的点会取消选择。':'Select all and box selection use the current view. Points leaving the displayed range are deselected.',
    '移动球心会清除该点原有的球径读数。':'Moving a centre clears its previous diameter measurement.'
  };
  const locale=typeof window==='undefined'?null:window.RubberI18n;
  locale?.add(words);

  function inRange(points,from,to) {
    return points.filter(p=>p.t>=from && p.t<=to).map(p=>p.t);
  }
  function inBox(points,a,b) {
    const left=Math.min(a.u,b.u),right=Math.max(a.u,b.u);
    const top=Math.min(a.v,b.v),bottom=Math.max(a.v,b.v);
    return points.filter(p=>p.u>=left && p.u<=right && p.v>=top && p.v<=bottom).map(p=>p.t);
  }
  function nearest(points,p,scaleX,scaleY,radius,time) {
    let best=null,d2=radius*radius;
    for(const o of points) {
      const sq=((p.u-o.u)*scaleX)**2+((p.v-o.v)*scaleY)**2;
      if(sq<d2 || (sq===d2 && (!best || Math.abs(o.t-time)<Math.abs(best.t-time)))) {
        best=o;d2=sq;
      }
    }
    return best;
  }
  function limitShift(points,times,du,dv,width,height) {
    let minU=Infinity,maxU=-Infinity,minV=Infinity,maxV=-Infinity;
    for(const p of points) if(times.has(p.t)) {
      minU=Math.min(minU,p.u);maxU=Math.max(maxU,p.u);
      minV=Math.min(minV,p.v);maxV=Math.max(maxV,p.v);
    }
    if(!Number.isFinite(minU)) return [0,0];
    const clamp=(value,min,max)=>min>max?0:Math.min(max,Math.max(min,value));
    return [clamp(du,-minU,width-1-maxU),clamp(dv,-minV,height-1-maxV)];
  }
  function timeBounds(points,lo,hi) {
    function search(t,inclusive) {
      let a=0,b=points.length;
      while(a<b) {
        const m=(a+b)>>>1;
        if(points[m].t<t || (inclusive && points[m].t===t)) a=m+1;else b=m;
      }
      return a;
    }
    return [search(lo,false),search(hi,true)];
  }
  function defaultScope(points) {
    return points.length>120 && points.at(-1).t-points[0].t>2 ? 'near':'all';
  }
  function pathLinks(points,paths,width,height) {
    const links=new Map(),byTime=new Map(points.map(p=>[p.t,p]));
    function link(a,b) {
      if(a && b && a.t<b.t) links.set(b.t,a);
    }
    if(Array.isArray(paths)) {
      // A shared contact may terminate one group and start the next. A gap
      // between groups is never bridged, even if image coordinates coincide.
      for(const group of paths) {
        let prev=null;
        for(const item of group) {
          const next=byTime.get(item.t);
          link(prev,next);prev=next;
        }
      }
    } else for(let i=1;i<points.length;i++) {
      const a=points[i-1],b=points[i],dt=b.t-a.t;
      const limit=Math.hypot(width,height)*Math.min(.055,.004+4*dt);
      if(dt<=.055 && Math.hypot(b.u-a.u,b.v-a.v)<=limit) link(a,b);
    }
    return links;
  }
  function create(host,{onEdit,onSeek,onUndo,onRedo}={}) {
    const msg=s=>locale?.t(s)??s;
    function element(tag,name,source) {
      const el=document.createElement(tag);
      if(name) el.id='vid-points-'+name;
      if(source) el.textContent=source;
      return el;
    }
    function button(name,label,parent) {
      const el=element('button',name,label);el.type='button';parent.append(el);return el;
    }
    function row(parent,cl='vpe-tools') {
      const el=element('div');el.className=cl;parent.append(el);return el;
    }
    function numberInput(parent,name,caption) {
      const label=element('label');label.append(element('span',null,caption));
      const input=element('input',name);input.type='number';input.step='any';
      input.inputMode='decimal';label.append(input);parent.append(label);return input;
    }

    const details=host.closest('details');
    const isOpen=()=>!details || details.open;
    const body=element('div');body.className='vpe-body';
    const viewRow=row(body,'vpe-view'),scopeLabel=element('label',null,'显示范围'),scope=element('select','scope');
    scopeLabel.htmlFor=scope.id;viewRow.append(scopeLabel,scope);
    for(const [value,label] of [['near','当前时刻附近'],['range','所选时间范围'],['all','整个镜头']]) {
      const option=element('option',null,label);option.value=value;scope.append(option);
    }
    const visibleCount=element('output','visible');viewRow.append(visibleCount);
    const scopeHint=element('p','scope-hint','全选和框选作用于当前视图。超出显示范围的点会取消选择。');
    body.append(scopeHint);
    const tools=row(body);tools.setAttribute('role','group');tools.setAttribute('aria-label','点选模式');
    const pick=button('pick','点选与拖动',tools),box=button('box','框选',tools),move=button('move','移动选中点',tools);
    const add=button('add','追加选择',tools);add.setAttribute('aria-pressed','false');
    const hint=element('p','hint');body.append(hint);
    const stage=row(body,'vpe-stage'),canvas=element('canvas','map');
    canvas.tabIndex=0;canvas.setAttribute('aria-label','观测点画布');
    canvas.setAttribute('aria-describedby',hint.id);canvas.setAttribute('role','group');stage.append(canvas);
    const legend=row(body,'vpe-legend');
    for(const [cls,label] of [['obs','点位'],['selected','已选择'],['excluded','已排除'],['now','当前帧'],['event','落台或击球']]) {
      const item=element('span',null,label);item.className='vpe-key-'+cls;legend.append(item);
    }
    const edits=row(body,'vpe-edit-grid');
    const selection=element('fieldset'),batch=element('fieldset');edits.append(selection,batch);
    selection.append(element('legend',null,'观测点选区'));batch.append(element('legend',null,'批量操作'));
    const allRow=row(selection),selAll=button('all','全选可见点',allRow),clear=button('clear','清除选择',allRow);
    const count=element('output','count');count.setAttribute('aria-live','polite');allRow.append(count);
    const rangeRow=row(selection);rangeRow.append(element('span',null,'时间范围（秒）'));
    const from=numberInput(rangeRow,'from','开始时间'),to=numberInput(rangeRow,'to','结束时间');
    const range=button('range','选择时间段',rangeRow);
    const label=element('span',null,'批量偏移（原片像素）'),offsetRow=row(batch);offsetRow.append(label);
    const du=numberInput(offsetRow,'du','Δu'),dv=numberInput(offsetRow,'dv','Δv');du.value='0';dv.value='0';
    const offset=button('offset','应用偏移',offsetRow);
    batch.append(element('p','diameter-note','移动球心会清除该点原有的球径读数。'));
    const batchRow=row(batch),exclude=button('exclude','排除选中点',batchRow);
    const restore=button('restore','恢复选中点',batchRow),remove=button('delete','删除选中点',batchRow);
    const history=row(body,'vpe-history'),undo=button('undo','撤销编辑',history),redo=button('redo','重做编辑',history);
    const note=element('output','note');note.setAttribute('aria-live','polite');history.append(note);
    host.replaceChildren(body);

    const ctx=canvas.getContext('2d'),marks=document.createElement('canvas'),ink=marks.getContext('2d');
    let visible=[],links=new Map(),first=0,stop=0,shotStart=0,shotEnd=0,rangeLo=0,rangeHi=0;
    let points=[], video=null,width=1,height=1, key=null,time=0, events=new Map(),excluded=new Set();
    let selected=new Set(),mode='pick',gesture=null,dirty=true,raf=0, cssWidth=0,cssHeight=0;
    let canUndo=false,canRedo=false,blocked=false;
    const peMap={pick,box,move};
    const selectedTimes=()=>[...selected].sort((a,b)=>a-b);
    function modeHint() {
      const hints={pick:'点击球心跳到对应帧。拖动球心可调整位置，左右方向键可逐点选择。',
        box:'拖出矩形选取区域内的观测点。',move:'在画面上拖动可一起平移选中的观测点。'};
      hint.textContent=msg(hints[mode]);
      for(const name of Object.keys(peMap)) peMap[name].setAttribute('aria-pressed',String(name===mode));
      canvas.dataset.mode=mode;
    }
    function updateControls() {
      const have=selected.size>0, some=points.length>0;
      selAll.disabled=!visible.length;clear.disabled=!have;range.disabled=!some;
      for(const b of [offset,remove]) b.disabled=!have || blocked;
      exclude.disabled=blocked || ![...selected].some(t=>!excluded.has(t));
      restore.disabled=blocked || ![...selected].some(t=>excluded.has(t));
      undo.disabled=!canUndo || blocked;redo.disabled=!canRedo || blocked;
      count.textContent=msg('已选择')+' '+selected.size+' / '+visible.length;
      if(have && selected.size===1) {
        const o=points.find(p=>selected.has(p.t));
        if(o) note.textContent=o.t.toFixed(3)+' s · (u, v) = ('+o.u.toFixed(1)+', '+o.v.toFixed(1)+') px';
      } else note.textContent=some?'':msg('编辑器等待观测点');
      modeHint();
    }
    function refreshView(force=false) {
      let lo=shotStart,hi=shotEnd;
      if(scope.value==='near') {lo=Math.max(lo,time-.55);hi=Math.min(hi,time+.55);}
      if(scope.value==='range') {lo=rangeLo;hi=rangeHi;}
      const [a,b]=timeBounds(points,lo,hi);
      if(!force && a===first && b===stop) return;
      first=a;stop=b;visible=points.slice(a,b);
      const available=new Set(visible.map(p=>p.t));
      selected=new Set([...selected].filter(t=>available.has(t)));
      const bounds=lo<=hi?lo.toFixed(3)+'–'+hi.toFixed(3)+' s · ':'';
      visibleCount.textContent=bounds+msg('可见点')+' '+visible.length+' / '+points.length;
      updateControls();repaint(true);
    }
    function intervalValid() {
      const lo=from.valueAsNumber,hi=to.valueAsNumber;
      if(!Number.isFinite(lo) || !Number.isFinite(hi) || lo>hi) {
        note.textContent=msg('起始时间不能晚于结束时间。');return false;
      }
      rangeLo=lo;rangeHi=hi;return true;
    }
    let previousScope='all';
    scope.onchange=()=>{
      cancelGesture();
      if(scope.value==='range' && !intervalValid()) {scope.value=previousScope;return;}
      previousScope=scope.value;refreshView(true);
    };
    function repaint(invalidate=false) {
      dirty=dirty || invalidate;
      if(isOpen() && !raf) raf=requestAnimationFrame(()=>{raf=0;draw();});
    }
    function selectionChange(next) {
      selected=next;updateControls();repaint(true);
    }
    function replaceOrAdd(times,append) {
      selectionChange(new Set(append?[...selected,...times]:times));
    }
    function showMode(next) {cancelGesture();mode=next;modeHint();}
    for(const name of Object.keys(peMap)) peMap[name].onclick=()=>showMode(name);
    const adding=()=>add.getAttribute('aria-pressed')==='true';
    add.onclick=()=>add.setAttribute('aria-pressed',String(!adding()));
    selAll.onclick=()=>replaceOrAdd(visible.map(p=>p.t),false);
    clear.onclick=()=>replaceOrAdd([],false);
    range.onclick=()=>{
      if(!intervalValid()) return;
      cancelGesture();scope.value=previousScope='range';refreshView(true);
      replaceOrAdd(visible.map(p=>p.t),adding());
    };
    function send(type,times,extra={}) {
      if(!blocked && times.length) onEdit?.({type,times,...extra});
    }
    function sendOffset(x,y) {
      if(!Number.isFinite(x) || !Number.isFinite(y)) {note.textContent=msg('请输入有效的像素偏移。');return;}
      const [u,v]=limitShift(points,selected,x,y,width,height);
      if(!u && !v) {if(x||y) note.textContent=msg('偏移已达到画面边界。');return;}
      send('move',selectedTimes(),{du:u,dv:v});
    }
    offset.onclick=()=>sendOffset(du.valueAsNumber,dv.valueAsNumber);
    exclude.onclick=()=>send('exclude',selectedTimes().filter(t=>!excluded.has(t)));
    restore.onclick=()=>send('restore',selectedTimes().filter(t=>excluded.has(t)));
    remove.onclick=()=>send('delete',selectedTimes());
    undo.onclick=()=>onUndo?.();redo.onclick=()=>onRedo?.();

    function renderMarks(w,h,kx,ky,preview) {
      ink.clearRect(0,0,w,h);
      ink.beginPath();
      function screen(p) {
        const shifted=preview && selected.has(p.t);
        return [(p.u+(shifted?preview[0]:0))*kx,(p.v+(shifted?preview[1]:0))*ky];
      }
      for(const p of visible) {
        const prev=links.get(p.t);
        if(!prev || prev.t<visible[0].t || excluded.has(p.t) || excluded.has(prev.t)) continue;
        const [a,b]=screen(prev),[x,y]=screen(p);
        ink.moveTo(a,b);ink.lineTo(x,y);
      }
      ink.lineWidth=1.3;ink.strokeStyle='#47dfd3';ink.stroke();
      const drawPoints=(focus)=>{
        for(const p of visible) {
          if(selected.has(p.t)!==focus) continue;
          const [x,y]=screen(p),muted=excluded.has(p.t),event=events.get(p.t)?.event||p.event;
          if(muted) {
            ink.beginPath();ink.moveTo(x-3,y-3);ink.lineTo(x+3,y+3);ink.moveTo(x+3,y-3);ink.lineTo(x-3,y+3);
            ink.lineWidth=2;ink.strokeStyle='#b1bac2';ink.stroke();
          } else {
            ink.beginPath();ink.arc(x,y,focus?3.8:2.8,0,Math.PI*2);
            ink.fillStyle=focus?'#ffd44d':'#57efdd';ink.fill();ink.strokeStyle='#17383a';ink.lineWidth=1;ink.stroke();
          }
          if(event==='hit'||event==='bounce') {
            ink.beginPath();ink.moveTo(x,y-5.2);ink.lineTo(x+5.2,y);ink.lineTo(x,y+5.2);
            ink.lineTo(x-5.2,y);ink.closePath();ink.strokeStyle='#ff9947';ink.lineWidth=1.65;ink.stroke();
          }
          if(focus) {
            ink.beginPath();ink.arc(x,y,6.3,0,Math.PI*2);ink.strokeStyle='#ffd54a';ink.lineWidth=1.85;ink.stroke();
          }
        }
      };
      drawPoints(false);drawPoints(true);
    }
    function activePoint() {
      let lo=0,hi=points.length;
      while(lo<hi){const mid=(lo+hi)>>>1;if(points[mid].t<time)lo=mid+1;else hi=mid;}
      const a=points[lo-1],b=points[lo],o=a && (!b || time-a.t<b.t-time)?a:b;
      return o && Math.abs(o.t-time)<=.002?o:null;
    }
    function draw() {
      if(!isOpen() || !host.isConnected) return;
      const w=canvas.clientWidth,h=canvas.clientHeight;
      if(!w || !h) return;
      const dpr=Math.min(2,window.devicePixelRatio||1),bw=Math.round(w*dpr),bh=Math.round(h*dpr);
      if(canvas.width!==bw || canvas.height!==bh || cssWidth!==w || cssHeight!==h) {
        canvas.width=marks.width=bw;canvas.height=marks.height=bh;cssWidth=w;cssHeight=h;dirty=true;
      }
      ctx.setTransform(bw/w,0,0,bh/h,0,0);ctx.fillStyle='#172425';ctx.fillRect(0,0,w,h);
      if(video?.readyState>=2) {try{ctx.drawImage(video,0,0,w,h);}catch{/* Source may be changing between decoded frames. */}}
      const kx=w/width,ky=h/height;
      const preview=gesture?.kind==='shift' && gesture.moved?gesture.delta:null;
      if(dirty) {
        ink.setTransform(bw/w,0,0,bh/h,0,0);renderMarks(w,h,kx,ky,preview);dirty=false;
      }
      ctx.drawImage(marks,0,0,w,h);
      const o=activePoint();
      if(o && visible.length && o.t>=visible[0].t && o.t<=visible.at(-1).t) {
        const p=preview && selected.has(o.t)?preview:[0,0],x=(o.u+p[0])*kx,y=(o.v+p[1])*ky;
        ctx.lineWidth=2;ctx.strokeStyle='#fff';ctx.beginPath();ctx.arc(x,y,8.7,0,2*Math.PI);ctx.stroke();
      }
      if(gesture?.kind==='box' && gesture.moved) {
        const a=gesture.start,b=gesture.end;
        ctx.beginPath();ctx.rect(a.u*kx,a.v*ky,(b.u-a.u)*kx,(b.v-a.v)*ky);
        ctx.fillStyle='rgba(255,213,74,.16)';ctx.fill();
        ctx.lineWidth=1.7;ctx.setLineDash([5,3]);ctx.strokeStyle='#ffda61';ctx.stroke();ctx.setLineDash([]);
      }
    }
    function photoPoint(e,rect) {
      return {u:(e.clientX-rect.left)*width/rect.width,v:(e.clientY-rect.top)*height/rect.height};
    }
    function cancelGesture() {
      if(!gesture) return;
      const {id}=gesture;gesture=null;
      if(canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
      repaint(true);
    }
    canvas.onpointerdown=e=>{
      if(!e.isPrimary) {if(e.pointerType==='touch') cancelGesture();return;}
      if(e.button!==0 || !visible.length || gesture) return;
      const rect=canvas.getBoundingClientRect(),p=photoPoint(e,rect);
      const hit=nearest(visible,p,rect.width/width,rect.height/height,e.pointerType==='touch'?15:10,time);
      const append=adding()||e.shiftKey||e.metaKey||e.ctrlKey;
      const kind=mode==='box'?'box':mode==='move' && selected.size?'shift':hit?'point':'blank';
      if(video && !video.paused) video.pause();
      canvas.focus({preventScroll:true});canvas.setPointerCapture(e.pointerId);
      gesture={id:e.pointerId,kind,hit,start:p,end:p,cx:e.clientX,cy:e.clientY,moved:false,append,delta:[0,0]};
      e.preventDefault();
    };
    canvas.onpointermove=e=>{
      const g=gesture;
      if(!g || e.pointerId!==g.id) return;
      const q=photoPoint(e,canvas.getBoundingClientRect());
      if(!g.moved && Math.hypot(e.clientX-g.cx,e.clientY-g.cy)<(e.pointerType==='touch'?7:4)) return;
      if(!g.moved && g.kind==='point' && !blocked) {
        if(!selected.has(g.hit.t)) replaceOrAdd([g.hit.t],g.append);
        g.kind='shift';
      }
      g.end=q;g.moved=true;
      if(g.kind==='shift' && !blocked) g.delta=limitShift(points,selected,q.u-g.start.u,q.v-g.start.v,width,height);
      repaint(g.kind==='shift');
    };
    canvas.onpointerup=e=>{
      const g=gesture;
      if(!g || e.pointerId!==g.id) return;
      const q=photoPoint(e,canvas.getBoundingClientRect());
      cancelGesture();
      if(g.kind==='box' && g.moved) replaceOrAdd(inBox(visible,g.start,q),g.append);
      else if(g.kind==='shift' && g.moved && !blocked) sendOffset(q.u-g.start.u,q.v-g.start.v);
      else if(!g.moved && g.kind==='point' && g.hit) {
        const next=g.append?new Set(selected):new Set();
        if(g.append && next.has(g.hit.t)) next.delete(g.hit.t);else next.add(g.hit.t);
        selectionChange(next);onSeek?.(g.hit.t);
      } else if(!g.moved && !g.append && g.kind==='blank') selectionChange(new Set());
    };
    canvas.onpointercancel=canvas.onlostpointercapture=e=>{if(gesture?.id===e.pointerId) cancelGesture();};
    canvas.onkeydown=e=>{
      if(e.key==='Escape'){if(gesture)cancelGesture();else selectionChange(new Set());e.preventDefault();return;}
      const cmd=e.metaKey||e.ctrlKey;
      if(cmd && e.key.toLowerCase()==='a'){selAll.click();e.preventDefault();return;}
      if(cmd && (e.key.toLowerCase()==='z'||e.key.toLowerCase()==='y')) {
        (e.shiftKey||e.key.toLowerCase()==='y'?redo:undo).click();e.preventDefault();return;
      }
      if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
        const delta=e.key==='ArrowLeft'?-1:1;
        const next=delta>0?visible.find(p=>p.t>time+.00001):visible.findLast(p=>p.t<time-.00001);
        if(next){replaceOrAdd([next.t],e.shiftKey||adding());onSeek?.(next.t);}
        e.preventDefault();
      }
    };
    details?.addEventListener('toggle',()=>{if(!details.open)cancelGesture();else repaint(true);});
    if(typeof ResizeObserver!=='undefined') new ResizeObserver(()=>repaint(true)).observe(stage);
    window.addEventListener('rubberbox:language',()=>{updateControls();repaint(true);});
    function setData(data={}) {
      cancelGesture();
      const changed=(data.key??((data.video?.currentSrc||'')+'|'+(data.start??'')))!==key;
      key=data.key??((data.video?.currentSrc||'')+'|'+(data.start??''));
      points=(data.points||[]).filter(p=>Number.isFinite(p.t)&&Number.isFinite(p.u)&&Number.isFinite(p.v)).slice().sort((a,b)=>a.t-b.t);
      video=data.video||null;width=data.width||video?.videoWidth||1;height=data.height||video?.videoHeight||1;
      events=data.events instanceof Map?data.events:new Map((data.events||[]).map(p=>[p.t,p]));
      excluded=new Set(Array.from(data.excluded||[],v=>typeof v==='number'?v:v.t));
      for(const p of points) if(p.excluded||p.userExcluded) excluded.add(p.t);
      canUndo=!!data.canUndo;canRedo=!!data.canRedo;blocked=!!data.disabled;
      links=pathLinks(points,data.paths,width,height);
      shotStart=Number.isFinite(data.start)?data.start:points[0]?.t||0;
      shotEnd=Number.isFinite(data.end)?data.end:points.at(-1)?.t||shotStart;
      if(changed) {
        scope.value=previousScope=defaultScope(points);rangeLo=shotStart;rangeHi=shotEnd;
        selected=new Set();mode='pick';add.setAttribute('aria-pressed','false');
        from.value=(Math.floor(shotStart*1000)/1000).toFixed(3);to.value=(Math.ceil(shotEnd*1000)/1000).toFixed(3);
        du.value='0';dv.value='0';
      } else {
        const live=new Set(points.map(p=>p.t));selected=new Set([...selected].filter(t=>live.has(t)));
      }
      stage.style.aspectRatio=width+'/'+height;
      stage.style.maxWidth='min(100%, '+(width/height*69)+'vh)';
      refreshView(true);
    }
    function setTime(t) {
      if(!Number.isFinite(t)) return;
      time=t;
      if(scope.value==='near' && !gesture) refreshView();
      repaint();
    }
    modeHint();updateControls();
    return {setData,setTime,draw};
  }
  const api={create,inRange,inBox,nearest,limitShift,timeBounds,defaultScope,pathLinks};
  if(typeof module!=='undefined' && module.exports) module.exports=api;
  if(typeof window!=='undefined') window.RubberVideoPointEditor=api;
})();
