(() => {
  'use strict';
  const $=id=>document.getElementById(id);
  const P=window.RubberPhysics, Spin=window.RubberSpin, R=window.RubberRallies;
  const canvas=$('rally-canvas'), timeline=$('rally-timeline'), picked=$('rally-picked');
  const shots=$('rally-strokes'), panel=$('rally-shot-panel'), tabs=$('rally-param-tabs');
  const cache=new Map(), changes=new Map();
  const mag=v=>Math.hypot(...v), degrees=x=>x*180/Math.PI;
  const fmt=(v,n=1)=>v.toFixed(n), rate=s=>mag(s.w)/(2*Math.PI);
  const angle=v=>degrees(Math.atan2(v[2],Math.hypot(v[0],v[1])));
  const side=s=>s<0?'近方':'远方';
  const vector=(v,n=2)=>v.map(x=>fmt(Math.abs(x)<.5*10**-n?0:x,n)).join(' / ');
  let rally=null, elapsed=0, animation=0, previous=null, activeStroke=-1;
  let currentView='perspective',currentTab='racket',currentLength='standard',momentumLimit=1;
  let embedded=null,movieURL=null;
  function mediaId(id) {return currentLength==='long'?id+'-long':id;}
  function mediaPath(id,ext) {
    if(embedded===null) embedded=JSON.parse($('rally-media').textContent);
    const key=id+'.'+ext, bytes=embedded[key];
    if(!bytes) return 'videos/'+key;
    if(ext==='jpg') return 'data:image/jpeg;base64,'+bytes;
    const binary=atob(bytes),buffer=new Uint8Array(binary.length);
    for(let i=0;i<binary.length;i++) buffer[i]=binary.charCodeAt(i);
    movieURL=URL.createObjectURL(new Blob([buffer],{type:'video/mp4'}));
    return movieURL;
  }
  function buildList() {
    const menu=$('rally-list');
    for(const entry of R.list) {
      const link=document.createElement('a');link.href='#rally-'+entry.id;link.dataset.rally=entry.id;
      const image=document.createElement('img');image.alt='';image.loading='lazy';
      const label=document.createElement('span');label.textContent=entry.name;
      link.append(image,label);menu.append(link);
    }
  }
  function strokeTable() {
    shots.replaceChildren();picked.replaceChildren();
    for(const [i,s] of rally.attempts.entries()) {
      const row=shots.insertRow(),jump=document.createElement('button');
      const caption='第 '+(i+1)+' 拍 · '+side(s.side)+' · '+s.label;
      jump.type='button';jump.dataset.stroke=i;jump.textContent=fmt(s.t,2)+' s';
      jump.setAttribute('aria-label','定位'+caption);
      row.insertCell().append(jump);row.insertCell().textContent=side(s.side)+' · '+s.label;
      const hit=s.after!==s.before;
      row.insertCell().textContent=hit?fmt(mag(s.after.v))+' m/s':'未击中';
      row.insertCell().textContent=hit?fmt(rate(s.after))+' r/s':'—';
      picked.add(new Option(caption,i));
    }
    activeStroke=-1;
  }
  function statList(pairs) {
    return '<dl class="rally-stats">'+pairs.map(([label,value])=>
      '<div><dt>'+label+'</dt><dd>'+value+'</dd></div>').join('')+'</dl>';
  }
  function numberInput(key,label,value,unit,min,max,step) {
    return '<label class="rally-input"><span>'+label+'</span><span><input type="number" required inputmode="decimal" data-rally-setting="'+key+
      '" min="'+min+'" max="'+max+'" step="'+step+'" value="'+Number(value.toFixed(3))+'"> '+unit+'</span></label>';
  }
  function impactTable(h) {
    const before=Spin.summarize(h.before),after=Spin.summarize(h.after);
    const rows=[['球速',mag(h.before.v),mag(h.after.v),'m/s'],['合转速',rate(h.before),rate(h.after),'r/s'],
      ['飞行仰角',angle(h.before.v),angle(h.after.v),'°'],
      ...before.components.map((a,i)=>[a.label,a.rate,after.components[i].rate,'r/s'])];
    return '<table class="rally-impact"><thead><tr><th>物理量</th><th>触拍前</th><th>触拍后</th></tr></thead><tbody>'+
      rows.map(([key,a,b,unit])=>'<tr><th>'+key+' <small>'+unit+'</small></th><td>'+fmt(a)+'</td><td>'+
        (h.after!==h.before?fmt(b):'—')+'</td></tr>').join('')+'</tbody></table>';
  }
  function eventLabel(e) {
    return e.kind==='table'?(!P.isPlayingSurface(e.normal)?'触及台侧':e.normal[2]>.9999?side(e.side)+'落台':'触及台面上沿'):e.kind==='floor'?'落地':'触网';
  }
  function landings(h) {
    const end=rally.attempts[activeStroke+1]?.t??Infinity;
    let out=statList([['触拍时刻',fmt(h.t,3)+' s'],['过网余量',h.clearance==null?'—':fmt(h.clearance*100)+' cm']]);
    const events=rally.events.filter(e=>e.t>h.t && e.t<end);
    for(const e of events) {
      out+='<section class="rally-event"><button data-rally-event="'+rally.events.indexOf(e)+'">'+eventLabel(e)+' · '+fmt(e.t,3)+' s ↗</button>'+
        statList([['落点 X / Y',vector(e.p.slice(0,2))+' m'],
          ['球速',fmt(mag(e.before.v))+(e.after?' → '+fmt(mag(e.after.v)):'')+' m/s'],
          ['转速',fmt(rate(e.before))+(e.after?' → '+fmt(rate(e.after)):'')+' r/s']])+'</section>';
    }
    return out;
  }
  function instrumentPanel() {
    const h=rally?.attempts[activeStroke];if(!h) return;
    const c=h.config,coverage=P.referenceCoverage(c,-h.contact.vn,h.contact.slip);
    const warning=coverage.outsideSamples.length?'<p class="rally-help"><span>当前入射条件超出参考样品的标定范围。</span> '+coverage.outsideSamples.map(id=>'#'+id).join(' / ')+'</p>':'';
    if(currentTab==='racket') {
      panel.innerHTML=numberInput('face','触球拍面角',h.face,'°',35,150,.001)+
        numberInput('speed','挥拍速度',h.speed,'m/s',0,16,.001)+
        statList([['拍面水平朝向',fmt(h.heading)+'°'],['挥拍仰角',fmt(h.lift)+'°'],['挥拍水平朝向',fmt(h.swingHeading)+'°'],
          ['站位距端线',window.RubberI18n.endLineOffset(P.endLineDistance(h.player.feet,h.side))],
          ['击球点距端线',window.RubberI18n.endLineOffset(P.endLineDistance(h.point,h.side))],
          ['击球点 X / Y / Z',vector(h.point)+' m'],['球心距台面',fmt(h.point[2]*100)+' cm']])+
        '<p class="rally-help">拍面角 90° 为竖直。水平角以击球方朝向对方为 0°。</p>';
    } else if(currentTab==='rubber') {
      const material=P.materials[h.rubber],surface={low:'低摩擦',grip:'涩性',tacky:'黏性'},top={flat:'平顶',round:'圆顶',taper:'锥台'},texture={smooth:'光面',ribbed:'条纹',dotted:'点纹'};
      const refs=coverage.referenceSamples.map(({id,weight})=>'#'+id+' '+P.references[id][1]+' ('+Number((100*weight).toFixed(2))+'%)');
      panel.innerHTML='<label class="rally-input"><span>胶皮类别</span><select data-rally-setting="rubber">'+
        Object.entries(P.materials).map(([id,m])=>'<option value="'+id+'"'+(h.rubber===id?' selected':'')+'>'+m.name+'</option>').join('')+'</select></label>'+
        numberInput('sponge','海绵厚度',c.sponge,'mm',0,2.5,.1)+numberInput('spongeHard','海绵硬度',c.spongeHard,'ASKER C',10,90,.1)+
        statList([['底板抗弯刚度 EI',fmt(c.bladeEI)+' N·m²'],['面胶厚度 / 硬度',fmt(c.sheet,2)+' mm / '+c.sheetHard+' Shore A'],
          ['胶面特性',surface[c.surface]],['颗粒朝向',material.inward?'向内':'向外'],['颗粒长 / 直径 / 净间距',[c.pipLength,c.diameter,c.gap].map(v=>fmt(v,2)).join(' / ')+' mm'],
          ['颗粒胶料硬度',c.pipHard+' Shore A'],['顶部 / 纹理',top[c.top]+' / '+texture[c.texture]]])+
        '<p class="rally-help">'+(refs.length?'碰撞参考样品为 '+refs.join(' + ')+'。':'此胶皮使用模型参考系数。')+'硬度取模型设定值。</p>'+warning;
    } else if(currentTab==='impact') {
      panel.innerHTML=impactTable(h)+statList([['法向接近速度',fmt(Math.max(0,-h.contact.vn),2)+' m/s'],
        ['接触点切向滑速',fmt(h.contact.slip,2)+' m/s'],['法向恢复系数 eₙ',fmt(h.response.e,3)],
        ['切向恢复系数 eₜ',fmt(h.response.et,3)],['有效摩擦上限 μ',fmt(h.response.mu,3)]])+warning;
    } else panel.innerHTML=landings(h);
  }
  function selectStroke(i,inFlight) {
    activeStroke=i;picked.value=i;
    for(const [j,row] of [...shots.rows].entries()) {
      const current=j===i && inFlight;
      row.classList.toggle('current-shot',current);
      if(current) row.setAttribute('aria-current','step');else row.removeAttribute('aria-current');
    }
    instrumentPanel();
  }
  function phaseLabel(t,index) {
    const hit=rally.attempts[index],event=rally.events.findLast(e=>e.t<=t+.0000001);
    if(hit && Math.abs(hit.t-t)<.001) return hit.after===hit.before?'球拍与球分离':side(hit.side)+'触拍';
    if(event && event.t>=(hit?.t??0) && t-event.t<.045) return eventLabel(event);
    if(!hit) return rally.toss?(t<=rally.toss.apexTime?'发球上抛':'抛球下降'):'来球';
    if(t>=rally.duration-1e-7) return '回合结束';
    return '第 '+(index+1)+' 拍 · 飞行';
  }
  function draw(t) {
    elapsed=Math.max(0,Math.min(t,rally.duration));timeline.value=elapsed;
    timeline.style.setProperty('--pct',100*elapsed/rally.duration+'%');
    $('rally-time').textContent=fmt(elapsed,2)+' / '+fmt(rally.duration,2)+' s';
    const index=rally.attempts.findLastIndex(s=>s.t<=elapsed+1e-8),selected=Math.max(0,index);
    if(selected!==activeStroke || (index>=0)!==shots.rows[selected].classList.contains('current-shot')) selectStroke(selected,index>=0);
    const phase=phaseLabel(elapsed,index);
    timeline.setAttribute('aria-valuetext',phase+'，'+fmt(elapsed,3)+' 秒');
    $('rally-phase').textContent=phase;
    window.RubberRallyScene.draw(canvas,rally,elapsed,currentView,window.RubberRallyOrbit?.camera??null);
    const state=elapsed===0 && rally.events[0]?.t===0?rally.events[0].after:P.atTime(rally.points,elapsed);
    const spin=Spin.render($('rally-momentum'),state,momentumLimit);
    $('rally-ball-speed').textContent=fmt(mag(state.v));$('rally-ball-spin').textContent=fmt(rate(state));
    $('rally-ball-spin').style.color=spin.dominantColor;
    $('rally-ball-height').textContent=fmt(state.p[2]*100);$('rally-ball-angle').textContent=fmt(angle(state.v));
    $('rally-ball-pos').textContent=vector(state.p)+' m';$('rally-ball-vel').textContent=vector(state.v)+' m/s';
  }
  function buttonState(playing) {
    const b=$('rally-play'),text=playing?'暂停回合':'播放回合';
    b.querySelector('span').textContent=text;b.setAttribute('aria-label',text);
    b.querySelector('use').setAttribute('href',playing?'#i-pause':'#i-play');
  }
  function stop() {
    cancelAnimationFrame(animation);animation=0;previous=null;buttonState(false);
  }
  function tick(now) {
    const dt=previous===null?0:(now-previous)/1000;previous=now;
    draw(elapsed+dt*Number($('rally-speed').value));
    if(elapsed>=rally.duration) stop();else animation=requestAnimationFrame(tick);
  }
  function play() {
    if(!rally) return;
    if(animation){stop();return;}
    if(elapsed>=rally.duration-.001) draw(0);
    previous=null;buttonState(true);animation=requestAnimationFrame(tick);
  }
  function applyRally(id,seekIndex) {
    const key=mediaId(id),base=cache.get(key),edits=changes.get(key);
    rally=edits?R.build(id,edits,base,currentLength):base;
    const endpoints=[rally.points[0],...rally.strokes.map(s=>s.after),...rally.events.map(e=>e.after).filter(Boolean)];
    momentumLimit=Math.max(50,Math.ceil(Math.max(...endpoints.map(s=>Spin.summarize(s).magnitude))/50)*50);
    timeline.max=rally.duration;strokeTable();
    const endText={net:'触网 · 后续未判定',floor:'落地前未能接到',table:'未能在规定落台次数内回击',miss:'球与拍面分离',timeout:'飞行时间超出计算窗口'};
    $('rally-reset').disabled=!rally.custom;
    const notice=$('rally-edit-status');notice.hidden=!rally.custom;
    notice.textContent=rally.custom?'已重算 · '+rally.strokes.length+' 次触拍'+(rally.endReason?' · '+endText[rally.endReason]:''):'';
    $('rally-download').textContent=rally.custom?'下载原预设 MP4':'下载预设 MP4';
    draw(seekIndex==null?0:rally.attempts[Math.min(seekIndex,rally.attempts.length-1)].t);
  }
  function updateMedia(id) {
    const english=window.RubberI18n?.lang==='en';
    const localized=key=>english?key+'-en':key;
    const key=localized(mediaId(id));
    const download=$('rally-download');
    if(download.dataset.media!==key) {
      if(movieURL){URL.revokeObjectURL(movieURL);movieURL=null;}
      download.href=mediaPath(key,'mp4');
      download.download=(english?'RallyTrace Lab':'拍迹实验室')+'-'+key+'.mp4';
      download.dataset.media=key;
    }
    for(const link of $('rally-list').children) {
      const variant=mediaId(link.dataset.rally),preview=localized(variant);
      if(link.dataset.rally===id) link.setAttribute('aria-current','true');else link.removeAttribute('aria-current');
      if(link.dataset.media!==preview) {
        link.href='#rally-'+variant;
        link.querySelector('img').src=mediaPath(preview,'jpg');
        link.dataset.media=preview;
      }
    }
  }
  function route(id,variant=null) {
    stop();if(id===null)return;
    if(variant==='standard'||variant==='long') currentLength=variant;
    if(!$('rally-list').childElementCount) buildList();
    const entry=R.list.find(item=>item.id===id)||R.list[0];
    const key=mediaId(entry.id);
    if(!cache.has(key)) cache.set(key,R.build(entry.id,{},undefined,currentLength));
    $('rally-title').textContent=entry.name;$('rally-description').textContent=entry.description;
    updateMedia(entry.id);
    for(const button of $('rally-length').children) {
      const variant=button.dataset.rallyLength,label=variant==='long'?'加长':'标准';
      button.setAttribute('aria-pressed',variant===currentLength);
      button.disabled=variant==='long'&&!window.RubberRallyExtensions?.[entry.id]?.length;
      button.textContent=button.disabled?label:label+' · '+R.strokeCount(entry.id,variant)+' 拍';
    }
    $('rally-mode').href='#rally-'+key;
    applyRally(entry.id);
  }
  function seek(t){stop();draw(t);}
  function selectTab(tab) {
    currentTab=tab;
    for(const b of tabs.children) b.setAttribute('aria-pressed',b.dataset.rallyTab===tab);
    instrumentPanel();
  }
  $('rally-play').addEventListener('click',play);
  $('rally-length').addEventListener('click',e=>{
    const variant=e.target.dataset.rallyLength;
    if(!variant || variant===currentLength)return;
    route(rally.id,variant);
    history.replaceState(history.state,'','#rally-'+mediaId(rally.id));
  });
  timeline.addEventListener('input',()=>{
    const t=timeline.valueAsNumber,step=Number(timeline.step);
    // The native slider stops on a step even when the final collision falls
    // between steps. Map its rightmost reachable tick to the precise event.
    seek(t>0 && t+step>rally.duration?rally.duration:t);
  });
  $('rally-rewind').addEventListener('click',()=>seek(0));
  shots.addEventListener('click',e=>{
    const b=e.target.closest('[data-stroke]');if(b)seek(rally.attempts[Number(b.dataset.stroke)].t);
  });
  picked.addEventListener('change',()=>seek(rally.attempts[Number(picked.value)].t));
  for(const b of document.querySelectorAll('[data-rally-view]')) b.addEventListener('click',()=>{
    currentView=b.dataset.rallyView;canvas.dataset.view=currentView;
    for(const v of b.parentElement.children) v.setAttribute('aria-pressed',v===b);
    draw(elapsed);
  });
  canvas.addEventListener('rubberbox:orbit',()=>{if(rally && currentView==='perspective')draw(elapsed);});
  tabs.addEventListener('click',e=>{if(e.target.dataset.rallyTab)selectTab(e.target.dataset.rallyTab);});
  panel.addEventListener('click',e=>{
    const b=e.target.closest('[data-rally-event]');if(b)seek(rally.events[Number(b.dataset.rallyEvent)].t);
  });
  panel.addEventListener('focusin',e=>{if(e.target.dataset.rallySetting)stop();});
  panel.addEventListener('change',e=>{
    const input=e.target,key=input.dataset.rallySetting;
    if(!key || !input.reportValidity() || (key!=='rubber'&&!Number.isFinite(input.valueAsNumber)))return;
    const storageKey=mediaId(rally.id),edits=changes.get(storageKey)||{};
    const entry=edits[activeStroke]||{};
    entry[key]=key==='rubber'?input.value:input.valueAsNumber;
    if(key==='rubber'){delete entry.sponge;delete entry.spongeHard;}
    edits[activeStroke]=entry;changes.set(storageKey,edits);
    const wasFocused=document.activeElement===input;
    stop();applyRally(rally.id,activeStroke);
    if(wasFocused) panel.querySelector('[data-rally-setting="'+key+'"]')?.focus({preventScroll:true});
  });
  $('rally-reset').addEventListener('click',()=>{stop();changes.delete(mediaId(rally.id));applyRally(rally.id,activeStroke);});
  document.addEventListener('keydown',e=>{
    if($('rally-workspace').hidden||e.code!=='Space'||e.repeat||e.target.closest('input,select,button,a,summary,dialog'))return;
    e.preventDefault();play();
  });
  document.addEventListener('visibilitychange',()=>{if(document.hidden)stop();});
  $('open-guide').addEventListener('click',stop);
  document.addEventListener('rubberbox:inspect-motion',e=>{
    if(rally && !$('rally-workspace').hidden) {
      stop();e.detail.hit=rally.attempts[activeStroke];e.detail.previous=rally.strokes[activeStroke-1];
    }
  });
  window.addEventListener('rubberbox:language',()=>{
    if(!rally)return;
    updateMedia(rally.id);
    draw(elapsed);
  });
  window.RubberRallyPlayer={route};
})();
