(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const tracker = new window.RubberPhoneMotion.Tracker();
  const workspace = $('phone-workspace');
  const canvas = $('phone-canvas');
  const start = $('phone-start');
  const origin = $('phone-origin');
  const states = {
    waitingOrientation: '正在等候手机的三轴姿态读数。',
    waitingMotion: '正在等候手机的三轴加速度读数。',
    faceUp: '请把手机屏幕朝上，平放在水平表面。',
    holdStill: '手机正在移动。请放平并保持静止，程序会重新采样。',
    sampling: '正在采集静止读数，请保持手机平放。',
    sampleGap: '采样中断，已暂停积分。恢复连续读数后继续。'
  };
  let session = 0, listening = false, phase = 'idle';
  let message = '校准位置是本次挥拍的位移原点。';
  let startedAt = 0, lastMotion = 0, lastPose = 0, channel = '', lastEngineTime = null;
  let timer = 0, frame = 0, lastReadout = 0, samplePeriod = 0;
  let trail = [], view = 'perspective', routeMode = '', moved = false, centeredUntil = 0;
  let game = null, serveAt = 0, practiceNote = '';
  let epoch=0, shotId=0, displayMode=false, savedSettings=null;
  const pairRole=hash=>hash==='#phone-display'?'display':hash==='#phone-controller'||hash.startsWith('#phone-join=')?'controller':'';
  const mirror=window.RubberLanDisplay.create({
    capture:localState,redraw:render,applyCommand,
    isDisplay:()=>pairRole(location.hash)==='display',isController:()=>pairRole(location.hash)==='controller'
  });
  window.RubberPhoneMirror=mirror;
  for(const [id,material] of Object.entries(window.RubberPhysics.materials)) $('phone-rubber').add(new Option(material.name,id));

  function hasVector(v) {
    return v && [v.x,v.y,v.z].every(Number.isFinite);
  }
  function setText(id,text) {
    const el = $(id);
    if (el.textContent !== text && el.textContent !== window.RubberI18n.t(text)) el.textContent = text;
  }
  function helpLink() {
    const link = $('phone-external');
    link.hidden = window.self === window.top;
    link.href = location.href;
  }
  function available() {
    if (!window.isSecureContext) return '请用手机浏览器通过 HTTPS 打开拍迹实验室，再启用姿态与运动传感器。';
    const policy = document.permissionsPolicy || document.featurePolicy;
    if (policy?.allowsFeature && ['accelerometer','gyroscope'].some(key => !policy.allowsFeature(key))) {
      return '此页面的浏览器权限策略限制了运动传感器。请在独立浏览器页面中打开，再开始校准。';
    }
    if (!window.DeviceMotionEvent || !window.DeviceOrientationEvent) return '当前浏览器没有提供运动或姿态接口。请在带加速度计和陀螺仪的手机浏览器中打开此页。';
    return '';
  }
  function detach() {
    window.removeEventListener('deviceorientation', orientation);
    window.removeEventListener('deviceorientationabsolute', orientation);
    window.removeEventListener('devicemotion', motion);
    clearInterval(timer);
    cancelAnimationFrame(frame);
    timer = frame = 0;
    listening = false;
  }
  function end(nextPhase, notice) {
    session++;epoch++;
    stopGame();
    detach();
    tracker.stop();
    trail = [];
    moved = false;
    centeredUntil = 0;
    samplePeriod = 0;
    phase = nextPhase;
    message = notice;
    if (!workspace.hidden) render(true);
  }
  function fail(reason) {
    end('error',reason);
  }
  // Both prompts must be requested during the same tap, before the first await.
  async function begin() {
    if(displayMode)return;
    const unavailable = available();
    if (unavailable) { fail(unavailable); return; }
    if (!origin.reportValidity() || !Number.isFinite(origin.valueAsNumber)) return;
    const ticket = ++session;epoch++;
    stopGame();
    detach();
    tracker.stop();
    phase = 'permission';
    message = '请在浏览器的提示中允许运动与姿态访问。';
    trail = [];
    moved = false;
    centeredUntil = 0;
    samplePeriod = 0;
    render(true);
    try {
      const prompts = [window.DeviceMotionEvent,window.DeviceOrientationEvent].map(api =>
        typeof api.requestPermission === 'function' ? api.requestPermission() : 'granted');
      const results = await Promise.all(prompts);
      if (ticket !== session) return;
      if (results.some(value => value !== 'granted')) {
        fail('未获传感器权限。请在浏览器的网站设置中允许运动与方向访问，再重新校准。');
        return;
      }
    } catch {
      if (ticket === session) fail('浏览器未能授权运动传感器。请检查浏览器权限，回到此页再点校准。');
      return;
    }
    tracker.start();
    phase = 'active';
    listening = true;
    startedAt = performance.now();
    lastMotion = lastPose = 0;
    channel = '';
    lastEngineTime = null;
    window.addEventListener('deviceorientation',orientation);
    window.addEventListener('deviceorientationabsolute',orientation);
    window.addEventListener('devicemotion',motion);
    timer = setInterval(checkFeed,500);
    render(true);
  }
  function eventTime(e) {
    // Older WebKit timestamps can use Unix time instead of the document time origin.
    return e.timeStamp>1e12 ? e.timeStamp-performance.timeOrigin : e.timeStamp;
  }
  function orientation(e) {
    if (!listening) return;
    const valid = [e.alpha,e.beta,e.gamma].every(Number.isFinite);
    if (channel && channel !== e.type) return;
    // Keep one heading reference through the capture. Relative and magnetic
    // headings have different zeros; switching them would rotate a whole stroke.
    if (valid) {
      channel = e.type;
      lastPose = eventTime(e);
    }
    tracker.orientation(e,eventTime(e) / 1000);
    queueDraw();
  }
  function motion(e) {
    if (!listening) return;
    const stamp=eventTime(e),t=stamp/1000;
    if(!Number.isFinite(t) || (lastEngineTime!==null && t<=lastEngineTime)) return;
    const dt=lastEngineTime===null?0:t-lastEngineTime;
    lastEngineTime=t;
    const valid = hasVector(e.acceleration) || (hasVector(e.accelerationIncludingGravity) &&
      Math.hypot(e.accelerationIncludingGravity.x,e.accelerationIncludingGravity.y,e.accelerationIncludingGravity.z) > .1);
    if (valid) {
      lastMotion = stamp;
      if (dt>0 && dt<=.22) samplePeriod = samplePeriod ? .90*samplePeriod+.10*dt : dt;
      if (dt>.22) samplePeriod = 0;
    }
    const state = tracker.motion(e,t);
    if (state.status==='tracking' && state.reason==='ready') {
      if (!state.still) moved = true;
      if (state.positionBeforeCorrection) { trail=[]; epoch++; }
      const cutoff = t-1.3;
      while (trail.length && trail[0].t<cutoff) trail.shift();
      if (!trail.length || t-trail.at(-1).t>=.012) trail.push({t,p:center(state.position)});
    } else trail = [];
    if(game) sampleGame(stamp,state,valid);
    queueDraw();
  }
  function checkFeed() {
    if (!listening) return;
    const now = performance.now();
    // A delayed delivery can contain continuous, properly timestamped samples.
    // While waiting for them, only an already struck, freely flying ball can advance.
    if(game?.state.phase==='outgoing' && now-lastMotion>500) game.sample(now/1000,null);
    render(false);
    if (!lastPose && now-startedAt>5000) {
      fail('尚未收到完整的姿态数据。请检查手机的传感器权限或用手机系统浏览器重试。');
    } else if (now-(lastMotion||startedAt)>4500) {
      fail(lastMotion ? '运动数据已中断。把手机平放，重新开始校准。' : '尚未收到加速度读数。请在装有运动传感器的手机上打开，并检查浏览器权限。');
    }
  }
  function center(p) {
    return [-1.45+p[0],p[1],(Number.isFinite(origin.valueAsNumber) ? origin.valueAsNumber : 2)/100+p[2]];
  }
  function gamePose(now,s=tracker.state) {
    return {center:center(s.position),uncorrectedCenter:s.positionBeforeCorrection?center(s.positionBeforeCorrection):null,
      normal:s.normal,up:s.longAxis,velocity:s.velocity,angularVelocity:s.angularVelocity,
      valid:listening && s.status==='tracking' && s.reason==='ready' && lastMotion>0 && now-lastMotion<=window.RubberPhoneRally.maxContactInterval*1000};
  }
  function stopGame(note='') {
    serveAt=0;
    game?.stop();game=null;practiceNote=note;
  }
  function feed() {
    if(displayMode || !gamePose(performance.now()).valid || serveAt || ['incoming','outgoing'].includes(game?.state.phase)) return;
    stopGame();shotId++;
    game = new window.RubberPhoneRally.Session({feed:$('phone-feed').value,rubber:$('phone-rubber').value});
    serveAt=performance.now()+1500;
    if(canvas.getBoundingClientRect().top<0 || canvas.getBoundingClientRect().top>innerHeight*.45)
      canvas.scrollIntoView({block:'start'});
    render(true);
  }
  function sampleGame(stamp,state,valid) {
    const pose=gamePose(stamp,state);
    pose.valid=pose.valid && valid;
    if(serveAt) {
      if(stamp<serveAt) return;
      serveAt=0;
      if(!pose.valid || !game.start(pose,stamp/1000))
        stopGame('这次发球未开始。把拍移回己方准备位置，等传感器恢复后再发球。');
    } else {
      // The physics clock follows each original IMU event even when several
      // arrive between paints. A renderer (including a LAN peer) only reads it.
      game.sample(stamp/1000,pose);
    }
  }
  function localState(now) {
    let s=tracker.state;
    if(listening && s.status==='tracking' && s.reason==='ready' && now-lastMotion>500) {
      // The transport heartbeat can outlive the last physical sample.
      s={...s,reason:'sampleGap',still:false,angularVelocity:null};
    }
    const cm=origin.valueAsNumber;
    return {s,origin:Number.isFinite(cm)?cm:2,phase,message,epoch,shotId,moved,
      hz:listening && samplePeriod && now-lastMotion<=500?1/samplePeriod:0,centered:now<centeredUntil,
      game:game?.state||null,countdown:serveAt?Math.max(1,Math.ceil((serveAt-now)/1000)):0,
      feed:$('phone-feed').value,rubber:$('phone-rubber').value,practiceNote,
      canServe:gamePose(now).valid && !serveAt && !['incoming','outgoing'].includes(game?.state.phase)};
  }
  function practiceReadouts(f) {
    const tracking=f.s.status==='tracking', state=f.game;
    const outcome={in:'回球落在对方台内',net:'触网，后续落点未判定',out:'回球出界',miss:'未接到来球',interrupted:'接球时采样中断，本球未判定。连续采样后可再发球。'};
    const fault={edge:'触及拍边，缺少拍边碰撞数据，回球未判定。',handle:'触及拍柄，缺少拍柄碰撞数据，回球未判定。',
      positionCorrection:'收拍位置校正时，球与拍面发生重叠，本次触球无法判定。',
      ownTable:'回球先落在己方台面',floor:'回球直接落地',tableSide:'回球碰到台侧',volley:'来球在己方落台前被截击'};
    let phase='待发球',note=tracking ? '拿起手机，在近端准备好后点「发一球」。' : '等待手机球拍完成水平校准。';
    if(f.practiceNote) note=f.practiceNote;
    if(f.countdown) {phase='准备';note='准备接球 · '+f.countdown+' 秒后发球';}
    else if(state?.phase==='incoming'){phase='来球';note=!f.hz?'等待运动样本，来球已暂停。':state.incomingBounce?'已在己方落台，可以挥拍。':'来球正飞向己方，十字标记是预计接球点。';}
    else if(state?.phase==='outgoing'){phase='已触拍';note='回球飞行中。';}
    else if(state?.phase==='ended'){phase='本球结束';note=fault[state.fault]||outcome[state.outcome]||'本球结束，可以再发一球。';}
    setText('phone-game-phase',phase);setText('phone-game-status',note);setText('phone-quick-status',note);
    $('phone-quick').hidden=!tracking;
    $('phone-serve').disabled=$('phone-quick-serve').disabled=!f.canServe;
    $('phone-end-game').hidden=!state;
    const h=state?.hit;
    setText('phone-game-readout',h?'触拍后 '+h.speed.toFixed(1)+' m/s · '+h.spin.toFixed(1)+' r/s':'');
  }
  function format(x,places) {
    return (Math.abs(x)<.5*10**-places ? 0 : x).toFixed(places);
  }
  function render(force) {
    if (workspace.hidden) return;
    const now=performance.now(), remote=displayMode?mirror.read(now):null;
    const f=remote||localState(now);
    if(displayMode && !remote) {
      f.phase='idle';f.canServe=false;f.game=null;f.hz=0;f.countdown=0;
      f.message=mirror.stale?'手机数据已中断，正在等候新读数。':
        mirror.connected?'已连接，等待手机发送拍面数据。':'等待连接手机球拍。';
      f.practiceNote=f.message;
    }
    const {s,phase}=f,tracked=s.status==='tracking';
    const measured=displayMode?(remote||mirror.heldFrame):f;
    const sensor=measured?.s,known=sensor?.status==='tracking';
    const p=measured?[-1.45+sensor.position[0],sensor.position[1],measured.origin/100+sensor.position[2]]:null;
    const shownTrail=displayMode?mirror.trail:trail;
    const pose=!displayMode||known?{center:p,normal:sensor.normal,up:sensor.longAxis}:null;
    const scene=canvas.parentElement,expanded=scene && (document.fullscreenElement===scene || scene.classList.contains('lan-expanded'));
    window.RubberRallyScene.drawPhone(canvas,pose,shownTrail.map(point=>point.p),view,measured?.game?.ball?measured.game:null,expanded);
    if (!force && now-lastReadout<75) return;
    lastReadout = now;
    practiceReadouts(f);
    let badge = displayMode&&!remote?(mirror.stale?'数据中断':'等待手机'):'待校准', detail = f.message;
    if (phase === 'permission') badge = '等待授权';
    if (phase === 'error') badge = '未连接';
    if (phase === 'stopped') badge = '已停止';
    if (phase === 'active') {
      badge = tracked ? '跟踪中' : '校准中';
      if (tracked && s.reason!=='ready') badge = '等待数据';
      if (states[s.reason]) detail = states[s.reason];
      else if (f.centered) detail = '已归零。下一次挥拍将从当前原点开始。';
      else if (tracked && s.positionUncertain) {
        badge='位移待归零';
        detail='收拍时仍有较大的估计速度，位置可能已经偏移。请把手机移回起点再点「位移归零」。';
      }
      else if (!f.moved) detail = '校准完成，可以拿起手机挥拍。';
      else detail = s.still ? '手机已停稳，当前位置保留在球台中。' : '正在跟踪手机的移动和拍面方向。';
    }
    setText('phone-status',detail);
    setText('phone-badge',badge);
    $('phone-badge').classList.toggle('warn',phase==='error' || !!s.positionUncertain);
    start.querySelector('span').textContent = tracked ? '重新水平校准' : '开始水平校准';
    start.hidden=displayMode;
    start.disabled = displayMode || phase === 'permission' || (listening && !tracked);
    $('phone-center').hidden = !tracked;
    $('phone-stop').hidden = displayMode || !listening && phase !== 'permission';
    origin.disabled = displayMode || listening || phase === 'permission';
    if(displayMode && remote){
      origin.value=f.origin;$('phone-feed').value=f.feed;$('phone-rubber').value=f.rubber;
    }
    $('phone-feed').disabled=$('phone-rubber').disabled=displayMode&&!remote;
    const progress = $('phone-progress');
    progress.hidden = s.status !== 'calibrating';
    progress.value = s.progress;
    setText('phone-hz',f.hz ? Math.round(f.hz)+' Hz' : '— Hz');
    setText('phone-angle',known ? format(Math.acos(Math.max(-1,Math.min(1,sensor.normal[2])))*180/Math.PI,1) : '—');
    setText('phone-height',known ? format(p[2]*100,1) : '—');
    setText('phone-speed',tracked && s.reason==='ready' ? format(Math.hypot(...s.velocity),2) : '—');
    for (let axis=0;axis<3;axis++) {
      const cells = $('phone-vectors').rows[axis].cells;
      cells[1].textContent = known ? format(sensor.position[axis]*100,1) : '—';
      cells[2].textContent = tracked && s.reason==='ready' ? format(s.velocity[axis],2) : '—';
      cells[3].textContent = tracked && s.reason==='ready' ? format(s.acceleration[axis],2) : '—';
    }
    const gyro = tracked && s.gyroAvailable && s.angularVelocity;
    ['gyro-x','gyro-y','gyro-z'].forEach((id,i)=>setText(id,gyro ? format(gyro[i],1) : '—'));
    setText('phone-gyro-source',!tracked ? '校准后显示球拍绕球台三轴的角速度。' : gyro ?
      '陀螺仪已接入 · 快速转动时用角速度跟随拍面，再用姿态读数校正。' :
      s.gyroAvailable ? '已收到陀螺仪数据，等候姿态校正后显示球台坐标系角速度。' :
      '尚未收到完整的三轴陀螺仪读数，当前拍面使用浏览器姿态。');
    const source = s.source==='gravity' ? '由含重力读数扣除重力' : '浏览器线性加速度';
    const threshold=Number.isFinite(s.restThreshold)?' · 静止加速度阈值 '+s.restThreshold.toFixed(2)+' m/s²':'';
    setText('phone-source',tracked ? source+threshold+' · 位移相对校准点或最近归零点。' : '拍面倾角以屏幕朝上为 0°，竖直为 90°。');
  }
  function resizeCanvas() {
    const {width,height}=canvas.getBoundingClientRect();
    if(!(width>0 && height>0))return false;
    const ratio=Math.min(window.devicePixelRatio||1,2,4096/Math.max(width,height));
    const w=Math.max(1,Math.round(width*ratio)),h=Math.max(1,Math.round(height*ratio));
    if(canvas.width===w && canvas.height===h)return false;
    canvas.width=w;canvas.height=h;return true;
  }
  function refreshSize() {
    if(!workspace.hidden && resizeCanvas())queueDraw();
  }
  function queueDraw() {
    if (!frame) frame = requestAnimationFrame(()=>{
      frame = 0;
      render(false);
    });
  }
  function route() {
    const match = /^#rall(?:ies|y-([a-z\d]+)(-long)?)$/.exec(location.hash);
    const role=pairRole(location.hash), newDisplay=role==='display';
    const next = match ? 'rally' : location.hash==='#video' ? 'video' : (role||location.hash==='#phone') ? 'phone' : 'lab';
    if(displayMode!==newDisplay){
      if(newDisplay){
        savedSettings=[origin.value,$('phone-feed').value,$('phone-rubber').value];
        end('idle','等待连接手机球拍。');
      } else if(savedSettings) {
        [origin.value,$('phone-feed').value,$('phone-rubber').value]=savedSettings;
        savedSettings=null;message='校准位置是本次挥拍的位移原点。';
      }
      displayMode=newDisplay;
    }
    document.body.classList.toggle('phone-display-mode',displayMode);
    workspace.querySelector('.phone-instruction').hidden=displayMode;
    if(!role)mirror.disconnect();
    if (routeMode==='phone' && next!=='phone') end('idle','已离开手机球拍。再次使用时，请重新水平校准。');
    if (routeMode==='lab' && next!=='lab') document.dispatchEvent(new Event('rubberbox:leave-single'));
    if (routeMode==='video' && next!=='video') document.dispatchEvent(new Event('rubberbox:leave-video'));
    $('video-workspace').hidden = next !== 'video';
    document.body.classList.toggle('video-mode',next==='video');
    $('single-workspace').hidden = next !== 'lab';
    $('rally-workspace').hidden = next !== 'rally';
    workspace.hidden = next !== 'phone';
    document.body.classList.toggle('phone-mode',next==='phone');
    document.body.classList.toggle('rally-mode',next==='rally');
    for (const mode of ['lab','rally','phone','video']) {
      const link = $(mode+'-mode');
      if (mode===next) link.setAttribute('aria-current','page');
      else link.removeAttribute('aria-current');
    }
    const length = match?.[2] ? 'long' : match?.[1] ? 'standard' : null;
    window.RubberRallyPlayer.route(match ? match[1]||'' : null,length);
    if (next==='phone') {
      resizeCanvas();helpLink();
      if (!displayMode && phase==='idle' && available()) {phase='error';message=available();}
      render(true);
    }
    routeMode = next;
  }
  start.addEventListener('click',begin);
  $('phone-stop').addEventListener('click',()=>end('stopped','跟踪已停止。把手机平放可开始下一次校准。'));
  function recenter() {
    if(tracker.state.status!=='tracking')return;
    stopGame();epoch++;tracker.recenter();trail=[];
    centeredUntil=performance.now()+1800;
    render(true);setText('notice','已将当前手机位置设为位移原点。');
  }
  function applyCommand(c) {
    if(c.action==='feed')feed();
    else if(c.action==='end'){stopGame('练习已结束，可再次发球。');render(true);}
    else if(c.action==='recenter')recenter();
    else if(c.action==='settings'){$('phone-feed').value=c.feed;$('phone-rubber').value=c.rubber;render(true);}
  }
  function action(c){if(displayMode)mirror.command(c);else applyCommand(c);}
  $('phone-center').addEventListener('click',()=>action({action:'recenter'}));
  $('phone-serve').addEventListener('click',()=>action({action:'feed'}));
  $('phone-quick-serve').addEventListener('click',()=>action({action:'feed'}));
  $('phone-end-game').addEventListener('click',()=>action({action:'end'}));
  for(const id of ['phone-rubber','phone-feed']) $(id).addEventListener('change',()=>{
    if(displayMode)mirror.command({action:'settings',feed:$('phone-feed').value,rubber:$('phone-rubber').value});
    else render(true);
  });
  origin.addEventListener('input',()=>{if (!listening) render(true);});
  for (const button of document.querySelectorAll('[data-phone-view]')) {
    button.addEventListener('click',()=>{
      view = button.dataset.phoneView;
      for (const item of document.querySelectorAll('[data-phone-view]')) item.setAttribute('aria-pressed',item===button);
      render(true);
    });
  }
  function suspend() {
    if (listening || phase==='permission') end('stopped','页面已暂停采集。请平放手机，重新校准后继续。');
  }
  document.addEventListener('visibilitychange',()=>{if(document.hidden) suspend();});
  window.addEventListener('rubberbox:language',()=>render(true));
  window.addEventListener('pagehide',suspend);
  if(window.ResizeObserver)new window.ResizeObserver(refreshSize).observe(canvas);
  window.addEventListener('resize',refreshSize);
  window.addEventListener('hashchange',route);
  route();
})();
