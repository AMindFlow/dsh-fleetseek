# ============================================================================
# run-cell.ps1 -- WP-D4 Win11 real-machine acceptance cell runner (Refs #335)
#
# Contract: docs/project/WP-D-335-PLAN.md section 3 (D7 checklist) and
# docs/project/WP-D-DECISIONS-AND-EXPECTATIONS.md. This file runs ON the
# Windows 11 real machine under Windows PowerShell 5.1; the macOS side drives
# the RDP window with cua-driver and reads results back from terminal
# screenshots (RDP clipboard win->mac does NOT work -- see README.md).
#
# Output contract -- every cell emits exactly one machine-readable line, and
# the very last line of a run is always the SUMMARY sentinel:
#   RES cell=<id> st=PASS|FAIL|SKIP det=<no-space compact string, <=140 chars>
#   RES cell=SUMMARY st=DONE det=pass=N,fail=N,skip=N
# Full output (including everything printed above) goes to
# C:\wpd\logs\<cell>-<utc>.log for forensics; run sanitize.ps1 before
# transferring any log off the machine.
#
# PowerShell 5.1 compatibility rules obeyed here (Win11 ships Windows
# PowerShell 5.1 only):
#   - no ?? null-coalescing, no ?: ternary, no && / || pipeline chains
#   - property/expression interpolation always wrapped in $()
#   - file kept pure ASCII: the probe-sandbox CJK test-name pattern
#     ("OSB-004|<default-deny CJK>") is assembled from char codepoints so the
#     script parses identically no matter how the file was transferred
#
# Usage (one cell per invocation is the normal mode; comma lists allowed):
#   powershell -NoProfile -ExecutionPolicy Bypass -File run-cell.ps1 -Cell env
#   powershell -NoProfile -ExecutionPolicy Bypass -File run-cell.ps1 -Cell "env,setup,tests-full"
# ============================================================================

param(
    [Parameter(Mandatory = $true)]
    [string]$Cell,

    [string]$RepoDir = "C:\wpd\dsh-fleetseek",

    [string]$NodeDir = "C:\wpd\node",

    [string]$Branch = "main",

    [string]$LogDir = "C:\wpd\logs"
)

$ErrorActionPreference = "Continue"

# ----------------------------------------------------------------------------
# Constants
# ----------------------------------------------------------------------------
$script:NodePin = "v24.22.3"
# Official SHASUMS256 value recorded in SPIKE-20261218-WP-D0-WINDOWS.md (run
# 50242544023). nodejs.org dist artifacts are immutable, so pinning is safe.
$script:NodeZipSha256 = "e612af99f626ab415ea225af6bce5c971feb448cb5cae250bb1c3fa50c5f7d9f"
$script:NodeZipUrl = "https://nodejs.org/dist/v24.22.3/node-v24.22.3-win-x64.zip"
# Repo org migrated (2026-12): the previous owner's codeload zip URL
# hard-404s with no redirect (real-machine setup DL-REPO-EXIT22 root
# cause). Both repo URLs must stay on the current owner (AMindFlow).
$script:RepoUrl = "https://github.com/AMindFlow/dsh-fleetseek.git"
# codeload zip fallback (D7 allows "git clone or package download") for
# machines without git installed.
$script:RepoZipUrlPrefix = "https://codeload.github.com/AMindFlow/dsh-fleetseek/zip/refs/heads/"
$script:SidAllAppPackages = "*S-1-15-2-1"   # ALL APPLICATION PACKAGES, SID form avoids locale-name drift
$script:SidValue = "S-1-15-2-1"             # same SID without the icacls "*" prefix, for .NET comparison
$script:TestTimeoutMs = 60000

# probe-sandbox name pattern = "OSB-004|" + 4 CJK chars (default-deny),
# built from codepoints: mo U+9ED8, ren U+8BA4, ju U+62D2, jue U+7EDD
$script:ProbePattern = "OSB-004|" + [string][char]0x9ED8 + [string][char]0x8BA4 + [string][char]0x62D2 + [string][char]0x7EDD

$script:ValidCells = @(
    "env",
    "setup",
    "tests-helper",
    "tests-sandbox",
    "tests-dispatch",
    "tests-full",
    "acl-grant-user",
    "acl-deny-protected",
    "probe-sandbox"
)

$script:LogLines = New-Object System.Collections.ArrayList
$script:LogPath = ""
$script:SinceFlush = 0
# Set by Get-ExplicitAclSidCount when an ACE identity could not be translated
# to a SecurityIdentifier and was matched by textual fallback; callers append
# "aclNameUnresolved" to det so the verdict can be audited.
$script:AclNameUnresolved = $false

# ----------------------------------------------------------------------------
# Generic helpers
# ----------------------------------------------------------------------------
function Out-FlatLine($o) {
    # Flatten one captured pipeline object (string, ErrorRecord from merged
    # native stderr, etc.) into a single log line.
    if ($null -eq $o) { return "" }
    $s = ""
    try { $s = [string]$o } catch { $s = "" }
    if ($null -eq $s) { $s = "" }
    $s = $s -replace "`r", ""
    $s = $s -replace "`n", " "
    return $s
}

function Flush-Log {
    $script:SinceFlush = 0
    if ($script:LogLines.Count -gt 0) {
        if ($script:LogPath -ne "") {
            try {
                $script:LogLines | Add-Content -LiteralPath $script:LogPath -Encoding UTF8
            } catch { }
        }
        $script:LogLines.Clear()
    }
}

function Add-LogBuffer([string]$text) {
    [void]$script:LogLines.Add($text)
    $script:SinceFlush = $script:SinceFlush + 1
    if ($script:SinceFlush -ge 200) { Flush-Log }
}

function Write-LogLine([string]$text) {
    Add-LogBuffer $text
    Write-Host $text
}

function New-Dir([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path)) {
        New-Item -ItemType Directory -Path $Path -Force | Out-Null
    }
}

function Open-CellLog([string]$cellId) {
    New-Dir $LogDir
    $ts = (Get-Date).ToUniversalTime().ToString("yyyyMMdd-HHmmss") + "Z"
    $script:LogPath = Join-Path $LogDir ($cellId + "-" + $ts + ".log")
    $script:LogLines.Clear()
    try {
        Set-Content -LiteralPath $script:LogPath -Value @() -Encoding UTF8 -ErrorAction Stop
    } catch {
        $script:LogPath = ""
    }
    $whoName = ""
    try { $whoName = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name } catch { }
    Write-LogLine ("# run-cell.ps1 cell=" + $cellId + " log=" + $script:LogPath)
    Write-LogLine ("# user=" + $whoName + " ps=" + $PSVersionTable.PSVersion.ToString() + " os=" + [System.Environment]::OSVersion.VersionString + " utc=" + (Get-Date).ToUniversalTime().ToString("o"))
}

function New-ResLine([string]$cellId, [string]$st, [string]$det) {
    # Enforce the machine-readable contract: det has no whitespace, <=140 chars.
    $d = ""
    if ($null -ne $det) { $d = [string]$det }
    $d = $d -replace "\s", "_"
    if ($d.Length -gt 140) { $d = $d.Substring(0, 140) }
    return ("RES cell=" + $cellId + " st=" + $st + " det=" + $d)
}

function Run-Native {
    # Run a native exe (or resolved command path), stream every output line
    # into the log buffer (always) and the console (unless -Quiet), and
    # return the exit code plus collected lines. Never throws on "exe not
    # found": returns Code=-1, Missing=$true instead.
    param(
        [Parameter(Mandatory = $true)][string]$Exe,
        [string[]]$Arguments = @(),
        [switch]$Quiet
    )
    $cmd = Get-Command $Exe -ErrorAction SilentlyContinue
    if ($null -eq $cmd) {
        Write-LogLine ("[run] MISSING-EXE: " + $Exe)
        return @{ Code = -1; Lines = @(); Missing = $true }
    }
    Write-LogLine ("[run] " + $cmd.Source + " " + ($Arguments -join " "))
    $lines = New-Object System.Collections.ArrayList
    $global:LASTEXITCODE = 0
    & $cmd.Source @Arguments 2>&1 | ForEach-Object {
        $s = Out-FlatLine $_
        [void]$lines.Add($s)
        Add-LogBuffer $s
        if (-not $Quiet) { Write-Host $s }
    }
    $code = $LASTEXITCODE
    if ($null -eq $code) { $code = -1 }
    return @{ Code = [int]$code; Lines = $lines.ToArray(); Missing = $false }
}

function Test-IsAdmin {
    try {
        $id = [System.Security.Principal.WindowsIdentity]::GetCurrent()
        $principal = New-Object System.Security.Principal.WindowsPrincipal($id)
        return $principal.IsInRole([System.Security.Principal.WindowsBuiltInRole]::Administrator)
    } catch {
        return $false
    }
}

function Get-ExplicitAclSidCount([string]$Dir, [string]$SidValue) {
    # Count NON-inherited ACEs whose identity is ALL APPLICATION PACKAGES
    # (S-1-15-2-1). Locale/name-resolution safe (m5): each ACE IdentityReference
    # is translated to a SecurityIdentifier and compared by SID value -- .NET
    # may hand back the raw SID, a resolved well-known name, or a localized
    # name, and Translate() normalizes all of them. Only if translation
    # itself fails do we fall back to textual comparison (literal SID string or
    # the canonical English name), and that fallback raises
    # $script:AclNameUnresolved so callers flag det.
    # Returns -1 when the ACL could not be read.
    $n = -1
    try {
        $acl = Get-Acl -LiteralPath $Dir -ErrorAction Stop
        $n = 0
        foreach ($ace in $acl.Access) {
            if ($ace.IsInherited) { continue }
            $id = $ace.IdentityReference
            if ($null -eq $id) { continue }
            $matched = $false
            $sid = $null
            try {
                $sid = $id.Translate([System.Security.Principal.SecurityIdentifier])
            } catch {
                $sid = $null
            }
            if ($null -ne $sid) {
                if ($sid.Value -eq $SidValue) { $matched = $true }
            } else {
                # Translation failed: last-resort textual comparison.
                $txt = ""
                try { $txt = [string]$id } catch { $txt = "" }
                $valTxt = ""
                try {
                    $p = $id.PSObject.Properties["Value"]
                    if ($null -ne $p) { $valTxt = [string]$p.Value }
                } catch { $valTxt = "" }
                if (($txt -eq $SidValue) -or ($valTxt -eq $SidValue) -or ($txt -eq "ALL APPLICATION PACKAGES")) {
                    $matched = $true
                    $script:AclNameUnresolved = $true
                }
            }
            if ($matched) { $n = $n + 1 }
        }
    } catch {
        $n = -1
    }
    return $n
}

function Invoke-ProbeNetwork {
    # Returns "OK(<status>)" | "ICMP-OK" | "FAIL(<short>)".
    try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    } catch { }
    try {
        $resp = Invoke-WebRequest -Uri "https://registry.npmjs.org/-/ping" -Method Head -UseBasicParsing -TimeoutSec 20 -ErrorAction Stop
        return ("OK(" + [string]$resp.StatusCode + ")")
    } catch {
        try {
            $resp = Invoke-WebRequest -Uri "https://registry.npmjs.org/-/ping" -Method Get -UseBasicParsing -TimeoutSec 20 -ErrorAction Stop
            return ("OK(" + [string]$resp.StatusCode + ")")
        } catch {
            try {
                $ping = Test-Connection -ComputerName "registry.npmjs.org" -Count 1 -Quiet -ErrorAction Stop
                if ($ping) { return "ICMP-OK" }
            } catch { }
            return "FAIL"
        }
    }
}

# ----------------------------------------------------------------------------
# node --test shared runner (TAP reporter, deterministic parsing)
# ----------------------------------------------------------------------------
function New-FailedNamesDet([string]$base, $names) {
    # Compress failed test names into a det tail: "|" separated, whitespace
    # -> "_", each name capped at 30 chars, joined part capped at ~90 chars
    # (New-ResLine enforces the global <=140 cap afterwards).
    $det = $base
    $joined = ""
    foreach ($nm in $names) {
        if ($joined.Length -gt 0) { $joined = $joined + "|" }
        $clean = ($nm -replace "\s+", "_")
        if ($clean.Length -gt 30) { $clean = $clean.Substring(0, 30) }
        $joined = $joined + $clean
        if ($joined.Length -gt 90) {
            $joined = $joined + "+..."
            break
        }
    }
    if ($joined -ne "") { $det = $det + ":" + $joined }
    return $det
}

function Invoke-NodeTests {
    param(
        [Parameter(Mandatory = $true)][string[]]$TestFiles,
        [string]$NamePattern = ""
    )
    $nodeExe = Join-Path $NodeDir "node.exe"
    if (-not (Test-Path -LiteralPath $nodeExe)) {
        return @{ St = "FAIL"; Det = "NO-NODE" }
    }
    $testArgs = @("--test", "--test-reporter=tap", ("--test-timeout=" + $script:TestTimeoutMs))
    if ($NamePattern -ne "") {
        $testArgs += ("--test-name-pattern=" + $NamePattern)
    }
    $testArgs += $TestFiles
    if (-not (Test-Path -LiteralPath $RepoDir)) {
        return @{ St = "FAIL"; Det = "NO-REPO" }
    }
    Push-Location -LiteralPath $RepoDir
    try {
        # Full TAP goes to the log; the console only gets the parsed digest
        # below so screenshots stay readable on big suites.
        $r = Run-Native -Exe $nodeExe -Arguments $testArgs -Quiet
    } finally {
        Pop-Location
    }
    $code = $r.Code
    $lines = $r.Lines

    $nTests = -1; $nPass = -1; $nFail = -1; $nSkip = -1
    foreach ($ln in $lines) {
        if ($ln -match "^# tests (\d+)") { $nTests = [int]$Matches[1] }
        elseif ($ln -match "^# pass (\d+)") { $nPass = [int]$Matches[1] }
        elseif ($ln -match "^# fail (\d+)") { $nFail = [int]$Matches[1] }
        elseif ($ln -match "^# skipped (\d+)") { $nSkip = [int]$Matches[1] }
    }

    # Best-effort failed test names: every "not ok" line (top-level and
    # nested), order preserved, de-duplicated.
    $failedNames = New-Object System.Collections.ArrayList
    $seen = @{}
    foreach ($ln in $lines) {
        if ($ln -match "^\s*not ok \d+ - (.+?)\s*(#.*)?$") {
            $nm = $Matches[1].Trim()
            if (-not $seen.ContainsKey($nm)) {
                $seen[$nm] = $true
                [void]$failedNames.Add($nm)
            }
        }
    }

    Write-LogLine ("[tests] exit=" + $code + " tests=" + $nTests + " pass=" + $nPass + " fail=" + $nFail + " skipped=" + $nSkip)
    $shown = 0
    foreach ($nm in $failedNames) {
        Write-LogLine ("[tests] NOT-OK: " + $nm)
        $shown = $shown + 1
        if ($shown -ge 10) { break }
    }

    if ($NamePattern -ne "") {
        # Name-pattern run (m4): the TAP summary counts are polluted by
        # vacuous file-wrapper passes -- when NO test inside a file matches
        # the pattern, node reports the file itself as one passing test
        # ("ok N - <file>.test.js" counted in "# pass"). Judging such runs
        # from the summary would fabricate PASS on zero matches. Judge from
        # real test lines instead: an "ok"/"not ok" line whose description
        # ends in ".test.js" is a file wrapper; anything else is a real test.
        # Version independent: on runners that omit zero-match files entirely
        # the scan simply finds no real lines (-> NO-MATCH).
        $realPass = 0; $realFail = 0; $realSkip = 0
        $realFailNames = New-Object System.Collections.ArrayList
        foreach ($ln in $lines) {
            if ($ln -match "^\s*(not )?ok \d+ - (.+?)(\s+#.*)?$") {
                # [bool] normalizes "" / $null (non-participating group) to false.
                $isFail = [bool]($Matches[1])
                $desc = ([string]($Matches[2])).Trim()
                $directive = ""
                if ($null -ne $Matches[3]) { $directive = [string]($Matches[3]) }
                if ($desc -like "*.test.js") { continue }   # vacuous file wrapper
                if ($isFail) {
                    $realFail = $realFail + 1
                    if ($realFailNames.Count -lt 8) { [void]$realFailNames.Add($desc) }
                } elseif ($directive -like "*SKIP*") {
                    $realSkip = $realSkip + 1
                } else {
                    $realPass = $realPass + 1
                }
            }
        }
        $realTotal = $realPass + $realFail + $realSkip
        Write-LogLine ("[tests] pattern-run real lines: pass=" + $realPass + " fail=" + $realFail + " skip=" + $realSkip + " total=" + $realTotal)
        if ($realFail -gt 0) {
            return @{ St = "FAIL"; Det = (New-FailedNamesDet ("p" + $realPass + "f" + $realFail + "s" + $realSkip) $realFailNames) }
        }
        if ($code -ne 0) {
            # A file crashed or the runner failed without real failure lines
            # (e.g. "not ok - <file>.test.js" wrapper, which the scan above
            # intentionally ignores).
            return @{ St = "FAIL"; Det = ("p" + $realPass + "f" + $realFail + "s" + $realSkip + ":EXIT" + $code) }
        }
        if ($realTotal -eq 0) {
            # Neither file had a single matching test -> the only SKIP(NO-MATCH) path.
            return @{ St = "SKIP"; Det = "NO-MATCH" }
        }
        if ($realPass -gt 0) {
            return @{ St = "PASS"; Det = ("p" + $realPass + "f" + $realFail + "s" + $realSkip) }
        }
        # Matched, but every matched test self-skipped: nothing verified.
        return @{ St = "SKIP"; Det = ("p0f0s" + $realSkip + ":NO-PASS") }
    }

    if ($nFail -lt 0 -or $nPass -lt 0) {
        # No parseable TAP summary: runner crashed, bad flag, missing file...
        return @{ St = "FAIL"; Det = ("NO-SUMMARY-EXIT" + $code) }
    }
    $base = "p" + $nPass + "f" + $nFail + "s" + $nSkip
    if ($nFail -gt 0) {
        return @{ St = "FAIL"; Det = (New-FailedNamesDet $base $failedNames) }
    }
    if ($code -ne 0) {
        return @{ St = "FAIL"; Det = ($base + ":EXIT" + $code) }
    }
    if ($nPass -gt 0) {
        return @{ St = "PASS"; Det = $base }
    }
    if ($nTests -eq 0) {
        return @{ St = "SKIP"; Det = "NO-MATCH" }
    }
    # Ran, zero failures, but nothing actually passed (all skipped / empty).
    return @{ St = "SKIP"; Det = ($base + ":NO-PASS") }
}

# ----------------------------------------------------------------------------
# Cells
# ----------------------------------------------------------------------------
function Invoke-CellEnv {
    $parts = New-Object System.Collections.ArrayList

    # 1) Windows version: ProductName / DisplayVersion / CurrentBuild / UBR
    $productName = "REG-FAIL"; $displayVersion = "n-a"; $build = "n-a"; $ubr = "n-a"
    try {
        $cvKey = "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion"
        $cv = Get-ItemProperty -Path $cvKey -ErrorAction Stop
        if ($null -ne $cv.ProductName) { $productName = [string]$cv.ProductName }
        if (($null -ne $cv.DisplayVersion) -and ("$($cv.DisplayVersion)" -ne "")) { $displayVersion = [string]$cv.DisplayVersion }
        if ($null -ne $cv.CurrentBuild) { $build = [string]$cv.CurrentBuild }
        if ($null -ne $cv.UBR) { $ubr = [string]$cv.UBR }
    } catch {
        $productName = "REG-FAIL"
    }
    Write-LogLine ("[env] product=" + $productName + " displayVersion=" + $displayVersion + " build=" + $build + " ubr=" + $ubr)

    # 2) whoami
    $who = "n-a"
    $r = Run-Native -Exe "whoami.exe" -Quiet
    if (($r.Code -eq 0) -and ($r.Lines.Count -gt 0)) { $who = ([string]$r.Lines[0]).Trim() }
    Write-LogLine ("[env] user=" + $who)

    # 3) admin (WindowsIdentity principal role check)
    $admin = 0
    if (Test-IsAdmin) { $admin = 1 }
    Write-LogLine ("[env] admin=" + $admin)

    # 4) node --version (portable NodeDir first, PATH fallback)
    $nodeVer = "MISSING"
    $nodeExe = Join-Path $NodeDir "node.exe"
    if (Test-Path -LiteralPath $nodeExe) {
        $r = Run-Native -Exe $nodeExe -Arguments @("--version") -Quiet
        if (($r.Code -eq 0) -and ($r.Lines.Count -gt 0)) { $nodeVer = ([string]$r.Lines[0]).Trim() }
        else { $nodeVer = "ERR" }
    } else {
        $onPath = Get-Command "node.exe" -ErrorAction SilentlyContinue
        if ($null -ne $onPath) {
            $r = Run-Native -Exe "node.exe" -Arguments @("--version") -Quiet
            if (($r.Code -eq 0) -and ($r.Lines.Count -gt 0)) { $nodeVer = (([string]$r.Lines[0]).Trim() + "(PATH)") }
            else { $nodeVer = "ERR" }
        }
    }
    Write-LogLine ("[env] node=" + $nodeVer)

    # 5) network reachability (npm registry)
    $net = Invoke-ProbeNetwork
    Write-LogLine ("[env] net=" + $net)

    # Order matters: truncation in New-ResLine hits the tail first, so the
    # username (variable length) goes last.
    $det = "win=" + $productName + ";build=" + $build + "." + $ubr + ";node=" + $nodeVer + ";net=" + $net + ";admin=" + $admin + ";ver=" + $displayVersion + ";user=" + $who
    if ($productName -eq "REG-FAIL") {
        return @{ St = "FAIL"; Det = "REG-READ-FAIL" }
    }
    return @{ St = "PASS"; Det = $det }
}

function Invoke-CellSetup {
    $parts = New-Object System.Collections.ArrayList

    # ---- 1) Node 24.22.3 portable in NodeDir ----
    $nodeExe = Join-Path $NodeDir "node.exe"
    $nodeState = ""
    $curVer = ""
    if (Test-Path -LiteralPath $nodeExe) {
        $r = Run-Native -Exe $nodeExe -Arguments @("--version") -Quiet
        if (($r.Code -eq 0) -and ($r.Lines.Count -gt 0)) { $curVer = ([string]$r.Lines[0]).Trim() }
    }
    if ($curVer -eq $script:NodePin) {
        $nodeState = "reused"
        Write-LogLine ("[setup] node " + $script:NodePin + " already present at " + $NodeDir)
    } else {
        if ($curVer -ne "") {
            Write-LogLine ("[setup] found node " + $curVer + " (want " + $script:NodePin + ") -> wipe and reprovision")
        }
        if (Test-Path -LiteralPath $NodeDir) {
            try { Remove-Item -LiteralPath $NodeDir -Recurse -Force -ErrorAction Stop }
            catch { return @{ St = "FAIL"; Det = "NODEDIR-UNWIPE" } }
        }
        $curl = Get-Command "curl.exe" -ErrorAction SilentlyContinue
        if ($null -eq $curl) { return @{ St = "FAIL"; Det = "NO-CURL" } }
        $zip = Join-Path $env:TEMP ("wpd335-node-" + $script:NodePin + ".zip")
        if (Test-Path -LiteralPath $zip) { Remove-Item -LiteralPath $zip -Force }
        $r = Run-Native -Exe "curl.exe" -Arguments @("-fsSL", "--retry", "2", "--retry-all-errors", "-o", $zip, $script:NodeZipUrl) -Quiet
        if ($r.Code -ne 0) { return @{ St = "FAIL"; Det = ("DL-NODE-EXIT" + $r.Code) } }
        $hash = ""
        try { $hash = (Get-FileHash -LiteralPath $zip -Algorithm SHA256 -ErrorAction Stop).Hash } catch { $hash = "" }
        if ($hash -ne $script:NodeZipSha256) { return @{ St = "FAIL"; Det = "SHA256-MISMATCH" } }
        Write-LogLine "[setup] node zip downloaded, sha256 verified"
        $xD = Join-Path $env:TEMP "wpd335-node-x"
        if (Test-Path -LiteralPath $xD) { Remove-Item -LiteralPath $xD -Recurse -Force }
        New-Dir $xD
        $tarOk = $false
        $tar = Get-Command "tar.exe" -ErrorAction SilentlyContinue
        if ($null -ne $tar) {
            $r = Run-Native -Exe "tar.exe" -Arguments @("-xf", $zip, "-C", $xD) -Quiet
            if ($r.Code -eq 0) { $tarOk = $true }
        }
        if (-not $tarOk) {
            try {
                Expand-Archive -LiteralPath $zip -DestinationPath $xD -Force -ErrorAction Stop
                $tarOk = $true
            } catch {
                return @{ St = "FAIL"; Det = "EXTRACT-FAIL" }
            }
        }
        $inner = Join-Path $xD ("node-" + $script:NodePin + "-win-x64")
        if (-not (Test-Path -LiteralPath (Join-Path $inner "node.exe"))) { return @{ St = "FAIL"; Det = "ZIP-NO-INNER" } }
        try {
            Move-Item -LiteralPath $inner -Destination $NodeDir -Force -ErrorAction Stop
        } catch {
            return @{ St = "FAIL"; Det = "MOVE-FAIL" }
        }
        $r = Run-Native -Exe $nodeExe -Arguments @("--version") -Quiet
        if (($r.Code -eq 0) -and ($r.Lines.Count -gt 0) -and (([string]$r.Lines[0]).Trim() -eq $script:NodePin)) {
            $nodeState = "downloaded"
            Write-LogLine ("[setup] node " + $script:NodePin + " provisioned at " + $NodeDir)
        } else {
            return @{ St = "FAIL"; Det = "NODE-VERIFY-FAIL" }
        }
        try { Remove-Item -LiteralPath $zip -Force -ErrorAction SilentlyContinue } catch { }
        try { Remove-Item -LiteralPath $xD -Recurse -Force -ErrorAction SilentlyContinue } catch { }
    }
    [void]$parts.Add("node=" + $nodeState)

    # Prepend to $env:Path for this session (child processes inherit it).
    $env:Path = $NodeDir + ";" + $env:Path

    # ---- 2) Clone/update the repo ----
    $repoState = ""
    $gitCmd = Get-Command "git" -ErrorAction SilentlyContinue
    if ($null -ne $gitCmd) {
        if (Test-Path -LiteralPath (Join-Path $RepoDir ".git")) {
            $r = Run-Native -Exe "git" -Arguments @("-C", $RepoDir, "fetch", "origin", $Branch)
            if ($r.Code -ne 0) { return @{ St = "FAIL"; Det = "GIT-FETCH-FAIL" } }
            $r = Run-Native -Exe "git" -Arguments @("-C", $RepoDir, "checkout", $Branch)
            if ($r.Code -ne 0) {
                $r = Run-Native -Exe "git" -Arguments @("-C", $RepoDir, "checkout", "-B", $Branch, ("origin/" + $Branch))
                if ($r.Code -ne 0) { return @{ St = "FAIL"; Det = "GIT-CHECKOUT-FAIL" } }
            }
            $r = Run-Native -Exe "git" -Arguments @("-C", $RepoDir, "reset", "--hard", ("origin/" + $Branch))
            if ($r.Code -ne 0) { return @{ St = "FAIL"; Det = "GIT-RESET-FAIL" } }
        } else {
            New-Dir (Split-Path -Parent $RepoDir)
            $r = Run-Native -Exe "git" -Arguments @("clone", "--branch", $Branch, $script:RepoUrl, $RepoDir)
            if ($r.Code -ne 0) { return @{ St = "FAIL"; Det = "GIT-CLONE-FAIL" } }
        }
        $r = Run-Native -Exe "git" -Arguments @("-C", $RepoDir, "rev-parse", "--short", "HEAD") -Quiet
        $head = "n-a"
        if (($r.Code -eq 0) -and ($r.Lines.Count -gt 0)) { $head = ([string]$r.Lines[0]).Trim() }
        $repoState = "git@" + $head
    } else {
        # No git on this machine -> codeload zip (D7: "clone or package download")
        Write-LogLine "[setup] git not found; falling back to codeload zip download"
        $curl = Get-Command "curl.exe" -ErrorAction SilentlyContinue
        if ($null -eq $curl) { return @{ St = "FAIL"; Det = "NO-GIT-NO-CURL" } }
        $zip = Join-Path $env:TEMP ("wpd335-repo-" + $Branch + ".zip")
        if (Test-Path -LiteralPath $zip) { Remove-Item -LiteralPath $zip -Force }
        $r = Run-Native -Exe "curl.exe" -Arguments @("-fsSL", "--retry", "2", "--retry-all-errors", "-o", $zip, ($script:RepoZipUrlPrefix + $Branch)) -Quiet
        if ($r.Code -ne 0) { return @{ St = "FAIL"; Det = ("DL-REPO-EXIT" + $r.Code) } }
        $xD = Join-Path $env:TEMP "wpd335-repo-x"
        if (Test-Path -LiteralPath $xD) { Remove-Item -LiteralPath $xD -Recurse -Force }
        New-Dir $xD
        try {
            Expand-Archive -LiteralPath $zip -DestinationPath $xD -Force -ErrorAction Stop
        } catch {
            return @{ St = "FAIL"; Det = "REPO-EXTRACT-FAIL" }
        }
        $inner = $null
        $children = @(Get-ChildItem -LiteralPath $xD -Directory -ErrorAction SilentlyContinue)
        if ($children.Count -eq 1) { $inner = $children[0].FullName }
        if ($null -eq $inner) { return @{ St = "FAIL"; Det = "REPO-ZIP-ODD" } }
        if (Test-Path -LiteralPath $RepoDir) { Remove-Item -LiteralPath $RepoDir -Recurse -Force }
        try {
            Move-Item -LiteralPath $inner -Destination $RepoDir -Force -ErrorAction Stop
        } catch {
            return @{ St = "FAIL"; Det = "REPO-MOVE-FAIL" }
        }
        # Guard against silent misplacement: if the wipe above failed, the
        # move may have nested the repo inside an existing RepoDir.
        if (-not (Test-Path -LiteralPath (Join-Path $RepoDir "package.json"))) {
            return @{ St = "FAIL"; Det = "REPO-MOVE-FAIL" }
        }
        $repoState = "zip@" + $Branch
        Write-LogLine ("[setup] repo extracted to " + $RepoDir + " (via zip, branch " + $Branch + ")")
        try { Remove-Item -LiteralPath $zip -Force -ErrorAction SilentlyContinue } catch { }
        try { Remove-Item -LiteralPath $xD -Recurse -Force -ErrorAction SilentlyContinue } catch { }
    }
    [void]$parts.Add("repo=" + $repoState)

    # ---- 3) Dependencies: npm ci, fallback npm install ----
    $npmCmd = Join-Path $NodeDir "npm.cmd"
    if (-not (Test-Path -LiteralPath $npmCmd)) { return @{ St = "FAIL"; Det = "NO-NPM" } }
    $deps = ""
    Push-Location -LiteralPath $RepoDir
    try {
        $r = Run-Native -Exe $npmCmd -Arguments @("ci") -Quiet
        if ($r.Code -eq 0) {
            $deps = "ci"
            Write-LogLine "[setup] npm ci ok"
        } else {
            Write-LogLine ("[setup] npm ci failed (exit " + $r.Code + "); falling back to npm install --no-audit --no-fund")
            $r = Run-Native -Exe $npmCmd -Arguments @("install", "--no-audit", "--no-fund") -Quiet
            if ($r.Code -ne 0) { return @{ St = "FAIL"; Det = "NPM-FAIL-CI-AND-INSTALL" } }
            $deps = "install"
            Write-LogLine "[setup] npm install ok (fallback path)"
        }
    } finally {
        Pop-Location
    }
    [void]$parts.Add("deps=" + $deps)

    return @{ St = "PASS"; Det = ($parts -join ";") }
}

function Invoke-CellTestsHelper {
    $f = Join-Path $RepoDir "test\windows-helper-335.test.js"
    if (-not (Test-Path -LiteralPath $f)) { return @{ St = "FAIL"; Det = "NO-TESTFILE" } }
    return Invoke-NodeTests -TestFiles @($f)
}

function Invoke-CellTestsSandbox {
    $f = Join-Path $RepoDir "test\windows-pac-sandbox-335.test.js"
    if (-not (Test-Path -LiteralPath $f)) { return @{ St = "FAIL"; Det = "NO-TESTFILE" } }
    return Invoke-NodeTests -TestFiles @($f)
}

function Invoke-CellTestsDispatch {
    $f = Join-Path $RepoDir "test\pac-platform-dispatch-333.test.js"
    if (-not (Test-Path -LiteralPath $f)) { return @{ St = "FAIL"; Det = "NO-TESTFILE" } }
    return Invoke-NodeTests -TestFiles @($f)
}

function Invoke-CellTestsFull {
    $testDir = Join-Path $RepoDir "test"
    $files = @(Get-ChildItem -LiteralPath $testDir -Filter "*.test.js" -File -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName })
    if ($files.Count -eq 0) { return @{ St = "FAIL"; Det = "NO-TESTFILES" } }
    Write-LogLine ("[tests-full] running " + $files.Count + " test files")
    return Invoke-NodeTests -TestFiles $files
}

function Invoke-CellProbeSandbox {
    # D7 probe-sandbox simplified form (per WP-D4 task): name-pattern run of
    # the existing suites instead of an inline node -e injection (testDeps
    # cannot be injected from outside the repo).
    # m4: the OSB-004 / default-deny cases live in pac-isolation-gate.test.js
    # (primary); pac-sandbox.test.js is scanned as fallback. Both files go
    # into ONE node --test invocation (node runs each file in its own process,
    # so one broken file cannot hide the other's matches). Any match in any
    # scanned file runs; SKIP(NO-MATCH) only when no scanned file has a
    # matching test. Only existing files are passed (a missing file argument
    # would abort the whole run).
    $candidates = @(
        (Join-Path $RepoDir "test\pac-isolation-gate.test.js"),
        (Join-Path $RepoDir "test\pac-sandbox.test.js")
    )
    $files = @()
    foreach ($c in $candidates) {
        if (Test-Path -LiteralPath $c) { $files += $c }
    }
    if ($files.Count -eq 0) { return @{ St = "FAIL"; Det = "NO-TESTFILES" } }
    Write-LogLine ("[probe-sandbox] pattern=" + $script:ProbePattern + " files=" + ($files -join ","))
    return Invoke-NodeTests -TestFiles $files -NamePattern $script:ProbePattern
}

function Invoke-CellAclGrantUser {
    # Grant ALL APPLICATION PACKAGES RX on a fresh user-owned temp dir under
    # %LOCALAPPDATA%; success => PASS. Always clean up (/remove:g + rmdir).
    $dir = Join-Path $env:LOCALAPPDATA ("wpd335-acl-" + [System.Guid]::NewGuid().ToString("N"))
    try {
        New-Item -ItemType Directory -Path $dir -Force -ErrorAction Stop | Out-Null
    } catch {
        return @{ St = "FAIL"; Det = "MKDIR-FAIL" }
    }
    Write-LogLine ("[acl-grant-user] dir=" + $dir)
    $grantArg = $script:SidAllAppPackages + ":(OI)(CI)(RX)"
    $r = Run-Native -Exe "icacls.exe" -Arguments @($dir, "/grant", $grantArg)
    $code = $r.Code
    $script:AclNameUnresolved = $false
    $after = Get-ExplicitAclSidCount $dir $script:SidValue
    $aclNote = "aclUnverified"
    if ($after -gt 0) { $aclNote = "aclVerified" }
    if ($script:AclNameUnresolved) { $aclNote = $aclNote + "+aclNameUnresolved" }
    # Cleanup: revoke then remove (best-effort).
    $null = Run-Native -Exe "icacls.exe" -Arguments @($dir, "/remove:g", $script:SidAllAppPackages) -Quiet
    try { Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue } catch { }
    if ($code -eq 0) {
        return @{ St = "PASS"; Det = ("grant-ok;" + $aclNote + ";cleaned") }
    }
    return @{ St = "FAIL"; Det = ("grant-exit" + $code + ";" + $aclNote) }
}

function Invoke-CellAclDenyProtected {
    # Non-admin: granting to C:\Windows\Temp MUST be rejected -> PASS
    # (det=REJECTED). As admin the cell is not meaningful -> SKIP.
    # Detection is locale-independent: count explicit (non-inherited) ACEs
    # for S-1-15-2-1 before/after the attempt.
    if (Test-IsAdmin) {
        Write-LogLine "[acl-deny-protected] running as admin; deny path not testable"
        return @{ St = "SKIP"; Det = "SKIPPED-ADMIN" }
    }
    $target = "C:\Windows\Temp"
    if (-not (Test-Path -LiteralPath $target)) { return @{ St = "FAIL"; Det = "NO-TARGET" } }
    $script:AclNameUnresolved = $false
    $before = Get-ExplicitAclSidCount $target $script:SidValue
    Write-LogLine ("[acl-deny-protected] target=" + $target + " explicitAceBefore=" + $before)
    $grantArg = $script:SidAllAppPackages + ":(OI)(CI)(RX)"
    $r = Run-Native -Exe "icacls.exe" -Arguments @($target, "/grant", $grantArg)
    $code = $r.Code
    $after = Get-ExplicitAclSidCount $target $script:SidValue
    Write-LogLine ("[acl-deny-protected] exit=" + $code + " explicitAceAfter=" + $after)
    $unresField = ""
    if ($script:AclNameUnresolved) { $unresField = ";aclNameUnresolved" }
    if (($before -lt 0) -or ($after -lt 0)) {
        # Could not verify via Get-Acl; fall back to exit code only.
        if ($code -ne 0) {
            return @{ St = "PASS"; Det = "REJECTED;b=n-a;a=n-a" }
        }
        return @{ St = "FAIL"; Det = "ACL-CHECK-FAIL" }
    }
    if ($after -gt $before) {
        # Unexpected: the grant actually landed. Revoke it, then fail.
        $null = Run-Native -Exe "icacls.exe" -Arguments @($target, "/remove:g", $script:SidAllAppPackages) -Quiet
        return @{ St = "FAIL"; Det = ("UNEXPECTED-GRANT;b=" + $before + ";a=" + $after + ";revoked" + $unresField) }
    }
    # No explicit ACE added -> grant was rejected (or no-op): this is the
    # expected non-admin boundary.
    return @{ St = "PASS"; Det = ("REJECTED;b=" + $before + ";a=" + $after + $unresField) }
}

# ----------------------------------------------------------------------------
# Main
# ----------------------------------------------------------------------------
try {
    # Decode native (node.exe) UTF-8 output correctly on any console codepage.
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
} catch { }

$cellIds = @()
foreach ($c in ($Cell -split ",")) {
    $t = $c.Trim()
    if ($t -ne "") { $cellIds += $t }
}

$passN = 0; $failN = 0; $skipN = 0

foreach ($cellId in $cellIds) {
    if ($script:ValidCells -notcontains $cellId) {
        Write-LogLine (New-ResLine $cellId "FAIL" "UNKNOWN-CELL")
        # Discard the buffered line (unknown cells get no log file) so it
        # cannot leak into the next cell's log.
        $script:LogPath = ""
        Flush-Log
        $failN = $failN + 1
        continue
    }
    Open-CellLog $cellId
    Write-LogLine ("[cell] start " + $cellId + " branch=" + $Branch + " repoDir=" + $RepoDir + " nodeDir=" + $NodeDir + " admin=" + (Test-IsAdmin))
    $res = $null
    try {
        switch ($cellId) {
            "env"                { $res = Invoke-CellEnv }
            "setup"              { $res = Invoke-CellSetup }
            "tests-helper"       { $res = Invoke-CellTestsHelper }
            "tests-sandbox"      { $res = Invoke-CellTestsSandbox }
            "tests-dispatch"     { $res = Invoke-CellTestsDispatch }
            "tests-full"         { $res = Invoke-CellTestsFull }
            "acl-grant-user"     { $res = Invoke-CellAclGrantUser }
            "acl-deny-protected" { $res = Invoke-CellAclDenyProtected }
            "probe-sandbox"      { $res = Invoke-CellProbeSandbox }
        }
    } catch {
        $exType = "EXC"
        $exMsg = ""
        try { $exType = $_.Exception.GetType().Name } catch { }
        try { $exMsg = $_.Exception.Message } catch { }
        Write-LogLine ("[cell] EXCEPTION type=" + $exType + " msg=" + ($exMsg -replace "\s+", " "))
        $res = @{ St = "FAIL"; Det = ("EXC-" + $exType) }
    }
    if ($null -eq $res) { $res = @{ St = "FAIL"; Det = "NO-RESULT" } }
    Write-LogLine (New-ResLine $cellId $res.St $res.Det)
    Flush-Log
    if ($res.St -eq "PASS") { $passN = $passN + 1 }
    elseif ($res.St -eq "SKIP") { $skipN = $skipN + 1 }
    else { $failN = $failN + 1 }
}

$summaryLine = New-ResLine "SUMMARY" "DONE" ("pass=" + $passN + ",fail=" + $failN + ",skip=" + $skipN)
Write-LogLine $summaryLine
Flush-Log