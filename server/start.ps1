# 电脑音乐遥控器 - PC 端启动脚本
# 由 start.bat 调用；也可以直接右键「使用 PowerShell 运行」。
# 本文件为 UTF-8 with BOM，保证 Windows PowerShell 5.1 能正确读取中文。

$ErrorActionPreference = 'Continue'

try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }
try { $OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }
try { chcp 65001 > $null } catch { }

$HERE = Split-Path -Parent $MyInvocation.MyCommand.Path
$NODE_EXE = $null

function Find-Node {
    # 1) 系统 PATH
    $cmd = Get-Command node.exe -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    # 2) 本目录自带的运行时
    foreach ($rel in @('runtime\node.exe', 'bin\node.exe', '..\tools\node\node.exe')) {
        $p = Join-Path $HERE $rel
        if (Test-Path $p) { return $p }
    }
    # 3) DeepSeek Harness 自带的 node
    $dsh = Join-Path $env:USERPROFILE '.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe'
    if (Test-Path $dsh) { return $dsh }
    # 4) 常见安装位置
    foreach ($rel in @('C:\Program Files\nodejs\node.exe', 'C:\Program Files (x86)\nodejs\node.exe')) {
        if (Test-Path $rel) { return $rel }
    }
    return $null
}

Write-Host '============================================================'
Write-Host '  电脑音乐遥控器 - PC 端'
Write-Host '  手机与电脑连同一个 Wi-Fi，用手机浏览器打开下面的地址'
Write-Host '============================================================'
Write-Host ''

$NODE_EXE = Find-Node
if (-not $NODE_EXE) {
    Write-Host '[错误] 没有找到 Node.js 运行环境。'
    Write-Host ''
    Write-Host '请任选一种方式解决：'
    Write-Host '  1. 安装 Node.js（https://nodejs.org 下载 LTS 版），装完重新双击 start.bat；'
    Write-Host '  2. 或者把 node.exe 放到本目录下的 runtime 文件夹里。'
    Write-Host ''
    Read-Host '按回车键退出'
    exit 1
}

if (-not (Test-Path (Join-Path $HERE 'agent.ps1'))) {
    Write-Host '[错误] 缺少 agent.ps1，请确认 server 目录完整。'
    Read-Host '按回车键退出'
    exit 1
}

Write-Host "[信息] 使用 Node.js: $NODE_EXE"
Write-Host '[信息] 正在启动服务，请稍候...'
Write-Host ''

& $NODE_EXE (Join-Path $HERE 'server.js') @args
$code = $LASTEXITCODE

Write-Host ''
if ($code -ne 0) {
    Write-Host "[错误] 服务异常退出，代码 $code。"
    Write-Host '请把上面的错误信息截图反馈。'
} else {
    Write-Host '[信息] 服务已停止。'
}
Write-Host ''
Read-Host '按回车键退出'
exit $code
