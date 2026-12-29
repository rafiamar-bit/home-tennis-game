// tracking.js
/* Pose processing is local. Video preview is separate from pose packets. */
globalThis.makeTennisTracking = function makeTennisTracking(THREE, physics) {
  const clamp=THREE.MathUtils.clamp, V=THREE.Vector3;
  const median=xs=>xs.slice().sort((a,b)=>a-b)[Math.floor(xs.length/2)];
  const mix=(a,b,t)=>a+(b-a)*t;
  const direction=(pitch,yaw)=>new V(Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),-Math.cos(yaw)*Math.cos(pitch));
  // Thin, curved ridges in the image can be bright, dark or saturated.
  // Build a small contrast map around each wrist and score complete rings
  // against their inner and outer neighbourhoods, not just individual edges.
  const samples=Array.from({length:32},(_,i)=>[Math.cos(i*Math.PI/16),Math.sin(i*Math.PI/16)]);
  let ridges=new Uint8Array(),soft=new Uint8Array();
  function findRim(pixels,width,height,x,y,length,angle,prior=null){
    if(length<22||length>width*.65)return null;
    if(ridges.length<width*height){
      ridges=new Uint8Array(width*height);
      soft=new Uint8Array(width*height);
    }
    const d=clamp(Math.round(length*.045),2,6),dd=d*width;
    const r=Math.max(1,d>>1),v=r*width;
    let left,right,top,bottom;
    const stripe=(i,s)=>{
      const p=pixels[i],a=pixels[i-s],b=pixels[i+s];
      return Math.abs(2*p-a-b)-.70*Math.abs(a-b);
    };
    // A confident previous frame usually lets us inspect just one quarter
    // of the full search area. A missed local search always tries the rest.
    function map(cx,cy,radius){
      left=Math.max(d,Math.floor(cx-radius));right=Math.min(width-d,Math.ceil(cx+radius));
      top=Math.max(d,Math.floor(cy-radius));bottom=Math.min(height-d,Math.ceil(cy+radius));
      for(let row=top;row<bottom;row++){
        for(let i=row*width+left,end=row*width+right;i<end;i++){
          const j=i*4;
          const strength=Math.max(stripe(j,4*d),stripe(j+1,4*d),stripe(j+2,4*d),stripe(j,4*dd),stripe(j+1,4*dd),stripe(j+2,4*dd));
          ridges[i]=clamp((strength-18)*2,0,255);
        }
      }
      for(let row=top+r;row<bottom-r;row++){
        for(let i=row*width+left+r,end=row*width+right-r;i<end;i++){
          soft[i]=Math.max(ridges[i],.84*Math.max(ridges[i-r],ridges[i+r],ridges[i-v],ridges[i+v]),.66*Math.max(ridges[i-r-v],ridges[i+r-v],ridges[i+r+v],ridges[i-r+v]));
        }
      }
    }
    let best=null,coarse=true;
    const bins=Array(12).fill(null);
    let bin=0;
    function probe(cx,cy,a,b,rot){
      if(a<=0||b<=0||b>a||cx-a<left+r+1||cy-a<top+r+1||cx+a>right-r-2||cy+a>bottom-r-2)return;
      const c=Math.cos(rot),s=Math.sin(rot);
      let sum=0,sec=0,low=10000;
      for(let k=0;k<32;k++){
        const u=samples[k][0]*a,v=samples[k][1]*b;
        const dx=c*u-s*v,dy=s*u+c*v;
        const ix=Math.round(cx+dx)+width*Math.round(cy+dy);
        let score=soft[ix]+.4*ridges[ix];
        if(!coarse){
          const near=Math.round(cx+dx*.64)+width*Math.round(cy+dy*.64);
          const fx=Math.round(cx+dx*1.34),fy=Math.round(cy+dy*1.34);
          const outside=fx>=left+r&&fx<right-r&&fy>=top+r&&fy<bottom-r?soft[fx+width*fy]:0;
          score-=.50*(soft[near]+outside);
        }
        sum+=score;sec+=score;
        if(k%8===7){low=Math.min(low,sec);sec=0;}
      }
      const score=(sum*.80+4*low*.20)/(32*357);
      if(coarse){
        if(score>.255&&score>(bins[bin]?.score||0))bins[bin]={cx,cy,a,b,rot,score};
        return;
      }
      if(score<.15||score+.05<(best?.rank||0))return;
      const theta=Math.atan2(cy-y,cx-x);
      const rank=score+(Number.isFinite(prior)?.05*Math.cos(prior-theta):0);
      if(!best||best.rank<rank)best={cx,cy,a,b,rot,score,rank,theta};
    }
    function search(start,n,step){
      for(let i=-n;i<=n;i++){
        bin=Math.floor((i+n)*12/(2*n+1));
        const rot=start+i*step,c=Math.cos(rot),s=Math.sin(rot);
        for(let j=0;j<=10;j++){
          const dist=(.64+.07*j)*length,cx=x+c*dist,cy=y+s*dist;
          const a=Math.max(length*.28,dist*.34);
          probe(cx,cy,a,a*.49,rot);probe(cx,cy,a,a*.72,rot);
          if(j>2)probe(cx,cy,dist*.43,dist*.318,rot);
          if(j<4)probe(cx,cy,length*.36,length*.19,rot);
        }
      }
    }
    // Retain one seed per angular sector, then fit angle and both radii
    // independently. Penalise court lines, textured fences and net mesh.
    function refine(){
      let found=best;
      coarse=false;
      for(const q of bins){
        if(!q)continue;
        best=null;
        probe(q.cx,q.cy,q.a,q.b,q.rot);
        if(!best)continue;
        for(const e of [.04,.03,.018,.01]){
          for(let k=0;k<5;k++){
            const {cx,cy,a,b,rot}=best;
            for(let i=-1;i<=1;i+=2){
              const z=i*length*e;
              probe(cx+(k===0?z:0),cy+(k===1?z:0),a+(k===2?z:0),b+(k===3?z:0),rot+(k===4?i*e*3:0));
            }
          }
        }
        if(!found||best.rank>found.rank)found=best;
      }
      coarse=true;bins.fill(null);best=found;
    }
    if(Number.isFinite(prior)){
      map(x+length*Math.cos(prior),y+length*Math.sin(prior),length*1.07+2*d);
      search(prior,5,.046);refine();
    }
    if(!best||best.score<.49){
      map(x,y,2*length+2*d);
      search(angle,34,.062);refine();
    }
    if(!best)return null;
    best.dist=Math.hypot(best.cx-x,best.cy-y);
    best.ratio=clamp(best.b/best.a/.81,.3,1);
    if(best.score<.41 || best.b<best.a*.30)return null;
    best.score=clamp(best.score*1.23,0,1);
    return best;
  }
  // Browser timestamps, sender mapping and half RTT are independent of
  // the estimated display delay. Only repeated geometric evidence adjusts it.
  class Clock {
    constructor(){this.reset();}
    reset(){
      this.network=0;this.rtt=[];this.prior=75;this.screen=75;this.camera=40;this.residuals=[];
      this.lastPacket=-Infinity;this.lastTime=-Infinity;this.offset=null;
    }
    ping(ms){
      if(!Number.isFinite(ms)||ms<0||ms>800)return;
      this.rtt.push(ms/2); if(this.rtt.length>9)this.rtt.shift();
      this.network=clamp(median(this.rtt),0,190);
    }
    stamp(m,now){
      if(!Number.isFinite(now))return null;
      const seq=m.seq;
      if(Number.isFinite(seq)){
        if(seq<=this.lastPacket)return null;
        this.lastPacket=seq;
      }
      const age=clamp(Number.isFinite(m.age)?m.age:m.dt*700+8,0,240);
      this.camera=mix(this.camera,age,.22);
      let t=now-age-this.network;
      if(Number.isFinite(m.sent)){
        // Map the sender's monotonic clock to local time, without relying on
        // equal wall clocks. A packet queued behind others must not look new.
        const offset=now-m.sent-this.network;
        this.offset=this.offset===null?offset:Math.min(offset+6,mix(this.offset,offset,.025));
        t=Math.min(t,m.sent+this.offset-age);
      }
      t-=this.screen;
      if(t<=this.lastTime||now-t>530)return null;
      this.lastTime=t;
      return t;
    }
    observe(error){
      if(!Number.isFinite(error)||Math.abs(error)>175)return false;
      const a=this.residuals;
      a.push(this.screen+error);if(a.length>5)a.shift();
      if(a.length<3)return false;
      const group=a.slice(-3),mid=median(group);
      if(group.some(v=>Math.abs(v-mid)>28))return false;
      const correction=mid-this.screen;
      if(Math.abs(correction)<12)return false;
      const prior=this.prior??75;
      this.screen=clamp(this.screen+clamp(correction,-82,82),Math.max(0,prior-115),Math.min(230,prior+132));
      return true;
    }
    get latency(){return this.camera+this.network+this.screen;}
  }

  // A new profile for each input stream. Start from the median stance, and
  // learn neutral orientation separately on each side during quiet intervals.
  class Profile {
    constructor(){this.reset();}
    reset(){
      this.depthHistory=[];this.initial=[];this.foot=null;this.neutralHip=.97;this.ready=false;this.anchor=.5;this.height=.25;
      this.hipHeight=.97;this.base={};this.x=0;this.z=12.2;
      this.last=null;this.v=new V();this.armSpeed=0;this.swing=0;this.gaps=[];
    }
    gap(){this.depthHistory.length=0;this.last=null;this.v.set(0,0,0);this.armSpeed=0;if(!this.ready)this.initial.length=0;}
    read(m,t,quiet){
      const dt=clamp(m.dt,.008,.15);
      const wr=new V(...m.wr),shaft=new V(...m.shaft).normalize(),n=new V(...m.normal).normalize();
      const face={pitch:Math.asin(clamp(n.y,-1,1)),yaw:Math.atan2(n.x,-n.z)};
      const side=(wr.x+shaft.x*.5>=0?'R':'L')+m.src;
      // Undo optical crop before computing a new reference or court displacement.
      const zoom=m.zoom??1;
      const hipX=.5+(m.hipX-.5)/zoom,size=(m.scale||m.torso)/zoom;
      const foot=Number.isFinite(m.foot)?.5+(m.foot-.5)/zoom:undefined;
      if(!this.ready){
        this.initial.push({t,x:hipX,h:size,hip:m.hipHeight||.97,foot});
        while(this.initial.length>1 && t-this.initial[0].t>3200)this.initial.shift();
        const duration=t-this.initial[0].t;
        if(duration<520||this.initial.length<(duration<1100?5:3))return null;
        const mx=median(this.initial.map(q=>q.x)),mh=median(this.initial.map(q=>q.h));
        const stable=this.initial.filter(q=>Math.abs(q.x-mx)<.045&&Math.abs(q.h-mh)<.15*mh);
        if(stable.length<this.initial.length*.65)return null;
        this.anchor=mx;this.height=mh;
        this.hipHeight=clamp(median(this.initial.map(q=>q.hip)),.77,1.12);
        this.neutralHip=this.hipHeight;
        const feet=stable.map(q=>q.foot).filter(Number.isFinite);
        if(feet.length&&feet.length>=stable.length*.6)this.foot=median(feet);
        this.ready=true;
      }
      const asp=clamp(m.aspect||16/9,.4,2.6);
      // Estimate displacement from the first stable stance, in court metres.
      // Apparent size is inverted before subtraction so the starting distance
      // cancels. Approximate the focal length when lens intrinsics are unavailable.

      const focal=clamp(Math.max(1,asp)*.84,.81,2.1);
      const depth=.5*focal*(1/size-1/this.height);
      const x=clamp(((.5-hipX)/size-(.5-this.anchor)/this.height)*asp*.5*1.65,-5.8,5.8);
      const grounded=Number.isFinite(foot)&&this.foot!==null;
      const hipChange=(m.hipHeight||this.neutralHip)-this.neutralHip;
      const stationary=grounded&&Math.abs(foot-this.foot)<.042*this.height;
      // Keep rotation, a stationary crouch or a one-frame occlusion from
      // turning into a step. Reacquiring a player never changes the anchor.
      const crouch=hipChange<-.065||this.armSpeed>1.75;
      this.depthHistory.push(clamp(stationary&&crouch?0:depth,-6,4.8));
      if(this.depthHistory.length>5)this.depthHistory.shift();
      const moved=median(this.depthHistory);
      const z=12.2+(Math.abs(moved)<.065?0:moved);
      this.x=mix(this.x,x,1-Math.exp(-dt*14));
      this.z+=clamp((z-this.z)*(1-Math.exp(-dt*(crouch?3.1:9))),-dt*5,dt*5);
      this.hipHeight=mix(this.hipHeight,this.neutralHip+clamp(hipChange,-.24,.13),1-Math.exp(-dt*12));
      const prev=this.last,delta=prev?(t-prev.t)/1000:0;
      // A phone camera over Wi-Fi delivers 7-11 poses a second. Join samples
      // up to about twice the running interval, never above 300 ms.
      if(prev&&delta>0&&delta<.6){this.gaps.push(delta);if(this.gaps.length>15)this.gaps.shift();}
      const usual=this.gaps.length>=4?median(this.gaps):.033;
      const consecutive=prev && delta>.005 && delta<Math.min(.30,Math.max(.135,2.2*usual));
      const wristRate=consecutive?wr.distanceTo(prev.wr)/delta:0;
      if(consecutive && wristRate>25){this.gap();return null;}
      this.armSpeed=mix(this.armSpeed,wristRate,.65);
      const b=this.base[side]??={pitch:0,yaw:0,count:0};
      if(quiet && this.armSpeed<.8 && Math.abs(face.yaw)<1.48 && Math.abs(face.pitch)<1.33){
        const k=b.count===0?1:b.count<10 ? .22:.018;
        b.pitch=mix(b.pitch,face.pitch,k);b.yaw=mix(b.yaw,face.yaw,k);b.count++;
      }
      const trust=m.src==='hand' ? .54:.29;
      const pitch=clamp((face.pitch-b.pitch)*trust+.008,-.82,.82);
      const yaw=clamp((face.yaw-b.yaw)*trust,-1.24,1.24);
      const normal=direction(pitch,yaw);
      // A confident ellipse constrains how face-on the strings can be.
      if(m.rim && m.rim.score>.65){
        const tilt=Math.acos(clamp(m.rim.ratio,.25,1));
        const a=Math.hypot(normal.x,normal.y);
        if(a>.03){
          const turn=mix(Math.asin(a),tilt,.32);
          normal.set(normal.x*Math.sin(turn)/a,normal.y*Math.sin(turn)/a,-Math.cos(turn));
        }
      }
      if(consecutive){
        const k=clamp(1-Math.exp(-dt*(18+this.armSpeed*12)),.28,.94);
        normal.lerp(prev.f.n,1-k).normalize();
        if(!m.rim&&shaft.dot(prev.f.axis)<-.3&&this.armSpeed<1.4)shaft.copy(prev.f.axis);
        shaft.lerp(prev.f.axis,m.rim&&m.rim.score>.65?Math.min(.045,1-k):1-k).normalize();
      }
      if(consecutive&&this.armSpeed<1.6)wr.lerp(prev.wr,.38*(1-this.armSpeed/1.6));
      const grip=wr.clone().add(new V(this.x,this.hipHeight,this.z-.20));
      let f=physics.frame(grip,shaft,normal);
      // A foreshortened forearm projected on the string plane can flip by
      // almost 180 degrees. Bound only unconfirmed, camera-derived rotation.
      if(consecutive&&m.body&&prev.hand===m.hand&&!(m.rim?.score>.65)){
        const angle=prev.f.axis.angleTo(f.axis);
        const limit=clamp(delta*(4.5+2.8*wristRate),.21,1.48);
        if(angle>limit){
          const direction=prev.f.axis.clone();
          const rotation=new THREE.Quaternion().setFromUnitVectors(direction,f.axis);
          direction.applyQuaternion(new THREE.Quaternion().slerp(rotation,limit/angle));
          const face=f.n.clone().projectOnPlane(direction);
          if(face.lengthSq()<.04)face.copy(prev.f.n).projectOnPlane(direction);
          f=physics.frame(grip,direction,face);
        }
      }
      f.center.addScaledVector(f.axis,physics.rim.offset);
      if(consecutive){
        const raw=f.center.clone().sub(prev.f.center).divideScalar(delta);
        if(raw.length()>41 || (raw.length()>12&&this.armSpeed<.55)){
          this.gap();return null;
        }
        this.v.lerp(raw,.82);
      }else this.v.set(0,0,0);
      const joints=m.body?.map((pt,i)=>{
        const v=new V(...pt),prior=consecutive&&prev.joints?.[i];
        if(!prior)return v;
        if(m.confidence?.[i]<.32)return prior.clone();
        const speed=v.distanceTo(prior)/delta;
        return v.lerp(prior,Math.exp(-dt*(15+speed*10)));
      });
      const coherent=consecutive&&prev.velocity.dot(this.v)>0&&this.v.length()<24&&
        prev.f.axis.dot(f.axis)>.84&&prev.f.n.dot(f.n)>.78&&prev.hand===m.hand;
      const current={t,f,wr,joints,velocity:this.v.clone(),rim:!!m.rim,hand:m.hand,
        confidence:m.confidence,previousFace:consecutive?prev.f:null,continuous:!!consecutive,delta,coherent};
      this.last=current;
      return {current,previous:consecutive?prev:null};
    }
  }

  function valid(m){
    const vector=a=>Array.isArray(a)&&a.length===3&&a.every(v=>Number.isFinite(v)&&Math.abs(v)<4);
    return m && m.visible===true && m.dt>0 && m.dt<=.3 && Number.isFinite(m.dt)
      && Number.isFinite(m.hipX)&&m.hipX>=0&&m.hipX<=1 && Number.isFinite(m.torso)&&m.torso>.045&&m.torso<1.3
      && [m.wr,m.normal,m.shaft].every(vector) && Math.hypot(...m.normal)>.6 && Math.hypot(...m.shaft)>.6
      && ['hand','pose'].includes(m.src) && ['L','R'].includes(m.hand)
      && ['age','sent','seq','hipHeight','aspect'].every(k=>m[k]===undefined||Number.isFinite(m[k]))
      && (m.zoom===undefined||(Number.isFinite(m.zoom)&&m.zoom>=.1&&m.zoom<=100))
      && (m.scale===undefined||(Number.isFinite(m.scale)&&m.scale>.04&&m.scale<1.35))
      && (m.foot===undefined||(Number.isFinite(m.foot)&&m.foot>=0&&m.foot<=1.1))
      && (!m.body||(Array.isArray(m.body)&&m.body.length===33&&m.body.every(vector)))
      && (!m.confidence||(Array.isArray(m.confidence)&&m.confidence.length===33&&m.confidence.every(Number.isFinite)))
      && (!m.rim || [m.rim.score,m.rim.ratio,m.rim.x,m.rim.y].every(Number.isFinite)
          && (m.rim.a===undefined||Number.isFinite(m.rim.a)&&m.rim.a>0&&m.rim.a<1)
          && (m.rim.b===undefined||Number.isFinite(m.rim.b)&&m.rim.b>0&&m.rim.b<1)
          && (m.rim.rot===undefined||Number.isFinite(m.rim.rot))
          && m.rim.score>=0&&m.rim.score<=1.01&&m.rim.ratio>0&&m.rim.ratio<=1.1&&m.rim.x>=0&&m.rim.x<=1&&m.rim.y>=0&&m.rim.y<=1);
  }
  // Retain the measured shaft-to-forearm angle only while the observation
  // is recent. A rapid turn must not leave a stationary rim in mid-air.
  function carryRim(held,arm,wr,now){
    const age=now-held.time,travel=held.wr.distanceTo(wr);
    if(age<0||age>210||travel>.58)return null;
    const turn=Math.atan2(Math.sin(arm-held.arm),Math.cos(arm-held.arm));
    if(Math.abs(turn)>1.7)return null;
    return {theta:held.theta+turn,weight:.9*Math.exp(-age/135-travel*2)};
  }
  return {Clock,Profile,findRim,valid,direction,carryRim};
};
