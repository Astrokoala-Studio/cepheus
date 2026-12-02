#!/bin/sh
set -eu
: "${OHOS_NATIVE_HOME:?set OHOS_NATIVE_HOME to the extracted native SDK directory}"
exec "$OHOS_NATIVE_HOME/llvm/bin/clang" --target=aarch64-linux-ohos \
  --sysroot="$OHOS_NATIVE_HOME/sysroot" -D__MUSL__ "$@"
