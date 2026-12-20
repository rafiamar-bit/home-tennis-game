// scoring.test.cjs
const test=require('node:test');
const assert=require('node:assert/strict');
const api=import('../src/scoring.mjs');
const run=(S,m,seq)=>{let ev;for(const c of seq)ev=S.awardPoint(m,c==='m'?'me':'opp');return ev;};
const game=(S,m,w)=>run(S,m,(w==='me'?'m':'o').repeat(4));

test('points 0/15/30/40, deuce and advantage',async()=>{
  const S=await api,m=S.newMatch();
  assert.deepEqual(S.pointLabels(m),{me:'0',opp:'0'});
  run(S,m,'mo');assert.deepEqual(S.pointLabels(m),{me:'15',opp:'15'});
  run(S,m,'mm');assert.deepEqual(S.pointLabels(m),{me:'40',opp:'15'});
  run(S,m,'oo');assert.ok(S.isDeuce(m));assert.deepEqual(S.pointLabels(m),{me:'40',opp:'40'});
  run(S,m,'m');assert.deepEqual(S.pointLabels(m),{me:'AD',opp:'40'});
  run(S,m,'o');assert.ok(S.isDeuce(m));
  run(S,m,'o');assert.deepEqual(S.pointLabels(m),{me:'40',opp:'AD'});
  assert.equal(m.games.opp,0);
  const ev=run(S,m,'o');assert.equal(ev.game,'opp');assert.equal(m.games.opp,1);
  assert.deepEqual(m.points,{me:0,opp:0});
});

test('server rotates every game and sides alternate every point',async()=>{
  const S=await api,m=S.newMatch({firstServer:'opp'});
  assert.equal(S.currentServer(m),'opp');assert.equal(S.serveSide(m),'deuce');
  S.awardPoint(m,'me');assert.equal(S.serveSide(m),'ad');
  S.awardPoint(m,'me');assert.equal(S.serveSide(m),'deuce');
  run(S,m,'oo');run(S,m,'o');assert.equal(S.serveSide(m),'ad');// AD opp after 5 points
  run(S,m,'o');assert.equal(m.games.opp,1);
  assert.equal(S.currentServer(m),'me');assert.equal(S.serveSide(m),'deuce');
  const ev=game(S,m,'me');assert.equal(S.currentServer(m),'opp');
  assert.equal(ev.changeEnds,false);
});

test('change of ends after odd games',async()=>{
  const S=await api,m=S.newMatch();
  assert.equal(game(S,m,'opp').changeEnds,true);   // 0-1
  assert.equal(game(S,m,'me').changeEnds,false);   // 1-1
  assert.equal(game(S,m,'me').changeEnds,true);    // 2-1
});

test('set to 6 with two clear games, 7-5 needed from 5-5',async()=>{
  const S=await api,m=S.newMatch({sets:3});
  for(let i=0;i<5;i++){game(S,m,'me');game(S,m,'opp');}
  assert.deepEqual(m.games,{me:5,opp:5});
  let ev=game(S,m,'me');assert.equal(ev.set,null);assert.deepEqual(m.games,{me:6,opp:5});
  ev=game(S,m,'me');assert.equal(ev.set,'me');assert.deepEqual(m.sets[0],{me:7,opp:5});
  assert.deepEqual(m.games,{me:0,opp:0});assert.equal(m.done,false);
});

test('tiebreak at 6-6: first point by the server due, then pairs, side and ends',async()=>{
  const S=await api,m=S.newMatch({firstServer:'me'});
  for(let i=0;i<6;i++){game(S,m,'me');game(S,m,'opp');}
  assert.equal(m.tiebreak,true);
  // 12 games played; 'me' served game 1, so 'me' is due for game 13.
  assert.equal(S.currentServer(m),'me');
  const order=[];
  for(let i=0;i<6;i++){order.push(S.currentServer(m)+':'+S.serveSide(m));S.awardPoint(m,i%2?'me':'opp');}
  assert.deepEqual(order,['me:deuce','opp:ad','opp:deuce','me:ad','me:deuce','opp:ad']);
  assert.deepEqual(S.pointLabels(m),{me:'3',opp:'3'});
  // 6-6 in points then 8-6.
  run(S,m,'momomo');assert.equal(m.tiebreak,true);
  const ev=run(S,m,'mm');assert.equal(ev.set,'me');assert.equal(ev.match,'me');
  assert.deepEqual(m.sets[0],{me:7,opp:6,tb:{me:8,opp:6}});
  assert.equal(m.done,true);
});

test('change of ends every six tiebreak points; next set served by the tiebreak receiver',async()=>{
  const S=await api,m=S.newMatch({sets:3,firstServer:'opp'});
  for(let i=0;i<6;i++){game(S,m,'opp');game(S,m,'me');}
  const starter=S.currentServer(m);assert.equal(starter,'opp');
  const evs=[];for(let i=0;i<6;i++)evs.push(S.awardPoint(m,i%2?'me':'opp').changeEnds);
  assert.deepEqual(evs,[false,false,false,false,false,true]);
  run(S,m,'oooo');
  assert.equal(m.sets.length,1);assert.equal(S.currentServer(m),'me');
});

test('best of three ends at two sets',async()=>{
  const S=await api,m=S.newMatch({sets:3});
  for(let s=0;s<2;s++)for(let g=0;g<6;g++)game(S,m,'opp');
  assert.equal(m.done,true);assert.equal(m.winner,'opp');assert.equal(m.setsWon.opp,2);
});

test('second serve, double fault and serve statistics',async()=>{
  const S=await api,m=S.newMatch({firstServer:'me'});
  assert.equal(S.fault(m).call,'second');assert.equal(m.serveNo,2);
  const d=S.fault(m);assert.equal(d.call,'double');assert.deepEqual(S.pointLabels(m),{me:'0',opp:'15'});
  assert.equal(m.serveNo,1);
  S.serveIn(m);S.awardPoint(m,'me',{kind:'ace'});
  const t=S.summary(m).me;
  assert.equal(t.doubleFaults,1);assert.equal(t.aces,1);assert.equal(t.firstServes,2);assert.equal(t.firstIn,1);
  assert.equal(t.firstPct,50);assert.equal(t.points,1);
});

test('break point and umpire calls',async()=>{
  const S=await api,m=S.newMatch({firstServer:'opp'});
  run(S,m,'mmm');assert.equal(S.pressure(m).breakPoint,true);
  assert.equal(S.umpireCall(m),'Love Forty');
  run(S,m,'ooo');assert.equal(S.umpireCall(m),'Deuce');
  run(S,m,'o');assert.equal(S.umpireCall(m),'Advantage server');
});
