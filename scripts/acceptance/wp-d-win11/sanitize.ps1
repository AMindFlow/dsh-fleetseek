# ============================================================================
# sanitize.ps1 -- best-effort credential scrubber for WP-D4 forensics logs
# (Refs #335)
#
# Purpose: run-cell.ps1 writes full terminal output to C:\wpd\logs\<cell>-*.log
# on the Win11 machine. Those logs may contain credential-shaped strings:
#   - proxy URLs with embedded credentials (http://user:pass@host:port)
#   - bearer/basic Authorization headers
#   - long token/key-looking hex or base64 runs
#   - npm/GitHub-style prefixed tokens (npm_..., ghp_..., github_pat_..., ...)
#   - assignments like api_key=... / token=... / secret=... / password=...
#
# This filter is BEST-EFFORT, run it on the Windows machine BEFORE transferring
# any log off the machine (screenshots included -- they can show the same
# strings). It is NOT a guarantee: review sanitized samples by eye before they
# enter committed evidence, per repo rules (credentials and authenticated
# proxy URLs stay local; evidence uses sanitized samples).
#
# Usage (PowerShell 5.1):
#   powershell -NoProfile -ExecutionPolicy Bypass -File sanitize.ps1
#       [-InDir C:\wpd\logs] [-OutDir C:\wpd\logs-sanitized] [-Pattern *.log]
#
# Behavior:
#   - writes <file>.sanitized.log next to the input (or into -OutDir)
#   - original files are never modified
#   - replaced runs look like [REDACTED:<rule>] so the log stays readable
#   - exit code 0 when all files processed (individual read failures are
#     reported on the console and counted, not fatal)
# ============================================================================

param(
    [string]$InDir = "C:\wpd\logs",

    [string]$OutDir = "",

    [string]$Pattern = "*.log"
)

$ErrorActionPreference = "Continue"

if (-not (Test-Path -LiteralPath $InDir)) {
    Write-Host ("sanitize.ps1: InDir not found: " + $InDir)
    exit 2
}
if ($OutDir -eq "") { $OutDir = $InDir + "-sanitized" }
if (-not (Test-Path -LiteralPath $OutDir)) {
    New-Item -ItemType Directory -Path $OutDir -Force | Out-Null
}

# Rule table: ordered; first match per position wins in practice because we
# apply them sequentially. Keep the most specific rules first.
$rules = @(
    @{ Name = "url-cred";      Regex = "([a-zA-Z][a-zA-Z0-9+.-]*://)[^/\s@:/]+:[^/\s@]+@([^\s/]+)" ; Replace = '$1[REDACTED:url-cred]@$2' },
    @{ Name = "url-token";     Regex = "([a-zA-Z][a-zA-Z0-9+.-]*://)[A-Za-z0-9_-]{16,}@" ; Replace = '$1[REDACTED:url-token]@' },
    @{ Name = "auth-header";   Regex = "(?i)\b(authorization\s*[:=]\s*)(bearer|basic)\s+[A-Za-z0-9._~+/-]+=*" ; Replace = '$1$2 [REDACTED:auth-header]' },
    @{ Name = "tok-prefix";    Regex = "\b(?:npm|ghp|gho|ghu|ghs|ghr|github_pat|sk|pk|key|tok|acc)_[A-Za-z0-9_-]{16,}" ; Replace = '[REDACTED:tok-prefix]' },
    @{ Name = "assign-cred";   Regex = "(?i)\b([A-Za-z0-9_.-]*(?:token|secret|password|passwd|api[-_]?key|access[-_]?key|private[-_]?key)[A-Za-z0-9_.-]*\s*[:=]\s*)([\x22\x27]?)([A-Za-z0-9._~+/-]{8,})" ; Replace = '$1$2[REDACTED:assign-cred]' },
    @{ Name = "hex-run";       Regex = "\b[A-Fa-f0-9]{40,}\b" ; Replace = '[REDACTED:hex-run]' },
    @{ Name = "b64-run";       Regex = "\b[A-Za-z0-9+/]{60,}={0,2}\b" ; Replace = '[REDACTED:b64-run]' }
)

$files = @(Get-ChildItem -LiteralPath $InDir -File -Filter $Pattern -ErrorAction SilentlyContinue)
if ($files.Count -eq 0) {
    Write-Host ("sanitize.ps1: no files matching " + $Pattern + " in " + $InDir)
    exit 0
}

$okN = 0
$errN = 0

foreach ($f in $files) {
    $outPath = Join-Path $OutDir ($f.Name + ".sanitized.log")
    try {
        $text = Get-Content -LiteralPath $f.FullName -Raw -Encoding UTF8 -ErrorAction Stop
        if ($null -eq $text) { $text = "" }
        foreach ($rule in $rules) {
            $text = [regex]::Replace($text, $rule.Regex, $rule.Replace)
        }
        # UTF8 without BOM so diffs/tools stay happy on both ends.
        $enc = New-Object System.Text.UTF8Encoding($false)
        [System.IO.File]::WriteAllText($outPath, $text, $enc)
        Write-Host ("sanitize.ps1: " + $f.Name + " -> " + $outPath)
        $okN = $okN + 1
    } catch {
        Write-Host ("sanitize.ps1: FAILED " + $f.FullName + " : " + $_.Exception.Message)
        $errN = $errN + 1
    }
}

Write-Host ("sanitize.ps1: done ok=" + $okN + " err=" + $errN + " outDir=" + $OutDir)
if ($errN -gt 0) { exit 1 }
exit 0