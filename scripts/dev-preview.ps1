param(
  [ValidateSet('emulator', 'device')]
  [string]$Mode = 'emulator',
  [string]$AvdName = 'LXFlowPhone',
  [switch]$SkipInstall,
  [switch]$Rebuild,
  [switch]$NoMetroWindow
)

$ErrorActionPreference = 'Stop'

$mobileRoot = Split-Path -Parent $PSScriptRoot
$repoRoot = Split-Path -Parent $mobileRoot
$cachedToolchain = Join-Path $repoRoot 'node_modules\.cache\android-toolchain'

# 1. Resolve Android SDK & JDK 17 (prefer local cached toolchain if present)
$sdk = if (Test-Path (Join-Path $cachedToolchain 'sdk')) {
  Join-Path $cachedToolchain 'sdk'
} elseif ($env:ANDROID_HOME -and (Test-Path $env:ANDROID_HOME)) {
  $env:ANDROID_HOME
} elseif ($env:ANDROID_SDK_ROOT -and (Test-Path $env:ANDROID_SDK_ROOT)) {
  $env:ANDROID_SDK_ROOT
} else {
  throw '未找到 Android SDK，请先配置 ANDROID_HOME 或保留 node_modules\.cache\android-toolchain\sdk'
}

$jdk = $null
$cachedJdkRoot = Join-Path $cachedToolchain 'jdk'
if (Test-Path $cachedJdkRoot) {
  $foundJdk = Get-ChildItem $cachedJdkRoot -Directory | Select-Object -First 1
  if ($foundJdk) { $jdk = $foundJdk.FullName }
}
if (-not $jdk -and $env:JAVA_HOME -and (Test-Path $env:JAVA_HOME)) {
  $jdk = $env:JAVA_HOME
}
if ($jdk) { $env:JAVA_HOME = $jdk }

$env:ANDROID_HOME = $sdk
$env:ANDROID_SDK_ROOT = $sdk
$env:ANDROID_USER_HOME = Join-Path $sdk 'user-home\.android'
$env:ANDROID_AVD_HOME = Join-Path $sdk 'user-home\.android\avd'
$env:GRADLE_USER_HOME = Join-Path $mobileRoot '.g'
$env:NO_FLIPPER = '1'
$env:PATH = "$(if ($jdk) { "$jdk\bin;" })$sdk\platform-tools;$sdk\emulator;$env:PATH"

$adb = Join-Path $sdk 'platform-tools\adb.exe'
$emulatorExe = Join-Path $sdk 'emulator\emulator.exe'
$avdManager = Join-Path $sdk 'cmdline-tools\19.0\bin\avdmanager.bat'

function Get-OnlineDevices {
  $lines = & $adb devices | Select-Object -Skip 1
  $devices = @()
  foreach ($line in $lines) {
    if ($line -match '^(\S+)\s+device\b') {
      $devices += $matches[1]
    }
  }
  return $devices
}

Write-Host "=== LX Flow Music 手机端实时预览 ($Mode) ===" -ForegroundColor Cyan

# 2. Ensure target device / emulator is online
$targetSerial = $null
if ($Mode -eq 'emulator') {
  $online = @(Get-OnlineDevices | Where-Object { $_ -like 'emulator-*' })
  if ($online.Count -gt 0) {
    $targetSerial = $online[0]
    Write-Host "[1/4] 检测到模拟器已在运行: $targetSerial" -ForegroundColor Green
  } else {
    $avds = @(& $emulatorExe -list-avds 2>$null)
    if ($avds -notcontains $AvdName) {
      Write-Host "[1/4] 正在自动创建 Android 15 虚拟手机 ($AvdName)..." -ForegroundColor Yellow
      New-Item -ItemType Directory -Force -Path $env:ANDROID_AVD_HOME | Out-Null
      'no' | & $avdManager create avd --force --name $AvdName --package 'system-images;android-35;google_apis;x86_64' --device 'pixel_6' | Out-Null
    }
    $avdDir = Join-Path $env:ANDROID_AVD_HOME "$AvdName.avd"
    if (Test-Path $avdDir) {
      Get-ChildItem $avdDir -Filter '*.lock' -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
    }
    $avdUserIni = Join-Path $avdDir 'emulator-user.ini'
    if (Test-Path (Split-Path $avdUserIni)) {
      $needPin = -not (Test-Path $avdUserIni)
      if (-not $needPin) {
        $iniText = Get-Content $avdUserIni -Raw -ErrorAction SilentlyContinue
        if ($iniText -match 'window\.x\s*=\s*(-?\d+)' -and ([int]$matches[1] -lt 0 -or [int]$matches[1] -gt 1400)) {
          $needPin = $true
        }
      }
      if ($needPin) {
        @(
          'window.x = 120',
          'window.y = 60',
          'posture = 0'
        ) | Set-Content -Path $avdUserIni -Encoding ASCII
      }
    }
    Write-Host "[1/4] 正在启动虚拟手机 $AvdName（首次开机约 15~30 秒）..." -ForegroundColor Yellow
    Start-Process -FilePath $emulatorExe -WindowStyle Normal -ArgumentList @(
      '-avd', $AvdName,
      '-gpu', 'auto',
      '-no-boot-anim',
      '-netdelay', 'none',
      '-netspeed', 'full'
    ) | Out-Null

    $deadline = (Get-Date).AddSeconds(150)
    while ((Get-Date) -lt $deadline) {
      Start-Sleep -Seconds 2
      $online = @(Get-OnlineDevices | Where-Object { $_ -like 'emulator-*' })
      if ($online.Count -gt 0) {
        $cand = $online[0]
        $booted = ((& $adb -s $cand shell getprop sys.boot_completed 2>$null) -join '').Trim()
        if ($booted -eq '1') {
          $targetSerial = $cand
          break
        }
      }
    }
    if (-not $targetSerial) {
      throw '模拟器启动超时，请检查模拟器窗口状态后重试。'
    }
    Write-Host "[1/4] 虚拟手机已就绪: $targetSerial" -ForegroundColor Green
  }
} else {
  $online = @(Get-OnlineDevices | Where-Object { $_ -notlike 'emulator-*' })
  if ($online.Count -eq 0) {
    throw '未检测到 USB 调试真机。请用数据线连接手机、开启「开发者选项 → USB 调试」并在手机上点击允许调试。'
  }
  $targetSerial = $online[0]
  Write-Host "[1/4] 已连接真机: $targetSerial" -ForegroundColor Green
}

# 3. Port reverse & Metro bundler (Fast Refresh)
& $adb -s $targetSerial reverse tcp:8081 tcp:8081 | Out-Null

function Test-MetroRunning {
  try {
    $resp = Invoke-WebRequest -Uri 'http://127.0.0.1:8081/status' -TimeoutSec 2 -UseBasicParsing
    $text = if ($resp.Content -is [byte[]]) { [Text.Encoding]::UTF8.GetString($resp.Content) } else { [string]$resp.Content }
    return ($text -match 'packager-status:running')
  } catch {
    return $false
  }
}

$metroRunning = Test-MetroRunning

if ($metroRunning) {
  Write-Host '[2/4] Metro 热重载服务已在运行 (http://127.0.0.1:8081)' -ForegroundColor Green
} else {
  Write-Host '[2/4] 正在启动 Metro 热重载服务 (端口 8081)...' -ForegroundColor Yellow
  $rnCli = Join-Path $mobileRoot 'node_modules\react-native\cli.js'
  if ($NoMetroWindow) {
    Start-Process -FilePath 'node.exe' -ArgumentList "`"$rnCli`"", 'start', '--port', '8081' -WorkingDirectory $mobileRoot -WindowStyle Hidden | Out-Null
  } else {
    Start-Process -FilePath 'powershell.exe' -ArgumentList '-NoExit', '-Command', "Set-Location '$mobileRoot'; `$env:NO_FLIPPER='1'; node .\node_modules\react-native\cli.js start --port 8081" | Out-Null
  }
  $metroDeadline = (Get-Date).AddSeconds(45)
  while ((Get-Date) -lt $metroDeadline) {
    Start-Sleep -Seconds 1
    if (Test-MetroRunning) {
      $metroRunning = $true
      break
    }
  }
  if ($metroRunning) {
    Write-Host '[2/4] Metro 热重载服务已就绪！' -ForegroundColor Green
  } else {
    Write-Host '[2/4] Metro 仍在初始化，稍后在 App 内按两次 R 即可重载。' -ForegroundColor Yellow
  }
}

# 4. Build & install Debug APK for active ABI only
$debugPkg = 'com.lxflow.music.mobile.dev'
$mainActivity = "$debugPkg/com.lxnetease.music.mobile.MainActivity"
$installed = ((& $adb -s $targetSerial shell pm list packages $debugPkg 2>$null) -join '') -match [regex]::Escape($debugPkg)

if ($SkipInstall -and $installed) {
  Write-Host '[3/4] 已跳过重新编译安装，直接拉起已有 Debug 应用...' -ForegroundColor Green
} else {
  $abi = ((& $adb -s $targetSerial shell getprop ro.product.cpu.abi 2>$null) -join '').Trim()
  if (-not $abi) { $abi = if ($Mode -eq 'emulator') { 'x86_64' } else { 'arm64-v8a' } }
  $apkDir = Join-Path $mobileRoot 'android\app\build\outputs\apk\debug'
  $cachedApk = Get-ChildItem -Path $apkDir -Filter "*-$abi.apk" -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1

  if ($installed -and -not $Rebuild) {
    Write-Host '[3/4] 检测到设备已安装 Debug 应用，跳过编译直接拉起（如需重编请加 -Rebuild）...' -ForegroundColor Green
  } elseif ($cachedApk -and -not $Rebuild) {
    Write-Host "[3/4] 直接安装本地已编好的 Debug 安装包 ($($cachedApk.Name))..." -ForegroundColor Yellow
    & $adb -s $targetSerial install -r $cachedApk.FullName
    if ($LASTEXITCODE -ne 0) {
      throw "APK 安装失败 (exit code $LASTEXITCODE)"
    }
    Write-Host '[3/4] Debug 安装包安装完成！' -ForegroundColor Green
  } else {
    Write-Host "[3/4] 正在仅编译目标架构 ($abi) 的 Debug 安装包并安装到 $targetSerial..." -ForegroundColor Yellow
    Push-Location (Join-Path $mobileRoot 'android')
    try {
      $env:ANDROID_SERIAL = $targetSerial
      & .\gradlew.bat :app:installDebug "-PreactNativeArchitectures=$abi" --no-daemon
      if ($LASTEXITCODE -ne 0) {
        throw "Debug 安装失败 (exit code $LASTEXITCODE)"
      }
    } finally {
      Pop-Location
    }
    Write-Host '[3/4] Debug 安装包安装完成！' -ForegroundColor Green
  }
}

# 5. Launch App
Write-Host "[4/4] 正在打开 LX Flow Music (Debug) -> $targetSerial ..." -ForegroundColor Cyan
& $adb -s $targetSerial shell am start -n $mainActivity | Out-Null

Write-Host ''
Write-Host '已就绪！现在修改 mobile/src 下的任意界面或逻辑代码，保存后 1 秒内模拟器自动热刷新。' -ForegroundColor Green
Write-Host '提示：若需手动全量刷新，在模拟器窗口按两下 R，或点击 Metro 终端中的 r。' -ForegroundColor Gray
