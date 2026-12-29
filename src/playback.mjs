// playback.mjs
// The wall, camera and renderer have independent clocks. Everything below
// uses monotonic milliseconds. Never extrapolate a pose for a line call.
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const median=a=>a.slice().sort((x,y)=>x-y)[a.length>>1];
export class Timing {
  constructor(){this.clear();}
  clear(){
    this.samples={camera:[],render:[],interval:[],gap:[],decision:[],network:[]};
    this.lastPose=null;this.lastDraw=null;this.losses=0;this.redos=0;this.assisted=0;
    this.history=[];this.deferred=0;
  }
  sample(name,x){
    if(!Number.isFinite(x)||x<0)return;
    const a=this.samples[name];a.push(x);if(a.length>240)a.shift();
  }
  draw(time,done){
    if(this.lastDraw!=null&&time-this.lastDraw<500)this.sample('interval',time-this.lastDraw);
    this.lastDraw=time;this.sample('render',done-time);
    this.history.push({time,done});if(this.history.length>60)this.history.shift();
  }
  pose(t,age,network){
    if(this.lastPose!=null&&t>this.lastPose)this.sample('gap',t-this.lastPose);
    this.lastPose=t;this.sample('camera',age);this.sample('network',network);
  }
  report(){
    const out={};
    for(const [k,x] of Object.entries(this.samples)){
      const s=x.slice().sort((a,b)=>a-b);
      const p=q=>s.length?+s[Math.ceil(q*s.length)-1].toFixed(1):null;
      out[k]={n:s.length,p50:p(.5),p95:p(.95)};
    }
    return {...out,lost:this.losses,replayed:this.redos,assisted:this.assisted,deferred:this.deferred};
  }
  // Estimate the local render queue separately from any external transport.
  displayEstimate(external,refresh=60){
    const frame=1000/clamp(refresh,30,144);
    const work=this.samples.render;
    return clamp(Math.round((work.length>10?median(work):8)+1.25*frame),12,55)+(external?74:0);
  }
}

// Learn a persistent time bias from geometry only. A single early/late
// swing is never a reason to move the clock. Only affects subsequent feeds.
// Find the moment the racket crosses the incoming line in 3D, then compare
// timestamps there. A speed peak is NOT a contact event.
export function crossing(prev,cur,at){
  if(!at||at.v.z<3||!prev||cur.t<=prev.t||cur.t-prev.t>=100)return null;
  const hand=cur.f.center.clone().sub(prev.f.center);
  if(hand.z>=-.015||hand.length()*1000/(cur.t-prev.t)<2.35)return null;
  const line=at.v.clone().normalize();
  const toPath=at.p.clone().sub(prev.f.center).projectOnPlane(line);
  const side=hand.clone().projectOnPlane(line);
  const d=side.lengthSq();
  if(d<.00008)return null;
  const k=toPath.dot(side)/d;
  if(k<0||k>1||toPath.addScaledVector(side,-k).length()>.086)return null;
  const p=prev.f.center.clone().addScaledVector(hand,k);
  const shift=(p.z-.0335-at.p.z)/at.v.z;
  if(Math.abs(shift)>.175||Math.abs(cur.f.n.z)<.58)return null;
  return {error:prev.t+(cur.t-prev.t)*k-(at.t+1000*shift),distance:toPath.length(),depth:p.z};
}
export class Reach {
  constructor(){this.clear();}
  clear(){this.R=[];this.L=[];}
  // Coaches teach contact well in front of the body. Default 0.9 m ahead of the hips.
  get(side){const a=this[side];return a.length<3?.9:clamp(median(a),.6,1.15);}
  add(side,depth){
    if(!Number.isFinite(depth)||depth<.45||depth>1.25)return;
    const a=this[side];a.push(depth);if(a.length>9)a.shift();
  }
}

// Only the visible racket may lead a measurement. Limit reach to 8 cm,
// brake on reversal and never bridge a gap in the source video.
export function presentPose(p,ms,physics){
  if(!p?.previousFace||!p.continuous||ms<1||ms>(p.joints?195:115)||!p.coherent||p.velocity.length()<.28)return p;
  const lead=p.joints?Math.min(.05,ms*.00065,.55*p.delta,.115/p.velocity.length()):Math.min(.016,ms/1000,.08/p.velocity.length());
  const f=physics.mixFrame(p.previousFace,p.f,1+Math.min(.45,lead/p.delta));
  f.center.copy(p.f.center).addScaledVector(p.velocity,lead);
  return {...p,f};
}

// Hold a planted foot in world space until it rises or pushes off.
// Incoming joints can be re-used for several render frames at 120 Hz.
export function support(foot,p,t,confidence){
  if(!foot||t<foot.t||t-foot.t>150)return {p:p.clone(),last:p.clone(),t,fixed:false};
  if(foot.t===t)return foot;
  const dt=(t-foot.t)*.001;
  const speed=p.distanceTo(foot.last)/dt;
  const ground=confidence>.48 && p.y<.145;
  const fixed=foot.fixed?ground&&speed<1.25&&p.distanceTo(foot.p)<.082:ground&&speed<.34;
  const target=fixed&&foot.fixed?foot.p.clone():p.clone();
  if(fixed)target.y=.088;
  return {p:target,last:p.clone(),t,fixed};
}
export function advance(ball,seconds,dt,step,event,active){
  const total=clamp(seconds,0,.36);
  let remaining=total;
  while(remaining>1e-6&&active()){
    const h=Math.min(remaining,dt);
    step(ball,h,event);remaining-=h;
  }
  return total-remaining;
}

// Screen diameter in CSS pixels. Retain the perspective term at every
// distance. A softer inverse-depth term makes the far end readable without
// the constant-size plateau of a minimum pixel radius.
export function ballDiameter(depth,height,projection,radius){
  const z=Math.max(.08,depth);
  const natural=height*projection*radius/z;
  const far=clamp(height*.007,4.8,11)*Math.pow(25/z,.53);
  return Math.hypot(natural,far);
}

// Learn reaction time separately on each side without moving the contact plane.
export class SwingCue {
  constructor(){this.reset()}
  reset(){this.samples={L:[],R:[]}}
  lead(side){
    const a=this.samples[side];
    if(!a||a.length<2)return .295;
    const sorted=a.slice().sort((x,y)=>x-y);
    const mid=(sorted[(a.length-1)>>1]+sorted[a.length>>1])/2;
    return clamp(.295+(mid-.295)*Math.min(.85,a.length*.25),.16,.44);
  }
  observe(side,lead,error){
    if(!this.samples[side]||!Number.isFinite(lead)||!Number.isFinite(error)||Math.abs(error)>360)return;
    const a=this.samples[side];
    a.push(clamp(lead+error*.001,.12,.49));
    if(a.length>7)a.shift();
  }
}

// Reconstruct the rotating shaft about the grip, not a chord through its arc.
export function swingFrame(a,b,t,physics){
  const f=physics.mixFrame(a,b,t),d=physics.rim.offset;
  if(a.axis.dot(b.axis)<-.8)return f;
  f.center.addScaledVector(a.axis,-d*(1-t)).addScaledVector(b.axis,-d*t).addScaledVector(f.axis,d);
  return f;
}

// Ease the visible skeleton between camera samples. Collision detection and
// training continue to receive original, timestamped measurements.
export function renderPose(last,p,dt,physics,T){
  if(!p?.joints||!last?.joints||p.hand!==last.hand||p.t<last.t||p.t-last.t>340||!p.continuous)return p;
  const time=clamp(dt,0,.065);
  const speed=Math.min(10,p.velocity?.length()||0);
  const alpha=rate=>1-Math.exp(-time*rate);
  const grip=f=>f.center.clone().addScaledVector(f.axis,-physics.rim.offset);
  const rot=f=>new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(f.width,f.axis.clone().negate(),f.n));
  const a=rot(last.f),b=rot(p.f);
  const angle=a.angleTo(b);
  a.slerp(b,Math.min(alpha(23+speed*4),time*(10+speed*1.4)/Math.max(.001,angle)));
  const axis=new T.Vector3(0,-1,0).applyQuaternion(a);
  const n=new T.Vector3(0,0,1).applyQuaternion(a);
  const handle=grip(last.f).lerp(grip(p.f),alpha(30+speed*6));
  const f=physics.frame(handle.addScaledVector(axis,physics.rim.offset),axis,n);
  const joints=p.joints.map((v,i)=>{
    const reliability=clamp(((p.confidence?.[i]??1)-.2)*2,0,1);
    const rate=i>=13&&i<=22?25+speed*3:23;
    return last.joints[i].clone().lerp(v,alpha(5+rate*reliability));
  });
  return {...p,joints,f};
}
