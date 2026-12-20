"""Smoke test for the installed, signed APK on a disposable Android emulator."""
import os
import re
import subprocess
import time
import xml.etree.ElementTree as ET

APP = 'com.rafiamar.hometennis.motion'


def shell(*args):
    return subprocess.check_output(
        ['adb', 'shell', *args], timeout=25, text=True
    ).strip()


def center(attr):
    x0, y0, x1, y1 = map(int, re.findall(r'\d+', attr['bounds']))
    return (x0 + x1) // 2, (y0 + y1) // 2


def tap(coords):
    shell('input', 'tap', *map(str, coords))


def ui():
    result = shell('uiautomator', 'dump', '/sdcard/tennis.xml')
    if 'dumped' not in result:
        return ET.Element('hierarchy')
    return ET.fromstring(shell('cat', '/sdcard/tennis.xml'))


def describe(root):
    labels = [n.get('text', '') or n.get('content-desc', '') for n in root.iter('node')]
    print('Screen:', ' '.join(labels)[:530])


def start_button():
    for _ in range(12):
        time.sleep(2)
        root = ui()
        # Android shows a one-time explanation on entering full-screen mode.
        if root.find(".//node[@resource-id='android:id/immersive_cling_title']") is not None:
            ok = root.find(".//node[@resource-id='android:id/ok']")
            if ok is not None:
                tap(center(ok.attrib))
                continue
        for element in root.iter('node'):
            attr = element.attrib
            label = attr.get('text', '') + attr.get('content-desc', '')
            if attr['package'] == APP and 'התחל אימון עם מצלמה' in label:
                return center(attr)
        describe(root)
    raise RuntimeError('Camera training button missing from the WebView')


def check():
    emulator = os.environ.get('ANDROID_SERIAL', '').startswith('emulator-')
    if not emulator or '1' not in (shell('getprop', 'ro.kernel.qemu'), shell('getprop', 'ro.boot.qemu')):
        raise RuntimeError('Run this test on an emulator only')
    print(shell('am', 'start', '-W', '-n', APP + '/com.rafiamar.hometennis.MainActivity'))
    x, y = start_button()
    print('Found the camera training button at', x, y)
    pid = shell('pidof', APP)
    tap((x, y))
    # A tap made during page load can precede the JS event listener.
    # Only retry while the same start button is still visible and enabled.
    granted = False
    retried = False
    for i in range(14):
        time.sleep(2)
        devices = shell('dumpsys', 'media.camera')
        if any(APP in line and 'CONNECT' in line and 'DISCONNECT' not in line
               for line in devices.splitlines()):
            time.sleep(6)
            if shell('pidof', APP) != pid:
                raise RuntimeError('App process changed while opening the camera')
            print('Android opened the emulated camera for', APP)
            describe(ui())
            return
        root = ui()
        describe(root)
        for n in root.iter('node'):
            rid = n.get('resource-id', '')
            if rid.endswith(':id/permission_allow_foreground_only_button') and n.get('package') in (
                'com.google.android.permissioncontroller', 'com.android.permissioncontroller'
            ):
                # The test APK only requests CAMERA. The emulator has synthetic lenses.
                tap(center(n.attrib))
                granted = True
                print('Allowed the emulator camera while in use')
                break
            if (i >= 1 and not retried and not granted and n.get('package') == APP
                    and n.get('enabled') == 'true' and 'התחל אימון עם מצלמה' in n.get('text', '')):
                tap(center(n.attrib))
                retried = True
                break
    raise RuntimeError('No Android camera connection recorded for ' + APP)


if __name__ == '__main__':
    check()
