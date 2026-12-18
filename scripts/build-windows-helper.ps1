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
# 含空格路径（如 vcvars 所在的 Program Files）按 yml 形态加引号；/Fo//Fe/源路径亦加引号
# （cmd 将中段引号原样传给 cl，cl 的 CRT 参数解析剥去分组引号）。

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
  # 导入 Developer Command Prompt 环境后编译（wp-d0-windows-357.yml 已验证形态）。
  # 旗标（任务契约固定）：/nologo /EHsc /O2 /MT /utf-8 /W3 /D NDEBUG /D WINVER=0x0A00 /D _WIN32_WINNT=0x0A00
  #   /MT   静态链接 CRT（产物不依赖 VC redist，与 Linux static helper 同口径）
  #   /utf-8 源文件按 UTF-8 解释（源码含中文注释）
  #   /Brepro 链接期剥离时间戳等易变字段 → 决定论重建（CI sha256 校验前提）
  # 链接库：userenv.lib（CreateAppContainerProfileW/DeleteAppContainerProfileW）
  #         advapi32.lib（ConvertSidToStringSidW/FreeSid）；kernel32 由默认链接提供。
  $clArgs = @(
    '/nologo', '/EHsc', '/O2', '/MT', '/utf-8', '/W3',
    '/D', 'NDEBUG',
    '/D', 'WINVER=0x0A00',
    '/D', '_WIN32_WINNT=0x0A00',
    ('"/Fo:{0}\windows-sandbox-helper.obj"' -f $objDir),
    ('"/Fe:{0}"' -f $exeOut),
    '/link', '/Brepro', 'userenv.lib', 'advapi32.lib',
    ('"{0}"' -f $src)
  ) -join ' '
  $cmd = "`"$vcvars`" >nul && cl $clArgs"
  cmd /c $cmd
  if ($LASTEXITCODE -ne 0) { throw "cl failed with exit code $LASTEXITCODE" }
} finally {
  Remove-Item -LiteralPath $objDir -Recurse -Force -ErrorAction SilentlyContinue
}

if (-not (Test-Path -LiteralPath $exeOut)) { throw "build did not produce $exeOut" }

$item = Get-Item -LiteralPath $exeOut
Write-Host ("built: {0} ({1} bytes)" -f $item.FullName, $item.Length)

# ---- 产物 sha256（stdout 最后一行，小写 hex；CI 与 SHA256SUMS 回提据此比对）----
$hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $exeOut).Hash.ToLowerInvariant()
Write-Output $hash