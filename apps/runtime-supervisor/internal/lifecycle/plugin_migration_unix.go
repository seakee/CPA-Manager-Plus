//go:build unix

package lifecycle

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"

	"golang.org/x/sys/unix"

	"github.com/seakee/cpa-manager-plus/apps/runtime-supervisor/internal/cpaprocess"
)

// ensurePluginDir creates the child-owned plugin root (<gatewayDir>/plugins)
// and its Gateway parent if absent, validating every inode via openat(O_NOFOLLOW)
// + Fstat (real directory, same filesystem device as parent, trusted owner,
// private mode) and applying Fchown/Fchmod directly on the validated FD so a
// concurrent replacement by the CPA child cannot redirect privileged metadata
// writes outside the validated directory.
func ensurePluginDir(name string, child *cpaprocess.ChildIdentity) error {
	clean := filepath.Clean(name)
	parentPath := filepath.Dir(clean)
	base := filepath.Base(clean)
	if base == "" || base == "." || base == "/" {
		return ErrPersistenceUnavailable
	}

	parentFD, parentSt, err := openOrCreateTrustedParentFD(parentPath, child)
	if err != nil {
		return err
	}
	defer unix.Close(parentFD)

	if err := unix.Mkdirat(parentFD, base, 0o700); err != nil && !errors.Is(err, unix.EEXIST) {
		return err
	}
	dirFD, err := unix.Openat(parentFD, base, unix.O_RDONLY|unix.O_DIRECTORY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
	if err != nil {
		return ErrPersistenceUnavailable
	}
	defer unix.Close(dirFD)

	var st unix.Stat_t
	if err := unix.Fstat(dirFD, &st); err != nil {
		return ErrPersistenceUnavailable
	}
	if st.Mode&unix.S_IFMT != unix.S_IFDIR || uint64(st.Dev) != uint64(parentSt.Dev) {
		return ErrPersistenceUnavailable
	}
	if !trustedOwnerUID(st.Uid, child) || st.Mode&0o077 != 0 {
		return ErrPersistenceUnavailable
	}
	if child != nil {
		if err := unix.Fchown(dirFD, int(child.UID), int(child.GID)); err != nil {
			return errors.Join(ErrPersistenceUnavailable, err)
		}
	}
	if err := unix.Fchmod(dirFD, 0o700); err != nil {
		return err
	}
	return nil
}

func openOrCreateTrustedParentFD(parentPath string, child *cpaprocess.ChildIdentity) (int, unix.Stat_t, error) {
	created := false
	fd, err := unix.Open(parentPath, unix.O_RDONLY|unix.O_DIRECTORY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
	if errors.Is(err, unix.ENOENT) {
		mkErr := os.Mkdir(parentPath, 0o700)
		if mkErr != nil && !errors.Is(mkErr, os.ErrExist) {
			return -1, unix.Stat_t{}, mkErr
		}
		created = mkErr == nil
		fd, err = unix.Open(parentPath, unix.O_RDONLY|unix.O_DIRECTORY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
	}
	if err != nil {
		return -1, unix.Stat_t{}, ErrPersistenceUnavailable
	}

	var st unix.Stat_t
	if err := unix.Fstat(fd, &st); err != nil {
		_ = unix.Close(fd)
		return -1, unix.Stat_t{}, ErrPersistenceUnavailable
	}
	if st.Mode&unix.S_IFMT != unix.S_IFDIR || !trustedOwnerUID(st.Uid, child) || st.Mode&0o022 != 0 {
		_ = unix.Close(fd)
		return -1, unix.Stat_t{}, ErrPersistenceUnavailable
	}
	if created {
		if child != nil {
			if err := unix.Fchown(fd, int(child.UID), int(child.GID)); err != nil {
				_ = unix.Close(fd)
				return -1, unix.Stat_t{}, errors.Join(ErrPersistenceUnavailable, err)
			}
		}
		if err := unix.Fchmod(fd, 0o700); err != nil {
			_ = unix.Close(fd)
			return -1, unix.Stat_t{}, err
		}
	}
	return fd, st, nil
}

// migrateLegacyPluginsIfNeeded idempotently relocates an existing staged
// destination from legacy <supervisorRoot>/plugins to canonical
// <gatewayDir>/plugins before CPA spawns.
//
// Invariants:
//   - Caller holds the Executor lifecycle serialization while CPA is stopped.
//   - Defers migration while <runtimeRoot>/cpamp/slot-state.json reports state
//     "trial" or "recovery_required", so an interrupted CPAMP slot trial rolled
//     back by an already-shipped pre-relocation base launcher sees an untouched
//     destination/config.yaml whose plugins.dir remains <supervisorRoot>/plugins.
//   - Only runs when destination/config.yaml explicitly sets plugins.dir to
//     legacyPluginDir(); already-migrated or custom configs are a fast no-op.
//   - Uses O_NOFOLLOW|O_NONBLOCK so symlinks and FIFOs fail promptly without
//     blocking startup.
//   - Validates both legacyDir and targetDir against their trusted parent's
//     device, enforces launcher's Gateway walk depth budget (<= 16 from gateway),
//     refuses hardlinks (Nlink>1) and SHA-256 conflicts, publishes copied files
//     non-destructively via linkat (never overwriting a concurrent arrival), and
//     skips ephemeral .shadow directories.
func (d *destination) migrateLegacyPluginsIfNeeded() error {
	if d == nil {
		return nil
	}
	legacyDir := d.legacyPluginDir()
	targetDir := d.pluginDir()
	if legacyDir == "" || targetDir == "" || legacyDir == targetDir {
		return nil
	}

	if shouldDeferMigrationForSlotState(d.root) {
		return nil
	}

	rootFD, err := unix.Open(d.root, unix.O_RDONLY|unix.O_DIRECTORY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
	if err != nil {
		if errors.Is(err, unix.ENOENT) {
			return nil
		}
		return ErrPersistenceUnavailable
	}
	defer unix.Close(rootFD)

	var rootSt unix.Stat_t
	if err := unix.Fstat(rootFD, &rootSt); err != nil {
		return ErrPersistenceUnavailable
	}
	if rootSt.Mode&unix.S_IFMT != unix.S_IFDIR || rootSt.Uid != uint32(os.Geteuid()) || rootSt.Mode&0o022 != 0 {
		return ErrPersistenceUnavailable
	}

	rawConfig, cfgSt, err := readTrustedDestinationConfig(rootFD, uint64(rootSt.Dev), d.child)
	if err != nil {
		if errors.Is(err, unix.ENOENT) {
			return nil
		}
		return err
	}

	updatedConfig, changed, err := rewriteLegacyPluginDirConfig(rawConfig, legacyDir, targetDir)
	if err != nil {
		return err
	}
	if !changed {
		return nil
	}

	// Ensure canonical <gatewayDir>/plugins exists, is child-owned, and sits on
	// the same filesystem device as <gatewayDir>.
	if err := ensurePluginDir(targetDir, d.child); err != nil {
		return err
	}

	// Copy any installed plugin tree from legacyDir into targetDir before
	// publishing the updated plugins.dir in destination/config.yaml.
	if err := copyLegacyPluginTreeIfPresent(legacyDir, targetDir, d.child); err != nil {
		return err
	}

	ownerUID, ownerGID := cfgSt.Uid, cfgSt.Gid
	if d.child != nil {
		ownerUID, ownerGID = d.child.UID, d.child.GID
	}
	return atomicReplaceDestinationConfig(rootFD, updatedConfig, ownerUID, ownerGID, d.child != nil)
}

// shouldDeferMigrationForSlotState checks <runtimeRoot>/cpamp/slot-state.json
// without following symlinks. It returns true while a CPAMP slot trial or
// recovery_required state is active (or if an existing slot-state.json cannot
// be safely parsed), deferring plugins.dir migration until the slot commits so
// an already-shipped pre-relocation base launcher can execute cold-start
// trial_boot_loop rollback against an unmodified destination/config.yaml.
func shouldDeferMigrationForSlotState(destinationRoot string) bool {
	runtimeRoot := filepath.Dir(filepath.Dir(filepath.Clean(destinationRoot)))
	if runtimeRoot == "" || runtimeRoot == "." || runtimeRoot == "/" {
		return false
	}
	cpampDir := filepath.Join(runtimeRoot, "cpamp")
	cpampFD, err := unix.Open(cpampDir, unix.O_RDONLY|unix.O_DIRECTORY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
	if err != nil {
		if errors.Is(err, unix.ENOENT) {
			return false
		}
		return true
	}
	defer unix.Close(cpampFD)

	var cpampSt unix.Stat_t
	if err := unix.Fstat(cpampFD, &cpampSt); err != nil {
		return true
	}
	if cpampSt.Mode&unix.S_IFMT != unix.S_IFDIR || cpampSt.Uid != uint32(os.Geteuid()) || cpampSt.Mode&0o022 != 0 {
		return true
	}

	fd, err := unix.Openat(cpampFD, "slot-state.json", unix.O_RDONLY|unix.O_NOFOLLOW|unix.O_CLOEXEC|unix.O_NONBLOCK, 0)
	if err != nil {
		if errors.Is(err, unix.ENOENT) {
			return false
		}
		return true
	}
	f := os.NewFile(uintptr(fd), "slot-state.json")
	defer f.Close()

	var st unix.Stat_t
	if err := unix.Fstat(fd, &st); err != nil {
		return true
	}
	if st.Mode&unix.S_IFMT != unix.S_IFREG || uint64(st.Dev) != uint64(cpampSt.Dev) || st.Nlink != 1 || st.Uid != uint32(os.Geteuid()) || st.Mode&0o022 != 0 {
		return true
	}
	if st.Size < 0 || st.Size > maxSlotStateReadBytes {
		return true
	}
	raw, err := io.ReadAll(io.LimitReader(f, maxSlotStateReadBytes+1))
	if err != nil || len(raw) > maxSlotStateReadBytes {
		return true
	}
	var parsed struct {
		State string `json:"state"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return true
	}
	switch parsed.State {
	case "none", "committed", "rolled_back":
		return false
	default:
		// "trial", "recovery_required", or any unrecognized state defers migration.
		return true
	}
}

// DestinationUsesGatewayPluginDir reports whether destination/config.yaml
// currently sets effective plugins.dir to canonical <gatewayDir>/plugins.
// Missing destination/config.yaml returns (false, nil). Unreadable or untrusted
// files return an error so callers can fail closed.
func DestinationUsesGatewayPluginDir(destinationRoot, gatewayAuth string) (bool, error) {
	cleanDest := filepath.Clean(destinationRoot)
	cleanAuth := filepath.Clean(gatewayAuth)
	if cleanDest == "" || cleanDest == "." || cleanAuth == "" || cleanAuth == "." {
		return false, nil
	}
	targetDir := filepath.Join(filepath.Dir(cleanAuth), "plugins")
	if targetDir == "" {
		return false, nil
	}

	rootFD, err := unix.Open(cleanDest, unix.O_RDONLY|unix.O_DIRECTORY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
	if err != nil {
		if errors.Is(err, unix.ENOENT) {
			return false, nil
		}
		return false, ErrPersistenceUnavailable
	}
	defer unix.Close(rootFD)

	var rootSt unix.Stat_t
	if err := unix.Fstat(rootFD, &rootSt); err != nil {
		return false, ErrPersistenceUnavailable
	}
	if rootSt.Mode&unix.S_IFMT != unix.S_IFDIR || rootSt.Uid != uint32(os.Geteuid()) || rootSt.Mode&0o022 != 0 {
		return false, ErrPersistenceUnavailable
	}

	rawConfig, _, err := readTrustedDestinationConfigAnyChildOwner(rootFD, uint64(rootSt.Dev))
	if err != nil {
		if errors.Is(err, unix.ENOENT) {
			return false, nil
		}
		return false, err
	}

	dir, found, err := effectiveConfigPluginDir(rawConfig)
	if err != nil {
		return false, err
	}
	return found && dir == targetDir, nil
}

func readTrustedDestinationConfig(rootFD int, rootDev uint64, child *cpaprocess.ChildIdentity) ([]byte, unix.Stat_t, error) {
	return readDestinationConfigFD(rootFD, rootDev, func(uid uint32) bool {
		return trustedOwnerUID(uid, child)
	})
}

func readTrustedDestinationConfigAnyChildOwner(rootFD int, rootDev uint64) ([]byte, unix.Stat_t, error) {
	// Launcher runs as root (Docker) or the current user (Native); destination/config.yaml
	// is owned by CPA child UID (e.g. 10001) or current euid, inside a root-owned 0710/0700
	// destination directory.
	euid := uint32(os.Geteuid())
	return readDestinationConfigFD(rootFD, rootDev, func(uid uint32) bool {
		return euid == 0 || uid == euid
	})
}

func readDestinationConfigFD(rootFD int, rootDev uint64, allowOwner func(uint32) bool) ([]byte, unix.Stat_t, error) {
	fd, err := unix.Openat(rootFD, "config.yaml", unix.O_RDONLY|unix.O_NOFOLLOW|unix.O_CLOEXEC|unix.O_NONBLOCK, 0)
	if err != nil {
		if errors.Is(err, unix.ENOENT) {
			return nil, unix.Stat_t{}, unix.ENOENT
		}
		return nil, unix.Stat_t{}, ErrPersistenceUnavailable
	}
	file := os.NewFile(uintptr(fd), "config.yaml")
	defer file.Close()

	var st unix.Stat_t
	if err := unix.Fstat(fd, &st); err != nil {
		return nil, unix.Stat_t{}, ErrPersistenceUnavailable
	}
	if st.Mode&unix.S_IFMT != unix.S_IFREG || uint64(st.Dev) != rootDev || st.Nlink != 1 {
		return nil, unix.Stat_t{}, ErrPersistenceUnavailable
	}
	if st.Size < 0 || st.Size > maxDestinationConfigBytes {
		return nil, unix.Stat_t{}, ErrPersistenceUnavailable
	}
	if !allowOwner(st.Uid) || st.Mode&0o022 != 0 {
		return nil, unix.Stat_t{}, ErrPersistenceUnavailable
	}
	data, err := io.ReadAll(io.LimitReader(file, maxDestinationConfigBytes+1))
	if err != nil || len(data) > maxDestinationConfigBytes {
		return nil, unix.Stat_t{}, ErrPersistenceUnavailable
	}
	return data, st, nil
}

func atomicReplaceDestinationConfig(rootFD int, data []byte, ownerUID, ownerGID uint32, chownFile bool) error {
	tmpName, err := randomTempName(legacyPluginMigrationPrefix + "config-")
	if err != nil {
		return ErrPersistenceUnavailable
	}
	fd, err := unix.Openat(rootFD, tmpName, unix.O_CREAT|unix.O_EXCL|unix.O_WRONLY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0o600)
	if err != nil {
		return ErrPersistenceUnavailable
	}
	cleanup := true
	defer func() {
		if cleanup {
			_ = unix.Unlinkat(rootFD, tmpName, 0)
		}
	}()

	tmpFile := os.NewFile(uintptr(fd), tmpName)
	if _, err := tmpFile.Write(data); err != nil {
		_ = tmpFile.Close()
		return ErrPersistenceUnavailable
	}
	if err := unix.Fchmod(fd, 0o600); err != nil {
		_ = tmpFile.Close()
		return ErrPersistenceUnavailable
	}
	if chownFile {
		if err := unix.Fchown(fd, int(ownerUID), int(ownerGID)); err != nil {
			_ = tmpFile.Close()
			return ErrPersistenceUnavailable
		}
	}
	if err := tmpFile.Sync(); err != nil {
		_ = tmpFile.Close()
		return ErrPersistenceUnavailable
	}
	if err := tmpFile.Close(); err != nil {
		return ErrPersistenceUnavailable
	}
	if err := unix.Renameat(rootFD, tmpName, rootFD, "config.yaml"); err != nil {
		return ErrPersistenceUnavailable
	}
	cleanup = false
	if err := unix.Fsync(rootFD); err != nil {
		return ErrPersistenceUnavailable
	}
	return nil
}

// openTrustedDirOnParentDev opens dir relative to its parent directory with
// O_NOFOLLOW and proves dir is a real directory on the exact same filesystem
// device as its parent (matching prepare.go's device-boundary check).
func openTrustedDirOnParentDev(dir string, child *cpaprocess.ChildIdentity, allowAnyChildOwnerWhenRoot bool) (int, unix.Stat_t, error) {
	clean := filepath.Clean(dir)
	parentPath := filepath.Dir(clean)
	base := filepath.Base(clean)
	if base == "" || base == "." || base == "/" {
		return -1, unix.Stat_t{}, ErrPersistenceUnavailable
	}

	parentFD, err := unix.Open(parentPath, unix.O_RDONLY|unix.O_DIRECTORY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
	if err != nil {
		if errors.Is(err, unix.ENOENT) {
			return -1, unix.Stat_t{}, unix.ENOENT
		}
		return -1, unix.Stat_t{}, ErrPersistenceUnavailable
	}
	defer unix.Close(parentFD)

	var parentSt unix.Stat_t
	if err := unix.Fstat(parentFD, &parentSt); err != nil {
		return -1, unix.Stat_t{}, ErrPersistenceUnavailable
	}
	if parentSt.Mode&unix.S_IFMT != unix.S_IFDIR || parentSt.Mode&0o022 != 0 {
		return -1, unix.Stat_t{}, ErrPersistenceUnavailable
	}
	parentOwnerOK := trustedOwnerUID(parentSt.Uid, child) || (allowAnyChildOwnerWhenRoot && os.Geteuid() == 0)
	if !parentOwnerOK {
		return -1, unix.Stat_t{}, ErrPersistenceUnavailable
	}

	fd, err := unix.Openat(parentFD, base, unix.O_RDONLY|unix.O_DIRECTORY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
	if err != nil {
		if errors.Is(err, unix.ENOENT) {
			return -1, unix.Stat_t{}, unix.ENOENT
		}
		return -1, unix.Stat_t{}, ErrPersistenceUnavailable
	}

	var st unix.Stat_t
	if err := unix.Fstat(fd, &st); err != nil {
		_ = unix.Close(fd)
		return -1, unix.Stat_t{}, ErrPersistenceUnavailable
	}
	ownerOK := trustedOwnerUID(st.Uid, child) || (allowAnyChildOwnerWhenRoot && os.Geteuid() == 0)
	if st.Mode&unix.S_IFMT != unix.S_IFDIR || uint64(st.Dev) != uint64(parentSt.Dev) || !ownerOK || st.Mode&0o022 != 0 {
		_ = unix.Close(fd)
		return -1, unix.Stat_t{}, ErrPersistenceUnavailable
	}
	return fd, st, nil
}

func copyLegacyPluginTreeIfPresent(legacyDir, targetDir string, child *cpaprocess.ChildIdentity) error {
	srcFD, srcSt, err := openTrustedDirOnParentDev(legacyDir, child, false)
	if err != nil {
		if errors.Is(err, unix.ENOENT) {
			return nil
		}
		return err
	}
	defer unix.Close(srcFD)

	dstFD, dstSt, err := openTrustedDirOnParentDev(targetDir, child, false)
	if err != nil {
		return err
	}
	defer unix.Close(dstFD)

	// targetDir is <gatewayDir>/plugins, which sits at depth 1 inside
	// cpamp-launcher's repairGatewayTreeNoFollowFD walk (gateway=0, plugins=1).
	if err := copyPluginDirFD(srcFD, dstFD, uint64(srcSt.Dev), uint64(dstSt.Dev), child, 1); err != nil {
		return err
	}
	return unix.Fsync(dstFD)
}

func copyPluginDirFD(srcFD, dstFD int, srcRootDev, dstRootDev uint64, child *cpaprocess.ChildIdentity, gatewayDepth int) error {
	if gatewayDepth > maxGatewayWalkDepth {
		return ErrPersistenceUnavailable
	}
	// Duplicate FD because os.File.ReadDir consumes the directory offset and
	// closing the wrapper closes its underlying descriptor.
	dupFD, err := unix.FcntlInt(uintptr(srcFD), unix.F_DUPFD_CLOEXEC, 0)
	if err != nil {
		return ErrPersistenceUnavailable
	}
	dirFile := os.NewFile(uintptr(dupFD), "legacy-plugins-dir")
	entries, err := dirFile.ReadDir(-1)
	closeErr := dirFile.Close()
	if err != nil || closeErr != nil {
		return ErrPersistenceUnavailable
	}

	for _, entry := range entries {
		name := entry.Name()
		if name == "." || name == ".." || name == "" {
			continue
		}
		if name == pluginShadowDirectoryName {
			// Ephemeral CPA 8.1.x shadow copies are regenerated cleanly on boot.
			continue
		}
		if len(name) >= len(legacyPluginMigrationPrefix) && name[:len(legacyPluginMigrationPrefix)] == legacyPluginMigrationPrefix {
			continue
		}

		// Match cpamp-launcher/prepare.go: every entry (dir or file) inside
		// <gatewayDir> must stay within maxGatewayWalkDepth (16).
		childDepth := gatewayDepth + 1
		if childDepth > maxGatewayWalkDepth {
			return ErrPersistenceUnavailable
		}

		// O_NONBLOCK ensures a FIFO or device node fails immediately in Fstat
		// instead of blocking lifecycle startup.
		childSrcFD, err := unix.Openat(srcFD, name, unix.O_RDONLY|unix.O_NOFOLLOW|unix.O_CLOEXEC|unix.O_NONBLOCK, 0)
		if err != nil {
			// ELOOP on symlink or unexpected open error -> fail closed.
			return ErrPersistenceUnavailable
		}
		var st unix.Stat_t
		if err := unix.Fstat(childSrcFD, &st); err != nil {
			_ = unix.Close(childSrcFD)
			return ErrPersistenceUnavailable
		}
		if uint64(st.Dev) != srcRootDev || !trustedOwnerUID(st.Uid, child) {
			_ = unix.Close(childSrcFD)
			return ErrPersistenceUnavailable
		}

		switch st.Mode & unix.S_IFMT {
		case unix.S_IFDIR:
			if st.Mode&0o022 != 0 {
				_ = unix.Close(childSrcFD)
				return ErrPersistenceUnavailable
			}
			childDstFD, err := ensureSubdirFD(dstFD, name, dstRootDev, child)
			if err != nil {
				_ = unix.Close(childSrcFD)
				return err
			}
			err = copyPluginDirFD(childSrcFD, childDstFD, srcRootDev, dstRootDev, child, childDepth)
			syncErr := unix.Fsync(childDstFD)
			_ = unix.Close(childDstFD)
			_ = unix.Close(childSrcFD)
			if err != nil || syncErr != nil {
				return ErrPersistenceUnavailable
			}
		case unix.S_IFREG:
			if st.Nlink != 1 {
				_ = unix.Close(childSrcFD)
				return ErrPersistenceUnavailable
			}
			err := copyPluginFileFD(childSrcFD, dstFD, name, st, dstRootDev, child)
			_ = unix.Close(childSrcFD)
			if err != nil {
				return err
			}
		default:
			// Refuse FIFOs, sockets, device nodes, and any other special entries.
			_ = unix.Close(childSrcFD)
			return ErrPersistenceUnavailable
		}
	}
	return nil
}

func ensureSubdirFD(parentFD int, name string, dstRootDev uint64, child *cpaprocess.ChildIdentity) (int, error) {
	err := unix.Mkdirat(parentFD, name, 0o700)
	if err != nil && !errors.Is(err, unix.EEXIST) {
		return -1, ErrPersistenceUnavailable
	}
	fd, err := unix.Openat(parentFD, name, unix.O_RDONLY|unix.O_DIRECTORY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
	if err != nil {
		return -1, ErrPersistenceUnavailable
	}
	var st unix.Stat_t
	if err := unix.Fstat(fd, &st); err != nil {
		_ = unix.Close(fd)
		return -1, ErrPersistenceUnavailable
	}
	if st.Mode&unix.S_IFMT != unix.S_IFDIR || uint64(st.Dev) != dstRootDev || !trustedOwnerUID(st.Uid, child) || st.Mode&0o022 != 0 {
		_ = unix.Close(fd)
		return -1, ErrPersistenceUnavailable
	}
	if child != nil {
		if err := unix.Fchown(fd, int(child.UID), int(child.GID)); err != nil {
			_ = unix.Close(fd)
			return -1, ErrPersistenceUnavailable
		}
	}
	if err := unix.Fchmod(fd, 0o700); err != nil {
		_ = unix.Close(fd)
		return -1, ErrPersistenceUnavailable
	}
	return fd, nil
}

func copyPluginFileFD(srcFD, dstDirFD int, name string, srcSt unix.Stat_t, dstRootDev uint64, child *cpaprocess.ChildIdentity) error {
	// Duplicate srcFD so closing the os.File wrapper never closes the caller's FD.
	dupSrcFD, err := unix.FcntlInt(uintptr(srcFD), unix.F_DUPFD_CLOEXEC, 0)
	if err != nil {
		return ErrPersistenceUnavailable
	}
	srcFile := os.NewFile(uintptr(dupSrcFD), name)
	defer srcFile.Close()

	// Fast pre-check if target already exists (O_NONBLOCK prevents blocking on a
	// FIFO); identical SHA-256 skips copy, mismatch fails closed.
	if existingFD, err := unix.Openat(dstDirFD, name, unix.O_RDONLY|unix.O_NOFOLLOW|unix.O_CLOEXEC|unix.O_NONBLOCK, 0); err == nil {
		srcHash, err1 := hashReader(srcFile)
		err2 := verifyExistingPluginFD(existingFD, name, srcHash, dstRootDev, child)
		if err1 != nil || err2 != nil {
			return ErrPersistenceUnavailable
		}
		return nil
	} else if !errors.Is(err, unix.ENOENT) {
		return ErrPersistenceUnavailable
	}

	tmpName, err := randomTempName(legacyPluginMigrationPrefix + "file-")
	if err != nil {
		return ErrPersistenceUnavailable
	}
	tmpFD, err := unix.Openat(dstDirFD, tmpName, unix.O_CREAT|unix.O_EXCL|unix.O_WRONLY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0o600)
	if err != nil {
		return ErrPersistenceUnavailable
	}
	defer func() {
		_ = unix.Unlinkat(dstDirFD, tmpName, 0)
	}()

	tmpFile := os.NewFile(uintptr(tmpFD), tmpName)
	srcHasher := sha256.New()
	if _, err := io.Copy(io.MultiWriter(tmpFile, srcHasher), srcFile); err != nil {
		_ = tmpFile.Close()
		return ErrPersistenceUnavailable
	}
	// Preserve owner read/write/exec bits and safe group/other read/exec without
	// setuid/setgid/sticky or group/other write bits.
	safeMode := uint32(srcSt.Mode&0o755) | 0o600
	if err := unix.Fchmod(tmpFD, safeMode); err != nil {
		_ = tmpFile.Close()
		return ErrPersistenceUnavailable
	}
	if child != nil {
		if err := unix.Fchown(tmpFD, int(child.UID), int(child.GID)); err != nil {
			_ = tmpFile.Close()
			return ErrPersistenceUnavailable
		}
	}
	if err := tmpFile.Sync(); err != nil {
		_ = tmpFile.Close()
		return ErrPersistenceUnavailable
	}
	if err := tmpFile.Close(); err != nil {
		return ErrPersistenceUnavailable
	}

	srcDigest := hex.EncodeToString(srcHasher.Sum(nil))

	// Verify written file inode and digest before non-replacing publication.
	verifyFD, err := unix.Openat(dstDirFD, tmpName, unix.O_RDONLY|unix.O_NOFOLLOW|unix.O_CLOEXEC|unix.O_NONBLOCK, 0)
	if err != nil {
		return ErrPersistenceUnavailable
	}
	if err := verifyExistingPluginFD(verifyFD, tmpName, srcDigest, dstRootDev, child); err != nil {
		return ErrPersistenceUnavailable
	}

	return publishPluginTempFileFD(dstDirFD, tmpName, name, srcDigest, dstRootDev, child)
}

// publishPluginTempFileFD atomically publishes tmpName at name without
// replacing any existing entry and without creating an intermediate Nlink > 1
// state on Linux/macOS (via renameat2(RENAME_NOREPLACE) / renameatx_np(RENAME_EXCL)).
// If another file appeared at name concurrently (EEXIST), it validates the
// existing file's inode and SHA-256 digest instead of overwriting it.
func publishPluginTempFileFD(dstDirFD int, tmpName, name, expectedDigest string, dstRootDev uint64, child *cpaprocess.ChildIdentity) error {
	if err := renameNoReplaceAt(dstDirFD, tmpName, name); err != nil {
		if errors.Is(err, unix.EEXIST) {
			existingFD, openErr := unix.Openat(dstDirFD, name, unix.O_RDONLY|unix.O_NOFOLLOW|unix.O_CLOEXEC|unix.O_NONBLOCK, 0)
			if openErr != nil {
				return ErrPersistenceUnavailable
			}
			return verifyExistingPluginFD(existingFD, name, expectedDigest, dstRootDev, child)
		}
		return ErrPersistenceUnavailable
	}
	return unix.Fsync(dstDirFD)
}

// verifyExistingPluginFD consumes fd (closing it) and proves it is a trusted
// regular file on dstRootDev with Nlink == 1 whose SHA-256 equals expectedDigest.
func verifyExistingPluginFD(fd int, name, expectedDigest string, dstRootDev uint64, child *cpaprocess.ChildIdentity) error {
	f := os.NewFile(uintptr(fd), name)
	defer f.Close()

	var st unix.Stat_t
	if err := unix.Fstat(fd, &st); err != nil {
		return ErrPersistenceUnavailable
	}
	if st.Mode&unix.S_IFMT != unix.S_IFREG || uint64(st.Dev) != dstRootDev || st.Nlink != 1 || !trustedOwnerUID(st.Uid, child) {
		return ErrPersistenceUnavailable
	}
	gotDigest, err := hashReader(f)
	if err != nil || gotDigest != expectedDigest {
		return ErrPersistenceUnavailable
	}
	return nil
}

func hashReader(r io.Reader) (string, error) {
	h := sha256.New()
	if _, err := io.Copy(h, r); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

func trustedOwnerUID(uid uint32, child *cpaprocess.ChildIdentity) bool {
	if uid == uint32(os.Geteuid()) {
		return true
	}
	return child != nil && uid == child.UID
}

func randomTempName(prefix string) (string, error) {
	var raw [8]byte
	if _, err := rand.Read(raw[:]); err != nil {
		return "", err
	}
	return prefix + hex.EncodeToString(raw[:]), nil
}
