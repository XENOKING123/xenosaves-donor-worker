<#
  build-windows.ps1 - build the XenoSaves PS5 worker ELFs on Windows, with no admin rights.

  Based on GarlicTransfer / garlic-worker by earthonion (GPL-3.0), modified by XenoSaves.

  What it builds (both are cross-compiled PS5 payloads; nothing here ever runs or sends them):
    local  - the XenoSaves local helper, from ps5-worker\            -> dist\xeno-ps5-worker.elf
    donor  - the XenoSaves donor worker, from ps5-worker\donor\       -> dist\xeno-donor-worker.elf

  Tools (each is downloaded into its own new directory under -ToolchainDir, hash-verified BEFORE it is
  unpacked, and never installed or added to the system PATH; PATH is changed only inside this process):
    1. ps5-payload-dev SDK v0.50           (pinned SHA-256, same pin as toolchain-provenance.json)
    2. LLVM/Clang 19.1.7 for Windows       (official llvm-project release, the version the pins call for)
    3. w64devkit 2.12.1                    (portable GNU make + busybox sh; used as a plain archive)
  The w64devkit download is a self-extracting 7z file. It is NEVER started: Windows' own tar.exe reads
  it as an archive. The LLVM and SDK archives are read the same way.

  Why a wrapper: the SDK's bin\prospero-clang is a bash script that needs llvm-config and a Unix layout, and its
  win\prospero-clang.cmd cannot take arguments such as -std=gnu11 (cmd.exe splits them at "="). This script
  writes a small POSIX sh equivalent of bin\prospero-clang for the make tool's busybox sh. The wrapper passes
  the same flags as the SDK script, plus "-Wl,--hash-style=gnu": the SDK's Linux linker script does that, the
  Windows prospero-lld.exe does not. With that flag the Windows toolchain reproduces upstream's prebuilt
  garlic-local-worker.elf byte for byte (checked 2026-12-17, see ps5-worker/donor/XENO-CHANGES.md).

  Usage (PowerShell 5.1 or 7):
    powershell -ExecutionPolicy Bypass -File ps5-worker\build-windows.ps1 [-Target local|donor|both]
        [-ToolchainDir <dir>] [-OutDir <dir>] [-NoDownload] [-AllowSourceDrift]
        [-ServerHost <host> -ServerPort <port>]      # donor only: compiled-in defaults, config.ini still wins
#>
[CmdletBinding()]
param(
    [ValidateSet('local', 'donor', 'both')] [string]$Target = 'both',
    [string]$ToolchainDir = (Join-Path $env:LOCALAPPDATA 'xeno-ps5-toolchain'),
    [string]$OutDir = '',
    [switch]$NoDownload,
    [switch]$AllowSourceDrift,
    [string]$ServerHost = '',
    [int]$ServerPort = 80
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch { }

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not $OutDir) { $OutDir = Join-Path $here 'dist' }
if ($ToolchainDir -match '\s') { throw "ToolchainDir must not contain spaces (GNU make cannot handle them): $ToolchainDir" }
$nodeExe = (Get-Command node -ErrorAction SilentlyContinue).Source

# ---- pinned downloads ------------------------------------------------------------------------------------------
$assets = @(
    @{ key = 'sdk';  file = 'ps5-payload-sdk-v0.50.zip';
       url = 'https://github.com/ps5-payload-dev/sdk/releases/download/v0.50/ps5-payload-sdk.zip';
       sha256 = '2993a69e52fea04a32bf1753318fc60b3f918ab635bdf946870e7d1849557bb2'; bytes = 8839112; kind = 'zip' },
    @{ key = 'llvm'; file = 'clang+llvm-19.1.7-x86_64-pc-windows-msvc.tar.xz';
       url = 'https://github.com/llvm/llvm-project/releases/download/llvmorg-19.1.7/clang+llvm-19.1.7-x86_64-pc-windows-msvc.tar.xz';
       # GitHub shows no digest for this 2025 release asset, so this value was recorded from the official download
       # over HTTPS (trust on first use); every later run is checked against it.
       sha256 = 'b4557b4f012161f56a2f5d9e877ab9635cafd7a08f7affe14829bd60c9d357f0'; bytes = 845236708; kind = 'tar' },
    @{ key = 'make'; file = 'w64devkit-x64-2.12.1.7z.exe';
       url = 'https://github.com/skeeto/w64devkit/releases/download/v2.12.1/w64devkit-x64-2.12.1.7z.exe';
       sha256 = '4b83a2d99084cd47a63d7845cfcf6cb21423a2b941ef59f7b17d152d82e3333a'; bytes = 69548888; kind = 'tar' }
)
$bsdtar = Join-Path $env:SystemRoot 'System32\tar.exe'
if (-not (Test-Path $bsdtar)) { throw 'Windows tar.exe (bsdtar) not found; it ships with Windows 10 1803 and later.' }

function Get-Sha256([string]$path) { (Get-FileHash -Algorithm SHA256 -LiteralPath $path).Hash.ToLowerInvariant() }

foreach ($a in $assets) {
    $dl = Join-Path $ToolchainDir ($a.key + '-dl')
    $archive = Join-Path $dl $a.file
    if (-not (Test-Path -LiteralPath $archive)) {
        if ($NoDownload) { throw "missing $archive and -NoDownload was given" }
        if (Test-Path -LiteralPath $dl) { throw "$dl exists but does not hold $($a.file); remove it by hand or pick another -ToolchainDir" }
        New-Item -ItemType Directory -Path $dl | Out-Null
        Write-Host "downloading $($a.file) ($($a.bytes) bytes) from $($a.url)"
        Invoke-WebRequest -UseBasicParsing -Uri $a.url -OutFile $archive
    }
    $actual = Get-Sha256 $archive
    if ($actual -ne $a.sha256) { throw "SHA-256 mismatch for $($a.file): expected $($a.sha256), got $actual. Nothing was unpacked." }
    $a.archive = $archive
    $a.dir = Join-Path $ToolchainDir $a.key
    if (-not (Test-Path -LiteralPath $a.dir)) {
        New-Item -ItemType Directory -Path $a.dir | Out-Null
        Write-Host "unpacking $($a.file) into $($a.dir)"
        if ($a.kind -eq 'zip') { Expand-Archive -LiteralPath $archive -DestinationPath $a.dir }
        else {
            Push-Location $a.dir
            try { & $bsdtar -xf $archive; if ($LASTEXITCODE -ne 0) { throw "tar failed for $($a.file)" } } finally { Pop-Location }
        }
    }
}
$sdk  = Join-Path $ToolchainDir 'sdk\ps5-payload-sdk'
$llvm = Join-Path $ToolchainDir 'llvm\clang+llvm-19.1.7-x86_64-pc-windows-msvc\bin'
$mk   = Join-Path $ToolchainDir 'make\w64devkit\bin'
foreach ($p in @("$llvm\clang.exe", "$llvm\ld.lld.exe", "$llvm\llvm-strip.exe", "$mk\make.exe", "$mk\sh.exe", "$sdk\win\prospero-lld.exe", "$sdk\target\lib\crt1.o")) {
    if (-not (Test-Path -LiteralPath $p)) { throw "toolchain incomplete, missing $p" }
}
$sdkFwd = $sdk -replace '\\', '/'

# ---- wrapper: POSIX sh equivalent of the SDK's bin/prospero-clang ------------------------------------------------
$wrapDir = Join-Path $ToolchainDir 'wrappers'
if (-not (Test-Path $wrapDir)) { New-Item -ItemType Directory -Path $wrapDir | Out-Null }
$wrapper = @'
#!/bin/sh
# Equivalent of ps5-payload-sdk/bin/prospero-clang (v0.50) for Windows, run by busybox sh.
# Same flag set as the SDK script; "-Wl,--hash-style=gnu" stands in for the SDK's Linux prospero-lld script.
SDK="$PS5_PAYLOAD_SDK"
HB="$SDK/target/user/homebrew"
LIBS_CRT="$SDK/target/lib/crt1.o"
LIBS_C="-lc"
LIBS_DEPS="-lSceLibcInternal -lSceNet"
LIBS_KERN="-lkernel_web"
TU=""
for ARG in "$@"; do
  case "$ARG" in
    -nostdlibc|-nodefaultlibs) LIBS_C=""; LIBS_DEPS=""; LIBS_KERN="" ;;
    -lkernel|-lkernel_sys|-lkernel_web) LIBS_KERN="" ;;
    -nostartfiles|-c|-shared) LIBS_CRT="" ;;
  esac
  case "$ARG" in
    -*) ;;
    *) TU="$ARG" ;;
  esac
done
if [ -z "$TU" ]; then LIBS_CRT=""; LIBS_C=""; LIBS_DEPS=""; LIBS_KERN=""; fi
exec clang \
  --start-no-unused-arguments \
  -target x86_64-sie-ps5 \
  -fvisibility-nodllstorageclass=default \
  -isysroot "$SDK" \
  -isystem "$SDK/target/include" \
  -L "$SDK/target/lib" \
  -L "$HB/lib" \
  -fno-stack-protector -fno-plt -femulated-tls \
  $LIBS_C \
  --end-no-unused-arguments \
  "$@" \
  --start-no-unused-arguments \
  --sysroot "$SDK" \
  -Wl,--hash-style=gnu \
  $LIBS_CRT $LIBS_KERN $LIBS_DEPS \
  --end-no-unused-arguments
'@
$wrapperPath = Join-Path $wrapDir 'prospero-clang'
[IO.File]::WriteAllText($wrapperPath, ($wrapper -replace "`r`n", "`n"), (New-Object Text.UTF8Encoding($false)))
$wrapperFwd = $wrapperPath -replace '\\', '/'

# ---- build ------------------------------------------------------------------------------------------------------
if (-not (Test-Path $OutDir)) { New-Item -ItemType Directory -Path $OutDir | Out-Null }
$savedPath = $env:PATH
$savedSdk = $env:PS5_PAYLOAD_SDK

function Invoke-Native([string]$exe, [string]$arguments, [string]$workDir, [string]$logFile) {
    $out = [IO.Path]::GetTempFileName(); $err = [IO.Path]::GetTempFileName()
    try {
        $p = Start-Process -FilePath $exe -ArgumentList $arguments -WorkingDirectory $workDir -NoNewWindow -Wait -PassThru -RedirectStandardOutput $out -RedirectStandardError $err
        foreach ($f in @($out, $err)) {
            $text = Get-Content -LiteralPath $f -Raw
            if ($text) { Add-Content -LiteralPath $logFile -Value $text }
        }
        return $p.ExitCode
    } finally { Remove-Item -LiteralPath $out, $err -ErrorAction SilentlyContinue }
}

function Read-HashList([string]$file) {
    $map = @{}
    foreach ($line in Get-Content -LiteralPath $file) {
        if ($line -match '^([0-9a-f]{64}) {1,2}\*?(.+)$') { $map[$Matches[2]] = $Matches[1] }
    }
    return $map
}

function Build-One([string]$name, [string]$srcRoot, [string]$outName, [string[]]$extraMake) {
    $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    $stage = Join-Path $ToolchainDir "build\$name-$stamp"
    New-Item -ItemType Directory -Path $stage -Force | Out-Null
    Copy-Item -LiteralPath (Join-Path $srcRoot 'src') -Destination (Join-Path $stage 'src') -Recurse
    Copy-Item -LiteralPath (Join-Path $srcRoot 'Makefile') -Destination $stage
    $log = Join-Path $stage 'build.log'
    Set-Content -LiteralPath $log -Value "build $name $stamp"

    # the staged sources must be exactly the files whose hashes the repository records
    $expected = Read-HashList (Join-Path $srcRoot 'XENO-SOURCES.sha256')
    $drift = @()
    foreach ($rel in $expected.Keys) {
        $f = Join-Path $stage $rel
        if (-not (Test-Path -LiteralPath $f)) { $drift += "missing: $rel"; continue }
        if ((Get-Sha256 $f) -ne $expected[$rel]) { $drift += "changed: $rel" }
    }
    Add-Content -LiteralPath $log -Value ("source hash check against XENO-SOURCES.sha256: " + $(if ($drift.Count) { 'DRIFT ' + ($drift -join '; ') } else { "all $($expected.Count) files match" }))
    if ($drift.Count -and -not $AllowSourceDrift) { throw "$name sources differ from XENO-SOURCES.sha256 ($($drift -join '; ')); pass -AllowSourceDrift to build anyway." }

    $env:PS5_PAYLOAD_SDK = $sdkFwd
    $env:PATH = "$llvm;$sdk\win;$mk;$env:SystemRoot\System32;$env:SystemRoot"
    Add-Content -LiteralPath $log -Value ((& "$llvm\clang.exe" --version) -join "`n")
    Add-Content -LiteralPath $log -Value ((& "$llvm\llvm-strip.exe" --version | Select-Object -First 2) -join "`n")
    Add-Content -LiteralPath $log -Value ((& "$mk\make.exe" --version | Select-Object -First 1) -join "`n")
    Add-Content -LiteralPath $log -Value "SDK archive sha256 $($assets[0].sha256); LLVM archive sha256 $($assets[1].sha256); make archive sha256 $($assets[2].sha256)"
    $make = "PS5_PAYLOAD_SDK=$sdkFwd CC=$wrapperFwd STRIP=llvm-strip " + ($extraMake -join ' ')
    Add-Content -LiteralPath $log -Value "make $make"
    $rc = Invoke-Native "$mk\make.exe" $make $stage $log
    if ($rc -ne 0) { Copy-Item $log (Join-Path $OutDir "$outName.failed.build.log") -Force; throw "make failed for $name (exit $rc); see $log" }
    $elf = Join-Path $stage $outName
    if (-not (Test-Path -LiteralPath $elf)) { throw "make reported success but $elf does not exist" }
    $dest = Join-Path $OutDir $outName
    Copy-Item -LiteralPath $elf -Destination $dest -Force
    $hash = Get-Sha256 $dest
    [IO.File]::WriteAllText("$dest.sha256", "$hash *$outName`n", (New-Object Text.UTF8Encoding($false)))
    Copy-Item -LiteralPath $log -Destination (Join-Path $OutDir "$outName.build.log") -Force
    $env:PATH = $savedPath
    if ($nodeExe) {
        $audit = Join-Path $here 'donor\tools\xeno-elf-audit.cjs'
        $json = & $nodeExe $audit $dest --json
        [IO.File]::WriteAllText("$dest.audit.json", ($json -join "`n") + "`n", (New-Object Text.UTF8Encoding($false)))
    }
    Write-Host ("built {0}: {1} bytes, sha256 {2}" -f $outName, (Get-Item $dest).Length, $hash)
}

try {
    if ($Target -in 'local', 'both') { Build-One 'local' $here 'xeno-ps5-worker.elf' @() }
    if ($Target -in 'donor', 'both') {
        $extra = @("XENO_SERVER_PORT=$ServerPort")
        if ($ServerHost) { $extra += "XENO_SERVER_HOST=$ServerHost" }
        Build-One 'donor' (Join-Path $here 'donor') 'xeno-donor-worker.elf' $extra
    }
} finally {
    $env:PATH = $savedPath
    $env:PS5_PAYLOAD_SDK = $savedSdk
}
Write-Host "outputs are in $OutDir (not tracked by git). Nothing was run or sent to a console."
