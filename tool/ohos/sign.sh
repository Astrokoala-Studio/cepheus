#!/usr/bin/env bash
set +x
set -euo pipefail
umask 077
export LC_ALL=C

fail() {
  printf '%s\n' "$*" >&2
  exit 1
}

if [[ $# != 2 ]]; then
  fail 'Usage -- tool/ohos/sign.sh INPUT_ELF OUTPUT_ELF'
fi

for name in OHOS_SIGNING_KEYSTORE_B64 OHOS_SIGNING_KEYSTORE_PASSWORD OHOS_SIGNING_KEY_ALIAS OHOS_SIGNING_CERT_CHAIN_B64; do
  [[ -n ${!name:-} ]] || fail "Missing $name."
done

script_directory=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
input=$(realpath -e -- "$1")
output=$(realpath -m -- "$2")
[[ -f $input && $input != "$output" ]] || fail 'Use separate input and output ELF paths.'
[[ ! -e $output ]] || fail 'The output path already exists.'
output_directory=$(dirname -- "$output")
[[ -d $output_directory ]] || fail 'The output directory does not exist.'
readelf -hW "$input" | awk '/Machine:.*AArch64/ {found=1} END {exit !found}' || fail 'Expected an AArch64 ELF input.'

work=$(mktemp -d -- "$output_directory/.cepheus-sign.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

printf '%s' "$OHOS_SIGNING_KEYSTORE_B64" | base64 --decode > "$work/keystore.p12" || fail 'Invalid keystore Base64.'
printf '%s' "$OHOS_SIGNING_CERT_CHAIN_B64" | base64 --decode > "$work/chain.cer" || fail 'Invalid certificate chain Base64.'
unset OHOS_SIGNING_KEYSTORE_B64 OHOS_SIGNING_CERT_CHAIN_B64

key_alias=$OHOS_SIGNING_KEY_ALIAS
store_password=$OHOS_SIGNING_KEYSTORE_PASSWORD
key_password=${OHOS_SIGNING_KEY_PASSWORD:-$store_password}
unset OHOS_SIGNING_KEY_ALIAS OHOS_SIGNING_KEYSTORE_PASSWORD OHOS_SIGNING_KEY_PASSWORD

# OpenHarmony's upstream Binary Sign Tool release artifact, pinned by commit and digest.
signer_commit=24ef0c843d94f68d16975cac42e377f31def48c6
signer_sha256=f5c7dee8a98f80f3d4fc71250a6ff5ac0073f421d9881a8081e9105e22a3f5be
signer_url="https://raw.githubusercontent.com/openharmony/developtools_hapsigner/$signer_commit/dist/binary-sign-tool.jar"
curl --fail --silent --show-error --location --retry 3 --max-time 120 --proto '=https' --proto-redir '=https' \
  --output "$work/binary-sign-tool.jar" "$signer_url"
printf '%s  %s\n' "$signer_sha256" "$work/binary-sign-tool.jar" | sha256sum --check --status \
  || fail 'Binary Sign Tool checksum mismatch.'

# The signing arguments are the Huawei Binary Sign Tool's documented local signing interface.
if ! timeout 120 java -jar "$work/binary-sign-tool.jar" sign \
  -keyAlias "$key_alias" -signAlg SHA256withECDSA -appCertFile "$work/chain.cer" \
  -inFile "$input" -keystoreFile "$work/keystore.p12" -outFile "$work/signed.elf" \
  -keyPwd "$key_password" -keystorePwd "$store_password" > "$work/sign.log" 2>&1; then
  if grep -q 'Code sign block size exceeds 4K' "$work/sign.log"; then
    fail 'The binary signature exceeds the signing tool limit of 4 KiB.'
  fi
  fail 'Binary signing failed. Check the PKCS#12, alias, passwords, and certificate chain.'
fi
unset key_alias store_password key_password

if ! timeout 30 java -jar "$work/binary-sign-tool.jar" display-sign -inFile "$work/signed.elf" \
  > "$work/display.log" 2>&1; then
  fail 'The Binary Sign Tool could not read the signed ELF.'
fi
if grep -qiE 'code signature is (not found|self-sign)' "$work/display.log"; then
  fail 'The output lacks a certificate-backed code signature.'
fi

python3 "$script_directory/verify-signature.py" "$work/signed.elf" "$work/chain.cer" "$work"
chmod 0755 "$work/signed.elf"
mv -- "$work/signed.elf" "$output"
printf 'Signed and verified HarmonyOS ARM64 ELF %s\n' "$output"
