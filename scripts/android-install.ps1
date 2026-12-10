param(
  [string]$DeviceId,
  [string]$ApkPath
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path $PSScriptRoot -Parent
$bundledSdk = Join-Path (Split-Path $projectRoot -Parent) 'node_modules/.cache/android-toolchain/sdk'
$sdkCandidates = @($env:ANDROID_HOME, $env:ANDROID_SDK_ROOT, $bundledSdk, "$env:LOCALAPPDATA/Android/Sdk")
$adbExe = $null
foreach ($sdk in $sdkCandidates) {
  if ($sdk -and (Test-Path (Join-Path $sdk 'platform-tools/adb.exe'))) {
    $adbExe = Join-Path $sdk 'platform-tools/adb.exe'
    break
  }
}
if (!$adbExe) { throw 'Android SDK platform-tools not found. Set ANDROID_HOME to your SDK directory.' }

function Invoke-Adb {
  $output = & $adbExe @args
  if ($LASTEXITCODE -ne 0) { throw "adb failed: $($args -join ' ')" }
  return $output
}

$devices = @(Invoke-Adb devices | Select-String '^([^\s]+)\s+device$' | ForEach-Object { $_.Matches[0].Groups[1].Value })
if (!$DeviceId) {
  if ($devices.Count -ne 1) { throw "Connect one authorized device, or pass -DeviceId. Ready devices: $($devices -join ', ')" }
  $DeviceId = $devices[0]
}
if ($devices -notcontains $DeviceId) { throw "Device $DeviceId is not ready. Start your emulator, or enable USB debugging and authorize this PC on the phone." }

if (!$ApkPath) {
  $abi = ((Invoke-Adb -s $DeviceId shell getprop ro.product.cpu.abi) -join '').Trim()
  if ($abi -notin @('arm64-v8a', 'x86_64')) { throw "No tested build for ABI $abi. Supply -ApkPath explicitly." }
  $version = (Get-Content (Join-Path $projectRoot 'package.json') -Raw | ConvertFrom-Json).version
  $ApkPath = Join-Path $projectRoot "dist/lx-flow-music-mobile-v$version-$abi.apk"
}
$resolvedApk = (Resolve-Path -LiteralPath $ApkPath).Path
Write-Host "Installing $resolvedApk on $DeviceId (preserving app data)..."
Invoke-Adb -s $DeviceId install -r $resolvedApk
Invoke-Adb -s $DeviceId shell am force-stop com.lxflow.music.mobile
Invoke-Adb -s $DeviceId shell am start -n com.lxflow.music.mobile/com.lxnetease.music.mobile.MainActivity
Write-Host 'Ready. Existing playlists and preferences are retained.'
