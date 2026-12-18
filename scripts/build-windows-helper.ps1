# WP-D1 / #335 (Refs #153) — Windows PAC sandbox helper 构建脚本（MSVC x64，生产版）。
#
# 用途：从 src/windows-sandbox/windows-sandbox-helper.cpp 构建 helper-win32-x64.exe。
#   - 默认输出到 src/windows-sandbox/（随包预编译产物位置）；
#   - CI 用 -OutDir <dir> 覆盖输出目录，从源码重建而不脏化工作树
#     （同 Linux 侧 scripts/build-linux-sandbox-helper.sh 的 --out 口径）。
#
# 用法：
#   pwsh -File scripts/build-windows-helper.ps1
#   pwsh -File scripts/build-windows-helper.ps1 -OutDir C:\some\outdir
#
# 结束向 stdout 打印产物 sha256（小写 hex，最后一行；PowerShell Get-FileHash）。
#
# 决定论（/Brepro）：链接参数含 /Brepro——剥离 PE 头时间戳等易变字段，
# 同一源码＋同一工具链重建可逐字节一致；这是 CI「由源码重建并校验 sha256」
# 供应链口径（同 Linux 选项 A）的前提。工具链版本本身仍须一致（CI 锁 windows-latest）。
#
# 编译形态沿用 .github/workflows/wp-d0-windows-357.yml 已验证的调用：
# vswhere 定位 VS → vcvars64.bat 导入 Developer Command Prompt 环境 → cmd /c 内 cl 编译。
# CI 实证（PR #335 集成分支 run 50335017463，windows-latest）：内联 cmd /c 形态下
# cmd 的引号剥离把源文件参数吞掉（cl D8003 missing source filename，exit 2）。
# 故改用临时 .bat 回退方案：vcvars 与 cl 为 bat 内各自独立的命令行，无跨 cmd 引号
# 嵌套；含空格路径（如 vcvars 所在的 Program Files）在 bat 内一律整参数双引号。
# vcvars 保留 >nul（同 yml 形态，仅抑制环境横幅；失败由 errorlevel 捕获）；
# cl 输出不重定向（完整保留进 CI 日志）。

[CmdletBinding()]
param(
  [string]$OutDir = ''
)

$ErrorActionPreference = 'Stop'

if ($env:OS -ne 'Windows_NT') {
  throw 'This script must run on Windows with MSVC x64 tools (Linux builds use scripts/build-linux-sandbox-helper.sh).'
}

# ---- 定位仓库根与源文件（不依赖调用方 CWD）----
$scriptDir = $PSScriptRoot
if (-not $scriptDir) { $scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path }
if (-not $scriptDir) { throw 'cannot determine script directory; run via pwsh -File' }
$repoRoot = Split-Path -Parent $scriptDir
$src = Join-Path $repoRoot 'src\windows-sandbox\windows-sandbox-helper.cpp'
if (-not (Test-Path -LiteralPath $src)) { throw "helper source not found: $src" }

# ---- 输出目录：默认 src\windows-sandbox（入库产物位置）；-OutDir 可覆盖 ----
if ([string]::IsNullOrWhiteSpace($OutDir)) {
  $OutDir = Join-Path $repoRoot 'src\windows-sandbox'
}
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$OutDir = (Resolve-Path -LiteralPath $OutDir).Path
$exeOut = Join-Path $OutDir 'helper-win32-x64.exe'

# ---- vswhere 定位带 MSVC x64 工具的 VS（与 wp-d0-windows-357.yml 同款）----
$vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
if (-not (Test-Path -LiteralPath $vswhere)) {
  throw 'vswhere not found (install Visual Studio with the C++ toolchain)'
}
$vs = & $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath | Select-Object -First 1
if (-not $vs) { throw 'Visual Studio with MSVC x64 tools not found' }
$vcvars = Join-Path $vs 'VC\Auxiliary\Build\vcvars64.bat'
if (-not (Test-Path -LiteralPath $vcvars)) { throw "vcvars64.bat not found: $vcvars" }

# ---- 中间 obj 放临时目录（结束后清理），不污染源码目录 ----
$objDir = Join-Path $env:TEMP ('wpd-helper-obj-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $objDir | Out-Null

try {
  # 导入 Developer Command Prompt 环境后编译：临时 .bat 回退方案（见文件头 CI 实证注）。
  # 旗标（任务契约固定）：/nologo /EHsc /O2 /MT /utf-8 /W3 /D NDEBUG /D WINVER=0x0A00 /D _WIN32_WINNT=0x0A00
  #   /MT   静态链接 CRT（产物不依赖 VC redist，与 Linux static helper 同口径）
  #   /utf-8 源文件按 UTF-8 解释（源码含中文注释）
  #   /Brepro 链接期剥离时间戳等易变字段 → 决定论重建（CI sha256 校验前提）
  # 链接库：userenv.lib（CreateAppContainerProfileW/DeleteAppContainerProfileW）
  #         advapi32.lib（ConvertSidToStringSidW/FreeSid）；kernel32 由默认链接提供。
  # bat 文件名含 $PID＋随机数（叠加 objDir 的 GUID），并发运行不碰撞。
  $batName = 'wpd-helper-build-' + $PID + '-' + (Get-Random -Maximum 1000000) + '.bat'
  $batPath = Join-Path $objDir $batName
  $batLines = @(
    '@echo off',
    ('call "{0}" >nul' -f $vcvars),
    'if errorlevel 1 exit /b 1',
    ('cl /nologo /EHsc /O2 /MT /utf-8 /W3 /D NDEBUG /D WINVER=0x0A00 /D _WIN32_WINNT=0x0A00 "/Fo:{0}\windows-sandbox-helper.obj" "/Fe:{1}" /link /Brepro userenv.lib advapi32.lib "{2}"' -f $objDir, $exeOut, $src),
    'exit /b %ERRORLEVEL%'
  )
  # UTF-8 无 BOM 写盘（cmd 与 PS 5.1/7 兼容；bat 内容为纯 ASCII 命令＋runner 路径）。
  $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($batPath, (($batLines -join "`r`n") + "`r`n"), $utf8NoBom)
  # cmd /c call <bat>：bat 路径作为 PowerShell 单一参数传递（含空格时自动加引号），
  # 不引入嵌套引号；bat 内 exit /b %ERRORLEVEL% 将 cl 退出码经 cmd /c 传回。
  cmd /c call $batPath
  if ($LASTEXITCODE -ne 0) { throw "build failed: vcvars/cl exit code $LASTEXITCODE (see cl output above)" }
} finally {
  # 清理临时 obj 目录与其中的 .bat（best-effort）。
  Remove-Item -LiteralPath $objDir -Recurse -Force -ErrorAction SilentlyContinue
}

if (-not (Test-Path -LiteralPath $exeOut)) { throw "build did not produce $exeOut" }

$item = Get-Item -LiteralPath $exeOut
Write-Host ("built: {0} ({1} bytes)" -f $item.FullName, $item.Length)

# ---- 产物 sha256（stdout 最后一行，小写 hex；CI 与 SHA256SUMS 回提据此比对）----
$hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $exeOut).Hash.ToLowerInvariant()
Write-Output $hash
