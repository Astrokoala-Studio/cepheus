#!/usr/bin/env bash
set -euo pipefail
: "${OHOS_NATIVE_HOME:?set OHOS_NATIVE_HOME to the extracted native SDK directory}"
linker=$(cd "$(dirname "$0")" && pwd)/clang.sh
export CARGO_TARGET_AARCH64_UNKNOWN_LINUX_OHOS_LINKER="$linker"
export CC_aarch64_unknown_linux_ohos="$linker"
export AR_aarch64_unknown_linux_ohos="$OHOS_NATIVE_HOME/llvm/bin/llvm-ar"
cargo build --locked --release --target aarch64-unknown-linux-ohos
binary=target/aarch64-unknown-linux-ohos/release/cepheus
reader="$OHOS_NATIVE_HOME/llvm/bin/llvm-readelf"
header=$("$reader" -h "$binary")
interpreter=$("$reader" -l "$binary")
grep -q 'Machine:.*AArch64' <<<"$header"
grep -q '/lib/ld-musl-aarch64.so.1' <<<"$interpreter"
