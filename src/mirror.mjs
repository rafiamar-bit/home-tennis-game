// mirror.mjs
// Only body-relative measurements are stored. Live physics never sees forecasts.
const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
const xyz=v=>v.toArray().map(x=>Math.round(x*1000)/1000);
const key='tennis.motion.v1';
export const REPS=5, STANCE=2500;
// Compare trajectories at equal fractions of each swing. Keep an actual
// demonstration for playback instead of averaging away fast wrist motion.
function representative(clips){
  const point=(a,i)=>a[Math.round((a.length-1)*i/12)].w;
  function score(a){
    let d=0;
    for(const b of clips)for(let i=0;i<=12;i++)d+=dist(point(a,i),point(b,i));
    return d;
  }
  return clips.slice().sort((a,b)=>score(a)-score(b))[0];
}
export function validProfile(p){
  const vec=a=>a?.length===3&&Array.isArray(a)&&a.every(x=>Number.isFinite(x)&&Math.abs(x)<5);
  const validClip=a=>{
    return Array.isArray(a)&&a.length>=3&&a.length<=160&&a.every((q,i)=>q&&Number.isFinite(q.t)&&
      (!i||q.t>a[i-1].t&&q.t-a[i-1].t<=300)&&[q.w,q.n,q.a].every(vec)&&q.j?.length===33&&
      Array.isArray(q.j)&&q.j.every(vec)&&q.h>.4&&q.h<1.5);
  };
  return !!p&&['L','R'].includes(p.hand)&&[p.ready,p.back,p.fore].every(validClip)&&
    (!p.examples||['back','fore'].every(k=>Array.isArray(p.examples[k])&&p.examples[k].length===REPS&&p.examples[k].every(validClip)));
}
export class Mirror {
  constructor(){
    try{const p=JSON.parse(localStorage.getItem(key));if(validProfile(p))this.saved=p;}catch{}
    this.reset();
  }
  get total(){return this.draft.examples.back.length+this.draft.examples.fore.length;}
  get stance(){return this.step?1:this.buf.length?Math.min(1,(this.buf.at(-1).t-this.buf[0].t)/STANCE):0;}
  reset(){this.draft={examples:{back:[],fore:[]}};this.returning=false;this.rest=0;this.retry=false;this.step=0;this.clear();this.persisted=false;}
  clear(){this.buf=[];this.peak=null;this.finish=null;this.neutral=null;}
  forget(){this.saved=null;this.reset();try{localStorage.removeItem(key);return true;}catch{return false;}}
  sample(p,hip){
    if(this.step===3)return;
    if(!p?.joints||p.joints.length!==33||[11,12,23,24,p.hand==='R'?16:15].some(i=>(p.confidence?.[i]??1)<.45)){
      this.clear();return;
    }
    const t=p.t,prev=this.buf.at(-1);
    if(this.draft.hand&&this.draft.hand!==p.hand)this.reset();
    if(prev&&(t<=prev.t||t-prev.t>300))this.clear();
    this.draft.hand=p.hand;
    const q={t,w:xyz(p.wr),j:p.joints.map(xyz),a:xyz(p.f.axis),n:xyz(p.f.n),h:hip};
    let a=this.buf;

    if(!this.step){
      if(a.length&&(dist(q.w,a[0].w)>.095||dist(q.j[11],a[0].j[11])>.1||Math.abs(hip-a[0].h)>.09))a.length=0;
      a.push(q);
      if(t-a[0].t<STANCE||a.length<9)return;
      this.draft.ready=a.slice(-160);this.step++;this.rest=t+550;this.clear();return;
    }
    if(this.returning){
      if(dist(q.w,this.draft.ready.at(-1).w)>.235)this.neutral=null;
      else this.neutral??=t;
      if(this.neutral===null||t-this.neutral<230||t<this.rest)return;
      this.returning=false;this.clear();a=this.buf;
    }
    if(t<this.rest)return;
    const sign=(this.step===1?-1:1)*(p.hand==='R'?1:-1);
    const u=sign*q.w[0],base=sign*this.draft.ready.at(-1).w[0];
    a.push(q);
    if(a.length>160||t-a[0].t>3400){
      if(this.peak){this.retry=true;this.clear();return;}
      a.shift();
    }
    if(!this.peak&&a.length>8)a.shift();
    if(!this.finish&&u>Math.max(.12,base+.1)&&(!this.peak||u>this.peak.u))this.peak={u,t};
    if(!this.peak)return;
    this.retry=false;
    const span=t-this.peak.t,travel=this.peak.u-u;
    if(!this.finish&&span>=55&&span<=1050&&travel>.32&&travel*1000/span>.58&&travel*1000/span<12)this.finish=t;
    if(!this.finish&&span>1050){this.clear();this.retry=true;return;}
    if(!this.finish||t-this.finish<420||a.length<5)return;
    const side=this.step===1?'back':'fore',clips=this.draft.examples[side];
    // Keep storage and live comparison bounded even at 120 Hz.
    const count=Math.min(48,a.length);
    clips.push(Array.from({length:count},(_,i)=>a[Math.round(i*(a.length-1)/(count-1))]));
    this.clear();this.rest=t+750;this.returning=true;
    if(clips.length<REPS)return;
    this.draft[side]=representative(clips);
    this.step++;
    if(this.step===3){
      this.returning=false;
      if(!validProfile(this.draft)){this.reset();return;}
      this.saved=this.draft;
      try{localStorage.setItem(key,JSON.stringify(this.saved));this.persisted=true;}catch{}
    }
  }
  // Match position AND signed velocity to distinguish preparation from follow-through.
  // Never trigger a stored swing on a stationary hand or across lost samples.
  follow(p,previous,age,physics){
    const s=this.saved;
    if(!s||s.hand!==p.hand||!p.joints||!previous?.joints||previous.hand!==p.hand||
      age<1||age>235||p.t-previous.t<12||p.t-previous.t>235||!p.continuous)return null;
    const v=p.wr.clone().sub(previous.wr).multiplyScalar(1000/(p.t-previous.t)),speed=v.length();
    if(speed<.35||speed>10||(p.confidence?.[p.hand==='R'?16:15]??1)<.6)return null;
    const wr=p.wr.toArray(),el=p.hand==='R'?14:13;
    let best=.22,match=null;
    for(const a of (s.examples?[...s.examples.back,...s.examples.fore]:[s.back,s.fore]))for(let i=1;i<a.length-1;i++){
      const q=a[i],r=a[i-1],next=a[i+1],d=dist(wr,q.w);
      if(d>best)continue;
      const dir=p.wr.clone().fromArray(q.w).sub(p.wr.clone().fromArray(r.w));
      const ahead=p.wr.clone().fromArray(next.w).sub(p.wr.clone().fromArray(q.w));
      if(dir.normalize().dot(v)<.78*speed||ahead.normalize().dot(v)<.56*speed)continue;
      const score=d+.38*dist(p.joints[el].toArray(),q.j[el])+.22*dist(p.joints[11].toArray(),q.j[11]);
      if(score<best){best=score;match=[q,next];}
    }
    if(!match)return null;
    const [a,b]=match,k=Math.min(.65,age/(b.t-a.t),.105/Math.max(.001,dist(a.w,b.w)))*(1-best/.25);
    const advance=(pt,x,y,cap)=>pt.clone().add(pt.clone().fromArray(y).sub(pt.clone().fromArray(x)).multiplyScalar(k).clampLength(0,cap));
    const w=advance(p.wr,a.w,b.w,.105);
    const joints=p.joints.map((j,i)=>i>=23?j:advance(j,a.j[i],b.j[i],i===15||i===16?.105:.055));
    const grip=p.f.center.clone().addScaledVector(p.f.axis,-physics.rim.offset).add(w).sub(p.wr);
    const axis=p.rim?p.f.axis:advance(p.f.axis,a.a,b.a,.09);
    const f=physics.frame(grip,axis,p.f.n);f.center.addScaledVector(f.axis,physics.rim.offset);
    return {...p,wr:w,joints,f};
  }
  replay(ms,V,physics,root){
    const s=this.saved;if(!s)return null;
    for(const a of [s.ready,s.back,s.fore]){
      const duration=a.at(-1).t-a[0].t;
      if(ms>duration+350){ms-=duration+350;continue;}
      const t=Math.min(a.at(-1).t,a[0].t+ms);
      const i=Math.max(1,a.findIndex(x=>x.t>=t)),q=a[i-1],r=a[i];
      const mix=(x,y)=>new V(...x).lerp(new V(...y),(t-q.t)/(r.t-q.t));
      const wr=mix(q.w,r.w),hip=q.h+(r.h-q.h)*(t-q.t)/(r.t-q.t);
      const f=physics.frame(wr.clone().add(new V(root.x,hip,root.z-.20)),mix(q.a,r.a),mix(q.n,r.n));
      f.center.addScaledVector(f.axis,physics.rim.offset);
      return {t:ms,hand:s.hand,wr,f,joints:q.j.map((j,n)=>mix(j,r.j[n])),hip,continuous:i>1};
    }
    return null;
  }
}
