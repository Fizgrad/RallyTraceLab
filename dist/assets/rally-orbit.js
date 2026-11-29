(() => {
  'use strict';
  const canvas = document.getElementById('rally-canvas');
  const defaults = {yaw:28,pitch:20,zoom:1};
  const camera = {...defaults};
  const perspective = document.querySelector('[data-rally-view="perspective"]');
  let frame = 0;

  function changeCamera() {
    if (canvas.dataset.view!=='perspective') {
      camera.yaw = 0;
      camera.pitch = canvas.dataset.view==='top' ? 88 : 0;
      camera.zoom = 1;
      perspective.click();
    }
  }
  function redraw() {
    if (frame) return;
    frame = requestAnimationFrame(()=>{
      frame = 0;
      canvas.dispatchEvent(new Event('rubberbox:orbit'));
    });
  }
  function rotate(yaw,pitch) {
    changeCamera();
    camera.yaw = ((camera.yaw+yaw+180)%360+360)%360-180;
    camera.pitch = Math.max(-80,Math.min(89,camera.pitch+pitch));
    redraw();
  }
  function zoom(factor) {
    changeCamera();
    camera.zoom = Math.max(.55,Math.min(3,camera.zoom*factor));
    redraw();
  }
  function reset() {
    Object.assign(camera,defaults);
    if (canvas.dataset.view!=='perspective') perspective.click();
    redraw();
  }
  window.RubberRallyOrbit = {camera};
  window.RubberScene.bindOrbitInput(canvas,(dx,dy)=>rotate(-dx*.40,dy*.34),zoom);
  canvas.addEventListener('keydown',e=>{
    if (e.ctrlKey||e.metaKey||e.altKey) return;
    switch (e.key) {
      case 'ArrowLeft': rotate(6,0); break;
      case 'ArrowRight': rotate(-6,0); break;
      case 'ArrowUp': rotate(0,5); break;
      case 'ArrowDown': rotate(0,-5); break;
      case '+': case '=': zoom(1.12); break;
      case '-': zoom(1/1.12); break;
      case 'Home': reset(); break;
      default: return;
    }
    e.preventDefault();
  });
  document.getElementById('rally-reset-camera').addEventListener('click',reset);
})();
