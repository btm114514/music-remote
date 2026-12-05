# 构建 APK 需要的 Android SDK 片段

`android\build.ps1` 不依赖 Gradle / Android Studio，只需要下面几样东西。它们体积约 350 MB，因此**没有放进仓库**，请自己下载到 `tools\sdk\`：

```
电脑音乐遥控器/
└─ tools/sdk/
   ├─ build-tools/android-14/        ← build-tools 34.0.0 的全套文件
   │  ├─ aapt2.exe
   │  ├─ d8.bat + lib/d8.jar
   │  ├─ zipalign.exe
   │  └─ apksigner.bat + lib/apksigner.jar
   └─ platforms/android-35/
      └─ android.jar
```

> 目录名 `android-14` 是 Google 的 zip 解压后自带的目录名（内容其实是 build-tools 34.0.0），`build.ps1` 按这个名字查找，别改成 `34.0.0`。

## 方式一：Android Studio 的 SDK Manager

安装 **Android 14.0 (API 34) → Build-Tools 34.0.0** 和 **Android 15 (API 35) → Android SDK Platform**，然后从 SDK 目录里拷贝：

- `<SDK>\build-tools\34.0.0\*` → `tools\sdk\build-tools\android-14\`
- `<SDK>\platforms\android-35\android.jar` → `tools\sdk\platforms\android-35\android.jar`

## 方式二：直接下载官方 zip 解压

（以下两个地址在编写时实测可下载，返回 200，大小 61.3 MB / 55.6 MB）

- `https://dl.google.com/android/repository/platform-35_r02.zip`
  解压后取 `android-35/android.jar`，放到 `tools\sdk\platforms\android-35\`
- `https://dl.google.com/android/repository/build-tools_r34-windows.zip`
  解压后得到 `android-14/` 目录，整个放进 `tools\sdk\build-tools\`

## 还需要 JDK

`build.ps1` 会依次尝试：

```
C:\Program Files\BellSoft\LibericaJDK-25
C:\Program Files\Java\jdk-17
C:\Program Files\Android\Android Studio\jbr
```

都找不到时会用 `PATH` 里的 `javac`。需要包含 `javac.exe` 和 `keytool.exe`（JDK 8 及以上；本仓库在 JDK 25 下验证通过）。

## 验证

```powershell
cd android
powershell -ExecutionPolicy Bypass -File build.ps1
```

八步全部通过后产物在 `android\dist\music-remote-1.0.0.apk`。

## 为什么不用 Gradle

一是避免几十 MB 的 Gradle 依赖与联网同步；二是这套工具链已经足够（`aapt2` 编资源、`javac` 编 Java、`d8` 转 dex、`zipalign` 对齐、`apksigner` 签名），构建只需十几秒。
