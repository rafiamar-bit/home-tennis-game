// replay.js
// Start this function in a browser tab with the loaded game to replay test
// shots. No telemetry, user data or real camera required.
async function replay(t=window.__tennis){
  const {THREE,game,stepBall,ball,play,physics,motion,recordBall,oppHit,checkStroke,onBallEvent,processMeasure,profile,remote,liveTrack}=t;
  const assert=(ok,msg)=>{if(!ok)throw Error(msg);};
  const V=THREE.Vector3;
  const rows=[];
  const $=id=>document.getElementById(id);
  play('training');
  for(let stage=0;stage<4;stage++){
    game.stage=stage;game.phase='live';
    assert(oppHit(new V(-.65,1,-11.7),true),'No feed');
    let bounce=null;
    for(let i=0;i<700&&ball.p.z<11.55;i++)stepBall(ball,1/240,(e,p)=>{if(e==='bounce')bounce=p.clone();});
    assert(bounce&&bounce.z>6&&bounce.z<10,'Wrong service depth');
    assert(ball.p.y>.45&&ball.p.y<1.6,'Wrong contact height');
    rows.push([stage,bounce.z,ball.p.x,ball.p.y,ball.v.z].map(n=>+n.toFixed(2)));
  }
  // Same virtual sweep, different racket positions. Contact happens between
  // 30 Hz camera frames, based on a 240 Hz trajectory.
  function run(u,h,tilt,level){
    $('sLevel').value=level;
    game.phase='live';game.paused=false;game.cameraExpected=true;
    oppHit(new V(-.65,1,-11.7),true);
    const n=motion.direction(tilt,0),axis=new V(1,0,0),c=new V(.8,1,11.55);
    const vel=new V(0,6,-14);
    const f=physics.frame(c,axis,n);
    const target=physics.localPoint(f,u,h).addScaledVector(n,.0335);
    ball.v.set(0,1,11);ball.w.set(120,0,0);
    for(let i=-5;i<=5;i++){
      ball.p.copy(target).addScaledVector(ball.v,i/240);
      recordBall(200+i*1000/240);
    }
    const pose=k=>({t:200+k*1000/60,f:physics.frame(c.clone().addScaledVector(vel,k/60),axis,n),velocity:vel,rim:true});
    const sw=()=>checkStroke(pose(-1),pose(1));
    const hit=sw();
    if(!hit)return null;
    assert(!sw(),'double impulse');
    const shot=game.rally.shot;
    for(let j=0;j<1000&&game.phase==='live';j++)stepBall(ball,1/240,onBallEvent);
    return [shot.zone,shot.result,Math.round(shot.ballKmh)];
  }
  const results=[run(0,0,.04,0),run(0,0,.04,3),run(0,.119,.04,1),run(.14,0,.04,1),run(.28,0,.04,1),run(0,0,-.09,1),run(0,0,.18,1)];
  assert(results[0]?.[1]==='in'&&JSON.stringify(results[0])===JSON.stringify(results[1]),'Difficulty influenced output');
  assert(results[2]?.[0]==='tip' && results[3]?.[0]==='frame' && results[4]===null,'Contact geometry failed');
  assert(results[5]?.[1]==='net'&&results[6]?.[1]==='long','No angle response');
  remote.connected=true;t.resetTracking();
  const m={visible:true,hand:'R',hipX:.47,torso:.2,dt:.033,wr:[.32,0,-.44],normal:[0,0,-1],shaft:[1,0,0],src:'hand'};
  for(let i=0;i<25;i++)processMeasure({...m,seq:i},1000+i*33);
  assert(liveTrack()&&profile.ready,'Not automatically ready');
  // Last valid sample at 1792 ms. A short dropout is tolerated until 260 ms.
  processMeasure({visible:false},2050);assert(liveTrack(),'Short gap broke the track');
  processMeasure({visible:false},2060);assert(!liveTrack(),'Tracking did not drop');
  $('linkPanel').hidden=false;$('dismiss').click();
  assert($('linkPanel').hidden&&remote.connected,'Hide disconnected the camera');
  $('unlink').click();assert(!remote.connected,'Unlink failed');
  play('match');assert(game.mode==='match'&&game.score.me===0,'Match reset failed');
  return {rows,results};
}
