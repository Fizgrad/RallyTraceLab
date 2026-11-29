(() => {
  'use strict';
  const $=id=>document.getElementById(id);
  const data=window.RubberStrokeMotionData, P=window.RubberPhysics;
  const dialog=$('motion-dialog'), nav=$('motion-techniques'), slider=$('motion-time');
  const examples={loop:'loop',drive:'block',chop:'chop',block:'block',serve:'serve',flick:'serve',push:'short',smash:'lob',lob:'lob'};
  const singleExamples={backhandDrive:'counter',pipsLift:'mediumLift',antiPush:'antiPress'};
  const rallies=new Map();
  const capture=window.RubberRecordedMotion;
  let active=null, selected='', liveHit=null, timing=null, t=0, animation=0, previous=null, recorded=false;

  let livePrevious=null, previousHit=null;

  function textNode(tag,content) {
    const node=document.createElement(tag);node.textContent=content;return node;
  }
  function updateSources(profile) {
    $('motion-name').textContent=profile.label;
    $('motion-basis').textContent=profile.basis;
    $('motion-note').textContent=profile.note;
    $('motion-observations').replaceChildren(...profile.observations.map(text=>textNode('li',text)));
    drawEnvelope(profile);
    const refs=$('motion-references');refs.replaceChildren();
    for(const id of profile.sourceIds) {
      const source=data.sources[id];
      const item=document.createElement('li'),link=textNode('a',source.title+' ↗');
      link.href=source.url;link.rel='noreferrer';link.target='_blank';
      item.append(link);
      if(source.summary) item.append(textNode('p',source.summary));
      if(source.license) {
        const license=textNode('a','数据许可 · CC BY 4.0');license.href=source.license;
        license.target='_blank';license.rel='noreferrer';item.append(license);
      }
      refs.append(item);
    }
  }
  function drawEnvelope(profile) {
    const imu=profile.imu,fig=$('motion-wave');
    fig.hidden=!imu;
    if(!imu) return;
    const c=$('motion-envelope').getContext('2d'),[pre,post]=imu.windowMs,peak=imu.peakDps;
    const left=52,right=544,base=122,top=26,max=Math.ceil(peak/500)*500;
    const x=ms=>left+(right-left)*(ms+pre)/(pre+post),y=v=>base-(base-top)*v/max;
    c.clearRect(0,0,560,162);c.font='16px sans-serif';c.fillStyle='#56634d';
    c.textAlign='left';c.fillText('°/s',4,17);
    for(const value of [0,max/2,max]){
      c.beginPath();c.moveTo(left,y(value));c.lineTo(right,y(value));c.strokeStyle='#d9e2d1';c.stroke();
      c.textAlign='right';c.fillText(Math.round(value),left-5,y(value)+5);
    }
    c.setLineDash([3,4]);c.beginPath();c.moveTo(x(0),top);c.lineTo(x(0),base);c.stroke();c.setLineDash([]);
    c.lineWidth=3;c.strokeStyle='#4e8068';c.beginPath();
    const mid=(profile.activity.length-1)/2;
    profile.activity.forEach((fraction,i)=>{
      const ms=(i-mid)/mid*(i<=mid?pre:post),px=x(ms),py=y(fraction*peak);
      if(i===0)c.moveTo(px,py);else c.lineTo(px,py);
    });c.stroke();c.lineWidth=1;
    for(const [ms,align] of [[-pre,'left'],[0,'center'],[post,'right']]){
      c.textAlign=align;c.fillText((ms>0?'+':'')+ms+' ms',x(ms),149);
    }
    $('motion-wave-note').textContent=imu.players+' 名职业选手，'+imu.trials+' 次挥拍。曲线按组内典型峰值 '+Math.round(peak)+' °/s 换算，0 ms 为无球练习的角速度峰。';
  }
  function stop() {
    cancelAnimationFrame(animation);animation=0;previous=null;
    $('motion-play').textContent='慢放动作';
  }
  function hasContact() { return active.after!==active.before && active.hit!==false; }
  function typeOf(hit) { return hit?.motionKey || hit?.type; }
  function select(technique) {
    stop();
    selected=technique;
    previousHit=null;
    if(typeOf(liveHit)===technique) { active=liveHit;previousHit=livePrevious; }
    else if(Object.hasOwn(singleExamples,technique)) active=P.initialStates(P.makePreset(singleExamples[technique]));
    else {
      const id=examples[technique];
      if(!rallies.has(id)) rallies.set(id,window.RubberRallies.build(id));
      const strokes=rallies.get(id).strokes;
      let i=strokes.findIndex((hit,index)=>index>0 && typeOf(hit)===technique);
      if(i<0)i=strokes.findIndex(hit=>typeOf(hit)===technique);
      active=strokes[i];previousHit=strokes[i-1];
    }
    if(!active) return;
    for(const button of nav.children) button.setAttribute('aria-pressed',button.dataset.technique===technique);
    updateSources(data.profiles[technique]);mode(false);
  }
  function mode(useRecord) {
    stop();
    const rec=capture.records[selected];recorded=!!rec && useRecord;
    timing=recorded ? rec : P.strokeTiming(active);
    slider.min=-timing.before;slider.max=timing.after;
    $('motion-modes').hidden=!rec;
    for(const b of $('motion-modes').children) b.setAttribute('aria-pressed',(b.dataset.motionMode==='capture')===recorded);
    const labels=recorded?['记录起点','角速度峰','记录终点']:['引拍位置',hasContact()?'触拍':'设定时刻','随挥结束'];
    document.querySelectorAll('[data-motion-phase]').forEach((b,i)=>b.textContent=labels[i]);
    $('motion-mode-note').textContent=recorded?'职业组无球练习 #'+rec.id+' · 100 Hz 实录。拍心固定，亮线标记拍尖；0 ms 对齐角速度峰。':
      hasContact()?'按当前击球条件重建。亮线标记拍心，0 ms 为球拍触球。':'此设定未触球。亮线标记拍心，0 ms 为设定的击球时刻。';
    compare();
    draw(0);
  }
  function compare() {
    const box=$('motion-compare'),body=$('motion-compare-values'),notes=$('motion-compare-notes');
    const hit=hasContact();
    box.hidden=recorded;
    if(recorded)return;
    $('motion-example').textContent=active===liveHit?'所选击球的仿真值':'动作库示例的仿真值';
    body.replaceChildren();notes.replaceChildren();
    const note=text=>notes.append(textNode('p',text));
    function row(label,value,reference) {
      const tr=document.createElement('tr'),th=textNode('th',label);th.scope='row';
      tr.append(th,textNode('td',value),textNode('td',reference));body.append(tr);
    }
    const ms=seconds=>Math.round(1000*seconds)+' ms';
    const phases={loop:['100 ms','200 ms'],block:['100 ± 10 ms','90 ± 30 ms'],flick:['60 ms','90 ms']};
    if(hit && phases[selected]) {
      row('前挥至触球',ms(timing.before),phases[selected][0]);
      row('触球至随挥末',ms(timing.after),phases[selected][1]);
      note('上述时相用于设定模型。与研究数值一致仅说明使用了该参照。');
    }
    if(hit && selected==='loop') {
      const height=t=>(P.clearRacketTable(P.racketPose(active,t),Math.abs(t)).origin[2]+P.TABLE.height).toFixed(2)+' m';
      row('引拍末拍心距地',height(-timing.before),'0.60 ± 0.09 m');
      row('触球拍心距地',height(0),'1.08 ± 0.05 m');
      note('高度参照来自 10 名意大利国家级选手的斜线正手。研究以引拍最远点识别引拍末，以拍心速度峰近似触球。');
    }
    const drives=data.driveBallSpeed[selected];
    if(hit && drives) {
      row('前挥至触球',ms(timing.before),selected==='drive'?'162–178 ms':'100–111 ms');
      note('实测时间为四个条件下向上挥拍的组均值范围。模型以前挥窗近似此阶段。');
      const spin=window.RubberSpin.summarize(active.before),kind=spin.kind;
      if(kind==='上旋' || kind==='下旋') {
        const refs=drives[kind==='上旋'?'top':'back'];
        const value=hit?P.vec.length(active.after.v).toFixed(2)+' m/s':'—';
        const speed=pair=>pair.map(n=>n.toFixed(2)).join(' ± ')+' m/s';
        row('出球初速',value,speed(refs[0])+' / '+speed(refs[1]));
        note(kind==='上旋'?'研究条件为接上旋发球，按直线、斜线列出均值及标准差。':'研究条件为接下旋发球，按直线、斜线列出均值及标准差。');
        note('参照组使用精英大学选手的进攻强度，当前用力、胶皮与线路由仿真指定。');
      } else note('此来球的旋转与实验的上旋、下旋分组不匹配。');
      if(['forehandSpeedRef','backhandSpeedRef'].includes(active.presetKey)) {
        note('此预设按直线列的出球速度调参。其与研究值的接近程度不能用于独立验证。');
        row('触球时拍心速度',P.vec.length(active.racketVelocity).toFixed(1)+' m/s','—');
        note(selected==='drive'?'文献直线组拍头峰速为 17.18 ± 0.73 m/s。模型显示触球瞬间拍心的平移速度，测点和时刻不同。':'文献直线组拍头峰速为 14.62 ± 1.45 m/s。模型显示触球瞬间拍心的平移速度，测点和时刻不同。');
        if(timing.before<data.profiles[selected].pre)note('模拟前挥时长受当前拍速和固定肩位的可用臂展限制。');
      }
    }
    if(hit && (selected==='smash' || selected==='lob')) {
      if(selected==='smash') {
        row('触球时球心距地',(active.before.p[2]+P.TABLE.height).toFixed(2)+' m','教练建议略高于眼睛');
      } else {
        const v=active.racketVelocity;
        row('触球时挥拍仰角',(Math.atan2(v[2],Math.hypot(v[0],v[1]))*180/Math.PI).toFixed(1)+'°','教练建议以向上挥拍为主');
      }
      note('当前高度和角度是仿真读数，教练资料提供定性的技术参照。');
    }
    const group=data.cadence[selected];
    if(group) {
      const [q1,med,q3]=group.ms;
      row('上一拍至本拍',previousHit && hit?ms(active.t-previousHit.t):'—',med+' ms ('+q1+'–'+q3+')');
      note('视频标注 · '+group.n+' 拍 / '+group.clips+' 场。参考值为中位数，括号为四分位范围；每帧 8.33 ms。');
      if(!previousHit) note('此球缺少对手触拍时刻，无法计算两拍间隔。');
    }
    if(!hit)note('此设定未触球，动作时相以设定的击球时刻为零。');
    if(hit && !body.childElementCount)note('此技术缺少相同时刻、相同指标的实球数值，见资料说明。');
    body.closest('table').hidden=!body.childElementCount;
  }
  function capturedPose(time,anchor) {
    const q=capture.orientation(selected,time/(time<0?timing.before:timing.after));
    const world=v=>v.map((_,i)=>anchor.right[i]*v[0]+anchor.up[i]*v[1]+anchor.normal[i]*v[2]);
    const up=world(capture.rotate(q,[0,1,0])),normal=world(capture.rotate(q,[0,0,1]));
    return {origin:anchor.origin,up,normal,face:90+Math.asin(Math.max(-1,Math.min(1,normal[2])))*180/Math.PI};
  }
  function draw(value) {
    t=Math.min(timing.after,Math.max(-timing.before,value));
    slider.value=t; slider.style.setProperty('--pct',100*(t+timing.before)/(timing.before+timing.after)+'%');
    const ms=Math.round(t*1000);
    $('motion-clock').textContent=(ms>0?'+':'')+ms+' ms';
    slider.setAttribute('aria-valuetext',(recorded?'角速度峰':hasContact()?'触拍':'设定时刻')+(t>=0?'后 ':'前 ')+Math.abs(ms)+' 毫秒');
    const anchor=recorded?P.racketPose(active,0):null;
    const at=time=>recorded?capturedPose(time,anchor):P.clearRacketTable(P.racketPose(active,time),Math.abs(time));
    const pose=at(t);
    // Inspect either player's stroke from the same side of the table.
    const sign=active.side===1?-1:1, near=p=>[sign*p[0],sign*p[1],p[2]];
    const trail=[];
    for(let i=0;i<=44;i++) {
      const p=at(-timing.before+(t+timing.before)*i/44);
      trail.push(near(recorded?p.origin.map((v,j)=>v+.091*p.up[j]):p.origin));
    }
    window.RubberRallyScene.drawPhone($('motion-canvas'),{center:near(pose.origin),normal:near(pose.normal),up:near(pose.up)},trail);
    const rows=[[recorded?'峰值前':hasContact()?'触拍前':'设定时刻前',Math.round(timing.before*1000)+' ms'],[recorded?'峰值后':'随挥',Math.round(timing.after*1000)+' ms'],['当前拍面角',pose.face.toFixed(1)+'°']];
    const stats=$('motion-readouts');
    if(!stats.childElementCount) for(const [name] of rows) {
      const group=document.createElement('div');group.append(textNode('dt',name),textNode('dd',''));stats.append(group);
    }
    rows.forEach((row,i)=>{stats.children[i].firstChild.textContent=row[0];stats.children[i].lastChild.textContent=row[1];});
  }
  function tick(now) {
    const dt=previous===null?0:(now-previous)/1000;
    previous=now;
    draw(t+dt*.25);
    if(t>=timing.after) stop(); else animation=requestAnimationFrame(tick);
  }
  $('motion-play').addEventListener('click',()=>{
    if(animation){stop();return;}
    draw(-timing.before);
    $('motion-play').textContent='暂停';
    animation=requestAnimationFrame(tick);
  });
  slider.addEventListener('input',()=>{stop();draw(slider.valueAsNumber);});
  document.querySelector('.motion-stages').addEventListener('click',e=>{
    const phase=e.target.dataset.motionPhase;
    if(phase){stop();draw(phase==='back'?-timing.before:phase==='hit'?0:timing.after);}
  });
  nav.addEventListener('click',e=>{if(e.target.dataset.technique)select(e.target.dataset.technique);});
  $('motion-modes').addEventListener('click',e=>{if(e.target.dataset.motionMode)mode(e.target.dataset.motionMode==='capture');});
  for(const key of Object.keys({...examples,...singleExamples})) {
    const button=textNode('button',data.profiles[key].label);
    button.type='button';button.dataset.technique=key;nav.append(button);
  }
  for(const opener of document.querySelectorAll('[data-open-motion]')) opener.addEventListener('click',()=>{
    const detail={hit:null};
    document.dispatchEvent(new CustomEvent('rubberbox:inspect-motion',{detail}));
    liveHit=detail.hit;livePrevious=detail.previous;
    dialog.showModal();dialog.scrollTop=0;
    const current=typeOf(liveHit);
    select(data.profiles[current]?current:selected||'loop');
  });
  window.addEventListener('rubberbox:language',()=>{
    if(dialog.open && active)draw(t);
  });
  dialog.addEventListener('close',stop);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)stop();});
  window.addEventListener('hashchange',()=>{if(dialog.open)dialog.close();});
})();
