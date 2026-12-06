/* Paired single-shot experiments. Both columns come from independent runs of
   the same solver. Event positions refer to the ball center in table coordinates. */
(() => {
  'use strict';
  const P=window.RubberPhysics,Spin=window.RubberSpin;
  const $=id=>document.getElementById(id);
  const sessionKey='rubberbox.single-reference.v1';
  const resultFields=[
    ['status','回球结果',''],['speed','出球速度','m/s',2],['angle','出射仰角','°',1],
    ['spin','回球总转速','r/s',1],['top','上 / 下旋分量','r/s',1],
    ['side','左 / 右侧旋分量','r/s',1],['axial','正 / 反轴旋分量','r/s',1],
    ['clearance','过网余量','cm',1],['landing','第一落点',''],
    ['x','落点 X','m',3],['y','落点 Y','m',3],['z','落点 Z','m',3],
    ['t','触拍至落点','s',3],['bounceSpeed','落台后速度','m/s',2],
    ['bounceSpin','落台后总转速','r/s',1]
  ];
  function results(sim,statuses) {
    const s=sim.hit.hit?sim:null, spin=s?Spin.summarize(s.hit.after):null,e=s?.landing;
    const surface=!e?null:e.kind==='floor'?'地面':!P.isPlayingSurface(e.normal)?'台侧':'台面';
    const rebound=e?.after;
    return {status:statuses[sim.status],speed:s?.speed,angle:s?.angle,spin:s?.spin,
      top:spin?.top,side:spin?.side,axial:spin?.axial,clearance:s?.clearance!=null?s.clearance*100:null,
      landing:surface,x:e?.p[0],y:e?.p[1],z:e?.p[2],t:e?.t,
      bounceSpeed:rebound?P.vec.length(rebound.v):null,bounceSpin:rebound?P.vec.length(rebound.w)/(2*Math.PI):null};
  }
  function display(value,digits,showSign=false) {
    if(value==null) return '—';
    if(typeof value!=='number') return value;
    const rounded=Number(value.toFixed(digits));
    const sign=rounded<0?'−':rounded>0 && showSign?'+':'';
    return sign+Math.abs(rounded).toFixed(digits);
  }
  function difference(a,b,sameKind=true) {
    return sameKind && Number.isFinite(a) && Number.isFinite(b)?b-a:null;
  }
  function sameSurface(key,a,b) {
    return !['x','y','z','t'].includes(key) || a.landing===b.landing;
  }
  function makeCell(row,tag,value) {
    const cell=document.createElement(tag);cell.textContent=value;row.append(cell);return cell;
  }
  function download(rows) {
    const quote=v=>'"'+String(window.RubberI18n.t(v??'')).replaceAll('"','""')+'"';
    const text=rows.map(row=>row.map(quote).join(',')).join('\r\n')+'\r\n';
    const url=URL.createObjectURL(new Blob(['\ufeff',text],{type:'text/csv;charset=utf-8'}));
    const link=document.createElement('a');link.href=url;link.download=window.RubberI18n.t('拍迹实验室-实验对照.csv');
    document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1500);
  }
  function create({fields,choices,statuses,setOverlay,flush}) {
    const body=$('compare-body'),caption=$('compare-caption'),set=$('compare-set'),show=$('compare-show');
    const emptyCaption=caption.textContent;
    let current=null,base=null,restored=false;
    function snapshot(c,sim,custom) {
      const basis=P.coefficientBasis(c)+(sim.hit.beyondSample?' · 超出样品实验速度范围':'');
      const config={...c},preset=P.presets[config.presetKey].name;
      const source=config.videoSource;
      const name=source?'视频来球 · '+source.name+' · '+source.strikeTime.toFixed(3)+' s'+(source.accepted?'':' · 估计球路'):
        (custom?'自定义 · ':'')+preset;
      return {config,sim,basis,custom,name,metrics:results(sim,statuses)};
    }
    function parameters(run) {
      const {config:c,sim}=run,geo=sim.hit.player;
      const values=new Map(),add=(key,name,value,unit='',digits)=>values.set(key,{name,value,unit,digits});
      add('preset','技术预设',P.presets[c.presetKey].name);
      add('source','来球数据来源',c.videoSource?[c.videoSource.name,c.videoSource.accepted?'物理拟合':'估计球路',
        c.videoSource.identifiable?'':'旋转采用回放候选',c.videoIncoming?'':'来球已手动调整'].filter(Boolean).join(' · '):null);
      add('strikeTime','视频击球时间',c.videoSource?.strikeTime??null,'s',3);
      add('rubber','套胶类别',P.materials[c.rubber].name);
      const refs=sim.hit.referenceSamples;
      add('sample','材料参考样品及插值权重',refs.length?refs.map(({id,weight})=>'#'+id+' '+P.references[id].slice(1,3).join(' / ')+' ('+Number((weight*100).toFixed(2))+'%)').join(' + '):'无');
      add('outside','超出范围的参考样品',sim.hit.outsideSamples.map(id=>'#'+id).join(' / ')||'无');
      add('calibrated','接触系数输入',P.coefficientBasis(c));
      add('normalSpeed','法向撞击速度',sim.hit.hit?sim.hit.normalSpeed:null,'m/s',3);
      add('slipSpeed','触球点切向滑速',sim.hit.hit?sim.hit.slip:null,'m/s',3);
      for(const [key,[name,options]] of Object.entries(choices)) add(key,name,options[c[key]]);
      for(const key of Object.keys(fields)) {
        if(key==='contactHeight') continue; // Fully represented by stance and reach.
        const [name,,,step,unit]=fields[key],digits=String(step).split('.')[1]?.length??0;
        let value=c[key];
        if(key.startsWith('reach')) value=geo[key];
        if(key==='spongeHard' && c.sponge===0 || key==='pipDwell' && c.rubber!=='long' ||
           key.startsWith('measured') && !c.calibrated) value=null;
        add(key,name,value,unit,digits);
      }
      return values;
    }
    function archive() {
      try {
        if(base) sessionStorage.setItem(sessionKey,JSON.stringify({config:base.config,custom:base.custom,overlay:show.checked}));
        else sessionStorage.removeItem(sessionKey);
      } catch { /* Private or local-file sessions can disable Web Storage. */ }
    }
    function restore() {
      try {
        const item=JSON.parse(sessionStorage.getItem(sessionKey));
        if(!item) return;
        const c=item.config;
        if(!Object.hasOwn(P.presets,c.presetKey)||!Object.hasOwn(P.materials,c.rubber)) return;
        // Saved controls share the same schema as the corresponding preset.
        // Null reach offsets are valid in older absolute-position presets.
        const original=P.makePreset(c.presetKey);
        for(const [k,v] of Object.entries(original)) {
          if(v!=null && typeof v==='number' && !Number.isFinite(c[k])) return;
        }
        const sim=P.simulate(c);base=snapshot(c,sim,!!item.custom);
        show.checked=item.overlay!==false;
      } catch {base=null;}
    }
    function render() {
      body.hidden=!base;set.textContent=base?'更新基准':'设为基准';
      if(!base){caption.textContent=emptyCaption;return;}
      const a=base.metrics,b=current.metrics;
      caption.textContent='基准「'+base.name+'」 · '+base.basis+'　当前「'+current.name+'」 · '+current.basis;
      const out=$('compare-values');out.replaceChildren();
      for(const [key,label,unit,digits] of resultFields) {
        const row=document.createElement('tr');row.dataset.metric=key;
        const th=makeCell(row,'th',label);th.scope='row';
        if(unit){const u=document.createElement('small');u.textContent=unit;th.append(u);}
        makeCell(row,'td',display(a[key],digits));makeCell(row,'td',display(b[key],digits));
        makeCell(row,'td',display(difference(a[key],b[key],sameSurface(key,a,b)),digits,true));out.append(row);
      }
      const before=parameters(base),after=parameters(current),changes=$('compare-changes');changes.replaceChildren();
      let count=0;
      for(const [key,item] of before) {
        const next=after.get(key);
        if(item.value===next.value || (Number.isFinite(item.value)&&Number.isFinite(next.value)&&Math.abs(item.value-next.value)<1e-10)) continue;
        const row=document.createElement('div'),label=document.createElement('b'),values=document.createElement('span');
        label.textContent=item.name;
        values.textContent=display(item.value,item.digits)+' → '+display(next.value,item.digits)+(item.unit?' '+item.unit:'');
        row.append(label,values);changes.append(row);count++;
      }
      if(!count) changes.textContent='当前条件与基准相同。';
      $('compare-changes-label').textContent='参数变化（'+count+' 项）';
    }
    const note=document.createElement('p');note.className='comparison-note';
    note.textContent='差值为当前减基准。旋转以出球方向为准，正值分别表示上旋、左侧旋和正向轴旋。坐标为球心位置，Z 以台面为零。仅对同类落点计算坐标与时间差；缺失事件以「—」表示。';
    body.querySelector('table').after(note);
    set.addEventListener('click',()=>{
      flush();if(!current) return;
      base=current;show.checked=true;archive();render();setOverlay(base.sim);
    });
    show.addEventListener('change',()=>{archive();setOverlay(show.checked?base?.sim:null);});
    $('compare-clear').addEventListener('click',()=>{base=null;archive();render();setOverlay(null);});
    $('compare-export').addEventListener('click',()=>{
      flush();if(!base||!current) return;
      const rows=[['分组','字段','单位','基准','当前','差值（当前减基准）'],
        ['元数据','场景','',base.name,current.name,''],['元数据','系数依据','',base.basis,current.basis,''],
        ['元数据','积分步长','s',P.STEP,P.STEP,0],['元数据','球质量','kg',P.MASS,P.MASS,0],
        ['元数据','球半径','m',P.R,P.R,0]];
      const a=parameters(base),b=parameters(current);
      for(const [key,p] of a) rows.push(['实验条件',p.name,p.unit,p.value,b.get(key).value,difference(p.value,b.get(key).value)]);
      const benchmark=window.RubberContactBenchmark;
      const refs=run=>new Map(run.sim.hit.referenceSamples.map(ref=>[ref.id,ref.weight]));
      const baseRefs=refs(base),currentRefs=refs(current);
      for(const id of new Set([...baseRefs.keys(),...currentRefs.keys()])) {
        const group='参考样品 #'+id,range=window.RubberContactData.samples[id].range;
        const [n,v,w]=benchmark[id];
        const weightA=100*(baseRefs.get(id)||0),weightB=100*(currentRefs.get(id)||0);
        rows.push([group,'材料基准权重','%',weightA,weightB,weightB-weightA]);
        for(const [label,unit,value] of [
          ['训练集法向速度下限','m/s',range[0]],['训练集法向速度上限','m/s',range[1]],
          ['训练集滑速下限','m/s',range[2]],['训练集滑速上限','m/s',range[3]],
          ['原样品留出数','',n],['原样品平均速度矢量误差','m/s',v],['原样品平均自旋矢量误差','r/s',w]
        ]) rows.push([group,label,unit,weightA?value:null,weightB?value:null,'']);
      }
      for(let i=0;i<3;i++) {
        const a=base.sim.hit,b=current.sim.hit,axis='XYZ'[i];
        const x=a.before.p[i],y=b.before.p[i];
        rows.push(['设定球心坐标','球心 '+axis,'m',x,y,y-x]);
        const contactA=a.hit?a.contactPoint[i]:null, contactB=b.hit?b.contactPoint[i]:null;
        rows.push(['实际球拍接触点',axis,'m',contactA,contactB,difference(contactA,contactB)]);
      }
      for(const [key,label] of [['e','法向恢复系数'],['et','切向恢复系数'],['mu','摩擦系数'],['twist','标称法向自旋保留比例']]) {
        const a=base.sim.hit.hit?base.sim.hit.response[key]:null,b=current.sim.hit.hit?current.sim.hit.response[key]:null;
        rows.push(['碰撞采用值',label,'',a,b,difference(a,b)]);
      }
      function axialRetention(hit) {
        const before=P.vec.dot(hit.before.w,hit.normal);
        return hit.hit && Math.abs(before)>1e-8?P.vec.dot(hit.after.w,hit.normal)/before:null;
      }
      const axialA=axialRetention(base.sim.hit),axialB=axialRetention(current.sim.hit);
      rows.push(['碰撞采用值','实际法向自旋保留比例','',axialA,axialB,difference(axialA,axialB)]);
      for(const [key,label,unit] of resultFields) {
        const a=base.metrics,b=current.metrics;
        rows.push(['模型结果',label,unit,a[key],b[key],difference(a[key],b[key],sameSurface(key,a,b))]);
      }
      download(rows);
    });
    function update(c,sim,custom) {
      current=snapshot(c,sim,custom);
      if(!restored){restore();restored=true;if(base && show.checked) setOverlay(base.sim);}
      render();
    }
    return {update};
  }
  window.RubberComparison={create};
})();
