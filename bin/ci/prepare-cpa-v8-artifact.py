#!/usr/bin/env python3
"""Stage one pinned CPA archive. No download, shell, extractall or execution."""
import gzip
import hashlib
import json
import os
from pathlib import Path
import shutil
import stat
import sys
import tarfile
import time

ARCH_PROFILES = {
    "amd64": {
        "asset": "CLIProxyAPI_8.1.12_linux_amd64.tar.gz",
        "sha256": "0632a5ddb077b2ed2e8be4545a555407d2117da2e976dd80ec200116817e42ec",
        "size": 28525224,
        "binary_sha256": "7ab39886b124b7841534de2473cb56d2e06f3a645d9833b4e6587beb62f89c74",
        "elf_machine": b"\x3e\x00",
    },
    "arm64": {
        "asset": "CLIProxyAPI_8.1.12_linux_aarch64.tar.gz",
        "sha256": "365bf58cf027b94e4d29dc478932bbd1e4ee909beba00c7c39ad04d922d534ab",
        "size": 25649290,
        "binary_sha256": "6dbfa3b75bdbf6cb7ac082e28e6c81f6824b0a6efb708ef320fe380fe866d385",
        "elf_machine": b"\xb7\x00",
    },
}
ASSET = ARCH_PROFILES["amd64"]["asset"]
SHA256 = ARCH_PROFILES["amd64"]["sha256"]
SIZE = ARCH_PROFILES["amd64"]["size"]
BINARY_SHA256 = ARCH_PROFILES["amd64"]["binary_sha256"]
MEMBERS = {"cli-proxy-api", "LICENSE", "README.md", "README_CN.md", "config.example.yaml"}
CHUNK = 65536
LIMIT = 512 * 1024 * 1024


class Rejected(Exception):
    pass


def require(value):
    if not value:
        raise Rejected()


def identity(info):
    return (info.st_dev, info.st_ino, info.st_mode, info.st_size,
            info.st_mtime_ns, info.st_ctime_ns, info.st_nlink)


def owned(path, directory=False):
    require(path.is_absolute() and path.resolve() == path)
    info = path.lstat()
    require((stat.S_ISDIR(info.st_mode) if directory else stat.S_ISREG(info.st_mode))
            and not info.st_mode & 0o022
            and (not hasattr(os, "getuid") or info.st_uid == os.getuid()))
    if not directory:
        require(info.st_nlink == 1)
    return info


class BoundedReader:
    def __init__(self, source, deadline, limit=LIMIT):
        self.source, self.deadline, self.remaining = source, deadline, limit

    def read(self, size):
        require(0 <= size <= CHUNK and time.monotonic() < self.deadline)
        data = self.source.read(min(size, self.remaining + 1))
        self.remaining -= len(data)
        require(self.remaining >= 0)
        return data


class BoundedTarInfo(tarfile.TarInfo):
    def _proc_member(self, archive):
        # Enforce this BEFORE tarfile reads or decodes extension metadata.
        require(self.type in (tarfile.REGTYPE, tarfile.AREGTYPE,
                              tarfile.XHDTYPE, tarfile.XGLTYPE))
        if self.type in (tarfile.XHDTYPE, tarfile.XGLTYPE):
            require(self.size <= CHUNK)
        return super()._proc_member(archive)


def _resolve_arch(archive_name, arch=None):
    if arch is not None:
        require(arch in ARCH_PROFILES)
        return arch
    for candidate_arch, profile in ARCH_PROFILES.items():
        if archive_name == profile["asset"]:
            return candidate_arch
    return "amd64"


def stage(archive, destination, *, expected_sha=None, expected_size=None,
          expected_binary_sha=None, arch=None):
    """Expected values are test injection only; the CLI always uses constants."""
    archive, destination = Path(archive), Path(destination)
    target_arch = _resolve_arch(archive.name, arch)
    profile = ARCH_PROFILES[target_arch]
    sha_expected = profile["sha256"] if expected_sha is None else expected_sha
    size_expected = profile["size"] if expected_size is None else expected_size
    if expected_binary_sha is not None:
        binary_sha_expected = expected_binary_sha
    elif expected_sha is None and expected_size is None:
        binary_sha_expected = profile["binary_sha256"]
    else:
        binary_sha_expected = None
    require(archive.name == profile["asset"]
            and isinstance(size_expected, int)
            and 0 < size_expected <= 128 * 1024 * 1024)
    before = owned(archive)
    require(before.st_size == size_expected)
    owned(destination.parent, directory=True)
    require(not destination.exists() and not destination.is_symlink())
    deadline = time.monotonic() + 120
    created = False
    try:
        fd = os.open(archive, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        with os.fdopen(fd, "rb") as source:
            require(identity(before) == identity(os.fstat(source.fileno())))
            hasher = hashlib.sha256()
            remaining = size_expected
            while remaining:
                require(time.monotonic() < deadline)
                data = source.read(min(CHUNK, remaining))
                require(data)
                hasher.update(data)
                remaining -= len(data)
            require(not source.read(1) and hasher.hexdigest() == sha_expected)
            require(identity(before) == identity(os.fstat(source.fileno())))
            source.seek(0)
            destination.mkdir(mode=0o700)
            created = True
            seen, binary_sha = set(), None
            with gzip.GzipFile(fileobj=source) as compressed:
                bounded = BoundedReader(compressed, deadline)
                with tarfile.open(fileobj=bounded, mode="r|", tarinfo=BoundedTarInfo) as bundle:
                    for member in bundle:
                        require(member.name in MEMBERS and member.name not in seen
                                and member.isreg() and member.sparse is None
                                and not member.mode & 0o7000 and 0 <= member.size <= LIMIT)
                        seen.add(member.name)
                        entry = bundle.extractfile(member)
                        require(entry is not None)
                        digest = hashlib.sha256()
                        prefix = b""
                        remaining = member.size
                        with entry, (destination / member.name).open("xb") as output:
                            os.chmod(output.name, 0o600)
                            while remaining:
                                data = entry.read(min(CHUNK, remaining))
                                require(data and time.monotonic() < deadline)
                                if len(prefix) < 64:
                                    prefix += data[:64 - len(prefix)]
                                output.write(data)
                                digest.update(data)
                                remaining -= len(data)
                        if member.name == "cli-proxy-api":
                            require(len(prefix) >= 64 and prefix[:7] == b"\x7fELF\x02\x01\x01"
                                    and prefix[18:20] == profile["elf_machine"])
                            binary_sha = digest.hexdigest()
                            if binary_sha_expected is not None:
                                require(binary_sha == binary_sha_expected)
                # Consume the gzip trailer too. Corrupt CRC / truncated streams
                # cannot become accepted merely because tar reached its EOF.
                while True:
                    tail = bounded.read(CHUNK)
                    if not tail:
                        break
                    require(not any(tail))
            require(seen == MEMBERS and binary_sha is not None)
            require(identity(before) == identity(os.fstat(source.fileno()))
                    == identity(owned(archive)))
        for name in seen:
            os.chmod(destination / name, 0o500 if name == "cli-proxy-api" else 0o400)
        return {
            "observedArchiveSha256": sha_expected,
            "observedBinarySha256": binary_sha,
            "architecture": target_arch,
        }
    except BaseException:
        if created:
            shutil.rmtree(destination)
        raise


def _parse_args(argv):
    arch = None
    positional = []
    i = 0
    while i < len(argv):
        arg = argv[i]
        if arg == "--arch":
            if arch is not None or i + 1 >= len(argv):
                return None
            arch = argv[i + 1]
            if arch not in ARCH_PROFILES:
                return None
            i += 2
        elif arg.startswith("--arch="):
            if arch is not None:
                return None
            arch = arg.split("=", 1)[1]
            if arch not in ARCH_PROFILES:
                return None
            i += 1
        elif arg.startswith("-"):
            return None
        else:
            positional.append(arg)
            i += 1
    if len(positional) != 2:
        return None
    return positional[0], positional[1], arch


def main(argv):
    parsed = _parse_args(argv)
    if parsed is None:
        print('{"errorCode":"USAGE"}')
        return 2
    archive, destination, arch = parsed
    try:
        require(sys.version_info >= (3, 11))
        print(json.dumps(stage(archive, destination, arch=arch), separators=(",", ":")))
        return 0
    except (Exception, KeyboardInterrupt):
        print('{"errorCode":"ARTIFACT_INVALID"}')
        return 1

if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
