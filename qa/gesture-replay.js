// gesture-replay.js
// Wrist trajectories in player coordinates, independent of the generated
// target. Each run starts with a quiet stance and a cold display clock.
async function gestureReplay(t=window.__tennis,verify=true){
  const {game,clock,remote,processMeasure,ball,recordBall,stepBall,THREE}=t;
  const sel=id=>document.getElementById(id);
  const V=THREE.Vector3,dt=1/240;
  const assert=(a,m)=>{if(verify&&!a)throw Error(m);};
  let base=6000,seq=0;
  const results={};
  game.muted=true;remote.connected=true;sel('sTrainPat').value='lesson';
  function run(name,side,phase,{fps=30,delay=70,skew=35,age=42,depth=.18,height=.10,
       lateral=.28,forward=.19,rise=.15,sign=side,atRest=false,tilt=.16,gap=0}={}){
    base+=4600;
    const hand=side===1?'R':'L';
    sel('sHand').value=hand;t.output.saved.clear();t.play('training');t.resetTracking();
    clock.screen=75;
    const step=1000/fps;
    function frame(time,received,moving){
      const swing=atRest||!moving?-1:Math.tanh((time-skew)/104);
      const jitter=.003*Math.sin(time*.043);
      const wr=[sign*(.41-lateral*swing+jitter),height+rise*swing+jitter,-depth-forward*swing];
      processMeasure({hand,visible:true,hipX:.5,torso:.22,hipHeight:.97,aspect:16/9,
        wr,shaft:[sign*.92,tilt+.14*swing,-.35],normal:[.1*sign,.04,-.99],
        src:'pose',age,seq:++seq,sent:received,dt:step/1000},received);
    }
    for(let i=0;i<Math.ceil(1800/step);i++)frame(-2000+i*step,base-3100+i*step,false);
    game.phase='live';game.rally={hits:0};
    if(!t.oppHit(new V(-.65,1,-11.7),true))throw Error('Feed');
    const clone={p:ball.p.clone(),v:ball.v.clone(),w:ball.w.clone()};
    let k=0;
    while(clone.p.z<11.55&&k<640){stepBall(clone,dt,()=>{});k++;}
    let i=0;
    for(let j=-Math.ceil(990/step);j<=Math.ceil(380/step);j++){
      const swing=step*(j+phase+.054*Math.sin(j*1.3));
      if(Math.abs(swing)<gap/2)continue;
      const received=base+swing+delay+age;
      while(base+(i-k)*1000*dt<=received-2){
        recordBall(base+(i-k)*1000*dt);stepBall(ball,dt,()=>{});i++;
      }
      frame(swing,received,true);
      if(game.rally.shot)break;
    }
    const a=results[name]??={total:0,hits:0,over:0,assisted:0,redo:0};
    a.total++;
    if(game.rally.shot){
      a.hits++;a.assisted+=+(game.rally.shot.method==='assist');
      if(game.rally.hits!==1)throw Error('More than one hit');
      for(let i=0;i<600&&ball.p.z>0;i++)stepBall(ball,dt,()=>{});
      if(ball.p.z<0)a.over++;
    }else if(game.rally.uncertain)a.redo++;
  }
  for(const side of [1,-1])for(let i=0;i<8;i++){
    const test=(name,args)=>run(name,side,(i+.5)/8,args);
    test('forehand',{});
    test('flat',{depth:.1,forward:.045,rise:.09,skew:65});
    test('slowCamera',{fps:6,age:170,delay:135});
    test('mirror',{delay:162,age:85,skew:39});
    test('early',{skew:-125});
    test('idle',{atRest:true,height:.28});
    test('wrong',{sign:-side});
    test('overhead',{height:.91});
    test('tooEarly',{skew:-550});
    test('lost',{gap:330});
  }
  for(const key of ['idle','wrong','overhead','tooEarly','lost'])assert(!results[key].hits,key+' generated an unwanted hit');
  for(const key of ['forehand','flat','slowCamera','mirror','early'])assert(results[key].hits>=14,key+' '+JSON.stringify(results[key]));
  for(const key of ['forehand','flat','slowCamera','mirror'])assert(results[key].over>=12,key+' short returns');
  return results;
}
