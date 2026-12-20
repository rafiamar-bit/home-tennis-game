#!/usr/bin/env bash
# makeapk.sh
set -eu
cd "$(dirname "$0")"
SDK="${SDK:-${ANDROID_HOME:-$PWD/sdk}}"
TOOLS="${TOOLS:-$SDK/build-tools/35.0.0}"
PLATFORM="${PLATFORM:-$SDK/platforms/android-35/android.jar}"
A="$PWD/android"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
mkdir -p "$OUT/classes" "$OUT/dex"
# Only ship the explicit list of runtime assets, never the Git directory or keys.
mkdir -p "$OUT/assets" build
while IFS= read -r asset; do
  mkdir -p "$OUT/assets/$(dirname "$asset")"
  cp "$asset" "$OUT/assets/$asset"
done < "$A/assets.txt"
# An optional private build may prefill the recipient. Never package this in a public release.
if [ -n "${TENNIS_RECIPIENT_FILE:-}" ]; then
  cp "$TENNIS_RECIPIENT_FILE" "$OUT/assets/recipient.txt"
fi
"$TOOLS/aapt2" compile --dir "$A/res" -o "$OUT/res.zip"
"$TOOLS/aapt2" link -o "$OUT/app.apk" -I "$PLATFORM" --manifest "$A/AndroidManifest.xml" -A "$OUT/assets" "$OUT/res.zip"
if [ -e "$SDK/ecj-3.36.0.jar" ]; then
 java -jar "$SDK/ecj-3.36.0.jar" -nowarn -source 1.8 -target 1.8 -proc:none -bootclasspath "$PLATFORM" -d "$OUT/classes" "$A/MainActivity.java" "$A/AttemptFiles.java" "$A/AttemptMail.java"
else
 javac -source 8 -target 8 -bootclasspath "$PLATFORM" -d "$OUT/classes" "$A/MainActivity.java" "$A/AttemptFiles.java" "$A/AttemptMail.java"
fi
"$TOOLS/d8" --lib "$PLATFORM" --min-api 26 --output "$OUT/dex" "$OUT"/classes/com/rafiamar/hometennis/*.class
python3 - "$OUT" <<'PY'
import zipfile,sys,pathlib
p=pathlib.Path(sys.argv[1])
with zipfile.ZipFile(p/'app.apk','a',compression=zipfile.ZIP_DEFLATED) as z:
 z.write(p/'dex/classes.dex','classes.dex')
 for i in ['index.html','game.js','tracking.js','camera.js','physics.js','vendor/vision.js','vendor/vision_wasm_internal.wasm','models/athlete_model.js','models/athlete_clips.js','arena.webp','audio/drive0.wav']:
  assert 'assets/'+i in z.namelist(),i
PY
"$TOOLS/zipalign" -P 16 -f 4 "$OUT/app.apk" "$OUT/aligned.apk"
umask 077
KEYDIR="${KEYDIR:-$PWD/.signing}"
mkdir -p "$KEYDIR"
if [ ! -e "$KEYDIR/keypass" ]; then python3 -c "import secrets;print(secrets.token_hex(24))" > "$KEYDIR/keypass"; fi
export TENNIS_STORE_PASS="$(cat "$KEYDIR/keypass")"
if [ ! -e "$KEYDIR/app.p12" ]; then
 keytool -genkeypair -alias hometennis -dname 'CN=Home Tennis' -keystore "$KEYDIR/app.p12" -storepass:env TENNIS_STORE_PASS -keypass:env TENNIS_STORE_PASS -keyalg RSA -keysize 3072 -validity 10000
fi
"$TOOLS/apksigner" sign --ks "$KEYDIR/app.p12" --ks-pass env:TENNIS_STORE_PASS --out build/HomeTennis.apk "$OUT/aligned.apk"
"$TOOLS/apksigner" verify --verbose build/HomeTennis.apk
"$TOOLS/zipalign" -c -P 16 4 build/HomeTennis.apk
"$TOOLS/aapt2" dump badging build/HomeTennis.apk | head -13
ls -lh build/HomeTennis.apk
