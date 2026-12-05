# 电脑音乐遥控器（PC 端 + 安卓端）

在同一个 Wi-Fi 下，用手机远程控制电脑上正在播放的音乐：播放 / 暂停、上一首 / 下一首、随机、循环、音量、静音，还能在多个播放器之间切换。

网易云音乐额外支持**五种播放模式**（心动模式 / 列表循环 / 单曲循环 / 随机播放 / 顺序播放）和**播放进度、拖动跳转**——这两项它不通过 Windows 媒体控制上报，所以本工具改走它自己的调试端口（见第四节）。

不需要在电脑上装驱动或客户端框架，只用一个 Node.js 服务和一小段 PowerShell 脚本；手机端既可以直接用浏览器打开，也可以安装配套的安卓 App。

---

## 效果

- 电脑端：双击 `server\start.bat`，控制台打印出手机访问地址
- 手机端：浏览器打开该地址（或安装 `music-remote-1.0.0.apk`），即刻出现遥控界面
- 支持电脑上**任何接入 Windows 媒体控制（SMTC）的播放器**：网易云音乐、QQ 音乐、酷狗、Spotify、Groove、PotPlayer、Chrome / Edge 里的网页音乐等

> 整个目录可以随意搬走，放在含中文的路径下也能正常构建 APK（构建脚本会自动换到英文临时目录）。

界面包含：封面、歌名、歌手、播放进度（播放器支持时）、播放控制、音量滑杆、静音、以及底部可点击的应用切换条；控制网易云音乐时还会多出一行**播放模式**。

| 正在播放 | 电脑上没有在放歌 |
| --- | --- |
| ![正在播放](docs/now-playing.png) | ![空状态](docs/empty-state.png) |

| 播放模式（网易云） | 需要先启用时 |
| --- | --- |
| ![播放模式](docs/play-modes.png) | ![未启用](docs/play-modes-off.png) |

（截图是深色主题的真实界面，手机上是全屏显示。）

---

## 目录结构

```
电脑音乐遥控器/
├─ server/                      PC 端
│  ├─ start.bat                 双击启动（纯英文，避免命令行编码问题）
│  ├─ start.ps1                 真正的启动逻辑（含中文提示、自动找 Node.js）
│  ├─ server.js                 HTTP + UDP 发现服务（零依赖）
│  ├─ netease.js                网易云专项：播放模式 / 进度 / 拖动（走调试端口）
│  ├─ agent.ps1                 PowerShell 代理：调 SMTC / 系统音量
│  └─ public/                   手机网页界面（index.html / app.js / app.css）
├─ android/                     安卓端
│  ├─ src/                      Java 源码（连接页 + 遥控 WebView）
│  ├─ res/                      布局、样式、图标
│  ├─ build.ps1                 手工构建 APK 的脚本（不需要 Gradle / Android Studio）
│  └─ dist/music-remote-1.0.0.apk   已构建好的安装包
└─ tools/                       构建工具与辅助脚本
   ├─ sdk/                      精简 Android SDK（aapt2 / d8 / zipalign / apksigner）
   ├─ cdp.js                    Chrome DevTools 协议客户端（零依赖，控制网易云界面）
   ├─ nc.js                     网易云探测小工具（查看模式 / 进度 / 切模式）
   ├─ strip-methodparams.js     编译后处理（解决新版 JDK 与 d8 的兼容问题）
   └─ check-class.js            class 文件结构校验（排查用）
```

---

## 一、电脑端：启动服务

1. 双击 `server\start.bat`。
2. 首次运行 Windows 会弹出防火墙提示，请勾选「专用网络」并点击「允许访问」。**这一步必须允许**，否则手机连不上。
3. 控制台会打印类似下面的内容：

   ```
   ──────────────────────────────────────────
     电脑音乐遥控器  v1.0.0
   ──────────────────────────────────────────

     手机与电脑连上同一个 Wi-Fi 后，用手机浏览器打开：
       ★ http://192.168.0.104:8081   （以太网）

     也可以直接打开安卓 App，它会自动发现这台电脑。
   ```

   端口从 8080 开始，如果被别的程序占用会自动往后顺延（8081、8082…），以控制台打印的 ★ 那一行为准。

4. 保持这个窗口开着（最小化即可）。关闭窗口 = 停止服务。

> 想开机自动启动：按 `Win + R` 输入 `shell:startup`，把 `start.bat` 的快捷方式放进打开的文件夹即可（建议设为「最小化」运行）。

### 关于 Node.js

服务端是纯 Node.js 实现，不依赖任何第三方包。`start.bat` 只是找到 PowerShell 并调用 `start.ps1`，由 `start.ps1` 按以下顺序自动寻找 `node.exe`：

1. 系统 `PATH`
2. `server\runtime\node.exe`
3. `server\bin\node.exe`
4. `tools\node\node.exe`
5. 本机已安装的 DeepSeek Harness 自带运行时
6. `C:\Program Files\nodejs\node.exe`

如果你机器上哪一处都没有 Node.js，去 [nodejs.org](https://nodejs.org) 装一个 LTS 版即可，装完重新双击 `start.bat`。

> 为什么分成 `.bat` + `.ps1` 两个文件：`.bat` 用纯英文书写，只负责找到 PowerShell 并转交，这样不会因为命令行代码页（chs 936 / 65001）不同而出现中文乱码或语句被截断；中文提示都放在 UTF-8 带 BOM 的 `start.ps1` 里，显示始终正常。

---

## 二、手机端：两种用法

### 方式 A：直接用浏览器（推荐，零安装）

手机和电脑连**同一个 Wi-Fi**，在手机浏览器里打开控制台打印的地址，例如 `http://192.168.0.104:8081`。

可以直接「添加到主屏幕」，用起来和 App 几乎一样（有独立图标、全屏、无地址栏）。

### 方式 B：安装安卓 App

1. 把 `android\dist\music-remote-1.0.0.apk` 传到手机上（微信/QQ 传文件、数据线、或电脑上开个共享都行）。
2. 点击安装，系统提示「未知来源」时选择允许。
3. 打开 App：
   - 会自动在局域网里搜索电脑（约 1~2 秒）；
   - 搜不到就手动输入控制台打印的完整地址，如 `192.168.0.104:8081`（只填 IP 会按默认端口 8080 连接；如果控制台显示的是 8081、8082 等，必须把端口一起填上）。
4. 连上后就是遥控界面；以后打开 App 会直接连接上次的电脑。

App 只是把网页装进了 WebView 外壳，功能与浏览器方式完全一致，优势是：有图标、全屏、安卓返回键行为更自然、屏幕常亮。

---

## 三、使用说明

| 操作 | 说明 |
| --- | --- |
| 中间的圆形按钮 | 播放 / 暂停 |
| ‹ › | 上一首 / 下一首 |
| 随机 / 循环 | 切换播放器的随机、循环模式（播放器不支持时按钮变灰） |
| 播放模式（网易云） | 心动 / 列表循环 / 单曲循环 / 随机 / 顺序，五种模式一键切换 |
| 拖动进度条 | 跳转播放位置（网易云需启用增强，见下一节） |
| 音量滑杆 | 调整电脑**系统音量**（不是播放器音量） |
| 喇叭按钮 | 静音 / 取消静音 |
| 底部应用条 | 电脑上有多个播放器在播放时，点一下即可切换控制目标 |
| 齿轮按钮（App 内） | 回到连接页，换一台电脑 |

网页版还支持键盘快捷键（在电脑浏览器里打开时）：空格播放/暂停、`←/→` 上一首/下一首、`↑/↓` 音量、`M` 静音。

---

## 四、网易云音乐的播放模式与进度（可选增强）

网易云音乐不通过 Windows 媒体控制上报「播放模式」和「进度」，所以这两项要直接操作它自己的界面。做法是让它启动时多开一个**调试端口**（`--remote-debugging-port=9222`），服务端用 Chrome DevTools 协议去读状态、点按钮，稳定且不受窗口位置/缩放影响。

**怎么启用**（二选一）：

1. **临时**：手机上点「启用播放模式控制」，程序会自动关掉并重新拉起网易云（歌曲会重新载入，约十秒）。之后播放模式行、进度条、拖动跳转都可用。
2. **长期**（推荐）：在桌面网易云快捷方式上右键 → 属性 → 目标，末尾加上 ` --remote-debugging-port=9222`，例如
   `"D:\CloudMusic\cloudmusic.exe" --remote-debugging-port=9222`。
   以后每次双击快捷方式启动都自带调试端口，手机上不再出现「启用」按钮。

说明：

- 播放模式一共五个，点一下就切过去：**心动模式、列表循环、单曲循环、随机播放、顺序播放**。
- 启用后进度条由网易云界面读取（所以拖到哪就跳到哪里），拖动时服务端点它自己的进度条完成跳转，精度约 ±1 秒。
- 只影响网易云；QQ 音乐、Spotify、网页音乐等仍然走 Windows 媒体控制，无需任何设置。
- 调试端口只监听本机（`127.0.0.1`），不对外网开放；不想要这个功能，正常启动网易云即可，界面会自动隐藏播放模式行。
- 换端口：设环境变量 `MR_CDP_PORT`；网易云装在别处：设 `MR_NETEASE_EXE`。
- 命令行自检（电脑上）：

  ```powershell
  node tools\nc.js status          # 是否可用 + 当前模式 + 进度
  node tools\nc.js mode loop       # 列表循环
  node tools\nc.js seek 0.5        # 跳到 50%
  node tools\nc.js activate        # 用调试端口重启网易云
  ```

---

## 五、已知限制

- **不启用增强时**，网易云音乐的进度条会隐藏、随机/循环按钮为灰色（因为 SMTC 拿不到这些信息）；启用第四节的方式后全部可用。
- 网易云的播放模式切换是通过 Chrome DevTools 协议点它自己的按钮（一次一下，五档循环）：用的是渲染进程内部的输入事件，与窗口位置无关，**窗口最小化了也照样能切**（已实测）；如果他日网易云改版、按钮类名变了，需要更新 `server\netease.js` 里的选择器。
- 只支持 **Windows**（依赖 SMTC 与 CoreAudio），需要 Windows 10 1809 及以上；本项目在 Windows 11 上验证通过。
- 手机与电脑必须在**同一可互通的局域网**。部分公司/酒店 Wi-Fi 开启了「AP 隔离」，设备之间无法互相访问，此时自动发现和直连都会失败——换成手机热点或家用路由器即可。
- 服务本身**没有账号和密码**，任何能访问该端口的局域网设备都能控制音乐。请不要把端口暴露到公网。

---

## 六、常见问题

**手机打不开页面**
1. 确认电脑和手机在同一 Wi-Fi（电脑不要连手机热点以外的其他网络）；
2. 确认 `start.bat` 的窗口还开着；
3. 在电脑浏览器打开 `http://127.0.0.1:8081` 自测：能打开说明服务正常，问题在防火墙或网络隔离；
4. 检查 Windows 防火墙：`控制面板 → 系统和安全 → Windows 防火墙 → 允许应用通过防火墙`，找到 `Node.js` 并勾选「专用」；或临时关闭防火墙测试。

**页面能打开，但一直显示「未在播放」/「电脑上还没有正在播放的音乐」**
- 先让播放器开始播放（处于暂停且从未播放过的播放器，Windows 也不会把它当作活动会话）；
- 播放器需要支持 Windows 媒体控制。老版本播放器（如千千静听、部分旧版 Foobar2000）不支持，可用 `Win + N` 面板验证：按音量键弹出的媒体面板里能看到该播放器即可。

**自动发现找不到电脑**
- 直接手动输入地址，绕过发现；
- 发现功能依赖 UDP 8099 广播，部分路由器/防火墙会拦截，手动输入即可正常使用。

**换网络后地址变了**
- 电脑 IP 由路由器 DHCP 分配，重连网络后可能变化。可在路由器里给电脑做「IP 绑定（静态 DHCP）」，或在手机 App 连接页重新输入新地址。

**端口 8080 被占用**
- 服务会自动顺延到 8081、8082…，并把**用过的端口记在 `server\.port` 里**，下次启动优先复用，手机上的地址不会变来变去；
- 想固定端口也可以手动指定：命令行执行 `start.bat 9000`（手动指定时会忽略 `.port` 里记住的端口）。

**电脑上有多个播放器**
- 底部应用条会列出所有活动会话，点哪个控制哪个；不点则自动控制 Windows 的「当前会话」。

**网易云没有出现「播放模式」那一行**
- 说明这次网易云不是带调试端口启动的：点击行内的「启用播放模式控制」即可自动重启它；或按第四节的「长期」做法改快捷方式，以后就不用了。
- 如果行内一直显示「当前不可用」，先在电脑上执行 `node tools\nc.js status` 看输出：`available: false` 就是端口没开，报错信息会说明原因。

**点了播放模式，网易云那边没变化**
- 切换是「点一下换一档、最多点 6 次」，正常情况下半秒内完成，手机页面会在切完后自动刷新状态；
- 如果多次都失败，在电脑上执行 `node tools\nc.js mode loop` 看返回的错误信息，再对照 `node tools\nc.js status`（例如网易云被关掉、或改版后按钮类名变化）。

**换了网易云的安装位置 / 想用别的调试端口**
- 启动服务前设环境变量 `MR_NETEASE_EXE`（exe 路径）或 `MR_CDP_PORT`（端口号）。

---

## 七、重新构建安卓 APK

不需要 Android Studio / Gradle，`android\build.ps1` 用 SDK 里的命令行工具直接打包：

```powershell
cd android
powershell -ExecutionPolicy Bypass -File build.ps1
```

产物：`android\dist\music-remote-<版本号>.apk`；签名用 `android\keystore\musicremote.keystore`（首次运行自动生成，口令均为 `android`，仅供自用测试）。

构建流程：把源码复制到英文临时目录 → `aapt2 compile` → `aapt2 link`（生成 `R.java`）→ `javac` → **剥离 `MethodParameters` 属性** → `d8` → 塞入 `classes.dex` → `zipalign` → `apksigner sign/verify` → 把 APK 拷回 `dist`。

> 为什么要复制到英文临时目录：`aapt2`、`d8`、`zipalign` 是 AOSP 的老工具，走的是本地 ANSI 路径接口，遇到中文目录会直接报 `failed to open directory`。脚本检测到项目路径含非 ASCII 字符时，会自动用 `%TEMP%\music-remote-build` 作为构建目录，所以项目放在 `D:\工具\` 这类中文路径下也能正常打包。

> 为什么需要「剥离 MethodParameters」：新版 JDK（如 JDK 25）的 `javac` 会给匿名内部类构造器的捕获参数写出 `MethodParameters` 属性且不带参数名，而 build-tools 34 自带的 `d8` 解析该属性会抛 `NullPointerException: Cannot invoke "String.length()" because "<parameter1>" is null`，导致 dex 生成失败。`tools\strip-methodparams.js` 会在编译后删掉这个可选属性，问题即解决。若换成更新版本的 `d8`/`R8`，这一步通常可以省略。

依赖：JDK（含 `javac`、`keytool`）与 `tools\sdk`（`build-tools` + `platforms\android-35`）。

---

## 八、技术实现简述

```
安卓 App / 手机浏览器
        │  HTTP (JSON)
        ▼
server.js（Node，内置 http + UDP 发现，无第三方依赖）
        │  本机 TCP 控制通道，逐行 JSON      │  Chrome DevTools 协议（WebSocket）
        ▼                                    ▼
agent.ps1（常驻 PowerShell）          netease.js（仅在启用增强时）
        │  WinRT API / CoreAudio COM         │  读 .cmd-icon-* / 点按钮 / 点进度条
        ▼                                    ▼
Windows 媒体控制（SMTC）+ 系统音量      网易云音乐 CEF 渲染进程（127.0.0.1:9222）
```

- 会话枚举与播放控制走 `Windows.Media.Control`（`GlobalSystemMediaTransportControlsSessionManager`）；封面通过媒体的 `Thumbnail` 流导出成 JPEG 缓存给手机。
- 系统音量/静音走 CoreAudio（`IAudioEndpointVolume`），因此在任何播放器下都有效。
- 网易云的五种播放模式 = 它底部栏那颗「心形 + 心电图」按钮，点一次换一档，顺序是 心动 → 列表循环 → 单曲循环 → 随机 → 顺序；服务端读 `footer .cmd-icon-<mode>` 的类名判断当前档位，按需点击到目标档位（最多点 6 次），不依赖像素坐标与窗口大小。
- 网易云的进度直接读 `footer [aria-label="播放进度调节"]` 的文本（形如 `03:13 / 04:17`），拖动则是按比例点进度条；SMTC 报告时长时优先用 SMTC，为 0 时回落到界面读数。
- `server.js` 在 500ms 内复用状态缓存，并对手机做 1s 轮询节流；端口被占用时自动顺延，避免与 Steam 等程序抢占 8080。
- 手机端页面断线时连续两次失败才提示「连接断开」，避免滑动操作时误报。
- 服务每 25 秒给 `agent.ps1` 发一次心跳；万一服务被强制关掉（直接关黑窗口），代理在 90 秒内收不到请求会自己退出，不会留下孤儿进程。
- 封面在状态响应里只给一个 `artKey`，图片本身由服务端预取并缓存；手机端如果比预取更快来要图，服务端会等预取完成再返回，而不是先回 404 让页面退回占位图。

---

## 九、安全提醒

服务仅供局域网内自用，没有鉴权、没有 HTTPS。请勿在公共 Wi-Fi 下开启，也不要做端口映射到公网。

---

## 十、上传到 GitHub 时注意

仓库已经带了 `.gitignore`，下面这些**不会被提交**，也请不要手动上传：

| 排除项 | 原因 |
| --- | --- |
| `android/keystore/musicremote.keystore` | 这是**签名私钥**。上传后任何人都能签出「同一个包名」的更新包；README 里写的口令 `android` 只是自用测试密钥，若要正式发布请自己重新生成一个并把口令藏好。 |
| `tools/sdk/`、`tools/cache/` | 约 350 MB 的 Google 官方工具链与下载缓存；别人按 `tools/SDK.md` 自行下载即可。 |
| `android/build/`、`android/dist/*.idsig`、`server/.port`、`*.log` | 构建中间产物与运行时状态，没有价值。 |

几点补充：

- `android/dist/music-remote-1.0.0.apk` 会一起提交，方便别人直接下载安装（用测试密钥签的，只适合自用尝鲜）。
- 截图里的「半条命」是本机计算机名、示例地址是 `192.168.0.104`（你自己局域网的真实 IP）。不想暴露的话，换截图或把 README 里的示例改成 `192.168.1.100` 之类。
- 建议补一个 `LICENSE`（个人项目常用 MIT）；没有许可证别人不能合法复用你的代码。
- 建议在仓库简介里写明「与网易云音乐 / 腾讯无关，仅通过 Windows 媒体控制与本机调试端口操作」。

命令示意（先安装 Git for Windows 或 GitHub Desktop）：

```powershell
cd "D:\工具\电脑音乐遥控器"
git init
git add .
git status --short          # 确认里面没有 keystore / tools/sdk / *.exe
git commit -m "电脑音乐遥控器：PC 端 + 安卓端，含网易云五种播放模式"
git branch -M main
git remote add origin https://github.com/<你的账号>/music-remote.git
git push -u origin main
```
