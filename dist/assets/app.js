(() => {
  'use strict';
  const P=window.RubberPhysics,S=window.RubberScene,Spin=window.RubberSpin;
  const $=id=>document.getElementById(id);
  const icon=(name,extra='')=>'<svg aria-hidden="true" class="ic '+extra+'"><use href="#i-'+name+'"/></svg>';
  const clamp=P.vec.clamp;
  const fields={
    sponge:['海绵厚度',0,2.5,0.1,'mm','0.0 mm','2.5 mm'],
    spongeHard:['海绵硬度',10,90,0.1,'ASKER C','10 · 较软','90 · 较硬'],
    sheet:['面胶厚度',0.3,1.8,0.05,'mm'],sheetHard:['面胶胶料硬度',20,80,1,'Shore A','20 · 较软','80 · 较硬'],
    pipLength:['颗粒长度',0.3,2.2,0.05,'mm'],diameter:['颗粒直径',0.7,2.6,0.05,'mm'],
    gap:['颗粒净间距',0.2,2,0.05,'mm'],pipHard:['颗粒胶料硬度',20,80,1,'Shore A','20 · 较软','80 · 较硬'],
    face:['触球拍面角',40,135,1,'°','前倾','后仰'],swing:['挥拍速度',0,18,0.1,'m/s'],
    faceBack:['引拍拍面偏角',-35,35,1,'°','更前倾','更后仰'],faceFollow:['随挥拍面偏角',-35,35,1,'°','更前倾','更后仰'],
    pipDwell:['假定触球时长',0.4,3,0.1,'ms'],
    swingLift:['挥拍仰角',-80,85,1,'°','向下','向上'],bladeEI:['底板抗弯刚度 EI',1,14,0.1,'N·m²','1.0 · 易弯曲','14.0 · 难弯曲'],
    faceYaw:['拍面水平朝向',-55,55,1,'°'],swingYaw:['挥拍水平朝向',-65,65,1,'°'],
    playerX:['站位 X',-6.37,0,.01,'m','远台','球网'],playerY:['站位 Y',-2,2,.01,'m'],playerHeight:['击球人身高',120,220,1,'cm'],
    reachForward:['触球点向前偏移',-.4,1.5,.005,'m'],reachAcross:['触球点横向偏移',-1.5,1.5,.005,'m'],reachVertical:['触球点相对肩高',-1.1,.9,.005,'m'],
    get contactHeight() {
      const z=P.playerGeometry(config).shoulder[2], [,lower,upper]=this.reachVertical;
      return ['击球点高度',Math.ceil((z+lower)*1000-1e-8)/10,Math.floor((z+upper)*1000+1e-8)/10,.1,'cm','台面下','台面上'];
    },
    incoming:['来球速度',1,25,0.1,'m/s'],elevation:['来球仰角',-50,50,1,'°','下降','上升'],
    approach:['来球水平角',-60,60,1,'°'],spin:['来球转速',0,160,1,'r/s'],
    spinAxis:['旋转轴方位角',-180,180,1,'°'],axialTilt:['轴向倾角',-90,90,1,'°'],
    measuredE:['法向恢复系数',0,1,0.01,''],measuredMu:['摩擦系数',0,1.65,0.01,''],
    measuredEt:['切向恢复系数',-1,1,0.01,''],air:['空气密度',0.65,1.4,0.001,'kg/m³'],
    tableE:['球台法向恢复系数',0.45,0.97,0.001,''],tableMu:['球台动摩擦系数',0.02,0.6,0.01,'']
  };
  const choices={
    surface:['胶面特性',{low:'低摩擦',grip:'涩性',tacky:'黏性'}],
    top:['颗粒顶部形状',{flat:'平顶',round:'圆顶',taper:'锥台'}],
    texture:['颗粒表面',{smooth:'光面',ribbed:'条纹',dotted:'点纹'}]
  };
  const statuses={in:'对方台内',own:'己方落台',net:'触网 · 后续未判定',out:'出界',edgeSide:'触及台侧',miss:'未形成击球',unfinished:'尚未落地',invalidPlacement:'位置冲突'};
  const placementIssues={stance:'脚心在球台占地内，请移至端线后或台侧。',floor:'击球点与地面重叠，请提高触球点。',table:'击球点与台板重叠，请调整站位或伸拍位置。',net:'击球点与球网重叠，请移动击球点。'};
  const reachKeys=['reachForward','reachAcross','reachVertical'];
  const requestedPreset=new URLSearchParams(location.search).get('preset');
  let lastPreset=Object.hasOwn(P.presets,requestedPreset)?requestedPreset:'loop';
  let config=P.makePreset(lastPreset),tab='rubber',chartMode='height';
  let videoExperiment=null;
  let sim,time=0,playing=false,lastFrame=null,animation=0,pending=0,manualPosition=false;
  const detailsOpen=new Set();
  let replacingControls=false;
  let poseToInspect=null,momentumLimit=1;
  const court=new S.Court($('court'),()=>updateViewButtons());
  const comparison=window.RubberComparison.create({
    fields,choices,statuses,setOverlay:sim=>court.setReference(sim),flush:()=>{if(pending) refresh(false);}
  });
  const fmt=(value,step)=>Number(value).toFixed((String(step).split('.')[1]||'').length);
  const videoMessage=document.createElement('p');
  videoMessage.id='single-video-source';videoMessage.hidden=true;
  $('preset-summary').after(videoMessage);
  function showVideoSource() {
    const src=config.videoSource;
    videoMessage.hidden=!src;
    if(!src) return;
    const t=window.RubberI18n.t;
    const notes=[src.name,src.start.toFixed(3)+'–'+src.end.toFixed(3)+' s',
      t(src.accepted?'物理拟合':'估计球路'),t('实验击球时刻')+' '+src.strikeTime.toFixed(3)+' s'];
    if(!src.identifiable) notes.push(src.choice?t('旋转候选')+' '+src.choice:t('旋转采用回放候选'));
    if(src.estimatedLead) notes.push(t('落台前段为估计'));
    if(src.halfTurn) notes.push(t('已绕台面竖直轴转向近方接球'));
    if(src.shifted) notes.push(t('已移至邻近可挥拍位置'));
    if(!config.videoIncoming) notes.push(t('来球已手动调整'));
    const back=document.createElement('a');back.href='#video';back.textContent=t('返回视频重建');
    videoMessage.replaceChildren(document.createTextNode(notes.filter(Boolean).join(' · ')+' · '),back);
  }
  function fieldValue(key) {
    if(key==='contactHeight') return P.playerGeometry(config).contact[2]*100;
    return reachKeys.includes(key)?P.playerGeometry(config)[key]:config[key];
  }
  function field(key) {
    const [name,defaultMin,defaultMax,step,unit,lo,hi]=fields[key],value=fieldValue(key),digits=(String(step).split('.')[1]||'').length;
    const min=value<defaultMin?Number((Math.floor(value/step)*step).toFixed(digits)):defaultMin;
    const max=value>defaultMax?Number((Math.ceil(value/step)*step).toFixed(digits)):defaultMax;
    const left=lo??(fmt(min,step)+(unit?' '+unit:'')),right=hi??(fmt(max,step)+(unit?' '+unit:''));
    const charWidth=Math.max(String(min.toFixed(digits)).length,String(max.toFixed(digits)).length);
    return '<div class="field"><div class="field-top"><label for="range-'+key+'">'+name+'</label><label class="number-box">'+
      '<input type="number" inputmode="'+(min<0?'text':'decimal')+'" step="'+step+'" min="'+min+'" max="'+max+'" data-number="'+key+'" aria-label="'+name+'数值'+(unit?'（'+unit+'）':'')+'" value="'+fmt(value,step)+'" style="width:'+charWidth+'ch">'+
      (unit?'<span>'+unit+'</span>':'')+'</label></div><input id="range-'+key+'" type="range" min="'+min+'" max="'+max+'" step="'+step+'" value="'+value+'" data-range="'+key+'" style="--pct:'+((value-min)/(max-min)*100)+'%"><div class="scale-labels" aria-hidden="true"><span>'+left+'</span><span>'+right+'</span></div></div>';
  }
  function choice(key) {
    const [label,options]=choices[key];
    return '<div class="choices"><span class="choice-title" id="label-'+key+'">'+label+'</span><div class="choices-row" role="group" aria-labelledby="label-'+key+'">'+Object.entries(options).map(([v,t])=>'<button data-choice="'+key+'" data-value="'+v+'" aria-pressed="'+(config[key]===v)+'">'+t+'</button>').join('')+'</div></div>';
  }
  function detail(id,name,ico,contents,tag='') {
    return '<details data-detail="'+id+'" '+(detailsOpen.has(id)?'open':'')+'><summary>'+icon(ico)+name+tag+icon('chevron','down')+'</summary><div class="detail-content">'+contents+'</div></details>';
  }
  function materialPicker() {
    const m=P.materials[config.rubber];
    return '<label class="material-picker"><span class="mat-copy"><span class="mat-label">胶皮类型</span><span class="mat-name">'+m.name+icon('chevron')+'</span><span class="mat-kind" lang="en">'+m.english+'</span></span><canvas id="material" aria-hidden="true"></canvas><select id="rubber-type" aria-label="胶皮类型">'+Object.entries(P.materials).map(([k,m])=>'<option value="'+k+'" '+(k===config.rubber?'selected':'')+'>'+m.name+' · '+(m.inward?'颗粒向内':'颗粒向外')+'</option>').join('')+'</select></label>';
  }
  // Packaging grades are specific to a manufacturer and formulation. Store
  // the user's two-point comparison only while this material remains selected.
  const makerKeys=['grade','lowerGrade','lowerC','upperGrade','upperC'];
  let makerDraft={},makerApplied=false;
  function resetMaker() {
    makerDraft={};makerApplied=false;detailsOpen.delete('maker');
  }
  function makerComparison() {
    const number=(key,label,limits='')=>'<label>'+label+'<input type="number" inputmode="decimal" step="any" '+limits+' required data-maker="'+key+'"></label>';
    const points=['lower','upper'].map((key,i)=>'<fieldset class="maker-point"><legend>参照 '+(i+1)+'</legend>'+
      number(key+'Grade','包装度数（°）')+number(key+'C','实测 ASKER C','min="10" max="90"')+'</fieldset>').join('');
    return '<p class="help-text maker-reference" id="sponge-reference"></p><details class="maker-panel" data-detail="maker" '+(detailsOpen.has('maker')?'open':'')+
      '><summary>按厂家包装度数输入'+icon('chevron','down')+'</summary><form class="maker-form" id="maker-form" novalidate>'+
      '<p class="help-text">填写同一厂家、同一系列的两个包装度数，以及它们在同一条件下实测的 ASKER C 读数。</p>'+
      '<label>包装标尺<select data-maker="scale"><option value="german">德系标称度数</option><option value="dhs">红双喜标称度数</option><option value="butterfly">蝴蝶标称度数</option><option value="other">其他厂家标称度数</option></select></label>'+
      '<div class="maker-points">'+points+'</div>'+number('grade','当前海绵包装度数（°）')+
      '<output id="maker-result" role="status" aria-live="polite"></output><button class="maker-apply" id="maker-apply" type="submit">应用到海绵硬度</button></form></details>';
  }
  function syncSpongeControls() {
    const input=$('range-spongeHard');if(!input) return;
    const ox=config.sponge===0;
    input.closest('.field').hidden=ox;input.disabled=ox;document.querySelector('[data-number="spongeHard"]').disabled=ox;
    $('maker-form').parentElement.hidden=ox;
    const note=$('sponge-reference');
    note.textContent=ox?'OX 无海绵，海绵硬度不参与计算。':
      ['05','06'].includes(config.sample)?'Grass D.TecS 配海绵版厂家标称 47.5°。': '';
    note.hidden=!note.textContent;
  }
  function makerResult() {
    const form=$('maker-form'),value=key=>form.querySelector('[data-maker="'+key+'"]').valueAsNumber;
    const all=makerKeys.map(value),[grade,lo,loC,hi,hiC]=all;
    if(all.some(v=>!Number.isFinite(v))) return {text:'填齐两个参照点和当前包装度数后，可在两点之间插值。'};
    if(lo>=hi || loC>=hiC) return {error:true,text:'参照 2 的包装度数和实测硬度均须高于参照 1。'};
    if(loC<10 || hiC>90) return {error:true,text:'实测读数须在 10–90 ASKER C 之间。'};
    if(grade<lo || grade>hi) return {error:true,text:'当前包装度数超出参照区间（'+lo+'°–'+hi+'°）。'};
    const result=Number((loC+(hiC-loC)*(grade-lo)/(hi-lo)).toFixed(1));
    return {result,text:(makerApplied?'已应用 ':'插值估算 ')+result.toFixed(1)+' ASKER C'};
  }
  function updateMaker() {
    const result=makerResult(),output=$('maker-result');
    output.textContent=result.text;output.classList.toggle('maker-error',!!result.error);
    $('maker-apply').disabled=result.result===undefined || makerApplied || config.sponge===0;
  }
  function bindMaker() {
    const form=$('maker-form');if(!form) return;
    form.querySelectorAll('[data-maker]').forEach(el=>{
      if(makerDraft[el.dataset.maker]!==undefined) el.value=makerDraft[el.dataset.maker];
    });
    function remember(e) {
      const el=e.target,key=el.dataset.maker;if(!key) return;
      if(makerDraft[key]===el.value) return;
      if(key==='scale') {
        makerDraft={};
        form.querySelectorAll('input').forEach(n=>{n.value='';});
      }
      makerDraft[key]=el.value;makerApplied=false;updateMaker();
    }
    form.addEventListener('input',remember);form.addEventListener('change',remember);
    form.addEventListener('submit',e=>{
      e.preventDefault();const result=makerResult();
      if(config.sponge===0 || result.result===undefined) return;
      setValue('spongeHard',result.result);makerApplied=true;updateMaker();
    });
    syncSpongeControls();updateMaker();
  }
  const spinModes={top:'上旋',back:'下旋',left:'左侧旋',right:'右侧旋',axial:'轴旋',none:'不转',mixed:'混合旋转'};
  function spinMode() {
    if(config.spin===0) return 'none';
    if(Math.abs(config.axialTilt)===90) return 'axial';
    if(config.axialTilt!==0) return 'mixed';
    if(Math.abs(config.spinAxis)===180) return 'back';
    return {0:'top',90:'left','-90':'right'}[config.spinAxis]||'mixed';
  }
  function spinSelect() {
    const active=spinMode();
    return '<label class="select-field"><span class="select-label">旋转类型</span><select id="spin-mode">'+Object.entries(spinModes).map(([v,t])=>'<option value="'+v+'" '+(active===v?'selected':'')+(v==='mixed'?' disabled':'')+'>'+t+'</option>').join('')+'</select></label>';
  }
  function sampleSelect() {
    return '<label class="sample-select"><span class="choice-title">实验参考样品</span><select id="sample-select" aria-label="实验参考样品">'+
      (!config.sample?'<option value="" selected disabled>生胶 · 等效材料估算</option>':'')+
      Object.keys(P.references).sort().map(id=>{
        const [type,name,blade,thickness]=P.references[id];
        return '<option value="'+id+'" '+(config.sample===id?'selected':'')+'>'+P.materials[type].name+' · '+name+' / '+blade+' · '+(thickness===0?'OX 无海绵':thickness+' mm')+'</option>';
      }).join('')+'</select></label><p class="help-text sample-help">选择样品会载入实验对应的套胶、海绵厚度和底板。海绵、胶料硬度与底板刚度的起始值为模型假设。</p>';
  }
  function renderPanel() {
    document.querySelectorAll('[data-tab]').forEach(b=>{const yes=b.dataset.tab===tab;b.setAttribute('aria-selected',yes);b.tabIndex=yes?0:-1;});
    $('control-content').setAttribute('aria-labelledby','tab-'+tab);
    let html='';
    if(tab==='rubber') {
      const geo=['sheet','sheetHard','pipLength','diameter','gap','pipHard'].map(field).join('')+choice('top')+choice('texture');
      const cal=sampleSelect()+'<div id="contact-summary" class="contact-summary"></div><label class="toggle-row"><input type="checkbox" id="use-measured" '+(config.calibrated?'checked':'')+'>固定接触系数</label><p class="help-text">开启时保留当前模型的完整系数。可再手动输入独立测量值；更改入射速度后，固定系数仍保持原值。</p><div id="measured-inputs" '+(config.calibrated?'':'hidden')+'>'+['measuredE','measuredMu','measuredEt'].map(field).join('')+'</div>';
      const pips=config.rubber==='long'?$('pip-template').innerHTML:'';
      const dwell=config.rubber==='long'?field('pipDwell'):'';
      html=materialPicker()+pips+field('sponge')+field('spongeHard')+makerComparison()+choice('surface')+'<div class="details-stack">'+detail('geometry','面胶与颗粒结构','grid',geo+dwell)+detail('calibration','碰撞标定','target',cal,'<span class="model-tag" id="cal-label">'+P.coefficientBasis(config)+'</span>')+'</div>';
    }else if(tab==='racket'){
      html=$('pose-template').innerHTML+field('face')+field('faceYaw')+field('swing')+field('swingLift')+'<div class="details-stack">'+detail('stroke-pose','引拍与随挥','paddle',field('faceBack')+field('faceFollow')+'<p class="help-text">偏角以触球拍面为基准。负值使拍面前倾，正值使拍面后仰。</p>')+detail('strike','挥拍方向与击球位置','target',field('swingYaw')+'<button type="button" class="text-button" id="edit-stance">调整击球点高度与位置 →</button>')+detail('blade','底板','layers',field('bladeEI')+'<p class="help-text">EI 对应底板中心 15 mm 宽纵向试条的抗弯刚度。</p>')+'</div>';
    }else if(tab==='incoming'){
      html=field('incoming')+field('elevation')+spinSelect()+field('spin')+'<div class="details-stack">'+detail('incoming-angles','来球方向与旋转轴','angle',field('approach')+field('spinAxis')+field('axialTilt')+'<p class="help-text">轴向倾角为 0° 时，方位角 0° 为上旋，±180° 为下旋，±90° 为侧旋。轴向倾角 ±90° 时，球绕飞行方向自旋。</p>')+'</div>';
      if(config.videoSource) {
        const {start,end,strikeTime,choice}=config.videoSource;
        const {flights,selectedIndex}=videoExperiment.payload;
        const alternatives=flights[selectedIndex].alternatives || [];
        const spinChoices=alternatives.length?
          '<label class="select-field"><span class="select-label">近似等效的来球旋转</span><select id="single-video-spin">'+
          '<option value="0">回放采用值</option>'+alternatives.map(({topRps,sideRps},i)=>
            '<option value="'+(i+1)+'" '+(choice===i+1?'selected':'')+'>'+(i+1)+' · '+topRps.toFixed(1)+' / '+sideRps.toFixed(1)+' r/s</option>').join('')+
          '</select></label><p class="help-text">依次为上旋和侧旋。切换候选会同时更新球心、速度和旋转。</p>':'';
        const options=Object.entries(P.presets).map(([key,shot])=>'<option value="'+key+'" '+(key===config.presetKey?'selected':'')+'>'+shot.name+'</option>');
        html='<label class="select-field"><span class="select-label">接这记来球的技术</span><select id="single-video-technique">'+options.join('')+'</select></label>'+
          spinChoices+'<div class="field"><div class="field-top"><label for="single-strike-time">视频中的实验击球时刻</label><output id="single-strike-readout" for="single-strike-time">'+strikeTime.toFixed(3)+' s</output></div>'+
          '<input type="range" id="single-strike-time" min="'+start+'" max="'+end+'" step="any" value="'+strikeTime+'"><div class="scale-labels"><span>'+start.toFixed(3)+' s</span><span>'+end.toFixed(3)+' s</span></div></div>'+html;
      }
    }else{
      const stance=['playerX','playerY','playerHeight',...reachKeys].map(field).join('');
      html=field('contactHeight')+'<p class="help-text">触球瞬间的球心高度，以台面为 0 cm。</p>'+
        '<p id="stance-warning" class="position-warning" hidden></p><div class="details-stack">'+
        detail('world-contact','触球坐标','target',$('stance-template').innerHTML+$('world-contact-template').innerHTML)+
        detail('reach','站位与伸拍偏移','paddle',stance+'<p class="help-text">前后与横向偏移从脚心量起，竖直偏移从参考肩高量起。向前指向对方球台。</p>')+'</div>';
    }
    // Removing a focused number field fires focusout on the old preset.
    replacingControls=true;
    $('control-content').innerHTML=html;
    replacingControls=false;
    if(tab==='incoming'){
      const note=document.createElement('p');note.className='help-text';note.id='incoming-history-note';
      $('control-content').prepend(note);updateIncomingHistoryNote();
    }
    $('control-content').querySelectorAll('details').forEach(d=>d.addEventListener('toggle',()=>{if(d.open) detailsOpen.add(d.dataset.detail);else detailsOpen.delete(d.dataset.detail);}));
    bindMaker();syncMaterial();updateContactSummary();updatePoseInspector();updatePipInspector();updatePlayerInspector();
  }
  function updatePlayerInspector() {
    const g=P.playerGeometry(config);
    $('stance-depth').textContent=window.RubberI18n.endLineOffset(P.endLineDistance(g.feet));
    $('contact-depth').textContent=window.RubberI18n.endLineOffset(P.endLineDistance(g.contact));
    $('contact-depth-label').textContent=sim&&!sim.hit.hit?'设定球心距端线':'击球点距端线';
    if(!$('stance-coords')) return;
    const fmt3=p=>p.map((v,i)=>'XYZ'[i]+' '+v.toFixed(3)).join('　');
    $('stance-coords').textContent=fmt3(g.contact)+' m';
    $('from-floor').textContent='距地 '+(g.contact[2]+P.TABLE.height).toFixed(3)+' m';
    $('stance-warning').hidden=!g.placementIssue&&!g.outsideReach;
    $('stance-warning').textContent=placementIssues[g.placementIssue]||(g.outsideReach?'击球点超出当前身高和站位估算的伸拍范围。':'');
    document.querySelectorAll('[data-world]').forEach((el,i)=>{if(document.activeElement!==el) el.value=Number(g.contact[i].toFixed(4));});
  }
  function poseTime(which) {
    if(which==='back') return sim.incoming[0].t;
    if(which==='follow') return Math.min(P.strokeTiming(sim.hit).after,court.endTime());
    return 0;
  }
  function updatePoseInspector() {
    if(!$('pose-pitch') || !sim) return;
    const pose=P.racketPose(sim.hit,time);
    $('pose-pitch').setAttribute('transform','rotate('+(90-pose.face)+' 39 25)');
    $('pose-yaw').setAttribute('transform','rotate('+(-pose.yaw)+' 39 25)');
    $('pose-angle').textContent=pose.face.toFixed(1)+'°';
    $('pose-heading').textContent=pose.yaw.toFixed(0)+'°';
  }
  function updatePipInspector() {
    if(!$('pip-inspector') || !sim) return;
    const peak=sim.hit.pipDeformation,hasPeak=!!peak;
    $('pip-empty').hidden=hasPeak;$('pip-section').hidden=!hasPeak;
    if(!hasPeak) return;
    const sensitivity=$('pip-sensitivity');
    if(sensitivity.displayedHit!==sim.hit) {
      const scenarios=[Math.max(.4,peak.dwellMs/2),Math.min(3,peak.dwellMs*2)];
      const values=scenarios.map(ms=>{
        const {pipDeformation}=P.materialResponse({...config,pipDwell:ms},sim.hit.normalSpeed,sim.hit.slip,true);
        return ms.toFixed(2)+' ms → '+pipDeformation.angleDeg.toFixed(1)+'°';
      });
      sensitivity.textContent='假定时长与峰值倾角　'+values.join(' / ');
      sensitivity.displayedHit=sim.hit;
    }
    const progress=Number($('pip-time').value)/100;
    const fraction=progress===0||progress===1?0:Math.sin(Math.PI*progress);
    const s=window.RubberPipDeformation.atLoad(peak,fraction),scale=43/s.lengthMm;
    const poly=sign=>s.centerline.map(([x,z])=>(34+sign*x*scale).toFixed(2)+','+(55-z*scale).toFixed(2)).join(' ');
    $('pip-shape').setAttribute('points',poly(1));
    $('pip-mirror').setAttribute('points',s.symmetric?poly(-1):'');
    $('pip-angle').textContent=s.angleDeg>=89.999?'90°（模型上限）':s.angleDeg.toFixed(0)+'°';
    $('pip-bend').textContent=s.tipDisplacementMm.toFixed(2)+' mm';
    $('pip-force').textContent='单颗受力　法向 '+s.normalForceN.toFixed(2)+' N · 切向 '+s.tangentialForceN.toFixed(2)+' N';
    $('pip-elapsed').textContent=(progress*s.dwellMs).toFixed(2)+' ms';
    $('pip-time').style.setProperty('--pct',(progress*100)+'%');
    $('pip-time').setAttribute('aria-valuetext',$('pip-elapsed').textContent);
    if(s.angleDeg<.01) $('pip-direction').textContent='颗粒直立';
    else if(s.symmetric || !peak.shearDirection) $('pip-direction').textContent='轴压屈曲，倒伏方向未定';
    else {
      const pose=P.racketPose(sim.hit,0),direction=peak.shearDirection;
      const azimuth=Math.atan2(P.vec.dot(direction,pose.right),P.vec.dot(direction,pose.up))*180/Math.PI;
      const directions=['↑ 拍头','↗ 拍头右侧','→ 拍面右侧','↘ 拍柄右侧','↓ 拍柄','↙ 拍柄左侧','← 拍面左侧','↖ 拍头左侧'];
      $('pip-direction').textContent='沿受力方向剖开　·　倒向'+directions[(Math.round(azimuth/45)+8)%8];
    }
  }
  function updateContactSummary() {
    const el=$('contact-summary');if(!el||!sim) return;
    const h=sim.hit;
    if(!h.hit) {
      el.textContent='未发生碰拍，无实测接触量。';
      return;
    }
    const evidence=h.referenceSamples.map(({id,weight})=>{
      const fit=window.RubberContactData.samples[id], [count,velocity,spin]=window.RubberContactBenchmark[id];
      const [minN,maxN,minS,maxS]=fit.range;
      return '<small><strong>#'+id+' · '+Number((100*weight).toFixed(2))+'%</strong> · <span>训练集法向速度范围</span> '+minN+'–'+maxN+' m/s · <span>滑速范围</span> '+minS+'–'+maxS+' m/s</small>'+
        '<small><span>原样品留出误差（向量差模长的平均值）</span> · n='+count+' · '+velocity.toFixed(3)+' m/s · '+spin.toFixed(3)+' r/s</small>';
    }).join('');
    const warning=h.beyondSample?'<small class="out-of-range"><span>当前入射条件超出参考样品的标定范围。</span> '+h.outsideSamples.map(id=>'#'+id).join(', ')+'</small>':'';
    el.innerHTML='<span>当前接触系数</span><b>eₙ '+h.response.e.toFixed(2)+'　μ '+h.response.mu.toFixed(2)+'　eₜ '+h.response.et.toFixed(2)+'</b><small>法向撞击 '+h.normalSpeed.toFixed(1)+' m/s · 切向滑速 '+h.slip.toFixed(1)+' m/s</small>'+warning+evidence+
      (evidence && P.coefficientBasis(config)!=='实验基准'?'<small>上述误差只适用于原样品；当前改装或固定系数的误差需另测。</small>':'');
  }
  function updateIncomingHistoryNote(){
    const el=$('incoming-history-note');if(!el || !sim) return;
    if(sim.incomingBoundary==='invalid') {el.textContent='调整击球点后可查看来球。';return;}
    if(sim.incomingBoundary==='video') {
      el.textContent='橙线取自视频拟合。选定时刻设为实验触拍零点，回球按当前拍面、挥速与器材重新计算。';return;
    }
    if(sim.incomingBoundary==='tableRim') {
      el.textContent='橙线回推至台面上沿。上沿碰撞缺少独立标定，更早的来球轨迹未重建。';return;
    }
    if(sim.incomingBoundary==='aeroLimit') {
      el.textContent='更早的来球将超出 30 m/s 的气动模型范围。橙线显示可反推的部分。';return;
    }
    const end={net:'球网',table:'上一次台板接触',floor:'地面',preview:'预览边界'}[sim.incomingBoundary];
    el.textContent='下方参数指触拍前一刻。'+(sim.incomingBounce?
      '橙线标出己方落台前后的来球，向前回推至'+end+'。':
      '按本组条件回推至'+end+'，这段轨迹未经过己方台面。');
  }
  function syncMaterial(){if($('material')) S.drawMaterial($('material'),config);}
  function custom(){
    $('preset').value='custom';
    $('preset-summary').textContent=config.videoSource?'视频来球 · 自定义击球条件':'自定义 · 基于「'+P.presets[lastPreset].name+'」调整';
    showVideoSource();
  }
  function syncField(key,origin) {
    const [name,min,max,step]=fields[key], v=fieldValue(key);
    const range=$('range-'+key), num=document.querySelector('[data-number="'+key+'"]');
    if(key==='contactHeight' && range){range.min=num.min=Math.min(min,v);range.max=num.max=Math.max(max,v);}
    if(range){range.value=v;range.style.setProperty('--pct',100*(v-Number(range.min))/(Number(range.max)-Number(range.min))+'%');}
    if(num && origin!==num) num.value=fmt(v,step);
    if(['spin','spinAxis','axialTilt'].includes(key)){if($('spin-mode')) $('spin-mode').value=spinMode();}
  }
  function clearCalibration() {
    if(!config.calibrated) return;
    config.calibrated=false;delete config.coefficientSource;
    if($('use-measured')) $('use-measured').checked=false;
    if($('measured-inputs')) $('measured-inputs').hidden=true;
    if($('cal-label')) $('cal-label').textContent='材料估算';
    $('notice').textContent='用材已变化，已恢复材料估算。';
  }
  function setValue(key,value,origin) {
    if(fieldValue(key)===value) return;
    if(['face','faceYaw','faceBack','faceFollow'].includes(key)) poseToInspect={faceBack:'back',faceFollow:'follow'}[key]||'hit';
    if(P.materialKeys.includes(key)||key==='bladeEI'||key==='pipDwell') clearCalibration();
    if(config.calibrated && key.startsWith('measured')) config.coefficientSource='manual';
    if(['incoming','elevation','approach','spin','spinAxis','axialTilt','playerX','playerY','playerHeight','contactHeight',...reachKeys].includes(key))
      delete config.videoIncoming;
    if(key==='contactHeight') {
      config.reachVertical=value/100-P.playerGeometry(config).shoulder[2];
      syncField('reachVertical');
    }else config[key]=value;
    custom();
    if(fields[key]) syncField(key,origin);
    if(key==='playerHeight'||key==='reachVertical') syncField('contactHeight');
    if(key==='sponge') {syncSpongeControls();if($('maker-form')) updateMaker();}
    if(key==='spongeHard') {makerApplied=false;if($('maker-form')) updateMaker();}
    if(P.materialKeys.includes(key)) syncMaterial();
    if($('cal-label')) $('cal-label').textContent=P.coefficientBasis(config);
    schedule();
  }
  function bindFields(parent) {
    parent.addEventListener('input',e=>{
      const el=e.target,key=el.dataset.range||el.dataset.number;
      if(!key) return;
      const v=el.valueAsNumber;
      if(Number.isFinite(v)&&el.validity.valid) setValue(key,v,el);
    });
    function commitNumber(el) {
      const key=el.dataset.number;
      if(!key || replacingControls) return;
      const min=Number(el.min),max=Number(el.max),step=Number(el.step);
      // Focusing then leaving a rounded display must preserve the underlying fit.
      if(el.value===fmt(fieldValue(key),step)) return;
      if(Number.isFinite(el.valueAsNumber)){
        const v=Number(fmt(clamp(min+Math.round((el.valueAsNumber-min)/step)*step,min,max),step));
        setValue(key,v,el);
      }
      el.value=fmt(fieldValue(key),step);
    }
    parent.addEventListener('change',e=>commitNumber(e.target));
    parent.addEventListener('focusout',e=>commitNumber(e.target));
    parent.addEventListener('keydown',e=>{if(e.key==='Enter' && e.target.dataset.number){commitNumber(e.target);e.target.blur();}});
  }
  bindFields($('control-content'));bindFields($('environment-inputs'));
  $('control-content').addEventListener('click',e=>{
    const b=e.target.closest('[data-inspect-pose]');
    if(b) jumpTo(poseTime(b.dataset.inspectPose));
    if(e.target.closest('#edit-stance')) chooseTab('player');
  });
  $('control-content').addEventListener('submit',e=>{
    if(e.target.id!=='world-contact-form') return;
    e.preventDefault();
    const g=P.playerGeometry(config),base=[g.feet[0],g.feet[1],g.shoulder[2]];
    const next=[...e.target.querySelectorAll('[data-world]')].map((el,i)=>el.valueAsNumber-base[i]);
    for(const [i,key] of reachKeys.entries()) {
      const [,lo,hi]=fields[key];
      if(!Number.isFinite(next[i])||next[i]<lo-1e-8||next[i]>hi+1e-8) {
        $('world-status').textContent='当前站位可设的 '+'XYZ'[i]+' 范围为 '+(base[i]+lo).toFixed(3)+' 至 '+(base[i]+hi).toFixed(3)+' m。';return;
      }
    }
    reachKeys.forEach((key,i)=>setValue(key,Number(next[i].toFixed(8))));
    $('world-status').textContent='已应用触球坐标。';
  });
  $('control-content').addEventListener('input',e=>{if(e.target.id==='pip-time') updatePipInspector();});
  $('control-content').addEventListener('click',e=>{
    const b=e.target.closest('[data-choice]'); if(!b) return;
    const key=b.dataset.choice;setValue(key,b.dataset.value);
    b.parentElement.querySelectorAll('button').forEach(x=>x.setAttribute('aria-pressed',x===b));
  });
  $('control-content').addEventListener('change',e=>{
    const el=e.target;
    if(el.id==='single-video-technique') {
      config=window.RubberSingleVideo.withTechnique(config,el.value);
      lastPreset=config.presetKey;resetMaker();custom();renderPanel();refresh(true);$('single-video-technique').focus();
    }else if(el.id==='single-strike-time' || el.id==='single-video-spin') {
      const {strikeTime,choice}=config.videoSource;
      const next=window.RubberSingleVideo.prepare(videoExperiment.payload,config,
        el.id==='single-strike-time'?el.valueAsNumber:strikeTime,el.id==='single-video-spin'?Number(el.value):choice);
      if(next) {
        config={...next,...currentEnvironment()};custom();renderPanel();refresh(true);
        $(el.id).focus();
      }
    }else if(el.id==='rubber-type') {
      resetMaker();clearCalibration();Object.assign(config,P.rubberDefaults(el.value));custom();renderPanel();$('rubber-type').focus();schedule();
    }else if(el.id==='sample-select'){
      resetMaker();Object.assign(config,P.referenceConfig(el.value));custom();renderPanel();$('sample-select').focus();schedule();
    }else if(el.id==='spin-mode'){
      const m=el.value;
      if(m==='none') setValue('spin',0);
      else {setValue('axialTilt',m==='axial'?90:0);setValue('spinAxis',{top:0,back:180,left:90,right:-90,axial:0}[m]);if(config.spin===0)setValue('spin',25);}
    }else if(el.id==='use-measured'){
      if(el.checked && !config.calibrated){
        const r=P.initialStates(config).response;
        config.coefficientSource='model';
        for(const [key,value] of [['measuredE',r.e],['measuredMu',r.mu],['measuredEt',r.et]]) {
          config[key]=value;syncField(key);
        }
      }
      config.calibrated=el.checked;custom();$('measured-inputs').hidden=!el.checked;$('cal-label').textContent=P.coefficientBasis(config);schedule();
    }
  });
  function chooseTab(id) {tab=id;renderPanel();}
  const tabButtons=[...document.querySelectorAll('[data-tab]')];
  tabButtons.forEach((b,i)=>{
    b.addEventListener('click',()=>chooseTab(b.dataset.tab));
    b.addEventListener('keydown',e=>{
      const n=tabButtons.length,index={ArrowLeft:(i+n-1)%n,ArrowRight:(i+1)%n,Home:0,End:n-1}[e.key];
      if(index===undefined) return;e.preventDefault();chooseTab(tabButtons[index].dataset.tab);tabButtons[index].focus();
    });
  });
  function preset(key) {
    resetMaker();lastPreset=key;config=P.makePreset(key);$('preset').value=key;renderPanel();refresh(true);
    describePreset(key);showVideoSource();
    $('notice').textContent='已载入'+P.presets[key].name+'预设。';
  }
  function restoreVideo() {
    config={...videoExperiment.config};lastPreset=config.presetKey;poseToInspect=null;resetMaker();
    $('preset').value='video';$('preset-summary').textContent='视频来球 · 实验回球';
    showVideoSource();renderPanel();refresh(true);
  }
  window.RubberSingleImport={load(payload) {
    const next=window.RubberSingleVideo.prepare(payload,config);
    if(!next) return false;
    videoExperiment={payload,config:next};
    if(!$('preset').querySelector('option[value="video"]')) $('preset').append(new Option('视频来球','video'));
    tab='incoming';restoreVideo();return true;
  }};
  $('control-content').addEventListener('input',e=>{
    if(e.target.id==='single-strike-time') $('single-strike-readout').textContent=e.target.valueAsNumber.toFixed(3)+' s';
  });
  $('preset').addEventListener('change',e=>{
    if(e.target.value==='video' && videoExperiment) restoreVideo();
    else if(P.presets[e.target.value]) preset(e.target.value);
  });
  $('reset').addEventListener('click',()=>{
    if(config.videoSource) restoreVideo();else preset(lastPreset);
    const b=$('reset');b.innerHTML=icon('reset')+'已重置';clearTimeout(b.timer);b.timer=setTimeout(()=>b.innerHTML=icon('reset')+'重置',1000);
  });
  function updateViewButtons() {
    document.querySelectorAll('[data-view]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.view===court.view));
  }
  document.querySelectorAll('[data-view]').forEach(b=>b.addEventListener('click',()=>{court.setView(b.dataset.view);updateViewButtons();}));
  $('reset-camera').addEventListener('click',()=>{court.setView('perspective');updateViewButtons();});
  $('court').tabIndex=0;
  $('court').addEventListener('keydown',e=>{
    if(e.key==='Home'){court.setView('perspective');updateViewButtons();e.preventDefault();return;}
    const move={ArrowLeft:[-.10,0],ArrowRight:[.10,0],ArrowUp:[0,.09],ArrowDown:[0,-.09]}[e.key];
    if(move){e.preventDefault();court.view='perspective';court.yaw+=move[0];court.pitch=clamp(court.pitch+move[1],0.03,Math.PI/2);updateViewButtons();court.drawBase();}
    if(['+','=','-'].includes(e.key)){e.preventDefault();court.zoom=clamp(court.zoom*(e.key==='-'?.9:1.1),.55,2.4);court.drawBase();}
  });
  $('show-in').addEventListener('click',()=>{court.showIncoming=!court.showIncoming;$('show-in').setAttribute('aria-pressed',court.showIncoming);court.drawBase();});
  $('show-bounce').addEventListener('click',()=>{court.showBounce=!court.showBounce;$('show-bounce').setAttribute('aria-pressed',court.showBounce);stop();time=Math.min(time,court.endTime());court.time=time;court.drawBase();updateTime(time);});
  function stop() {
    if(animation) cancelAnimationFrame(animation);
    animation=0;playing=false;lastFrame=null;updatePlay();
  }
  function updatePlay(){
    const b=$('play');b.innerHTML=icon(playing?'pause':'play')+'<span>'+(playing?'暂停回放':'播放轨迹')+'</span>';b.setAttribute('aria-label',playing?'暂停回放':'播放轨迹');
  }
  function phaseAt(t) {
    if(sim.status==='invalidPlacement') return '位置冲突';
    if(t<0) {
      const b=sim.incomingBounce;
      if(!b) return '来球 · 迎拍';
      if(Math.abs(t-b.t)<.0002) return b.p[0]>0?'来球 · 对方落台':'来球 · 己方落台';
      return t<b.t?'来球 · 落台前':'来球 · 反弹后';
    }
    if(t===0) return sim.hit.hit?'触拍':'未形成击球';
    const last=sim.events.at(-1);
    if(last && t>=last.t) {
      const terminal={floor:'落地',net:'触网 · 后续未判定',tableSide:'触及台侧',supported:'台面停跳'};
      if(terminal[sim.endReason]) return terminal[sim.endReason];
    }
    if(!sim.hit.hit) return '未击中 · 来球继续飞行';
    if(sim.landing?.kind==='table' && t>=sim.landing.t) return '落台反弹';
    return '回球飞行';
  }
  function jumpTo(t) {
    stop();manualPosition=true;updateTime(t);
  }
  $('jump-incoming').addEventListener('click',()=>{
    if(!sim.incomingBounce) return;
    if(!court.showIncoming) $('show-in').click();
    jumpTo(sim.incomingBounce.t);
  });
  $('jump-bounce').addEventListener('click',()=>{
    if(!sim.landing?.after) return;
    if(!court.showBounce) $('show-bounce').click();
    jumpTo(sim.landing.t);
  });
  function updateTime(t) {
    time=t;court.drawTime(t);
    const start=sim.incoming[0].t,end=court.endTime(),slider=$('timeline');
    slider.min=start;slider.max=end;slider.value=t;
    slider.style.setProperty('--pct',(end>start?(t-start)/(end-start)*100:0)+'%');
    const phase=phaseAt(t);
    $('phase').textContent=phase;$('time').textContent=t.toFixed(2)+' s';
    slider.setAttribute('aria-valuetext',phase+(sim.hit.hit?'，相对触拍 ':'，相对设定时刻 ')+t.toFixed(3)+' 秒');
    updatePoseInspector();
    updateSpinReadout();
    drawChart();
  }
  function tick(now) {
    if(!playing) return;
    if(lastFrame===null) lastFrame=now;
    const delta=(now-lastFrame)/1000*Number($('rate').value);lastFrame=now;
    const end=court.endTime();updateTime(Math.min(time+delta,end));
    if(time>=end){stop();return;}
    animation=requestAnimationFrame(tick);
  }
  function play() {
    if(court.endTime()<=sim.incoming[0].t) return;
    if(playing){stop();return;}
    if(!manualPosition || time>=court.endTime()-0.0002) updateTime(sim.incoming[0].t);
    manualPosition=true;
    playing=true;updatePlay();lastFrame=null;animation=requestAnimationFrame(tick);
  }
  $('play').addEventListener('click',play);
  $('rewind').addEventListener('click',()=>jumpTo(sim.incoming[0].t));
  $('timeline').addEventListener('input',e=>{stop();manualPosition=true;updateTime(e.target.valueAsNumber);});
  document.addEventListener('visibilitychange',()=>{if(document.hidden && playing) stop();});
  document.addEventListener('rubberbox:leave-single',stop);
  document.addEventListener('rubberbox:inspect-motion',e=>{
    if(!$('single-workspace').hidden) {stop();e.detail.hit=sim.hit;}
  });
  document.addEventListener('keydown',e=>{
    if($('single-workspace').hidden) return;
    if(e.code==='Space'&&!e.repeat&&!e.target.closest('input,button,select,summary,a,dialog')) {e.preventDefault();play();}
    if(e.key==='Escape' && $('viewer').classList.contains('expanded')) toggleFallback(false);
  });
  function updateFullscreen() {
    const yes=!!document.fullscreenElement||$('viewer').classList.contains('expanded');
    $('expand').innerHTML=icon(yes?'collapse':'expand');$('expand').setAttribute('aria-label',yes?'退出全屏':'全屏查看');$('expand').title=yes?'退出全屏':'全屏查看';
  }
  function toggleFallback(yes) {
    $('viewer').classList.toggle('expanded',yes);document.body.classList.toggle('has-expanded',yes);updateFullscreen();
  }
  $('expand').addEventListener('click',async()=>{
    if(document.fullscreenElement){await document.exitFullscreen();return;}
    if($('viewer').classList.contains('expanded')){toggleFallback(false);return;}
    try{await $('viewer').requestFullscreen();}catch{toggleFallback(true);}
  });
  document.addEventListener('fullscreenchange',updateFullscreen);
  function schedule() {
    if(!pending) pending=requestAnimationFrame(()=>{pending=0;refresh(false);});
  }
  function refresh(initial) {
    if(pending) cancelAnimationFrame(pending);pending=0;
    const previousTime=time, preserveTime=!initial && manualPosition;
    stop();manualPosition=preserveTime;sim=P.simulate(config);updateContactSummary();updateIncomingHistoryNote();
    const first=sim.events[0]?.t??sim.duration;
    time=preserveTime?clamp(previousTime,sim.incoming[0].t,court.showBounce?sim.duration:first):sim.incoming[0].t;
    court.setSimulation(config,sim,time);
    comparison.update(config,sim,$('preset').value==='custom');
    if(poseToInspect!==null) {
      time=poseTime(poseToInspect);poseToInspect=null;manualPosition=false;
    }
    const hit=sim.hit.hit,b=$('result-status');b.textContent=statuses[sim.status];b.classList.toggle('warn',sim.status!=='in');
    $('m-speed').textContent=hit?sim.speed.toFixed(1):'—';$('m-spin').textContent=hit?sim.spin.toFixed(1):'—';
    $('m-angle').textContent=hit?sim.angle.toFixed(1):'—';$('m-clear').textContent=sim.clearance===null?'—':(sim.clearance*100).toFixed(1);
    $('air-value').textContent=config.air.toFixed(3)+' kg/m³';$('mu-value').textContent=config.tableMu.toFixed(2);
    const released=hit?Spin.summarize(sim.hit.after):null;
    $('inspect-spin').disabled=!hit;
    $('spin-kind').textContent=released?.kind??'';
    $('m-spin').style.color=released?.dominantColor??'';
    $('spin-strip').hidden=!released || released.magnitude===0;
    if(released) released.components.forEach((c,i)=>{
      const part=$('spin-strip').children[i];part.style.flexGrow=(c.value/(released.magnitude||1))**2;part.style.background=c.color;
    });
    const spins=[sim.incoming[0],sim.hit.before,sim.hit.after,...sim.events.map(e=>e.after).filter(Boolean)];
    const maxMomentum=Math.max(1,...spins.map(s=>Spin.summarize(s).magnitude));
    momentumLimit=Math.ceil(maxMomentum/niceStep(maxMomentum,4))*niceStep(maxMomentum,4);
    const firstEvent=sim.events[0];
    const incomingBounce=sim.incomingBounce;
    $('incoming-ambiguity').hidden=!incomingBounce?.alternatives?.length;
    $('incoming-data').hidden=!incomingBounce;
    if(incomingBounce) $('incoming-data-value').textContent=incomingBounce.t.toFixed(3)+' s · X '+incomingBounce.p[0].toFixed(2)+' m · Y '+incomingBounce.p[1].toFixed(2)+' m';
    if(firstEvent) {
      const e=firstEvent, signed=n=>(n>0?'+':'')+n.toFixed(2);
      const evt=e.kind==='net'?'触网':e.kind==='table'?(!P.isPlayingSurface(e.normal)?'触及台侧':hit?'回球首次落台':'来球落台'):'落地';
      $('flight-note').innerHTML=evt+' <b>'+e.t.toFixed(3)+' s</b>　·　坐标 <b>X '+signed(e.p[0])+' m，Y '+signed(e.p[1])+' m</b>';
    }else $('flight-note').textContent=placementIssues[sim.hit.player?.placementIssue]||(hit?'当前时间范围内无接触。':'球与拍面正在分离，请调整拍面朝向或挥拍速度。');
    for(const id of ['play','timeline','rewind']) $(id).disabled=court.endTime()<=sim.incoming[0].t;
    const bounce=firstEvent?.kind==='table' && firstEvent.after ? firstEvent : null;
    $('bounce-data').hidden=!bounce || !hit;
    if(bounce) {
      const transition=(component,unit,scale=1)=>[bounce.before,bounce.after].map(s=>(P.vec.length(s[component])/scale).toFixed(1)).join(' → ')+' '+unit;
      $('bounce-speed').textContent=transition('v','m/s');
      $('bounce-spin').textContent=transition('w','r/s',2*Math.PI);
    }
    $('show-bounce').disabled=!bounce || sim.duration<=first+1e-6;
    $('show-bounce').setAttribute('aria-pressed',!!bounce && court.showBounce);
    updatePipInspector();updatePlayerInspector();
    updateTime(time);
  }
  function currentBallState() {
    const event=sim.events[0];
    if(!court.showBounce && event && time===event.t) return event.before;
    return P.atTime(time<0?sim.incoming:sim.points,time);
  }
  function updateSpinReadout() {
    const state=sim.status==='invalidPlacement'?null:currentBallState();
    const summary=Spin.render($('spin-momentum'),state,momentumLimit);
    if(!summary){$('spin-detail').textContent='';return;}
    const {top,side,axial}=summary;
    $('spin-detail').textContent='当前自旋　'+(top>=0?'上旋 ':'下旋 ')+Math.abs(top).toFixed(1)+' r/s　·　'+(side>=0?'左侧旋 ':'右侧旋 ')+Math.abs(side).toFixed(1)+' r/s　·　轴向 '+axial.toFixed(1)+' r/s';
  }
  const chartCanvas=$('profile-chart'),chartCtx=chartCanvas.getContext('2d');
  function niceStep(max,n) {
    if(max<=0) return .1;
    const rough=max/n,power=10**Math.floor(Math.log10(rough)),scaled=rough/power;
    return (scaled<=1?1:scaled<=2?2:scaled<=2.5?2.5:scaled<=5?5:10)*power;
  }
  // Cache the curves between parameter or viewport changes. Scrubbing and
  // playback only move the sampling cursor on top of the cached plot.
  const chartLayer=document.createElement('canvas');
  let chartCache=null;
  function chartValue(state) {
    if(chartMode==='height') return state.p[2];
    return chartMode==='speed'?P.vec.length(state.v):P.vec.length(state.w)/(2*Math.PI);
  }
  function prepareChart(w,h,d,start,end) {
    chartLayer.width=chartCanvas.width;chartLayer.height=chartCanvas.height;
    const c=chartLayer.getContext('2d');c.scale(d,d);
    const bounce=sim.events[0];
    let outgoing=sim.status==='invalidPlacement'?[]:sim.points.filter(p=>p.t<=end+1e-8);
    if(!court.showBounce && bounce) outgoing=[...outgoing.filter(s=>s.t<bounce.t),bounce.before];
    const points=sim.incoming.concat(outgoing);
    const isSpin=chartMode==='spin',isAngular=isSpin||chartMode==='momentum';
    const vector=s=>Spin.summarize(s).components.map(c=>isSpin?c.rate:c.value);
    const angular=isAngular?new Map(points.map(s=>[s,vector(s)])):null;
    const value=(s,axis)=>isAngular&&axis>=0?(angular.get(s)??vector(s))[axis]:chartValue(s);
    const vals=isAngular?Array.from(angular.values()).flat():points.map(chartValue);
    if(isSpin) vals.push(...points.map(chartValue));
    const min=Math.min(0,...vals),max=Math.max(chartMode==='height'?.15:1,...vals);
    const step=niceStep(max-min,3),lo=Math.floor(min/step)*step,hi=Math.ceil(max/step)*step;
    const left=36,right=w-15,top=22,bottom=h-21;
    const X=t=>left+(t-start)/(end-start)*(right-left),Y=v=>bottom-(v-lo)/(hi-lo)*(bottom-top);
    c.font='10px monospace';c.textBaseline='middle';c.fillStyle='#66745d';
    c.fillText({height:'m',speed:'m/s',spin:'r/s',momentum:'μN·m·s'}[chartMode],2,9);
    c.textAlign='right';c.lineWidth=.8;
    for(let v=lo;v<=hi+step*.01;v+=step) {
      const y=Y(v);c.setLineDash([3,4]);c.strokeStyle='#d4ddcd';
      c.beginPath();c.moveTo(left,y);c.lineTo(right,y);c.stroke();
      c.fillText(String(+v.toFixed(2)),left-6,y);
    }
    const xs=niceStep(end-start,w<430?3:5);c.textAlign='center';
    for(let i=Math.ceil(start/xs);i<=Math.floor(end/xs);i++) c.fillText(+(i*xs).toFixed(2)+' s',X(i*xs),bottom+13);
    function marker(t,label,align) {
      const x=X(t);c.setLineDash([2,3]);c.strokeStyle='#a4b198';c.beginPath();c.moveTo(x,top-2);c.lineTo(x,bottom);c.stroke();
      c.textAlign=align;c.fillText(window.RubberI18n.t(label),x+(align==='left'?3:-3),10);
    }
    marker(0,sim.hit.hit?'触拍':'未击中',X(0)<left+35?'left':'right');
    const ib=sim.incomingBounce;
    if(ib && X(ib.t)-left>27) marker(ib.t,X(0)-X(ib.t)>48?'来球落台':'',X(ib.t)-left<48?'left':'right');
    if(bounce?.kind==='table' && X(bounce.t)-X(0)>44) marker(bounce.t,!P.isPlayingSurface(bounce.normal)?'触及台侧':sim.hit.hit?'回球落台':'来球落台',X(bounce.t)>right-46?'right':'left');
    function trace(states,color,dash,axis=-1) {
      if(!states.length) return;
      c.setLineDash(dash);c.strokeStyle=color;c.lineWidth=1.8;c.beginPath();
      states.forEach((s,i)=>i?c.lineTo(X(s.t),Y(value(s,axis))):c.moveTo(X(s.t),Y(value(s,axis))));c.stroke();
    }
    const lastIncoming=sim.incoming.at(-1);
    if(isAngular) {
      if(isSpin) trace(points,'#58624f',[2,3]);
      Spin.axes.forEach((axis,i)=>{
        trace(sim.incoming,axis.color,[4,3],i);
        trace([lastIncoming,...outgoing],axis.color,sim.hit.hit?[]:[4,3],i);
      });
    }else if(!sim.hit.hit) {
      trace(points,'#b57750',[4,3]);
    }else if(court.showBounce && bounce?.after) {
      trace(sim.incoming,'#b57750',[4,3]);
      trace([lastIncoming,...outgoing.filter(s=>s.t<bounce.t),bounce.before],'#688a42',[]);
      trace([bounce.before,bounce.after,...outgoing.filter(s=>s.t>bounce.t)],'#448879',[]);
    } else {
      trace(sim.incoming,'#b57750',[4,3]);trace([lastIncoming,...outgoing],'#688a42',[]);
    }
    chartCache={sim,mode:chartMode,w,h,d,start,end,X,Y};
  }
  function drawChart() {
    if(!sim) return;
    const rect=chartCanvas.getBoundingClientRect(),w=rect.width,h=rect.height,d=Math.min(window.devicePixelRatio||1,2);
    if(w<1||h<1) return;
    const cw=Math.round(w*d),ch=Math.round(h*d);
    if(chartCanvas.width!==cw||chartCanvas.height!==ch){chartCanvas.width=cw;chartCanvas.height=ch;}
    const ctx=chartCtx,start=sim.incoming[0].t,end=court.endTime();
    ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,cw,ch);
    if(end<=start) return;
    if(!chartCache||chartCache.sim!==sim||chartCache.mode!==chartMode||chartCache.w!==w||chartCache.h!==h||chartCache.d!==d||chartCache.end!==end) prepareChart(w,h,d,start,end);
    ctx.drawImage(chartLayer,0,0);ctx.scale(d,d);
    const point=currentBallState(),x=chartCache.X(time);
    const isSpin=chartMode==='spin';
    const dots=isSpin||chartMode==='momentum'?Spin.summarize(point).components.map(c=>({value:isSpin?c.rate:c.value,color:c.color})):[{value:chartValue(point),color:'#4c6e41'}];
    if(isSpin) dots.push({value:chartValue(point),color:'#58624f'});
    ctx.setLineDash([2,3]);ctx.beginPath();ctx.moveTo(x,20);ctx.lineTo(x,h-21);ctx.strokeStyle='#91a17e';ctx.lineWidth=.9;ctx.stroke();ctx.setLineDash([]);
    for(const dot of dots) {
      ctx.beginPath();ctx.arc(x,chartCache.Y(dot.value),3.5,0,Math.PI*2);ctx.fillStyle=dot.color;ctx.fill();ctx.lineWidth=1;ctx.strokeStyle='#fff';ctx.stroke();
    }
  }
  document.querySelectorAll('[data-chart]').forEach(b=>b.addEventListener('click',()=>{
    chartMode=b.dataset.chart;document.querySelectorAll('[data-chart]').forEach(n=>n.setAttribute('aria-pressed',n===b));
    $('chart-spin-key').hidden=!['momentum','spin'].includes(chartMode);
    $('chart-spin-key').firstElementChild.hidden=chartMode!=='spin';
    const labels={height:'高度',speed:'球速',spin:'转速',momentum:'角动量'};
    chartCanvas.setAttribute('aria-label','随时间变化的'+labels[chartMode]+'曲线');drawChart();
  }));
  $('inspect-spin').addEventListener('click',()=>{
    if(sim.hit.hit) jumpTo(0);
    document.querySelector('[data-chart="momentum"]').click();
    chartCanvas.closest('.profile').scrollIntoView({block:'center'});
  });
  window.addEventListener('rubberbox:language',()=>{
    updatePlayerInspector();showVideoSource();
    chartCache=null;drawChart();court.drawBase();
  });
  new ResizeObserver(drawChart).observe(chartCanvas);
  new ResizeObserver(syncMaterial).observe($('control-content'));
  function openDialog(dialog){stop();dialog.showModal();dialog.scrollTop=0;}
  function describePreset(key) {
    const c=P.makePreset(key),p=P.presets[key];
    $('preset-summary').textContent=P.materials[c.rubber].name+' · '+p.note;
  }
  const strokes=Object.entries(P.presets).map(([id,entry])=>({id,...entry,c:P.makePreset(id)}));
  function buildPicker() {
    for(const [key,m] of Object.entries(P.materials)) {
      const group=document.createElement('optgroup');group.label=m.name;
      for(const shot of strokes.filter(s=>s.c.rubber===key)) group.append(new Option(shot.name,shot.id));
      $('preset').append(group);
    }
    const custom=new Option('自定义','custom');custom.hidden=true;$('preset').append(custom);$('preset').value=lastPreset;
  }
  function renderLibrary(filter) {
    const filters=$('library-filters'),list=$('library-list');
    if(!filters.childElementCount) {
      for(const [key,label] of [['all','全部'],...Object.entries(P.materials).map(([key,m])=>[key,m.name])]) {
        const b=document.createElement('button');b.textContent=label;b.dataset.filter=key;b.type='button';filters.append(b);
      }
    }
    for(const b of filters.children) b.setAttribute('aria-pressed',b.dataset.filter===filter);
    list.replaceChildren();
    for(const [key,m] of Object.entries(P.materials)) {
      if(filter!=='all' && filter!==key) continue;
      const heading=document.createElement('h3');heading.textContent=m.name;list.append(heading);
      for(const shot of strokes.filter(s=>s.c.rubber===key)) {
        const card=document.createElement('article');card.className='stroke-card';
        const name=document.createElement('button');name.type='button';name.dataset.stroke=shot.id;
        name.textContent=shot.name+' →';name.setAttribute('aria-label','载入'+m.name+shot.name);
        const note=document.createElement('p');note.textContent=shot.note;
        const data=document.createElement('small');data.textContent='来球 '+shot.c.incoming+' m/s · '+shot.c.spin+' r/s　／　拍面 '+shot.c.face+'° · 挥拍 '+shot.c.swing+' m/s';
        const source=document.createElement('a');source.textContent=shot.source.label+' ↗';source.href=shot.source.url;source.target='_blank';source.rel='noreferrer';
        card.append(name,note,data,source);list.append(card);
      }
    }
  }
  $('open-strokes').addEventListener('click',()=>{renderLibrary('all');openDialog($('strokes-dialog'));});
  $('library-filters').addEventListener('click',e=>{if(e.target.dataset.filter) renderLibrary(e.target.dataset.filter);});
  $('library-list').addEventListener('click',e=>{
    if(!e.target.dataset.stroke) return;
    preset(e.target.dataset.stroke);$('strokes-dialog').close();
  });
  const currentEnvironment=()=>({air:config.air,tableE:config.tableE,tableMu:config.tableMu});
  window.RubberSingleEnvironment={current:currentEnvironment};
  $('open-optical').addEventListener('click',()=>{
    openDialog($('optical-dialog'));
    window.RubberOpticalView.refresh(currentEnvironment(),({tableE,tableMu})=>{
      setValue('tableE',tableE);
      if(tableMu!=null) setValue('tableMu',tableMu);
      return currentEnvironment();
    });
  });
  $('open-guide').addEventListener('click',()=>openDialog($('guide')));
  $('open-environment').addEventListener('click',()=>{
    $('environment-inputs').innerHTML=['air','tableMu','tableE'].map(field).join('')+'<p class="help-text">球台恢复系数以 30 cm 自由落球的撞击速度为参考。设置即时生效。</p>';
    openDialog($('environment-dialog'));
  });
  document.querySelectorAll('dialog').forEach(d=>{
    d.querySelector('[data-close]').addEventListener('click',()=>d.close());
    d.addEventListener('click',e=>{
      if(e.target!==d)return;
      const r=d.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)d.close();
    });
  });
  new IntersectionObserver(entries=>{$('jump-viewer').hidden=entries[0].isIntersecting||entries[0].boundingClientRect.top>=0;}).observe($('viewer'));
  buildPicker();describePreset(lastPreset);renderPanel();refresh(true);
})();
