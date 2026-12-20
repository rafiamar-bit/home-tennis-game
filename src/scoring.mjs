// scoring.mjs
// Official tennis scoring as pure data: points, games, sets, tiebreak,
// server rotation, deuce/ad court, change of ends and match statistics.
// Players are 'me' and 'opp'. Nothing here touches the scene.

export const other=p=>p==='me'?'opp':'me';
const blankStats=()=>({points:0,aces:0,doubleFaults:0,winners:0,unforced:0,forced:0,
  firstServes:0,firstIn:0,firstWon:0,secondServes:0,secondWon:0,servePoints:0,breakPoints:0,breaksWon:0});

export function newMatch({sets=1,firstServer='opp',tiebreakAt=6}={}){
  const bestOf=sets===3?3:sets===5?5:1;
  return {bestOf,need:Math.ceil(bestOf/2),tiebreakAt,
    sets:[],                     // finished sets: {me,opp,tb?:{me,opp}}
    games:{me:0,opp:0},          // current set
    points:{me:0,opp:0},         // current game or tiebreak
    tiebreak:false,tbStarter:null,
    server:firstServer,serveNo:1,
    setsWon:{me:0,opp:0},done:false,winner:null,
    stats:{me:blankStats(),opp:blankStats()},log:[]};
}

// Who serves the current point. In a tiebreak the player due to serve takes
// point 1, then serve alternates every two points.
export function currentServer(m){
  if(!m.tiebreak)return m.server;
  const n=m.points.me+m.points.opp;
  if(n===0)return m.tbStarter;
  return Math.floor((n-1)/2)%2===0?other(m.tbStarter):m.tbStarter;
}
// Even number of points played in the game: deuce (right) court, odd: ad (left).
export function serveSide(m){return (m.points.me+m.points.opp)%2===0?'deuce':'ad';}

const TP=['0','15','30','40'];
export function pointLabels(m){
  const {me,opp}=m.points;
  if(m.tiebreak)return {me:String(me),opp:String(opp)};
  if(me>=3&&opp>=3){
    if(me===opp)return {me:'40',opp:'40'};
    return me>opp?{me:'AD',opp:'40'}:{me:'40',opp:'AD'};
  }
  return {me:TP[me],opp:TP[opp]};
}
export function isDeuce(m){return !m.tiebreak&&m.points.me>=3&&m.points.me===m.points.opp;}

// Would the given player win the game, set or match with the next point?
function winsGame(m,p){
  const a=m.points[p]+1,b=m.points[other(p)];
  return m.tiebreak?a>=7&&a-b>=2:a>=4&&a-b>=2;
}
function winsSet(m,p){
  if(!winsGame(m,p))return false;
  if(m.tiebreak)return true;
  const a=m.games[p]+1,b=m.games[other(p)];
  return a>=6&&a-b>=2;
}
export function pressure(m){
  const s=currentServer(m),r=other(s);
  const out={breakPoint:!m.tiebreak&&winsGame(m,r),setPoint:null,matchPoint:null};
  for(const p of ['me','opp']){
    if(winsSet(m,p)){out.setPoint=p;if(m.setsWon[p]+1>=m.need)out.matchPoint=p;}
  }
  return out;
}

// Award one point. Returns what happened, for banners and the umpire.
export function awardPoint(m,winner,{kind='other',by=null}={}){
  if(m.done)return {done:true};
  const s=currentServer(m),loser=other(winner);
  const st=m.stats;
  const pr=pressure(m);
  if(pr.breakPoint){st[other(s)].breakPoints++;if(winner!==s)st[other(s)].breaksWon++;}
  st[winner].points++;st[s].servePoints++;
  if(winner===s){if(m.serveNo===1)st[s].firstWon++;else st[s].secondWon++;}
  if(kind==='ace')st[winner].aces++;
  else if(kind==='winner')st[winner].winners++;
  else if(kind==='unforced')st[by||loser].unforced++;
  else if(kind==='forced')st[by||loser].forced++;
  m.log.push({winner,server:s,kind,serveNo:m.serveNo});
  m.serveNo=1;
  const ev={point:winner,game:null,set:null,match:null,changeEnds:false,tiebreakStarts:false};
  m.points[winner]++;
  const a=m.points[winner],b=m.points[loser];
  if(m.tiebreak){
    if(a>=7&&a-b>=2){
      m.games[winner]++;ev.game=winner;
      finishSet(m,winner,ev,{me:m.points.me,opp:m.points.opp});
    }else if((a+b)%6===0)ev.changeEnds=true;
    return ev;
  }
  if(a>=4&&a-b>=2){
    m.games[winner]++;ev.game=winner;ev.broke=winner!==s;
    m.points={me:0,opp:0};
    const gw=m.games[winner],gl=m.games[loser];
    if(gw>=6&&gw-gl>=2){finishSet(m,winner,ev);return ev;}
    m.server=other(m.server);
    if(m.games.me===m.tiebreakAt&&m.games.opp===m.tiebreakAt){
      m.tiebreak=true;m.tbStarter=m.server;ev.tiebreakStarts=true;
    }
    ev.changeEnds=(m.games.me+m.games.opp)%2===1;
  }
  return ev;
}
function finishSet(m,winner,ev,tb){
  const total=m.games.me+m.games.opp;
  m.sets.push({me:m.games.me,opp:m.games.opp,...(tb?{tb}:{})});
  m.setsWon[winner]++;ev.set=winner;
  // After a tiebreak, the player who received first in it serves the next set.
  m.server=m.tiebreak?other(m.tbStarter):other(m.server);
  m.tiebreak=false;m.tbStarter=null;
  m.games={me:0,opp:0};m.points={me:0,opp:0};
  ev.changeEnds=total%2===1;
  if(m.setsWon[winner]>=m.need){m.done=true;m.winner=winner;ev.match=winner;ev.changeEnds=false;}
}

// A serve that missed the box. Returns 'second' or 'double' (point awarded).
export function fault(m){
  const s=currentServer(m);
  if(m.serveNo===1){m.stats[s].firstServes++;m.serveNo=2;return {call:'second'};}
  m.stats[s].secondServes++;m.stats[s].doubleFaults++;
  return {call:'double',...awardPoint(m,other(s),{kind:'double'})};
}
// The serve landed in the box: count it before the rally starts.
export function serveIn(m){
  const s=currentServer(m);
  if(m.serveNo===1){m.stats[s].firstServes++;m.stats[s].firstIn++;}
  else m.stats[s].secondServes++;
}

// English umpire call for the score after the point.
const CALL=['Love','Fifteen','Thirty','Forty'];
export function umpireCall(m,ev){
  if(ev?.match)return 'Game, set and match';
  if(ev?.set)return 'Game and set';
  if(ev?.tiebreakStarts)return 'Game. Tiebreak';
  if(ev?.game)return 'Game';
  const s=currentServer(m),r=other(s),P=m.points;
  if(m.tiebreak)return `${P[s]} ${P[r]}`.replace(/\b0\b/g,'Zero');
  if(P.me>=3&&P.opp>=3)return P.me===P.opp?'Deuce':P[s]>P[r]?'Advantage server':'Advantage receiver';
  if(P.me===P.opp)return CALL[P.me]+' all';
  return CALL[P[s]]+' '+CALL[P[r]];
}

// Percent helpers for the end-of-match table.
export function summary(m){
  const row=p=>{
    const x=m.stats[p];
    const pct=(a,b)=>b?Math.min(100,Math.round(100*a/b)):0;
    return {...x,firstPct:pct(x.firstIn,x.firstServes),firstWonPct:pct(x.firstWon,x.firstIn),
      secondWonPct:pct(x.secondWon,x.secondServes)};
  };
  return {me:row('me'),opp:row('opp'),sets:m.sets.map(s=>({...s})),winner:m.winner};
}
