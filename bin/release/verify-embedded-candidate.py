#!/usr/bin/env python3
"""Verify disposable, local-only OCI Embedded single-image variants (slim and full). Never publishes or signs a release.

Input archives must be produced by one explicitly identified candidate build event.
A self-asserted build event is NOT protected-producer provenance.
"""
import argparse
from datetime import datetime
import hashlib
import io
import importlib.util
import gzip
import json
import os
import re
import shlex
import struct
import subprocess
import sys
import tarfile
import tempfile
from pathlib import Path, PurePosixPath

ROLES = ("slim", "full")
PLATFORMS = ("linux/amd64", "linux/arm64")
PLATFORM_ARCH = {
    "linux/amd64": "amd64",
    "linux/arm64": "arm64",
}
ELF_MACHINE = {
    "linux/amd64": 62,
    "linux/arm64": 183,
}
SHA = re.compile(r"^sha256:[0-9a-f]{64}$")
BUILD_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$")
SOURCE = "https://github.com/cpamp-hq/cpamp"
CANDIDATE_VERSION = "2.0.0-r1candidate"
evidence_spec = importlib.util.spec_from_file_location("image_evidence", Path(__file__).with_name("image-evidence.py"))
image_evidence = importlib.util.module_from_spec(evidence_spec)
evidence_spec.loader.exec_module(image_evidence)
CPA_VERSION = "8.0.55"
CPA_SHA = "e48c85c75a19adae186cbee590f6e6143fd8085417d8066b545e8533877175f7"
CPA_ARM64_SHA = "4a5b43cc3700d36c72b7c1953e9b11eca0888c13b789ea2f99471117504a7d5d"
CPA_LICENSE_SHA = "879792e89cf1bdd6a8d446033ec87e30496f97dcafc4656dc53f641509b346a6"
CPA_ARCHIVE_SHA = "4cd593251db85e50c820f42e6ea5cecdd05f902201d3dbdb025671d4f306a123"
CPA_ARM64_ARCHIVE_SHA = "62c136d7c6ee03cedebaad4be3e7fb9bcf14d095c96597fd92e68554c2a785c5"
LICENSE = "/usr/local/share/licenses/cpamp/LICENSE"
NOTICE = "/usr/local/share/cpamp/release/third-party-inventory.txt"
WEB_MANIFEST = "/usr/local/share/cpamp/release/fullweb-manifest.json"
API_CONTRACT = "/usr/local/share/cpamp/release/public-api-transport-contract.json"
API_CONTRACT_QUALIFICATION = "SOURCE_TRANSPORT_CONTRACT_ONLY_NOT_COMPLETE_WEB_API_COMPATIBILITY"
COMMON_WANTED = (
    "/usr/local/bin/cpamp-launcher",
    "/usr/local/bin/cpamp",
    "/usr/local/bin/cpamp-ingress",
    "/usr/local/bin/cpamp-runtime-supervisor",
    "/usr/local/share/cpamp/runtime/cpa-artifact.json",
    "/usr/local/share/cpamp/runtime/config.seed.yaml",
    LICENSE,
    NOTICE,
    WEB_MANIFEST,
    API_CONTRACT,
    image_evidence.PROVENANCE,
    image_evidence.SOURCE_INVENTORY,
)
WANTED = {
    "slim": COMMON_WANTED,
    "full": COMMON_WANTED + (
        "/usr/local/bin/cli-proxy-api",
        "/usr/local/share/licenses/cli-proxy-api/LICENSE",
    ),
}
FORBIDDEN = {
    "slim": (
        "/usr/local/bin/cli-proxy-api",
        "/usr/local/share/licenses/cli-proxy-api/LICENSE",
    ),
    "full": (),
}
MAX_BLOB = 512 * 1024 * 1024
MAX_FILE = 128 * 1024 * 1024
MAX_UNCOMPRESSED_LAYER = 768 * 1024 * 1024
GO_MODULES = {
    "launcher": ("github.com/seakee/cpa-manager-plus/apps/runtime-supervisor", "cmd/cpamp-launcher"),
    "manager": ("github.com/seakee/cpa-manager-plus/apps/manager-server", "cmd/cpa-manager-plus"),
    "ingress": ("github.com/seakee/cpa-manager-plus/apps/ingress", "cmd/cpamp-ingress"),
    "runtime-supervisor": ("github.com/seakee/cpa-manager-plus/apps/runtime-supervisor", "cmd/cpamp-runtime-supervisor"),
}
GO_BINARIES = {
    "launcher": "/usr/local/bin/cpamp-launcher",
    "manager": "/usr/local/bin/cpamp",
    "ingress": "/usr/local/bin/cpamp-ingress",
    "runtime-supervisor": "/usr/local/bin/cpamp-runtime-supervisor",
}
LAUNCHER_ENTRYPOINT = "/usr/local/bin/cpamp-launcher"
# Exact startup contract of the single-image Dockerfile final stages.
STARTUP = {
    "slim": ([LAUNCHER_ENTRYPOINT], None),
    "full": ([LAUNCHER_ENTRYPOINT], None),
}
INDEX_TYPE = "application/vnd.oci.image.index.v1+json"
MANIFEST_TYPE = "application/vnd.oci.image.manifest.v1+json"
CONFIG_TYPE = "application/vnd.oci.image.config.v1+json"
LAYER_GZIP = "application/vnd.oci.image.layer.v1.tar+gzip"
LAYER_TAR = "application/vnd.oci.image.layer.v1.tar"


def expected_cpa_sha(platform):
    if platform == "linux/amd64":
        return CPA_SHA
    if platform == "linux/arm64":
        return CPA_ARM64_SHA
    raise ValueError("unsupported CPA platform: " + str(platform))


def expected_cpa_archive_sha(platform):
    if platform == "linux/amd64":
        return CPA_ARCHIVE_SHA
    if platform == "linux/arm64":
        return CPA_ARM64_ARCHIVE_SHA
    raise ValueError("unsupported CPA platform: " + str(platform))


def digest(data):
    return "sha256:" + hashlib.sha256(data).hexdigest()


def require(condition, message):
    if not condition:
        raise ValueError(message)


def json_object(data, label):
    result = json.loads(data)
    require(type(result) is dict, "expected JSON object: " + label)
    return result


def read_member(archive, name, limit=MAX_BLOB):
    try:
        item = archive.getmember(name)
    except KeyError:
        if not name.startswith("./"):
            item = archive.getmember("./" + name)
        else:
            raise
    require(item.isfile() and item.size <= limit, "invalid archive member " + name)
    return archive.extractfile(item).read()


def read_blob(archive, identifier):
    require(isinstance(identifier, str) and SHA.fullmatch(identifier), "invalid OCI digest")
    data = read_member(archive, "blobs/sha256/" + identifier[7:])
    require(digest(data) == identifier, "OCI blob digest mismatch: " + identifier)
    return data


def read_descriptor(archive, descriptor, allowed_types):
    require(type(descriptor) is dict, "missing OCI descriptor")
    require(descriptor.get("mediaType") in allowed_types, "unexpected OCI descriptor mediaType")
    expected_size = descriptor.get("size")
    require(type(expected_size) is int and 0 < expected_size <= MAX_BLOB,
            "invalid OCI descriptor size")
    raw = read_blob(archive, descriptor.get("digest"))
    require(len(raw) == expected_size, "OCI descriptor size mismatch")
    return raw


def uncompressed_layer(raw, media_type):
    if media_type == LAYER_TAR:
        require(len(raw) <= MAX_UNCOMPRESSED_LAYER, "uncompressed layer is too large")
        return raw
    require(media_type == LAYER_GZIP, "unsupported OCI layer encoding")
    with gzip.GzipFile(fileobj=io.BytesIO(raw)) as stream:
        result = stream.read(MAX_UNCOMPRESSED_LAYER + 1)
    require(len(result) <= MAX_UNCOMPRESSED_LAYER, "uncompressed layer is too large")
    return result


def canonical_path(value):
    require(isinstance(value, str) and not value.startswith("/"), "unsafe layer entry")
    # OCI tar paths are relative to root; do not accept parent traversal.
    parts = PurePosixPath(value).parts
    require(".." not in parts, "unsafe layer traversal")
    while parts and parts[0] == ".":
        parts = parts[1:]
    return "/" + "/".join(parts)


def check_elf(data, name, platform="linux/amd64"):
    # Only the linux/amd64 and linux/arm64 ELF64 formats required by R1-1; no generic ELF parser.
    require(platform in ELF_MACHINE, "unsupported ELF platform: " + str(platform))
    expected_machine = ELF_MACHINE[platform]
    require(len(data) >= 64 and data[:7] == b"\x7fELF\x02\x01\x01",
            "invalid ELF64 header: " + name)
    elf_type, machine, version = struct.unpack_from("<HHI", data, 16)
    require(elf_type in (2, 3) and machine == expected_machine and version == 1,
            f"binary is not {platform} ELF: " + name)
    entry, phoff = struct.unpack_from("<QQ", data, 24)
    phentsize, phnum = struct.unpack_from("<HH", data, 54)
    require(phnum > 0 and phnum <= 256 and phentsize >= 56 and
            phoff >= 64 and phoff + phentsize * phnum <= len(data),
            "invalid ELF program headers: " + name)
    executable_load = False
    for index in range(phnum):
        offset = phoff + index * phentsize
        kind, flags = struct.unpack_from("<II", data, offset)
        file_offset, virtual_address = struct.unpack_from("<QQ", data, offset + 8)
        file_size, mem_size = struct.unpack_from("<QQ", data, offset + 32)
        require(file_size <= mem_size and file_offset + file_size <= len(data),
                "invalid ELF segment bounds: " + name)
        if kind == 1 and flags & 1 and file_size > 0 and (
                virtual_address <= entry < virtual_address + mem_size):
            executable_load = True
    require(executable_load, "ELF has no executable entry segment: " + name)


def check_amd64_elf(data, name):
    check_elf(data, name, "linux/amd64")

VERSION_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._+-]{0,127}$")


def validate_expected_version(expected_version):
    require(isinstance(expected_version, str) and
            VERSION_RE.fullmatch(expected_version) is not None,
            "invalid candidate version")
    require(expected_version.lower() not in ("latest", "unknown"),
            "candidate version must not be latest or unknown")
    return expected_version


def check_manager_linker_identity(raw_flags, module, source_sha, expected_version=CANDIDATE_VERSION):
    expected_version = validate_expected_version(expected_version)
    require(isinstance(raw_flags, str) and raw_flags, "Manager linker flags missing")
    try:
        tokens = shlex.split(raw_flags)
        # Go metadata records the entire -ldflags argument as a quoted string.
        if len(tokens) == 1 and (tokens[0].startswith("-X ") or tokens[0].startswith("-s ") or tokens[0].startswith("-w ")):
            tokens = shlex.split(tokens[0])
    except ValueError as exc:
        raise ValueError("invalid Manager linker flag quoting") from exc
    assignments = {}
    index = 0
    while index < len(tokens):
        if tokens[index] in ("-s", "-w"):
            index += 1
            continue
        require(index + 1 < len(tokens) and tokens[index] == "-X",
                "unexpected Manager linker flag")
        key, separator, value = tokens[index + 1].partition("=")
        require(separator == "=" and key and key not in assignments,
                "invalid or duplicate Manager linker assignment")
        assignments[key] = value
        index += 2
    version_key = module + "/internal/buildinfo.Version"
    commit_key = module + "/internal/buildinfo.SourceCommit"
    build_date_key = module + "/internal/buildinfo.BuildDate"
    require(set(assignments) == {version_key, commit_key, build_date_key},
            "Manager compiled source/version stamp mismatch")
    require(assignments[commit_key] == source_sha and
            assignments[version_key] == expected_version,
            "Manager compiled source/version stamp mismatch")
    build_date = assignments[build_date_key]
    require(BUILD_DATE_RE.fullmatch(build_date) is not None,
            "Manager compiled build date stamp invalid")
    try:
        datetime.strptime(build_date, "%Y-%m-%dT%H:%M:%SZ")
    except ValueError as exc:
        raise ValueError("Manager compiled build date stamp invalid") from exc


def check_startup_config(config, role):
    runtime = config.get("config")
    require(type(runtime) is dict, "OCI image runtime config missing")
    entrypoint, command = STARTUP[role]
    require(runtime.get("Entrypoint") == entrypoint,
            "final image Entrypoint/Cmd mismatch: " + role)
    if command is None:
        require(runtime.get("Cmd") in (None, []),
                "final image Entrypoint/Cmd mismatch: " + role)
    else:
        require(runtime.get("Cmd") == command,
                "final image Entrypoint/Cmd mismatch: " + role)


def check_go_binary(data, role, source_sha, expected_version=CANDIDATE_VERSION, platform="linux/amd64"):
    # 'go version -m' reads compiled Go buildinfo without running the candidate.
    # The module/path are derived from the ELF, not OCI labels or file names.
    require(platform in PLATFORM_ARCH, "unsupported Go platform: " + str(platform))
    expected_arch = PLATFORM_ARCH[platform]
    with tempfile.TemporaryDirectory(prefix="cpamp-r1-go-meta-") as directory:
        file = Path(directory) / "candidate"
        file.write_bytes(data)
        try:
            result = subprocess.run(["go", "version", "-m", str(file)],
                                    capture_output=True, text=True, timeout=20, check=False)
        except (OSError, subprocess.TimeoutExpired) as exc:
            raise ValueError("Go binary metadata inspection unavailable: " + role) from exc
    require(result.returncode == 0, "unreadable Go build metadata: " + role)
    parsed = {}
    options = {}
    for line in result.stdout.splitlines():
        parts = line.strip().split("\t")
        if len(parts) < 2:
            continue
        if parts[0] in ("path", "mod"):
            parsed[parts[0]] = parts[1]
        elif parts[0] == "build" and "=" in parts[1]:
            key, value = parts[1].split("=", 1)
            options[key] = value
    module, command = GO_MODULES[role]
    require(parsed.get("mod") == module and
            parsed.get("path") == module + "/" + command,
            "Go compiled module/entrypoint mismatch: " + role)
    require(options.get("GOOS") == "linux" and options.get("GOARCH") == expected_arch and
            options.get("CGO_ENABLED") == "0",
            f"Go compiled target mismatch: {role} ({platform})")
    if role == "manager":
        check_manager_linker_identity(options.get("-ldflags", ""), module, source_sha,
                                      expected_version=expected_version)
    return {"module": module, "entrypoint": parsed["path"],
            "goTarget": platform,
            "managerCompiledSourceClaim": source_sha if role == "manager" else None}

def check_go_binaries(files, source_sha, expected_version=CANDIDATE_VERSION, platform="linux/amd64"):
    expected_version = validate_expected_version(expected_version)
    components = {
        component: check_go_binary(files[path], component, source_sha,
                                   expected_version=expected_version, platform=platform)
        for component, path in GO_BINARIES.items()
    }
    manager_identity = components["manager"]
    return {
        "module": manager_identity["module"],
        "entrypoint": manager_identity["entrypoint"],
        "goTarget": platform,
        "managerCompiledSourceClaim": manager_identity["managerCompiledSourceClaim"],
        "components": components,
    }

verify_go_build_identity = check_go_binaries


def final_files(archive, layers, diff_ids, wanted, forbidden=()):
    result = {}
    permissions = {}
    tracked = set(wanted) | set(forbidden)
    require(len(layers) == len(diff_ids), "OCI layer/diff_ids count mismatch")
    for descriptor, diff_id in zip(layers, diff_ids):
        raw = read_descriptor(archive, descriptor, (LAYER_TAR, LAYER_GZIP))
        unpacked = uncompressed_layer(raw, descriptor["mediaType"])
        require(digest(unpacked) == diff_id, "OCI rootfs diff_id mismatch")
        with tarfile.open(fileobj=io.BytesIO(unpacked), mode="r:") as layer:
            for member in layer:
                name = canonical_path(member.name)
                base = PurePosixPath(name).name
                parent = str(PurePosixPath(name).parent)
                if base == ".wh..wh..opq":
                    for target in list(result):
                        if target.startswith(parent.rstrip("/") + "/"):
                            del result[target]
                            permissions.pop(target, None)
                    continue
                if base.startswith(".wh."):
                    removed = parent.rstrip("/") + "/" + base[4:]
                    for target in list(result):
                        if target == removed or target.startswith(removed + "/"):
                            del result[target]
                            permissions.pop(target, None)
                    continue
                if name not in tracked and (not name.startswith(image_evidence.LICENSE_ROOT) or member.isdir()):
                    continue
                require(member.isfile() and member.size <= MAX_FILE,
                        "missing regular file in final image: " + name)
                stream = layer.extractfile(member)
                require(stream is not None, "unreadable final image file: " + name)
                result[name] = stream.read()
                permissions[name] = member.mode
    unexpected = sorted(set(forbidden) & set(result))
    require(not unexpected, "unexpected packaged files: " + ", ".join(unexpected))
    require(set(wanted) <= set(result), "missing packaged files: " +
            ", ".join(sorted(set(wanted) - set(result))))
    return result, permissions
def read_multiarch_index(archive):
    layout = json_object(read_member(archive, "oci-layout", 4096), "oci-layout")
    require(layout.get("imageLayoutVersion") == "1.0.0", "not an OCI layout")
    raw_index = read_member(archive, "index.json", 1024 * 1024)
    index = json_object(raw_index, "index")
    require(index.get("schemaVersion") == 2, "invalid OCI index schema")
    top_descriptors = index.get("manifests")
    require(isinstance(top_descriptors, list) and len(top_descriptors) == 1,
            "candidate must contain exactly one top-level multi-arch OCI image index descriptor")
    index_descriptor = top_descriptors[0]
    raw_image_index = read_descriptor(archive, index_descriptor, (INDEX_TYPE,))
    image_index_digest = index_descriptor["digest"]
    image_index = json_object(raw_image_index, "OCI image index")
    require(image_index.get("schemaVersion") == 2 and
            image_index.get("mediaType", INDEX_TYPE) == INDEX_TYPE,
            "invalid multi-arch OCI image index schema or mediaType")
    platform_descriptors = image_index.get("manifests")
    require(isinstance(platform_descriptors, list), "missing platform manifests in OCI image index")
    # Multi-arch R1-1 exports exactly linux/amd64 and linux/arm64 without provenance side manifests.
    require(len(platform_descriptors) == len(PLATFORMS),
            "candidate must contain exactly linux/amd64 and linux/arm64 manifests")
    by_platform = {}
    for desc in platform_descriptors:
        require(type(desc) is dict, "missing platform descriptor in OCI image index")
        plat_obj = desc.get("platform")
        require(type(plat_obj) is dict, "missing platform object in OCI image index descriptor")
        os_name = plat_obj.get("os")
        arch_name = plat_obj.get("architecture")
        variant = plat_obj.get("variant")
        plat_key = f"{os_name}/{arch_name}"
        require(plat_key in PLATFORM_ARCH, "unsupported platform in OCI image index: " + plat_key)
        if arch_name == "arm64":
            require(variant in (None, "v8"), "unexpected arm64 platform variant: " + str(variant))
        else:
            require(variant is None, "unexpected platform variant: " + str(variant))
        require(plat_key not in by_platform, "duplicate platform manifest in OCI image index: " + plat_key)
        by_platform[plat_key] = desc
    require(set(by_platform) == set(PLATFORMS),
            "candidate must contain both linux/amd64 and linux/arm64 manifests")
    require(len({d.get("digest") for d in by_platform.values()}) == len(PLATFORMS),
            "platform manifests in OCI image index must have distinct digests")
    return raw_index, image_index_digest, by_platform


def inspect(path, role, source_sha, event, root_license, seed, expected_version=CANDIDATE_VERSION):
    expected_version = validate_expected_version(expected_version)
    require(path.is_file(), "missing OCI archive: " + str(path))
    cpa_bundled = role == "full"
    with tarfile.open(path, mode="r:*") as archive:
        raw_index, image_index_digest, by_platform = read_multiarch_index(archive)
        platform_records = {}
        fullweb_summary = None
        api_summary = None
        for plat in PLATFORMS:
            arch = PLATFORM_ARCH[plat]
            descriptor = by_platform[plat]
            manifest_id = descriptor.get("digest")
            manifest = json_object(read_descriptor(archive, descriptor, (MANIFEST_TYPE,)), "manifest")
            require(manifest.get("schemaVersion") == 2 and
                    manifest.get("mediaType", MANIFEST_TYPE) == MANIFEST_TYPE,
                    "invalid OCI manifest schema or mediaType")
            config_descriptor = manifest.get("config")
            config = json_object(read_descriptor(archive, config_descriptor, (CONFIG_TYPE,)), "config")
            config_id = config_descriptor["digest"]
            require(config.get("os") == "linux" and config.get("architecture") == arch,
                    f"image config architecture mismatch for {plat}")
            check_startup_config(config, role)
            layers = manifest.get("layers")
            require(isinstance(layers, list) and len(layers) > 0, "missing image layers")
            rootfs = config.get("rootfs")
            require(type(rootfs) is dict and rootfs.get("type") == "layers" and
                    isinstance(rootfs.get("diff_ids"), list) and
                    len(rootfs["diff_ids"]) == len(layers) and
                    all(isinstance(d, str) and SHA.fullmatch(d) for d in rootfs["diff_ids"]),
                    "OCI config rootfs.diff_ids missing or invalid")
            labels = (config.get("config") or {}).get("Labels") or {}
            require(labels.get("org.opencontainers.image.revision") == source_sha,
                    "source identity label mismatch")
            require(labels.get("org.opencontainers.image.source") == SOURCE,
                    "source repository mismatch")
            require(labels.get("org.opencontainers.image.version") == expected_version,
                    "candidate version identity mismatch")
            require(labels.get("io.cpamp.candidate.event") == event and
                    labels.get("io.cpamp.candidate.role") == role,
                    "candidate build event or role mismatch")
            files, modes = final_files(archive, layers, rootfs["diff_ids"], WANTED[role], FORBIDDEN[role])
            require(files[LICENSE] == root_license, "CPAMP LICENSE differs from source")
            inventory = json_object(files[NOTICE], "third-party inventory")
            provenance = json_object(files[image_evidence.PROVENANCE], "component provenance")
            require(provenance.get("role") == "cpamp",
                    "component provenance role mismatch: " + role)
            require(provenance.get("cpaBundled", True) is cpa_bundled,
                    "component provenance cpaBundled mismatch: " + role)
            image_evidence.validate_inventory(
                inventory, "cpamp", files.__getitem__, cpa_bundled=cpa_bundled
            )
            image_evidence.validate_provenance(
                provenance, "cpamp", expected_version, source_sha, files.__getitem__,
                cpa_bundled=cpa_bundled,
            )
            require(provenance["platform"] == plat, f"provenance platform mismatch for {plat}")
            for path_ in WANTED[role]:
                if path_.startswith("/usr/local/bin/"):
                    require(modes[path_] & 0o111 and not modes[path_] & 0o6000,
                            "final image file is not safely executable: " + path_)
                    check_elf(files[path_], path_, platform=plat)
            compiled_identity = check_go_binaries(files, source_sha, expected_version=expected_version,
                                                  platform=plat)
            plat_cpa_sha = expected_cpa_sha(plat)
            if cpa_bundled:
                require(hashlib.sha256(files["/usr/local/bin/cli-proxy-api"]).hexdigest() == plat_cpa_sha,
                        f"official CPA v{CPA_VERSION} executable hash mismatch for {plat}")
                require(hashlib.sha256(files["/usr/local/share/licenses/cli-proxy-api/LICENSE"]).hexdigest()
                        == CPA_LICENSE_SHA, "official CPA license mismatch")
            manifest_file = json_object(files["/usr/local/share/cpamp/runtime/cpa-artifact.json"],
                                        "CPA artifact")
            require(manifest_file == {"schemaVersion": 1, "engine": "cpa",
                                      "version": CPA_VERSION, "artifactId": "sha256:" + plat_cpa_sha},
                    f"CPA artifact identity mismatch for {plat}")
            require(files["/usr/local/share/cpamp/runtime/config.seed.yaml"] == seed,
                    "official v8 default seed mismatch")
            api_contract = json_object(files[API_CONTRACT], "Public API transport contract")
            require(api_contract.get("schemaVersion") == 1 and
                    api_contract.get("qualification") == API_CONTRACT_QUALIFICATION and
                    api_contract.get("apiSuffix") == "/api/v2" and
                    api_contract.get("expectedPath") == "/phase4-test/api/v2/technical",
                    "unqualified or mismatched Web/API transport contract")
            fullweb = json_object(files[WEB_MANIFEST], "Full Web file-set manifest")
            require(fullweb.get("schemaVersion") == 1 and
                    isinstance(fullweb.get("files"), list) and len(fullweb["files"]) > 0,
                    "missing complete Full Web evidence")
            names = [item.get("path") for item in fullweb["files"] if isinstance(item, dict)]
            require(len(names) == len(fullweb["files"]) and len(set(names)) == len(names) and
                    any(n == "index.html" for n in names) and
                    all(isinstance(item.get("sha256"), str) and SHA.fullmatch(item["sha256"])
                        for item in fullweb["files"]),
                    "invalid Full Web file-set evidence")
            index_html = next(item["sha256"] for item in fullweb["files"]
                              if item["path"] == "index.html")
            plat_fullweb = {
                "manifestSHA256": digest(files[WEB_MANIFEST]),
                "indexHtmlSHA256": index_html,
                "assetCount": len(fullweb["files"]),
            }
            plat_api = {
                "sha256": digest(files[API_CONTRACT]),
                "contractId": api_contract.get("contractId"),
                "qualification": api_contract["qualification"],
                "apiSuffix": api_contract["apiSuffix"],
                "expectedPath": api_contract["expectedPath"],
            }
            if fullweb_summary is None:
                fullweb_summary = plat_fullweb
            else:
                require(fullweb_summary == plat_fullweb,
                        f"Full Web summary differs across platforms in {role}")
            if api_summary is None:
                api_summary = plat_api
            else:
                require(api_summary == plat_api,
                        f"API transport contract differs across platforms in {role}")
            platform_records[plat] = {
                "platform": plat,
                "manifestDigest": manifest_id,
                "imageConfigDigest": config_id,
                "goBinaryIdentity": compiled_identity,
                "licenseCoverage": inventory["licenseCoverage"],
                "packagedFiles": {key: digest(value) for key, value in sorted(files.items())},
            }
        require(len({platform_records[p]["manifestDigest"] for p in PLATFORMS}) == len(PLATFORMS),
                f"distinct platform manifests required across architectures in {role}")
        require(len({platform_records[p]["imageConfigDigest"] for p in PLATFORMS}) == len(PLATFORMS),
                f"distinct platform configs required across architectures in {role}")
        for arch_independent in (
            WEB_MANIFEST,
            API_CONTRACT,
            "/usr/local/share/cpamp/runtime/config.seed.yaml",
            LICENSE,
            image_evidence.SOURCE_INVENTORY,
        ):
            require(
                platform_records["linux/amd64"]["packagedFiles"][arch_independent] ==
                platform_records["linux/arm64"]["packagedFiles"][arch_independent],
                f"arch-independent file digest differs across platforms in {role}: {arch_independent}",
            )
        return {
            "archive": path.name,
            "archiveSHA256": "sha256:" + hashlib.sha256(path.read_bytes()).hexdigest(),
            "ociLayoutIndexDigest": digest(raw_index),
            "manifestDigest": image_index_digest,
            "platforms": platform_records,
            "cpaBundled": cpa_bundled,
            "fullWebSummary": fullweb_summary,
            "apiTransportContract": api_summary,
        }

verify_archive = inspect


def verify(paths, source_sha, event, root, expected_version=CANDIDATE_VERSION):
    expected_version = validate_expected_version(expected_version)
    require(re.fullmatch(r"[0-9a-f]{40}", source_sha) is not None, "invalid source SHA")
    require(re.fullmatch(r"[A-Za-z0-9._-]{8,128}", event) is not None, "invalid build event")
    license_bytes = (root / "LICENSE").read_bytes()
    seed = (root / "docker/runtime/config.v8.default.seed.yaml").read_bytes()
    inventory_bytes = (root / "bin/release/embedded-third-party-inventory.txt").read_bytes()
    api_contract_bytes = (root / "tests/fixtures/r1-embedded-api-transport.json").read_bytes()
    result = {role: inspect(paths[role], role, source_sha, event,
                            license_bytes, seed, expected_version=expected_version)
              for role in ROLES}
    for role in ROLES:
        for plat in PLATFORMS:
            plat_files = result[role]["platforms"][plat]["packagedFiles"]
            require(plat_files[image_evidence.SOURCE_INVENTORY] == digest(inventory_bytes),
                    f"final image source dependency inventory differs from checked source: {role} ({plat})")
            require(plat_files[API_CONTRACT] == digest(api_contract_bytes),
                    f"final image public API transport contract differs from checked source: {role} ({plat})")
    for plat in PLATFORMS:
        slim_files = result["slim"]["platforms"][plat]["packagedFiles"]
        full_files = result["full"]["platforms"][plat]["packagedFiles"]
        for shared_path in (
            *GO_BINARIES.values(),
            WEB_MANIFEST,
            API_CONTRACT,
            "/usr/local/share/cpamp/runtime/cpa-artifact.json",
            "/usr/local/share/cpamp/runtime/config.seed.yaml",
            LICENSE,
            image_evidence.SOURCE_INVENTORY,
        ):
            require(slim_files[shared_path] == full_files[shared_path],
                    f"shared packaged file digest differs between slim and full ({plat}): {shared_path}")
        require(
            result["slim"]["platforms"][plat]["manifestDigest"] !=
            result["full"]["platforms"][plat]["manifestDigest"],
            f"distinct image manifests required for slim and full ({plat})",
        )
        require(
            result["slim"]["platforms"][plat]["imageConfigDigest"] !=
            result["full"]["platforms"][plat]["imageConfigDigest"],
            f"distinct image configs required for slim and full ({plat})",
        )
    require(len({result[role]["manifestDigest"] for role in ROLES}) == len(ROLES),
            "distinct multi-arch image index digests required for slim and full")
    return {
        "schemaVersion": 2,
        "status": "STRUCTURAL_CANDIDATE_EVIDENCE_ONLY_NOT_RELEASE_QUALIFIED",
        "sourceCommitClaim": source_sha,
        "candidateBuildEventClaim": event,
        "candidateVersionClaim": expected_version,
        "platforms": list(PLATFORMS),
        "images": result,
        "licenseCoverage": {
            role: {plat: result[role]["platforms"][plat]["licenseCoverage"] for plat in PLATFORMS}
            for role in ROLES
        },
        "licenseCoveragePolicy": {
            "originalTextsFailClosed": "Go modules and standard library, Web dependency closure, Debian base packages",
            "alpineBasePackages": image_evidence.ALPINE_POLICY,
        },
        "officialCPA": {
            "version": CPA_VERSION,
            "platforms": {
                plat: {
                    "dockerBuildPinArchiveSHA256": expected_cpa_archive_sha(plat),
                    "verifiedFinalImageExecutableSHA256": expected_cpa_sha(plat),
                }
                for plat in PLATFORMS
            },
        },
        "notVerified": [
            "trusted production producer identity or independent registry readback",
            "Full Web compiled embed and one source-paired Web/API transport fixture tested, but complete functional API compatibility",
            "independent legal acceptance of collected third-party licenses and base-package records",
            "Host, network, startup, readiness, rollback (historical 1.x contract tested separately)",
            "production release, beta, mutable aliases or channels",
        ],
    }

verify_candidate = verify


def parse_compose_service_images(compose_text):
    require(isinstance(compose_text, str) and compose_text.strip() != "",
            "empty rendered compose file")
    require(re.search(r":latest($|[\s'\"`@])", compose_text, re.IGNORECASE) is None,
            "rendered compose must not reference :latest")
    require(re.search(r"(?m)^\s*build\s*:", compose_text) is None,
            "rendered compose must not contain local build blocks")
    require("CPAMP_RUNTIME_CPA_LISTEN_LOOPBACK" not in compose_text,
            "rendered compose must not define CPAMP_RUNTIME_CPA_LISTEN_LOOPBACK")
    services = {}
    in_services = False
    current = None
    for raw in compose_text.splitlines():
        stripped = raw.strip()
        if not stripped or stripped.startswith("#"):
            continue
        indent = len(raw) - len(raw.lstrip(" "))
        if indent == 0:
            in_services = stripped == "services:"
            current = None
            continue
        if in_services and indent == 2 and stripped.endswith(":"):
            current = stripped[:-1]
            require(current not in services, "duplicate compose service: " + current)
            services[current] = None
            continue
        if in_services and current and indent == 4 and stripped.startswith("image:"):
            value = stripped.split(":", 1)[1].strip()
            if (value.startswith("'") and value.endswith("'")) or (
                    value.startswith('"') and value.endswith('"')):
                value = value[1:-1]
            require(services[current] is None, "duplicate image key in " + current)
            services[current] = value
    expected_services = {"cpamp"}
    require(set(services) == expected_services and all(services.values()),
            "rendered compose must define image reference for cpamp")
    return services


API_CONTRACT_ID = "cpamp-r1-embedded-public-api-transport-v1"


def verify_archive_anchor(path, role, evidence, pairing, source_commit, expected_version=CANDIDATE_VERSION):
    expected_version = validate_expected_version(expected_version)
    require(path.is_file(), "missing OCI archive: " + str(path))
    ev_img = evidence["images"][role]
    pair_img = pairing["images"][role]
    actual_archive_sha = digest(path.read_bytes())
    require(actual_archive_sha == ev_img["archiveSHA256"],
            "OCI archive SHA256 mismatch against evidence: " + role)
    cpa_bundled = role == "full"
    with tarfile.open(path, mode="r:*") as archive:
        raw_index, image_index_digest, by_platform = read_multiarch_index(archive)
        if "ociLayoutIndexDigest" in ev_img:
            require(digest(raw_index) == ev_img["ociLayoutIndexDigest"],
                    "OCI layout index digest mismatch against evidence: " + role)
        require(image_index_digest == ev_img["manifestDigest"] and
                image_index_digest == pair_img["manifest_digest"],
                "OCI archive manifestDigest mismatch against evidence/pairing: " + role)
        for plat in PLATFORMS:
            arch = PLATFORM_ARCH[plat]
            ev_plat = ev_img["platforms"][plat]
            pair_plat = pair_img["platforms"][plat]
            descriptor = by_platform[plat]
            manifest_id = descriptor.get("digest")
            require(manifest_id == ev_plat["manifestDigest"] and
                    manifest_id == pair_plat["manifest_digest"],
                    f"OCI archive platform manifestDigest mismatch against evidence/pairing: {role} ({plat})")
            manifest = json_object(read_descriptor(archive, descriptor, (MANIFEST_TYPE,)), "manifest")
            config_descriptor = manifest.get("config")
            config = json_object(read_descriptor(archive, config_descriptor, (CONFIG_TYPE,)), "config")
            config_id = config_descriptor["digest"]
            require(config.get("os") == "linux" and config.get("architecture") == arch,
                    f"OCI archive image config architecture mismatch: {role} ({plat})")
            require(config_id == ev_plat["imageConfigDigest"] and
                    config_id == pair_plat["image_config_digest"],
                    f"OCI archive imageConfigDigest mismatch against evidence/pairing: {role} ({plat})")
            labels = (config.get("config") or {}).get("Labels") or {}
            require(labels.get("org.opencontainers.image.revision") == source_commit,
                    f"OCI archive revision label mismatch against source_commit: {role} ({plat})")
            require(labels.get("org.opencontainers.image.version") == expected_version,
                    f"OCI archive version label mismatch: {role} ({plat})")
            require(labels.get("io.cpamp.candidate.role") == role,
                    f"OCI archive role label mismatch: {role} ({plat})")
            if evidence.get("candidateBuildEventClaim"):
                require(labels.get("io.cpamp.candidate.event") == evidence["candidateBuildEventClaim"],
                        f"OCI archive build event label mismatch: {role} ({plat})")
            layers = manifest.get("layers")
            rootfs = config.get("rootfs") or {}
            wanted = set(GO_BINARIES.values()) | {
                image_evidence.PROVENANCE,
                WEB_MANIFEST,
                API_CONTRACT,
                "/usr/local/share/cpamp/runtime/cpa-artifact.json",
                "/usr/local/share/cpamp/runtime/config.seed.yaml",
            }
            if cpa_bundled:
                wanted.update({
                    "/usr/local/bin/cli-proxy-api",
                    "/usr/local/share/licenses/cli-proxy-api/LICENSE",
                })
            files, _ = final_files(archive, layers, rootfs.get("diff_ids") or [], wanted, FORBIDDEN[role])
            for bin_path in wanted:
                if bin_path.startswith("/usr/local/bin/"):
                    check_elf(files[bin_path], bin_path, platform=plat)
            compiled_identity = check_go_binaries(files, source_commit, expected_version=expected_version,
                                                  platform=plat)
            require(compiled_identity.get("managerCompiledSourceClaim") ==
                    ev_plat["goBinaryIdentity"].get("managerCompiledSourceClaim"),
                    f"OCI archive Go binary source claim mismatch: {role} ({plat})")
            for bin_path in GO_BINARIES.values():
                require(digest(files[bin_path]) == ev_plat["packagedFiles"][bin_path],
                        f"OCI archive binary SHA256 mismatch: {role} ({plat})")
            if "binary_sha256" in pair_plat:
                require(digest(files[GO_BINARIES["manager"]]) == pair_plat["binary_sha256"],
                        f"OCI archive binary SHA256 mismatch: {role} ({plat})")
            provenance = json_object(files[image_evidence.PROVENANCE], "component provenance")
            require(provenance.get("sourceCommit") == source_commit and
                    provenance.get("version") == expected_version and
                    provenance.get("role") == "cpamp" and
                    provenance.get("platform") == plat and
                    provenance.get("cpaBundled", True) is cpa_bundled,
                    f"OCI archive provenance sourceCommit/version/role/platform mismatch: {role} ({plat})")
            require(digest(files[image_evidence.PROVENANCE]) == ev_plat["packagedFiles"][image_evidence.PROVENANCE] and
                    digest(files[image_evidence.PROVENANCE]) == pair_plat["release_provenance_sha256"],
                    f"OCI archive provenance SHA256 mismatch: {role} ({plat})")
            fullweb = json_object(files[WEB_MANIFEST], "Full Web file-set manifest")
            require(fullweb.get("schemaVersion") == 1 and
                    isinstance(fullweb.get("files"), list) and len(fullweb["files"]) >= 2,
                    f"invalid Full Web manifest in OCI archive: {role} ({plat})")
            index_html = next(
                (item["sha256"] for item in fullweb["files"]
                 if isinstance(item, dict) and item.get("path") == "index.html"),
                None,
            )
            require(isinstance(index_html, str) and SHA.fullmatch(index_html) is not None,
                    f"missing valid index.html entry in OCI archive Full Web manifest: {role} ({plat})")
            web_sha = digest(files[WEB_MANIFEST])
            require(web_sha == ev_plat["packagedFiles"][WEB_MANIFEST] and
                    pairing["fullweb"] == {
                        "manifest_sha256": web_sha,
                        "index_html_sha256": index_html,
                        "asset_count": len(fullweb["files"]),
                    },
                    "OCI archive Full Web manifest or index.html summary mismatch against pairing")
            if "fullWebSummary" in ev_img:
                require(ev_img["fullWebSummary"] == {
                    "manifestSHA256": web_sha,
                    "indexHtmlSHA256": index_html,
                    "assetCount": len(fullweb["files"]),
                }, f"OCI archive Full Web summary differs from fullWebSummary: {role} ({plat})")
            api_obj = json_object(files[API_CONTRACT], "Public API transport contract")
            api_sha = digest(files[API_CONTRACT])
            require(api_sha == ev_plat["packagedFiles"][API_CONTRACT] and
                    pairing["api_contract"] == {
                        "sha256": api_sha,
                        "contract_id": api_obj.get("contractId"),
                        "qualification": api_obj.get("qualification"),
                        "api_suffix": api_obj.get("apiSuffix"),
                        "expected_path": api_obj.get("expectedPath"),
                    },
                    "OCI archive API transport contract mismatch against pairing")
            cpa_artifact_path = "/usr/local/share/cpamp/runtime/cpa-artifact.json"
            cpa_artifact_bytes = files[cpa_artifact_path]
            require(digest(cpa_artifact_bytes) == ev_plat["packagedFiles"].get(cpa_artifact_path),
                    f"OCI archive CPA artifact manifest digest mismatch against evidence ({plat})")
            cpa_artifact = json_object(cpa_artifact_bytes, "CPA artifact manifest")
            plat_cpa_sha = expected_cpa_sha(plat)
            expected_cpa_id = "sha256:" + plat_cpa_sha
            if cpa_bundled:
                cpa_bytes = files["/usr/local/bin/cli-proxy-api"]
                actual_cpa_digest = digest(cpa_bytes)
                require(hashlib.sha256(cpa_bytes).hexdigest() == plat_cpa_sha and
                        actual_cpa_digest == ev_plat["packagedFiles"].get("/usr/local/bin/cli-proxy-api") and
                        actual_cpa_digest == pairing["cpa"]["artifacts"][plat]["artifact_id"],
                        f"OCI archive official CPA v{CPA_VERSION} executable hash mismatch ({plat})")
            require(cpa_artifact == {
                "schemaVersion": 1,
                "engine": "cpa",
                "version": CPA_VERSION,
                "artifactId": expected_cpa_id,
            }, f"OCI archive CPA artifact manifest mismatch for {role} ({plat})")


def _expected_role_tag(version, role):
    base_tag = version[1:] if version.startswith("v") else version
    return f"{base_tag}-full" if role == "full" else base_tag


def verify_rendered_pairing(evidence, compose_path, pairing_path, archive_paths=None, expected_version=None):
    require(type(evidence) is dict and evidence.get("schemaVersion") == 2,
            "invalid candidate evidence for pairing verification")
    require(compose_path.is_file(), "missing rendered compose file: " + str(compose_path))
    require(pairing_path.is_file(), "missing rendered pairing file: " + str(pairing_path))
    compose_bytes = compose_path.read_bytes()
    compose_text = compose_bytes.decode("utf-8")
    service_images = parse_compose_service_images(compose_text)
    pairing = json_object(pairing_path.read_bytes(), "embedded release pairing")
    require(pairing.get("schema_version") == 2, "invalid pairing schema_version")
    require("platform" not in pairing, "pairing v2 must use platforms array instead of singular platform")
    version = pairing.get("version")
    source_commit = evidence.get("sourceCommitClaim")
    image_evidence.identity(version, source_commit)
    require(version.lower() != "latest", "pairing version must not be latest")
    archive_version = validate_expected_version(
        expected_version if expected_version is not None
        else evidence.get("candidateVersionClaim", CANDIDATE_VERSION)
    )
    if expected_version is not None:
        require(evidence.get("candidateVersionClaim") == archive_version,
                "candidate evidence candidateVersionClaim mismatch against --version")
        require(version == archive_version,
                "pairing version mismatch against --version")
    require(pairing.get("source_commit") == source_commit, "pairing source_commit mismatch")
    require(pairing.get("platforms") == list(PLATFORMS) and evidence.get("platforms") == list(PLATFORMS),
            "pairing platforms mismatch")
    ev_cpa = evidence.get("officialCPA")
    require(type(ev_cpa) is dict and ev_cpa.get("version") == CPA_VERSION and
            type(ev_cpa.get("platforms")) is dict and set(ev_cpa["platforms"]) == set(PLATFORMS),
            "candidate evidence official CPA structure mismatch")
    expected_pairing_cpa_artifacts = {}
    for plat in PLATFORMS:
        plat_sha = expected_cpa_sha(plat)
        require(ev_cpa["platforms"][plat].get("verifiedFinalImageExecutableSHA256") == plat_sha,
                f"candidate evidence official CPA executable mismatch for {plat}")
        expected_pairing_cpa_artifacts[plat] = {"artifact_id": "sha256:" + plat_sha}
    require(pairing.get("cpa") == {
        "version": CPA_VERSION,
        "artifacts": expected_pairing_cpa_artifacts,
    }, "pairing CPA identity mismatch")
    for role in ROLES:
        require(type(evidence["images"][role].get("platforms")) is dict and
                set(evidence["images"][role]["platforms"]) == set(PLATFORMS),
                f"candidate evidence missing platforms for {role}")
        for plat in PLATFORMS:
            require(evidence["images"][role]["platforms"][plat]["goBinaryIdentity"].get("managerCompiledSourceClaim") == source_commit,
                    f"Manager compiled source commit mismatch ({role} {plat})")
    full_record = evidence["images"]["full"]
    full_amd64_files = full_record["platforms"]["linux/amd64"]["packagedFiles"]
    fullweb = pairing.get("fullweb")
    require(type(fullweb) is dict and
            fullweb.get("manifest_sha256") == full_amd64_files.get(WEB_MANIFEST) and
            isinstance(fullweb.get("index_html_sha256"), str) and
            SHA.fullmatch(fullweb["index_html_sha256"]) is not None and
            type(fullweb.get("asset_count")) is int and fullweb["asset_count"] >= 2,
            "pairing fullweb summary mismatch")
    for role in ROLES:
        role_record = evidence["images"][role]
        if "fullWebSummary" in role_record:
            require(fullweb["manifest_sha256"] == role_record["fullWebSummary"]["manifestSHA256"] and
                    fullweb["index_html_sha256"] == role_record["fullWebSummary"]["indexHtmlSHA256"] and
                    fullweb["asset_count"] == role_record["fullWebSummary"]["assetCount"],
                    "pairing fullweb summary differs from fullWebSummary")
    api_contract = pairing.get("api_contract")
    require(type(api_contract) is dict and
            api_contract.get("sha256") == full_amd64_files.get(API_CONTRACT) and
            api_contract.get("contract_id") == API_CONTRACT_ID and
            api_contract.get("qualification") == API_CONTRACT_QUALIFICATION and
            api_contract.get("api_suffix") == "/api/v2" and
            api_contract.get("expected_path") == "/phase4-test/api/v2/technical",
            "pairing api_contract mismatch")
    compose_meta = pairing.get("compose")
    require(compose_meta == {
        "filename": "docker-compose.v2-embedded.yml",
        "sha256": digest(compose_bytes),
        "size": len(compose_bytes),
    }, "pairing compose metadata mismatch")
    images = pairing.get("images")
    require(type(images) is dict and set(images) == set(ROLES),
            "pairing images must contain slim and full")
    seen_index_digests = set()
    seen_plat_manifests = set()
    seen_plat_configs = set()
    for role in ROLES:
        entry = images[role]
        require(type(entry) is dict, "invalid pairing image entry: " + role)
        for forbidden_top in ("image_config_digest", "binary_sha256", "release_provenance_sha256"):
            require(forbidden_top not in entry,
                    f"pairing v2 image {role} must not emit top-level {forbidden_top}")
        ev_img = evidence["images"][role]
        require(ev_img.get("archive") == f"{role}.oci.tar",
                f"invalid or missing archive filename for {role}: {ev_img.get('archive')!r}")
        require(isinstance(ev_img.get("archiveSHA256"), str) and
                SHA.fullmatch(ev_img["archiveSHA256"]) is not None,
                f"invalid or missing archiveSHA256 for {role}")
        if "sourceCommitClaim" in ev_img and ev_img["sourceCommitClaim"] is not None:
            require(ev_img["sourceCommitClaim"] == source_commit,
                    f"{role} sourceCommitClaim differs from candidate sourceCommitClaim")
        repo = entry.get("repository")
        expected_tag = _expected_role_tag(version, role)
        manifest_digest = entry.get("manifest_digest")
        require(isinstance(repo, str) and "/" in repo and ":" not in repo and "@" not in repo,
                "invalid pairing repository: " + role)
        require(entry.get("tag") == expected_tag, "pairing image tag mismatch: " + role)
        require(manifest_digest == ev_img["manifestDigest"],
                "pairing manifest_digest mismatch: " + role)
        seen_index_digests.add(manifest_digest)
        expected_ref = f"{repo}:{expected_tag}@{manifest_digest}"
        require(entry.get("image_ref") == expected_ref, "pairing image_ref mismatch: " + role)
        pair_platforms = entry.get("platforms")
        require(type(pair_platforms) is dict and set(pair_platforms) == set(PLATFORMS),
                f"pairing images.{role}.platforms must contain linux/amd64 and linux/arm64")
        for plat in PLATFORMS:
            pair_plat = pair_platforms[plat]
            ev_plat = ev_img["platforms"][plat]
            require(type(pair_plat) is dict, f"invalid pairing platform record: {role} ({plat})")
            require(pair_plat.get("manifest_digest") == ev_plat["manifestDigest"],
                    f"pairing platform manifest_digest mismatch: {role} ({plat})")
            require(pair_plat.get("image_config_digest") == ev_plat["imageConfigDigest"],
                    f"pairing platform image_config_digest mismatch: {role} ({plat})")
            require(pair_plat.get("release_provenance_sha256") == ev_plat["packagedFiles"][image_evidence.PROVENANCE],
                    f"pairing platform release_provenance_sha256 mismatch: {role} ({plat})")
            if "binary_sha256" in pair_plat:
                require(pair_plat.get("binary_sha256") == ev_plat["packagedFiles"][GO_BINARIES["manager"]],
                        f"pairing platform binary_sha256 mismatch: {role} ({plat})")
            seen_plat_manifests.add(pair_plat["manifest_digest"])
            seen_plat_configs.add(pair_plat["image_config_digest"])
        if role == "full":
            require(service_images["cpamp"] == expected_ref,
                    "rendered compose image mismatch for cpamp")
    require(len(seen_index_digests) == len(ROLES),
            "pairing images must have distinct multi-arch index digests for slim and full")
    require(len(seen_plat_manifests) == len(ROLES) * len(PLATFORMS),
            "pairing platform manifest digests must be distinct across roles and architectures")
    require(len(seen_plat_configs) == len(ROLES) * len(PLATFORMS),
            "pairing platform image config digests must be distinct across roles and architectures")
    if archive_paths is None:
        archive_paths = {role: compose_path.parent / f"{role}.oci.tar" for role in ROLES}
    require(type(archive_paths) is dict and set(archive_paths) == set(ROLES),
            "archive_paths must provide both variant OCI archives (slim, full)")
    for role in ROLES:
        archive = archive_paths[role]
        require(isinstance(archive, Path) and archive.is_file(),
                f"missing required OCI archive for {role}: {archive}")
        verify_archive_anchor(archive, role, evidence, pairing, source_commit,
                              expected_version=archive_version)
    renderer = Path(__file__).with_name("render-embedded-compose.mjs")
    require(renderer.is_file(), "missing compose/pairing renderer: " + str(renderer))
    node_env = dict(os.environ)
    repo_node_modules = Path(__file__).resolve().parents[2] / "node_modules"
    if repo_node_modules.is_dir():
        existing = node_env.get("NODE_PATH", "")
        node_env["NODE_PATH"] = str(repo_node_modules) + (os.pathsep + existing if existing else "")
    with tempfile.TemporaryDirectory(prefix="cpamp-verify-pairing-") as temp_dir:
        ev_file = Path(temp_dir) / "candidate-evidence.json"
        ev_file.write_text(json.dumps(evidence), encoding="utf-8")
        pairing_file = Path(temp_dir) / "embedded-release-pairing.json"
        pairing_file.write_text(json.dumps(pairing), encoding="utf-8")
        cli_args = [
            "--verify",
            "--evidence", str(ev_file),
            "--compose", str(compose_path),
            "--pairing", str(pairing_file),
        ]
        if expected_version is not None:
            cli_args.extend(["--version", archive_version])
        for role in ROLES:
            cli_args.extend([f"--{role}-oci", str(archive_paths[role])])
        cmd = ["node", str(renderer), *cli_args]
        proc = subprocess.run(
            cmd, cwd=str(Path(__file__).resolve().parents[2]),
            env=node_env, capture_output=True, text=True, timeout=20, check=False,
        )
    require(proc.returncode == 0,
            "compose/pairing topology verification failed: " +
            (proc.stderr.strip() or proc.stdout.strip()))
    return pairing

def main():
    parser = argparse.ArgumentParser(
        description=__doc__,
        epilog=("Certifies Go build identity with go version -m via verify_archive_anchor for both variant OCI archives. "
                "Port verification guarantees the static ${CPAMP_PUBLIC_PORT:-18317}:18317 template, "
                "container side 18317/tcp and no other ports. The deployer chooses host bind "
                "address/port via CPAMP_PUBLIC_PORT=[HOST_IP:]PORT; verification does not read that variable."),
    )
    parser.add_argument("--slim", type=Path, help="Slim OCI archive from same local build event")
    parser.add_argument("--full", type=Path, help="Full OCI archive from same local build event")
    parser.add_argument("--source-commit")
    parser.add_argument("--build-event")
    parser.add_argument("--version", help="Expected candidate/release version (default: 2.0.0-r1candidate)")
    parser.add_argument("--source-root", type=Path, default=Path("."))
    parser.add_argument("--out", type=Path)
    parser.add_argument("--evidence", type=Path, help="Existing candidate-evidence.json for rendered pairing check")
    parser.add_argument("--verify-compose", type=Path, help="Rendered docker-compose.v2-embedded.yml to verify")
    parser.add_argument("--verify-pairing", type=Path, help="Rendered embedded-release-pairing.json to verify")
    args = parser.parse_args()
    if args.evidence and not args.out:
        require(args.verify_compose is not None and args.verify_pairing is not None,
                "--evidence mode requires --verify-compose and --verify-pairing")
        evidence = json_object(args.evidence.read_bytes(), "candidate evidence")
        archives = {
            role: getattr(args, role) or (args.evidence.parent / f"{role}.oci.tar")
            for role in ROLES
        }
        verify_rendered_pairing(evidence, args.verify_compose, args.verify_pairing, archives,
                                expected_version=args.version)
        print("VERIFIED RENDERED COMPOSE AND PAIRING AGAINST CANDIDATE EVIDENCE: " + str(args.verify_pairing) +
              " (Go build identity certified via go version -m; static port template -> container 18317/tcp only; "
              "host bind [HOST_IP:]PORT is the deployer choice via CPAMP_PUBLIC_PORT)")
        return
    require(all(getattr(args, role) is not None for role in ROLES) and
            args.source_commit and args.build_event and args.out is not None,
            "--slim, --full, --source-commit, --build-event and --out are required")
    expected_version = args.version if args.version is not None else CANDIDATE_VERSION
    evidence = verify({role: getattr(args, role) for role in ROLES},
                      args.source_commit, args.build_event, args.source_root,
                      expected_version=expected_version)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(evidence, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    if args.verify_compose is not None or args.verify_pairing is not None:
        require(args.verify_compose is not None and args.verify_pairing is not None,
                "both --verify-compose and --verify-pairing must be supplied together")
        verify_rendered_pairing(evidence, args.verify_compose, args.verify_pairing,
                                {role: getattr(args, role) for role in ROLES},
                                expected_version=args.version)
    print("STRUCTURAL CANDIDATE EVIDENCE ONLY; Release/Registry/Channel STOP: " + str(args.out))

if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, tarfile.TarError, json.JSONDecodeError, KeyError) as exc:
        print("STOP: invalid Embedded candidate: " + str(exc), file=sys.stderr)
        sys.exit(1)
