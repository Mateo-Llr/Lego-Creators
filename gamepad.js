// Manette standard (XInput / DualShock / DualSense) :
// stick gauche = déplacement / conduite, stick droit = caméra, A = saut,
// gâchettes LT/RT = dézoom/zoom, triangle/Y = interaction,
// maintenir triangle = roue de commandes (menu R), stick droit pour choisir.
(()=>{
  'use strict';
  const DEAD=.16,HOLD=.32;
  const state=window.GamepadState={connected:false,moveX:0,moveY:0,lookX:0,lookY:0,run:false,jump:false,zoomIn:0,zoomOut:0,accelerate:false,reverse:false,handbrake:false};
  const dz=v=>{v=Math.max(-1,Math.min(1,Number(v)||0));const a=Math.abs(v);return a<DEAD?0:Math.sign(v)*Math.pow((a-DEAD)/(1-DEAD),1.35);};
  const pressed=(b)=>!!(b&&(b.pressed||b.value>.55));
  let raf=0,last=0,triWas=false,triAt=0,menuMode=false,interacted=false;
  function keyE(type){const e=new KeyboardEvent(type,{key:'e',code:'KeyE',keyCode:69,which:69,bubbles:true,cancelable:true});document.dispatchEvent(e);}
  function tick(now){
    raf=requestAnimationFrame(tick);
    const pads=navigator.getGamepads?navigator.getGamepads():[];
    let pad=null;for(let i=0;i<pads.length;i++)if(pads[i]&&pads[i].connected){pad=pads[i];break;}
    state.connected=!!pad;
    if(!pad){state.moveX=state.moveY=state.lookX=state.lookY=0;state.run=state.jump=state.zoomIn=state.zoomOut=state.accelerate=state.reverse=state.handbrake=false;triWas=false;triAt=0;if(menuMode&&window.CommandWheel)CommandWheel.close();menuMode=false;return;}
    const a=pad.axes||[];state.moveX=dz(a[0]);state.moveY=dz(a[1]);state.lookX=dz(a[2]??a[3]??0);state.lookY=dz(a[3]??a[4]??0);
    const b=pad.buttons||[];state.jump=pressed(b[0]);state.run=pressed(b[10]);state.zoomOut=Math.max(0,Math.min(1,Number(b[6]?.value)||0));state.zoomIn=Math.max(0,Math.min(1,Number(b[7]?.value)||0));state.reverse=false;state.accelerate=false;state.handbrake=pressed(b[1]);
    // Certains pilotes ne renseignent que pressed, sans value exploitable.
    if(pressed(b[6])&&state.zoomOut===0)state.zoomOut=1;if(pressed(b[7])&&state.zoomIn===0)state.zoomIn=1;
    const dt=last?Math.min(.05,Math.max(0,(now-last)/1000)):0;if(window.GamepadZoom&&dt>0)window.GamepadZoom((state.zoomIn-state.zoomOut)*12*dt);
    const tri=pressed(b[3]);
    if(tri&&!triWas){triAt=now;menuMode=false;interacted=false;}
    if(tri&&triWas&&!menuMode&&now-triAt>=HOLD){
      menuMode=true;
      if(window.CommandWheel)CommandWheel.open(false);
    }
    if(tri&&menuMode&&window.CommandWheel){
      const x=state.lookX,y=state.lookY;
      if(Math.hypot(x,y)>.28)CommandWheel.controllerAim(x,y);
      else CommandWheel.controllerAim(0,0);
    }
    if(!tri&&triWas){
      if(menuMode){if(window.CommandWheel)CommandWheel.controllerChoose();}
      else if(!interacted){keyE('keydown');keyE('keyup');interacted=true;}
      menuMode=false;triAt=0;
    }
    triWas=tri;
    last=now;
  }
  if(navigator.getGamepads)raf=requestAnimationFrame(tick);
  addEventListener('blur',()=>{if(menuMode&&window.CommandWheel)CommandWheel.close();menuMode=false;triWas=false;});
  addEventListener('gamepaddisconnected',()=>{state.connected=false;if(window.CommandWheel)CommandWheel.close();menuMode=false;triWas=false;});
})();
