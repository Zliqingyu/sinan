# 在 Linux 服务器上测 APK（无 GUI、无 Android Studio）

目标：装一个 APK、启动、截图，验证打包是否正确。以下参数在 2 核 / 3.8 G 内存的 KVM VPS（Ubuntu 22.04）上实测通过。

## 前提

- `/dev/kvm` 存在，且当前用户在 `kvm` 组里。`emulator -accel-check` 应返回 `KVM ... is installed and usable`。
- **没有 KVM 就不要试**：TCG 软件模拟下 Android 15 在两核上 50 分钟都启动不完，还会把宿主内存吃进 swap。

## 装 SDK（无需 root）

```bash
# JDK 21
curl -L -o jdk.tar.gz "https://api.adoptium.net/v3/binary/latest/21/ga/linux/x64/jdk/hotspot/normal/eclipse"
mkdir -p jdk && tar xzf jdk.tar.gz -C jdk --strip-components=1

# cmdline-tools
curl -L -o cmdline.zip https://dl.google.com/android/repository/commandlinetools-linux-13114758_latest.zip
mkdir -p cmdline-tools && unzip -q cmdline.zip -d cmdline-tools && mv cmdline-tools/cmdline-tools cmdline-tools/latest

export ANDROID_HOME=$PWD
yes | cmdline-tools/latest/bin/sdkmanager --sdk_root=$ANDROID_HOME --licenses
cmdline-tools/latest/bin/sdkmanager --sdk_root=$ANDROID_HOME \
  "platform-tools" "emulator" "platforms;android-36" "build-tools;36.0.0" \
  "system-images;android-35;google_apis;x86_64"
```

缺系统库又没 root 时，可以把 deb 解到本地再挂 `LD_LIBRARY_PATH`：

```bash
apt-get download libpulse0 libxi6 libxkbfile1
for f in *.deb; do dpkg-deb -x "$f" "$HOME/syslibs"; done
export LD_LIBRARY_PATH="$HOME/syslibs/usr/lib/x86_64-linux-gnu:$HOME/syslibs/usr/lib/x86_64-linux-gnu/pulseaudio:$LD_LIBRARY_PATH"
```

## 建 AVD、启动

```bash
echo no | cmdline-tools/latest/bin/avdmanager create avd -n sinan \
  -k "system-images;android-35;google_apis;x86_64" -d pixel_6

emulator -avd sinan -no-window -no-audio -no-boot-anim -no-snapshot \
  -gpu swiftshader_indirect -memory 2560 -cores 2 -accel on &
adb wait-for-device
until [ "$(adb shell getprop sys.boot_completed | tr -d '\r')" = "1" ]; do sleep 5; done
```

启动约 90–130 秒。

**两核机器必须做的三件事**，否则会反复 ANR（`System UI isn't responding`），看起来像 App 崩了：

```bash
adb shell settings put global window_animation_scale 0
adb shell settings put global transition_animation_scale 0
adb shell settings put global animator_duration_scale 0
adb shell pm disable-user --user 0 com.google.android.gms
for p in com.google.android.apps.wellbeing com.google.android.apps.messaging \
         com.google.android.apps.photos com.google.android.youtube com.google.android.gm \
         com.google.android.apps.maps com.google.android.apps.docs com.google.android.googlequicksearchbox \
         com.google.android.partnersetup com.google.android.apps.turbo; do
  adb shell pm disable-user --user 0 $p
done
```

（`com.google.android.webview` 千万别关，那是 WebView 本体。）

## 装包、启动、截图

```bash
adb install -r app-debug.apk
adb shell am start -n app.sinan.mobile/.MainActivity
adb shell dumpsys window | grep mCurrentFocus
adb exec-out screencap -p > shot.png
```

## 往 WebView 里输入（ANR 期间 `adb shell input text` 不可靠）

WebView 调试在 debug 包里默认开着：

```bash
adb shell cat /proc/net/unix | grep -o 'webview_devtools_remote_[0-9]*' | sort -u
adb forward tcp:9222 localabstract:webview_devtools_remote_<pid>
curl -s http://127.0.0.1:9222/json     # 拿到 webSocketDebuggerUrl
```

然后用任意支持 WebSocket 的脚本发 CDP：

```js
// Runtime.evaluate
localStorage.setItem('sinan:hub', 'http://10.0.2.2:3000')
// 接着 Page.reload
```

`10.0.2.2` 是模拟器里的"宿主机 localhost"，所以宿主机上跑 hub（`PORT=3000`）就能被 App 连到。

## 在服务器上编 APK

```bash
export JAVA_HOME=~/android-sdk/jdk ANDROID_HOME=~/android-sdk
echo "sdk.dir=$ANDROID_HOME" > android/local.properties
cd android && ./gradlew assembleDebug --no-daemon
```

需要 `platforms;android-36` 和 `build-tools;36.0.0`；`android/` 里没提交的 `assets/public`（即 `dist/`）和 `node_modules/@capacitor/android` 要先拷进去，否则 Gradle 找不到 Capacitor 库。
