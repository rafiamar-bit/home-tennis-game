# pack_clips.py
# Builds models/athlete_clips.js from Microsoft Rocketbox animations (MIT).
# 1. Download the .max.fbx files named in CLIPS from github.com/microsoft/Microsoft-Rocketbox (Assets/Animations/...).
# 2. Convert each with FBX2glTF: FBX2glTF -b -i m_run_neutral_01.max.fbx -o <glb dir>/m_run_neutral_01
# 3. python3 src/pack_clips.py <glb dir>/ models/athlete_clips.js
import json,struct,sys,base64,math
G=sys.argv[1]
BONES=['Bip01','Bip01 Pelvis','Bip01 Spine','Bip01 Spine1','Bip01 Spine2','Bip01 Neck','Bip01 Head',
 'Bip01 L Clavicle','Bip01 L UpperArm','Bip01 L Forearm','Bip01 L Hand',
 'Bip01 R Clavicle','Bip01 R UpperArm','Bip01 R Forearm','Bip01 R Hand',
 'Bip01 L Thigh','Bip01 L Calf','Bip01 L Foot','Bip01 L Toe0','Bip01 R Thigh','Bip01 R Calf','Bip01 R Foot','Bip01 R Toe0']
# name, file, start s, end s, kind: cycle (in place loop), loop (crossfaded loop), once
CLIPS=[('idle','m_idle_neutral_01',0,None,'loop'),('walk','m_walk_neutral_01',0,None,'cycle'),
 ('run','m_run_neutral_01',0,None,'cycle'),('sprint','m_run_fast_01',0,None,'cycle'),
 ('win','m_cheer_05',.7,3.9,'once'),('win2','m_cheer_03',.5,3.3,'once'),('lose','m_gestic_listen_angry_01',1.2,5.0,'once'),
 ('sit','m_sit_chair_idle_neutral_01',0,14,'loop'),('crouch','m_crouch_idle',0,None,'loop')]
def load(p):
    b=open(p,'rb').read();n=struct.unpack_from('<I',b,12)[0]
    return json.loads(b[20:20+n]),b[20+n+8:]
def acc(j,b,i):
    a=j['accessors'][i];bv=j['bufferViews'][a['bufferView']];k={'SCALAR':1,'VEC3':3,'VEC4':4}[a['type']]
    o=bv.get('byteOffset',0)+a.get('byteOffset',0);return [list(struct.unpack_from('<%df'%k,b,o+i*4*k)) for i in range(a['count'])]
def nlerp(a,b,u):
    if sum(x*y for x,y in zip(a,b))<0:b=[-x for x in b]
    q=[x+(y-x)*u for x,y in zip(a,b)];n=math.sqrt(sum(x*x for x in q));return [x/n for x in q]
def lerp(a,b,u):return [x+(y-x)*u for x,y in zip(a,b)]
def sample(times,vals,t,f):
    if t<=times[0]:return vals[0]
    if t>=times[-1]:return vals[-1]
    lo,hi=0,len(times)-1
    while hi-lo>1:
        m=(lo+hi)//2
        if times[m]<=t:lo=m
        else:hi=m
    u=(t-times[lo])/(times[hi]-times[lo]);return f(vals[lo],vals[hi],u)
FPS=24
meta={};blob=bytearray()
for name,file,t0,t1,kind in CLIPS:
    j,b=load(G+file+'.glb');an=j['animations'][0]
    idx={n['name']:i for i,n in enumerate(j['nodes'])}
    ch={}
    for c in an['channels']:
        s=an['samplers'][c['sampler']]
        ch[(j['nodes'][c['target']['node']]['name'],c['target']['path'])]=([x[0] for x in acc(j,b,s['input'])],acc(j,b,s['output']))
    dur=ch[('Bip01','rotation')][0][-1]
    end=dur if t1 is None else min(t1,dur)
    n=int(round((end-t0)*FPS))+1
    if kind=='cycle':n-=1  # last sample repeats the first
    times=[t0+i/FPS for i in range(n)]
    tr=ch[('Bip01','translation')]
    speed=0
    if kind=='cycle':
        speed=(tr[1][-1][2]-tr[1][0][2])/tr[0][-1]
    frames=[]
    for t in times:
        fr=[]
        for bn in BONES:
            if (bn,'rotation') in ch:q=sample(*ch[(bn,'rotation')],t,nlerp)
            else:q=j['nodes'][idx[bn]].get('rotation',[0,0,0,1])
            fr.append(q)
        p=sample(*tr,t,lerp)
        if kind=='cycle':p=[p[0],p[1],p[2]-speed*(t-t0)]
        frames.append((fr,p))
    if kind=='loop':  # crossfade the last half second into the start so the loop has no pop
        k=min(12,n//4)
        for i in range(k):
            u=(i+1)/(k+1);a=frames[n-k+i]
            w=u*u*(3-2*u)
            frames[n-k+i]=([nlerp(qa,qb,w) for qa,qb in zip(a[0],frames[0][0])],lerp(a[1],frames[0][1],w))
    # sign continuity, then int16
    prev=None
    off=len(blob)
    for fr,p in frames:
        if prev:
            fr=[q if sum(x*y for x,y in zip(q,pq))>=0 else [-x for x in q] for q,pq in zip(fr,prev)]
        prev=fr
        for q in fr:blob+=struct.pack('<4h',*[max(-32767,min(32767,round(x*32767))) for x in q])
        blob+=struct.pack('<3h',*[max(-32767,min(32767,round(x*8192))) for x in p])
    meta[name]={'n':n,'off':off,'loop':kind!='once','speed':round(speed,4),'src':file}
    print(name,n,'frames',round(n/FPS,2),'s speed',round(speed,3))
data=base64.b64encode(bytes(blob)).decode()
out='// athlete_clips.js\n// Motion capture for the athlete (Biped skeleton): Microsoft Rocketbox animation library, MIT License,\n// https://github.com/microsoft/Microsoft-Rocketbox. Body tracks only (no face or finger bones), 24 fps,\n// quaternions as int16. Built by src/pack_clips.py; each clip names its source file (src).\n'
out+='window.ATHLETE_CLIPS='+json.dumps({'fps':FPS,'bones':BONES,'qscale':32767,'pscale':8192,'clips':meta},separators=(',',':'))[:-1]+',"data":"'+data+'"};\n'
open(sys.argv[2],'w').write(out)
print('bytes',len(out))
