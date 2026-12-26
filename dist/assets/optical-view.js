(() => {
  'use strict';
  const i18n=window.RubberI18n;
  const F=window.RubberOptical,P=window.RubberPhysics,$=id=>document.getElementById(id);
  const selector=$('optical-case'),form=$('optical-form'),chart=$('optical-chart');
  let track=[],comparison=null,fileVersion=0,environment=P.defaults,applyTable;
  const rotate=([x,y,z])=>[-y,x,z];
  function reset() {
    comparison=null;
    $('optical-result').hidden=true;
    $('optical-error').hidden=true;
    $('optical-applied').hidden=true;
  }
  function displayError(message) {
    reset();$('optical-error').hidden=false;$('optical-error').textContent=i18n.t(message);
  }
  function update(selection,w) {
    const useLocal=selector.value==='local' && $('optical-use-environment').checked;
    const settings=useLocal?environment:P.defaults;
    const refine=selector.value==='local' && $('optical-refine').checked;
    track=selection;comparison=F.compare(track,w,settings,{refine});
    $('optical-environment').textContent='ρ '+settings.air.toFixed(3)+' kg/m³  ·  e '+settings.tableE.toFixed(3)+'  ·  μ '+settings.tableMu.toFixed(2);
    $('optical-result').hidden=false;
    $('optical-error').hidden=true;
    const format=value=>(100*value).toFixed(1)+' cm';
    $('optical-landing').textContent=comparison.landingError===null?i18n.t(comparison.observedBounce?'预测未碰台':'实测未识别落台'):format(comparison.landingError);
    $('optical-post').textContent=comparison.postError===null?i18n.t('该时刻缺少可比位置'):format(comparison.postError);
    showCalibration();
    draw();
  }
  function showCalibration() {
    const m=comparison.measurement;
    $('optical-calibration').hidden=!m;
    if(!m) return;
    $('optical-estimate').hidden=!m.ok;
    const timing=m.ok?'已用帧间接触时刻对照。':comparison.observedBounce?'沿用最低采样帧对照。':'';
    const initial=comparison.refined?'初速已按曲率修正。':'初速沿用线性估计。';
    $('optical-quality').textContent=i18n.t(initial)+' '+i18n.t(timing)+(m.ok?'':' '+i18n.t(m.reason));
    if(!m.ok) return;
    $('optical-contact').textContent=(m.t*1000).toFixed(1)+' ms';
    $('optical-rms').textContent=(m.rms*1000).toFixed(2)+' mm';
    $('optical-e').textContent=m.tableE.toFixed(3);
    $('optical-mu').textContent=m.tableMu===null?i18n.t('滑动证据不足，保留原值'):m.tableMu.toFixed(2);
    $('optical-apply').textContent=i18n.t(m.tableMu===null?'只将 e 应用到当前单球实验':'将 e 和 μ 应用到当前单球实验');
    $('optical-applied').textContent=i18n.t($('optical-use-environment').checked?
      '已应用到当前单球实验。用这条球路重新计算的误差只反映拟合效果。':
      '已应用到当前单球实验。上方对照保留默认环境，勾选使用单球参数后可用另一条球路验证。');
    $('optical-apply').disabled=!applyTable || !$('optical-applied').hidden;
  }
  $('optical-apply').addEventListener('click',()=>{
    const m=comparison?.measurement;
    if(!m?.ok || !applyTable || selector.value!=='local') return;
    environment=applyTable({tableE:Number(m.tableE.toFixed(3)),tableMu:m.tableMu===null?null:Number(m.tableMu.toFixed(2))});
    $('optical-applied').hidden=false;
    // Keep the chosen air density. A change of air would also refit the arcs.
    if($('optical-use-environment').checked) update(track,comparison.initial.w);
    else showCalibration();
  });
  function choose() {
    fileVersion++;reset();
    form.hidden=selector.value!=='local';
    if(!form.hidden) return;
    const record=window.RubberOpticalSamples[selector.value];
    update(record.rows.map(([t,...p])=>({t,p:rotate(p)})),rotate(record.spin));
  }
  form.addEventListener('input',()=>{fileVersion++;reset();});
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    reset();
    const version=++fileVersion,file=$('optical-file').files[0];
    try {
      if(!file || file.size>=1e6) throw Error('请选择小于 1 MB 的 CSV。');
      const w=['wx','wy','wz'].map(k=>form.elements[k].valueAsNumber*2*Math.PI);
      const csv=await file.text();if(version!==fileVersion) return;
      update(F.parseTrack(csv,$('optical-rest-z').valueAsNumber/1000),w);
    } catch(error) {if(version===fileVersion) displayError(error.message);}
  });
  function draw() {
    if(!comparison || !chart.clientWidth || !$('optical-dialog').open) return;
    const width=chart.clientWidth,height=chart.clientHeight,d=Math.min(window.devicePixelRatio||1,3);
    chart.width=Math.round(width*d);chart.height=Math.round(height*d);
    const ctx=chart.getContext('2d');ctx.scale(d,d);
    const measured=track.filter(s=>s.t<=comparison.end+1e-8),predicted=comparison.path;
    const t=P.TABLE;
    for(const [panel,axis] of [2,1].entries()) {
      const top=panel*height/2,low=axis===2?0:-t.halfWidth,high=axis===2?.30:t.halfWidth;
      const points=measured.concat(predicted);
      const xmin=Math.min(-t.halfLength,...points.map(s=>s.p[0])),xmax=Math.max(t.halfLength,...points.map(s=>s.p[0]));
      const ymin=Math.min(low,...points.map(s=>s.p[axis])),ymax=Math.max(high,...points.map(s=>s.p[axis]));
      const scale=Math.min((width-46)/(xmax-xmin),(height/2-32)/(ymax-ymin));
      const X=x=>width/2+(x-(xmin+xmax)/2)*scale;
      const Y=y=>top+height/4+5-(y-(ymin+ymax)/2)*scale;
      ctx.fillStyle='#394b41';ctx.font='12px system-ui';ctx.textAlign='left';
      ctx.fillText((axis===2?'X–Z':'X–Y')+' (m)',7,top+15);
      ctx.fillStyle='#dce7d8';ctx.strokeStyle='#859783';ctx.lineWidth=1;
      if(axis===1) {
        ctx.fillRect(X(-t.halfLength),Y(t.halfWidth),2*t.halfLength*scale,2*t.halfWidth*scale);
        ctx.strokeRect(X(-t.halfLength),Y(t.halfWidth),2*t.halfLength*scale,2*t.halfWidth*scale);
      } else {
        ctx.beginPath();ctx.moveTo(X(-t.halfLength),Y(0));ctx.lineTo(X(t.halfLength),Y(0));ctx.stroke();
      }
      ctx.strokeStyle='#267168';ctx.lineWidth=2;ctx.beginPath();
      predicted.forEach((s,i)=>i?ctx.lineTo(X(s.p[0]),Y(s.p[axis])):ctx.moveTo(X(s.p[0]),Y(s.p[axis])));ctx.stroke();
      measured.forEach((s,i)=>{
        ctx.beginPath();ctx.arc(X(s.p[0]),Y(s.p[axis]),i<7?2.7:1.7,0,2*Math.PI);
        if(i<7){ctx.lineWidth=1;ctx.strokeStyle='#544c40';ctx.stroke();}
        else {ctx.fillStyle='#a55732';ctx.fill();}
      });
    }
  }
  selector.addEventListener('change',choose);
  new ResizeObserver(draw).observe(chart);
  window.addEventListener('rubberbox:language',()=>{if(comparison) update(track,comparison.initial.w);});
  window.RubberOpticalView={refresh(settings,apply){
    if(settings.air!==environment.air || settings.tableE!==environment.tableE || settings.tableMu!==environment.tableMu)
      $('optical-applied').hidden=true;
    environment=settings;applyTable=apply;
    if(selector.value!=='local') choose();
    else if(comparison) update(track,comparison.initial.w);
  }};
})();
