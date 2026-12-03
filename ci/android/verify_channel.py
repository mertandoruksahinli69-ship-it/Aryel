#!/usr/bin/env python3
"""Verify the current Android channel and optionally check a signed update."""

import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
from urllib.parse import urlsplit


PACKAGE = "app.aryel.browser"
SIGNER = "b4c27aa6daa3ef7f9b00cda99c040214477dfe28d08d7ed1f43de9b513c5a32e"


def inspect(apk, tools):
    def run(program, *args):
        command = [str(tools / program), *args, str(apk)]
        return subprocess.run(command, check=True, capture_output=True, text=True).stdout

    signatures = run("apksigner", "verify", "--min-sdk-version", "26", "--print-certs")
    signers = re.findall(r"^Signer #\d+ certificate SHA-256 digest: ([a-fA-F0-9]{64})$", signatures, re.M)
    if [cert.lower() for cert in signers] != [SIGNER]:
        raise ValueError(f"{apk.name} does not have the Aryel Android release signer")
    metadata = run("aapt", "dump", "badging")
    package = re.search(r"^package: name='([^']+)' versionCode='([0-9]+)' versionName='([^']+)'", metadata, re.M)
    minimum = re.search(r"^sdkVersion:'([0-9]+)'", metadata, re.M)
    if not package or package[1] != PACKAGE or not minimum or int(minimum[1]) > 26:
        raise ValueError(f"{apk.name} must use {PACKAGE} and support Android 8")
    with apk.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    return int(package[2]), package[3], digest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("published", type=Path)
    parser.add_argument("--build-tools", type=Path, required=True)
    parser.add_argument("--candidate", type=Path)
    args = parser.parse_args()

    try:
        channel = json.loads(args.manifest.read_text())
        url = urlsplit(channel["url"])
        if (channel["schema"], channel["channel"], channel["packageId"]) != (1, "android-preview", PACKAGE) or (
            url.scheme != "https" or url.netloc != "aryel-browser.vercel.app" or
            not url.path.startswith("/android/") or not url.path.endswith(".apk") or url.query or url.fragment
        ):
            raise ValueError("Manifest is outside the Aryel Android preview channel")
        published = inspect(args.published, args.build_tools)
        if published != (channel["versionCode"], channel["versionName"], channel["sha256"]):
            raise ValueError("Manifest does not match the published APK")
        print(f"PASS published Android {published[1]} (versionCode {published[0]})")
        if args.candidate:
            candidate = inspect(args.candidate, args.build_tools)
            if candidate[0] <= published[0]:
                raise ValueError("Candidate versionCode must be greater than the published versionCode")
            print(f"PASS update Android {candidate[1]} (versionCode {candidate[0]}), SHA-256 {candidate[2]}")
    except subprocess.CalledProcessError as exc:
        parser.exit(1, f"{exc.cmd[0]} failed: {exc.stderr.strip() or exc.stdout.strip()}\n")
    except (OSError, KeyError, ValueError, TypeError) as exc:
        parser.exit(1, f"{exc}\n")


if __name__ == "__main__":
    main()
