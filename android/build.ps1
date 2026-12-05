# ============================================================
#  音乐遥控 · Android APK 构建脚本（不依赖 Gradle / Android Studio）
#  需要：JDK 里的 javac / keytool + 已解压的 Android SDK
#  用法：在 PowerShell 里执行  powershell -ExecutionPolicy Bypass -File build.ps1
#
#  注意：aapt2 / d8 / zipalign 是 AOSP 的老工具，不认中文路径。
#        如果项目所在路径含中文（例如 D:\工具\电脑音乐遥控器），脚本会先把
#        源码复制到英文临时目录（%TEMP%\music-remote-build）里构建，
#        构建完再把 APK 拷回本目录的 dist 文件夹。
# ============================================================

$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$proj = Split-Path $here -Parent

# ---------- 工具链 ----------
$sdk = Join-Path $proj 'tools\sdk'
$aapt2 = Join-Path $sdk 'build-tools\android-14\aapt2.exe'
$d8 = Join-Path $sdk 'build-tools\android-14\d8.bat'
$zipalign = Join-Path $sdk 'build-tools\android-14\zipalign.exe'
$apksigner = Join-Path $sdk 'build-tools\android-14\apksigner.bat'
$androidJar = Join-Path $sdk 'platforms\android-35\android.jar'

$jdkCandidates = @(
  'C:\Program Files\BellSoft\LibericaJDK-25',
  'C:\Program Files\Java\jdk-17',
  'C:\Program Files\Android\Android Studio\jbr'
)
$jdk = $null
foreach ($c in $jdkCandidates) {
  if (Test-Path (Join-Path $c 'bin\javac.exe')) { $jdk = $c; break }
}
if (-not $jdk) {
  $cmd = Get-Command javac.exe -ErrorAction SilentlyContinue
  if ($cmd) { $jdk = Split-Path (Split-Path $cmd.Source -Parent) -Parent }
}
if (-not $jdk) { throw '没有找到 JDK（需要 javac.exe）。' }
$env:JAVA_HOME = $jdk
$javac = Join-Path $jdk 'bin\javac.exe'
$keytool = Join-Path $jdk 'bin\keytool.exe'

foreach ($tool in @($aapt2, $d8, $zipalign, $apksigner, $androidJar)) {
  if (-not (Test-Path $tool)) { throw "缺少构建工具：$tool（获取方法见 tools\SDK.md）" }
}

# ---------- 目录 ----------
# AOSP 工具不认中文路径：统一在英文临时目录里构建
$stage = Join-Path $env:TEMP 'music-remote-build'
if ($stage -notmatch '^[\x20-\x7E]+$') { $stage = 'C:\music-remote-build' }
if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Force -Path $stage | Out-Null

Copy-Item (Join-Path $here 'AndroidManifest.xml') $stage -Force
Copy-Item (Join-Path $here 'res') (Join-Path $stage 'res') -Recurse -Force
Copy-Item (Join-Path $here 'src') (Join-Path $stage 'src') -Recurse -Force
if (Test-Path (Join-Path $here 'build')) { Remove-Item (Join-Path $here 'build') -Recurse -Force }

$manifest = Join-Path $stage 'AndroidManifest.xml'
$resDir = Join-Path $stage 'res'
$srcDir = Join-Path $stage 'src'

$build = Join-Path $stage 'build'
$genDir = Join-Path $build 'gen'
$classesDir = Join-Path $build 'classes'
$dexDir = Join-Path $build 'dex'
$distDir = Join-Path $here 'dist'
$ksDir = Join-Path $here 'keystore'
$ks = Join-Path $ksDir 'musicremote.keystore'
$stageKs = Join-Path $stage 'musicremote.keystore'

foreach ($d in @($build, $genDir, $classesDir, $dexDir, $distDir, $ksDir)) {
  New-Item -ItemType Directory -Force -Path $d | Out-Null
}
if (Test-Path $ks) { Copy-Item $ks $stageKs -Force }

$versionName = '1.0.0'
$versionCode = 1
$minSdk = 23
$targetSdk = 34

function Step([string]$text) { Write-Host "`n=== $text ===" -ForegroundColor Cyan }
function Check([string]$what, [int]$code) {
  if ($code -ne 0) { throw "$what 失败，退出码 $code" }
}

# ---------- 1. 编译资源 ----------
Step '1/8 编译资源 (aapt2 compile)'
$resZip = Join-Path $build 'res.zip'
& $aapt2 compile --dir $resDir -o $resZip
Check 'aapt2 compile' $LASTEXITCODE

# ---------- 2. 链接资源并生成 R.java ----------
Step '2/8 链接资源 (aapt2 link)'
$baseApk = Join-Path $build 'base.apk'
& $aapt2 link -o $baseApk -I $androidJar --manifest $manifest -R $resZip --java $genDir `
  --min-sdk-version $minSdk --target-sdk-version $targetSdk `
  --version-code $versionCode --version-name $versionName --auto-add-overlay
Check 'aapt2 link' $LASTEXITCODE

# ---------- 3. 编译 Java ----------
Step '3/8 编译 Java (javac)'
$javaFiles = @(Get-ChildItem $srcDir -Recurse -Filter *.java | ForEach-Object { $_.FullName })
$javaFiles += @(Get-ChildItem $genDir -Recurse -Filter *.java | ForEach-Object { $_.FullName })
& $javac --release 8 -encoding UTF-8 -nowarn -classpath $androidJar -d $classesDir $javaFiles
Check 'javac' $LASTEXITCODE

# ---------- 4. 处理 class 文件（剥离 MethodParameters） ----------
# JDK 25 的 javac 会给匿名内部类构造器的捕获参数写 MethodParameters（name_index=0），
# build-tools 34 的 d8 解析该属性会抛 NullPointerException，必须先用 Node 脚本剥离。
Step '4/8 处理 class 文件 (strip MethodParameters)'
$nodeExe = $null
$nodeCmd = Get-Command node.exe -ErrorAction SilentlyContinue
if ($nodeCmd) { $nodeExe = $nodeCmd.Source }
if (-not $nodeExe) {
  foreach ($c in @(
      (Join-Path $proj 'tools\node\node.exe'),
      (Join-Path $env:USERPROFILE '.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe')
    )) {
    if (Test-Path $c) { $nodeExe = $c; break }
  }
}
if (-not $nodeExe) { throw '需要 Node.js 来预处理 class 文件（也可直接删除 build.ps1 第 4 步改用新版本 d8）' }
$stripScript = Join-Path $proj 'tools\strip-methodparams.js'
if (-not (Test-Path $stripScript)) { throw "缺少脚本：$stripScript" }
& $nodeExe $stripScript $classesDir
Check 'strip-methodparams' $LASTEXITCODE

# ---------- 5. 转成 dex ----------
Step '5/8 生成 classes.dex (d8)'
$classFiles = @(Get-ChildItem $classesDir -Recurse -Filter *.class | ForEach-Object { $_.FullName })
& $d8 --release --min-api $minSdk --lib $androidJar --output $dexDir $classFiles
Check 'd8' $LASTEXITCODE
$dexFile = Join-Path $dexDir 'classes.dex'
if (-not (Test-Path $dexFile)) { throw 'd8 没有生成 classes.dex' }

# ---------- 6. 把 dex 塞进 apk ----------
Step '6/8 打包 dex'
$unsigned = Join-Path $build 'unsigned.apk'
Copy-Item $baseApk $unsigned -Force
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::Open($unsigned, 'Update')
try {
  $entry = $zip.GetEntry('classes.dex')
  if ($entry) { $entry.Delete() }
  [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $dexFile, 'classes.dex', 'Optimal') | Out-Null
} finally {
  $zip.Dispose()
}

# ---------- 7. 对齐 ----------
Step '7/8 对齐 (zipalign)'
$aligned = Join-Path $build 'aligned.apk'
& $zipalign -p -f 4 $unsigned $aligned
Check 'zipalign' $LASTEXITCODE

# ---------- 8. 签名 ----------
Step '8/8 签名 (apksigner)'
if (-not (Test-Path $stageKs)) {
  Write-Host '  生成签名文件…'
  & $keytool -genkeypair -keystore $stageKs -alias musicremote -storepass android `
    -keypass android -keyalg RSA -keysize 2048 -validity 10950 `
    -dname 'CN=Music Remote, O=MusicRemote, C=CN'
  Check 'keytool' $LASTEXITCODE
  Copy-Item $stageKs $ks -Force
}

$stagedApk = Join-Path $stage "music-remote-$versionName.apk"
& $apksigner sign --ks $stageKs --ks-pass pass:android --key-pass pass:android `
  --ks-key-alias musicremote --min-sdk-version $minSdk `
  --v1-signing-enabled true --v2-signing-enabled true `
  --out $stagedApk $aligned
Check 'apksigner sign' $LASTEXITCODE

$finalApk = Join-Path $distDir "music-remote-$versionName.apk"
Copy-Item $stagedApk $finalApk -Force
Remove-Item "$finalApk.idsig" -Force -ErrorAction SilentlyContinue

& $apksigner verify --min-sdk-version $minSdk $stagedApk
Check 'apksigner verify' $LASTEXITCODE

$size = [math]::Round((Get-Item $finalApk).Length / 1KB, 1)
Write-Host ''
Write-Host "构建成功：$finalApk  ($size KB)" -ForegroundColor Green
Write-Host ''
