# check_apk.py
from playwright.sync_api import sync_playwright
from pathlib import Path
import os,sys,zipfile,re,mimetypes,json
pack=zipfile.ZipFile('HomeTennis.apk')
base='https://appassets.androidplatform.net/'
args=['--no-sandbox','--enable-unsafe-swiftshader','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--autoplay-policy=no-user-gesture-required']
def respond(route):
 url=route.request.url
 if url.startswith('blob:') or url.startswith('data:'):return route.continue_()
 if not url.startswith(base):print('Unexpected',url[:90]);return route.abort()
 path=url[len(base):].split('?')[0]
 try:data=pack.read('assets/'+path)
 except KeyError:print('ABSENT',path);return route.abort()
 mime=mimetypes.guess_type(path)[0] or 'application/octet-stream'
 route.fulfill(body=data,content_type=mime)
errors=[]
def check(p,mode):
 p.set_default_timeout(30000)
 p.on('pageerror',lambda e:(errors.append(e),print('ERROR',e,e.stack[:540],flush=True)))
 p.on('console',lambda m:print('log',m.text[:180]) if m.type=='error' or 'fail' in m.text else None)
 p.route('**/*',respond)
 p.add_init_script("""const ra=requestAnimationFrame;window.requestAnimationFrame=cb=>{if(!window.testFrame||cb===window.testFrame){window.testFrame=cb;return 1001;}return ra(cb)};""")
 if mode=='cpu':p.add_init_script("""const gc=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(type,...a){return type==='webgl2'?null:gc.call(this,type,...a)};""")
 p.goto(base+'index.html')
 p.wait_for_function('window.__tennis?.realBodies.length===2',polling=100,timeout=23000)
 p.wait_for_timeout(220)
 p.evaluate('testFrame(performance.now())')
 p.screenshot(path=mode+'home.png')
 print(mode,p.evaluate('[__tennis.use3D,__tennis.realBodies.length,document.body.innerText.slice(0,130)]'))
 p.evaluate('document.getElementById("demo").click(); __tennis.audioInit()')
 p.wait_for_function('Object.values(__tennis.sounds).flat().length===10',polling=100,timeout=10000)
 print('WAV',p.evaluate('Object.values(__tennis.sounds).map(s=>s.map(a=>[a.sampleRate,a.length]))'))
 p.evaluate("""()=>{const {game,oppHit,THREE,stepBall,ball,onBallEvent,predictMeet}=__tennis;game.phase='live';oppHit(new THREE.Vector3(-.65,1,-11.7),true);
 for(let i=0;i<258;i++){stepBall(ball,1/240,onBallEvent);game.time+=1/240;}
 testFrame(performance.now());}""")
 print('guide',p.evaluate('[__tennis.predictMeet()?.time,document.querySelector("#cue").innerText,__tennis.ball.p,document.querySelector("#strike").hidden]'))
 p.screenshot(path=mode+'play.png')
 for hand in ['R','L']:
  sample=p.evaluate("""hand=>{const t=__tennis,{game,me,profile,remote,wp,input,realBodies,physics,THREE}=t;
    t.play('training');game.view='tp';game.demo=false;remote.connected=true;t.resetTracking();game.cameraExpected=true;const m=hand==='R'?1:-1;
    const body=Array.from({length:33},()=>[0,0,0]);
    for(const i of [0,1]){const side=i===0?-1:1;
     body[11+i]=[side*.2,.48,-.09];body[13+i]=[side*.38,.22,-.05];body[15+i]=[side*.46,.08,-.26];
     body[25+i]=[side*.22,-.42,-.18];body[27+i]=[side*.31,-.87,0];}
    const now=performance.now();
    let frame={visible:true,hand,hipX:.47,torso:.2,dt:.033,wr:[m*.46,.08,-.26],normal:[0,0,-1],shaft:[m,.49,0],src:'hand',body,L2:body.map(([x,y,z])=>[.47-x*.24,.54-y*.44])};
    for(let i=0;i<27;i++)t.processMeasure({...frame,seq:i},now-(26-i)*33);
    t.drawCam(frame,false);camwrap.hidden=false;testFrame(now);
    const rb=realBodies.find(q=>q.h===me);
    const p=wp(rb.racket,0,-physics.rim.offset,0);
    return [me.holding,profile.ready,p.x,p.distanceTo(profile.last.f.center),wp(rb.racket).distanceTo(wp(rb.bones[hand==='R'?'RightHand':'LeftHand'])),getComputedStyle(camwrap).display];
  }""",hand)
  print('pose',sample)
  assert sample[0]==hand and sample[1] and sample[2]*(1 if hand=='R' else -1)>.2
  assert sample[3]<.002 and sample[4]<.04 and sample[5]!='none',sample
  p.screenshot(path=mode+hand+'.png')
 p.evaluate("""()=>{const t=__tennis;t.remote.connected=false;t.tracker.visible=false;camwrap.hidden=true;t.play('training');t.game.timer=100;t.input.pz=17;testFrame(performance.now()+90);testFrame(performance.now()+190)}""")
 print('retreat',p.evaluate('[__tennis.camera.position.z,__tennis.me.root.position.z]'))
 p.screenshot(path=mode+'back.png')
 if mode=='cpu':
  print('replay',p.evaluate('async()=>{__tennis.resetTracking();'+Path('qa/replay.js').read_text()+';return replay()}'))
  print('motion',p.evaluate('async()=>{__tennis.resetTracking();'+Path('qa/motion-replay.js').read_text()+';return motionReplay()}'))
  print('gestures',p.evaluate('async()=>{__tennis.resetTracking();'+Path('qa/gesture-replay.js').read_text()+';return gestureReplay()}'))
 if mode=='gpu':
  p.evaluate('quick.click()')
  p.wait_for_function('!__tennis.tracker.busy&&__tennis.tracker.handLm',polling=300,timeout=32000)
  for i in range(3):p.evaluate('testFrame(performance.now())');p.wait_for_timeout(150)
  print('camera',p.evaluate('[__tennis.cam.describe(),__tennis.tracker.seq,__tennis.tracker.on,camwrap.hidden,getComputedStyle(camwrap).display]'))
  assert p.evaluate("__tennis.tracker.on && !camwrap.hidden && __tennis.game.view==='fp' && __tennis.game.warmup.active")
  p.screenshot(path='apkcamera.png')
 print('errors',errors)
 assert not errors
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.environ['CHROMIUM'],args=args)
 for mode in sys.argv[1:] or ['cpu','gpu']:
  p=b.new_page(viewport={'width':960,'height':540},user_agent='Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.2 Mobile Safari/537.36')
  check(p,mode);p.close()
 b.close()
