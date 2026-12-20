// swing.mjs
// A single RGB camera is much more accurate across the frame than along
// the viewing direction. Keep this controller separate from physical contact.
const clamp=(x,lo,hi)=>Math.max(lo,Math.min(hi,x));

export class StrokeWindow {
  constructor(){
    this.samples=[];this.intervals=[];this.meet=null;this.lastSwing=null;
  }
  clear(){
    this.samples.length=0;this.intervals.length=0;this.lastSwing=this.meet=null;
  }
  push(cur,x,hip){
    const a=this.samples,prev=a.at(-1);
    if(prev){
      const gap=cur.t-prev.t;
      if(gap<=0)return false;
      // A sustained 5-8 Hz tracker is different from a lost burst at 30 Hz.
      // Require multiple matching intervals before interpreting a slow stroke.
      const cadence=this.intervals.slice(-4).sort((a,b)=>a-b);
      const regular=cadence.length>=2&&gap<2.2*cadence[cadence.length>>1]+20;
      if(cur.hand!==prev.hand||gap>340||(gap>=135&&!regular)){
        a.length=0;this.lastSwing=null;
      }
      this.intervals.push(gap);
      if(this.intervals.length>5)this.intervals.shift();
    }
    a.push({...cur,x,hip});
    while(a.length>2&&cur.t-a[0].t>560)a.shift();
    if(a.length<2)return false;
    let i=a.length-2;
    while(i>0&&cur.t-a[i].t<67&&cur.t-a[i-1].t<=123)i--;
    const first=a[i],dt=(cur.t-first.t)*.001;
    if(dt<.036||dt>.34)return false;
    const move=cur.wr.clone().sub(first.wr),length=move.length();
    if(length<.075||length>1.45||length/dt>14)return false;
    const velocity=move.divideScalar(dt),speed=velocity.length();
    if(speed<.78)return false;
    // Require a real change of wrist position relative to the hips. A
    // rotating ellipse, a body step or a raised, still racket is insufficient.
    const center=cur.f.center.clone().lerp(first.f.center,.5);
    const grip=cur.wr.clone().lerp(first.wr,.5);
    grip.x+=(first.x+x)/2;grip.y+=(first.hip+hip)/2;
    const handSide=center.x-x>=0?1:-1;
    const inward=-velocity.x*handSide,forward=-velocity.z;
    if(forward<-.48||!(forward>.56||inward>.65||forward>.22&&velocity.y>1.05))return false;
    const sample={t:(first.t+cur.t)/2,center,grip,velocity,speed,forward,
      x,face:cur.f,rim:first.rim&&cur.rim,span:dt*1000};
    if(!this.lastSwing||sample.t-this.lastSwing.t>250||sample.speed>this.lastSwing.speed)
      this.lastSwing=sample;
    return true;
  }
  // Evaluate the fastest part of a stroke against the bounce and the player's
  // own contact plane. Do not search every point on a high miss for a hit.
  candidate(meet,training){
    const a=this.lastSwing;
    if(!a||!meet||meet.v.z<1||meet.p.y<.30||meet.p.y>2.15)return null;
    const error=a.t-meet.t,side=Math.sign(meet.p.x-a.x)||1;
    // Reward contact in front: a swing may lead the ball, but one that
    // arrives after it has passed the contact point is not a hit.
    const early=training?330:220,late=training?140:110;
    if(error<-early||error>late||Math.abs(meet.p.x-a.x)>1.45)return null;
    if((a.center.x-a.x)*side<.08||(a.grip.x-a.x)*side<-.24)return null;
    const across=a.velocity.x*side;
    if(a.forward<.35&&across>-.55)return null;
    let dx=meet.p.x-a.center.x,dy=meet.p.y-a.center.y;
    // The midpoint of a fast stroke can still be below an overhead
    // miss. Use the actual segment crossing if depth is well resolved.
    const recent=this.samples.at(-1);
    if(recent.velocity.z< -2.1&&recent.f.center.z>meet.p.z+.018&&recent.t-meet.t<192)
      return null;
    if(a.forward>2.2){
      const z=meet.p.z+.0335;
      for(let i=this.samples.length-1;i>0;i--){
        const first=this.samples[i-1],last=this.samples[i];
        if(Math.abs(last.t-a.t)>135||last.t-first.t>130)continue;
        const p=first.f.center,q=last.f.center;
        if(p.z<z||q.z>z||p.z-q.z<.01)continue;
        const pass=p.clone().lerp(q,(p.z-z)/(p.z-q.z));
        dx=meet.p.x-pass.x;dy=meet.p.y-pass.y;
        if(Math.abs(dy)>.26||Math.abs(dx)>.36)return null;
        break;
      }
    }
    const wide=training&&!a.rim;
    // When the rim is blurred, check that the wrist itself could reach
    // the ball with a real racket. More tolerance below a rising ball.
    const fromHand=Math.hypot(meet.p.x-a.grip.x,meet.p.y-a.grip.y);
    if(fromHand>.84||Math.abs(dx)>(wide?.53:.36)||dy<-(wide?.31:.25)||dy>(wide?.50:.34))return null;
    return {...a,dx,dy,error};
  }
}

// Express a recognised stroke as a moving racket. The ordinary impulse and
// spin solver still determines the return. Never aim at a landing point.
export function assistedFace(s,at,physics,motion,radius){
  const {velocity:v,speed,face}=s;
  const pitch=clamp(Math.asin(clamp(face.n.y,-1,1))*.29-.02,-.19,.19);
  // Timing steers the ball as on a real court: an early contact is pulled
  // across the body, a late one is pushed the other way (about 3° per 50 ms).
  const side=Math.sign(at.p.x-s.x)||1,pull=Number.isFinite(s.error)?clamp(s.error*.001,-.24,.24)*side:0;
  const yaw=clamp(Math.atan2(face.n.x,-face.n.z)*.28+pull,-.52,.52);
  const f=physics.frame(at.p,face.axis,motion.direction(pitch,yaw));
  const offset=at.p.clone().sub(s.center);offset.z=0;
  const u=clamp(offset.dot(f.width)*.16,-.075,.075);
  const h=clamp(offset.dot(f.axis)*.20,-.102,.102);
  f.center.addScaledVector(f.n,-radius).addScaledVector(f.width,-u).addScaledVector(f.axis,-h);
  const hit={...physics.separation(at.p,f),p:at.p.clone(),face:f};
  const velocity=v.clone().set(clamp(v.x*1.35,-8,8),clamp(2+1.28*v.y,-8,15),
    -clamp(7.6+1.03*speed+.36*s.forward,8,23));
  return {velocity,hit};
}

// The reference is reached by the simulated ball, never by a predicted pose.
export function passPlane(history,z){
  const last=history.at(-1);
  if(!last||last.p.z<z||last.v.z<=0)return null;
  for(let i=history.length-1;i>0;i--){
    const a=history[i-1],b=history[i];
    if(a.p.z<=z&&b.p.z>a.p.z&&a.v.z>0&&b.t-a.t<100)
      return a.t+(b.t-a.t)*(z-a.p.z)/(b.p.z-a.p.z);
  }
  return null;
}
