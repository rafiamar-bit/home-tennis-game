// camera.js
/* Camera controls shared by the display and phone. A camera is only opened
   by a user action. The browser may expose fewer controls than the device. */
globalThis.makeTennisCamera = function makeTennisCamera(media, video, select, onReset, onLost, onFrame) {
  const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
  let stream=null,job=0,active='',frames=[],pending=false,lastZoom=0,changes=0,watch=null,stamp=null;
  const save=choice=>{try{localStorage.setItem('tennis.input',choice);}catch{}};
  const read=()=>{try{return localStorage.getItem('tennis.input')||'user';}catch{return 'user';}};
  const track=()=>stream?.getVideoTracks()[0];
  const close=s=>s?.getTracks().forEach(t=>t.stop());
  const info=()=>track()?.getSettings?.()||{};
  const caps=()=>track()?.getCapabilities?.()||{};
  const modes=['focusMode','exposureMode','whiteBalanceMode'];
  const stale=x=>x!==job;
  function describe(){
    const s=info();
    const facing=s.facingMode==='environment'?'אחורית':s.facingMode==='user'?'קדמית':track()?.label||'מצלמה';
    return [facing,s.height?s.height+'p':'',s.frameRate?Math.round(s.frameRate)+' fps':'',
      s.zoom?'×'+Number(s.zoom).toFixed(1):'',s.focusMode==='continuous'?'מיקוד רציף':''].filter(Boolean).join(' · ');
  }
  async function list(){
    if(!media?.enumerateDevices)return;
    try{
      const devices=(await media.enumerateDevices()).filter(d=>d.kind==='videoinput'&&d.deviceId);
      for(const item of [...select.options])if(item.value.startsWith('id:'))item.remove();
      devices.forEach((d,i)=>select.add(new Option(d.label||'מצלמה '+(i+1),'id:'+d.deviceId)));
      const value=active||read();
      if([...select.options].some(o=>o.value===value))select.value=value;
    }catch{}
  }
  if(['environment','user'].includes(read()))select.value=read();
  media?.addEventListener?.('devicechange',list);
  list();
  function detach(){
    if(watch!==null)video.cancelVideoFrameCallback?.(watch);
    watch=null;stamp=null;
    close(stream);stream=null;video.srcObject=null;
    frames=[];changes=0;pending=false;
  }
  function stop(){job++;detach();onReset();}
  function watchFrames(id){
    if(stale(id)||!video.requestVideoFrameCallback)return;
    watch=video.requestVideoFrameCallback((now,meta)=>{
      if(stale(id))return;
      stamp={now,media:meta.mediaTime,capture:meta.captureTime};
      watchFrames(id);
      onFrame?.(now);
    });
  }
  async function constraints(t,options){
    if(!t?.applyConstraints)return;
    try{await t.applyConstraints({...t.getConstraints?.(),advanced:[options]});}
    catch{ /* Optional controls can be rejected independently. */ }
  }
  async function open(choice=select.value){
    if(!media?.getUserMedia)throw Error('נדרש דפדפן עם גישה למצלמה דרך HTTPS או קובץ מקומי');
    const id=++job,old=active;
    const switching=!!stream;
    detach();onReset();
    const supported=media.getSupportedConstraints?.()||{};
    const base={width:{ideal:1280},height:{ideal:720},frameRate:{ideal:60},...(supported.zoom?{zoom:true}:{})};
    const fetchStream=async key=>{
      const want=key.startsWith('id:')?{deviceId:{exact:key.slice(3)}}:{facingMode:{exact:key}};
      try{return await media.getUserMedia({audio:false,video:{...base,...want}});}
      catch(e){
        if(e.name==='NotAllowedError'||stale(id))throw e;
        const {zoom,...plain}=base;
        return await media.getUserMedia({audio:false,video:{...plain,...want}});
      }
    };
    let s,warning='';
    try{
      try{s=await fetchStream(choice);}
      catch(e){
        if(stale(id)||e.name==='NotAllowedError')throw e;
        if(switching&&old&&old!==choice){
          choice=old;warning='העדשה לא זמינה. חזרנו למצלמה הקודמת';
          try{s=await fetchStream(old);}catch{}
        }
        if(!s){
          s=await media.getUserMedia({audio:false,video:{width:{ideal:1280},height:{ideal:720},frameRate:{ideal:60}}});
          const settings=s.getVideoTracks()[0].getSettings();
          choice=settings.deviceId?'id:'+settings.deviceId:settings.facingMode||'user';
          if(switching)warning='העדשה לא זמינה. נבחרה מצלמה זמינה';
        }
      }
      if(stale(id)){close(s);return null;}
      stream=s;video.srcObject=s;await video.play();
      if(stale(id))return null;
      const t=track(),c=caps();
      t.addEventListener?.('ended',()=>{if(!stale(id)){stop();onLost();}},{once:true});
      const auto={};
      for(const key of modes)if(c[key]?.includes('continuous'))auto[key]='continuous';
      if(Object.keys(auto).length)await constraints(t,auto);
      if(stale(id))return null;
      if(c.zoom && Number.isFinite(c.zoom.min) && info().zoom>Math.max(1,c.zoom.min))
        await constraints(t,{...auto,zoom:Math.max(1,c.zoom.min)});
      if(stale(id))return null;
      active=choice;save(choice);lastZoom=performance.now();watchFrames(id);
      await list();return stale(id)?null:{description:describe(),warning};
    }catch(e){if(!stale(id))detach();throw e;}
  }
  // Normalized shoulder-to-hip size and crop margins, never chase a stroke.
  // Only reframe between feeds. Conservative limits leave room for the swing.
  async function fit(m,now,quiet){
    const id=job,t=track(),z=caps().zoom,s=info();
    if(!t||!quiet||pending||!z||!Number.isFinite(z.max)||!Number.isFinite(z.min)||!s.zoom||changes>=3)return;
    if(!m?.visible){frames=[];return;}
    const margin=Math.min(m.hipX,1-m.hipX);
    const upper=m.L2?.[0]?.[1]??.2;
    const feet=Math.max(m.L2?.[27]?.[1]??.8,m.L2?.[28]?.[1]??.8);
    const factor=Math.min(.218/m.torso,Math.max(.6,(margin-.06)/.30),.44/Math.max(.05,.5-upper,feet-.5));
    frames.push(factor);if(frames.length>12)frames.shift();
    if(frames.length<8 || now-lastZoom<420)return;
    const k=frames.slice().sort((a,b)=>a-b)[Math.floor(frames.length/2)];
    if(k>.90&&k<1.17)return;
    const step=z.step||.01;
    const target=clamp(z.min+Math.round((s.zoom*clamp(k,.68,1.55)-z.min)/step)*step,z.min,Math.max(z.min,Math.min(2.3,z.max)));
    if(Math.abs(target-s.zoom)<.05)return;
    pending=true;lastZoom=now;changes++;frames=[];
    const opt={zoom:target};
    for(const key of modes)if(caps()[key]?.includes('continuous'))opt[key]='continuous';
    await constraints(t,opt);
    if(stale(id))return;
    pending=false;
    if(Math.abs(info().zoom-s.zoom)>.025)onReset();
  }
  function age(now,dt){
    if(stamp && Number.isFinite(stamp.capture) && now>=stamp.capture && now-stamp.capture<450)return now-stamp.capture;
    const period=1000/(info().frameRate||1/dt);
    const delivery=stamp?clamp(now-stamp.now,0,period*2):0;
    // A skipped inference is not a longer exposure.
    return delivery+clamp(period*.65,8,70);
  }
  return {open,stop,fit,describe,age,info,time:()=>stamp?.media??video.currentTime,get busy(){return pending;},get active(){return !!stream;}};
};
