#!/usr/bin/env bash
# Extract only the Linux native toolchain from the versioned public SDK.
set -euo pipefail
destination=${1:?pass an empty SDK installation directory}
mkdir -p "$destination"
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
url=https://repo.huaweicloud.com/openharmony/os/5.1.0-Release/ohos-sdk-windows_linux-public.tar.gz
archive=$scratch/sdk.tar.gz
curl --fail --location --retry 3 --output "$archive" "$url"
echo "8c1f97df34812e45fa4f0e3275987b261e80622abb7c51392bb063f853451344  $archive" | sha256sum --check --status
member=ohos-sdk/linux/native-linux-x64-5.1.0.107-Release.zip
tar -xzf "$archive" -C "$scratch" "$member"
unzip -q "$scratch/$member" -d "$destination"
test -x "$destination/native/llvm/bin/clang"
test -d "$destination/native/sysroot"
