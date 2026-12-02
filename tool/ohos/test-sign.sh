#!/usr/bin/env bash
set +x
set -euo pipefail
umask 077

if [[ $# != 1 ]]; then
  printf '%s\n' 'Usage -- tool/ohos/test-sign.sh INPUT_ELF' >&2
  exit 1
fi

script_directory=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
input=$(realpath -e -- "$1")
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
cd -- "$work"

# Generate a disposable three-certificate EC chain. This key never leaves the test.
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -noenc -days 2 \
  -subj '/CN=Cepheus ephemeral test root' -keyout root.key -out root.pem \
  -addext 'basicConstraints=critical,CA:TRUE' -addext 'keyUsage=critical,keyCertSign,cRLSign'
openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:P-256 -noenc \
  -subj '/CN=Cepheus ephemeral test intermediate' -keyout intermediate.key -out intermediate.csr
printf '%s\n' 'basicConstraints=critical,CA:TRUE,pathlen:0' 'keyUsage=critical,keyCertSign,cRLSign' > intermediate.ext
openssl x509 -req -in intermediate.csr -CA root.pem -CAkey root.key -CAcreateserial \
  -days 2 -extfile intermediate.ext -out intermediate.pem
openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:P-256 -noenc \
  -subj '/CN=Cepheus ephemeral test leaf/OU=Cepheus Test' -keyout leaf.key -out leaf.csr
printf '%s\n' 'basicConstraints=critical,CA:FALSE' 'keyUsage=critical,digitalSignature' 'extendedKeyUsage=codeSigning' > leaf.ext
openssl x509 -req -in leaf.csr -CA intermediate.pem -CAkey intermediate.key -CAcreateserial \
  -days 2 -extfile leaf.ext -out leaf.pem
cat leaf.pem intermediate.pem root.pem > chain.cer
password=$(openssl rand -hex 16)
openssl pkcs12 -export -in leaf.pem -inkey leaf.key -name cepheus-test \
  -out test.p12 -passout "pass:$password"

env -u OHOS_SIGNING_KEY_PASSWORD \
  OHOS_SIGNING_KEYSTORE_B64="$(base64 -w0 test.p12)" \
  OHOS_SIGNING_KEYSTORE_PASSWORD="$password" \
  OHOS_SIGNING_KEY_ALIAS=cepheus-test \
  OHOS_SIGNING_CERT_CHAIN_B64="$(base64 -w0 chain.cer)" \
  "$script_directory/sign.sh" "$input" "$work/signed.elf"
unset password

# Test that the ELF's code signature stops verifying after the binary changes.
python3 - <<'PY'
from pathlib import Path

signed = bytearray(Path("signed.elf").read_bytes())
signed[9] ^= 1  # ELF identification padding leaves the section table readable.
Path("tampered.elf").write_bytes(signed)
PY
if python3 "$script_directory/verify-signature.py" "$work/tampered.elf" "$work/chain.cer" "$work" \
  > "$work/tampered.log" 2>&1; then
  printf '%s\n' 'Expected the modified ELF to fail signature verification.' >&2
  exit 1
fi
grep -q 'does not match its signed Merkle root' "$work/tampered.log"
printf '%s\n' 'Ephemeral code signing and tamper rejection passed.'
