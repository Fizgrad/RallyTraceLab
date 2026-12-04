(() => {
  'use strict';
  const $=id=>document.getElementById(id);
  const panel=$('lan-panel'), manual=$('lan-manual'), mirror=window.RubberPhoneMirror;
  const network=window.RubberLan;
  const joinPrefix='#phone-join=';
  const scene=$('phone-scene');
  let role='', peer=null, invitation='', code='', answer='', paired=false, routeHash='', busy=false;

  const labels={idle:'待配对',preparing:'正在准备',waiting:'等待手机',connecting:'正在连接',connected:'已连接',disconnected:'连接中断',error:'未连接'};
  function joinedToken(value) {
    const raw=value.trim();
    if(network.validToken(raw)) return raw;
    try {
      const url=new URL(raw);
      const token=url.hash.slice(joinPrefix.length);
      if(url.origin===location.origin && url.hash.startsWith(joinPrefix) && network.validToken(token)) return token;
    } catch {}
    return '';
  }
  function currentToken() {return location.hash.startsWith(joinPrefix)?joinedToken(location.hash.slice(joinPrefix.length)):'';}
  function inviteUrl(token) {
    const localFile=location.protocol==='file:';
    const loopback=/^(localhost|127\.[\d.]+|\[::1\])$/i.test(location.hostname);
    const url=!network.serverPairing && (localFile||loopback)
      ?new URL('https://fizgrad.github.io/RallyTraceLab/'):new URL(location.pathname,location.origin);
    const language=new URLSearchParams(location.search).get('lang');
    if(language==='en'||language==='zh') url.searchParams.set('lang',language);
    url.hash='phone-join='+token;
    return url.href;
  }
  function displayCode(url) {
    const qr=qrcodegen.QrCode.encodeText(url,qrcodegen.QrCode.Ecc.MEDIUM);
    const canvas=$('lan-qr'),scale=5,margin=4;
    canvas.width=canvas.height=(qr.size+2*margin)*scale;
    const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.fillStyle='#152019';
    for(let y=0;y<qr.size;y++) for(let x=0;x<qr.size;x++) if(qr.getModule(x,y))
      ctx.fillRect((x+margin)*scale,(y+margin)*scale,scale,scale);
  }
  function note(message='') { $('lan-action-note').textContent=message; }
  function drop() {
    const old=peer;peer=null;paired=false;busy=false;
    if(mirror) mirror.disconnect();
    old?.close();
    invitation=code=answer='';
  }
  function clearInputs() {
    $('lan-in').value='';$('lan-out').value='';$('lan-invite').value='';manual.open=!network.qrPairing;note();
  }
  function explain(reason) {
    const key=String(reason||'').toLowerCase();
    if(/invite-unavailable|expired|gone|not-found|not_found|unknown-room|404|410/.test(key)) return '邀请已过期或不存在。请在电脑大屏生成新邀请，再用手机扫描。';
    if(/claimed|already|conflict|taken|occupied|409/.test(key)) return '这份邀请已被使用。请在电脑上重新生成邀请后扫描。';
    if(/signal-unavailable/.test(key)) return '暂时无法读取配对服务。请检查网页连接，或展开手动配对。';
    if(/unsupported|insecure|secure-context/.test(key)) return '请用支持 WebRTC 的浏览器通过 HTTPS 打开两端页面。';
    if(/invalid|format|mismatch|wrong|code|bad/.test(key)) return '配对文本不匹配。请完整复制本次邀请或对应的手机回复。';
    return '未能建立连接。请确认两端连接同一个允许设备互访的 Wi-Fi，并在电脑上重新生成邀请。';
  }
  function showState(phase,reason='',custom='') {
    if(!role) return;
    const host=role==='host', connected=phase==='connected';
    const retry=phase==='disconnected'||phase==='error'||phase==='idle';
    const manualOnly=['manual-only','invite-expired','signal-unavailable'].includes(reason);
    if(manualOnly) invitation='';
    if(retry && !host) answer='';
    const canShare=host && invitation && !connected && !retry;
    $('lan-state').textContent=phase==='waiting' && !host?'等待电脑':retry && !host && phase==='idle'?'待连接':labels[phase]||'待配对';
    $('lan-title').textContent=host?'连接手机球拍':'连接电脑大屏';
    $('lan-code-view').hidden=!canShare;
    $('lan-copy-link').hidden=!canShare;
    $('lan-join').hidden=!network.qrPairing || host || !retry;
    $('lan-invite-field').hidden=!network.qrPairing || host || !retry || !!currentToken();
    $('lan-start').hidden=!host || (phase==='preparing') || connected;
    $('lan-start').textContent=phase==='idle'?'生成邀请':'生成新邀请';
    $('lan-disconnect').hidden=!connected && phase!=='connecting' && phase!=='waiting';
    $('lan-disconnect').textContent=connected?'断开连接':'取消配对';
    manual.hidden=connected || phase==='preparing' || (host && !code);
    const outgoing=host?code:answer;
    $('lan-out-field').hidden=!outgoing;$('lan-copy-text').hidden=!outgoing;
    $('lan-out').value=outgoing;
    $('lan-out-label').textContent=host?'电脑邀请文本':'手机回复文本';
    $('lan-in-label').textContent=host?'手机回复文本':'电脑邀请文本';
    $('lan-exchange').textContent=host?'接收手机回复':'生成手机回复';
    $('lan-exchange').disabled=busy || !window.RTCPeerConnection;
    $('lan-in-field').hidden=!host && !!answer;$('lan-exchange').hidden=!host && !!answer;
    $('lan-manual-hint').textContent=host?'把电脑邀请文本发到手机，在手机控制器中生成回复，再把回复粘贴到这里。':'粘贴电脑发来的邀请文本，生成回复并复制给电脑。';
    let text=custom;
    if(!text){
      if(phase==='connected') text=host?'手机已连接。在手机上水平校准后拿起挥拍，这里会同步显示动作和球路。':'已连接电脑。在此页开始水平校准，然后拿起手机挥拍。';
      else if(phase==='preparing') text='正在准备本机的连接信息…';
      else if(phase==='connecting') text=answer?'把下方手机回复文本发给电脑，等待连接。':'正在建立设备间的直连…';
      else if(phase==='waiting' && host && canShare) text='手机连上同一 Wi-Fi，用系统相机扫码，打开链接后会自动连接。二维码 3 分钟内有效。';
      else if(phase==='waiting' && host && manualOnly) text=reason==='invite-expired'?'二维码邀请已过期。可生成新邀请，或用下方配对文本继续。':network.qrPairing?'暂时无法连接扫码配对服务。可以重新生成邀请，或展开手动配对。':'在同一局域网的手机上打开本站，进入「手机控制器」。把下方电脑邀请文本发到手机。';
      else if(phase==='waiting' && host) text='正在生成手机邀请…';
      else if(phase==='waiting' && !host) text='请复制下方回复文本，在电脑大屏的手动配对区粘贴并确认。';
      else if(phase==='error') text=explain(reason);
      else if(phase==='disconnected') text='设备连接已断开。请保持两端网页在前台，重新配对。';
      else if(!network.qrPairing) text=host?'生成邀请后，把电脑邀请文本发到同一局域网的手机。':'让两台设备连入同一局域网，在电脑上打开「电脑大屏」，把电脑的邀请文本粘贴到下方。';
      else if(host) text='生成邀请后，用同一局域网中的手机扫码。';
      else text='用手机系统相机扫描电脑大屏上的二维码，或在这里粘贴电脑提供的邀请链接。';
    }
    $('lan-message').textContent=text;
  }
  function makePeer() {
    const p=new network.Peer();peer=p;
    p.addEventListener('status',e=>{
      if(peer!==p)return;
      const {phase,reason}=e.detail;
      if(phase==='connected' && !paired) {
        paired=true;
        mirror.connect(role==='host'?'display':'controller',(kind,payload)=>kind==='frame'?p.sendFrame(payload):p.sendControl(payload));
      } else if((phase==='disconnected'||phase==='error'||phase==='idle') && paired) {
        paired=false;mirror.disconnect();
      }
      showState(phase,reason);
    });
    p.addEventListener('frame',e=>{if(peer===p && paired && role==='host')mirror.receive('frame',e.detail);});
    p.addEventListener('control',e=>{if(peer===p && paired && role==='phone')mirror.receive('command',e.detail);});
    return p;
  }
  async function host() {
    drop();clearInputs();
    if(!window.RTCPeerConnection){showState('error','unsupported');return;}
    const p=makePeer();showState('preparing');
    try {
      const result=await p.host();if(peer!==p)return;
      code=result.offer;
      if(result.token) {
        invitation=inviteUrl(result.token);displayCode(invitation);
      } else manual.open=true;
      showState(p.phase,p.reason);
    } catch(e){if(peer===p)showState('error',e.code);}
  }
  async function join(manualOffer=false) {
    if(busy)return;
    const offered=$('lan-in').value.trim();
    const token=currentToken()||joinedToken($('lan-invite').value);
    if(manualOffer?!offered:!token) {note(manualOffer?'请粘贴完整的电脑邀请文本。':'请扫描二维码，或粘贴电脑提供的完整邀请链接。');return;}
    drop();note();busy=true;
    const p=makePeer();
    try {
      if(manualOffer) {
        const reply=await p.joinManual(offered);if(peer!==p)return;
        answer=reply;manual.open=true;
      } else await p.join(token);
      if(peer===p)showState(p.phase,p.reason);
    } catch(e){if(peer===p)showState('error',e.code);}
    finally {if(peer===p){busy=false;$('lan-exchange').disabled=false;}}
  }
  async function accept() {
    const value=$('lan-in').value.trim(),p=peer;
    if(!p||busy)return;
    if(!value){note('请先粘贴手机回复文本。');return;}
    busy=true;$('lan-exchange').disabled=true;note();
    try {await p.answerManual(value);}
    catch(e){if(peer===p)note(explain(e.code));}
    finally {if(peer===p){busy=false;$('lan-exchange').disabled=false;}}
  }
  async function copy(value,isLink) {
    if(!value)return;
    const localPeer=peer;
    try {
      await navigator.clipboard.writeText(value);
      if(peer===localPeer)note(isLink?'邀请链接已复制。':'配对文本已复制。');
    } catch {
      if(peer!==localPeer)return;
      const input=isLink?$('lan-invite'):$('lan-out');
      if(isLink){$('lan-invite-field').hidden=false;input.value=value;}
      else manual.open=true;
      input.focus();input.select();note('请复制选中的内容。');
    }
  }
  function route(force=false) {
    if(!force && routeHash===location.hash)return;
    if(routeHash && routeHash!==location.hash && isExpanded()) exitTheater(false);
    routeHash=location.hash;
    const next=routeHash==='#phone-display'?'host':routeHash==='#phone-controller'||routeHash.startsWith('#phone-join=')?'phone':'';
    if(!next && !role){panel.hidden=true;updateTabs('solo');return;}
    drop();clearInputs();role=next;panel.hidden=!next;updateTabs(next||'solo');
    if(next==='host')host();
    else if(next==='phone') {
      if(currentToken() && network.qrPairing) join();
      else showState('idle');
    }
  }
  function updateTabs(active) {
    for(const a of $('lan-roles').children) {
      if(a.dataset.lanRole===active)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');
    }
    $('phone-heading').textContent={host:'电脑大屏',phone:'手机控制器',solo:'手机球拍'}[active];
    $('phone-intro').textContent={host:'用手机挥拍，在电脑上看拍面、球路与落点。',phone:'连接电脑后在手机上校准，保持此页打开即可挥拍。',solo:'拿起手机，观察挥拍轨迹、拍面方向和三轴加速度。'}[active];
  }
  function isExpanded() {
    return document.fullscreenElement===scene || scene.classList.contains('lan-expanded');
  }
  function fullscreenState() {
    const active=isExpanded(),b=$('lan-fullscreen');
    const label=active?'退出全屏':'网页全屏';
    b.setAttribute('aria-pressed',active);
    b.title=label;b.setAttribute('aria-label',label);
    $('lan-fullscreen-label').textContent=label;
    b.querySelector('use').setAttribute('href',active?'#i-collapse':'#i-expand');
    document.body.classList.toggle('lan-overlay-open',scene.classList.contains('lan-expanded'));
  }
  function exitTheater(returnHistory=true) {
    const inPage=scene.classList.contains('lan-expanded');
    scene.classList.remove('lan-expanded');
    if(document.fullscreenElement===scene)document.exitFullscreen().catch(()=>{});
    fullscreenState();
    if(returnHistory && inPage && history.state?.phonePreview===location.hash) history.back();
  }
  $('lan-fullscreen').addEventListener('click',async()=>{
    if(isExpanded()) {exitTheater();return;}
    const activeRoute=location.hash;
    if(role==='host' && scene.requestFullscreen) {
      try {await scene.requestFullscreen();return;} catch { /* Use the page viewport where native fullscreen is unavailable. */ }
    }
    if(location.hash!==activeRoute) return;
    scene.classList.add('lan-expanded');
    // Mobile Back dismisses the preview before it can leave the connected controller.
    try {history.pushState({...history.state,phonePreview:activeRoute},'',location.href);} catch {}
    fullscreenState();
  });
  document.addEventListener('fullscreenchange',fullscreenState);
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape' && scene.classList.contains('lan-expanded')){e.preventDefault();exitTheater();}
  });
  window.addEventListener('popstate',()=>{
    const restored=history.state?.phonePreview===location.hash && !$('phone-workspace').hidden;
    if(restored || scene.classList.contains('lan-expanded')){
      scene.classList.toggle('lan-expanded',restored);fullscreenState();
    }
  });
  $('lan-start').addEventListener('click',host);
  $('lan-join').addEventListener('click',()=>join());
  $('lan-exchange').addEventListener('click',()=>role==='host'?accept():join(true));
  $('lan-disconnect').addEventListener('click',()=>{drop();clearInputs();showState('idle');});
  $('lan-copy-link').addEventListener('click',()=>copy(invitation,true));
  $('lan-copy-text').addEventListener('click',()=>copy(role==='host'?code:answer,false));
  window.addEventListener('hashchange',()=>route());
  window.addEventListener('pagehide',drop);
  window.addEventListener('pageshow',e=>{if(e.persisted)route(true);});
  route(true);
})();
