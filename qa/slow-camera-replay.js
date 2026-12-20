// slow-camera-replay.js
// Rafael's phone (Dec 20 recordings) delivers poses every 90-140 ms, sometimes 250 ms.
// burst: share of samples delayed by 130 ms more (phone stalls). early: ms the swing is shifted.
// Replay the same clean forehand at that cadence and count how many balls register.
async function slowCameraReplay(t=window.__tennis,{gap=115,jitter=40,shots=10,early=0,burst=.08}={}){
  const {THREE,game,play,clock,remote,oppHit,ball,stepBall,flight,recordBall,processMeasure,endPoint,onBallEvent}=t;
  const V=THREE.Vector3,dt=1/240,$=id=>document.getElementById(id);
  game.muted=true;remote.connected=true;$('sTrainPat').value='lesson';$('sHand').value='R';
  t.output?.saved?.clear?.();play('training');t.resetTracking();clock.screen=75;
  let seq=0,zero=5000,rnd=7;const rand=()=>((rnd=rnd*16807%2147483647)/2147483647);
  const out={hits:0,lost:0,miss:0,height:[]};
  for(let s=0;s<shots;s++){
    zero+=4400;game.phase='live';
    game.rally={lastHitter:null,bounces:0,net:false,shot:null,hits:0};
    if(!oppHit(new V(-.65,1,-11.7),true))throw Error('missing feed');
    const frames=[];
    for(let i=0;i<680;i++){frames.push({p:ball.p.clone(),v:ball.v.clone(),w:ball.w.clone()});stepBall(ball,dt,()=>{});}
    const k=frames.findIndex(a=>a.p.z>=12.2-game.rally.reach),point=frames[k].p;out.height.push(+point.y.toFixed(2));
    let fi=0,swing=-3800+rand()*gap;
    while(swing<900){
      const received=zero+75+swing+48;
      while(fi<frames.length&&zero+(fi-k)*1000*dt<=received-4){
        const b=frames[fi];ball.p.copy(b.p);ball.v.copy(b.v);ball.w.copy(b.w);recordBall(zero+(fi-k)*1000*dt);fi++;
      }
      const sw=swing+early,u=.057*Math.tanh(sw/57);
      processMeasure({visible:true,hand:'R',hipX:.5,torso:.2,hipHeight:.97,aspect:16/9,normal:[0,0,-1],shaft:[1,0,0],
        src:'pose',dt:gap/1000,age:140,seq:++seq,sent:received,
        wr:[point.x-(.5+5.5*u),point.y-.97+3.5*u,point.z+.0335-12-7.2*u]},received);
      if(game.rally.shot)break;
      swing+=gap+(rand()*2-1)*jitter+(rand()<burst?130:0);
    }
    const st=game.rally.stroke;
    if(!game.rally.shot&&st)(out.why??=[]).push(st.lastSwing&&st.meet?Math.round(st.lastSwing.t-st.meet.t)+'ms':st.lastSwing?'no meet':'no swing');
    const redo=t.timing.redos;
    if(game.rally.shot){out.hits++;(out.dir??=[]).push(game.rally.shot.method[0]+Math.round(Math.atan2(game.rally.shot.v?.x??ball.v.x,-(game.rally.shot.v?.z??ball.v.z))*180/Math.PI)+"@"+Math.round(game.rally.shotOffset??game.rally.shot.swingOffset??0));for(let j=0;j<1100&&game.phase==='live';j++)stepBall(ball,dt,onBallEvent);}
    if(game.phase==='live')endPoint('me','double');
    if(t.timing.redos>redo)out.lost++;else if(!game.rally.shot)out.miss++;
  }
  return out;
}
