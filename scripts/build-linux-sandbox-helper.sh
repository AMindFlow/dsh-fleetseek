#!/usr/bin/env bash
# WP-C / #334 (Refs #153) — Build static Linux PAC sandbox helper binary for host arch.
#
# Exact build commands (run on Linux host or Ubuntu 24.04 container per arch):
#   x64:   gcc -static -O2 -Wall -Wextra -Wl,--build-id=none -o src/linux-sandbox/helper-linux-x64 src/linux-sandbox/linux-sandbox-helper.c
#   arm64: gcc -static -O2 -Wall -Wextra -Wl,--build-id=none -o src/linux-sandbox/helper-linux-arm64 src/linux-sandbox/linux-sandbox-helper.c
#
# Usage:
#   bash scripts/build-linux-sandbox-helper.sh [--out DIR]
#
# Options:
#   --out DIR   Write helper-linux-$arch into DIR instead of src/linux-sandbox/
#               (used by CI to build from source and verify without dirtying the tree).
#
# Requires: gcc + static libc (libc6-dev on Debian/Ubuntu).
set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd "$script_dir/.." && pwd)"
src="$repo_root/src/linux-sandbox/linux-sandbox-helper.c"
out_dir="$repo_root/src/linux-sandbox"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --out)
      if [[ $# -lt 2 || -z "$2" ]]; then
        echo "error: --out requires a directory argument" >&2
        exit 2
      fi
      out_dir="$2"
      shift 2
      ;;
    --out=*)
      out_dir="${1#*=}"
      if [[ -z "$out_dir" ]]; then
        echo "error: --out requires a non-empty directory argument" >&2
        exit 2
      fi
      shift
      ;;
    -h | --help)
      sed -n '2,18p' "${BASH_SOURCE[0]}"
      exit 0
      ;;
    *)
      echo "error: unknown argument: $1" >&2
      exit 2
      ;;
  esac
done

case "$(uname -s)" in
  Linux) ;;
  *)
    echo "error: unsupported OS '$(uname -s)'; must run on Linux to build static Linux helper" >&2
    exit 1
    ;;
esac

case "$(uname -m)" in
  x86_64 | amd64) arch="x64" ;;
  aarch64 | arm64) arch="arm64" ;;
  *)
    echo "error: unsupported architecture '$(uname -m)'; only x86_64 (x64) and aarch64 (arm64) are supported" >&2
    exit 1
    ;;
esac

cc="${CC:-gcc}"
if ! command -v "$cc" >/dev/null 2>&1; then
  echo "error: compiler '$cc' not found (install gcc and libc6-dev)" >&2
  exit 1
fi

if [[ ! -f "$src" ]]; then
  echo "error: source file not found: $src" >&2
  exit 1
fi

cflags="${CFLAGS:--O2 -Wall -Wextra}"
ldflags="${LDFLAGS:--Wl,--build-id=none}"
mkdir -p "$out_dir"
out_file="$out_dir/helper-linux-$arch"

# shellcheck disable=SC2086
"$cc" -static $cflags $ldflags -o "$out_file" "$src"
chmod 0755 "$out_file"

if command -v sha256sum >/dev/null 2>&1; then
  sha256sum "$out_file"
elif command -v shasum >/dev/null 2>&1; then
  shasum -a 256 "$out_file"
else
  echo "error: neither sha256sum nor shasum found" >&2
  exit 1
fi
