#!/usr/bin/env bash
# Disposable emulator only. The production app stays unmodified. Two temporary
# packages exercise WebView recording, IndexedDB, the mail intent and URI grants.
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ "${1:-}" != "build-only" ]]; then
  [[ "${GITHUB_ACTIONS:-}" == true && "${ANDROID_SERIAL:-}" == emulator-* ]]
  [[ "$(adb shell getprop ro.kernel.qemu | tr -d '\r')" == 1 || "$(adb shell getprop ro.boot.qemu | tr -d '\r')" == 1 ]]
fi
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
sdk="${ANDROID_HOME:?}"
tools="${TOOLS:-$(find "$sdk/build-tools" -name aapt2 -type f | sort -V | tail -1 | xargs dirname)}"
platform="$sdk/platforms/android-35/android.jar"
mkdir -p "$scratch/probe/assets" "$scratch/inbox/assets"
"$tools/aapt2" compile --dir android/res -o "$scratch/res.zip"
sed 's/com.rafiamar.hometennis.motion/com.rafiamar.hometennis.probe/g' android/AndroidManifest.xml > "$scratch/probe/AndroidManifest.xml"
cat > "$scratch/inbox/AndroidManifest.xml" <<'XML'
<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="com.rafiamar.hometennis.inbox">
  <uses-sdk android:minSdkVersion="26" android:targetSdkVersion="35"/>
  <application android:label="Test inbox">
    <activity android:name=".AttemptInbox" android:exported="true">
      <intent-filter>
        <action android:name="android.intent.action.SENDTO"/>
        <category android:name="android.intent.category.DEFAULT"/>
        <data android:scheme="mailto"/>
      </intent-filter>
      <intent-filter>
        <action android:name="android.intent.action.SEND_MULTIPLE"/>
        <category android:name="android.intent.category.DEFAULT"/>
        <data android:mimeType="*/*"/>
      </intent-filter>
    </activity>
  </application>
</manifest>
XML
target="$scratch/probe/assets"
cp src/attempts.mjs "$target/attempts.js"
echo player@example.invalid > "$target/recipient.txt"
# Reuse the actual controls. Request the fake camera independently of the pose
# model because the emulator's test pattern contains no tennis player.
sed -e '/^<script/d' -e '/^<\/body>/d' index.html > "$target/index.html"
cat >> "$target/index.html" <<'HTML'
<script type="module">
import {Attempts,archiveUI} from './attempts.js';
const wait=t=>new Promise(r=>setTimeout(r,t));
try{
  const log=new Attempts();
  archiveUI(log,()=>{});
  // The installed release already exercised the emulator camera. Keep this
  // second test independent of that driver and supply a moving test pattern.
  const view=document.createElement('canvas');
  view.width=240;view.height=160;
  const pen=view.getContext('2d');
  let n=0;
  const draw=()=>{
    pen.fillStyle='#316550';pen.fillRect(0,0,240,160);
    pen.fillStyle='#fffc80';pen.fillRect(n++*8%230,75,10,10);
  };
  draw();
  const stream=view.captureStream(10),anim=setInterval(draw,100);
  console.log('TennisQA starting video');
  log.enable(true);
  log.begin({},stream);
  log.sample(performance.now(),{visible:false},null);
  await wait(2200);
  await log.end('lost');
  clearInterval(anim);
  for(const track of stream.getTracks())track.stop();
  const [row]=await log.list();
  if(!row?.bytes)throw Error('Missing emulated video.');
  console.log('TennisQA saved video '+row.bytes);
  document.getElementById('archive').click();
  for(let i=0;!document.getElementById('attemptList').children.length&&i<80;i++)await wait(80);
  document.getElementById('sendAttempts').click();
  await wait(2500);
  console.log('TennisQA '+document.getElementById('mailStatus').textContent);
}catch(e){console.error('TennisQA FAIL '+e.message);}
</script></body></html>
HTML
build(){
  local name="$1" dir="$scratch/$1"
  shift
  mkdir -p "$dir/classes" "$dir/dex"
  "$tools/aapt2" link -o "$dir/app.apk" -I "$platform" --manifest "$dir/AndroidManifest.xml" -A "$dir/assets" "$scratch/res.zip"
  if [[ -f "$sdk/ecj-3.36.0.jar" ]]; then
    java -jar "$sdk/ecj-3.36.0.jar" -source 1.8 -target 1.8 -proc:none -bootclasspath "$platform" -d "$dir/classes" "$@"
  else
    javac -source 8 -target 8 -bootclasspath "$platform" -d "$dir/classes" "$@"
  fi
  "$tools/d8" --lib "$platform" --min-api 26 --output "$dir/dex" $(find "$dir/classes" -name '*.class')
  (cd "$dir/dex" && zip -q "$dir/app.apk" classes.dex)
  "$tools/zipalign" -f 4 "$dir/app.apk" "$dir/ready.apk"
  keytool -genkeypair -alias fixture -dname "CN=Test $name" -keystore "$dir/test.p12" -storepass disposable -keyalg RSA -validity 1
  "$tools/apksigner" sign --ks "$dir/test.p12" --ks-pass pass:disposable "$dir/ready.apk"
  "$tools/apksigner" verify "$dir/ready.apk"
}
build inbox qa/AttemptInbox.java
build probe android/*.java
if [[ "${1:-}" == build-only ]]; then exit 0; fi
adb shell am force-stop com.rafiamar.hometennis.motion
adb install "$scratch/inbox/ready.apk"
adb install -g "$scratch/probe/ready.apk"
adb logcat -v brief -s TennisQA:I chromium:I AndroidRuntime:E > "$scratch/logs" &
reader=$!
trap 'kill "$reader" 2>/dev/null || true; rm -rf "$scratch"' EXIT
adb shell am start -W -n com.rafiamar.hometennis.probe/com.rafiamar.hometennis.MainActivity
for i in {1..30}; do
  sleep 2
  logs=$(grep TennisQA "$scratch/logs" || true)
  if [[ "$logs" == *"PASS video"* ]]; then echo "$logs"; exit 0; fi
  if [[ "$logs" == *"FAIL"* ]] || ! kill -0 "$reader" 2>/dev/null; then break; fi
done
tail -40 "$scratch/logs"
timeout 6 adb shell dumpsys window | grep mCurrentFocus || true
timeout 6 adb logcat -b crash -d | tail -20
exit 1
