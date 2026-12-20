// src/coach.mjs
/* Professional coach: per-stroke technique analysis from a low-rate pose sequence,
   one prioritized Hebrew cue per ball, an assessment + weekly program, and session
   statistics kept in localStorage. Pure module: no DOM, no game state.

   Input frames come from a phone camera that faces the player at 7-11 Hz with noisy
   depth, so every metric uses image-plane ratios (normalized by the player's own torso
   or by a standing baseline), carries a confidence, and reports "not measured" when the
   samples cannot support it. */

export const KEYS=['timing','turn','load','front','extension','finish','head','split','recovery'];
export const NAMES={timing:'תזמון',turn:'סיבוב כתפיים',load:'כיפוף ברכיים',front:'מגע לפני הגוף',
  extension:'יישור היד',finish:'סיום מעל הכתף',head:'ראש יציב',split:'קפיצת פיצול',recovery:'חזרה לעמדה'};
// Coaching order: preparation and contact first, then the finish, then footwork extras.
const WEIGHT={timing:1,front:.95,turn:.9,load:.7,finish:.65,extension:.6,head:.5,split:.45,recovery:.4};
const PAIRS=[['ls','rs'],['le','re'],['lw','rw'],['lh','rh'],['lk','rk'],['la','ra']];
const ORDER=['ls','rs','le','re','lw','rw','lh','rh','lk','rk','la','ra']; // MediaPipe 11..16, 23..28
const MP={nose:0,ls:11,rs:12,le:13,re:14,lw:15,rw:16,lh:23,rh:24,lk:25,rk:26,la:27,ra:28};
export const MIN_CONF=.45;

const clamp=(v,a=0,b=1)=>Math.min(b,Math.max(a,v));
const lin=(v,bad,good)=>clamp((v-bad)/(good-bad));
const mid=(a,b)=>[(a[0]+b[0])/2,(a[1]+b[1])/2];
const pct=(arr,q)=>{if(!arr.length)return NaN;const s=[...arr].sort((a,b)=>a-b);return s[Math.min(s.length-1,Math.max(0,Math.round(q*(s.length-1))))];};
const median=arr=>pct(arr,.5);
const ok=p=>Array.isArray(p)&&Number.isFinite(p[0])&&Number.isFinite(p[1]);

/* ---------- frame builders ---------- */
// A row of the attempts journal: 12 landmarks in the order of attempts.mjs.
export function frameFromReport(row){
  if(!row?.valid||!Array.isArray(row.landmarks)||row.landmarks.length<12)return null;
  const P={};ORDER.forEach((k,i)=>{P[k]=row.landmarks[i];});
  return {t:Number.isFinite(row.stamp)?row.stamp:row.ms,P,vis:row.visibility??.8};
}
// A live measure from the camera: 33 normalized landmarks (L2) and per-landmark confidence.
export function frameFromL2(t,L2,conf){
  if(!Array.isArray(L2)||L2.length<29)return null;
  const P={};for(const [k,i] of Object.entries(MP))P[k]=ok(L2[i])?[L2[i][0],L2[i][1]]:null;
  if(conf&&Number.isFinite(conf[0])&&conf[0]<.5)P.nose=null;
  const v=conf?Math.min(conf[11]??1,conf[12]??1,conf[23]??1,conf[24]??1):.8;
  return {t,P,vis:Number.isFinite(v)?v:.8};
}

/* ---------- geometry helpers ---------- */
function swapLR(P){const Q={...P};for(const [l,r] of PAIRS){Q[l]=P[r];Q[r]=P[l];}return Q;}
// MediaPipe sometimes swaps left and right for a frame or two when the arm crosses the body.
// The player faces the camera all session, so the order of the shoulders and hips is fixed.
function fixSwaps(frames){
  const dx=frames.map(f=>f.P.ls[0]-f.P.rs[0]).filter(v=>Math.abs(v)>.02);
  const ref=Math.sign(median(dx)||1);
  return frames.map(f=>{
    const votes=[['ls','rs'],['lh','rh'],['lk','rk']].map(([l,r])=>ok(f.P[l])&&ok(f.P[r])&&Math.abs(f.P[l][0]-f.P[r][0])>.01?Math.sign(f.P[l][0]-f.P[r][0]):0);
    const against=votes.filter(v=>v===-ref).length,withRef=votes.filter(v=>v===ref).length;
    return against>withRef?{...f,P:swapLR(f.P),swapped:true}:f;
  });
}
function body(f,aspect){
  const P=f.P;
  const sh=mid(P.ls,P.rs),hp=mid(P.lh,P.rh),torso=hp[1]-sh[1];
  const sw=Math.abs(P.ls[0]-P.rs[0]),hw=Math.abs(P.lh[0]-P.rh[0]);
  const feetIn=ok(P.la)&&ok(P.ra)&&Math.max(P.la[1],P.ra[1])<=.985;
  const support=ok(P.la)&&ok(P.ra)?Math.max(P.la[1],P.ra[1]):NaN;
  const knee=ok(P.lk)&&ok(P.rk)?Math.max(P.lk[1],P.rk[1]):NaN;
  return {sh,hp,torso,swr:sw/torso,hwr:hw/torso,leg:(support-hp[1])/torso,thigh:(knee-hp[1])/torso,feetIn,aspect};
}
const dist=(a,b,asp)=>Math.hypot((a[0]-b[0])*asp,a[1]-b[1]);

/* ---------- baseline: the player standing tall and square ---------- */
export function baselineOf(frames,aspect=9/16){
  const fs=prepare(frames,aspect);
  if(fs.length<3)return null;
  return {swr:pct(fs.map(f=>f.B.swr),.85),hwr:pct(fs.map(f=>f.B.hwr),.85),
    leg:pct(fs.filter(f=>f.B.feetIn).map(f=>f.B.leg),.85),thigh:pct(fs.map(f=>f.B.thigh).filter(Number.isFinite),.85),
    torso:median(fs.map(f=>f.B.torso)),n:fs.length};
}
function prepare(frames,aspect){
  const raw=(frames||[]).filter(f=>f&&f.P&&['ls','rs','lh','rh'].every(k=>ok(f.P[k])))
    .sort((a,b)=>a.t-b.t);
  const fs=fixSwaps(raw).map(f=>({...f,B:body(f,aspect)})).filter(f=>f.B.torso>.03);
  // Drop single-frame glitches: the half-swapped frame where both shoulders collapse onto
  // one point, and wrist spikes that jump away and come straight back.
  return fs.filter((f,i)=>{
    const p=fs[i-1],n=fs[i+1];if(!p||!n)return true;
    if(f.B.swr<.4*Math.min(p.B.swr,n.B.swr)&&f.B.hwr<.6*Math.min(p.B.hwr,n.B.hwr))return false;
    for(const w of ['lw','rw']){
      if(!ok(f.P[w])||!ok(p.P[w])||!ok(n.P[w]))continue;
      const out=dist(p.P[w],f.P[w],aspect)+dist(f.P[w],n.P[w],aspect),back=dist(p.P[w],n.P[w],aspect);
      if(out>1.2*f.B.torso&&back<.25*out)return false;
    }
    return true;
  });
}
// Time the ball reaches the ideal contact plane, 45 cm in front of the body.
export function arrivalOf(track,bodyZ,ahead=.45){
  const z=bodyZ-ahead;
  for(let i=1;i<(track?.length||0);i++){const [t0,z0]=track[i-1],[t1,z1]=track[i];
    if(z0<z&&z1>=z)return t0+(t1-t0)*(z-z0)/(z1-z0||1);}
  return NaN;
}

/* ---------- the analysis ---------- */
/* frames: [{t,P,vis}] around one ball (ms, same clock as the options below).
   opts: hand 'R'|'L', side 'fh'|'bh' (optional), feedT, contactT, swingOffset (ms, + late),
   contactFront (m, + in front) with frontConf, ballTrack [[t,z]], bodyZ, aspect (w/h),
   aspectKnown, baseline (from baselineOf over the session). */
export function analyzeStroke(frames,opts={}){
  const aspect=opts.aspect||9/16;
  const fs=prepare(frames,aspect);
  const M={};for(const k of KEYS)M[k]=none(k,'אין מספיק דגימות');
  const out={metrics:M,n:fs.length,contactT:null,stroke:null};
  if(fs.length<4){out.cue=pickCue(M,opts);out.score=score(M);return out;}
  const feedT=Number.isFinite(opts.feedT)?opts.feedT:fs[0].t;
  // Standing baseline: this ball's ready position, filled in from the session when short.
  const own=baselineOf(frames.filter(f=>f&&f.t<=feedT+450),aspect),ses=opts.baseline;
  const base=own&&own.n>=3?{...ses,...Object.fromEntries(Object.entries(own).filter(([,v])=>Number.isFinite(v)))}:(ses||baselineOf(frames,aspect));
  if(!base){out.cue=pickCue(M,opts);out.score=score(M);return out;}
  const hand=opts.hand==='L'?'L':'R';
  const W=hand==='R'?'rw':'lw',E=hand==='R'?'re':'le',S=hand==='R'?'rs':'ls',O=hand==='R'?'ls':'rs';
  // Unit along the image x axis pointing from the hitting shoulder to the other shoulder.
  const across=Math.sign(median(fs.map(f=>f.P[O][0]-f.P[S][0])))||1;

  // Wrist speed in torso lengths per second (aspect corrected) → forward swing peak.
  const segs=[];
  for(let i=1;i<fs.length;i++){
    const a=fs[i-1],b=fs[i],dt=b.t-a.t;
    if(!(dt>0&&dt<=260)||!ok(a.P[W])||!ok(b.P[W]))continue;
    const tor=(a.B.torso+b.B.torso)/2,d=dist(a.P[W],b.P[W],aspect)/tor;
    if(d>4)continue; // a jump of four torso lengths in one frame is a tracking glitch
    segs.push({i,t:(a.t+b.t)/2,v:d/(dt/1000),a,b});
  }
  const near=Number.isFinite(opts.contactT)?opts.contactT:null;
  const arrive=Number.isFinite(opts.ballArriveT)?opts.ballArriveT:Number.isFinite(opts.bodyZ)?arrivalOf(opts.ballTrack,opts.bodyZ):NaN;
  const fwd=opts.side==='fh'?across:opts.side==='bh'?-across:0;
  let peak=null;
  for(const s of segs){
    if(s.t<feedT+250)continue;
    if(near!=null&&Math.abs(s.t-near)>450)continue;
    // The forward swing happens around the ball's arrival; later fast moves are the recovery.
    if(near==null&&Number.isFinite(arrive)&&(s.t<arrive-650||s.t>arrive+450))continue;
    // With a known stroke side only the forward swing counts, not the take-back.
    if(fwd&&(s.b.P[W][0]-s.a.P[W][0])*fwd<=0)continue;
    if(!peak||s.v>peak.v)peak=s;
  }
  if(!peak||peak.v<2.2){
    M.timing=none('timing','לא זוהתה תנופה');
    out.cue=pickCue(M,opts);out.score=score(M);return out;
  }
  const contactT=near??peak.t;out.contactT=contactT;out.peakSpeed=+peak.v.toFixed(2);
  let startT=peak.a.t;
  for(let j=segs.indexOf(peak);j>=0;j--){if(segs[j].v<1.2){startT=segs[j].b.t;break;}startT=segs[j].a.t;}
  startT=Math.max(startT,peak.t-650);
  // Stroke side: where the wrist sat before the forward swing.
  const pre=fs.filter(f=>f.t>=startT-250&&f.t<=startT+40&&ok(f.P[W]));
  let side=opts.side;
  if(side!=='fh'&&side!=='bh'){
    const s=median(pre.map(f=>(f.P[W][0]-f.B.sh[0])*-across));
    side=Number.isFinite(s)?(s>=0?'fh':'bh'):'fh';
  }
  out.stroke={side,startT,peakT:peak.t,hand};

  /* timing: swing against the ball */
  if(Number.isFinite(arrive)){
    const o=(near??peak.t)-arrive;M.timing=metric('timing',Math.round(o),lin(-Math.abs(o),-380,-90),near!=null?.85:.65,
      Math.abs(o)<90?'בזמן':o>0?`מאוחר ב־${r10(o)}ms`:`מוקדם ב־${r10(-o)}ms`);
  }else if(Number.isFinite(opts.swingOffset)){
    const o=opts.swingOffset;M.timing=metric('timing',o,lin(-Math.abs(o),-380,-90),.8,
      Math.abs(o)<90?'בזמן':o>0?`מאוחר ב־${r10(o)}ms`:`מוקדם ב־${r10(-o)}ms`);
  }

  /* unit turn: shoulder turn vs hips before the forward swing */
  const prep=fs.filter(f=>f.t>=feedT+80&&f.t<=startT+60);
  const glitch=(f,k)=>{const i=fs.indexOf(f),p=fs[i-1],n=fs[i+1];
    return f.B.swr<.15*base.swr&&p&&n&&p.B.swr>.5*base.swr&&n.B.swr>.5*base.swr;};
  const turns=prep.filter(f=>!glitch(f)).map(f=>({sh:deg(Math.acos(clamp(f.B.swr/base.swr))),hp:deg(Math.acos(clamp(f.B.hwr/base.hwr)))}));
  if(turns.length>=2){
    const sorted=[...turns].sort((a,b)=>b.sh-a.sh),best=turns.length>=3?sorted[1]:sorted[0];
    const c=(turns.length>=3?.8:.55)*clamp(base.n/6,.5,1)*visc(prep);
    M.turn=metric('turn',Math.round(best.sh),lin(best.sh,15,45),c,`כתפיים ${Math.round(best.sh)}° · ירכיים ${Math.round(best.hp)}°`);
    M.turn.hips=Math.round(best.hp);M.turn.separation=Math.round(best.sh-best.hp);
  }else M.turn=none('turn','אין דגימות בהכנה');

  /* loading: the hips drop toward the supporting foot */
  const loadWin=fs.filter(f=>f.t>=startT-700&&f.t<=contactT+40);
  const feet=loadWin.filter(f=>f.B.feetIn&&Number.isFinite(f.B.leg));
  if(feet.length>=2&&Number.isFinite(base.leg)){
    const legs=feet.map(f=>f.B.leg).sort((a,b)=>a-b),low=legs[feet.length>=3?1:0];
    const drop=1-low/base.leg;
    M.load=metric('load',+(drop*100).toFixed(1),lin(drop,.02,.08),(feet.length>=3?.75:.5)*visc(feet),`ירידת אגן ${Math.round(drop*100)}%`);
  }else{
    const th=loadWin.map(f=>f.B.thigh).filter(Number.isFinite).sort((a,b)=>a-b);
    if(th.length>=2&&Number.isFinite(base.thigh)){
      const drop=1-th[th.length>=3?1:0]/base.thigh;
      M.load=metric('load',+(drop*100).toFixed(1),lin(drop,.03,.12),.42,`לפי הירכיים ${Math.round(drop*100)}% (הרגליים מחוץ לתמונה)`);
    }else M.load=none('load','הרגליים מחוץ לתמונה');
  }

  /* contact in front of the body (meters toward the net) */
  let front=null,fc=0,slack=0;
  if(Number.isFinite(opts.contactFront)){front=opts.contactFront;fc=opts.frontConf??.85;}
  else if(opts.ballTrack?.length>1&&Number.isFinite(opts.bodyZ)){
    const z=interp(opts.ballTrack,contactT);
    // From the swing peak the contact time is known to about ±70 ms only, so the ball's
    // travel in that time widens the window before a verdict.
    if(Number.isFinite(z)){front=opts.bodyZ-z;fc=.5;slack=Math.abs(interp(opts.ballTrack,contactT+50)-interp(opts.ballTrack,contactT-50))||0;}
  }
  if(front!=null){
    const lo=.2-slack,hi=.9+slack;
    const s=front<lo?lin(front,lo-.45,lo):front<=hi?1:lin(-front,-(hi+.7),-hi)*.7+.3;
    M.front=metric('front',+front.toFixed(2),s,fc,front>1.6?'התנופה עברה לפני שהכדור הגיע':front>=0?`${Math.round(front*100)} ס״מ לפני הגוף`:`${Math.round(-front*100)} ס״מ מאחורי הגוף`);
  }

  /* extension of the hitting arm at contact */
  const at=nearest(fs,contactT,W);
  if(at&&ok(at.f.P[S])&&ok(at.f.P[E])){
    const P=at.f.P,a=dist(P[S],P[E],aspect),b=dist(P[E],P[W],aspect),c=dist(P[S],P[W],aspect);
    const arms=fs.filter(f=>ok(f.P[S])&&ok(f.P[E])&&ok(f.P[W])).map(f=>(dist(f.P[S],f.P[E],aspect)+dist(f.P[E],f.P[W],aspect))/f.B.torso);
    const reach=(a+b)/at.f.B.torso/pct(arms,.5);
    const ratio=c/(a+b);
    // A ratio under one half means the elbow folded flat, which at contact is far more
    // often the arm pointing at the camera than a real stroke: halve the confidence.
    const conf=(ratio<.5?.5:1)*clamp((reach-.35)/.35)*(1-at.gap/260)*(opts.aspectKnown?.85:.7);
    M.extension=metric('extension',+ratio.toFixed(2),lin(ratio,.76,.93),conf,`יד ישרה ${Math.round(ratio*100)}%`);
  }else M.extension=none('extension','אין דגימה ליד המגע');

  /* follow-through: wrist finishes over the opposite (fh) / same (bh) shoulder */
  const dir=side==='fh'?across:-across;
  const fin=fs.filter(f=>f.t>contactT+30&&f.t<=contactT+750&&ok(f.P[W]));
  if(fin.length){
    let best=null;
    for(const f of fin){
      const half=base.swr*f.B.torso/2,u=(f.P[W][0]-f.B.sh[0])*dir/half,v=(f.B.sh[1]-f.P[W][1])/f.B.torso;
      const s=Math.min(lin(u,-.2,.9),lin(v,-.45,.05));
      if(!best||s>best.s)best={s,u,v};
    }
    const where=best.u<.4?'היד לא חצתה את הגוף':best.v<-.2?'היד נעצרה מתחת לכתף':'סיום מלא';
    M.finish=metric('finish',+best.s.toFixed(2),best.s,(fin.length>=2?.85:.6)*visc(fin),where);
    M.finish.across=+best.u.toFixed(2);M.finish.height=+best.v.toFixed(2);
  }else M.finish=none('finish','אין דגימות אחרי המגע');

  /* head steady through contact (needs the nose landmark) */
  const hd=fs.filter(f=>Math.abs(f.t-contactT)<=170&&ok(f.P.nose));
  if(hd.length>=2){
    let m=0;for(const a of hd)for(const b of hd)m=Math.max(m,dist(a.P.nose,b.P.nose,aspect)/a.B.torso);
    const span=Math.max(...hd.map(f=>f.t))-Math.min(...hd.map(f=>f.t));
    M.head=metric('head',+m.toFixed(3),lin(-m,-.2,-.07),(hd.length>=3?.75:.55)*clamp(span/150,.5,1),`תזוזת ראש ${Math.round(m*100)}% מהגו`);
  }else M.head=none('head',fs.some(f=>ok(f.P.nose))?'אין דגימות ליד המגע':'האף לא נמדד');

  /* split step: a small unweighting hop as the ball leaves the feeder */
  const sw=fs.filter(f=>f.t>=feedT-250&&f.t<=feedT+700);
  if(sw.length>=3){
    const hy=sw.map(f=>f.B.hp[1]/f.B.torso),noise=jitter(fs.filter(f=>f.t>contactT+900||f.t<feedT-250).map(f=>f.B.hp[1]/f.B.torso));
    const amp=Math.max(...hy)-Math.min(...hy),need=Math.max(.075,3*noise);
    const ank=sw.filter(f=>f.B.feetIn).map(f=>Math.max(f.P.la[1],f.P.ra[1])/f.B.torso);
    const lift=ank.length>=2?Math.max(...ank)-Math.min(...ank):0;
    const found=amp>=need&&(lift>=.03||!ank.length);
    const ti=hy.indexOf(Math.min(...hy)),tt=found?Math.round(sw[ti].t-feedT):null;
    const s=found?(tt>=-200&&tt<=450?1:.5):0;
    M.split=metric('split',tt,s,(sw.length>=4?.7:.45)*visc(sw),found?`קפיצה ${tt}ms אחרי ההגשה`:'לא זוהתה קפיצה');
  }else M.split=none('split','אין דגימות בזמן ההגשה');

  /* recovery: back to a square ready position after the finish */
  const after=fs.filter(f=>f.t>=contactT+250);
  const last=fs[fs.length-1].t;
  if(after.length&&last>=contactT+600){
    const ready=after.find(f=>ok(f.P[W])&&Math.abs(f.P[W][0]-f.B.sh[0])<=1.3*base.swr*f.B.torso/2&&
      f.P[W][1]>f.B.sh[1]+.2*f.B.torso&&f.B.swr>=.8*base.swr);
    const ms=ready?Math.round(ready.t-contactT):null;
    M.recovery=metric('recovery',ms,ms==null?0:lin(-ms,-1300,-700),last>=contactT+1100?.7:.5,ms==null?'לא חזרת לעמדת מוכן':`חזרה תוך ${r10(ms)}ms`);
  }else M.recovery=none('recovery','ההקלטה נגמרה מוקדם');

  out.cue=pickCue(M,opts);out.score=score(M);
  return out;
}
const deg=r=>r*180/Math.PI;
const r10=v=>Math.round(Math.abs(v)/10)*10;
function visc(fs){const v=median(fs.map(f=>f.vis??.8));return clamp(.55+.5*(Number.isFinite(v)?v:.8),.5,1);}
function jitter(v){if(v.length<3)return .015;const d=[];for(let i=1;i<v.length;i++)d.push(Math.abs(v[i]-v[i-1]));return median(d);}
function interp(track,t){
  for(let i=1;i<track.length;i++){const [t0,z0]=track[i-1],[t1,z1]=track[i];
    if(t>=t0&&t<=t1)return t1===t0?z0:z0+(z1-z0)*(t-t0)/(t1-t0);}
  return NaN;
}
function nearest(fs,t,W){
  let best=null;for(const f of fs){if(!ok(f.P[W]))continue;const g=Math.abs(f.t-t);if(g<=120&&(!best||g<best.gap))best={f,gap:g};}
  return best;
}
function metric(key,value,s,conf,label){
  conf=clamp(conf);const measured=conf>=MIN_CONF;
  return {key,value,score:measured?+clamp(s).toFixed(2):null,conf:+conf.toFixed(2),measured,label:measured?label:'לא נמדד · '+label,
    status:!measured?'not':s>=.7?'good':s>=.4?'fair':'weak'};
}
function none(key,why){return {key,value:null,score:null,conf:0,measured:false,label:'לא נמדד · '+why,status:'not'};}
export function score(M){
  let s=0,w=0;for(const k of KEYS){const m=M[k];if(m?.measured){s+=m.score*WEIGHT[k]*m.conf;w+=WEIGHT[k]*m.conf;}}
  return w?Math.round(100*s/w):null;
}

/* ---------- one cue per ball ---------- */
export function cueFor(key,m,{hand='R',side='fh'}={}){
  const v=m?.value,other=(hand==='R')===(side==='fh')?'השמאלית':'הימנית';
  switch(key){
    case 'timing':return v>0?{text:'התחל את התנופה מוקדם יותר, כבר כשהכדור קופץ',why:`התנופה הגיעה ${r10(v)}ms אחרי הכדור`}
      :{text:'חכה לכדור עוד רגע לפני התנופה',why:`התנופה הגיעה ${r10(v)}ms לפני הכדור`};
    case 'turn':return {text:'סובב את הכתפיים הצידה מוקדם',why:`סיבוב הכתפיים היה ${v}°, המטרה 45° ומעלה. הכוח מגיע מסיבוב הגוף`};
    case 'load':return {text:'כופף ברכיים לפני החבטה',why:`האגן ירד רק ${Math.max(0,Math.round(v))}%. הרגליים נותנות כוח וגובה`};
    case 'front':return v<.2?{text:'פגוש את הכדור לפני הגוף',why:v<0?`המגע היה ${Math.round(-v*100)} ס״מ מאחורי הגוף`:`המגע היה רק ${Math.round(v*100)} ס״מ לפני הגוף, המטרה 30 עד 80`}
      :{text:'תן לכדור להתקרב עוד קצת',why:v>1.6?'התנופה עברה לפני שהכדור הגיע אליך':`המגע היה ${Math.round(v*100)} ס״מ לפני הגוף, רחוק מדי`};
    case 'extension':return {text:'יישר את היד ברגע המגע',why:`היד הייתה ישרה ${Math.round(v*100)}%. יד ישרה מוסיפה מהירות ושליטה`};
    case 'finish':return {text:`סיים את התנופה מעל הכתף ${other}`,why:`${m.label.replace('לא נמדד · ','')}. סיום מלא מאיץ את המחבט ונותן טופספין`};
    case 'head':return {text:'השאר את הראש יציב ברגע המגע',why:`הראש זז ${Math.round(v*100)}% מאורך הגו`};
    case 'split':return {text:'קפיצת פיצול קטנה כשהכדור יוצא',why:'לא זוהתה קפיצה. רגליים מוכנות מגיבות מהר יותר'};
    case 'recovery':return {text:'חזור לעמדת מוכן אחרי כל חבטה',why:v==null?'לא זוהתה חזרה לעמדה':`החזרה לקחה ${r10(v)}ms`};
  }
  return null;
}
export function pickCue(M,opts={}){
  let best=null;
  for(const k of KEYS){
    const m=M[k];if(!m?.measured||m.score>.65)continue;
    let p=WEIGHT[k]*(1-m.score)*m.conf;
    if(opts.focus===k)p*=1.35;
    if(!best||p>best.p)best={key:k,p};
  }
  if(!best){
    const good=KEYS.filter(k=>M[k]?.measured&&M[k].score>=.7);
    if(!good.length)return null;
    const k=good.sort((a,b)=>WEIGHT[b]-WEIGHT[a])[0];
    return {key:k,praise:true,text:`יפה. ${NAMES[k]} טוב`,why:M[k].label,priority:0};
  }
  const c=cueFor(best.key,M[best.key],{hand:opts.hand,side:opts.side||'fh'});
  return {key:best.key,...c,priority:+best.p.toFixed(2)};
}

/* ---------- program: assessment → weekly plan → drills ---------- */
export const ASSESS_BALLS=12;
export const DRILLS={
  timing:{name:'תנופה מוקדמת',text:'התחל להניף כשהכדור קופץ',balls:10,need:7},
  turn:{name:'סיבוב יחידה',text:'כתפיים הצידה לפני הקפיצה, 45° ומעלה',balls:10,need:7},
  load:{name:'ברכיים כפופות',text:'האגן יורד לפחות 6% לפני החבטה',balls:10,need:6},
  front:{name:'מגע לפני הגוף',text:'פגוש את הכדור 30 עד 80 ס״מ לפני הגוף',balls:10,need:7},
  extension:{name:'יד ישרה במגע',text:'יד ישרה ונינוחה ברגע המגע',balls:10,need:6},
  finish:{name:'סיום מעל הכתף',text:'היד מסיימת מעל הכתף הנגדית',balls:10,need:7},
  head:{name:'ראש יציב',text:'עיניים על נקודת המגע גם אחרי החבטה',balls:10,need:7},
  split:{name:'קפיצת פיצול',text:'קפיצה קטנה בכל פעם שהכדור יוצא',balls:10,need:6},
  recovery:{name:'חזרה לעמדה',text:'חזור לעמדת מוכן לפני שהכדור הבא יוצא',balls:10,need:6}};
const DAYS=['א','ג','ה'];

export function weakest(avg,n=3){
  return KEYS.filter(k=>avg[k]&&avg[k].n>=3&&Number.isFinite(avg[k].score))
    .sort((a,b)=>(avg[a].score-avg[b].score)||(WEIGHT[b]-WEIGHT[a])).slice(0,n);
}
export function buildPlan(avg,created=Date.now()){
  const weak=weakest(avg,3);
  const keys=weak.length?weak:['turn','front','finish'];
  const a=keys[0],b=keys[1]||keys[0],c=keys[2]||keys[0];
  const sessions=[
    {day:DAYS[0],title:'מיקוד ראשי',drills:[a,b].filter((k,i,s)=>s.indexOf(k)===i)},
    {day:DAYS[1],title:'חיזוק',drills:[b,c].filter((k,i,s)=>s.indexOf(k)===i)},
    {day:DAYS[2],title:'מבחן שבועי',drills:[a,c].filter((k,i,s)=>s.indexOf(k)===i)}];
  return {created,focus:keys,sessions,next:0};
}
export function drillHit(key,m){return !!(m?.measured&&m.score>=.7);}

/* Session stats and history. storage: {getItem,setItem} (localStorage). */
export class CoachBook{
  constructor(storage,key='tennisCoach1'){this.s=storage;this.key=key;this.data=this.load();this.cur=null;}
  load(){
    try{const d=JSON.parse(this.s?.getItem(this.key)||'null');if(d&&Array.isArray(d.sessions))return d;}catch{}
    return {sessions:[],assess:null,plan:null};
  }
  save(){try{this.s?.setItem(this.key,JSON.stringify(this.data));}catch{}}
  get phase(){return this.data.plan?'plan':'assess';}
  begin(now=Date.now()){
    const plan=this.data.plan,day=plan?plan.sessions[plan.next%plan.sessions.length]:null;
    this.cur={start:now,balls:0,inn:0,shots:0,sum:{},drills:day?day.drills.map(k=>({key:k,tries:0,hits:0,...DRILLS[k]})):[],
      phase:this.phase,day:day?.day||null,scores:[],focus:day?.drills[0]||null};
    return this.cur;
  }
  add(analysis,shot){
    const c=this.cur||this.begin();
    c.balls++;if(shot)c.shots++;if(shot?.result==='in')c.inn++;
    if(Number.isFinite(analysis?.score))c.scores.push(analysis.score);
    for(const k of KEYS){const m=analysis?.metrics?.[k];if(!m?.measured)continue;
      const s=c.sum[k]||(c.sum[k]={score:0,n:0,good:0});s.score+=m.score;s.n++;if(m.score>=.7)s.good++;}
    for(const d of c.drills){
      if(d.tries>=d.balls)continue;
      const m=analysis?.metrics?.[d.key];if(!m?.measured)continue;
      d.tries++;if(drillHit(d.key,m))d.hits++;
    }
    const cd=c.drills.find(d=>d.tries<d.balls);c.focus=cd?.key||c.focus;
    // The first session is the assessment: a plan is built once enough balls were analyzed.
    if(!this.data.plan&&c.balls>=ASSESS_BALLS){
      const avg=averages(c.sum);this.data.assess={date:c.start,avg};this.data.plan=buildPlan(avg,c.start);c.assessDone=true;
    }
    return c;
  }
  // Ends the session and stores its key numbers. Returns the summary, or null if too short.
  finish(now=Date.now()){
    const c=this.cur;this.cur=null;
    if(!c||c.balls<3)return null;
    const avg=averages(c.sum);
    const focus=c.drills[0]?.key||weakest(avg,1)[0]||null;
    const rec={date:c.start,end:now,balls:c.balls,score:c.scores.length?Math.round(c.scores.reduce((a,b)=>a+b,0)/c.scores.length):null,
      inn:c.shots?Math.round(100*c.inn/c.balls):0,focus,focusRate:focus&&avg[focus]?.n?Math.round(100*avg[focus].good/avg[focus].n):null,
      avg:Object.fromEntries(Object.entries(avg).map(([k,v])=>[k,+v.score.toFixed(2)])),
      drills:c.drills.map(d=>({key:d.key,tries:d.tries,hits:d.hits,balls:d.balls,need:d.need}))};
    this.data.sessions.push(rec);if(this.data.sessions.length>60)this.data.sessions.shift();
    if(this.data.plan&&c.phase==='plan'){
      this.data.plan.next++;
      // A new weekly plan every three sessions, from the latest averages.
      if(this.data.plan.next>=this.data.plan.sessions.length){
        const recent=this.data.sessions.slice(-3),pool={};
        for(const s of recent)for(const [k,v] of Object.entries(s.avg)){const p=pool[k]||(pool[k]={score:0,n:0});p.score+=v*3;p.n+=3;}
        this.data.plan=buildPlan(averages(pool),now);
      }
    }
    this.save();
    return summary(rec,this.data.sessions.slice(0,-1),this.data.plan);
  }
}
export function averages(sum){
  const out={};for(const [k,v] of Object.entries(sum||{}))if(v.n)out[k]={score:v.score/v.n,n:v.n,good:v.good??0};
  return out;
}
export function summary(rec,prev,plan){
  const hist=[...prev,rec].slice(-10);
  const trend=key=>{const p=prev.slice(-3).map(s=>s[key]).filter(Number.isFinite);
    return p.length&&Number.isFinite(rec[key])?Math.round(rec[key]-p.reduce((a,b)=>a+b,0)/p.length):null;};
  return {rec,plan,key3:[
    {label:'ציון טכניקה',value:rec.score,unit:'',trend:trend('score'),series:hist.map(s=>s.score)},
    {label:rec.focus?NAMES[rec.focus]:'מיקוד',value:rec.focusRate,unit:'%',trend:trend('focusRate'),series:hist.map(s=>s.focus===rec.focus?s.focusRate:null)},
    {label:'כדורים בפנים',value:rec.inn,unit:'%',trend:trend('inn'),series:hist.map(s=>s.inn)}]};
}
// Mini chart on a 2D canvas context (no DOM access): a line with the last point marked.
export function drawSpark(ctx,w,h,series,color='#dbff66'){
  ctx.clearRect(0,0,w,h);
  const pts=series.map((v,i)=>[i,v]).filter(p=>Number.isFinite(p[1]));
  ctx.strokeStyle='#ffffff22';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(0,h-1);ctx.lineTo(w,h-1);ctx.stroke();
  if(!pts.length)return;
  const lo=Math.min(0,...pts.map(p=>p[1])),hi=Math.max(100,...pts.map(p=>p[1])),n=Math.max(2,series.length);
  const X=i=>4+(w-8)*i/(n-1),Y=v=>h-4-(h-8)*(v-lo)/(hi-lo||1);
  ctx.strokeStyle=color;ctx.lineWidth=2.5;ctx.lineJoin='round';ctx.beginPath();
  pts.forEach(([i,v],j)=>j?ctx.lineTo(X(i),Y(v)):ctx.moveTo(X(i),Y(v)));ctx.stroke();
  const [li,lv]=pts[pts.length-1];ctx.fillStyle=color;ctx.beginPath();ctx.arc(X(li),Y(lv),4,0,7);ctx.fill();
}
