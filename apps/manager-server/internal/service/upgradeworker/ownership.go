package upgradeworker

import (
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

const maxTargetOwnershipDepth = 16

const maxPOSIXID = uint64(math.MaxUint32 - 1)

var (
	errTargetOwnershipRootInvalid     = errors.New("upgrade_target_ownership_root_invalid")
	errTargetOwnershipIdentityInvalid = errors.New("upgrade_target_ownership_identity_invalid")
	errTargetOwnershipSymlink         = errors.New("upgrade_target_ownership_symlink")
	errTargetOwnershipHardlink        = errors.New("upgrade_target_ownership_hardlink")
	errTargetOwnershipCrossMount      = errors.New("upgrade_target_ownership_cross_mount")
	errTargetOwnershipUnsupported     = errors.New("upgrade_target_ownership_entry_unsupported")
	errTargetOwnershipRuntimeDenied   = errors.New("upgrade_target_ownership_runtime_excluded")
)

// ManagerIdentity names the POSIX UID and GID that owns Manager data files
// and is authorized to connect to the upgrade worker Unix socket.
type ManagerIdentity struct {
	UID int
	GID int
}

// DefaultManagerIdentity returns the Docker Manager UID/GID default (10002:10002).
func DefaultManagerIdentity() ManagerIdentity {
	return ManagerIdentity{UID: ManagerUID, GID: ManagerGID}
}

// Validate checks that UID and GID are non-negative valid POSIX identifiers.
func (id ManagerIdentity) Validate() error {
	if id.UID < 0 || id.GID < 0 || uint64(id.UID) > maxPOSIXID || uint64(id.GID) > maxPOSIXID {
		return errTargetOwnershipIdentityInvalid
	}
	return nil
}

// ParseManagerIdentity parses optional Manager UID/GID strings. When both are
// empty, it returns DefaultManagerIdentity(). When either is set, both must be
// strict non-negative base-10 integers.
func ParseManagerIdentity(uidRaw, gidRaw string) (ManagerIdentity, error) {
	uidTrimmed := strings.TrimSpace(uidRaw)
	gidTrimmed := strings.TrimSpace(gidRaw)
	if uidTrimmed == "" && gidTrimmed == "" {
		return DefaultManagerIdentity(), nil
	}
	if uidTrimmed == "" || gidTrimmed == "" {
		return ManagerIdentity{}, fmt.Errorf("%w: both %s and %s must be set together",
			errTargetOwnershipIdentityInvalid, ManagerUIDEnvironment, ManagerGIDEnvironment)
	}
	uid, err := parseStrictPOSIXID(uidTrimmed)
	if err != nil {
		return ManagerIdentity{}, fmt.Errorf("%w: invalid %s", errTargetOwnershipIdentityInvalid, ManagerUIDEnvironment)
	}
	gid, err := parseStrictPOSIXID(gidTrimmed)
	if err != nil {
		return ManagerIdentity{}, fmt.Errorf("%w: invalid %s", errTargetOwnershipIdentityInvalid, ManagerGIDEnvironment)
	}
	id := ManagerIdentity{UID: uid, GID: gid}
	if err := id.Validate(); err != nil {
		return ManagerIdentity{}, err
	}
	return id, nil
}

// ResolveManagerIdentityFromEnv parses CPAMP_UPGRADE_MANAGER_UID and
// CPAMP_UPGRADE_MANAGER_GID from the process environment, defaulting to
// 10002:10002 when both are unset.
func ResolveManagerIdentityFromEnv() (ManagerIdentity, error) {
	return ParseManagerIdentity(os.Getenv(ManagerUIDEnvironment), os.Getenv(ManagerGIDEnvironment))
}

func parseStrictPOSIXID(raw string) (int, error) {
	if raw == "" {
		return 0, errTargetOwnershipIdentityInvalid
	}
	for i := range len(raw) {
		if raw[i] < '0' || raw[i] > '9' {
			return 0, errTargetOwnershipIdentityInvalid
		}
	}
	value, err := strconv.ParseUint(raw, 10, 64)
	if err != nil || value > maxPOSIXID || value > uint64(math.MaxInt) {
		return 0, errTargetOwnershipIdentityInvalid
	}
	return int(value), nil
}

// peerMatchesPolicy evaluates Linux SO_PEERCRED against the configured Manager
// identity. Root (UID 0) is always permitted for launcher readiness probes and
// root-mode Native Manager; non-root peers must match both configured UID and GID.
func peerMatchesPolicy(pid int32, uid, gid uint32, identity ManagerIdentity) bool {
	if pid <= 0 || identity.Validate() != nil {
		return false
	}
	if uid == 0 {
		return true
	}
	return uid == uint32(identity.UID) && gid == uint32(identity.GID)
}

func socketPermissionsForGID(gid int) (dirMode, sockMode os.FileMode) {
	if gid == 0 {
		return 0o700, 0o600
	}
	return 0o750, 0o660
}

// targetOwnedMembers lists the exact Manager-owned entries inside the target
// data root (/data) that root-executed upgrade steps may create or update.
//
// Excluded by construction:
//   - targetRoot itself (/data is 0:10002 sticky 01771 to protect runtime-secret)
//   - runtime-secret (0:0 mode 0600 supervisor bootstrap secret)
//   - /runtime or any runtime subdirectory
var targetOwnedMembers = [...]string{
	"usage.sqlite",
	"usage.sqlite-wal",
	"usage.sqlite-shm",
	"usage.sqlite-journal",
	"usage.sqlite.manager.lock",
	"data.key",
	"usage-archives",
	".upgrade-copy-in",
}

func isExcludedTargetMember(name string) bool {
	trimmed := strings.TrimSpace(name)
	return trimmed == "" || trimmed == "." || trimmed == ".." ||
		trimmed == "runtime" || trimmed == "runtime-secret" ||
		strings.HasPrefix(trimmed, "runtime.")
}

func validateTargetRootNoSymlinks(targetRoot string) (string, error) {
	cleaned := filepath.Clean(strings.TrimSpace(targetRoot))
	if cleaned == "" || !filepath.IsAbs(cleaned) || cleaned == "/" {
		return "", errTargetOwnershipRootInvalid
	}
	if cleaned == "/runtime" || strings.HasPrefix(cleaned, "/runtime/") {
		return "", errTargetOwnershipRuntimeDenied
	}
	info, err := os.Lstat(cleaned)
	if err != nil {
		return "", err
	}
	if info.Mode()&os.ModeSymlink != 0 || !info.IsDir() {
		return "", errTargetOwnershipSymlink
	}
	resolved, err := filepath.EvalSymlinks(cleaned)
	if err != nil {
		return "", err
	}
	if filepath.Clean(resolved) != cleaned {
		return "", errTargetOwnershipSymlink
	}
	return cleaned, nil
}

// walkTargetOwnership validates targetRoot and traverses only targetOwnedMembers
// without following symlinks, invoking visit(relPath, fullPath, info) for each
// existing Manager-owned file or directory. It never visits targetRoot itself,
// runtime-secret, or any runtime directory.
func walkTargetOwnership(targetRoot string, visit func(relPath, fullPath string, info os.FileInfo) error) error {
	root, err := validateTargetRootNoSymlinks(targetRoot)
	if err != nil {
		return err
	}
	for _, name := range targetOwnedMembers {
		if isExcludedTargetMember(name) {
			return errTargetOwnershipRuntimeDenied
		}
		if err := walkTargetMember(root, name, 1, visit); err != nil {
			return err
		}
	}
	return nil
}

func walkTargetMember(root, relPath string, depth int, visit func(relPath, fullPath string, info os.FileInfo) error) error {
	if depth > maxTargetOwnershipDepth {
		return errTargetOwnershipUnsupported
	}
	fullPath := filepath.Join(root, relPath)
	info, err := os.Lstat(fullPath)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	if info.Mode()&os.ModeSymlink != 0 {
		return errTargetOwnershipSymlink
	}
	if !info.IsDir() && !info.Mode().IsRegular() {
		return errTargetOwnershipUnsupported
	}
	if info.Mode().IsRegular() && fileLinkCount(info) > 1 {
		return errTargetOwnershipHardlink
	}
	if visit != nil {
		if err := visit(relPath, fullPath, info); err != nil {
			return err
		}
	}
	if !info.IsDir() {
		return nil
	}
	entries, err := os.ReadDir(fullPath)
	if err != nil {
		return err
	}
	for _, entry := range entries {
		child := entry.Name()
		if isExcludedTargetMember(child) {
			return errTargetOwnershipRuntimeDenied
		}
		if err := walkTargetMember(root, filepath.Join(relPath, child), depth+1, visit); err != nil {
			return err
		}
	}
	return nil
}
