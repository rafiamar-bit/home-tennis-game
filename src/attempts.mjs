// attempts.mjs
// Device-only journal. One opt-in camera recording per incoming ball.
// No microphone, no server, no permanent file permission for a recipient.
const round=n=>Number.isFinite(n)?Math.round(n*1000)/1000:null;
const xyz=v=>v?[round(v.x),round(v.y),round(v.z)]:null;
const rid=()=>Array.from(crypto.getRandomValues(new Uint8Array(12)),x=>x.toString(16).padStart(2,'0')).join('');
const id=k=>document.getElementById(k);
const MB=1024*1024;
const format=ms=>new Date(ms).toLocaleString('he-IL',{day:'numeric',month:'numeric',hour:'2-digit',minute:'2-digit'});
const reasons={ready:'עמידת מוצא',back:'בקהנד',fore:'פורהנד',partial:'לימוד חלקי',hit:'מגע',assist:'מגע בסיוע',lost:'המעקב נקטע',idle:'לא זוהתה תנופה',timing:'פער בתזמון',
  outside:'מחוץ לטווח המחבט',paused:'הופסק',tracking:'חסרות דגימות',miss:'ללא מגע'};
const label=m=>reasons[m.reason]||reasons.miss;

function openStore(){
  return new Promise((resolve,reject)=>{
    const r=indexedDB.open('HomeTennisAttempts',1);
    r.onupgradeneeded=()=>{r.result.createObjectStore('index');r.result.createObjectStore('clips');};
    r.onsuccess=()=>resolve(r.result);
    r.onerror=()=>reject(r.error);
  });
}
let store;
async function transact(mode,fn){
  const db=await (store??=openStore());
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(['index','clips'],mode),r=fn(tx.objectStore('index'),tx.objectStore('clips'));
    tx.oncomplete=()=>resolve(r?.result);
    tx.onabort=()=>reject(tx.error);
  });
}
export function batches(rows){
  const groups=[];let group=[],weight=0;
  for(const row of rows){
    if(group.length&&(weight+row.size>14*MB||group.length===16)){groups.push(group);group=[];weight=0;}
    group.push(row);weight+=row.size;
  }
  if(group.length)groups.push(group);
  return groups;
}
export function reasonFor(m){
  if(m.shot)return m.shot.method==='assist'?'assist':'hit';
  if(m.ended==='paused'||m.ended==='lost')return m.ended;
  if(m.invalid>m.poses.length*.35||!m.poses.length||m.uncertain)return 'tracking';
  if(!m.swing&&m.peak<.75)return 'idle';
  if(Math.abs(m.swing?.offset)>200)return 'timing';
  if(m.closest&&Math.hypot(...m.closest.slice(0,2))>.18)return 'outside';
  return 'miss';
}
export class Attempts {
  constructor(){
    this.active=null;this.enabled=false;this.writes=new Set();this.unsaved=new Map();this.number=0;
    this.nextSession();
  }
  nextSession(){this.session=rid();this.number=0;this.status();}
  enable(on){
    if(!on)this.end('paused');
    this.enabled=on;
    id('recordSwitch').textContent=on?'עצירת הקלטה':'הפעלת הקלטה';
    id('recordSwitch').setAttribute('aria-pressed',String(on));this.status();
  }
  status(){
    const lamp=id('recLamp');
    lamp.hidden=!this.enabled&&!this.unsaved.size;
    lamp.textContent=this.unsaved.size?'אחסון לא זמין · לשלוח לפני סגירה':
      this.active?(this.active.mr?'● מקליט · ':'● נתונים בלבד · ')+this.number:'ניסיונות ומייל';
  }
  begin(meta,stream){
    if(!this.enabled)return;
    this.end('next');
    const rec={t:performance.now(),chunks:[],lastBall:-Infinity,
      info:{schema:1,id:rid(),session:this.session,number:++this.number,started:Date.now(),...meta,
        poses:[],flight:[],events:[],invalid:0,peak:0}};
    this.active=rec;
    const track=stream?.getVideoTracks?.()[0];
    if(track&&track.readyState==='live'&&window.MediaRecorder){
      try{
        const mime=['video/webm;codecs=vp8','video/webm','video/mp4'].find(t=>MediaRecorder.isTypeSupported(t));
        const mr=new MediaRecorder(new MediaStream([track]),{...(mime?{mimeType:mime}:{}),videoBitsPerSecond:1150000});
        rec.video=new Promise(resolve=>{
          mr.ondataavailable=e=>{if(e.data.size)rec.chunks.push(e.data);};
          mr.onstop=()=>resolve(rec.chunks.length?new Blob(rec.chunks,{type:mr.mimeType.split(';')[0]||'video/webm'}):null);
          mr.onerror=()=>{rec.info.videoError=true;resolve(null);};
        });
        mr.start(500);rec.mr=mr;
        rec.info.videoStartMs=Math.round(performance.now()-rec.t);
      }catch{rec.video=null;rec.info.videoError=true;}
    }
    rec.limit=setTimeout(()=>{if(this.active===rec)this.end('timeout');},meta.mode==='slow'?35000:12000);
    this.status();
  }
  sample(now,m,cur,stamp){
    const rec=this.active;
    if(!rec||rec.info.poses.length>=(rec.info.mode==='slow'?2100:600))return;
    const d=rec.info;
    if(!m?.visible||!cur)d.invalid++;
    const row={ms:Math.round(now-rec.t),stamp:round(stamp-rec.t),age:round(m?.age),hand:m?.hand,
      src:m?.src,visibility:round(m?.confidence?.[m?.hand==='R'?16:15]),valid:!!cur};
    if(Array.isArray(m?.wr))row.measuredWrist=m.wr.slice(0,3).map(round);
    if(cur){
      row.wrist=xyz(cur.wr);row.head=xyz(cur.f.center);row.normal=xyz(cur.f.n);row.axis=xyz(cur.f.axis);
      if(d.mode==='slow'){
        row.body=cur.joints?.map(xyz);
        row.racketCandidate=m.rim?{...m.rim}:null;
        row.confidence=m.confidence?.slice();
      }
      row.velocity=xyz(cur.velocity);row.rim=round(m.rim?.score);
      d.peak=Math.max(d.peak,round(cur.velocity.length()));
      if(m.L2?.length===33)row.landmarks=[11,12,13,14,15,16,23,24,25,26,27,28].map(i=>m.L2[i]?.slice(0,2));
    }
    d.poses.push(row);
  }
  ball(t,p,v){
    const r=this.active;
    if(!r||t-r.lastBall<31||r.info.flight.length>380)return;
    r.lastBall=t;r.info.flight.push([Math.round(t-r.t),...xyz(p),...xyz(v)]);
  }
  event(kind,p){
    const r=this.active;
    if(r)r.info.events.push({kind,ms:Math.round(performance.now()-r.t),point:xyz(p)});
  }
  end(ended,r={},clock={}){
    const rec=this.active;
    if(!rec)return;
    this.active=null;clearTimeout(rec.limit);
    const d=rec.info,s=r.shot,w=r.stroke;
    d.duration=Math.round(performance.now()-rec.t);d.ended=ended;
    d.uncertain=!!r.uncertain;d.closest=xyz(r.nearest?.delta);d.estimateMs=round(clock.screen);
    d.cameraMs=round(clock.camera);d.networkMs=round(clock.network);
    if(w?.lastSwing)d.swing={speed:round(w.lastSwing.speed),center:xyz(w.lastSwing.center),
      offset:w.meet?round(w.lastSwing.t-w.meet.t):null};
    if(s)d.shot={ms:round(s.time-rec.t),method:s.method,zone:s.zone,tilt:round(s.tiltDeg),kmh:round(s.ballKmh),
      result:s.result,source:s.source,timingMs:round(s.timingMs),swingOffset:round(s.swingOffset)};
    d.reason=d.mode==='slow'?(ended==='learned'?d.drill:'partial'):reasonFor(d);
    if(rec.mr?.state==='recording')try{rec.mr.stop();}catch{rec.video=null;d.videoError=true;}
    const save=(async()=>{
      // A disconnected camera may never deliver the recorder's final event.
      let timer;
      const blob=rec.video?await Promise.race([rec.video,new Promise(resolve=>{
        timer=setTimeout(()=>{d.videoError=true;resolve(null);},5000);
      })]):null;
      clearTimeout(timer);
      d.bytes=blob?.size||0;d.mime=blob?.type||'';
      const row={id:d.id,session:d.session,number:d.number,started:d.started,duration:d.duration,
        reason:d.reason,bytes:d.bytes,size:d.bytes+JSON.stringify(d).length+512};
      try{
        await transact('readwrite',(a,b)=>{a.put(row,d.id);b.put({d,blob},d.id);});
      }catch{
        this.unsaved.set(d.id,{row,d,blob});
        // Avoid losing the only copy of this attempt when storage is full.
        this.enable(false);
      }
      return !!d.bytes;
    })();
    this.writes.add(save);this.status();
    save.finally(()=>{this.writes.delete(save);this.status();});
    return save;
  }
  async list(){
    await Promise.all(this.writes);
    let list=[];
    try{list=await transact('readonly',index=>index.getAll());}catch{if(!this.unsaved.size)throw Error('storage');}
    return list.concat([...this.unsaved.values()].map(a=>a.row)).sort((a,b)=>a.started-b.started);
  }
  async get(key){return this.unsaved.get(key)??await transact('readonly',(_,clips)=>clips.get(key));}
  async remove(key){
    if(!this.unsaved.delete(key))await transact('readwrite',(a,b)=>{a.delete(key);b.delete(key);});
    this.status();
  }
}

export async function attachments(log,rows){
  const info=[],files=[];
  for(const row of rows){
    const {d,blob}=await log.get(row.id);
    const filename=blob?'swing-'+String(d.number).padStart(3,'0')+(d.mime==='video/mp4'?'.mp4':'.webm'):null;
    info.push({...d,filename});
    if(blob)files.push(new File([blob],filename,{type:d.mime}));
  }
  const report={version:'2.8.3',units:'m, ms, m/s',flightColumns:['ms','x','y','z','vx','vy','vz'],
    landmarks:[11,12,13,14,15,16,23,24,25,26,27,28],attempts:info};
  files.push(new File([JSON.stringify(report)],'tennis-report.json',{type:'application/json'}));
  const summary=info.map(d=>d.number+'. '+label(d)+' · '+d.poses.length+' דגימות · '+d.invalid+' חסרות'+
    (d.shot?' · '+Math.round(d.shot.kmh)+' קמ״ש':'')+(d.bytes?'':' · נתונים בלבד')).join('\n');
  return {files,summary};
}
async function androidMail(bridge,recipient,title,body,files){
  if(!bridge.begin(recipient,title,body))throw Error('mail');
  for(const file of files){
    if(!bridge.file(file.name))throw Error('file');
    for(let n=0;n<file.size;n+=131072){
      const block=new Uint8Array(await file.slice(n,n+131072).arrayBuffer());
      let chars='';
      for(let k=0;k<block.length;k+=4096)chars+=String.fromCharCode(...block.subarray(k,k+4096));
      if(!bridge.append(btoa(chars)))throw Error('write');
    }
  }
  if(!bridge.compose())throw Error('mail');
}
export function archiveUI(log,pause){
  const panel=id('history'),player=id('clip'),note=id('mailStatus'),list=id('attemptList'),picker=id('sessions');
  let all=[],selected=[],groups=[],part=0,url='',generation=0;
  const email=id('recipient'),bridge=window.TennisMail;
  try{email.value=localStorage.getItem('tennisRecipient')||bridge?.defaultRecipient()||'';}catch{}
  function clearDownloads(){
    const box=id('downloads');
    for(const a of box.children)URL.revokeObjectURL(a.href);
    box.replaceChildren();
  }
  function release(){
    generation++;player.pause();player.removeAttribute('src');player.load();player.hidden=true;
    if(url)URL.revokeObjectURL(url);url='';
  }
  function group(){
    const rows=groups[part]||[];
    id('mailPart').textContent=groups.length>1?'חלק '+(part+1)+' מתוך '+groups.length:'';
    id('nextPart').hidden=groups.length<=1;
    id('sendAttempts').textContent=bridge?'הכנת מייל · '+rows.length+' ניסיונות':'שיתוף · '+rows.length+' ניסיונות';
    id('sendAttempts').disabled=!rows.length;
  }
  function showList(){
    release();clearDownloads();note.textContent='';id('clipInfo').textContent='';
    selected=all.filter(r=>r.session===picker.value);
    list.replaceChildren();groups=batches(selected);part=0;group();
    for(const row of selected){
      const btn=document.createElement('button');
      btn.textContent='#'+row.number+' · '+label(row)+' · '+(row.bytes?(row.duration/1000).toFixed(1)+' שנ׳':'נתונים בלבד');
      btn.onclick=async()=>{
        release();const generationAtClick=generation;
        const {d,blob}=await log.get(row.id);
        if(generationAtClick!==generation)return;
        if(blob){url=URL.createObjectURL(blob);player.src=url;player.hidden=false;}
        id('clipInfo').textContent='ניסיון '+row.number+' · '+d.poses.length+' דגימות · '+d.invalid+' חסרות'+
          (d.cameraMs!=null?' · השהיית מצלמה משוערת '+Math.round(d.cameraMs)+' אלפיות שנייה':'');
      };
      list.append(btn);
    }
    if(selected.length)list.firstElementChild.click();
    else note.textContent='אחרי הכדור הראשון יופיעו כאן הניסיונות שלך.';
  }
  async function refresh(){
    note.textContent='מכין את הניסיונות…';
    try{all=await log.list();}catch{note.textContent='האחסון במכשיר אינו זמין';return;}
    picker.replaceChildren();
    for(const session of new Set(all.map(r=>r.session).reverse())){
      const rows=all.filter(r=>r.session===session);
      picker.add(new Option(format(rows[0].started)+' · '+rows.length+' ניסיונות',session));
    }
    showList();
  }
  id('recLamp').onclick=id('archive').onclick=()=>{pause();panel.hidden=false;refresh();};
  picker.onchange=showList;
  id('closeHistory').onclick=()=>{release();clearDownloads();panel.hidden=true;};
  id('nextPart').onclick=()=>{clearDownloads();note.textContent='';part=(part+1)%groups.length;group();};
  id('eraseAttempts').onclick=async()=>{
    if(!selected.length||!confirm('למחוק מהמכשיר את כל הניסיונות באימון הזה?'))return;
    release();for(const r of selected)await log.remove(r.id);
    await refresh();
  };
  id('sendAttempts').onclick=async()=>{
    const to=email.value.trim();
    if(bridge&&(!to||!email.validity.valid)){email.focus();note.textContent='יש להזין כתובת מייל פעם אחת';return;}
    if(to&&email.validity.valid)try{localStorage.setItem('tennisRecipient',to);}catch{}
    const rows=groups[part],title='Home Tennis · '+format(rows[0].started)+(groups.length>1?' ('+(part+1)+'/'+groups.length+')':'');
    clearDownloads();
    for(const el of [picker,id('sendAttempts'),id('nextPart'),id('eraseAttempts'),id('closeHistory')])el.disabled=true;
    note.textContent='מכין את הסרטונים ואת דוח התנועה…';
    try{
      const {files,summary}=await attachments(log,rows);
      if(bridge){
        await androidMail(bridge,to,title,summary,files);
        note.textContent='יש לאשר שליחה באפליקציית המייל. הניסיונות נשארים במכשיר.';
      }else if(navigator.canShare?.({files})){
        await navigator.share({title,text:summary,files});
        note.textContent='הקבצים הועברו לשיתוף במכשיר.';
      }else{
        const box=id('downloads');
        for(const file of files){
          const a=document.createElement('a');a.href=URL.createObjectURL(file);a.download=file.name;
          a.textContent=file.name;box.append(a);
        }
        note.textContent='בדפדפן זה ניתן להוריד את הקבצים ולצרף אותם למייל.';
      }
    }catch(e){note.textContent=e.name==='AbortError'?'השיתוף בוטל':'לא ניתן לפתוח שיתוף. הניסיונות נשמרו במכשיר.';}
    finally{for(const el of [picker,id('sendAttempts'),id('nextPart'),id('eraseAttempts'),id('closeHistory')])el.disabled=false;}
  };
  id('recipientBox').hidden=!bridge;
}
