#!/usr/bin/env python3
"""Verify detached CMS and the ELF digest produced by the pinned Binary Sign Tool."""

import hashlib
import re
import struct
import subprocess
import sys
from pathlib import Path

CERTIFICATE_PEM = rb"-----BEGIN CERTIFICATE-----\s*.+?-----END CERTIFICATE-----"
CODE_SIGN_SECTION = r"^\s*\[\s*\d+\]\s+\.codesign\s+\S+\s+\S+\s+([0-9a-f]+)\s+([0-9a-f]+)"
# The pinned signer reserves one 4 KiB page and refuses a larger signature.
PAGE_SIZE = 4096
DESCRIPTOR_SIZE = 256


def require(condition, message):
    if not condition:
        raise ValueError(message)


def read_code_signature(path):
    headers = subprocess.check_output(["readelf", "-SW", path], text=True)
    section = re.search(CODE_SIGN_SECTION, headers, re.MULTILINE)
    require(section is not None, "Missing .codesign section.")
    offset, size = (int(value, 16) for value in section.groups())
    binary = path.read_bytes()
    require(
        offset > 0 and offset % PAGE_SIZE == 0 and size == PAGE_SIZE
        and offset + size <= len(binary),
        "Invalid .codesign section extent.",
    )
    block = binary[offset:offset + size]
    kind, length = struct.unpack_from("<II", block)
    require(kind == 1, "Unsupported code signature type.")
    descriptor = bytearray(block[8:8 + DESCRIPTOR_SIZE])
    version, algorithm, log_block_size, salt_size, signature_size, file_size = (
        struct.unpack_from("<BBBBIQ", descriptor)
    )
    flags, = struct.unpack_from("<I", descriptor, 112)
    require(
        version == 1 and descriptor[-1] == 3 and algorithm == 1
        and log_block_size == 12 and salt_size == 0 and flags == 0,
        "Unsupported code signature descriptor.",
    )
    require(file_size == len(binary), "The signed ELF length differs from its descriptor.")
    require(
        signature_size > 0 and length == DESCRIPTOR_SIZE + signature_size and 8 + length <= size,
        "Invalid detached CMS size.",
    )
    first_page = offset // PAGE_SIZE
    level = binary
    while True:
        digests = []
        for index, start in enumerate(range(0, len(level), PAGE_SIZE)):
            page = level[start:start + PAGE_SIZE].ljust(PAGE_SIZE, b"\0")
            # The OpenHarmony ELF Merkle tree uses a zero hash at the code signature page.
            digest = bytes(32) if index == first_page else hashlib.sha256(page).digest()
            digests.append(digest)
        if len(digests) == 1:
            break
        level = b"".join(digests)
    require(descriptor[16:48] == digests[0], "The ELF data does not match its signed Merkle root.")

    # The signer hashes the descriptor with the detached signature length cleared.
    struct.pack_into("<I", descriptor, 4, 0)
    descriptor_digest = hashlib.sha256(descriptor).digest()
    formatted_digest = b"FSVerity" + struct.pack("<HH", algorithm, len(descriptor_digest)) + descriptor_digest
    return block[8 + DESCRIPTOR_SIZE:8 + length], formatted_digest


def verify(binary, chain, work):
    certificates = re.findall(CERTIFICATE_PEM, chain.read_bytes(), re.DOTALL)
    require(len(certificates) >= 2, "Expected a PEM leaf and its issuing certificate chain.")
    leaf = work / "leaf.pem"
    leaf.write_bytes(certificates[0] + b"\n")
    root = work / "root.pem"
    root.write_bytes(certificates[-1] + b"\n")
    verify_chain = ["openssl", "verify", "-trusted", root]
    if len(certificates) > 2:
        intermediates = work / "intermediates.pem"
        intermediates.write_bytes(b"\n".join(certificates[1:-1]) + b"\n")
        verify_chain.extend(["-untrusted", intermediates])
    subprocess.run([*verify_chain, leaf], check=True, stdout=subprocess.DEVNULL)

    signature, digest = read_code_signature(binary)
    cms_file = work / "signature.cms"
    cms_file.write_bytes(signature)
    digest_file = work / "fsverity.digest"
    digest_file.write_bytes(digest)
    # Trust the verified chain above and require the configured leaf as the CMS signer.
    subprocess.run(
        [
            "openssl", "cms", "-verify", "-binary", "-inform", "DER", "-in", cms_file,
            "-content", digest_file, "-nointern", "-certfile", leaf, "-noverify",
            "-out", "/dev/null",
        ],
        check=True,
    )


if __name__ == "__main__":
    try:
        verify(*(Path(arg) for arg in sys.argv[1:]))
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        sys.exit(f"Code signature verification failed. {error}")
