param(
  [int]$Port = 18731
)

# ============================================================
#  Music Remote - Windows media agent
#  Talks to the Node server over a local TCP line protocol.
#  Request : {"id":"1","cmd":"status"}
#  Response: {"id":"1","ok":true,"data":{...}}
#  All output on stdout is JSON lines. Logs go to stderr.
# ============================================================

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false

function Log([string]$msg) {
  [Console]::Error.WriteLine((Get-Date).ToString('HH:mm:ss') + ' ' + $msg)
}

Add-Type -AssemblyName System.Runtime.WindowsRuntime

$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType = WindowsRuntime]

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
  })[0]

function Await($operation, [Type]$resultType) {
  $m = $asTaskGeneric.MakeGenericMethod($resultType)
  $task = $m.Invoke($null, @($operation))
  $null = $task.Wait(-1)
  return $task.Result
}

$asStreamRead = [System.IO.WindowsRuntimeStreamExtensions].GetMethods() |
  Where-Object { $_.Name -eq 'AsStreamForRead' -and $_.GetParameters().Count -eq 1 } |
  Select-Object -First 1

# ---------- system volume (CoreAudio) ----------
$script:VolOk = $false
try {
  $volSrc = @'
using System;
using System.Runtime.InteropServices;
namespace MrAudio {
  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorCom { }
  [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceEnumerator {
    void EnumAudioEndpoints();
    [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppDevice);
  }
  [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDevice {
    [PreserveSig] int Activate(ref Guid iid, int dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
  }
  [ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IAudioEndpointVolume {
    void _1(); void _2(); void _3();
    [PreserveSig] int SetMasterVolumeLevel(float fLevelDB, IntPtr pguidEventContext);
    [PreserveSig] int SetMasterVolumeLevelScalar(float fLevel, IntPtr pguidEventContext);
    void _6();
    [PreserveSig] int GetMasterVolumeLevelScalar(out float pfLevel);
    void _8(); void _9(); void _10(); void _11();
    [PreserveSig] int SetMute(bool bMute, IntPtr pguidEventContext);
    [PreserveSig] int GetMute(out bool pbMute);
  }
  public static class Vol {
    static IAudioEndpointVolume _ep;
    static IAudioEndpointVolume Ep() {
      if (_ep != null) return _ep;
      var en = (IMMDeviceEnumerator)(new MMDeviceEnumeratorCom());
      IMMDevice dev;
      int hr = en.GetDefaultAudioEndpoint(0, 1, out dev);
      if (hr != 0) throw new Exception("endpoint hr=0x" + hr.ToString("X8"));
      Guid iid = typeof(IAudioEndpointVolume).GUID;
      object o;
      hr = dev.Activate(ref iid, 1, IntPtr.Zero, out o);
      if (hr != 0) throw new Exception("activate hr=0x" + hr.ToString("X8"));
      _ep = (IAudioEndpointVolume)o;
      return _ep;
    }
    public static float Get() { float v; Ep().GetMasterVolumeLevelScalar(out v); return v; }
    public static void Set(float v) { if (v < 0f) v = 0f; if (v > 1f) v = 1f; Ep().SetMasterVolumeLevelScalar(v, IntPtr.Zero); }
    public static bool GetMute() { bool m; Ep().GetMute(out m); return m; }
    public static void SetMute(bool m) { Ep().SetMute(m, IntPtr.Zero); }
    public static void Step(float delta) { Set(Get() + delta); }
  }
}
'@
  Add-Type -TypeDefinition $volSrc -Language CSharp
  $null = [MrAudio.Vol]::Get()
  $script:VolOk = $true
  Log 'volume control: ok'
} catch {
  Log ('volume control unavailable: ' + $_.Exception.Message)
}

# ---------- session manager ----------
$script:Mgr = $null
$script:MgrAt = [DateTime]::MinValue

function Get-Manager {
  $age = ([DateTime]::Now - $script:MgrAt).TotalSeconds
  if ($script:Mgr -and $age -lt 45) { return $script:Mgr }
  $op = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()
  $script:Mgr = Await $op ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
  $script:MgrAt = [DateTime]::Now
  return $script:Mgr
}

function Get-LiveSession {
  param([string]$Id)
  $mgr = Get-Manager
  $list = $mgr.GetSessions()
  if ($Id) {
    foreach ($s in $list) { if ($s.SourceAppUserModelId -eq $Id) { return $s } }
    return $null
  }
  if ($list.Count -gt 0) { return $mgr.GetCurrentSession() }
  return $null
}

function Convert-PlaybackStatus($value) {
  switch ([int64]$value) {
    4 { 'playing' }
    5 { 'paused' }
    3 { 'stopped' }
    2 { 'changing' }
    1 { 'opened' }
    default { 'closed' }
  }
}

function Get-MediaProps($session) {
  try {
    return Await ($session.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
  } catch {
    return $null
  }
}

function Get-ArtKey($props, [string]$app) {
  if (-not $props) { return $null }
  $raw = $app + '|' + $props.Title + '|' + $props.Artist + '|' + $props.AlbumTitle
  $md5 = [System.Security.Cryptography.MD5]::Create()
  $hash = $md5.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($raw))
  return ([System.BitConverter]::ToString($hash) -replace '-', '').ToLower()
}

function Build-Status([string]$Id) {
  $result = [ordered]@{
    ok          = $true
    ts          = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    hasSession  = $false
    sessions    = @()
    volume      = $null
    muted       = $null
  }

  if ($script:VolOk) {
    try {
      $result.volume = [math]::Round([double][MrAudio.Vol]::Get(), 4)
      $result.muted = [MrAudio.Vol]::GetMute()
    } catch {
      $script:VolOk = $false
    }
  }

  $mgr = Get-Manager
  $list = @($mgr.GetSessions())
  $cur = $null
  if ($Id) {
    foreach ($s in $list) {
      if ($s.SourceAppUserModelId -eq $Id) { $cur = $s; break }
    }
  }
  if (-not $cur) {
    try { $cur = $mgr.GetCurrentSession() } catch { $cur = $null }
  }

  $sessions = @()
  foreach ($s in $list) {
    $info = [ordered]@{
      id     = $s.SourceAppUserModelId
      status = 'closed'
    }
    try { $info.status = Convert-PlaybackStatus $s.GetPlaybackInfo().PlaybackStatus } catch { }
    try {
      $p = Get-MediaProps $s
      if ($p) {
        $info.title = $p.Title
        $info.artist = $p.Artist
      }
    } catch { }
    $sessions += [pscustomobject]$info
  }
  $result.sessions = $sessions

  if (-not $cur) { return $result }

  $props = Get-MediaProps $cur
  $playback = $null
  try { $playback = $cur.GetPlaybackInfo() } catch { }
  $timeline = $null
  try { $timeline = $cur.GetTimelineProperties() } catch { }
  $controls = $null
  if ($playback) { $controls = $playback.Controls }

  $statusText = 'closed'
  if ($playback) { $statusText = Convert-PlaybackStatus $playback.PlaybackStatus }

  $title = ''
  $artist = ''
  $album = ''
  if ($props) {
    $title = $props.Title
    $artist = $props.Artist
    $album = $props.AlbumTitle
  }

  $result.hasSession = $true
  $result.sessionId = $cur.SourceAppUserModelId
  $result.app = $cur.SourceAppUserModelId
  $result.title = $title
  $result.artist = $artist
  $result.album = $album
  $result.status = $statusText
  $result.artKey = Get-ArtKey $props $cur.SourceAppUserModelId

  if ($timeline) {
    $startMs = [double]$timeline.StartTime.TotalMilliseconds
    $endMs = [double]$timeline.EndTime.TotalMilliseconds
    $posMs = [double]$timeline.Position.TotalMilliseconds
    $result.positionMs = [math]::Max(0, [math]::Round($posMs - $startMs))
    $result.durationMs = [math]::Max(0, [math]::Round($endMs - $startMs))
    $result.minSeekMs = [math]::Round([double]$timeline.MinSeekTime.TotalMilliseconds)
    $result.maxSeekMs = [math]::Round([double]$timeline.MaxSeekTime.TotalMilliseconds)
  }

  if ($controls) {
    $result.canToggle = [bool]$controls.IsPlayPauseToggleEnabled
    $result.canPlay = [bool]$controls.IsPlayEnabled
    $result.canPause = [bool]$controls.IsPauseEnabled
    $result.canNext = [bool]$controls.IsNextEnabled
    $result.canPrev = [bool]$controls.IsPreviousEnabled
    $result.canSeek = [bool]$controls.IsPlaybackPositionEnabled
    $result.canShuffle = [bool]$controls.IsShuffleEnabled
    $result.canRepeat = [bool]$controls.IsRepeatEnabled
    $result.canStop = [bool]$controls.IsStopEnabled
  }

  if ($playback) {
    try {
      if ($null -ne $playback.IsShuffleActive) { $result.shuffle = [bool]$playback.IsShuffleActive }
    } catch { }
    try {
      if ($null -ne $playback.AutoRepeatMode) { $result.repeat = [int]$playback.AutoRepeatMode }
    } catch { }
    try {
      $rate = $playback.PlaybackRate
      if ($null -ne $rate) { $result.rate = [double]$rate }
    } catch { }
  }

  return $result
}

function Get-ArtPayload {
  param([string]$Id)
  $session = Get-LiveSession -Id $Id
  if (-not $session) { return [ordered]@{ ok = $false; code = 'NO_SESSION' } }
  $props = Get-MediaProps $session
  if (-not $props) { return [ordered]@{ ok = $false; code = 'NO_SESSION' } }
  $key = Get-ArtKey $props $session.SourceAppUserModelId
  if (-not $props.Thumbnail) { return [ordered]@{ ok = $false; code = 'NO_ART'; artKey = $key } }

  try {
    $rs = Await ($props.Thumbnail.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
    $net = $script:asStreamRead.Invoke($null, @($rs))
    $ms = New-Object System.IO.MemoryStream
    $net.CopyTo($ms)
    $bytes = $ms.ToArray()
    $ms.Dispose()
    return [ordered]@{
      ok     = $true
      artKey = $key
      data   = [System.Convert]::ToBase64String($bytes)
    }
  } catch {
    return [ordered]@{ ok = $false; code = 'ART_FAILED'; message = $_.Exception.Message }
  }
}

function Invoke-Action {
  param($Request)
  $action = [string]$Request.action
  $id = $Request.sessionId
  $value = $Request.value

  # volume / mute do not need a media session
  if ($action -eq 'volume' -or $action -eq 'volumeUp' -or $action -eq 'volumeDown' -or $action -eq 'mute') {
    if (-not $script:VolOk) { return [ordered]@{ ok = $false; code = 'VOLUME_UNAVAILABLE' } }
    try {
      switch ($action) {
        'volume' { [MrAudio.Vol]::Set([float]$value) }
        'volumeUp' { [MrAudio.Vol]::Step(0.05) }
        'volumeDown' { [MrAudio.Vol]::Step(-0.05) }
        'mute' {
          if ($null -ne $value -and "$value" -ne '') { [MrAudio.Vol]::SetMute([bool]$value) }
          else { [MrAudio.Vol]::SetMute(-not [MrAudio.Vol]::GetMute()) }
        }
      }
      return [ordered]@{ ok = $true; volume = [math]::Round([double][MrAudio.Vol]::Get(), 4); muted = [MrAudio.Vol]::GetMute() }
    } catch {
      return [ordered]@{ ok = $false; code = 'VOLUME_FAILED'; message = $_.Exception.Message }
    }
  }

  $session = Get-LiveSession -Id $id
  if (-not $session) { return [ordered]@{ ok = $false; code = 'NO_SESSION' } }

  try {
    $accepted = $false
    switch ($action) {
      'toggle' { $accepted = Await ($session.TryTogglePlayPauseAsync()) ([bool]) }
      'play' { $accepted = Await ($session.TryPlayAsync()) ([bool]) }
      'pause' { $accepted = Await ($session.TryPauseAsync()) ([bool]) }
      'next' { $accepted = Await ($session.TrySkipNextAsync()) ([bool]) }
      'prev' { $accepted = Await ($session.TrySkipPreviousAsync()) ([bool]) }
      'stop' { $accepted = Await ($session.TryStopAsync()) ([bool]) }
      'seek' {
        $ms = [double]$value
        $ticks = [long]($ms * 10000)
        $accepted = Await ($session.TryChangePlaybackPositionAsync($ticks)) ([bool])
      }
      'shuffle' {
        $info = $session.GetPlaybackInfo()
        $target = $true
        if ($null -ne $info.IsShuffleActive) { $target = -not [bool]$info.IsShuffleActive }
        if ($Request.target -eq 'on') { $target = $true }
        if ($Request.target -eq 'off') { $target = $false }
        if ($null -ne $value -and "$value" -ne '') { $target = [bool]$value }
        $accepted = Await ($session.TryChangeShuffleActiveAsync($target)) ([bool])
      }
      'repeat' {
        $info = $session.GetPlaybackInfo()
        $current = 0
        if ($null -ne $info.AutoRepeatMode) { $current = [int]$info.AutoRepeatMode }
        $mode = ($current + 1) % 3
        if ($null -ne $value -and "$value" -ne '') { $mode = [int]$value }
        $enum = [Windows.Media.Playback.MediaPlaybackAutoRepeatMode]$mode
        $accepted = Await ($session.TryChangeAutoRepeatModeAsync($enum)) ([bool])
      }
      default { return [ordered]@{ ok = $false; code = 'UNKNOWN_ACTION'; action = $action } }
    }
    return [ordered]@{ ok = $true; result = [bool]$accepted }
  } catch {
    return [ordered]@{ ok = $false; code = 'ACTION_FAILED'; message = $_.Exception.Message }
  }
}

# ---------- control channel ----------
$tcp = $null
for ($i = 0; $i -lt 40; $i++) {
  try {
    $tcp = New-Object System.Net.Sockets.TcpClient
    $tcp.Connect('127.0.0.1', $Port)
    break
  } catch {
    $tcp = $null
    Start-Sleep -Milliseconds 250
  }
}
if (-not $tcp) {
  Log 'cannot reach control port, exiting'
  exit 2
}
Log ('connected to control port ' + $Port)

$stream = $tcp.GetStream()
# 服务端每 25 秒发一次 ping；超过 90 秒没有任何请求，说明控制端已经消失，自行退出避免留下孤儿进程
$stream.ReadTimeout = 90000
$reader = New-Object System.IO.StreamReader($stream, (New-Object System.Text.UTF8Encoding $false))
$writer = New-Object System.IO.StreamWriter($stream, (New-Object System.Text.UTF8Encoding $false))
$writer.AutoFlush = $true

try {
  while ($true) {
    try {
      $line = $reader.ReadLine()
    } catch {
      Log 'idle timeout, exiting'
      break
    }
    if ($null -eq $line) { break }
    if ($line.Trim().Length -eq 0) { continue }

    $request = $null
    try { $request = $line | ConvertFrom-Json } catch {
      $writer.WriteLine('{"ok":false,"code":"BAD_REQUEST"}')
      continue
    }

    $id = $request.id
    $payload = $null
    try {
      switch ([string]$request.cmd) {
        'status' { $payload = Build-Status -Id ([string]$request.sessionId) }
        'art' { $payload = Get-ArtPayload -Id $request.sessionId }
        'action' { $payload = Invoke-Action $request }
        'ping' { $payload = [ordered]@{ ok = $true; pong = $true } }
        default { $payload = [ordered]@{ ok = $false; code = 'UNKNOWN_CMD' } }
      }
    } catch {
      $payload = [ordered]@{ ok = $false; code = 'AGENT_ERROR'; message = $_.Exception.Message }
    }

    $response = [ordered]@{ id = $id; ok = [bool]$payload.ok }
    foreach ($k in $payload.Keys) { if ($k -ne 'ok') { $response[$k] = $payload[$k] } }

    try {
      $writer.WriteLine(($response | ConvertTo-Json -Depth 6 -Compress))
    } catch {
      $writer.WriteLine('{"ok":false,"code":"SERIALIZE_ERROR"}')
    }
  }
} finally {
  try { $tcp.Close() } catch { }
  Log 'control channel closed'
}
