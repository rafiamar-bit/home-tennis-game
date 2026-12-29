// camera.test.cjs
const test=require('node:test'),assert=require('node:assert/strict');
require('../camera.js');
global.Option=class{constructor(label,value){this.value=value;this.label=label;}remove(){}};
function setup(){
  const media={enumerateDevices:async()=>[{kind:'videoinput',deviceId:'usb',label:'USB'}],
    async getUserMedia(req){
      const facing=req.video.facingMode?.exact||req.video.deviceId?.exact;
      if(facing==='bad')throw Object.assign(Error(),{name:'NotFoundError'});
      const state={zoom:1,facingMode:facing,height:720};
      const t={getSettings:()=>({...state}),getCapabilities:()=>({zoom:{min:1,max:3,step:.1},
        focusMode:['continuous'],whiteBalanceMode:['continuous'],exposureMode:['continuous']}),
        applyConstraints:async q=>Object.assign(state,q.advanced[0]),stop:()=>{t.stopped=true;}};
      return {getTracks:()=>[t],getVideoTracks:()=>[t]};
    }};
  const screen={play:async()=>{}},sel={options:[],value:'user',add(o){this.options.push(o);}};
  let count=0;
  const cam=makeTennisCamera(media,screen,sel,()=>count++,()=>{});
  return {cam,screen,sel,count:()=>count};
}
test('switch front, back and USB. Stop previous tracks and recover missing camera',async()=>{
  const {cam,screen,sel}=setup();
  await cam.open();const old=screen.srcObject.getTracks()[0];
  await cam.open('environment');assert.ok(old.stopped);assert.equal(cam.info().facingMode,'environment');
  await cam.open('id:usb');assert.equal(cam.info().facingMode,'usb');
  assert.ok(sel.options.some(o=>o.label==='USB'));
  assert.ok((await cam.open('id:bad')).warning);
  assert.equal(cam.info().facingMode,'usb');
  cam.stop();assert.ok(!cam.active && !screen.srcObject);
});
test('auto focus/white balance/exposure and bounded zoom only while quiet',async()=>{
  const {cam,count}=setup();await cam.open();
  for(const k of ['focusMode','exposureMode','whiteBalanceMode'])assert.equal(cam.info()[k],'continuous');
  const frame={visible:true,hipX:.5,torso:.13};
  for(let i=0;i<15;i++)await cam.fit(frame,performance.now()+1000+i*33,false);
  assert.equal(cam.info().zoom,1);
  for(let i=0;i<15;i++)await cam.fit(frame,performance.now()+2000+i*33,true);
  assert.ok(cam.info().zoom>1&&cam.info().zoom<=2.3);assert.equal(count(),1);
});
test('remember a clipped swing and widen between balls without a calibration reset',async()=>{
 const {cam,screen,count}=setup();await cam.open();
 const track=screen.srcObject.getTracks()[0];
 await track.applyConstraints({advanced:[{zoom:1.6}]});
 const now=performance.now()+2500;
 const m={visible:true,hipX:.5,torso:.19};
 await cam.fit({...m,L2:{16:[.015,.4]}},now,false);
 assert.equal(cam.info().zoom,1.6);
 for(let i=1;i<=8;i++)await cam.fit(m,now+i*90,true);
 assert.ok(cam.info().zoom<1.6);assert.equal(count(),1);
});
