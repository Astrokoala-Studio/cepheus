#!/bin/sh
# Install a published Cepheus release for the current user.
set -eu

repository=https://github.com/Astrokoala-Studio/cepheus
minimum_version=v1.0.0
temp_dir=
staged=

fail() {
    printf 'cepheus installer: %s\n' "$*" >&2
    exit 1
}

cleanup() {
    if [ -n "$staged" ]; then rm -f "$staged"; fi
    if [ -n "$temp_dir" ]; then rm -rf "$temp_dir"; fi
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

fetch() {
    curl -q -fLsS --proto '=https' --proto-redir '=https' \
        --connect-timeout 15 --max-time 180 --retry 2 "$@"
}

is_harmonyos() {
    for os_release in /etc/os-release /system/etc/os-release; do
        if [ -r "$os_release" ] &&
            LC_ALL=C grep -Eiq '^ID="?((open)?harmony(os)?|ohos)"?$' "$os_release"; then
            return 0
        fi
    done
    # OpenHarmony may report Linux and omit os-release.
    [ -x /system/bin/param ] && [ -x /system/bin/hilog ] &&
        { [ -e /lib/ld-musl-aarch64.so.1 ] || [ -e /system/lib64/ld-musl-aarch64.so.1 ]; }
}

platform=${CEPHEUS_PLATFORM:-}
if [ -z "$platform" ]; then
    system=$(uname -s) || fail 'Cannot detect the operating system.'
    machine=$(uname -m) || fail 'Cannot detect the CPU architecture.'
    case "$system:$machine" in
        Linux:x86_64 | Linux:amd64) platform=linux-x64 ;;
        Darwin:arm64 | Darwin:aarch64) platform=macos-arm64 ;;
        HarmonyOS:arm64 | HarmonyOS:aarch64 | \
        OpenHarmony:arm64 | OpenHarmony:aarch64 | OHOS:arm64 | OHOS:aarch64)
            platform=harmonyos-pc-arm64 ;;
        Linux:arm64 | Linux:aarch64)
            if is_harmonyos; then
                platform=harmonyos-pc-arm64
            else
                fail 'Linux ARM64 has no release package. On a HarmonyOS PC, use CEPHEUS_PLATFORM=harmonyos-pc-arm64.'
            fi ;;
        MINGW*:* | MSYS*:* | CYGWIN*:* | Windows*:*)
            fail 'Run install.ps1 in Windows PowerShell.' ;;
        *) fail "No release package for $system ($machine)." ;;
    esac
fi
case "$platform" in
    linux-x64 | macos-arm64 | harmonyos-pc-arm64) ;;
    windows-x64) fail 'Run install.ps1 in Windows PowerShell.' ;;
    *) fail "Unknown CEPHEUS_PLATFORM: $platform." ;;
esac

install_dir=${CEPHEUS_INSTALL_DIR:-}
if [ -z "$install_dir" ]; then
    [ -n "${HOME:-}" ] || fail 'Set CEPHEUS_INSTALL_DIR to a writable, executable directory.'
    install_dir=$HOME/.local/bin
fi
case "$install_dir" in
    /*) ;;
    *) install_dir=$PWD/$install_dir ;;
esac
destination=$install_dir/cepheus

for program in curl tar awk mktemp; do
    command -v "$program" >/dev/null 2>&1 || fail "Required command not found: $program."
done
if command -v sha256sum >/dev/null 2>&1; then
    checksum() { sha256sum; }
elif command -v shasum >/dev/null 2>&1; then
    checksum() { shasum -a 256; }
elif command -v openssl >/dev/null 2>&1; then
    checksum() { openssl dgst -sha256 -r; }
else
    fail 'Install sha256sum, shasum, or openssl to verify the release.'
fi

version=${CEPHEUS_VERSION:-}
if [ -z "$version" ] || [ "$version" = latest ]; then
    # Resolve latest once. The checksum and archive must use the same release.
    release_url=$(fetch -o /dev/null -w '%{url_effective}' "$repository/releases/latest") ||
        fail "Cannot resolve the latest release. See $repository/releases."
    case "$release_url" in
        "$repository"/releases/tag/*) version=${release_url##*/} ;;
        *) fail "GitHub did not return a release tag. See $repository/releases." ;;
    esac
fi

case "$version" in v*) ;; *) version=v$version ;; esac
if ! printf '%s\n' "$version" |
    LC_ALL=C awk 'NR == 1 && /^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$/ { valid = 1 } END { exit !(valid && NR == 1) }'; then
    fail 'CEPHEUS_VERSION must be a release tag such as v1.0.0.'
fi
case "$version" in
    v0.*) fail "$version predates the verified packages. Use a published $minimum_version or later, or build from source: $repository#readme" ;;
esac

temp_base=${TMPDIR:-/tmp}
if [ "$platform" = harmonyos-pc-arm64 ] && [ ! -d "$temp_base" ] && [ -z "${TMPDIR:-}" ]; then
    temp_base=/data/local/tmp
fi
case "$temp_base" in
    /*) ;;
    *) temp_base=$PWD/$temp_base ;;
esac
temp_dir=$(mktemp -d "$temp_base/cepheus-install.XXXXXXXX") ||
    fail "Cannot create a staging directory under $temp_base."

archive=cepheus-$platform.tar.gz
release_download=$repository/releases/download/$version
fetch -o "$temp_dir/SHA256SUMS" "$release_download/SHA256SUMS" ||
    fail "No checksum manifest is available for $version. See $repository/releases or build from source: $repository#readme"

expected=$(LC_ALL=C awk -v asset="$archive" '
    { sub(/\r$/, "", $0) }
    NF == 2 && ($2 == asset || $2 == "*" asset) {
        found++
        if (length($1) == 64 && $1 !~ /[^a-fA-F0-9]/) digest = tolower($1)
    }
    END { if (found != 1 || digest == "") exit 1; print digest }
' "$temp_dir/SHA256SUMS") || fail "SHA256SUMS has no unique valid entry for $archive."

fetch -o "$temp_dir/$archive" "$release_download/$archive" ||
    fail "Cannot download $archive for $version."
actual=$(checksum < "$temp_dir/$archive") || fail "Cannot compute SHA-256 for $archive."
actual=${actual%% *}
[ "$actual" = "$expected" ] || fail "SHA-256 verification failed for $archive."

# Stream the one regular file out without creating paths from the archive.
contents=$(LC_ALL=C tar -tzf "$temp_dir/$archive") || fail "Cannot list $archive."
[ "$contents" = cepheus ] || fail "Unexpected contents in $archive."
details=$(LC_ALL=C tar -tvzf "$temp_dir/$archive") || fail "Cannot inspect $archive."
case "$details" in
    -*) ;;
    *) fail "The cepheus entry in $archive is not a regular file." ;;
esac

mkdir -p "$install_dir" || fail "Cannot create $install_dir."
[ ! -d "$destination" ] || fail "$destination is a directory."
staged=$(mktemp "$install_dir/.cepheus.XXXXXXXX") || fail "Cannot stage the executable in $install_dir."
tar -xzOf "$temp_dir/$archive" cepheus > "$staged" || fail "Cannot extract $archive."
[ -s "$staged" ] || fail "The executable in $archive is empty."
chmod 755 "$staged" || fail 'Cannot make the executable runnable.'
mv -f "$staged" "$destination" || fail "Cannot replace $destination."
staged=

printf 'Installed Cepheus %s (%s) to %s\n' "$version" "$platform" "$destination"
case ":${PATH:-}:" in
    *":$install_dir:"*) ;;
    *) printf 'Add this directory to PATH to run cepheus by name: %s\n' "$install_dir" ;;
esac
