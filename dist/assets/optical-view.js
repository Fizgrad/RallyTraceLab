(() => {
  'use strict';
  const i18n=window.RubberI18n;
  const F=window.RubberOptical,P=window.RubberPhysics,$=id=>document.getElementById(id);
  const selector=$('optical-case'),form=$('optical-form'),chart=$('optical-chart');
  let track=[],comparison=null,fileVersion=0,environment=P.defaults;
  const rotate=([x,y,z])=>[-y,x,z];
  function reset() {
    comparison=null;
    $('optical-result').hidden=true;
    $('optical-error').hidden=true;
  }
  function displayError(message) {
    reset();$('optical-error').hidden=false;$('optical-error').textContent=i18n.t(message);
  }
  function update(selection,w) {
    const useLocal=selector.value==='local' && $('optical-use-environment').checked;
    const settings=useLocal?environment:P.defaults;
    track=selection;comparison=F.compare(track,w,settings);
    $('optical-environment').textContent='ρ '+settings.air.toFixed(3)+' kg/m³  ·  e '+settings.tableE.toFixed(3)+'  ·  μ '+settings.tableMu.toFixed(2);
    $('optical-result').hidden=false;
    $('optical-error').hidden=true;
    const format=value=>(100*value).toFixed(1)+' cm';
    $('optical-landing').textContent=comparison.landingError===null?i18n.t(comparison.observedBounce?'预测未碰台':'实测未识别落台'):format(comparison.landingError);
    $('optical-post').textContent=comparison.postError===null?i18n.t('该时刻缺少可比位置'):format(comparison.postError);
    draw();
  }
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
    const version=++fileVersion,file=$('optical-file').files[0];
    try {
      if(!file || file.size>=1e6) throw Error('请选择小于 1 MB 的 CSV。');
      const w=['wx','wy','wz'].map(k=>form.elements[k].valueAsNumber*2*Math.PI);
      const csv=await file.text();if(version!==fileVersion) return;
      update(F.parseTrack(csv),w);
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
  window.RubberOpticalView={refresh(settings){
    environment=settings;
    if(selector.value!=='local') choose();
    else if(comparison) update(track,comparison.initial.w);
  }};
})();
