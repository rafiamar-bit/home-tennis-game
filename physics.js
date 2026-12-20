// physics.js
/* Common, deterministic kernel for the live game, ball machine and replay tests.
   SI units. +Y up, +Z towards the near baseline. No camera or UI dependencies. */
globalThis.makeTennisPhysics = function makeTennisPhysics(THREE, BALL, COURT) {
  const V = THREE.Vector3, clamp = THREE.MathUtils.clamp;
  const { R, M } = BALL, up = new V(0,1,0), spinInertia = .60 * M * R * R;
  const rim = Object.freeze({ halfWidth:.14, halfLength:.173, tube:.012, offset:.50 });
  const tmp = new V(), force = new V();
  const netH = x => COURT.NET_C + (COURT.NET_P - COURT.NET_C)*Math.min(1,(x/COURT.POST_X)**2);

  // Slip at the actual surface of the ball. Changes to spin and translation
  // come from one tangential impulse, capped by the friction cone.
  function friction(v,w,arm,normal,otherVelocity,limit,invOther,grip) {
    const slip = new V().crossVectors(w,arm).add(v).sub(otherVelocity);
    slip.addScaledVector(normal,-slip.dot(normal));
    const impulse = slip.multiplyScalar(-grip/(1/M+arm.lengthSq()/spinInertia+invOther));
    impulse.clampLength(0,Math.max(0,limit));
    v.addScaledVector(impulse,1/M);
    w.addScaledVector(tmp.crossVectors(arm,impulse),1/spinInertia);
    return impulse.length();
  }

  // Rigid racket coordinates, local -Y points from the butt to the tip.
  function frame(center,shaft,normal) {
    const n=normal.clone().normalize();
    if(n.lengthSq()<.5)n.set(0,0,-1);
    const axis=shaft.clone().addScaledVector(n,-shaft.dot(n));
    if(axis.lengthSq()<1e-6) axis.copy(Math.abs(n.y)<.9?up:new V(1,0,0)).projectOnPlane(n);
    axis.normalize();
    const width=new V().crossVectors(n,axis).normalize();
    return {center:center.clone(),axis,width,n};
  }
  function mixFrame(a,b,t){
    return frame(a.center.clone().lerp(b.center,t),a.axis.clone().lerp(b.axis,t),a.n.clone().lerp(b.n,t));
  }
  function localPoint(f,u,h){
    return f.center.clone().addScaledVector(f.width,u).addScaledVector(f.axis,h);
  }
  // Signed separation of sphere from string bed or round graphite tube.
  // Find the nearest point on the rim ellipse by refining its parameter.
  function separation(p,f){
    const d=p.clone().sub(f.center),u=d.dot(f.width),h=d.dot(f.axis),z=d.dot(f.n);
    const a=rim.halfWidth,b=rim.halfLength,rho=Math.hypot(u/a,h/b);
    const dz=Math.abs(z);
    let gap=rho<=1?dz-R:Infinity, wood=false;
    let normal=f.n.clone().multiplyScalar(z<0?-1:1);
    if(rho>.63){
      let angle=Math.atan2(h/b,u/a);
      for(let i=0;i<3;i++){
        const c=Math.cos(angle),s=Math.sin(angle);
        const g=(b*b-a*a)*s*c+a*u*s-b*h*c;
        const dg=(b*b-a*a)*(c*c-s*s)+a*u*c+b*h*s;
        if(Math.abs(dg)>.00001)angle-=clamp(g/dg,-.4,.4);
      }
      const du=u-a*Math.cos(angle),dh=h-b*Math.sin(angle);
      const tubeGap=Math.hypot(du,dh,z)-rim.tube-R;
      if(tubeGap<gap){
        gap=tubeGap;wood=true;
        normal.copy(f.n).multiplyScalar(z).addScaledVector(f.width,du).addScaledVector(f.axis,dh).normalize();
      }
    }
    return {gap,normal,u,h,rho,wood};
  }
  // Continuous sweep, subdivided by relative motion (including turning).
  // This catches a fast stroke even if the entire ball crosses between frames.
  function sweep(p0,p1,f0,f1){
    const d0=p0.clone().sub(f0.center),d1=p1.clone().sub(f1.center),delta=d1.clone().sub(d0);
    const closest=clamp(-d0.dot(delta)/Math.max(1e-10,delta.lengthSq()),0,1);
    if(d0.clone().addScaledVector(delta,closest).lengthSq()>(rim.halfLength+rim.tube+R)**2)return null;
    const length=delta.length()+.18*(f0.n.angleTo(f1.n)+f0.axis.angleTo(f1.axis));
    const count=clamp(Math.ceil(length/.012),1,384);
    const sample=t=>{
      const face=mixFrame(f0,f1,t),p=p0.clone().lerp(p1,t);
      return {face,p,t,...separation(p,face)};
    };
    for(let i=0;i<=count;i++){
      let s=sample(i/count);
      if(s.gap>0)continue;
      if(i){
        let lo=(i-1)/count,hi=i/count;
        for(let j=0;j<8;j++){
          const m=sample((lo+hi)*.5);
          if(m.gap<=0){hi=m.t;s=m;}else lo=m.t;
        }
      }
      return s;
    }
    return null;
  }

  function impact(incoming,hit,velocity) {
    if(!hit || hit.gap>1e-5)return null;
    const {normal:n,u,h,rho,wood}=hit;
    const v=incoming.v.clone(),w=incoming.w.clone();
    const closing=velocity.clone().sub(v).dot(n);
    if(closing<=.04)return null; // separating
    // Approximate effective mass of a strung racket, including twist about
    // its long axis and leverage relative to the centre of percussion.
    const invOther=1/.185+u*u/.00165+h*h/.013+Math.max(0,h)*5;
    const flex=Math.min(1,rho*rho);
    const cor=wood ? .36:clamp(.855-.16*flex-.0032*closing,.51,.84);
    const j=(1+cor)*closing/(1/M+invOther);
    v.addScaledVector(n,j/M);
    const rub=friction(v,w,n.clone().multiplyScalar(-R),n,velocity,(wood ? .21:.58)*j,invOther,wood ? .62:1.16);
    const zone=wood?'frame':rho<.36?'center':Math.abs(h)/rim.halfLength>Math.abs(u)/rim.halfWidth?(h>0?'tip':'throat'):'side';
    return {v,w,zone,u,h,quality:wood ? .05:1-.78*flex,closing,j,rub};
  }

  const groundArm=new V(0,-R,0),zero=new V();
  function stepBall(b,dt,ev) {
    const {p,v,w}=b;
    const x0=p.x,y0=p.y,z0=p.z;
    const s=v.length(),omega=w.length();
    force.set(0,-9.81,0).addScaledVector(v,-BALL.KD*s);
    if(omega>.5 && s>.01){
      tmp.crossVectors(w,v);
      const lift=.5*BALL.RHO*BALL.A*s*s/(BALL.M*(2+s/(R*omega)));
      if(tmp.lengthSq()>1e-12)force.addScaledVector(tmp,lift/tmp.length());
    }
    v.addScaledVector(force,dt);
    w.multiplyScalar(Math.exp(-.055*dt));
    p.addScaledVector(v,dt);
    if(z0*p.z<=0 && z0!==p.z){
      const a=z0/(z0-p.z),x=x0+(p.x-x0)*a, y=y0+(p.y-y0)*a;
      const clearance=y-netH(x);
      if(Math.abs(x)<COURT.POST_X+R && clearance<R){
        const tape=clearance>0;
        if(tape){
          // A graze can creep over the cord. A deeper strike falls back.
          p.z=Math.sign(v.z)*.002;p.y=netH(x)+R;
          v.z*=.18+.61*clearance/R;
          v.y=Math.abs(v.y)*.33+1.3*(1-clearance/R);
          v.x*=.68;w.multiplyScalar(.65);
        }else{
          p.z=Math.sign(z0||-v.z)*R;v.z*=-.085;v.x*=.27;v.y*=.17;w.multiplyScalar(.1);
        }
        if(ev)ev(tape?'tape':'net',p);
      }
    }
    if(p.y<R && v.y<0){
      const fall=-v.y;
      p.y=R;
      // Calibrated to the ITF drop test: 2.54 m onto a hard court rebounds 1.35 to 1.47 m.
      const restitution=clamp(.826-.007*fall,.60,.81);
      const j=M*fall*(1+restitution);
      v.y=fall*restitution;
      friction(v,w,groundArm,up,zero,.61*j,0,1.03);
      if(fall>.4 && ev)ev('bounce',p,fall);
      if(fall<.14){v.y=0;v.multiplyScalar(Math.exp(-2.3*dt));w.multiplyScalar(Math.exp(-2.3*dt));}
    }
  }
  return {rim,frame,mixFrame,localPoint,separation,sweep,impact,stepBall,netH};
};
