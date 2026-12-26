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
  let embedded=null,movieURL=null,video=null,trial=null,trialMode=false,trialPreset='loop';
  let videoTail=null;
  const V=window.RubberRallyVideo;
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
  function addVideoLink() {
    const menu=$('rally-list');
    if(!video || menu.querySelector('[data-rally="video"]'))return;
    const link=document.createElement('a');
    link.href='#rally-video';link.dataset.rally='video';link.textContent='视频重建回放';
    menu.prepend(link);
  }
  function headers(replay) {
    tabs.hidden=replay;$('rally-reset').hidden=replay;
    $('rally-length').hidden=replay || trialMode;$('rally-download').hidden=replay || trialMode;
    $('rally-workspace').querySelector('[data-open-motion]').hidden=replay;
    $('rally-workspace').querySelector('label[for="rally-picked"]').textContent=replay?'查看球路':'查看击球';
    document.querySelector('.rally-inspector h2').lastChild.textContent=replay?'球路参数':'逐拍参数';
    document.querySelector('.rally-analysis h2').lastChild.textContent=replay?'原片分段':'逐拍回看';
    const headings=replay?['原片时刻','球路','段首球速','段首候选转速']:['击球时刻','动作','出球速度','出球转速'];
    document.querySelectorAll('.rally-shots th').forEach((th,i)=>th.textContent=headings[i]);
    $('rally-ball-spin').previousElementSibling.textContent=replay?'候选转速':'转速';
  }
  function videoLabel(f) {return f.accepted?'已核验球路':'估计球路';}
  function environmentLabel() {
    const env=video.environment;
    return env?' · ρ '+fmt(env.air,3)+' kg/m³ · e '+fmt(env.tableE,3)+' · μ '+fmt(env.tableMu,2):'';
  }
  function playbackDuration() {return rally===video && videoTail?videoTail.rest.t-video.start:rally.duration;}
  function updateGroundControls() {
    const replay=rally===video,tail=replay?videoTail:rally.runout;
    const button=$('rally-predict-rest'),note=$('rally-predict-note');
    button.hidden=!replay;note.hidden=!replay;
    if(replay) {
      const last=video.flights.at(-1),contact=video.events.findLast(e=>Math.abs(e.t-last.end)<1e-6);
      button.disabled=!!contact && contact.type!=='bounce';
      button.setAttribute('aria-pressed',String(!!tail));
      button.textContent=tail?'关闭末段预测':'从末段预测至静止';
      note.textContent=button.disabled?'末帧为接触或转折，缺少之后的出球状态。':
        (last.accepted?'末段为已核验球路。':'末段为估计球路。')+'假定此后无人击球，以末帧速度和候选旋转预测。';
    }
    $('rally-floor-times').hidden=!tail;
    if(!tail)return;
    $('rally-floor-material').hidden=!tail.firstFloor && tail.restSurface!=='floor';
    const first=$('rally-first-floor');
    first.hidden=!tail.firstFloor;
    if(tail.firstFloor)first.textContent='首次落地 · '+fmt(tail.firstFloor.t,2)+' s';
    $('rally-rest').textContent='静止时刻 · '+fmt(tail.rest.t,2)+' s';
  }
  function contactLabel(e) {
    if(e.type==='hit') return e.inferred?'推断击球':'标注击球';
    if(e.type==='bounce') return e.inferred?'推断落台':'标注落台';
    return '未定类型的转折';
  }
  function videoTable() {
    shots.replaceChildren();picked.replaceChildren();activeStroke=-1;
    video.flights.forEach((f,i)=>{
      const label=(i+1)+' · '+videoLabel(f),row=shots.insertRow();
      const jump=document.createElement('button');
      jump.type='button';jump.dataset.stroke=i;jump.textContent=fmt(f.start,3)+' s';
      row.insertCell().append(jump);row.insertCell().textContent=label;
      row.insertCell().textContent=f.accepted?fmt(mag(f.samples[0].v))+' m/s':'—';
      row.insertCell().textContent=f.accepted?fmt(rate(f.samples[0]))+' r/s':'—';
      picked.add(new Option(label,i));
    });
  }
  function videoPanel(index) {
    const f=video.flights[index];
    picked.selectedIndex=index;
    for(const [i,row] of Array.from(shots.rows).entries()) {
      row.classList.toggle('current-shot',i===index);
      if(i===index)row.setAttribute('aria-current','step');else row.removeAttribute('aria-current');
    }
    if(!f) {panel.textContent='此间隔缺少重建球路。';return;}
    panel.innerHTML=statList([['原片时刻',fmt(f.start,3)+' – '+fmt(f.end,3)+' s'],
      ['重建质量',videoLabel(f)],['自旋判别',f.accepted&&f.spinIdentifiable?'候选可区分':'多组候选相近'],
      ['球心重投影 RMS',Number.isFinite(f.rmsPx)?fmt(f.rmsPx,2)+' px':'—']]);
    for(const e of video.events) {
      if(e.t<f.start-1e-7 || e.t>f.end+1e-7)continue;
      const button=document.createElement('button');button.type='button';button.className='text-button';
      button.dataset.videoTime=e.t;button.textContent=contactLabel(e)+' · '+fmt(e.t,3)+' s ↗';
      panel.append(button);
    }
    const contact=V.trialContact(f,video.events),note=document.createElement('p');note.className='rally-help';
    if(!contact) {note.textContent='本段缺少可试打的接球点，可选择后续球路。';panel.append(note);return;}
    const label=document.createElement('label');label.className='rally-input';label.append('试打策略');
    const preset=document.createElement('select');preset.id='rally-video-strategy';
    for(const item of R.list) if(item.id!=='serve')preset.add(new Option(item.name,item.id));
    preset.value=trialPreset;label.append(preset);panel.append(label);
    const run=document.createElement('button');run.type='button';run.id='rally-video-trial';run.className='library-button';
    run.textContent='模拟接球';panel.append(run);
    note.textContent='假设触拍时刻 '+fmt(contact.t,3)+' s · '+'沿用该点的球速与候选旋转，球拍动作使用所选预设。';
    panel.append(note);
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
  function ballReadout(state) {
    const spinPanel=$('rally-momentum');spinPanel.hidden=!state;
    const speed=$('rally-ball-speed'),spinRate=$('rally-ball-spin'),height=$('rally-ball-height'),elevation=$('rally-ball-angle');
    const position=$('rally-ball-pos'),velocity=$('rally-ball-vel');
    if(!state) {
      for(const item of [speed,spinRate,height,elevation,position,velocity])item.textContent='—';
      spinRate.style.color='';return;
    }
    const spin=Spin.render(spinPanel,state,momentumLimit);
    speed.textContent=fmt(mag(state.v));spinRate.textContent=fmt(rate(state));
    spinRate.style.color=spin.dominantColor;
    height.textContent=fmt(state.p[2]*100);elevation.textContent=mag(state.v)>1e-7?fmt(angle(state.v)):'—';
    position.textContent=vector(state.p)+' m';velocity.textContent=vector(state.v)+' m/s';
  }
  function draw(t) {
    const duration=playbackDuration();
    elapsed=Math.max(0,Math.min(t,duration));timeline.value=elapsed;
    timeline.style.setProperty('--pct',100*elapsed/duration+'%');
    if(rally===video) {
      const time=video.start+elapsed,tail=videoTail && time>video.end+1e-8?videoTail:null;
      const index=tail?video.flights.length-1:V.flightAt(video,time),f=video.flights[index];
      const state=tail?P.atTime(tail.points,time):f?V.stateAt(f,time):null;
      const contact=video.events.findLast(e=>e.t<=time+1e-7 && time-e.t<.035);
      const phase=tail?'预测 · '+window.RubberRallyScene.runoutPhase(tail,time,state):f?(contact?contactLabel(contact):videoLabel(f)):'球路缺口';
      $('rally-phase').textContent=phase;
      if(activeStroke!==index || (!f && panel.childElementCount)) {activeStroke=index;videoPanel(index);}
      timeline.setAttribute('aria-valuetext',phase+' · '+fmt(time,3)+' s');
      $('rally-time').textContent=fmt(time,3)+' / '+fmt(video.start+duration,3)+' s';
      window.RubberRallyScene.drawVideo(canvas,video,time,f,state,currentView,window.RubberRallyOrbit?.camera,tail);
      ballReadout(tail || f?.accepted?state:null);
      return;
    }
    $('rally-time').textContent=fmt(elapsed,2)+' / '+fmt(rally.duration,2)+' s';
    const index=rally.attempts.findLastIndex(s=>s.t<=elapsed+1e-8),selected=Math.max(0,index);
    if(selected!==activeStroke || (index>=0)!==shots.rows[selected].classList.contains('current-shot')) selectStroke(selected,index>=0);
    const state=elapsed===0 && rally.events[0]?.t===0?rally.events[0].after:P.atTime(rally.points,elapsed);
    const tail=rally.runout;
    const phase=tail && elapsed>=tail.points[0].t?window.RubberRallyScene.runoutPhase(tail,elapsed,state):phaseLabel(elapsed,index);
    timeline.setAttribute('aria-valuetext',phase+'，'+fmt(elapsed,3)+' 秒');
    $('rally-phase').textContent=phase;
    window.RubberRallyScene.draw(canvas,rally,elapsed,currentView,window.RubberRallyOrbit?.camera??null);
    ballReadout(state);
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
    if(elapsed>=playbackDuration()) stop();else animation=requestAnimationFrame(tick);
  }
  function play() {
    if(!rally) return;
    if(animation){stop();return;}
    if(elapsed>=playbackDuration()-.001) draw(0);
    previous=null;buttonState(true);animation=requestAnimationFrame(tick);
  }
  function applyRally(id,seekIndex) {
    const key=trialMode?'videoTrial':mediaId(id),base=trialMode?trial.base:cache.get(key),edits=changes.get(key);
    rally=edits?R.build(id,edits,base,trialMode?'standard':currentLength,trialMode?trial.contact:null):base;
    const endpoints=[rally.points[0],...rally.strokes.map(s=>s.after),...rally.events.map(e=>e.after).filter(Boolean)];
    momentumLimit=Math.max(50,Math.ceil(Math.max(...endpoints.map(s=>Spin.summarize(s).magnitude))/50)*50);
    timeline.max=rally.duration;strokeTable();updateGroundControls();
    const endText={net:'触网结束该分',floor:'落地前未能接到',table:'未能在规定落台次数内回击',miss:'球与拍面分离',timeout:'飞行时间超出计算窗口'};
    $('rally-reset').disabled=!rally.custom;
    const notice=$('rally-edit-status');notice.hidden=!rally.custom && !trialMode;
    notice.textContent=rally.custom?'已重算 · '+rally.strokes.length+' 次触拍'+(rally.endReason?' · '+endText[rally.endReason]:''):'';
    if(trialMode) notice.textContent='原片试打起点 '+fmt(trial.contact.t,3)+' s · '+
      videoLabel(trial.flight)+' · '+'触拍与后续球路由预设模拟。'+(rally.endReason?' · '+endText[rally.endReason]:'');
    $('rally-download').textContent=rally.custom?'下载原预设 MP4':'下载预设 MP4';
    draw(seekIndex==null?0:rally.attempts[Math.min(seekIndex,rally.attempts.length-1)].t);
  }
  function updateMedia(id) {
    const english=window.RubberI18n?.lang==='en';
    const localized=key=>english?key+'-en':key;
    const key=localized(mediaId(id));
    const download=$('rally-download');
    if(id!=='video' && !trialMode && download.dataset.media!==key) {
      if(movieURL){URL.revokeObjectURL(movieURL);movieURL=null;}
      download.href=mediaPath(key,'mp4');
      download.download=(english?'RallyTrace Lab':'拍迹实验室')+'-'+key+'.mp4';
      download.dataset.media=key;
    }
    for(const link of $('rally-list').children) {
      const variant=mediaId(link.dataset.rally),preview=localized(variant);
      if(link.dataset.rally===id) link.setAttribute('aria-current','true');else link.removeAttribute('aria-current');
      if(link.dataset.rally==='video')continue;
      if(link.dataset.media!==preview) {
        link.href='#rally-'+variant;
        link.querySelector('img').src=mediaPath(preview,'jpg');
        link.dataset.media=preview;
      }
    }
  }
  function route(id,variant=null) {
    stop();if(id===null)return;
    if(!$('rally-list').childElementCount) buildList();
    addVideoLink();
    const replay=id==='video' && !!video;
    trialMode=id==='trial' && !!trial;
    headers(replay);
    if(replay) {
      rally=video;timeline.max=playbackDuration();updateGroundControls();
      const peak=video.flights.reduce((max,f)=>Math.max(max,Spin.summarize(f.samples[0]).magnitude),0);
      momentumLimit=Math.max(50,Math.ceil(peak/50)*50);
      $('rally-title').textContent='视频重建回放';
      $('rally-description').textContent=video.sourceName+' · '+'回放保留原片时间。虚线表示估计球路，空白区间缺少观测。'+environmentLabel();
      $('rally-mode').href='#rally-video';$('rally-edit-status').hidden=true;
      videoTable();updateMedia('video');draw(video.selected.start-video.start);return;
    }
    if(trialMode) {
      $('rally-title').textContent='视频接球试打';
      $('rally-description').textContent=video.sourceName+' · '+trial.base.name+environmentLabel();
      $('rally-mode').href='#rally-trial';updateMedia('trial');applyRally(trial.base.id);return;
    }
    if(variant==='standard'||variant==='long') currentLength=variant;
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
    const end=playbackDuration();seek(t>0 && t+step>end?end:t);
  });
  $('rally-predict-rest').addEventListener('click',()=>{
    if(rally!==video || $('rally-predict-rest').disabled)return;
    const end=video.flights.at(-1).samples.at(-1);
    // An annotated bounce can be a few frames away from the physical impact.
    // The finite tabletop and the fitted position determine when they meet.
    videoTail=videoTail?null:window.RubberRallyRunout.simulate(end,null,video.environment);
    timeline.max=playbackDuration();updateGroundControls();seek(video.duration);
    if(videoTail)play();
  });
  for(const [id,key] of [['rally-first-floor','firstFloor'],['rally-rest','rest']]) $(id).addEventListener('click',()=>{
    const mark=(rally===video?videoTail:rally.runout)?.[key];
    if(mark)seek(mark.t-(rally===video?video.start:0));
  });
  $('rally-rewind').addEventListener('click',()=>seek(0));
  shots.addEventListener('click',e=>{
    const b=e.target.closest('[data-stroke]');if(b)seek(rally===video?video.flights[Number(b.dataset.stroke)].start-video.start:rally.attempts[Number(b.dataset.stroke)].t);
  });
  picked.addEventListener('change',()=>seek(rally===video?video.flights[Number(picked.value)].start-video.start:rally.attempts[Number(picked.value)].t));
  for(const b of document.querySelectorAll('[data-rally-view]')) b.addEventListener('click',()=>{
    currentView=b.dataset.rallyView;canvas.dataset.view=currentView;
    for(const v of b.parentElement.children) v.setAttribute('aria-pressed',v===b);
    draw(elapsed);
  });
  canvas.addEventListener('rubberbox:orbit',()=>{if(rally && currentView==='perspective')draw(elapsed);});
  tabs.addEventListener('click',e=>{if(e.target.dataset.rallyTab)selectTab(e.target.dataset.rallyTab);});
  panel.addEventListener('click',e=>{
    if(rally===video) {
      const jump=e.target.closest('[data-video-time]');
      if(jump)seek(Number(jump.dataset.videoTime)-video.start);
      if(e.target.closest('#rally-video-trial')) {
        const flight=video.flights[activeStroke],contact=V.trialContact(flight,video.events);
        if(!contact)return;
        const id=$('rally-video-strategy').value;
        video.selected=flight;
        trial={flight,contact,base:R.build(id,{},undefined,'standard',contact)};
        changes.delete('videoTrial');location.hash='#rally-trial';
      }
      return;
    }
    const b=e.target.closest('[data-rally-event]');if(b)seek(rally.events[Number(b.dataset.rallyEvent)].t);
  });
  panel.addEventListener('focusin',e=>{if(e.target.dataset.rallySetting)stop();});
  panel.addEventListener('change',e=>{
    if(e.target.id==='rally-video-strategy'){trialPreset=e.target.value;return;}
    const input=e.target,key=input.dataset.rallySetting;
    if(!key || !input.reportValidity() || (key!=='rubber'&&!Number.isFinite(input.valueAsNumber)))return;
    const storageKey=trialMode?'videoTrial':mediaId(rally.id),edits=changes.get(storageKey)||{};
    const entry=edits[activeStroke]||{};
    entry[key]=key==='rubber'?input.value:input.valueAsNumber;
    if(key==='rubber'){delete entry.sponge;delete entry.spongeHard;}
    edits[activeStroke]=entry;changes.set(storageKey,edits);
    const wasFocused=document.activeElement===input;
    stop();applyRally(rally.id,activeStroke);
    if(wasFocused) panel.querySelector('[data-rally-setting="'+key+'"]')?.focus({preventScroll:true});
  });
  $('rally-reset').addEventListener('click',()=>{stop();changes.delete(trialMode?'videoTrial':mediaId(rally.id));applyRally(rally.id,activeStroke);});
  document.addEventListener('keydown',e=>{
    if($('rally-workspace').hidden||e.code!=='Space'||e.repeat||e.target.closest('input,select,button,a,summary,dialog'))return;
    e.preventDefault();play();
  });
  document.addEventListener('visibilitychange',()=>{if(document.hidden)stop();});
  $('open-guide').addEventListener('click',stop);
  document.addEventListener('rubberbox:inspect-motion',e=>{
    if(rally && rally!==video && !$('rally-workspace').hidden) {
      stop();e.detail.hit=rally.attempts[activeStroke];e.detail.previous=rally.strokes[activeStroke-1];
    }
  });
  window.addEventListener('rubberbox:language',()=>{
    if(!rally)return;
    updateMedia(rally===video?'video':trialMode?'trial':rally.id);
    draw(elapsed);
  });
  function importVideo(input) {
    const next=V.create(input);if(!next)return false;
    stop();video=next;videoTail=null;trial=null;changes.delete('videoTrial');
    if(location.hash==='#rally-video')route('video');
    return true;
  }
  window.RubberRallyPlayer={route,importVideo};
})();
