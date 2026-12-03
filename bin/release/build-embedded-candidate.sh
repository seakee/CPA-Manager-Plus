#!/usr/bin/env bash
# Local-only R1-1 multi-arch (linux/amd64, linux/arm64) source/OCI evidence.
# No Registry, GitHub Release or Channel writes.
# CPAMP_CANDIDATE_LOAD=1 additionally synthesizes a single-host-arch Docker tar
# directly from each verified multi-arch OCI archive without rebuilding, loads it
# into the local engine, and asserts its image ID and layer digests match that
# platform's recorded imageConfigDigest and OCI blobs.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
candidate_version="2.0.0-r1candidate"
version_flag_seen=0
positional=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --version)
      if [[ $# -lt 2 ]]; then
        echo "Usage: bash bin/release/build-embedded-candidate.sh [--version VERSION] ABSOLUTE_EMPTY_OUTPUT_DIR" >&2
        exit 2
      fi
      if [[ "$version_flag_seen" -eq 1 ]]; then
        echo "STOP: duplicate --version flag." >&2
        exit 2
      fi
      candidate_version="$2"
      version_flag_seen=1
      shift 2
      ;;
    --version=*)
      if [[ "$version_flag_seen" -eq 1 ]]; then
        echo "STOP: duplicate --version flag." >&2
        exit 2
      fi
      candidate_version="${1#--version=}"
      version_flag_seen=1
      shift
      ;;
    -*)
      echo "Usage: bash bin/release/build-embedded-candidate.sh [--version VERSION] ABSOLUTE_EMPTY_OUTPUT_DIR" >&2
      exit 2
      ;;
    *)
      positional+=("$1")
      shift
      ;;
  esac
done
if [[ ${#positional[@]} -ne 1 ]]; then
  echo "Usage: bash bin/release/build-embedded-candidate.sh [--version VERSION] ABSOLUTE_EMPTY_OUTPUT_DIR" >&2
  exit 2
fi
if [[ -z "$candidate_version" ]] || [[ "${#candidate_version}" -gt 128 ]] || [[ ! "$candidate_version" =~ ^[A-Za-z0-9][A-Za-z0-9._+-]*$ ]]; then
  echo "STOP: invalid candidate version: $candidate_version" >&2
  exit 2
fi
candidate_version_lower="$(printf '%s' "$candidate_version" | tr '[:upper:]' '[:lower:]')"
if [[ "$candidate_version_lower" == "latest" || "$candidate_version_lower" == "unknown" ]]; then
  echo "STOP: candidate version must not be latest or unknown: $candidate_version" >&2
  exit 2
fi
output="${positional[0]}"
if [[ "$output" != /* ]]; then
  echo "Use an absolute empty output directory outside the repository." >&2
  exit 2
fi
if [[ -e "$output" ]]; then
  if [[ ! -d "$output" ]]; then
    echo "STOP: OCI output directory must be empty." >&2
    exit 2
  fi
  output_entries="$(LC_ALL=C ls -A -- "$output" && printf .)" || {
    echo "STOP: failed to inspect OCI output directory: $output" >&2
    exit 2
  }
  output_entries="${output_entries%.}"
  if [[ -n "$output_entries" ]]; then
    echo "STOP: OCI output directory must be empty." >&2
    exit 2
  fi
fi
# Never allow the output to enter Docker build context on subsequent roles.
python3 - "$PWD" "$output" <<'PY'
import pathlib, sys
source = pathlib.Path(sys.argv[1]).resolve()
destination = pathlib.Path(sys.argv[2]).resolve()
if destination == source or source in destination.parents:
    raise SystemExit("STOP: OCI output must be outside the source tree")
if destination.exists() and not destination.is_dir():
    raise SystemExit("STOP: OCI output path is not a directory")
PY
if [[ -n "$(git status --porcelain)" ]]; then
  echo "STOP: build requires a clean source tree." >&2
  exit 1
fi
source_sha="$(git rev-parse --verify HEAD)"
build_date="${BUILD_DATE:-$(date -u +%Y-%m-%dT%H:%M:%SZ)}"
if [[ ! "$build_date" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$ ]]; then
  echo "invalid BUILD_DATE: $build_date (expected YYYY-MM-DDTHH:MM:SSZ)" >&2
  exit 1
fi
event="local-r1-$(python3 -c 'import uuid; print(uuid.uuid4().hex)')"
docker buildx version >/dev/null
# Final Go binary/module identity is read without execution by go version -m.
go version >/dev/null

# The OCI exporter needs a container-driver builder: the docker driver rejects
# `type=oci`. Select the builder explicitly instead of trusting an ambient
# default, so a run can never silently export a different candidate format.
builder_args=()
if [[ -n "${CPAMP_CANDIDATE_BUILDER:-}" ]]; then
  if ! docker buildx inspect "$CPAMP_CANDIDATE_BUILDER" >/dev/null 2>&1; then
    echo "STOP: buildx builder not found: $CPAMP_CANDIDATE_BUILDER" >&2
    exit 1
  fi
  builder_args=(--builder "$CPAMP_CANDIDATE_BUILDER")
elif [[ "$(docker buildx inspect 2>/dev/null | awk '/^Driver:/ {print $2; exit}')" == "docker" ]]; then
  echo "STOP: the default buildx builder uses the docker driver, which cannot export an OCI layout." >&2
  echo "STOP: select a container builder with CPAMP_CANDIDATE_BUILDER=<name>." >&2
  exit 1
fi

# Materialize one commit-addressed, disposable context. All variant builds and
# the final verifier consume this same tree; the caller's working tree cannot
# change the bytes between slim and full builds.
snapshot="$(mktemp -d "${TMPDIR:-/tmp}/cpamp-r1-context.XXXXXXXX")"
cleanup() {
  chmod -R u+w "$snapshot" >/dev/null 2>&1 || :
  rm -rf -- "$snapshot"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
python3 - "$PWD" "$snapshot" <<'PY'
import pathlib, sys
source = pathlib.Path(sys.argv[1]).resolve()
snapshot = pathlib.Path(sys.argv[2]).resolve()
if snapshot == source or source in snapshot.parents:
    raise SystemExit("STOP: candidate snapshot must be outside the source tree")
PY
git archive --format=tar "$source_sha" | tar -xf - -C "$snapshot"
chmod -R a-w "$snapshot"

# Stamped labels are candidate source claims, NOT signed producer provenance.
mkdir -p "$output"

for role in slim full; do
  file=Dockerfile
  target="$role"
  args=(
    --platform linux/amd64,linux/arm64
    --build-arg "SOURCE_COMMIT=$source_sha"
    --build-arg "BUILD_DATE=$build_date"
    --build-arg "VERSION=$candidate_version"
    --tag "cpamp-r1-$role:candidate"
    --label "org.opencontainers.image.revision=$source_sha"
    --label "org.opencontainers.image.source=https://github.com/cpamp-hq/cpamp"
    --label "org.opencontainers.image.version=$candidate_version"
    --label "io.cpamp.candidate.event=$event"
    --label "io.cpamp.candidate.role=$role"
    --provenance=false
    --sbom=false
    # Multi-platform builds export an OCI Image Layout archive (index.json ->
    # multi-arch OCI Image Index -> linux/amd64 & linux/arm64 manifests).
    # The docker exporter rejects multi-platform builds; opt-in local load
    # synthesizes a host-arch docker tar directly from this verified archive.
    --output "type=oci,name=cpamp-r1-$role:candidate,dest=$output/$role.oci.tar"
  )
  if [[ -n "$target" ]]; then args+=(--target "$target"); fi
  # `${arr[@]+...}` keeps the empty array legal under `set -u` in bash 3.2.
  docker buildx build ${builder_args[@]+"${builder_args[@]}"} "${args[@]}" \
    --file "$snapshot/$file" "$snapshot"
done

python3 "$snapshot/bin/release/verify-embedded-candidate.py" \
  --version "$candidate_version" \
  --source-root "$snapshot" --source-commit "$source_sha" --build-event "$event" \
  --slim "$output/slim.oci.tar" \
  --full "$output/full.oci.tar" \
  --out "$output/candidate-evidence.json"

if [[ -d "$PWD/node_modules" ]]; then
  export NODE_PATH="$PWD/node_modules${NODE_PATH:+:$NODE_PATH}"
fi
node "$snapshot/bin/release/render-embedded-compose.mjs" \
  --version "$candidate_version" \
  --evidence "$output/candidate-evidence.json" \
  --compose-out "$output/docker-compose.v2-embedded.yml" \
  --pairing-out "$output/embedded-release-pairing.json"

python3 "$snapshot/bin/release/verify-embedded-candidate.py" \
  --version "$candidate_version" \
  --evidence "$output/candidate-evidence.json" \
  --slim "$output/slim.oci.tar" \
  --full "$output/full.oci.tar" \
  --verify-compose "$output/docker-compose.v2-embedded.yml" \
  --verify-pairing "$output/embedded-release-pairing.json"
# Opt-in local load. The multi-arch OCI archive stays the verified evidence
# artifact; for local engine testing we synthesize a single-host-arch docker tar
# directly from the verified OCI blobs (without rebuilding), load it, and assert
# the loaded image ID and layer digests match the recorded host platform entry.
if [[ "${CPAMP_CANDIDATE_LOAD:-0}" == "1" ]]; then
  case "$(uname -m)" in
    x86_64|amd64) host_arch="amd64" ;;
    aarch64|arm64) host_arch="arm64" ;;
    *)
      echo "STOP: unsupported host architecture for local candidate load: $(uname -m)" >&2
      exit 1
      ;;
  esac
  host_platform="linux/${host_arch}"
  load_records=()
  for role in slim full; do
    reference="cpamp-r1-$role:candidate"
    python3 - "$output/$role.oci.tar" "$output/$role.docker.tar" "$output/candidate-evidence.json" "$role" "$host_platform" "$reference" <<'PY'
import hashlib, io, json, sys, tarfile

oci_path, transport_path, evidence_path, role, host_platform, reference = sys.argv[1:7]
host_os, host_arch = host_platform.split("/", 1)


def sha256_digest(data):
    return "sha256:" + hashlib.sha256(data).hexdigest()


def read_member(archive, name):
    try:
        item = archive.getmember(name)
    except KeyError:
        item = archive.getmember("./" + name)
    return archive.extractfile(item).read()


def blob_path(digest_value):
    algorithm, value = digest_value.split(":", 1)
    assert algorithm == "sha256", "unsupported digest algorithm: " + algorithm
    return "blobs/" + algorithm + "/" + value


def read_verified_blob(archive, digest_value):
    data = read_member(archive, blob_path(digest_value))
    assert sha256_digest(data) == digest_value, "OCI blob digest mismatch: " + digest_value
    return data


with open(evidence_path, encoding="utf-8") as handle:
    evidence = json.load(handle)
role_evidence = evidence["images"][role]
plat_evidence = role_evidence["platforms"][host_platform]

with tarfile.open(oci_path, mode="r:*") as oci:
    layout_index = json.loads(read_member(oci, "index.json"))
    top_descriptors = layout_index.get("manifests") or []
    assert len(top_descriptors) == 1, "verified multi-arch OCI archive must hold one top-level index descriptor"
    index_digest = top_descriptors[0]["digest"]
    assert index_digest == role_evidence["manifestDigest"], "OCI image index digest mismatch against evidence"
    image_index = json.loads(read_verified_blob(oci, index_digest))
    matches = [
        desc for desc in (image_index.get("manifests") or [])
        if isinstance(desc, dict)
        and isinstance(desc.get("platform"), dict)
        and desc["platform"].get("os") == host_os
        and desc["platform"].get("architecture") == host_arch
    ]
    assert len(matches) == 1, "verified multi-arch OCI index must contain one manifest for " + host_platform
    manifest_digest = matches[0]["digest"]
    assert manifest_digest == plat_evidence["manifestDigest"], "platform manifest digest mismatch against evidence"
    manifest = json.loads(read_verified_blob(oci, manifest_digest))
    config_digest = manifest["config"]["digest"]
    assert config_digest == plat_evidence["imageConfigDigest"], "platform config digest mismatch against evidence"
    config_bytes = read_verified_blob(oci, config_digest)
    config_rel = blob_path(config_digest)

    written = set()
    layer_rels = []
    with tarfile.open(transport_path, mode="w:") as out_tar:
        def add_bytes(name, payload):
            if name in written:
                return
            written.add(name)
            info = tarfile.TarInfo(name=name)
            info.size = len(payload)
            info.mode = 0o644
            info.uid = 0
            info.gid = 0
            info.mtime = 0
            out_tar.addfile(info, io.BytesIO(payload))

        add_bytes(config_rel, config_bytes)
        for layer in manifest["layers"]:
            layer_digest = layer["digest"]
            layer_bytes = read_verified_blob(oci, layer_digest)
            layer_rel = blob_path(layer_digest)
            add_bytes(layer_rel, layer_bytes)
            layer_rels.append(layer_rel)

        docker_manifest = json.dumps([{
            "Config": config_rel,
            "RepoTags": [reference],
            "Layers": layer_rels,
        }], indent=2).encode("utf-8") + b"\n"
        add_bytes("manifest.json", docker_manifest)
PY
    if ! docker load --input "$output/$role.docker.tar" >/dev/null; then
      echo "STOP: docker load rejected the build transport for $role." >&2
      exit 1
    fi
    expected_id="$(python3 - "$output/candidate-evidence.json" "$role" "$host_platform" <<'PY'
import json, sys
with open(sys.argv[1], encoding="utf-8") as handle:
    print(json.load(handle)["images"][sys.argv[2]]["platforms"][sys.argv[3]]["imageConfigDigest"])
PY
)"
    actual_id="$(docker image inspect --format '{{.Id}}' "$reference" 2>/dev/null || true)"
    if [[ -z "$actual_id" ]]; then
      echo "STOP: the build transport did not carry the reference $reference." >&2
      exit 1
    fi
    if [[ "$actual_id" != "$expected_id" ]]; then
      echo "STOP: loaded image identity differs from the verified candidate for $role." >&2
      echo "STOP: expected $expected_id, loaded $actual_id." >&2
      exit 1
    fi
    record="$(python3 - "$output/$role.oci.tar" "$output/$role.docker.tar" "$role" "$host_platform" "$expected_id" "$actual_id" <<'PY'
import hashlib, json, sys, tarfile

oci_path, transport_path, role, host_platform, expected_id, actual_id = sys.argv[1:7]
host_os, host_arch = host_platform.split("/", 1)


def member(path, name):
    with tarfile.open(path) as archive:
        try:
            item = archive.getmember(name)
        except KeyError:
            item = archive.getmember("./" + name)
        return archive.extractfile(item).read()


def blob_path(digest_value):
    algorithm, value = digest_value.split(":", 1)
    return "blobs/" + algorithm + "/" + value


layout_index = json.loads(member(oci_path, "index.json"))
top_descriptors = layout_index.get("manifests") or []
assert len(top_descriptors) == 1, "verified multi-arch OCI archive must hold one top-level index descriptor"
image_index = json.loads(member(oci_path, blob_path(top_descriptors[0]["digest"])))
matches = [
    desc for desc in (image_index.get("manifests") or [])
    if isinstance(desc, dict)
    and isinstance(desc.get("platform"), dict)
    and desc["platform"].get("os") == host_os
    and desc["platform"].get("architecture") == host_arch
]
assert len(matches) == 1, "verified multi-arch OCI index must contain one manifest for " + host_platform
manifest = json.loads(member(oci_path, blob_path(matches[0]["digest"])))
oci_config = manifest["config"]["digest"]
oci_layers = [layer["digest"] for layer in manifest["layers"]]
transported = json.loads(member(transport_path, "manifest.json"))
assert len(transported) == 1, "build transport must hold one image"
entry = transported[0]
transport_config = "sha256:" + entry["Config"].removeprefix("blobs/").split("/", 1)[1]
transport_layers = ["sha256:" + layer.removeprefix("blobs/").split("/", 1)[1]
                    for layer in entry["Layers"]]
assert expected_id == actual_id == oci_config == transport_config, "config digest mismatch"
assert transport_layers == oci_layers, "layer digest mismatch"
assert "sha256:" + hashlib.sha256(member(transport_path, entry["Config"])).hexdigest() == oci_config, "transport config blob mismatch"
for layer_path, expected_layer in zip(entry["Layers"], oci_layers):
    assert "sha256:" + hashlib.sha256(member(transport_path, layer_path)).hexdigest() == expected_layer, "transport layer blob mismatch"
print(json.dumps({
    "role": role,
    "platform": host_platform,
    "reference": "cpamp-r1-" + role + ":candidate",
    "imageId": actual_id,
    "imageConfigDigest": expected_id,
    "configBlobMatchesOCI": True,
    "layerDigestsMatchOCI": True,
    "layers": len(oci_layers),
    "transport": "single-arch docker tar synthesized from verified multi-arch OCI archive",
}))
PY
)"
    load_records+=("$record")
    printf 'LOAD PASS %s (%s) %s\n' "$reference" "$host_platform" "$actual_id"
  done
  python3 - "$output/load-evidence.json" "$host_platform" "${load_records[@]}" <<'PY'
import json, sys
host_platform = sys.argv[2]
records = [json.loads(value) for value in sys.argv[3:]]
with open(sys.argv[1], "w", encoding="utf-8") as handle:
    json.dump({
        "schemaVersion": 2,
        "hostPlatform": host_platform,
        "status": "LOCAL_LOAD_IDENTITY_ONLY_NOT_RELEASE_QUALIFIED",
        "note": "host-arch docker tar is synthesized directly from verified multi-arch OCI blobs without rebuilding; the multi-arch OCI archive remains the verified evidence",
        "images": {record["role"]: record for record in records},
    }, handle, indent=2, sort_keys=True)
    handle.write("\n")
PY
  chmod 600 "$output/load-evidence.json"
fi
echo "STOP: local OCI evidence is NOT a signed production receipt or release."
