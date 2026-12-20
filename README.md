<!-- README.md -->
<div dir="rtl" align="right">

<h1>טניס בבית <bdi>Home Tennis 2.0.1</bdi></h1>

<p>משחק טניס עם מעקב אחר הגוף והמחבט בעזרת מצלמה, אימון מודרך ומשחק מול יריב. אפשר לשקף את הטלפון לטלוויזיה.</p>

<ul dir="rtl">
<li><a href="https://github.com/rafiamar-bit/home-tennis-game/raw/refs/heads/main/HomeTennis.apk">הורדת הגרסה החתומה לאנדרואיד</a> למכשירים עם Android 8 ומעלה וגרסה עדכנית של Android System WebView. המשחק מבקש הרשאת מצלמה בלבד.</li>
<li><a href="HomeTennis-Demo.mp4">סרטון הדגמה</a> עם חבטות מדומות וצלילי המשחק.</li>
<li>במחשב אפשר להפעיל את <bdi>start.bat</bdi> כשמותקן Python או Node.js. לחלופין אפשר להפעיל שרת מקומי מתיקיית הפרויקט. המצלמה דורשת חיבור מאובטח או כתובת מקומית.</li>
</ul>

<p>עמדת הפתיחה נקבעת אוטומטית. כשהמסגרת מזוהה, הסימון ירוק. כשהמשחק מעריך את המיקום לפי היד, הסימון כתום ומקווקו. הטבעת מציינת מתי לחבוט. זווית המחבט, נקודת הפגיעה, הסיבוב וההשהיה בשיקוף הם אומדנים.</p>

<p>במשחק מקומי התמונה מעובדת במכשיר. בחיבור טלפון לדפדפן באמצעות קוד נשלחים נתוני תנועה. חיבור בקוד QR מאפשר גם שיתוף מפורש של תצוגה מקדימה. בגרסת אנדרואיד השיקוף מתבצע דרך מערכת ההפעלה.</p>

<p><a href="PLAN.md">תוכנית הפיתוח המקורית</a></p>
</div>

## Development

Serve the repository root with `python3 -m http.server 8000`. Open `http://localhost:8000/` or append `?demo=1` for a camera-free demo. The root is also ready for static hosting on HTTPS, including GitHub Pages. The web pairing mode uses remote signaling.

The editable scene and game logic live in `src/tennis.html`. The physics, camera and tracking modules live at the root. Use `npm install`, `npm run bundle` and `npm test`. The browser replay is in `qa/replay.js`. Third-party components include Three.js, an adapted Mixamo model from the existing project and MediaPipe. See [audio credits](audio/CREDITS.txt) for the tennis recordings.

## Android

Verify the signed release with `sha256sum -c HomeTennis.apk.sha256`. The game uses a hardware-accelerated WebView. The offline package includes the web assets in `android/assets.txt`.

For a local build, set ANDROID_HOME to an Android SDK with platform 35 and build tools 35.0.0. With JDK 17 and Python 3 installed, run `bash makeapk.sh` on Linux. The result is in `build/HomeTennis.apk`. Local builds generate a separate signing identity in `.signing/` and cannot update a package signed by a different key. Never publish signing credentials.

With Python Playwright installed and CHROMIUM set to your executable, `python3 check_apk.py cpu gpu` runs the browser checks against the signed release using simulated input. Physical-device tracking and TV latency need separate testing.
