// coach.test.cjs
const {test}=require('node:test');
const assert=require('node:assert/strict');
const coach=import('../src/coach.mjs');

/* Synthetic front-view player (right-handed, camera facing him, image not mirrored:
   his right side is on the image left). Normalized image coordinates, portrait 9:16. */
const lerp=(a,b,u)=>a+(b-a)*Math.min(1,Math.max(0,u));
function keys(t,list){ // piecewise linear [[t,[x,y]],...]
  if(t<=list[0][0])return list[0][1];
  for(let i=1;i<list.length;i++)if(t<=list[i][0]){const [t0,a]=list[i-1],[t1,b]=list[i],u=(t-t0)/(t1-t0);return [lerp(a[0],b[0],u),lerp(a[1],b[1],u)];}
  return list[list.length-1][1];
}
const ARRIVE=1765; // ball reaches 45 cm in front of the body (see track below)
const TRACK=Array.from({length:40},(_,i)=>[i*60,-11+i*60*23/1800]); // z = 12 at t = 1800
function player(o={}){
  const g={turn:55,hipTurn:25,load:.1,swing:ARRIVE,finish:'high',straight:true,head:0,split:true,recover:true,...o};
  const rand=(()=>{let s=o.seed||7;return()=>((s=s*16807%2147483647)/2147483647-.5);})();
  const frames=[],dt=o.dt||110;
  for(let t=-200;t<=g.swing+1300;t+=dt+rand()*30){
    const n=()=>rand()*(o.noise??.006);
    const prep=Math.min(lerp(0,1,(t-300)/900),lerp(1,0,(t-(g.swing-120))/200));
    const shTurn=g.turn*prep*Math.PI/180,hpTurn=g.hipTurn*prep*Math.PI/180;
    const loadU=Math.min(lerp(0,1,(t-(g.swing-700))/400),lerp(1,0,(t-(g.swing+100))/300));
    const hop=g.split&&t>80&&t<260?1:0;
    const hipY=.55+g.load*.33*loadU-.03*hop,shY=hipY-.2;
    const sh=.13*Math.cos(shTurn),hp=.08*Math.cos(hpTurn);
    const P={ls:[.5+sh+n(),shY+n()],rs:[.5-sh+n(),shY+n()],lh:[.5+hp+n(),hipY+n()],rh:[.5-hp+n(),hipY+n()]};
    P.lk=[.53+n(),hipY+.16+n()];P.rk=[.47+n(),hipY+.16+n()];
    const footY=.88-.03*hop;P.la=[.54+n(),footY+n()];P.ra=[.46+n(),footY+n()];
    const fin=g.finish==='high'?[.7,shY-.07]:[.52,shY+.25];
    // Take-back to the hitting side, contact beside and in front of the body at the fastest
    // point, then a decelerating follow-through to the finish.
    const path=[[g.swing-900,[.45,.6]],[g.swing-400,[.12,.5]],[g.swing-120,[.1,.5]],[g.swing,[.3,.55]],
      [g.swing+120,[.5,.47]],[g.swing+420,fin],[g.swing+650,fin]];
    if(g.recover)path.push([g.swing+900,[.45,shY+.25]]);
    const w=keys(t,path);P.rw=[w[0]+n(),w[1]+n()];
    const s=P.rs,mid=[(s[0]+w[0])/2,(s[1]+w[1])/2];
    P.re=g.straight||Math.abs(t-g.swing)>200?mid:[mid[0]+.02,mid[1]+.09];
    P.lw=[.62+n(),shY+.25+n()];P.le=[.6+n(),shY+.13+n()];
    const bob=Math.abs(t-g.swing)<170?g.head*Math.sin((t-g.swing)/60):0;
    P.nose=g.noNose?null:[.5+bob+n(),.23+n()]; // a still head stays put in the picture
    frames.push({t:Math.round(t),P,vis:.9});
  }
  return frames;
}
const opts=(o={})=>({hand:'R',side:'fh',feedT:0,ballTrack:TRACK,bodyZ:12,aspectKnown:true,...o});

test('each technique metric scores the good stroke above the faulty one',async()=>{
  const {analyzeStroke}=await coach;
  const good=analyzeStroke(player(),opts()).metrics;
  const cases={
    turn:player({turn:8,hipTurn:5}),
    load:player({load:0}),
    timing:player({swing:ARRIVE-420}),
    extension:player({straight:false}),
    finish:player({finish:'low'}),
    head:player({head:.06}),
    split:player({split:false}),
    recovery:player({recover:false})};
  // Arm extension is judged at a registered contact (the game passes its time).
  const atContact=analyzeStroke(player(),opts({contactT:ARRIVE})).metrics;good.extension=atContact.extension;
  for(const [k,frames] of Object.entries(cases)){
    const bad=analyzeStroke(frames,opts(k==='extension'?{contactT:ARRIVE}:{})).metrics[k];
    assert.ok(good[k].measured,`${k} measured on the good stroke: ${good[k].label}`);
    assert.ok(bad.measured,`${k} measured on the faulty stroke: ${bad.label}`);
    assert.ok(good[k].score>=.7,`${k} good stroke scores well (${good[k].score}, ${good[k].label})`);
    assert.ok(bad.score<=good[k].score-.4,`${k} faulty stroke scores lower (${bad.score} vs ${good[k].score})`);
  }
  assert.ok(good.turn.value>=45&&good.turn.value<=65,'shoulder turn reads close to the 55° that was drawn: '+good.turn.value);
  assert.ok(good.turn.separation>15,'shoulders turn more than hips');
});

test('contact point in front: measured from the contact depth or from the ball at the swing',async()=>{
  const {analyzeStroke}=await coach;
  const ahead=analyzeStroke(player(),opts({contactFront:.5})).metrics.front;
  const behind=analyzeStroke(player(),opts({contactFront:-.3})).metrics.front;
  assert.equal(ahead.status,'good');assert.equal(behind.status,'weak');
  const late=analyzeStroke(player({swing:ARRIVE+260}),opts()).metrics.front;
  const onTime=analyzeStroke(player(),opts()).metrics.front;
  assert.ok(onTime.value>late.value+2*.26,'a late swing meets the ball further back');
  assert.ok(onTime.score>late.score);
});

test('7 Hz sampling, jitter and noise still separate good from bad, and the cue targets the fault',async()=>{
  const {analyzeStroke}=await coach;
  for(const seed of [3,11,29]){
    const g=analyzeStroke(player({dt:140,seed,noise:.01}),opts());
    const b=analyzeStroke(player({dt:140,seed,noise:.01,turn:5,hipTurn:3}),opts());
    assert.ok(g.metrics.turn.score>b.metrics.turn.score,'turn at 7 Hz');
    assert.equal(b.cue.key,'turn',`the cue picks the missing unit turn (seed ${seed}): ${b.cue.text}`);
    assert.ok(b.cue.why.length>5);
    assert.ok(g.score>b.score);
  }
  const early=analyzeStroke(player({swing:ARRIVE-450}),opts());
  assert.equal(early.cue.key,'timing');assert.match(early.cue.text,/חכה/);
});

test('says "not measured" instead of guessing',async()=>{
  const {analyzeStroke}=await coach;
  const r=analyzeStroke(player({noNose:true}),opts());
  assert.equal(r.metrics.head.measured,false);assert.match(r.metrics.head.label,/לא נמדד/);
  const short=analyzeStroke(player().slice(0,3),opts());
  assert.ok(Object.values(short.metrics).every(m=>!m.measured));
  assert.equal(short.cue,null);
  // Feet outside the picture: knee bend falls back to the thighs with low confidence.
  const cut=player().map(f=>({...f,P:{...f.P,la:[.54,1.04],ra:[.46,1.04]}}));
  assert.ok(analyzeStroke(cut,opts()).metrics.load.conf<.5);
  // Recording ends right after the swing: no recovery verdict.
  const ends=player().filter(f=>f.t<ARRIVE+300);
  assert.equal(analyzeStroke(ends,opts()).metrics.recovery.measured,false);
});

test('a left/right label swap and a wrist spike from the tracker do not fake a swing or a turn',async()=>{
  const {analyzeStroke}=await coach;
  const clean=analyzeStroke(player({turn:10,hipTurn:5}),opts());
  const frames=player({turn:10,hipTurn:5});
  const swap=P=>{const Q={...P};for(const [a,b] of [['ls','rs'],['le','re'],['lw','rw'],['lh','rh'],['lk','rk'],['la','ra']]){Q[a]=P[b];Q[b]=P[a];}return Q;};
  frames[6]={...frames[6],P:swap(frames[6].P)};
  frames[9]={...frames[9],P:{...frames[9].P,ls:[.5,.35],rs:[.501,.35],lh:[.5,.55],rh:[.5,.55]}};
  frames[11]={...frames[11],P:{...frames[11].P,rw:[.95,.2]}};
  const dirty=analyzeStroke(frames,opts());
  assert.ok(Math.abs(dirty.metrics.turn.value-clean.metrics.turn.value)<=8,`turn ${dirty.metrics.turn.value} vs ${clean.metrics.turn.value}`);
  assert.ok(Math.abs(dirty.stroke.peakT-clean.stroke.peakT)<=150);
});

test('frames from the journal and from live landmarks',async()=>{
  const {frameFromReport,frameFromL2}=await coach;
  const row={stamp:120,valid:true,visibility:.8,landmarks:Array.from({length:12},(_,i)=>[i/20,i/12])};
  const f=frameFromReport(row);
  assert.deepEqual(f.P.ls,[0,0]);assert.deepEqual(f.P.ra,[11/20,11/12]);assert.equal(f.t,120);
  assert.equal(frameFromReport({valid:false}),null);
  const L2=Array.from({length:33},(_,i)=>[i/40,i/33]);
  const g=frameFromL2(50,L2,Array(33).fill(.9));
  assert.deepEqual(g.P.rw,L2[16]);assert.deepEqual(g.P.nose,L2[0]);
  assert.equal(frameFromL2(50,L2,[.2,...Array(32).fill(.9)]).P.nose,null);
});

test('assessment builds a weekly plan from the weakest metrics; sessions keep trends',async()=>{
  const {CoachBook,analyzeStroke,ASSESS_BALLS,drawSpark}=await coach;
  const mem={};const storage={getItem:k=>mem[k]??null,setItem:(k,v)=>{mem[k]=v;}};
  const book=new CoachBook(storage);
  assert.equal(book.phase,'assess');
  book.begin(1000);
  const weak=analyzeStroke(player({turn:6,hipTurn:4,finish:'low'}),opts());
  for(let i=0;i<ASSESS_BALLS;i++)book.add(weak,{result:i%3?'in':'net'});
  assert.equal(book.phase,'plan');
  const plan=book.data.plan;
  assert.ok(plan.focus.includes('turn')&&plan.focus.includes('finish'),'plan targets the weak turn and finish: '+plan.focus);
  assert.equal(plan.sessions.length,3);
  const s1=book.finish(5000);
  assert.equal(s1.key3.length,3);assert.equal(s1.key3[2].value,67);
  // Next session follows the plan's first day with drills, and improves.
  const cur=book.begin(9000);
  assert.ok(cur.drills.length>=1&&cur.drills[0].balls===10);
  const good=analyzeStroke(player(),opts());
  for(let i=0;i<10;i++)book.add(good,{result:'in'});
  assert.equal(cur.drills[0].hits,10);
  const s2=book.finish(15000);
  assert.ok(s2.key3[0].trend>0,'technique trend rises: '+s2.key3[0].trend);
  assert.equal(s2.key3[0].series.length,2);
  // Persisted and reloaded.
  const again=new CoachBook(storage);
  assert.equal(again.data.sessions.length,2);assert.equal(again.data.plan.next,1);
  // The chart helper draws on any 2D context.
  const calls=[];const ctx=new Proxy({},{get:(o,k)=>k in o?o[k]:(...a)=>calls.push(k),set:(o,k,v)=>(o[k]=v,true)});
  drawSpark(ctx,90,30,[40,null,70]);assert.ok(calls.includes('lineTo')&&calls.includes('arc'));
});
