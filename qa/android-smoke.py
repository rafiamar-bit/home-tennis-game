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


def start_button():
    for _ in range(12):
        time.sleep(2)
        result = shell('uiautomator', 'dump', '/sdcard/tennis.xml')
        if 'dumped' not in result:
            continue
        root = ET.fromstring(shell('cat', '/sdcard/tennis.xml'))
        for element in root.iter('node'):
            attr = element.attrib
            label = attr.get('text', '') + attr.get('content-desc', '')
            if attr['package'] == APP and 'התחל אימון עם מצלמה' in label:
                x0, y0, x1, y1 = map(int, re.findall(r'\d+', attr['bounds']))
                return (x0 + x1) // 2, (y0 + y1) // 2
    raise RuntimeError('Camera training button missing from the WebView')


def check():
    if not os.environ.get('ANDROID_SERIAL', '').startswith('emulator-') or '1' not in (shell('getprop', 'ro.kernel.qemu'), shell('getprop', 'ro.boot.qemu')):
        raise RuntimeError('Run this test on an emulator only')
    print(shell('am', 'start', '-W', '-n', APP + '/com.rafiamar.hometennis.MainActivity'))
    x, y = start_button()
    print('Found the camera training button at', x, y)
    pid = shell('pidof', APP)
    shell('input', 'tap', str(x), str(y))
    for _ in range(30):
        time.sleep(2)
        devices = shell('dumpsys', 'media.camera')
        if any(APP in line and 'CONNECT' in line and 'DISCONNECT' not in line
               for line in devices.splitlines()):
            time.sleep(6)
            if shell('pidof', APP) != pid:
                raise RuntimeError('App process changed while opening the camera')
            print('Android opened the emulated camera for', APP)
            return
    raise RuntimeError('No Android camera connection recorded for ' + APP)


if __name__ == '__main__':
    check()
