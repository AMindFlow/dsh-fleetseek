#!/usr/bin/env bash
# WP-A / #332 / #153 — build the one-shot static spike binaries for the host Linux arch.
# Run inside the Linux container that will execute them (Ubuntu 24.04 / Debian 12):
#   bash scripts/spike/build-helper.sh
# Requires: gcc + libc6-dev (static libc). Output goes to scripts/spike/bin/ (gitignored).
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
out="$here/bin"
cc="${CC:-gcc}"
cflags="${CFLAGS:--O2 -Wall -Wextra}"

case "$(uname -m)" in
  aarch64 | arm64) arch="arm64" ;;
  x86_64 | amd64) arch="x64" ;;
  *)
    echo "unsupported arch: $(uname -m)" >&2
    exit 1
    ;;
esac

mkdir -p "$out"
# shellcheck disable=SC2086
"$cc" -static $cflags -o "$out/wp-a-helper-linux-$arch" "$here/linux-sandbox-helper.c"
# shellcheck disable=SC2086
"$cc" -static $cflags -pthread -o "$out/wp-a-raw-probe-linux-$arch" "$here/raw-probe.c"
chmod 755 "$out/wp-a-helper-linux-$arch" "$out/wp-a-raw-probe-linux-$arch"
# Record hashes next to the binaries; the same hashes are in the matrix JSON.
sha256sum "$out/wp-a-helper-linux-$arch" "$out/wp-a-raw-probe-linux-$arch" | tee "$out/SHA256SUMS"
