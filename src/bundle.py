# bundle.py
from pathlib import Path
import json,subprocess
dist=Path(__file__).resolve().parent.parent
s=Path(__file__).with_name('tennis.html').read_text()
s=s[:s.index('<script type="importmap">')]+s[s.index('<script src="models'):]
a=s.index('<script type="module">')
js=s[a+22:s.index('</script>',a)]
js=js.replace("const vision=window.localVision?await localVision.module():await import('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/+esm');","const vision=await import('./vendor/vision.js');")
js=js.replace("const fs=window.localVision?localVision.files():await vision.FilesetResolver.forVisionTasks('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm');","const fs={wasmLoaderPath:new URL('./vendor/vision_wasm_internal.js',location.href).href,wasmBinaryPath:new URL('./vendor/vision_wasm_internal.wasm',location.href).href};")
js=js.replace("modelAssetPath:'https://storage.googleapis.com/mediapipe-models/'+url","modelAssetPath:new URL('./vendor/'+url.split('/').pop(),location.href).href")
code=subprocess.run(['node_modules/.bin/esbuild','--bundle','--minify','--format=esm','--external:https://*','--external:./vendor/*'],input=js,text=True,stdout=subprocess.PIPE,check=True).stdout
(dist/'game.js').write_text(code)
version=json.loads((dist/'package.json').read_text())['version']
(dist/'index.html').write_text(s[:a]+f'<script type="module" src="./game.js?v={version}"></script></body></html>')
assert all(k in code for k in ['vendor/vision.js','vision_wasm_internal.wasm','./vendor/'])
