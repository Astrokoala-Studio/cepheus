#!/bin/sh
# Exercise the public installer without making network requests.
set -eu

repo=$(CDPATH='' cd -- "$(dirname "$0")/.." && pwd)
workspace=$(mktemp -d "${TMPDIR:-/tmp}/cepheus-installer-test.XXXXXXXX")
trap 'rm -rf "$workspace"' EXIT
trap 'exit 1' HUP INT TERM
export HOME="$workspace/home with spaces"
export TMPDIR="$workspace/staging"
export FIXTURE="$workspace/release"
export REQUESTS="$workspace/requests"
mkdir -p "$HOME" "$TMPDIR" "$FIXTURE" "$workspace/bin" "$workspace/payload"
export PATH="$workspace/bin:$PATH"
unset CEPHEUS_VERSION CEPHEUS_PLATFORM CEPHEUS_INSTALL_DIR

cat > "$workspace/bin/curl" <<'MOCK'
#!/bin/sh
set -eu
while [ "$#" -gt 0 ]; do
    case "$1" in
        -o) destination=$2; shift ;;
        -w|--proto|--proto-redir|--connect-timeout|--max-time|--retry) shift ;;
        https://github.com/Astrokoala-Studio/cepheus/*) url=$1 ;;
        -q|-fLsS) ;;
        *) exit 2 ;;
    esac
    shift
done
printf '%s\n' "$url" >> "$REQUESTS"
case "$url" in
    */releases/latest)
        printf 'https://github.com/Astrokoala-Studio/cepheus/releases/tag/%s' "$LATEST_TAG"
        ;;
    */releases/download/"$RELEASE_TAG"/*)
        cp "$FIXTURE/${url##*/}" "$destination"
        ;;
    *) exit 22 ;;
esac
MOCK
cat > "$workspace/bin/uname" <<'MOCK'
#!/bin/sh
case "$1" in
    -s) printf '%s\n' "$FIXTURE_OS" ;;
    -m) printf '%s\n' "$FIXTURE_CPU" ;;
    *) exit 1 ;;
esac
MOCK
chmod +x "$workspace/bin/curl" "$workspace/bin/uname"

sum() {
    if command -v sha256sum >/dev/null 2>&1; then sha256sum
    else shasum -a 256
    fi
}
add_archive() {
    asset=cepheus-$1.tar.gz
    tar -czf "$FIXTURE/$asset" -C "$workspace/payload" cepheus
    digest=$(sum < "$FIXTURE/$asset")
    printf '%s  %s\n' "${digest%% *}" "$asset" >> "$FIXTURE/SHA256SUMS"
}
success() { sh "$repo/install.sh" > "$workspace/output" 2>&1 || { cat "$workspace/output" >&2; exit 1; }; }
failure() {
    if sh "$repo/install.sh" > "$workspace/output" 2>&1; then
        printf 'Expected installer failure: %s\n' "$1" >&2
        exit 1
    fi
    grep -F "$1" "$workspace/output" >/dev/null || { cat "$workspace/output" >&2; exit 1; }
}

export LATEST_TAG=v1.0.0 RELEASE_TAG=v1.0.0 FIXTURE_OS=Linux FIXTURE_CPU=x86_64
printf '#!/bin/sh\nprintf "linux 1\\n"\n' > "$workspace/payload/cepheus"
add_archive linux-x64
printf '#!/bin/sh\nprintf "mac 1\\n"\n' > "$workspace/payload/cepheus"
add_archive macos-arm64
# Validate byte-for-byte handling of an opaque HarmonyOS signed payload.
printf '\177ELF\000mock-arm64-binary\000mock-enterprise-signature\377' > "$workspace/payload/cepheus"
cp "$workspace/payload/cepheus" "$workspace/signed"
add_archive harmonyos-pc-arm64

success
binary="$HOME/.local/bin/cepheus"
[ "$("$binary")" = 'linux 1' ]
grep -F "releases/latest" "$REQUESTS" >/dev/null
grep -F "/releases/download/v1.0.0/SHA256SUMS" "$REQUESTS" >/dev/null
grep -F "/releases/download/v1.0.0/cepheus-linux-x64.tar.gz" "$REQUESTS" >/dev/null
grep -F 'Add this directory to PATH' "$workspace/output" >/dev/null

export CEPHEUS_VERSION=1.0.0 CEPHEUS_INSTALL_DIR="$workspace/custom path"
: > "$REQUESTS"
export FIXTURE_OS=Darwin FIXTURE_CPU=arm64
success
[ "$("$CEPHEUS_INSTALL_DIR/cepheus")" = 'mac 1' ]
if grep -F 'releases/latest' "$REQUESTS" >/dev/null; then exit 1; fi

export FIXTURE_OS=OpenHarmony FIXTURE_CPU=aarch64
success
cmp "$workspace/signed" "$CEPHEUS_INSTALL_DIR/cepheus"
[ -x "$CEPHEUS_INSTALL_DIR/cepheus" ]
export FIXTURE_OS=Linux
success_with_override() { CEPHEUS_PLATFORM=harmonyos-pc-arm64 success; }
success_with_override
cmp "$workspace/signed" "$CEPHEUS_INSTALL_DIR/cepheus"
if [ "$(uname -s)" = Linux ] && [ ! -x /system/bin/param ]; then
    failure 'Linux ARM64 has no release package'
fi

unset CEPHEUS_VERSION CEPHEUS_INSTALL_DIR
export FIXTURE_CPU=x86_64
export LATEST_TAG=v0.6.10
failure 'v0.6.10 predates the verified packages'
[ "$("$binary")" = 'linux 1' ]

export CEPHEUS_VERSION=v1.0.1 RELEASE_TAG=v1.0.1
printf '#!/bin/sh\nprintf "linux 2\\n"\n' > "$workspace/payload/cepheus"
tar -czf "$FIXTURE/cepheus-linux-x64.tar.gz" -C "$workspace/payload" cepheus
failure 'SHA-256 verification failed'
[ "$("$binary")" = 'linux 1' ]

: > "$FIXTURE/SHA256SUMS"
add_archive linux-x64
success
[ "$("$binary")" = 'linux 2' ]
success
[ "$("$binary")" = 'linux 2' ]
printf '%s\n' "$(cat "$FIXTURE/SHA256SUMS")" >> "$FIXTURE/SHA256SUMS"
failure 'no unique valid entry'
[ "$("$binary")" = 'linux 2' ]

rm "$workspace/payload/cepheus"
ln -s "$binary" "$workspace/payload/cepheus"
: > "$FIXTURE/SHA256SUMS"
add_archive linux-x64
failure 'not a regular file'
[ "$("$binary")" = 'linux 2' ]
[ -z "$(ls -A "$TMPDIR")" ]
[ "$(ls -A "$HOME/.local/bin")" = cepheus ]

printf '%s\n' 'Installer verification passed.'
