/* Angular momentum about the ball's center, decomposed along flight-relative
   axes. Ball size and mass are shared with the hollow-shell impact solver. */
(() => {
  'use strict';
  const P=typeof window!=='undefined'?window.RubberPhysics:require('./physics.js');
  const {dot,cross,unit,length,minus,scale}=P.vec;
  const inertia=2/3*P.MASS*P.R**2; // kg m²
  const factor=inertia*2*Math.PI*1e6; // µN m s per revolution per second
  const axes=[
    {key:'top',label:'上 / 下旋',positive:'上旋',negative:'下旋',color:'#935214',negativeColor:'#713a09'},
    {key:'side',label:'左 / 右侧旋',positive:'左侧旋',negative:'右侧旋',color:'#00766e',negativeColor:'#005451'},
    {key:'axial',label:'轴旋',positive:'正向轴旋',negative:'反向轴旋',color:'#76539b',negativeColor:'#533873'}
  ];
  function summarize(state) {
    const speed=length(state.v),forward=speed>0?scale(state.v,1/speed):[1,0,0];
    const horizontal=Math.hypot(forward[0],forward[1]);
    // A vertical trajectory has no horizontal heading. Use the transverse Y
    // reference there, and project it to preserve orthogonality near vertical.
    const transverse=horizontal>1e-7?[-forward[1]/horizontal,forward[0]/horizontal,0]:
      unit(minus([0,1,0],scale(forward,forward[1])));
    const basis=[transverse,cross(forward,transverse),forward];
    const components=axes.map((axis,i)=>{
      const rate=dot(state.w,basis[i])/(2*Math.PI), value=rate*factor;
      return {key:axis.key,label:axis.label,name:rate<0?axis.negative:axis.positive,rate,value,
        color:rate<0?axis.negativeColor:axis.color};
    });
    const [top,side,axial]=components.map(c=>c.rate);
    const spin=length(state.w)/(2*Math.PI),magnitude=spin*factor;
    const kind=spin<.5?'近乎不转':Math.abs(axial)>.8*spin?'轴旋':
      Math.abs(top)<.3*Math.abs(side)?(side>0?'左侧旋':'右侧旋'):(Math.abs(side)>.35*Math.abs(top)?'侧':'')+(top>=0?'上旋':'下旋');
    const dominant=components.reduce((a,b)=>Math.abs(a.value)>=Math.abs(b.value)?a:b);
    return {top,side,axial,kind,components,magnitude,dominantColor:magnitude>0?dominant.color:'#687260'};
  }
  function niceLimit(value) {
    if(value<=1) return 1;
    const scale=10**Math.floor(Math.log10(value)),step=value/scale;
    return (step<=1?1:step<=2?2:step<=5?5:10)*scale;
  }
  const views=new WeakMap();
  function build(element) {
    element.innerHTML='<div class="spin-mom-heading"><h3>当前角动量</h3><span>合量 <b data-spin-total></b> μN·m·s</span></div>'+
      '<dl class="spin-mom-rows">'+axes.map(axis=>
        '<div class="spin-mom-row" data-spin-axis="'+axis.key+'"><dt>'+axis.label+'</dt><dd>'+
        '<span class="spin-mom-track" aria-hidden="true"><i></i></span><span class="spin-mom-reading"><span></span> <b></b></span></dd></div>'
      ).join('')+'</dl><p class="spin-mom-scale"></p>';
    const view={total:element.querySelector('[data-spin-total]'),scale:element.querySelector('.spin-mom-scale'),
      rows:Array.from(element.querySelectorAll('.spin-mom-row'),r=>({bar:r.querySelector('i'),
        direction:r.querySelector('.spin-mom-reading span'),value:r.querySelector('b')}))};
    views.set(element,view);return view;
  }
  function render(element,state,limit) {
    if(!element) return;
    if(!state) {
      element.hidden=true;element.replaceChildren();views.delete(element);return;
    }
    element.hidden=false;
    const summary=summarize(state),view=views.get(element)||build(element);
    const peak=Math.max(...summary.components.map(c=>Math.abs(c.value)));
    const bound=Number.isFinite(limit)&&limit>0&&limit>=peak?limit:niceLimit(peak);
    view.total.textContent=summary.magnitude.toFixed(1);
    view.scale.textContent='每行刻度 −'+bound+' 至 +'+bound+' μN·m·s，中央为零';
    summary.components.forEach((c,i)=>{
      const {bar,direction,value}=view.rows[i], width=Math.min(50,50*Math.abs(c.value)/bound);
      bar.style.width=width+'%';bar.style.left=(c.value<0?50-width:50)+'%';bar.style.backgroundColor=c.color;
      direction.textContent=Math.abs(c.value)<.05?'':c.name;
      value.textContent=(Math.abs(c.value)<.05?'0.0':(c.value<0?'−':'+')+Math.abs(c.value).toFixed(1));
    });
    return summary;
  }
  const api={axes,summarize,render};
  if(typeof module!=='undefined'&&module.exports) module.exports=api;
  if(typeof window!=='undefined') window.RubberSpin=api;
})();
