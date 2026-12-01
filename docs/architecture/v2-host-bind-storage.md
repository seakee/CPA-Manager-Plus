# Opt-In Single-Directory Host Bind Storage (`docker-compose.bind.yml`)

Default v2 deployments in `docker-compose.yml` use Docker named volumes (`cpamp-data:/data`), which remain unchanged. When you explicitly want host-filesystem persistence (easy directory backups, host mount visibility, external snapshots), PR B adds an opt-in **single-directory host bind mount** workflow.

## Design Invariants

1. **Single `/data` bind mount only (`create_host_path: false`)**
   - `docker-compose.bind.yml` mounts `${CPAMP_DATA_DIR}:/data` with `bind.create_host_path: false` and mounts **no** separate `/runtime` volume.
   - `cpamp-launcher` (`SelectRuntimeRoot`) automatically stores runtime, slots, Supervisor, and Gateway state under `/data/runtime` and `/data/runtime-secret` whenever `/runtime` is not a separate mount point.
   - Because `create_host_path: false` is set, Docker Compose refuses to auto-create an arbitrary root-owned host path if `CPAMP_DATA_DIR` is missing or mistyped.

2. **Strict POSIX & `O_NOFOLLOW` guarantees (zero permission relaxation)**
   - Inside `/data`, `cpamp-launcher` enforces exact numeric ownership and Unix permission modes:
     - `/data`: `0:10002`, mode `01771` (sticky bit preserved)
     - `/data/runtime`: `0:0`, mode `0711`
     - `/data/runtime-secret`: `0:10002`, mode `0750` (tokens `0640`)
     - `/data/runtime/supervisor`: `0:10001`, mode `0710`
     - `/data/runtime/gateway`: `10001:10001`, mode `0700`
   - `prepare.go` performs FD-anchored (`O_NOFOLLOW`) mutations and read-back `Fstat`/`Lstat` verification—including root `/data` (`0:10002 / 01771`) and recursive Gateway `fchown` verification—failing closed with filesystem diagnostics if the host mount strips numeric `uid:gid` or mode bits.
   - `cpamp-launcher storage-check` holds an `O_DIRECTORY|O_NOFOLLOW` descriptor on `/data` while verifying real non-symlink directories, optional emptiness (`--require-empty`), root `/data` `0:10002 / 01771` persistence, subdirectory `0:10002 / 01771` and `10001:10001 / 0700` persistence, `0640` token file + atomic `rename`, and local POSIX advisory `flock` before startup or migration.

3. **Storage Identity Pinning (`CPAMP_STORAGE_ID`)**
   - `bin/cpamp-docker-storage.sh prepare`, `bin/cpamp-docker-storage.sh migrate`, and `bin/upgrade-cpamp-v2.sh --target-data-dir` publish `<data-dir>/.cpamp-storage-id` (`root:root`, mode `0644`, single-link regular file) via a private `0700` root staging directory, FD-anchored `write` -> `fchown` -> `fchmod` -> `fstat` -> `fsync`, non-replacing atomic publish (`RENAME_NOREPLACE` / `RENAME_EXCL`, with `Linkat` + `Unlinkat` fallback where unsupported), and parent directory `fsync`.
   - On startup, a non-empty `CPAMP_STORAGE_ID` requires the launcher to verify `/data/.cpamp-storage-id` on one `openat(O_NOFOLLOW|O_NONBLOCK)` descriptor before directory mutation. Unset or empty skips startup identity verification entirely for backwards compatibility. Use `storage-check --expect-storage-id ID` to require an explicit match offline.

## Host Filesystem Requirements & Scope Caveats

Use a **local Linux POSIX filesystem** (`ext4`, `xfs`, `btrfs`, `zfs`). On macOS Docker Desktop, VirtioFS host shares do not enforce advisory `flock`/`fcntl` lock exclusion (`storage-check` rejects them at the `flock` step); use Docker named volumes (`docker-compose.yml`) on macOS Docker Desktop or a Linux VM-local ext4 path.

Docker bind-source paths cannot contain a comma (`,`), double quote (`"`), newline, CR, or other control character. Both helpers reject these before constructing `--mount` arguments.

Unsupported mounts and diagnostic boundaries:
- **NTFS / FAT / exFAT / SMB / CIFS / 9P**: do not persist numeric `uid:gid` (`0:10002`, `10001:10001`) or Unix mode bits (`01771`, `0700`); `storage-check` and `prepare.go` fail closed on `fchown`/`fchmod` or read-back mismatch.
- **NFS & network filesystems (`flock` scope caveat)**: `storage-check` only proves **single-kernel local POSIX advisory `flock` exclusion** between two descriptors in the container. A passing `flock` check does **not** prove cross-client network lock coherence or SQLite WAL shared-memory safety over NFS/SMB; root-squashed NFS also blocks `0:10002` / `10001:10001` ownership (`EPERM`). Always place `/data` on local storage in production.
- **Filesystem type identification**: `Statfs` magic names (`ext4`, `xfs`, `btrfs`, `zfs`, `nfs`, `smb`, `ntfs`, `9p`, `fuse`, etc.) are best-effort hints; acceptance is always decided by actual FD-level ownership, mode, rename, and `flock` probes.
- **SELinux-enforcing hosts (RHEL/Fedora/CentOS)**: ensure the private host directory carries a container-writable label (e.g. `chcon -Rt svirt_sandbox_file_t /srv/cpamp/data` or `:Z` on a dedicated private bind mount).
- **Do not pre-create subdirectories**: never pre-create `/data/runtime` or `/data/runtime-secret` as a non-root host user. Start from a clean empty directory and let `cpamp-launcher` initialize `/data`.
---

## Workflow 1: Fresh Docker Deployment (`docker-compose.bind.yml`)

```bash
# 1. Prepare and verify an empty POSIX host directory (writes CPAMP_DATA_DIR, CPAMP_STORAGE_ID, CPAMP_IMAGE)
bash bin/cpamp-docker-storage.sh prepare \
  --image ghcr.io/seakee/cpa-manager-plus:2.x.y \
  --pull \
  --data-dir /srv/cpamp/data \
  --create \
  --env-file .env.bind

# 2. Start the v2 stack using docker-compose.bind.yml
docker compose -f docker-compose.bind.yml --env-file .env.bind up -d
```

To verify an existing directory offline at any time without altering data:

```bash
docker run --rm --network none --user 0:0 \
  --mount type=bind,src=/srv/cpamp/data,dst=/data \
  --entrypoint /usr/local/bin/cpamp-launcher \
  seakee/cpa-manager-plus:latest \
  storage-check --data-dir /data --expect-storage-id "$CPAMP_STORAGE_ID" --json
```

---

## Workflow 2: Upgrading 1.x Directly to a Host Bind Directory

`bin/upgrade-cpamp-v2.sh --target-data-dir <abs-path>` runs a `manifest_version=2` (`single-bind-data` topology) upgrade:

1. **Pre-stop validation** (zero downtime if any check fails):
   - Verifies `--target-data-dir` exists, is not a symlink, is readable and empty, and does not overlap `--state-dir` or any 1.x source/CPA bind mounts.
   - Runs `cpamp-launcher storage-check --data-dir /data --require-empty --json` inside the pinned v2 image before stopping 1.x (and re-runs daemon-side checks across `--resume` before crossing the 1.x stop boundary).
2. **Offline upgrade**:
   - Stops 1.x cleanly, atomically initializes and verifies `<target-data-dir>/.cpamp-storage-id`, runs `upgrade preflight`, `upgrade run` (creating `$operation-backup` volume), and `upgrade reconcile --json`.
   - Launches `$operation` with `/data` bound to `<target-data-dir>`, `/upgrade/backup` mounted `:ro`, no `/runtime` volume, and `CPAMP_STORAGE_ID` pinned.
3. **Checkpointed Compose handoff** (`handoff-prepared -> handoff-stopped -> handed-off`):
   - Once reconciliation and routing activation are complete in the Upgrade UI, hand off from the temporary upgrade container to `docker-compose.bind.yml`.
   - Handoff writes lossless dotenv + Compose override files (`host.docker.internal:host-gateway`, original networks, concrete IP/port bindings, `TZ`, and approved `--inherit-env` references without plaintext secrets), strips ambient `COMPOSE_*`/`CPAMP_*` overrides (`DOCKER_*`/`COMPOSE_*` are forbidden in `--inherit-env`), pre-validates project ownership and rendered `docker compose config` before stopping `$operation`, creates `cpa-manager-plus` with `--no-deps --no-start`, verifies container identity before `start`, confirms console readiness and external CPA reachability, and persists `handed-off` before idempotently removing the retired temporary container:
```bash
# Step A: Run 1.x -> v2 upgrade targeting an empty host directory
mkdir -p /srv/cpamp/data
bash bin/upgrade-cpamp-v2.sh \
  --image ghcr.io/seakee/cpa-manager-plus:2.x.y \
  --target-data-dir /srv/cpamp/data \
  --state-dir /srv/cpamp/upgrade-state

# Step B: Complete reconciliation/activation in the Upgrade UI if prompted, then hand off:
bash bin/upgrade-cpamp-v2.sh \
  --state-dir /srv/cpamp/upgrade-state \
  --handoff-compose
```

If interrupted at any checkpoint (`handoff-prepared`, `handoff-stopped`, or `handed-off` cleanup), re-run `--state-dir ... --handoff-compose` to resume cleanly, or run `--state-dir ... --rollback`: rollback resolves and stops the handed-off v2 container directly by its recorded full container ID and `dev.cpamp.upgrade.operation` label (failing closed if container state cannot be verified) and confirms zero v2 containers remain running before restarting original 1.x containers.

After a normal Compose recreate, rollback accepts a replacement only after verifying its operation and Compose labels and `/data` bind. If the service was removed entirely, inspect the deployment, then use `--rollback --confirm-v2-removed`. This does not override Docker inspection errors or permit restarting 1.x while another container holds the directory.

---

## Workflow 3: Migrating Existing Named Volumes (`cpamp-data` -> Host Directory)

If you already run v2 with named volumes (`docker-compose.yml` `cpamp-data`, or split `/data` + `/runtime` volumes), migrate non-destructively with `bin/cpamp-docker-storage.sh migrate`. Pass `--target-image` (with `--pull` if not yet local) pointing to a v2 release that includes `cpamp-launcher storage-check`—even when migrating from an older v2 container whose `.Image` predates `storage-check`:

```bash
# Auto-discovers /data (and optional /runtime) volumes from --container, probes with --target-image:
bash bin/cpamp-docker-storage.sh migrate \
  --container cpa-manager-plus-cpa-manager-plus-1 \
  --target-image ghcr.io/seakee/cpa-manager-plus:2.x.y \
  --pull \
  --target-data-dir /srv/cpamp/data \
  --create \
  --env-file .env.bind

# Start Compose against the migrated host directory (uses CPAMP_IMAGE written to .env.bind):
docker compose -f docker-compose.bind.yml --env-file .env.bind up -d
```

- `migrate` decouples `--target-image` from the old container's `.Image`, runs `storage-check --require-empty` **before** stopping the source container, and writes the verified `CPAMP_IMAGE`, `CPAMP_DATA_DIR`, and `CPAMP_STORAGE_ID` to `--env-file`.
- It fails closed if `docker ps` volume-holder checks fail or report any other running holder before or after copy.
- Keep **zero external writers** on both source volumes for the entire offline migration, including host processes, scheduled jobs and other Docker clients. Holder checks alone cannot establish this. Reserve the destination for this operation as well.
- Both named volumes are read-only. `migrate` archives with `tar --numeric-owner`, checks both FIFO endpoints, and compares NUL-delimited entry sets inside a private per-run staging directory. Copy or verification failure removes only that staging directory and restores the original source. Promotion never overwrites existing entries. If promotion or the final `storage-check` fails, the original is restarted; inspect the retained target before retrying. No failure path wipes the bind root.
- Original named volumes are **never deleted or modified**, providing immediate rollback to `docker-compose.yml` if needed.
