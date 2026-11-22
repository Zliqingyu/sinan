#!/usr/bin/env bash
# 冒烟测试：模拟器里装上 APK，启动一次，确认前台是司南、截一张图。
# 用法：bash scripts/android-smoke.sh [app-debug.apk]
set -euo pipefail

APK="${1:-app-debug.apk}"
PKG="app.sinan.mobile"

adb wait-for-device
until [ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = "1" ]; do
  sleep 2
done

adb install -r "$APK"
adb shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 >/dev/null
sleep 10

echo "--- current focus ---"
adb shell dumpsys window | grep -E 'mCurrentFocus|mFocusedApp' || true

if ! adb shell dumpsys activity activities | grep -q "$PKG"; then
  echo "FAIL: 司南没有在前台"
  adb logcat -d | tail -80
  exit 1
fi

# WebView 的文本不一定进 uiautomator，能拿到就当额外信号
adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 || true
if adb shell cat /sdcard/ui.xml 2>/dev/null | grep -q '连接到你的电脑'; then
  echo "OK: 首启连接页已渲染"
else
  echo "WARN: uiautomator 里没读到连接页文本（WebView 常见），看截图"
fi

adb exec-out screencap -p > smoke.png
echo "screenshot: smoke.png"
adb logcat -d -t 60 | grep -iE 'chromium|capacitor|sinan' | tail -20 || true
