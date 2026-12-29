// motion.test.cjs
const {test}=require('node:test');
const assert=require('node:assert/strict');
const THREE=require('three'), V=THREE.Vector3;
require('../tracking.js');require('../physics.js');
const physics=makeTennisPhysics(THREE,{R:.0335,M:.0577,RHO:1.21,CD:.55,A:.00353,KD:.021},
  {NET_C:.914,NET_P:1.07,POST_X:6.4});
const {Clock}=makeTennisTracking(THREE,physics);
const api=import('../src/playback.mjs');
const pose=(x,z,t)=>({t,f:physics.frame(new V(x,1,z),new V(1,0,0),new V(0,0,-1))});

test('time bias requires repeatable transverse evidence and a forward stroke',async()=>{
  const {crossing}=await api;
  const a=pose(.92,11.73,1055),b=pose(.68,11.53,1095);
  const incoming={p:new V(.8,1,11.5965),v:new V(0,0,8),t:1000};
  const m=crossing(a,b,incoming);
  assert.ok(Math.abs(m.error-75)<.01);
  assert.equal(crossing(a,{...b,t:1250},incoming),null);
  assert.equal(crossing(b,a,incoming),null);
  a.f.center.y=b.f.center.y=1.35;
  assert.equal(crossing(a,b,incoming),null);
});
test('no drift on repeated on-time swings and no learning from one miss',async()=>{
  const c=new Clock();
  for(let i=0;i<35;i++)c.observe(i%2?3:-3);
  assert.equal(c.screen,75);
  for(const value of [77,-120,160,72,76])c.observe(value);
  assert.equal(c.screen,75);
  assert.ok(c.observe(74));
  assert.equal(c.screen,149);
  for(let i=0;i<30;i++)c.observe(150-c.screen);
  assert.equal(c.screen,149);
});
test('view prediction never mutates physics or predicts through an outage',async()=>{
  const {presentPose}=await api;
  const a=pose(.81,11.51,40);
  Object.assign(a,{continuous:true,coherent:true,previousFace:pose(.79,11.7,10).f,delta:.03,velocity:new V(1,3,-16)});
  const start=a.f.center.clone(),draw=presentPose(a,60,physics);
  assert.ok(draw.f.center.distanceTo(start)>.06&&draw.f.center.distanceTo(start)<=.080001);
  assert.deepEqual(a.f.center,start);
  assert.equal(presentPose(a,140,physics),a);
  a.coherent=false;
  assert.equal(presentPose(a,20,physics),a);
});
test('foot locks under small jitter then releases for a real step',async()=>{
  const {support}=await api;
  let state=support(null,new V(.4,.09,12),0,1);
  for(let t=1;t<=12;t++)state=support(state,new V(.4+.003*t,.09,12),t*33,1);
  assert.ok(state.fixed&&Math.abs(state.p.x-.403)<.001);
  state=support(state,new V(.51,.2,12),440,1);
  assert.ok(!state.fixed&&state.p.x===.51);
});
test('forehand depth and backhand depth stay independent',async()=>{
  const {Reach}=await api;const r=new Reach();
  for(const v of [.77,.76,1.1,.78,.74,1.9])r.add('L',v);
  assert.equal(r.get('L'),.77);assert.equal(r.get('R'),.9);
  r.clear();assert.equal(r.get('L'),.9);
});
test('contact catch-up consumes the exact elapsed time and stops on a point',async()=>{
  const {advance}=await api;
  let t=0,eventCount=0;
  const step=(b,h,ev)=>{if(t<.04&&t+h>=.04)ev();t+=h;};
  const run=()=>advance({},.137,1/240,step,()=>eventCount++,()=>true);
  assert.ok(Math.abs(run()-.137)<1e-6);assert.equal(eventCount,1);
  t=0;eventCount=0;
  const end=advance({},.3,1/240,step,()=>eventCount++,()=>!eventCount);
  assert.ok(end<.045&&eventCount===1);
});
test('bounded local diagnostics distinguish camera, rendering, network and wall estimates',async()=>{
  const {Timing}=await api;
  const m=new Timing();
  for(let i=0;i<360;i++){m.draw(i*16,i*16+7);m.pose(i*33,41,12);}
  const r=m.report();assert.equal(r.interval.p95,16);assert.equal(r.camera.n,240);
  assert.equal(r.gap.p50,33);assert.equal(r.network.p95,12);
  assert.ok(m.displayEstimate(true)>m.displayEstimate(false));
  assert.equal(m.history.length,60);
});
test('cue learns independently and rejects distant swings',async()=>{
 const c=new (await api).SwingCue();
 for(const e of [-80,-60,520])c.observe('R',.295,e);
 assert.ok(Math.abs(c.lead('R')-.26)<1e-6);assert.equal(c.lead('L'),.295);
 c.reset();assert.equal(c.lead('R'),.295);
});
test('turning grip keeps head radius',async()=>{
 const d=physics.rim.offset;
 const f=v=>physics.frame(v.clone().multiplyScalar(d),v,new V(0,0,-1));
 const mid=(await api).swingFrame(f(new V(1,0,0)),f(new V(0,1,0)),.5,physics);
 assert.ok(Math.abs(mid.center.length()-d)<1e-6);
});
test('camera prediction is bounded and expires',async()=>{
 const p={...pose(0,0,1),previousFace:pose(-.2,0,0).f,joints:[],continuous:true,coherent:true,delta:.09,velocity:new V(4,0,0)};
 const {presentPose}=await api;
 assert.ok(Math.abs(presentPose(p,145,physics).f.center.x-.115)<1e-6);
 assert.equal(p.f.center.x,0);assert.equal(presentPose(p,196,physics),p);
});
