// swing.mjs
// A single RGB camera is much more accurate across the frame than along
// the viewing direction. Keep this controller separate from physical contact.
const clamp=(x,lo,hi)=>Math.max(lo,Math.min(hi,x));

export class StrokeWindow {
  constructor(){
    this.samples=[];this.intervals=[];this.meet=null;this.lastSwing=null;this.crossing=null;
  }
  clear(){
    this.samples.length=0;this.intervals.length=0;this.lastSwing=this.meet=this.crossing=null;
  }
  push(cur,x,hip){
    const a=this.samples,prev=a.at(-1);
    if(prev){
      const gap=cur.t-prev.t;
      if(gap<=0)return false;
      // A sustained 5-8 Hz tracker is different from a lost burst at 30 Hz.
      // Require multiple matching intervals before interpreting a slow stroke.
      const cadence=this.intervals.slice(-4).sort((a,b)=>a-b);
      const median=cadence[cadence.length>>1];
      const regular=cadence.length>=2&&(median>=90||gap<2.2*median+20);
      if(cur.hand!==prev.hand||gap>340||(gap>=135&&!regular)){
        a.length=0;this.lastSwing=this.crossing=null;
      }
      this.intervals.push(gap);
      if(this.intervals.length>5)this.intervals.shift();
    }
    a.push({...cur,x,hip});
    while(a.length>2&&cur.t-a[0].t>980)a.shift();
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
  // A sideways drive can begin and finish between two pose frames. When
  // the rim disappears, use the wrist on the approaching side of the body.
  // Do not let the inferred racket axis flipping at the follow-through
  // move the whole stroke to the other side of the court.
  transverse(meet,warmup){
    const a=this.samples;
    if(!meet||meet.v.z<=1||meet.p.y<.42||meet.p.y>2.0||a.length<2)return null;
    let best=null;
    for(let end=a.length-1;end>0;end--){
      const b=a[end];
      if(b.t<meet.t-650)break;
      for(let start=end-1;start>=0;start--){
        const f=a[start],span=b.t-f.t;
        if(span>285||f.rim||b.rim)break;
        const lane=meet.p.x-f.x,side=Math.sign(lane),u=side*f.wr.x,v=side*b.wr.x;
        if(span<48||u<.18||v>.21||u-v<.30||Math.abs(lane)<.24||Math.abs(lane)>1.3)continue;
        const move=b.wr.clone().sub(f.wr);
        if(Math.abs(move.z)>.84*(u-v)||Math.abs(move.y)>u-v||move.length()>.99)continue;
        const velocity=move.multiplyScalar(1000/span),speed=velocity.length();
        if(speed>12||-velocity.x*side<1.15)continue;
        // Reject a backswing, a change of player, or a step without
        // an arm swing. Interpolate the crossing within its actual frame.
        let pass=null,continuous=true;
        const line=Math.min(.27,u);
        for(let k=start+1;k<=end;k++){
          const prev=a[k-1],cur=a[k],x0=side*prev.wr.x,x1=side*cur.wr.x;
          if(cur.rim||cur.hand!==f.hand||x1>x0+.045){continuous=false;break;}
          if(!pass&&x0>=line&&x1<=line&&x0>x1){
            const t=(x0-line)/(x0-x1);
            pass=prev.t+t*(cur.t-prev.t);
          }
        }
        if(!continuous||pass==null)continue;
        const grip=f.wr.clone();grip.x+=f.x;grip.y+=f.hip;
        const dx=meet.p.x-grip.x,dy=meet.p.y-grip.y;
        if(Math.hypot(dx,dy)>.80||dy<-.38||dy>.49||f.wr.y>.74)continue;
        const error=pass-meet.t;
        const center=grip.clone();center.x+=side*.48;center.y+=.08;
        const stroke={t:pass,x:f.x,grip,center,velocity,speed,forward:-velocity.z,
          span,error,face:f.f,rim:false,source:'wrist'};
        if(!this.crossing||Math.abs(error)<Math.abs(this.crossing.error))this.crossing=stroke;
        if(error<-(warmup?340:240)||error>(warmup?285:205))continue;
        if(!best||Math.abs(error)<Math.abs(best.error))best=stroke;
      }
    }
    return best;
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
  const wrist=s.source==='wrist';
  const pitch=wrist?.046+face.n.y*.042:clamp(Math.asin(clamp(face.n.y,-1,1))*.29-.02,-.19,.19);
  // Timing steers the ball as on a real court: an early contact is pulled
  // across the body, a late one is pushed the other way (about 3° per 50 ms).
  const side=Math.sign(at.p.x-s.x)||1,pull=Number.isFinite(s.error)?clamp(s.error*.001,-.24,.24)*side:0;
  const yaw=wrist?face.n.x*.096+pull*.25:clamp(Math.atan2(face.n.x,-face.n.z)*.28+pull,-.52,.52);
  const f=physics.frame(at.p,face.axis,motion.direction(pitch,yaw));
  const offset=at.p.clone().sub(s.center);offset.z=0;
  const u=clamp(offset.dot(f.width)*.16,-.075,.075);
  const h=clamp(offset.dot(f.axis)*.20,-.102,.102);
  f.center.addScaledVector(f.n,-radius).addScaledVector(f.width,-u).addScaledVector(f.axis,-h);
  const hit={...physics.separation(at.p,f),p:at.p.clone(),face:f};
  const velocity=v.clone().set(clamp(v.x*1.35,-8,8),clamp(2+1.28*v.y,-8,15),
    -clamp(7.6+1.03*speed+.36*s.forward,8,23));
  if(wrist){
    // Depth is weak on a single camera. Compress large speed spikes in
    // wrist-only estimates, leaving measured string contacts untouched.
    velocity.z=-clamp(7.6+1.03*Math.min(speed,3)+.56*Math.max(0,speed-3)+.28*s.forward,8,22);
    velocity.y=clamp(3.3+1.15*v.y,.6,8);
  }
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
