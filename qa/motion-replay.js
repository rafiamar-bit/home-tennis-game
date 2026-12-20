// motion-replay.js
// Exercise the camera path, including feed planning and the real point
// transition, with a repeatable gesture. The game computes its own impacts. Vary the camera phase at every shot.
async function motionReplay(t=window.__tennis){
  const {THREE,game,play,clock,remote,profile,oppHit,ball,stepBall,flight,recordBall,
    processMeasure,endPoint,onBallEvent}=t;
  const V=THREE.Vector3,dt=1/240;
  const check=(ok,msg)=>{if(!ok)throw new Error(msg);};
  const $=id=>document.getElementById(id);
  game.muted=true;remote.connected=true;
  $('sTrainPat').value='lesson';
  let seq=0,zero=5000;
  const reset=(hand='R')=>{
    $('sHand').value=hand;
    t.output.saved.clear();
    play('training');t.resetTracking();
    check(game.warmup.active&&game.view==='fp','camera did not auto-start on court');
    clock.screen=75;
  };
  function shoot(phase,actual=75,errorY=0,skip=0){
    zero+=4400;game.phase='live';
    game.rally={lastHitter:null,bounces:0,net:false,shot:null,hits:0};
    check(oppHit(new V(-.65,1,-11.7),true),'missing feed');
    const frames=[];
    const side=$('sHand').value==='L'?-1:1;
    for(let i=0;i<680;i++){
      frames.push({p:ball.p.clone(),v:ball.v.clone(),w:ball.w.clone()});
      stepBall(ball,dt,()=>{});
    }
    const k=frames.findIndex(a=>a.p.z>=12.2-game.rally.reach);
    const point=frames[k].p;
    check(point.y>.48&&point.y<1.58&&point.x*side>.25,'unreachable forehand feed');
    let fi=0;
    for(let n=-33;n<11;n++){
      const swing=(n+phase)*1000/30;
      if(Math.abs(swing)<skip/2)continue;
      const received=zero+actual+swing+48;
      while(fi<frames.length&&zero+(fi-k)*1000*dt<=received-4){
        const b=frames[fi];
        ball.p.copy(b.p);ball.v.copy(b.v);ball.w.copy(b.w);recordBall(zero+(fi-k)*1000*dt);fi++;
      }
      const u=.057*Math.tanh(swing/57);
      processMeasure({visible:true,hand:side>0?'R':'L',hipX:.5,torso:.2,hipHeight:.97,aspect:16/9,
        normal:[0,0,-1],shaft:[side,0,0],src:'hand',dt:1/30,age:48,seq:++seq,sent:received,
        wr:[point.x-side*(.5+5.5*u),point.y-.97+3.5*u+errorY,point.z+.0335-12-7.2*u]},received);
      if(game.rally.shot)break;
    }
    const sh=game.rally.shot;
    if(sh){
      check(!flight.length&&sh.catchUp>0&&game.rally.hits===1,'duplicate hit or incorrect rollback');
      for(let j=0;j<1100&&game.phase==='live';j++)stepBall(ball,dt,onBallEvent);
    }
    if(game.phase==='live')endPoint('me','double');
    return sh?.zone||'miss';
  }
  reset();
  const w=game.warmup;
  const clean=Array.from({length:10},(_,i)=>shoot((i+.5)/10));
  check(w.tries===10&&w.hits===10&&!w.active&&game.lesson?.i>=1,'warm-up did not roll into a lesson');
  check(Math.abs(clock.screen-75)<12,'drift at known offset');
  reset('L');
  check(shoot(.37)==='center','left-handed contact');
  const bad=shoot(.5,75,.35);
  check(bad==='miss'&&game.warmup.hits===1,'false positive on high miss');
  const before=game.warmup.tries,redo=t.timing.redos;
  shoot(.5,75,0,180);
  check(game.warmup.tries===before&&t.timing.redos===redo+1,'lost tracking charged a point');
  reset();
  const lag=Array.from({length:10},(_,i)=>shoot(((i*7)%20+.5)/20,150));
  check(lag.slice(-5).every(x=>x==='center')&&Math.abs(clock.screen-150)<15,'delay not learned '+lag+' '+clock.screen);
  return {clean,lag,estimated:clock.screen,redone:t.timing.redos,stance:profile.ready};
}
