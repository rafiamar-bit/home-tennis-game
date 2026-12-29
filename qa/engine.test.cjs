// engine.test.cjs
const test=require('node:test');
const assert=require('node:assert/strict');
const THREE=require('three'),V=THREE.Vector3;
require('../physics.js');require('../tracking.js');
const ball={R:.0335,M:.0577,CD:.55,RHO:1.21};
ball.A=Math.PI*ball.R**2;ball.KD=.5*ball.RHO*ball.CD*ball.A/ball.M;
const phys=makeTennisPhysics(THREE,ball,{NET_C:.914,NET_P:1.07,POST_X:6.4});
const {frame,impact,sweep,separation,stepBall}=phys;
const {Clock,Profile,findRim,valid,direction}=makeTennisTracking(THREE,phys);
function stroke({u=0,h=0,tilt=.04,yaw=0,speed=14,brush=6,side=0}={}){
  const f=frame(new V(),new V(1,0,0),direction(tilt,yaw));
  const patch=phys.localPoint(f,u,h);
  const hit=sweep(patch.clone().addScaledVector(f.n,1),patch.clone().addScaledVector(f.n,-1),f,f);
  if(!hit)return null;
  const initial={v:new V(0,1,11),w:new V(120,0,0)};
  return impact(initial,hit,new V(side,brush,-speed));
}
function fly(args){
  const b=stroke(args);b.p=new V(0,1,11.55);let event;
  for(let i=0;i<1000&&!event;i++)stepBall(b,1/240,(e,p)=>{event={name:e,x:p.x,z:p.z};});
  return event;
}
test('centre, sides, throat, tip, frame and air are distinct',()=>{
  for(const [u,h,zone] of [[0,0,'center'],[.09,0,'side'],[0,-.118,'throat'],[0,.12,'tip'],[.14,0,'frame'],[0,.18,'frame']]){
    assert.equal(stroke({u,h}).zone,zone);
  }
  assert.equal(stroke({u:.20}),null);
  assert.equal(stroke({h:.224}),null);
});
test('energy loss, twist and glancing frame deflection',()=>{
  const center=stroke(),off=stroke({u:.08}),rim=stroke({u:.124});
  assert.ok(center.v.length()>off.v.length() && off.v.length()>rim.v.length());
  assert.ok(rim.v.angleTo(off.v)>Math.PI/6);
  assert.ok(stroke({u:.16}).v.y<0);
  assert.notEqual(stroke({h:.12}).v.z,stroke({h:-.12}).v.z);
});
test('moving racket can traverse the entire ball between frames',()=>{
  const p=new V(),a=frame(new V(0,0,.44),new V(0,1,0),new V(0,0,-1));
  const b=frame(new V(0,0,-.43),a.axis,a.n);
  const hit=sweep(p,p,a,b);assert.ok(hit.t>.45&&hit.t<.49);
  assert.equal(impact({v:new V(0,0,-20),w:new V()},hit,new V(0,0,-2)),null);
});
test('closed face hits net, flat drive lands in, fast or open drive goes long',()=>{
  assert.equal(fly({tilt:-.09}).name,'net');
  const middle=fly({});assert.ok(middle.z< -5&&middle.z> -11.885);
  assert.ok(fly({tilt:.17}).z< -11.885);
  assert.ok(fly({speed:22}).z< -11.885);
  assert.ok(fly({speed:10}).z>middle.z);
  assert.ok(fly({yaw:.26}).x>4.115);
});
test('brushing reverses primary spin and lateral spin',()=>{
  assert.ok(stroke({brush:13}).w.x<0&&stroke({brush:-6}).w.x>0);
  assert.ok(stroke({side:7}).w.y*stroke({side:-7}).w.y<0);
});
test('court slip and net cord do not behave like a dead net hit',()=>{
  const bounce=spin=>{
    const b={p:new V(0,.034,8),v:new V(0,-5,12),w:new V(spin,0,0)};
    stepBall(b,1/240);assert.ok(b.v.y>0);return b.v.z;
  };
  assert.ok(bounce(300)>bounce(-150));
  for(const [height,name,sign] of [[.93,'tape',-1],[.86,'net',1]]){
    let kind;const b={p:new V(0,height,.02),v:new V(0,0,-17),w:new V()};
    stepBall(b,1/240,e=>kind=e);assert.equal(name,kind);assert.equal(Math.sign(b.v.z),sign);
  }
});
test('400 random legal sweeps remain finite',()=>{
  for(let i=0;i<400;i++){
    const out=stroke({u:.165*Math.sin(i),h:.16*Math.cos(i*8),tilt:.5*Math.sin(i*.41),speed:4+i%23});
    if(out)assert.ok([...out.v.toArray(),...out.w.toArray()].every(Number.isFinite));
  }
});
test('network median, different clocks, reordering and latency outliers',()=>{
  const c=new Clock();[20,24,22,650,20].forEach(v=>c.ping(v));
  assert.equal(c.network,11);
  assert.equal(c.stamp({seq:1,age:28,sent:96000},1000),886);
  assert.equal(c.stamp({seq:1,age:0,sent:96001},1040),null);
  assert.equal(c.stamp({seq:2,age:28,sent:96030},1850),null);
  c.observe(160);assert.equal(c.screen,75);
  for(let i=0;i<20;i++)c.observe(140-c.screen);
  assert.ok(c.screen>=130&&c.screen<=143);
  for(let i=0;i<50;i++)c.observe(-200);
  assert.ok(c.screen>=0);
});
const m={visible:true,hand:'R',hipX:.47,torso:.2,dt:.033,wr:[.32,0,-.44],normal:[0,0,-1],shaft:[1,0,0],src:'hand'};
test('automatic stance, jitter outlier, lost tracking and left hand',()=>{
  const p=new Profile();assert.equal(p.read(m,0,true),null);
  for(let i=1;i<22;i++)p.read({...m,hipX:i===3?.83:.47},i*33,true);
  assert.ok(p.ready&&p.anchor===.47&&p.last.f.center.x>.75);
  p.gap();assert.equal(p.read({...m,hand:'L'},1000,true).previous,null);
  p.reset();assert.equal(p.ready,false);
  assert.ok(valid(m));assert.equal(valid({...m,wr:[Infinity,0,0]}),false);
});
test('ring search identifies a synthetic rim, rejects a blank or straight wall',()=>{
  const data=new Uint8ClampedArray(320*190*4);
  const detect=()=>findRim(data,320,190,90,95,75,0);
  assert.equal(detect(),null);
  for(let i=0;i<320*190;i++)data.fill(i%320>175?112:38,i*4,i*4+4);
  assert.equal(detect(),null);
  for(let i=0;i<320*190;i++){
    const d=Math.hypot((i%320-165)/25.95,(Math.floor(i/320)-95)/21);
    if(Math.abs(d-1)<.065)data.fill(249,i*4,i*4+4);
  }
  const r=detect();assert.ok(r&&Math.hypot(r.cx-165,r.cy-95)<3);
});
test('original PLAN: minus 11 degrees, square, plus 20 degrees',()=>{
  const d=Math.PI/180;
  assert.equal(fly({brush:13,tilt:-11*d}).name,'net');
  const z=fly({brush:13,tilt:0}).z;
  assert.ok(z<0&&z>=-11.885);
  assert.ok(fly({brush:13,tilt:20*d}).z< -11.885);
});
test('a closed face without enough upward motion can bounce before the net',()=>{
  const result=fly({tilt:-11*Math.PI/180,brush:6});
  assert.equal(result.name,'bounce');assert.ok(result.z>0);
});
test('camera placement cancels, a step of 0.70 m produces the same retreat and return',()=>{
  for (const dist of [1.8,2.9,4.6,6.4]){
    const p=new Profile(),f=.84*16/9;
    for(let i=0;i<180;i++){
      const delta=i<35?0:i<80?.7:i<135?-.50:0;
      p.read({...m,aspect:16/9,hipX:.5,torso:.50*f/(dist+delta)},i*33,true);
      if([34,79,134,179].includes(i))assert.ok(Math.abs(p.z-12.2-delta)<.02);
      if(i===62)p.gap();
    }
  }
});
test('crouching with feet in place and transient jumps in scale do not move the baseline',()=>{
  const p=new Profile();
  for(let i=0;i<110;i++)p.read({...m,torso:i<45?.25:.21,hipHeight:i<45?.97:.78,foot:.926},i*33,true);
  assert.equal(p.z,12.2);assert.ok(p.hipHeight<.80);
  assert.equal(valid({...m,body:[[NaN,0,1]]}),false);
});
test('a racket held across the forearm is found and an invalid rim never reaches the renderer',()=>{
  const data=new Uint8ClampedArray(320*240*4);
  for(let i=0;i<320*240;i++){
    const d=Math.hypot((i%320-155)/21,(Math.floor(i/320)-75)/25.95);
    data.fill(Math.abs(d-1)<.065?249:31,i*4,i*4+4);
  }
  const r=findRim(data,320,240,155,150,75,.36,-Math.PI/2);
  assert.ok(r&&Math.abs(r.cy-75)<2.5);
  assert.equal(valid({...m,rim:{score:.86,ratio:.83,x:NaN,y:.5}}),false);
  assert.equal(valid({...m,rim:{score:.86,ratio:.83,x:.5,y:.5}}),true);
});
test('a slow but steady camera can establish a stance without synthesising a swing',()=>{
  const p=new Profile();
  for(let i=0;i<7;i++)p.read({...m,dt:.25,torso:.245},670*i,true);
  assert.equal(p.ready,true);assert.equal(p.z,12.2);
  assert.equal(p.v.length(),0);
  assert.ok(!p.read({...m,dt:.25,wr:[.6,.14,-.56]},5000,true).previous);
});
test('a coloured, tilted frame is distinguished from a grid of court netting',()=>{
  const data=new Uint8ClampedArray(340*215*4);
  const draw=(mirror,racket)=>{
    for(let y=0;y<215;y++){
      for(let x=0;x<340;x++){
        const u=x-209,v=y-74;
        const d=Math.hypot((u*.86-v*.51)/28,(u*.51+v*.86)/15);
        const frame=racket&&Math.abs(d-1)<.055;
        const net=y>=124&&(x%7===0||y%7===0);
        const k=4*((mirror?339-x:x)+y*340);
        data[k]=frame?237:net?24:47;
        data[k+1]=frame?37:net?24:123;
        data[k+2]=frame?65:net?24:139;
        data[k+3]=255;
      }
    }
  };
  for(const mirror of [false,true]){
    const run=prior=>findRim(data,340,215,mirror?192:147,110,68,mirror?Math.PI-.3:.3,prior);
    draw(mirror,false);assert.equal(run(),null);
    draw(mirror,true);
    const rim=run();
    assert.ok(rim&&Math.abs(rim.cx-(mirror?130:209))<4&&Math.abs(rim.cy-74)<4);
    assert.ok(run(rim.theta));
    draw(mirror,false);assert.equal(run(rim.theta),null);
  }
  assert.equal(valid({...m,rim:{score:.70,ratio:.65,x:.5,y:.5,a:-4,b:.01}}),false);
});

// ITF ball approval: dropped from 2.54 m onto a hard surface, the rebound is 1.35 to 1.47 m.
test('bounce height matches the ITF drop test',()=>{
  const b={p:new V(3,2.54+ball.R,5),v:new V(),w:new V()};let top=0,hit=false;
  for(let i=0;i<240*3;i++){phys.stepBall(b,1/240,e=>{if(e==='bounce')hit=true;});if(hit){if(b.v.y<=0)break;top=Math.max(top,b.p.y-ball.R);}}
  assert.ok(top>1.35&&top<1.47,`rebound ${top.toFixed(3)} m`);
});
test('zoom does not move the court or delete the reference stance',()=>{
 const p=new Profile();
 for(let i=0;i<100;i++){
   const zoom=i<40?1:i<70?.6:1.5;
   p.read({...m,zoom,torso:.22*zoom,hipX:.5+.08*zoom,foot:.5+.28*zoom},i*33,true);
   if(i>25){assert.ok(Math.abs(p.x)<.001);assert.ok(Math.abs(p.z-12.2)<.001)}
 }
 assert.equal(valid({...m,zoom:0}),false);
});
