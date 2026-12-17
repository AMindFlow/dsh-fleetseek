#!/usr/bin/env bash
# #351 (Refs #153) — Mandatory release-build verification for Linux PAC sandbox helper.
#
# Verifies bit-for-bit reproducibility and npm tarball consistency for the
# host-architecture Linux sandbox helper against the pinned release toolchain:
#   - Base image (multi-arch index digest):
#       ubuntu:24.04@sha256:b70dd3c4c01054b2d52f59986b17a9b070612a0a8eee1bc8a8dde885bd120e18
#   - Pinned apt package versions:
#       gcc=4:13.2.0-7ubuntu1
#       gcc-13=13.3.0-6ubuntu2~24.04.2
#       libc6-dev=2.39-0ubuntu8.13
#       libc6=2.39-0ubuntu8.13
#       linux-libc-dev=6.8.0-155.155
#
# Usage:
#   bash scripts/verify-linux-sandbox-release-build.sh
set -euo pipefail

tmp_dir=""
cleanup() {
  if [[ -n "$tmp_dir" && -d "$tmp_dir" ]]; then
    rm -rf "$tmp_dir"
  fi
}
trap cleanup EXIT

case "$(uname -s)" in
  Linux) ;;
  *)
    echo "error: unsupported OS '$(uname -s)'; must run on Linux" >&2
    exit 1
    ;;
esac

case "$(uname -m)" in
  x86_64 | amd64) arch="x64" ;;
  aarch64 | arm64) arch="arm64" ;;
  *)
    echo "error: unsupported architecture '$(uname -m)'; only x86_64/amd64 (x64) and aarch64/arm64 (arm64) are supported" >&2
    exit 1
    ;;
esac

required_tools=(gcc sha256sum cmp npm node tar mktemp grep awk)
for tool in "${required_tools[@]}"; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "error: required tool not found in PATH: $tool" >&2
    exit 1
  fi
done

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd "$script_dir/.." && pwd)"
sandbox_dir="$repo_root/src/linux-sandbox"

sha256_of() {
  sha256sum "$1" | awk '{print $1}'
}

echo "=== Release-build toolchain identity ==="
echo "uname -m: $(uname -m)"
echo "host arch: $arch"
echo "gcc: $(gcc --version | sed -n '1p')"
echo "node: $(node -v)"
echo "npm: $(npm -v)"
if command -v dpkg-query >/dev/null 2>&1; then
  echo "dpkg-query:"
  dpkg-query -W -f='${Package}=${Version}\n' gcc gcc-13 libc6-dev libc6 linux-libc-dev || true
fi

src_c="$sandbox_dir/linux-sandbox-helper.c"
committed_sums="$sandbox_dir/SHA256SUMS"
committed_x64="$sandbox_dir/helper-linux-x64"
committed_arm64="$sandbox_dir/helper-linux-arm64"
committed_helper="$sandbox_dir/helper-linux-$arch"

for required_file in "$src_c" "$committed_sums" "$committed_x64" "$committed_arm64"; do
  if [[ ! -f "$required_file" || ! -s "$required_file" ]]; then
    echo "error: required file missing or empty: $required_file" >&2
    exit 1
  fi
done

if ! grep -Eq '^[0-9a-f]{64}[[:space:]]+helper-linux-x64$' "$committed_sums"; then
  echo "error: $committed_sums missing valid entry for helper-linux-x64" >&2
  exit 1
fi
if ! grep -Eq '^[0-9a-f]{64}[[:space:]]+helper-linux-arm64$' "$committed_sums"; then
  echo "error: $committed_sums missing valid entry for helper-linux-arm64" >&2
  exit 1
fi

echo "=== Verifying committed SHA256SUMS ==="
(cd "$sandbox_dir" && sha256sum -c --strict SHA256SUMS)

tmp_dir="$(mktemp -d)"
build_dir="$tmp_dir/build"
pack_dir="$tmp_dir/pack"
unpack_dir="$tmp_dir/unpack"
mkdir -p "$build_dir" "$pack_dir" "$unpack_dir"

echo "=== Rebuilding helper-linux-$arch from source ==="
bash "$repo_root/scripts/build-linux-sandbox-helper.sh" --out "$build_dir"
rebuilt_helper="$build_dir/helper-linux-$arch"
if [[ ! -f "$rebuilt_helper" || ! -s "$rebuilt_helper" ]]; then
  echo "error: rebuilt helper missing or empty: $rebuilt_helper" >&2
  exit 1
fi

rebuilt_sha="$(sha256_of "$rebuilt_helper")"
committed_sha="$(sha256_of "$committed_helper")"

if ! cmp -s "$rebuilt_helper" "$committed_helper"; then
  echo "error: rebuilt helper-linux-$arch differs byte-for-byte from committed binary" >&2
  echo "  rebuilt:   $rebuilt_sha ($rebuilt_helper)" >&2
  echo "  committed: $committed_sha ($committed_helper)" >&2
  exit 1
fi

echo "=== Packing candidate npm tarball ==="
(cd "$repo_root" && npm pack --ignore-scripts --pack-destination "$pack_dir" --no-audit --no-fund)

shopt -s nullglob
tgz_files=("$pack_dir"/*.tgz)
shopt -u nullglob
if [[ ${#tgz_files[@]} -ne 1 ]]; then
  echo "error: expected exactly 1 .tgz file in $pack_dir, found ${#tgz_files[@]}" >&2
  exit 1
fi
tgz_file="${tgz_files[0]}"
if [[ ! -s "$tgz_file" ]]; then
  echo "error: packed tarball is empty: $tgz_file" >&2
  exit 1
fi

tar_list="$tmp_dir/tar-contents.txt"
tar -tzf "$tgz_file" > "$tar_list"
for expected_entry in \
  "package/src/linux-sandbox/helper-linux-x64" \
  "package/src/linux-sandbox/helper-linux-arm64" \
  "package/src/linux-sandbox/SHA256SUMS"; do
  if ! grep -Fxq "$expected_entry" "$tar_list"; then
    echo "error: packed tarball missing expected entry: $expected_entry" >&2
    exit 1
  fi
done

echo "=== Extracting and verifying packed helper & SHA256SUMS ==="
tar -xzf "$tgz_file" -C "$unpack_dir" \
  "package/src/linux-sandbox/helper-linux-$arch" \
  "package/src/linux-sandbox/SHA256SUMS"

packed_helper="$unpack_dir/package/src/linux-sandbox/helper-linux-$arch"
packed_sums="$unpack_dir/package/src/linux-sandbox/SHA256SUMS"

for extracted_file in "$packed_helper" "$packed_sums"; do
  if [[ ! -f "$extracted_file" || ! -s "$extracted_file" ]]; then
    echo "error: extracted file missing or empty: $extracted_file" >&2
    exit 1
  fi
done

packed_sha="$(sha256_of "$packed_helper")"

if ! cmp -s "$rebuilt_helper" "$packed_helper"; then
  echo "error: rebuilt helper differs byte-for-byte from packed helper" >&2
  echo "  rebuilt: $rebuilt_sha" >&2
  echo "  packed:  $packed_sha" >&2
  exit 1
fi

if ! cmp -s "$committed_helper" "$packed_helper"; then
  echo "error: committed helper differs byte-for-byte from packed helper" >&2
  echo "  committed: $committed_sha" >&2
  echo "  packed:    $packed_sha" >&2
  exit 1
fi

if ! cmp -s "$committed_sums" "$packed_sums"; then
  echo "error: committed SHA256SUMS differs byte-for-byte from packed SHA256SUMS" >&2
  exit 1
fi

manifest_sha="$(awk -v target="helper-linux-$arch" '$2 == target { print $1 }' "$packed_sums")"
if [[ ! "$manifest_sha" =~ ^[0-9a-f]{64}$ ]]; then
  echo "error: expected single 64-hex sha256 for helper-linux-$arch in packed SHA256SUMS, got '$manifest_sha'" >&2
  exit 1
fi

if [[ "$rebuilt_sha" != "$manifest_sha" || "$committed_sha" != "$manifest_sha" || "$packed_sha" != "$manifest_sha" ]]; then
  echo "error: sha256 mismatch with packed SHA256SUMS for helper-linux-$arch" >&2
  echo "  manifest:  $manifest_sha" >&2
  echo "  rebuilt:   $rebuilt_sha" >&2
  echo "  committed: $committed_sha" >&2
  echo "  packed:    $packed_sha" >&2
  exit 1
fi

echo "=== Release-build verification PASSED ($arch) ==="
echo "rebuilt_sha256=$rebuilt_sha"
echo "committed_sha256=$committed_sha"
echo "packed_sha256=$packed_sha"
echo "manifest_sha256=$manifest_sha"
echo "toolchain_arch=$(uname -m) ($arch)"
echo "toolchain_gcc=$(gcc --version | sed -n '1p')"
echo "toolchain_node=$(node -v) npm=$(npm -v)"
