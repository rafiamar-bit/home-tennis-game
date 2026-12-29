// mirror.test.cjs
const {test}=require('node:test'),assert=require('node:assert/strict'),T=require('three'),V=T.Vector3;
require('../physics.js');
const physics=makeTennisPhysics(T,{R:.0335,M:.0577},{});
function pose(t,x,hand='R'){
  const wr=new V(x,.15,-.1),joints=Array.from({length:33},()=>new V());
  joints[hand==='R'?16:15]=wr;
  const f=physics.frame(new V(x+.5,1.1,12),new V(1,0,0),new V(0,0,-1));
  return {t,hand,wr,joints,f,continuous:true};
}
for(const side of [1,-1])test('learn, play and anticipate the matching arm only '+side,async()=>{
  const {Mirror,validProfile}=await import('../src/mirror.mjs');
  const m=new Mirror(),hand=side===1?'R':'L';
  let t=0;
  function take(x){m.sample(pose(t+=100,x*side,hand),.95);}
  for(let i=0;i<34;i++)take(0);
  assert.equal(m.step,1);
  for(const sign of [-1,1])for(let rep=0;rep<5;rep++){
    for(let i=0;i<40;i++)take(0);
    for(const x of [0,.25,.48,.32,.12,-.19,-.22,-.22,-.2,-.1,0,0,0,0,0])take(x*sign);
    for(let i=0;i<13;i++)take(0);
    assert.equal(m.total,(sign<0?0:5)+rep+1);
  }
  assert.equal(m.saved.examples.back.length,5);assert.equal(m.saved.examples.fore.length,5);
  assert.equal(m.step,3);assert.ok(validProfile(m.saved));
  assert.equal(m.replay(0,V,physics,{x:0,z:12}).joints.length,33);
  assert.equal(m.replay(130000,V,physics,{x:0,z:12}),null);
  const p=pose(100,.32*side,hand),prev=pose(0,.48*side,hand);
  const next=m.follow(p,prev,120,physics);
  assert.ok(next&&next.wr.x*side<.32);
  assert.ok(next.wr.distanceTo(p.wr)<=.106);
  assert.equal(p.wr.x,.32*side);
  assert.equal(m.follow(p,p,120,physics),null);
  assert.equal(m.follow(p,prev,300,physics),null);
  // A matching take-back must continue away from the body, never start the drive.
  const prep=m.follow(p,pose(0,.15*side,hand),120,physics);
  assert.ok(!prep||prep.wr.x*side>=.32);
  const vertical=pose(0,.32*side,hand);vertical.wr.y=-.12;
  assert.equal(m.follow(p,vertical,120,physics),null);
  m.forget();assert.equal(m.saved,null);
});
test('stationary player, occlusion and hand changes cannot complete a swing',async()=>{
 const {Mirror}=await import('../src/mirror.mjs');const m=new Mirror();
 for(let i=0;i<40;i++)m.sample(pose(i*90,0),1);
 m.sample(pose(3600,-.5),1);m.sample(null);m.sample(pose(3800,.2),1);
 assert.equal(m.step,1);m.sample(pose(3900,.2,'L'),1);assert.equal(m.step,0);
});

test('apparent diameter increases from baseline through the bounce to contact',async()=>{
  const {ballDiameter}=await import('../src/playback.mjs');
  for(const h of [360,720,1080,2160])for(const projection of [.73,1.84]){
    const px=z=>ballDiameter(z,h,projection,.0335);
    for(let i=300;i>12;i--)assert.ok(px((i-1)/10)>px(i/10));
    assert.ok(px(1.45)>px(25)*4&&px(5)>px(25)*2);
  }
});

test('wait for shoulders and both hands to recover before counting once',async()=>{
  const {Mirror}=await import('../src/mirror.mjs');
  const m=new Mirror();
  let t=0;
  function take(x,joint){
    const p=pose(t+=100,x);
    if(joint)p.joints[joint].x=.31;
    m.sample(p,.95);
  }
  for(let i=0;i<45;i++)take(0);
  for(const x of [-.25,-.49,-.28,.12,.28])take(x);
  for(let i=0;i<12;i++)take(.28);
  for(const j of [11,15])for(let i=0;i<14;i++)take(0,j);
  assert.equal(m.total,0);
  for(let i=0;i<12;i++)take(0);
  assert.equal(m.total,1);
  for(let i=0;i<30;i++)take(0);
  assert.equal(m.total,1);
});

test('blurred racket follows forearm rotation with limited confidence and lifetime',()=>{
  require('../tracking.js');
  const {carryRim}=makeTennisTracking(T,physics);
  const held={time:0,arm:0,theta:.4,wr:new V()};
  const fast=carryRim(held,.7,new V(.32,0,0),45);
  assert.ok(Math.abs(fast.theta-1.1)<1e-6);
  assert.ok(fast.weight<carryRim(held,0,new V(),10).weight);
  assert.equal(carryRim(held,.7,new V(),211),null);
  assert.equal(carryRim(held,.7,new V(.6,0,0),35),null);
  assert.equal(carryRim(held,2,new V(),45),null);
});

test('slow lesson accepts multi-second arcs only after a quiet return and rests between sides',async()=>{
  const {Mirror,validProfile}=await import('../src/mirror.mjs');
  const m=new Mirror();m.slow=true;
  let t=0;
  function take(x=0,n=1){for(let j=0;j<n;j++)m.sample(pose(t+=100,x),.95)}
  take(0,49);assert.equal(m.step,0);
  take(0,4);assert.equal(m.step,1);
  for(let i=0;i<10;i++){
    const sign=i<5?-1:1;
    take(0,40);assert.equal(m.armed,false);
    if(i===5){take(0,40);assert.equal(m.armed,false)}
    take(0,16);assert.equal(m.armed,true);
    for(let j=0;j<=20;j++)take(sign*j*.022);
    for(let j=1;j<=40;j++)take(sign*(.44-j*.016));
    assert.ok(m.returning);take(0,16);assert.equal(m.total,i);
    take(0,9);assert.equal(m.total,i+1);
  }
  assert.ok(validProfile(m.saved));
});
test('two hands can begin at centre and finish high with a shoulder turn',async()=>{
 const {Mirror}=await import('../src/mirror.mjs');
 const m=new Mirror();m.slow=true;let t=0;
 function take(x=0,turn=0){
   const p=pose(t+=100,x);
   if(x){p.wr.y=.42;p.joints[15].set(x-.06,.4,-.1);p.joints[12].z=turn}
   m.sample(p,.96);
 }
 for(let i=0;i<105;i++)take();
 for(let i=0;i<6;i++)take(.35);
 assert.equal(m.returning,false);
 for(let i=0;i<6;i++)take(.35,.22);
 assert.ok(m.returning);assert.equal(m.total,0);
 for(let i=0;i<26;i++)take();
 assert.equal(m.total,1);
});
test('display easing keeps the grip centred and leaves the measured face unchanged',async()=>{
 const {renderPose}=await import('../src/playback.mjs');
 const a=pose(0,0),b=pose(110,0);
 b.f.axis.negate();b.f.width.negate();b.f.center.x-=2*physics.rim.offset;
 const q=renderPose(a,b,1/60,physics,T),grip=f=>f.center.clone().addScaledVector(f.axis,-physics.rim.offset);
 assert.ok(grip(q.f).distanceTo(grip(a.f))<1e-5);
 assert.ok(a.f.axis.angleTo(q.f.axis)<.18);assert.equal(b.f.axis.x,-1);
});
