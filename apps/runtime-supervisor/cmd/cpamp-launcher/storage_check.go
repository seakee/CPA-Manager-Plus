//go:build unix

package main

import (
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"syscall"

	"golang.org/x/sys/unix"
)

const (
	StorageIDFileName        = ".cpamp-storage-id"
	StorageIDFileMode        = fs.FileMode(0o0644)
	StorageIDPrivateFileMode = fs.FileMode(0o0600)
	maxStorageIDFileBytes    = 256
)

const (
	fsMagicVFAT    int64 = 0x4d44
	fsMagicExFAT   int64 = 0x2011bab0
	fsMagicNTFS    int64 = 0x5346544e
	fsMagicSMB     int64 = 0x517b
	fsMagicCIFS    int64 = 0xff534d42
	fsMagicSMB2    int64 = 0xfe534d42
	fsMagic9P      int64 = 0x01021997
	fsMagicNFS     int64 = 0x6969
	fsMagicFUSE    int64 = 0x65735546
	fsMagicEXT4    int64 = 0xef53
	fsMagicXFS     int64 = 0x58465342
	fsMagicBtrfs   int64 = 0x9123683e
	fsMagicTmpfs   int64 = 0x01021994
	fsMagicOverlay int64 = 0x794c7630
)

type storageProbeSystem interface {
	Rename(oldpath, newpath string) error
	FlockCheck(path string) error
}

// StorageCheckOptions configures `cpamp-launcher storage-check`.
type StorageCheckOptions struct {
	DataDir         string
	RequireEmpty    bool
	ExpectStorageID string
	InitStorageID   bool
	JSON            bool
	promoteStage    string // private directory allocated by the offline migration helper
	ShowHelp        bool
	// Optional overrides for unprivileged host unit tests (zero values use production UIDs/GIDs).
	probeOwnerUID *int
	probeOwnerGID *int
	probeCPAUid   *int
	probeCPAGid   *int
	probeMgrGID   *int
}

// StorageCheckReport summarizes the result of `cpamp-launcher storage-check`.
type StorageCheckReport struct {
	OK                   bool              `json:"ok"`
	DataDir              string            `json:"dataDir"`
	Empty                bool              `json:"empty"`
	StorageID            string            `json:"storageId,omitempty"`
	StorageIDInitialized bool              `json:"storageIdInitialized,omitempty"`
	FilesystemMagic      string            `json:"filesystemMagic,omitempty"`
	FilesystemType       string            `json:"filesystemType,omitempty"`
	Checks               map[string]string `json:"checks"`
	Error                string            `json:"error,omitempty"`
}

func printStorageCheckUsage(w io.Writer) {
	if w == nil {
		w = os.Stdout
	}
	fmt.Fprintln(w, "Usage: cpamp-launcher storage-check [--data-dir <dir>] [--require-empty] [--expect-storage-id <id>] [--init-storage-id] [--json]")
}

// ParseStorageCheckArgs parses CLI arguments following `storage-check`.
func ParseStorageCheckArgs(args []string) (StorageCheckOptions, error) {
	opts := StorageCheckOptions{
		DataDir: DefaultDataDir,
	}
	for i := 0; i < len(args); i++ {
		arg := args[i]
		switch {
		case arg == "-h" || arg == "--help" || arg == "help":
			opts.ShowHelp = true
		case arg == "--require-empty":
			opts.RequireEmpty = true
		case arg == "--init-storage-id":
			opts.InitStorageID = true
		case strings.HasPrefix(arg, "--promote-migration-stage="):
			opts.promoteStage = strings.TrimPrefix(arg, "--promote-migration-stage=")
			suffix, ok := strings.CutPrefix(opts.promoteStage, ".cpamp-migrate-staging-")
			if !ok || len(suffix) != 6 || strings.Trim(suffix, "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789") != "" {
				return StorageCheckOptions{}, errors.New("invalid migration staging directory name")
			}
		case arg == "--json":
			opts.JSON = true
		case arg == "--data-dir":
			if i+1 >= len(args) {
				return StorageCheckOptions{}, errors.New("--data-dir requires a directory path")
			}
			i++
			opts.DataDir = args[i]
		case strings.HasPrefix(arg, "--data-dir="):
			opts.DataDir = strings.TrimPrefix(arg, "--data-dir=")
		case arg == "--expect-storage-id":
			if i+1 >= len(args) {
				return StorageCheckOptions{}, errors.New("--expect-storage-id requires a storage ID")
			}
			i++
			opts.ExpectStorageID = args[i]
		case strings.HasPrefix(arg, "--expect-storage-id="):
			opts.ExpectStorageID = strings.TrimPrefix(arg, "--expect-storage-id=")
		default:
			return StorageCheckOptions{}, fmt.Errorf("unsupported storage-check argument %q", arg)
		}
	}
	if opts.ShowHelp {
		return opts, nil
	}
	if strings.TrimSpace(opts.DataDir) == "" {
		return StorageCheckOptions{}, errors.New("--data-dir must not be empty")
	}
	if !filepath.IsAbs(opts.DataDir) {
		return StorageCheckOptions{}, fmt.Errorf("--data-dir must be an absolute path: %q", opts.DataDir)
	}
	opts.DataDir = filepath.Clean(opts.DataDir)
	if opts.DataDir == string(filepath.Separator) {
		return StorageCheckOptions{}, errors.New("--data-dir must not be /")
	}
	if opts.ExpectStorageID != "" {
		if err := validateStorageID(opts.ExpectStorageID); err != nil {
			return StorageCheckOptions{}, fmt.Errorf("invalid --expect-storage-id: %w", err)
		}
	}
	return opts, nil
}

func runStorageCheckCommand(args []string, hooks launcherRuntimeHooks, stdout, stderr io.Writer) error {
	opts, err := ParseStorageCheckArgs(args)
	if err != nil {
		return err
	}
	if opts.ShowHelp {
		printStorageCheckUsage(stdout)
		return nil
	}
	if err := checkLauncherExecutionPrivilege(hooks); err != nil {
		return err
	}
	if hooks.allowNonRoot && os.Geteuid() != RootUID {
		uid := os.Geteuid()
		gid := os.Getegid()
		opts.probeOwnerUID = &uid
		opts.probeOwnerGID = &gid
		opts.probeCPAUid = &uid
		opts.probeCPAGid = &gid
		opts.probeMgrGID = &gid
	}
	if opts.promoteStage != "" {
		if err := promoteMigrationStage(opts.DataDir, opts.promoteStage); err != nil {
			return fmt.Errorf("promote migration staging directory: %w", err)
		}
	}
	report, runErr := runStorageCheck(opts, DefaultSystem())
	if opts.JSON {
		enc := json.NewEncoder(stdout)
		enc.SetEscapeHTML(false)
		_ = enc.Encode(report)
	} else if runErr == nil {
		fmt.Fprintf(stdout, "storage-check ok: dataDir=%s empty=%t storageId=%s\n", report.DataDir, report.Empty, report.StorageID)
	}
	return runErr
}

// Only the private wrapper is mode 0700: tar restores source root metadata on
// its tree child. Publish each entry without replacing even a dangling symlink.
func promoteMigrationStage(dataDir, stage string) error {
	fd, _, err := openStorageDirFD(unix.AT_FDCWD, dataDir, dataDir)
	if err != nil {
		return err
	}
	root := os.NewFile(uintptr(fd), dataDir)
	defer root.Close()
	entries, err := root.Readdirnames(2)
	if err != nil {
		return err
	}
	if len(entries) != 1 || entries[0] != stage {
		return errors.New("target contains entries outside this migration")
	}
	sfd, st, err := openStorageDirFD(fd, stage, stage)
	if err != nil {
		return err
	}
	defer unix.Close(sfd)
	if st.Uid != 0 || st.Mode&07777 != 0700 {
		return errors.New("migration staging directory is not private")
	}
	tfd, source, err := openStorageDirFD(sfd, "tree", "staged tree")
	if err != nil {
		return err
	}
	tree := os.NewFile(uintptr(tfd), "staged tree")
	defer tree.Close()
	names, err := tree.Readdirnames(-1)
	if err != nil {
		return err
	}
	for _, name := range names {
		if err := renameNoReplaceAt(tfd, name, fd, name); err != nil {
			return err
		}
	}
	if err := unix.Unlinkat(sfd, "tree", unix.AT_REMOVEDIR); err != nil {
		return err
	}
	if err := unix.Unlinkat(fd, stage, unix.AT_REMOVEDIR); err != nil {
		return err
	}
	if err := unix.Fchown(fd, int(source.Uid), int(source.Gid)); err != nil {
		return err
	}
	if err := unix.Fchmod(fd, uint32(source.Mode)&07777); err != nil {
		return err
	}
	return unix.Fsync(fd)
}

// Linkat refuses an occupied destination. Unsupported filesystems (or directory
// sources on systems without exclusive rename) must fail, never overwrite.
func linkNoReplaceAt(srcDirFD int, srcName string, dstDirFD int, dstName string) error {
	if err := unix.Linkat(srcDirFD, srcName, dstDirFD, dstName, 0); err != nil {
		return err
	}
	return unix.Unlinkat(srcDirFD, srcName, 0)
}

// validateStorageID enforces canonical storage ID characters and bounds.
func validateStorageID(id string) error {
	if len(id) < 8 || len(id) > 128 {
		return fmt.Errorf("storage ID must be 8..128 characters (got %d)", len(id))
	}
	for i := range len(id) {
		c := id[i]
		isAlphaNum := (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')
		isAllowedPunct := c == '.' || c == '_' || c == ':' || c == '-'
		if i == 0 && !isAlphaNum {
			return fmt.Errorf("storage ID must start with an ASCII letter or digit: %q", id)
		}
		if !isAlphaNum && !isAllowedPunct {
			return fmt.Errorf("storage ID contains unsupported character %q", c)
		}
	}
	if strings.Contains(id, "..") {
		return fmt.Errorf("storage ID must not contain '..': %q", id)
	}
	return nil
}

func verifyStorageID(dataDir, expectedID string, sys System) (string, error) {
	return verifyStorageIDWithOwner(dataDir, expectedID, RootUID, RootGID, false, sys)
}

func fileStatFromUnix(st unix.Stat_t) FileStat {
	return FileStat{
		Mode: unixStatToFSFileMode(st.Mode),
		UID:  int(st.Uid),
		GID:  int(st.Gid),
		Size: st.Size,
	}
}

func unixStatToFSFileMode(rawMode interface { /* uint16 on darwin, uint32 on linux */
}) fs.FileMode {
	var m uint32
	switch v := any(rawMode).(type) {
	case uint32:
		m = v
	case uint16:
		m = uint32(v)
	}
	perm := fs.FileMode(m & 0o777)
	if m&unix.S_ISUID != 0 {
		perm |= fs.ModeSetuid
	}
	if m&unix.S_ISGID != 0 {
		perm |= fs.ModeSetgid
	}
	if m&unix.S_ISVTX != 0 {
		perm |= fs.ModeSticky
	}
	switch m & unix.S_IFMT {
	case unix.S_IFDIR:
		perm |= fs.ModeDir
	case unix.S_IFLNK:
		perm |= fs.ModeSymlink
	case unix.S_IFIFO:
		perm |= fs.ModeNamedPipe
	case unix.S_IFSOCK:
		perm |= fs.ModeSocket
	case unix.S_IFCHR:
		perm |= fs.ModeDevice | fs.ModeCharDevice
	case unix.S_IFBLK:
		perm |= fs.ModeDevice
	}
	return perm
}

func verifyStorageIDWithOwner(dataDir, expectedID string, ownerUID, ownerGID int, validateIfPresent bool, sys System) (string, error) {
	if expectedID != "" {
		if err := validateStorageID(expectedID); err != nil {
			return "", fmt.Errorf("invalid CPAMP_STORAGE_ID: %w", err)
		}
	}
	if expectedID == "" && !validateIfPresent {
		return "", nil
	}
	cleanDir := filepath.Clean(dataDir)
	idPath := filepath.Join(cleanDir, StorageIDFileName)
	if _, isOS := sys.(osSystem); isOS {
		return verifyStorageIDFD(cleanDir, idPath, expectedID, ownerUID, ownerGID, validateIfPresent)
	}

	stat, err := sys.Lstat(idPath)
	if errors.Is(err, fs.ErrNotExist) {
		if expectedID != "" {
			return "", fmt.Errorf(
				"storage identity verification failed: CPAMP_STORAGE_ID=%q is configured, but %s does not exist (verify CPAMP_DATA_DIR or run 'bin/cpamp-docker-storage.sh prepare')",
				expectedID,
				idPath,
			)
		}
		return "", nil
	}
	if err != nil {
		return "", fmt.Errorf("failed to stat storage identity file %s: %w", idPath, err)
	}
	if err := validateStorageIDStat(idPath, stat, ownerUID, ownerGID); err != nil {
		return "", err
	}
	raw, err := sys.ReadFile(idPath)
	if err != nil {
		return "", fmt.Errorf("failed to read storage identity file %s: %w", idPath, err)
	}
	return validateStorageIDContent(idPath, expectedID, raw)
}

func openStorageDirFD(parentFD int, name, displayPath string) (int, unix.Stat_t, error) {
	fd, err := unix.Openat(parentFD, name, unix.O_RDONLY|unix.O_DIRECTORY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
	if err != nil {
		if errors.Is(err, unix.ELOOP) || errors.Is(err, unix.EMLINK) || errors.Is(err, unix.ENOTDIR) {
			return -1, unix.Stat_t{}, fmt.Errorf("data directory %s must be a real directory (not a symlink or file): %w", displayPath, err)
		}
		return -1, unix.Stat_t{}, err
	}
	var st unix.Stat_t
	if err := unix.Fstat(fd, &st); err != nil || (st.Mode&unix.S_IFMT) != unix.S_IFDIR {
		_ = unix.Close(fd)
		if err != nil {
			return -1, unix.Stat_t{}, fmt.Errorf("failed to stat directory %s: %w", displayPath, err)
		}
		return -1, unix.Stat_t{}, fmt.Errorf("data directory %s must be a real directory (not a symlink or file)", displayPath)
	}
	return fd, st, nil
}

func readAllFromFD(fd int, limit int) ([]byte, error) {
	if limit <= 0 {
		return nil, nil
	}
	buf := make([]byte, 0, min(limit, 512))
	chunk := make([]byte, 256)
	for len(buf) < limit {
		want := min(len(chunk), limit-len(buf))
		n, err := unix.Read(fd, chunk[:want])
		if errors.Is(err, unix.EINTR) {
			continue
		}
		if n > 0 {
			buf = append(buf, chunk[:n]...)
		}
		if err != nil {
			return nil, err
		}
		if n == 0 {
			break
		}
	}
	return buf, nil
}

func verifyStorageIDFD(cleanDir, idPath, expectedID string, ownerUID, ownerGID int, validateIfPresent bool) (string, error) {
	dirFD, _, err := openStorageDirFD(unix.AT_FDCWD, cleanDir, cleanDir)
	if err != nil {
		if errors.Is(err, unix.ENOENT) || errors.Is(err, fs.ErrNotExist) {
			if expectedID != "" {
				return "", fmt.Errorf(
					"storage identity verification failed: CPAMP_STORAGE_ID=%q is configured, but %s does not exist (verify CPAMP_DATA_DIR or run 'bin/cpamp-docker-storage.sh prepare')",
					expectedID,
					idPath,
				)
			}
			if !validateIfPresent {
				return "", nil
			}
		}
		return "", err
	}
	defer unix.Close(dirFD)
	return verifyStorageIDAtDirFD(dirFD, idPath, expectedID, ownerUID, ownerGID)
}

func verifyStorageIDAtDirFD(dirFD int, idPath, expectedID string, ownerUID, ownerGID int) (string, error) {
	fd, err := unix.Openat(dirFD, StorageIDFileName, unix.O_RDONLY|unix.O_NOFOLLOW|unix.O_NONBLOCK|unix.O_CLOEXEC, 0)
	if err != nil {
		if errors.Is(err, unix.ENOENT) || errors.Is(err, fs.ErrNotExist) {
			if expectedID != "" {
				return "", fmt.Errorf(
					"storage identity verification failed: CPAMP_STORAGE_ID=%q is configured, but %s does not exist (verify CPAMP_DATA_DIR or run 'bin/cpamp-docker-storage.sh prepare')",
					expectedID,
					idPath,
				)
			}
			return "", nil
		}
		if errors.Is(err, unix.ELOOP) || errors.Is(err, unix.EMLINK) {
			return "", fmt.Errorf("storage identity path is not a regular file: %s", idPath)
		}
		return "", fmt.Errorf("failed to open storage identity file %s: %w", idPath, err)
	}
	defer unix.Close(fd)

	var st unix.Stat_t
	if err := unix.Fstat(fd, &st); err != nil {
		return "", fmt.Errorf("failed to stat storage identity file %s: %w", idPath, err)
	}
	if err := validateStorageIDStat(idPath, fileStatFromUnix(st), ownerUID, ownerGID); err != nil {
		return "", err
	}
	if uint64(st.Nlink) != 1 {
		return "", fmt.Errorf("storage identity file must be a single-link regular file: %s", idPath)
	}
	raw, err := readAllFromFD(fd, maxStorageIDFileBytes+1)
	if err != nil {
		return "", fmt.Errorf("failed to read storage identity file %s: %w", idPath, err)
	}
	return validateStorageIDContent(idPath, expectedID, raw)
}

func validateStorageIDStat(idPath string, stat FileStat, ownerUID, ownerGID int) error {
	if stat.Mode&fs.ModeSymlink != 0 || !stat.Mode.IsRegular() {
		return fmt.Errorf("storage identity path is not a regular file: %s", idPath)
	}
	if stat.Mode&(fs.ModeSetuid|fs.ModeSetgid|fs.ModeSticky) != 0 ||
		stat.UnixPerm()&(0o7000) != 0 {
		return fmt.Errorf("storage identity file has forbidden special mode bits (%04o): %s", stat.UnixPerm(), idPath)
	}
	if stat.UID != ownerUID || stat.GID != ownerGID {
		return fmt.Errorf(
			"storage identity file %s has untrusted owner %d:%d (want %d:%d)",
			idPath,
			stat.UID,
			stat.GID,
			ownerUID,
			ownerGID,
		)
	}
	perm := stat.UnixPerm()
	if perm != StorageIDPrivateFileMode && perm != StorageIDFileMode {
		return fmt.Errorf(
			"storage identity file %s has untrusted mode %04o (want 0600 or 0644)",
			idPath,
			perm,
		)
	}
	if stat.Size <= 0 || stat.Size > maxStorageIDFileBytes {
		return fmt.Errorf("storage identity file %s has invalid size %d", idPath, stat.Size)
	}
	return nil
}

func validateStorageIDContent(idPath, expectedID string, raw []byte) (string, error) {
	if len(raw) == 0 || len(raw) > maxStorageIDFileBytes {
		return "", fmt.Errorf("storage identity file %s has invalid content length %d", idPath, len(raw))
	}
	actual := strings.TrimSuffix(string(raw), "\n")
	actual = strings.TrimSuffix(actual, "\r")
	if err := validateStorageID(actual); err != nil {
		return "", fmt.Errorf("invalid storage identity in %s: %w", idPath, err)
	}
	if expectedID != "" && actual != expectedID {
		return "", fmt.Errorf(
			"storage identity mismatch: CPAMP_STORAGE_ID=%q does not match %s (%q); verify CPAMP_DATA_DIR and CPAMP_STORAGE_ID point to the same storage directory",
			expectedID,
			idPath,
			actual,
		)
	}
	return actual, nil
}
func runStorageCheck(opts StorageCheckOptions, sys System) (StorageCheckReport, error) {
	if sys == nil {
		sys = DefaultSystem()
	}
	dataDir := filepath.Clean(opts.DataDir)
	report := StorageCheckReport{
		DataDir: dataDir,
		Checks:  make(map[string]string),
	}
	fail := func(step string, err error) (StorageCheckReport, error) {
		report.OK = false
		if step != "" {
			report.Checks[step] = "failed"
		}
		report.Error = err.Error()
		return report, err
	}

	if dataDir == "" || !filepath.IsAbs(dataDir) || dataDir == string(filepath.Separator) {
		return fail("directory", fmt.Errorf("invalid data directory path %q", opts.DataDir))
	}
	if opts.ExpectStorageID != "" {
		if err := validateStorageID(opts.ExpectStorageID); err != nil {
			return fail("storageId", fmt.Errorf("invalid expected storage ID: %w", err))
		}
	}

	ownerUID := resolveIntOption(opts.probeOwnerUID, RootUID)
	ownerGID := resolveIntOption(opts.probeOwnerGID, RootGID)
	cpaUID := resolveIntOption(opts.probeCPAUid, CPAUID)
	cpaGID := resolveIntOption(opts.probeCPAGid, CPAGID)
	mgrGID := resolveIntOption(opts.probeMgrGID, ManagerGID)

	_, isOS := sys.(osSystem)
	dataDirFD := -1
	if isOS {
		var openErr error
		dataDirFD, _, openErr = openStorageDirFD(unix.AT_FDCWD, dataDir, dataDir)
		if openErr != nil {
			if strings.Contains(openErr.Error(), "must be a real directory") {
				return fail("directory", openErr)
			}
			return fail("directory", diagnoseStoragePathError(dataDir, "data directory", "open", openErr, sys))
		}
		defer unix.Close(dataDirFD)
	} else {
		stat, err := sys.Lstat(dataDir)
		if err != nil {
			return fail("directory", diagnoseStoragePathError(dataDir, "data directory", "stat", err, sys))
		}
		if stat.Mode&fs.ModeSymlink != 0 || !stat.Mode.IsDir() {
			return fail("directory", fmt.Errorf("data directory %s must be a real directory (not a symlink or file)", dataDir))
		}
	}
	if magic, magicErr := sys.StatfsType(dataDir); magicErr == nil && magic != 0 {
		report.FilesystemMagic = fmt.Sprintf("0x%x", uint64(magic))
		if name := describeFilesystemMagic(magic); name != "" {
			report.FilesystemType = name
		}
	}
	report.Checks["directory"] = "ok"

	// Verify existing .cpamp-storage-id before any writes, using the pinned directory FD on osSystem.
	idPath := filepath.Join(dataDir, StorageIDFileName)
	precheckExpectID := opts.ExpectStorageID
	if opts.InitStorageID {
		precheckExpectID = ""
	}
	var existingID string
	var idErr error
	if isOS {
		existingID, idErr = verifyStorageIDAtDirFD(dataDirFD, idPath, precheckExpectID, ownerUID, ownerGID)
	} else {
		existingID, idErr = verifyStorageIDWithOwner(dataDir, precheckExpectID, ownerUID, ownerGID, true, sys)
	}
	if idErr != nil {
		return fail("storageId", idErr)
	}
	if opts.InitStorageID && opts.ExpectStorageID != "" && existingID != "" && existingID != opts.ExpectStorageID {
		return fail("storageId", fmt.Errorf(
			"storage identity mismatch: CPAMP_STORAGE_ID=%q does not match %s (%q); verify CPAMP_DATA_DIR and CPAMP_STORAGE_ID point to the same storage directory",
			opts.ExpectStorageID,
			idPath,
			existingID,
		))
	}

	// Detect pre-created runtime directories owned by non-root accounts.
	for _, reservedSub := range []string{"runtime", "runtime-secret"} {
		subPath := filepath.Join(dataDir, reservedSub)
		var subStat FileStat
		var subErr error
		if isOS {
			subStat, subErr = statSubdirAtDirFD(dataDirFD, reservedSub)
		} else {
			subStat, subErr = sys.Lstat(subPath)
		}
		if errors.Is(subErr, fs.ErrNotExist) || errors.Is(subErr, unix.ENOENT) {
			continue
		}
		if subErr != nil {
			return fail("directory", fmt.Errorf("failed to inspect %s: %w", subPath, subErr))
		}
		if subStat.Mode&fs.ModeSymlink != 0 || !subStat.Mode.IsDir() {
			return fail("directory", fmt.Errorf("reserved path %s must be a real directory, not a symlink or file", subPath))
		}
		if subStat.UID != ownerUID {
			return fail("directory", fmt.Errorf(
				"Supervisor persisted directory owner is not root: %s (uid %d); do not pre-create subdirectories inside %s as a non-root user—let cpamp-launcher initialize /data from a clean host directory",
				subPath,
				subStat.UID,
				dataDir,
			))
		}
	}

	var entries []fs.DirEntry
	var readDirErr error
	if isOS {
		entries, readDirErr = readDirFromFD(dataDirFD, dataDir)
	} else {
		entries, readDirErr = sys.ReadDir(dataDir)
	}
	if readDirErr != nil {
		return fail("emptiness", diagnoseStoragePathError(dataDir, "data directory", "readdir", readDirErr, sys))
	}
	report.Empty = len(entries) == 0
	selfInitializedOnly := len(entries) == 1 &&
		entries[0].Name() == StorageIDFileName &&
		opts.InitStorageID &&
		opts.ExpectStorageID != "" &&
		existingID == opts.ExpectStorageID
	if opts.RequireEmpty && !report.Empty && !selfInitializedOnly {
		sample := make([]string, 0, min(len(entries), 5))
		for _, entry := range entries[:min(len(entries), 5)] {
			sample = append(sample, entry.Name())
		}
		return fail("emptiness", fmt.Errorf("data directory %s is not empty (found %d entries, e.g. %s)", dataDir, len(entries), strings.Join(sample, ", ")))
	}
	report.Checks["emptiness"] = "ok"

	// 0. Probe /data mount root itself for numeric chown + 01771 sticky mode persistence, then restore prior metadata if changed.
	if isOS {
		if err := probeDataRootAtFD(dataDirFD, dataDir, ownerUID, mgrGID, sys); err != nil {
			return fail("dataRoot", err)
		}
	} else {
		if err := probeDataRootOwnershipAndMode(dataDir, ownerUID, mgrGID, sys); err != nil {
			return fail("dataRoot", err)
		}
	}
	report.Checks["dataRoot"] = "ok"

	var randSuffix [4]byte
	if err := sys.ReadRandom(randSuffix[:]); err != nil {
		return fail("probe", fmt.Errorf("failed to generate storage-check probe suffix: %w", err))
	}
	probeName := fmt.Sprintf(".cpamp-storage-check-%d-%s", sys.Getpid(), hex.EncodeToString(randSuffix[:]))
	probeDir := filepath.Join(dataDir, probeName)
	if isOS {
		if step, err := runStorageProbeAtDirFD(dataDirFD, probeName, probeDir, ownerUID, ownerGID, cpaUID, cpaGID, mgrGID, &report, sys); err != nil {
			return fail(step, err)
		}
	} else {
		cleanupPaths := make([]string, 0, 6)
		var cleanupErr error
		cleanup := func() {
			for i := len(cleanupPaths) - 1; i >= 0; i-- {
				if rmErr := sys.Remove(cleanupPaths[i]); rmErr != nil && !errors.Is(rmErr, fs.ErrNotExist) && cleanupErr == nil {
					cleanupErr = fmt.Errorf("failed to remove storage-check probe artifact %s: %w", cleanupPaths[i], rmErr)
				}
			}
			if rmErr := sys.Remove(probeDir); rmErr != nil && !errors.Is(rmErr, fs.ErrNotExist) && cleanupErr == nil {
				cleanupErr = fmt.Errorf("failed to remove storage-check probe directory %s: %w", probeDir, rmErr)
			}
		}
		if err := sys.Mkdir(probeDir, 0o0700); err != nil {
			return fail("probe", diagnoseStorageMutationError(probeDir, "storage-check probe directory", "mkdir", ownerUID, ownerGID, 0o0700, err, sys))
		}
		cleanupDone := false
		defer func() {
			if !cleanupDone {
				cleanup()
			}
		}()

		// 1. Sticky manager-shared directory semantics: 0:10002 / 01771
		mgrProbeDir := filepath.Join(probeDir, "manager-sticky")
		if err := sys.Mkdir(mgrProbeDir, 0o0755); err != nil {
			return fail("managerStickyDir", diagnoseStorageMutationError(mgrProbeDir, "manager probe directory", "mkdir", ownerUID, mgrGID, DataDirMode, err, sys))
		}
		cleanupPaths = append(cleanupPaths, mgrProbeDir)
		if err := setAndVerifyDirOwnershipAndMode(mgrProbeDir, "manager probe directory", ownerUID, mgrGID, DataDirMode, sys); err != nil {
			return fail("managerStickyDir", err)
		}
		report.Checks["managerStickyDir"] = "ok"

		// 2. CPA private directory semantics: 10001:10001 / 0700
		cpaProbeDir := filepath.Join(probeDir, "cpa-private")
		if err := sys.Mkdir(cpaProbeDir, 0o0755); err != nil {
			return fail("cpaPrivateDir", diagnoseStorageMutationError(cpaProbeDir, "CPA probe directory", "mkdir", cpaUID, cpaGID, GatewayDirMode, err, sys))
		}
		cleanupPaths = append(cleanupPaths, cpaProbeDir)
		if err := setAndVerifyDirOwnershipAndMode(cpaProbeDir, "CPA probe directory", cpaUID, cpaGID, GatewayDirMode, sys); err != nil {
			return fail("cpaPrivateDir", err)
		}
		report.Checks["cpaPrivateDir"] = "ok"

		// 3. Token secret file semantics: 0:10002 / 0640 + atomic rename
		tokenTmp := filepath.Join(probeDir, "token.tmp")
		tokenDst := filepath.Join(probeDir, "token")
		probeBytes := []byte("cpamp-storage-check-ok\n")
		if err := sys.WriteFile(tokenTmp, probeBytes, TempSecretFileMode); err != nil {
			return fail("tokenFile", diagnoseStorageMutationError(tokenTmp, "token probe file", "write", ownerUID, mgrGID, TokenFileMode, err, sys))
		}
		cleanupPaths = append(cleanupPaths, tokenTmp)
		if err := setAndVerifyFileOwnershipAndMode(tokenTmp, "token probe file", ownerUID, mgrGID, TokenFileMode, sys); err != nil {
			return fail("tokenFile", err)
		}
		report.Checks["tokenFile"] = "ok"

		if err := renameStorageProbeFile(tokenTmp, tokenDst, sys); err != nil {
			return fail("atomicRename", diagnoseStoragePathError(tokenDst, "atomic rename target", "rename", err, sys))
		}
		cleanupPaths[len(cleanupPaths)-1] = tokenDst
		renamedStat, err := sys.Lstat(tokenDst)
		if err != nil {
			return fail("atomicRename", fmt.Errorf("failed to stat renamed probe file %s: %w", tokenDst, err))
		}
		if renamedStat.UID != ownerUID || renamedStat.GID != mgrGID || renamedStat.UnixPerm() != NormalizeUnixPerm(TokenFileMode) {
			return fail("atomicRename", diagnoseReadBackMismatch(tokenDst, "renamed probe file", ownerUID, mgrGID, NormalizeUnixPerm(TokenFileMode), renamedStat, sys))
		}
		report.Checks["atomicRename"] = "ok"

		// 4. Local POSIX advisory flock semantics
		lockPath := filepath.Join(probeDir, "probe.lock")
		cleanupPaths = append(cleanupPaths, lockPath)
		if err := flockStorageProbeFile(lockPath, sys); err != nil {
			return fail("flock", diagnoseStoragePathError(lockPath, "flock probe file", "flock", err, sys))
		}
		report.Checks["flock"] = "ok"

		cleanup()
		cleanupDone = true
		if cleanupErr != nil {
			return fail("cleanup", cleanupErr)
		}
	}

	if opts.InitStorageID {
		if existingID != "" {
			report.StorageID = existingID
			report.StorageIDInitialized = false
		} else {
			newID := opts.ExpectStorageID
			if newID == "" {
				var rawID [16]byte
				if err := sys.ReadRandom(rawID[:]); err != nil {
					return fail("storageId", fmt.Errorf("failed to generate storage ID: %w", err))
				}
				newID = "cpamp-storage-" + hex.EncodeToString(rawID[:])
			}
			if isOS {
				var suffix [4]byte
				if err := sys.ReadRandom(suffix[:]); err != nil {
					return fail("storageId", fmt.Errorf("failed to generate storage ID staging suffix: %w", err))
				}
				tmpName := fmt.Sprintf("%s.tmp.%d.%s", StorageIDFileName, sys.Getpid(), hex.EncodeToString(suffix[:]))
				if err := writeStorageIDFileAtDirFD(dataDirFD, dataDir, tmpName, newID, ownerUID, ownerGID, sys); err != nil {
					return fail("storageId", err)
				}
				verifiedID, err := verifyStorageIDAtDirFD(dataDirFD, idPath, newID, ownerUID, ownerGID)
				if err != nil {
					return fail("storageId", err)
				}
				report.StorageID = verifiedID
			} else {
				if err := writeStorageIDFile(dataDir, newID, ownerUID, ownerGID, sys); err != nil {
					return fail("storageId", err)
				}
				verifiedID, err := verifyStorageIDWithOwner(dataDir, newID, ownerUID, ownerGID, true, sys)
				if err != nil {
					return fail("storageId", err)
				}
				report.StorageID = verifiedID
			}
			report.StorageIDInitialized = true
		}
	} else {
		report.StorageID = existingID
	}
	report.Checks["storageId"] = "ok"
	report.OK = true
	return report, nil
}

func runStorageProbeAtDirFD(
	dataDirFD int,
	probeName, probeDir string,
	ownerUID, ownerGID, cpaUID, cpaGID, mgrGID int,
	report *StorageCheckReport,
	sys System,
) (string, error) {
	if err := unix.Mkdirat(dataDirFD, probeName, 0o0700); err != nil {
		return "probe", diagnoseStorageMutationError(probeDir, "storage-check probe directory", "mkdir", ownerUID, ownerGID, 0o0700, err, sys)
	}
	probeFD := -1
	type cleanupEntry struct {
		name  string
		flags int
	}
	cleanupItems := make([]cleanupEntry, 0, 5)
	var cleanupErr error
	cleanupDone := false
	cleanup := func() {
		if probeFD >= 0 {
			for i := len(cleanupItems) - 1; i >= 0; i-- {
				item := cleanupItems[i]
				full := filepath.Join(probeDir, item.name)
				if rmErr := unix.Unlinkat(probeFD, item.name, item.flags); rmErr != nil && !errors.Is(rmErr, unix.ENOENT) && cleanupErr == nil {
					cleanupErr = fmt.Errorf("failed to remove storage-check probe artifact %s: %w", full, rmErr)
				}
			}
			_ = unix.Close(probeFD)
			probeFD = -1
		}
		if rmErr := unix.Unlinkat(dataDirFD, probeName, unix.AT_REMOVEDIR); rmErr != nil && !errors.Is(rmErr, unix.ENOENT) && cleanupErr == nil {
			cleanupErr = fmt.Errorf("failed to remove storage-check probe directory %s: %w", probeDir, rmErr)
		}
	}
	defer func() {
		if !cleanupDone {
			cleanup()
		}
	}()

	var openErr error
	probeFD, _, openErr = openStorageDirFD(dataDirFD, probeName, probeDir)
	if openErr != nil {
		return "probe", diagnoseStoragePathError(probeDir, "storage-check probe directory", "open", openErr, sys)
	}

	mkdirAndVerifySub := func(name, label string, wantUID, wantGID int, wantPerm fs.FileMode) error {
		full := filepath.Join(probeDir, name)
		if err := unix.Mkdirat(probeFD, name, 0o0700); err != nil {
			return diagnoseStorageMutationError(full, label, "mkdir", wantUID, wantGID, wantPerm, err, sys)
		}
		cleanupItems = append(cleanupItems, cleanupEntry{name: name, flags: unix.AT_REMOVEDIR})
		subFD, _, err := openStorageDirFD(probeFD, name, full)
		if err != nil {
			return diagnoseStorageMutationError(full, label, "open", wantUID, wantGID, wantPerm, err, sys)
		}
		defer unix.Close(subFD)
		wantNorm := NormalizeUnixPerm(wantPerm)
		if err := unix.Fchown(subFD, wantUID, wantGID); err != nil {
			return diagnoseStorageMutationError(full, label, "fchown", wantUID, wantGID, wantPerm, err, sys)
		}
		if err := unix.Fchmod(subFD, uint32(wantNorm)); err != nil {
			return diagnoseStorageMutationError(full, label, "fchmod", wantUID, wantGID, wantPerm, err, sys)
		}
		var st unix.Stat_t
		if err := unix.Fstat(subFD, &st); err != nil {
			return fmt.Errorf("failed to stat %s %s after permission update: %w", label, full, err)
		}
		got := fileStatFromUnix(st)
		if got.UID != wantUID || got.GID != wantGID || got.UnixPerm() != wantNorm {
			return diagnoseReadBackMismatch(full, label, wantUID, wantGID, wantNorm, got, sys)
		}
		return nil
	}

	if err := mkdirAndVerifySub("manager-sticky", "manager probe directory", ownerUID, mgrGID, DataDirMode); err != nil {
		return "managerStickyDir", err
	}
	report.Checks["managerStickyDir"] = "ok"

	if err := mkdirAndVerifySub("cpa-private", "CPA probe directory", cpaUID, cpaGID, GatewayDirMode); err != nil {
		return "cpaPrivateDir", err
	}
	report.Checks["cpaPrivateDir"] = "ok"

	tokenTmpName := "token.tmp"
	tokenDstName := "token"
	tokenTmp := filepath.Join(probeDir, tokenTmpName)
	tokenDst := filepath.Join(probeDir, tokenDstName)
	tmpFD, err := unix.Openat(probeFD, tokenTmpName, unix.O_WRONLY|unix.O_CREAT|unix.O_EXCL|unix.O_NOFOLLOW|unix.O_CLOEXEC, uint32(NormalizeUnixPerm(TempSecretFileMode)))
	if err != nil {
		return "tokenFile", diagnoseStorageMutationError(tokenTmp, "token probe file", "create", ownerUID, mgrGID, TokenFileMode, err, sys)
	}
	cleanupItems = append(cleanupItems, cleanupEntry{name: tokenTmpName, flags: 0})
	wantTokenNorm := NormalizeUnixPerm(TokenFileMode)
	writeRenameAndVerifyProbeFile := func() (string, error) {
		defer func() {
			if tmpFD >= 0 {
				_ = unix.Close(tmpFD)
			}
		}()
		payload := []byte("cpamp-storage-check-ok\n")
		if err := writeAllToFD(tmpFD, payload); err != nil {
			return "tokenFile", diagnoseStorageMutationError(tokenTmp, "token probe file", "write", ownerUID, mgrGID, TokenFileMode, err, sys)
		}
		if err := unix.Fchown(tmpFD, ownerUID, mgrGID); err != nil {
			return "tokenFile", diagnoseStorageMutationError(tokenTmp, "token probe file", "fchown", ownerUID, mgrGID, TokenFileMode, err, sys)
		}
		if err := unix.Fchmod(tmpFD, uint32(wantTokenNorm)); err != nil {
			return "tokenFile", diagnoseStorageMutationError(tokenTmp, "token probe file", "fchmod", ownerUID, mgrGID, TokenFileMode, err, sys)
		}
		var st unix.Stat_t
		if err := unix.Fstat(tmpFD, &st); err != nil {
			return "tokenFile", fmt.Errorf("failed to stat token probe file %s after permission update: %w", tokenTmp, err)
		}
		got := fileStatFromUnix(st)
		if !got.Mode.IsRegular() || uint64(st.Nlink) != 1 || got.Size != int64(len(payload)) {
			return "tokenFile", fmt.Errorf("token probe file metadata check failed: %s", tokenTmp)
		}
		if got.UID != ownerUID || got.GID != mgrGID || got.UnixPerm() != wantTokenNorm {
			return "tokenFile", diagnoseReadBackMismatch(tokenTmp, "token probe file", ownerUID, mgrGID, wantTokenNorm, got, sys)
		}
		if err := unix.Fsync(tmpFD); err != nil {
			return "tokenFile", fmt.Errorf("failed to sync token probe file %s: %w", tokenTmp, err)
		}
		report.Checks["tokenFile"] = "ok"
		if err := unix.Renameat(probeFD, tokenTmpName, probeFD, tokenDstName); err != nil {
			return "atomicRename", diagnoseStoragePathError(tokenDst, "atomic rename target", "rename", err, sys)
		}
		cleanupItems[len(cleanupItems)-1].name = tokenDstName
		if err := unix.Close(tmpFD); err != nil {
			tmpFD = -1
			return "atomicRename", fmt.Errorf("failed to close token probe file %s: %w", tokenDst, err)
		}
		tmpFD = -1
		return "", nil
	}
	if failedStep, err := writeRenameAndVerifyProbeFile(); err != nil {
		return failedStep, err
	}
	dstFD, err := unix.Openat(probeFD, tokenDstName, unix.O_RDONLY|unix.O_NOFOLLOW|unix.O_NONBLOCK|unix.O_CLOEXEC, 0)
	if err != nil {
		return "atomicRename", fmt.Errorf("failed to open renamed probe file %s: %w", tokenDst, err)
	}
	var renamedSt unix.Stat_t
	fstatErr := unix.Fstat(dstFD, &renamedSt)
	_ = unix.Close(dstFD)
	if fstatErr != nil {
		return "atomicRename", fmt.Errorf("failed to stat renamed probe file %s: %w", tokenDst, fstatErr)
	}
	renamedStat := fileStatFromUnix(renamedSt)
	if !renamedStat.Mode.IsRegular() || renamedStat.UID != ownerUID || renamedStat.GID != mgrGID || renamedStat.UnixPerm() != wantTokenNorm {
		return "atomicRename", diagnoseReadBackMismatch(tokenDst, "renamed probe file", ownerUID, mgrGID, wantTokenNorm, renamedStat, sys)
	}
	report.Checks["atomicRename"] = "ok"

	lockName := "probe.lock"
	lockPath := filepath.Join(probeDir, lockName)
	cleanupItems = append(cleanupItems, cleanupEntry{name: lockName, flags: 0})
	if err := flockCheckAtDirFD(probeFD, lockName); err != nil {
		return "flock", diagnoseStoragePathError(lockPath, "flock probe file", "flock", err, sys)
	}
	report.Checks["flock"] = "ok"

	cleanup()
	cleanupDone = true
	if cleanupErr != nil {
		return "cleanup", cleanupErr
	}
	return "", nil
}

func statSubdirAtDirFD(dirFD int, childName string) (FileStat, error) {
	fd, err := unix.Openat(dirFD, childName, unix.O_RDONLY|unix.O_NOFOLLOW|unix.O_NONBLOCK|unix.O_CLOEXEC, 0)
	if err != nil {
		if errors.Is(err, unix.ELOOP) || errors.Is(err, unix.EMLINK) {
			return FileStat{Mode: fs.ModeSymlink}, nil
		}
		return FileStat{}, err
	}
	defer unix.Close(fd)
	var st unix.Stat_t
	if err := unix.Fstat(fd, &st); err != nil {
		return FileStat{}, err
	}
	return fileStatFromUnix(st), nil
}

func probeDataRootAtFD(rootFD int, dataDir string, ownerUID, mgrGID int, sys System) (retErr error) {
	var origSt unix.Stat_t
	if err := unix.Fstat(rootFD, &origSt); err != nil {
		return diagnoseStoragePathError(dataDir, "data directory", "fstat", err, sys)
	}
	origUID := int(origSt.Uid)
	origGID := int(origSt.Gid)
	origPerm := fs.FileMode(uint32(origSt.Mode) & 0o7777)
	needRestore := origUID != ownerUID || origGID != mgrGID || origPerm != NormalizeUnixPerm(DataDirMode)
	if needRestore {
		defer func() {
			chownErr := unix.Fchown(rootFD, origUID, origGID)
			chmodErr := unix.Fchmod(rootFD, uint32(origPerm))
			if retErr == nil {
				if chownErr != nil && !(os.Geteuid() != RootUID && errors.Is(chownErr, unix.EPERM)) {
					retErr = fmt.Errorf("failed to restore data directory %s ownership: %w", dataDir, chownErr)
				} else if chmodErr != nil {
					retErr = fmt.Errorf("failed to restore data directory %s mode: %w", dataDir, chmodErr)
				}
			}
		}()
	}
	if err := unix.Fchown(rootFD, ownerUID, mgrGID); err != nil {
		return diagnoseStorageMutationError(dataDir, "data directory", "fchown", ownerUID, mgrGID, DataDirMode, err, sys)
	}
	if err := unix.Fchmod(rootFD, uint32(NormalizeUnixPerm(DataDirMode))); err != nil {
		return diagnoseStorageMutationError(dataDir, "data directory", "fchmod", ownerUID, mgrGID, DataDirMode, err, sys)
	}
	var verifySt unix.Stat_t
	if err := unix.Fstat(rootFD, &verifySt); err != nil {
		return fmt.Errorf("failed to stat data directory %s after permission update: %w", dataDir, err)
	}
	got := fileStatFromUnix(verifySt)
	wantNorm := NormalizeUnixPerm(DataDirMode)
	if got.UID != ownerUID || got.GID != mgrGID || got.UnixPerm() != wantNorm {
		return diagnoseReadBackMismatch(dataDir, "data directory", ownerUID, mgrGID, wantNorm, got, sys)
	}
	return nil
}

func probeDataRootOwnershipAndMode(dataDir string, ownerUID, mgrGID int, sys System) error {
	if _, isOS := sys.(osSystem); isOS {
		rootFD, _, err := openStorageDirFD(unix.AT_FDCWD, dataDir, dataDir)
		if err != nil {
			return diagnoseStoragePathError(dataDir, "data directory", "open", err, sys)
		}
		defer unix.Close(rootFD)
		return probeDataRootAtFD(rootFD, dataDir, ownerUID, mgrGID, sys)
	}

	origStat, err := sys.Lstat(dataDir)
	if err != nil {
		return diagnoseStoragePathError(dataDir, "data directory", "stat", err, sys)
	}
	needRestore := origStat.UID != ownerUID || origStat.GID != mgrGID || origStat.UnixPerm() != NormalizeUnixPerm(DataDirMode)
	if needRestore {
		defer func() {
			_ = sys.Chown(dataDir, origStat.UID, origStat.GID)
			_ = sys.Chmod(dataDir, origStat.UnixPerm())
		}()
	}
	return setAndVerifyDirOwnershipAndMode(dataDir, "data directory", ownerUID, mgrGID, DataDirMode, sys)
}

func writeStorageIDFile(dataDir, id string, ownerUID, ownerGID int, sys System) error {
	if err := validateStorageID(id); err != nil {
		return err
	}
	var suffix [4]byte
	if err := sys.ReadRandom(suffix[:]); err != nil {
		return fmt.Errorf("failed to generate storage ID staging suffix: %w", err)
	}
	tmpName := fmt.Sprintf("%s.tmp.%d.%s", StorageIDFileName, sys.Getpid(), hex.EncodeToString(suffix[:]))
	if _, isOS := sys.(osSystem); isOS {
		return writeStorageIDFileFD(dataDir, tmpName, id, ownerUID, ownerGID, sys)
	}

	targetPath := filepath.Join(dataDir, StorageIDFileName)
	tmpPath := filepath.Join(dataDir, tmpName)
	if err := sys.WriteFile(tmpPath, []byte(id+"\n"), StorageIDFileMode); err != nil {
		return diagnoseStorageMutationError(tmpPath, "storage identity file", "write", ownerUID, ownerGID, StorageIDFileMode, err, sys)
	}
	if err := setAndVerifyFileOwnershipAndMode(tmpPath, "storage identity staging file", ownerUID, ownerGID, StorageIDFileMode, sys); err != nil {
		_ = sys.Remove(tmpPath)
		return err
	}
	if err := sys.Link(tmpPath, targetPath); err != nil {
		_ = sys.Remove(tmpPath)
		return fmt.Errorf("failed to install storage identity file %s: %w", targetPath, err)
	}
	if err := sys.Remove(tmpPath); err != nil {
		return fmt.Errorf("failed to clean storage identity staging file %s: %w", tmpPath, err)
	}
	return nil
}

func writeStorageIDFileFD(dataDir, tmpName, id string, ownerUID, ownerGID int, sys System) error {
	dirFD, _, err := openStorageDirFD(unix.AT_FDCWD, dataDir, dataDir)
	if err != nil {
		return diagnoseStoragePathError(dataDir, "data directory", "open", err, sys)
	}
	defer unix.Close(dirFD)
	return writeStorageIDFileAtDirFD(dirFD, dataDir, tmpName, id, ownerUID, ownerGID, sys)
}

func writeStorageIDFileAtDirFD(dirFD int, dataDir, tmpName, id string, ownerUID, ownerGID int, sys System) error {
	targetPath := filepath.Join(dataDir, StorageIDFileName)
	tmpPath := filepath.Join(dataDir, tmpName)
	if err := unix.Mkdirat(dirFD, tmpName, 0o700); err != nil {
		return fmt.Errorf("create private storage identity staging directory: %w", err)
	}
	removeDir := true
	defer func() {
		if removeDir { _ = unix.Unlinkat(dirFD, tmpName, unix.AT_REMOVEDIR) }
	}()
	stageFD, stDir, err := openStorageDirFD(dirFD, tmpName, tmpPath)
	if err != nil { return err }
	defer unix.Close(stageFD)
	if err := unix.Fchown(stageFD, ownerUID, ownerGID); err != nil {
		return diagnoseStorageMutationError(tmpPath, "storage identity staging directory", "fchown", ownerUID, ownerGID, 0o700, err, sys)
	}
	if err := unix.Fchmod(stageFD, 0o700); err != nil {
		return diagnoseStorageMutationError(tmpPath, "storage identity staging directory", "fchmod", ownerUID, ownerGID, 0o700, err, sys)
	}
	if err := unix.Fstat(stageFD, &stDir); err != nil {
		return fmt.Errorf("failed to stat storage identity staging directory %s: %w", tmpPath, err)
	}
	if int(stDir.Uid) != ownerUID || int(stDir.Gid) != ownerGID || stDir.Mode&0o7777 != 0o700 {
		return fmt.Errorf("storage identity staging directory is not private: %s", tmpPath)
	}
	const stagedName = "identity"
	tmpFD, err := unix.Openat(
		stageFD,
		stagedName,
		unix.O_WRONLY|unix.O_CREAT|unix.O_EXCL|unix.O_NOFOLLOW|unix.O_CLOEXEC,
		uint32(NormalizeUnixPerm(StorageIDPrivateFileMode)),
	)
	if err != nil {
		return diagnoseStorageMutationError(tmpPath, "storage identity staging file", "create", ownerUID, ownerGID, StorageIDFileMode, err, sys)
	}
	cleanupTmp := true
	defer func() {
		if tmpFD >= 0 {
			_ = unix.Close(tmpFD)
		}
		if cleanupTmp {
			_ = unix.Unlinkat(stageFD, stagedName, 0)
		}
	}()

	payload := []byte(id + "\n")
	if err := writeAllToFD(tmpFD, payload); err != nil {
		return diagnoseStorageMutationError(tmpPath, "storage identity staging file", "write", ownerUID, ownerGID, StorageIDFileMode, err, sys)
	}
	wantNorm := NormalizeUnixPerm(StorageIDFileMode)
	if err := unix.Fchown(tmpFD, ownerUID, ownerGID); err != nil {
		return diagnoseStorageMutationError(tmpPath, "storage identity staging file", "fchown", ownerUID, ownerGID, StorageIDFileMode, err, sys)
	}
	if err := unix.Fchmod(tmpFD, uint32(wantNorm)); err != nil {
		return diagnoseStorageMutationError(tmpPath, "storage identity staging file", "fchmod", ownerUID, ownerGID, StorageIDFileMode, err, sys)
	}
	var st unix.Stat_t
	if err := unix.Fstat(tmpFD, &st); err != nil {
		return fmt.Errorf("failed to stat storage identity staging file %s: %w", tmpPath, err)
	}
	got := fileStatFromUnix(st)
	if got.Mode&fs.ModeSymlink != 0 || !got.Mode.IsRegular() || uint64(st.Nlink) != 1 || got.Size != int64(len(payload)) {
		return fmt.Errorf("storage identity staging file metadata check failed: %s", tmpPath)
	}
	if got.UID != ownerUID || got.GID != ownerGID || got.UnixPerm() != wantNorm {
		return diagnoseReadBackMismatch(tmpPath, "storage identity staging file", ownerUID, ownerGID, wantNorm, got, sys)
	}
	if err := unix.Fsync(tmpFD); err != nil {
		return fmt.Errorf("failed to sync storage identity staging file %s: %w", tmpPath, err)
	}
	if err := renameNoReplaceAt(stageFD, stagedName, dirFD, StorageIDFileName); err != nil {
		return fmt.Errorf("failed to install storage identity file %s: %w", targetPath, err)
	}
	cleanupTmp = false
	if err := unix.Close(tmpFD); err != nil {
		tmpFD = -1
		return fmt.Errorf("failed to close storage identity file %s: %w", targetPath, err)
	}
	tmpFD = -1
	if err := unix.Unlinkat(dirFD, tmpName, unix.AT_REMOVEDIR); err != nil {
		return fmt.Errorf("remove private storage identity staging directory: %w", err)
	}
	removeDir = false
	if err := unix.Fsync(dirFD); err != nil {
		return fmt.Errorf("failed to sync data directory %s after installing %s: %w", dataDir, StorageIDFileName, err)
	}
	return nil
}

func writeAllToFD(fd int, data []byte) error {
	for len(data) > 0 {
		n, err := unix.Write(fd, data)
		if errors.Is(err, unix.EINTR) {
			continue
		}
		if err != nil {
			return err
		}
		if n <= 0 {
			return io.ErrShortWrite
		}
		data = data[n:]
	}
	return nil
}

func renameStorageProbeFile(oldpath, newpath string, sys System) error {
	if probeSys, ok := sys.(storageProbeSystem); ok {
		return probeSys.Rename(oldpath, newpath)
	}
	if err := sys.Link(oldpath, newpath); err != nil {
		return err
	}
	if err := sys.Remove(oldpath); err != nil {
		return err
	}
	return nil
}

func flockStorageProbeFile(path string, sys System) error {
	if probeSys, ok := sys.(storageProbeSystem); ok {
		return probeSys.FlockCheck(path)
	}
	return errors.New("flock check unavailable for storage system")
}

func setAndVerifyDirOwnershipAndMode(path, label string, wantUID, wantGID int, wantPerm fs.FileMode, sys System) error {
	wantNorm := NormalizeUnixPerm(wantPerm)
	if _, isOS := sys.(osSystem); isOS {
		fd, err := openRealDirFD(unix.AT_FDCWD, path, path)
		if err != nil {
			return diagnoseStoragePathError(path, label, "open", err, sys)
		}
		defer unix.Close(fd)
		if err := unix.Fchown(fd, wantUID, wantGID); err != nil {
			return diagnoseStorageMutationError(path, label, "fchown", wantUID, wantGID, wantPerm, err, sys)
		}
		if err := unix.Fchmod(fd, uint32(wantNorm)); err != nil {
			return diagnoseStorageMutationError(path, label, "fchmod", wantUID, wantGID, wantPerm, err, sys)
		}
		var st unix.Stat_t
		if err := unix.Fstat(fd, &st); err != nil {
			return fmt.Errorf("failed to stat %s %s after permission update: %w", label, path, err)
		}
		stat := fileStatFromUnix(st)
		if stat.Mode&fs.ModeSymlink != 0 || !stat.Mode.IsDir() {
			return fmt.Errorf("%s is not a real directory: %s", label, path)
		}
		if stat.UID != wantUID || stat.GID != wantGID || stat.UnixPerm() != wantNorm {
			return diagnoseReadBackMismatch(path, label, wantUID, wantGID, wantNorm, stat, sys)
		}
		return nil
	}

	if err := sys.Chown(path, wantUID, wantGID); err != nil {
		return diagnoseStorageMutationError(path, label, "chown", wantUID, wantGID, wantPerm, err, sys)
	}
	if err := sys.Chmod(path, wantPerm); err != nil {
		return diagnoseStorageMutationError(path, label, "chmod", wantUID, wantGID, wantPerm, err, sys)
	}
	stat, err := sys.Lstat(path)
	if err != nil {
		return fmt.Errorf("failed to stat %s %s after permission update: %w", label, path, err)
	}
	if stat.Mode&fs.ModeSymlink != 0 || !stat.Mode.IsDir() {
		return fmt.Errorf("%s is not a real directory: %s", label, path)
	}
	if stat.UID != wantUID || stat.GID != wantGID || stat.UnixPerm() != wantNorm {
		return diagnoseReadBackMismatch(path, label, wantUID, wantGID, wantNorm, stat, sys)
	}
	return nil
}

func setAndVerifyFileOwnershipAndMode(path, label string, wantUID, wantGID int, wantPerm fs.FileMode, sys System) error {
	wantNorm := NormalizeUnixPerm(wantPerm)
	if _, isOS := sys.(osSystem); isOS {
		fd, err := unix.Openat(unix.AT_FDCWD, path, unix.O_RDONLY|unix.O_NOFOLLOW|unix.O_NONBLOCK|unix.O_CLOEXEC, 0)
		if err != nil {
			if errors.Is(err, unix.ELOOP) || errors.Is(err, unix.EMLINK) {
				return fmt.Errorf("%s is not a regular file: %s", label, path)
			}
			return diagnoseStoragePathError(path, label, "open", err, sys)
		}
		defer unix.Close(fd)
		var preSt unix.Stat_t
		if err := unix.Fstat(fd, &preSt); err != nil {
			return diagnoseStoragePathError(path, label, "fstat", err, sys)
		}
		if (preSt.Mode & unix.S_IFMT) != unix.S_IFREG {
			return fmt.Errorf("%s is not a regular file: %s", label, path)
		}
		if err := unix.Fchown(fd, wantUID, wantGID); err != nil {
			return diagnoseStorageMutationError(path, label, "fchown", wantUID, wantGID, wantPerm, err, sys)
		}
		if err := unix.Fchmod(fd, uint32(wantNorm)); err != nil {
			return diagnoseStorageMutationError(path, label, "fchmod", wantUID, wantGID, wantPerm, err, sys)
		}
		var st unix.Stat_t
		if err := unix.Fstat(fd, &st); err != nil {
			return fmt.Errorf("failed to stat %s %s after permission update: %w", label, path, err)
		}
		stat := fileStatFromUnix(st)
		if stat.Mode&fs.ModeSymlink != 0 || !stat.Mode.IsRegular() || uint64(st.Nlink) != 1 {
			return fmt.Errorf("%s must be a single-link regular file: %s", label, path)
		}
		if stat.UID != wantUID || stat.GID != wantGID || stat.UnixPerm() != wantNorm {
			return diagnoseReadBackMismatch(path, label, wantUID, wantGID, wantNorm, stat, sys)
		}
		return nil
	}

	if err := sys.Chown(path, wantUID, wantGID); err != nil {
		return diagnoseStorageMutationError(path, label, "chown", wantUID, wantGID, wantPerm, err, sys)
	}
	if err := sys.Chmod(path, wantPerm); err != nil {
		return diagnoseStorageMutationError(path, label, "chmod", wantUID, wantGID, wantPerm, err, sys)
	}
	stat, err := sys.Lstat(path)
	if err != nil {
		return fmt.Errorf("failed to stat %s %s after permission update: %w", label, path, err)
	}
	if stat.Mode&fs.ModeSymlink != 0 || !stat.Mode.IsRegular() {
		return fmt.Errorf("%s is not a regular file: %s", label, path)
	}
	if stat.UID != wantUID || stat.GID != wantGID || stat.UnixPerm() != wantNorm {
		return diagnoseReadBackMismatch(path, label, wantUID, wantGID, wantNorm, stat, sys)
	}
	return nil
}
func diagnoseReadBackMismatch(path, label string, wantUID, wantGID int, wantPerm fs.FileMode, got FileStat, sys System) error {
	base := fmt.Sprintf(
		"filesystem did not persist POSIX ownership/mode on %s %s: got uid:gid=%d:%d mode=%#04o, want uid:gid=%d:%d mode=%#04o",
		label,
		path,
		got.UID,
		got.GID,
		got.UnixPerm(),
		wantUID,
		wantGID,
		wantPerm,
	)
	magic, _ := sys.StatfsType(path)
	return fmt.Errorf("%s (%s)", base, storageDiagnosisHint(magic, nil))
}

func diagnoseStorageMutationError(path, label, op string, wantUID, wantGID int, wantPerm fs.FileMode, err error, sys System) error {
	magic, _ := sys.StatfsType(path)
	if magic == 0 {
		magic, _ = sys.StatfsType(filepath.Dir(path))
	}
	base := fmt.Sprintf("failed to %s %s %s (target uid:gid=%d:%d mode=%#04o): %v", op, label, path, wantUID, wantGID, NormalizeUnixPerm(wantPerm), err)
	return fmt.Errorf("%s (%s)", base, storageDiagnosisHint(magic, err))
}

func diagnoseStoragePathError(path, label, op string, err error, sys System) error {
	magic, _ := sys.StatfsType(path)
	if magic == 0 {
		magic, _ = sys.StatfsType(filepath.Dir(path))
	}
	base := fmt.Sprintf("failed to %s %s %s: %v", op, label, path, err)
	return fmt.Errorf("%s (%s)", base, storageDiagnosisHint(magic, err))
}

func storageDiagnosisHint(magic int64, err error) string {
	fsName := describeFilesystemMagic(magic)
	switch {
	case errors.Is(err, syscall.EROFS):
		return "filesystem is read-only; mount /data read-write"
	case magic == fsMagicNFS:
		return "detected NFS filesystem; root-squashed NFS blocks numeric chown (0:10002 / 10001:10001) and local advisory flock does not guarantee cross-client NFS or SQLite WAL lock safety—use a local POSIX directory (ext4, xfs, btrfs, zfs) or configure no_root_squash for single-host testing only"
	case isNonPOSIXMagic(magic):
		return fmt.Sprintf("detected non-POSIX filesystem %s; /data requires a POSIX-capable local filesystem supporting numeric uid:gid ownership, Unix mode bits including sticky 01771, local advisory flock, and atomic rename (e.g. ext4, xfs, btrfs, zfs)", fsName)
	case errors.Is(err, syscall.ENOTSUP), errors.Is(err, syscall.EOPNOTSUPP), errors.Is(err, syscall.EINVAL):
		return "filesystem rejected POSIX ownership, mode bits, or local advisory flock; use a POSIX-capable local filesystem (ext4, xfs, btrfs, zfs) instead of SMB/CIFS, NTFS, FAT/exFAT, or 9P"
	case errors.Is(err, syscall.ENOLCK):
		return "filesystem does not support local POSIX advisory flock; runtime journals require working local flock on a local POSIX filesystem"
	case errors.Is(err, syscall.EACCES), errors.Is(err, syscall.EPERM):
		if magic == fsMagicFUSE {
			return "detected FUSE mount with permission/ownership denial; verify POSIX metadata support, user-namespace mapping, or SELinux labeling (:Z on private bind mounts)"
		}
		return "permission denied; verify container runs as root (0:0), check SELinux labels on RHEL/Fedora/CentOS (:Z on a dedicated private bind mount or chcon -Rt svirt_sandbox_file_t), verify the host mount is not nosuid/root-squashed NFS, and do not pre-create subdirectories as a non-root user"
	default:
		if fsName != "" {
			return fmt.Sprintf("filesystem %s failed to retain required POSIX ownership/mode bits (0:10002/01771, 10001:10001/0700); ensure the host mount preserves numeric uid:gid and Unix mode bits", fsName)
		}
		return "host bind mount must preserve POSIX numeric uid:gid ownership (0:10002, 10001:10001), Unix mode bits (including sticky 01771), advisory flock, and atomic rename; avoid SMB/NTFS/FAT/9P/root-squashed NFS and verify SELinux :Z if enabled"
	}
}

func isNonPOSIXMagic(magic int64) bool {
	switch magic {
	case fsMagicVFAT, fsMagicExFAT, fsMagicNTFS, fsMagicSMB, fsMagicCIFS, fsMagicSMB2, fsMagic9P:
		return true
	default:
		return false
	}
}

func describeFilesystemMagic(magic int64) string {
	switch magic {
	case fsMagicVFAT:
		return "vfat/FAT"
	case fsMagicExFAT:
		return "exFAT"
	case fsMagicNTFS:
		return "NTFS"
	case fsMagicSMB:
		return "SMB"
	case fsMagicCIFS:
		return "CIFS"
	case fsMagicSMB2:
		return "SMB2/SMB3"
	case fsMagic9P:
		return "9P"
	case fsMagicNFS:
		return "NFS"
	case fsMagicFUSE:
		return "FUSE/VirtioFS"
	case fsMagicEXT4:
		return "ext2/ext3/ext4"
	case fsMagicXFS:
		return "XFS"
	case fsMagicBtrfs:
		return "Btrfs"
	case fsMagicTmpfs:
		return "tmpfs"
	case fsMagicOverlay:
		return "overlayfs"
	default:
		return ""
	}
}

func resolveIntOption(override *int, fallback int) int {
	if override != nil {
		return *override
	}
	return fallback
}

func (osSystem) Rename(oldpath, newpath string) error {
	oldDir := filepath.Dir(oldpath)
	newDir := filepath.Dir(newpath)
	if oldDir == newDir {
		dirFD, err := openRealDirFD(unix.AT_FDCWD, oldDir, oldDir)
		if err != nil {
			return err
		}
		defer unix.Close(dirFD)
		return unix.Renameat(dirFD, filepath.Base(oldpath), dirFD, filepath.Base(newpath))
	}
	return os.Rename(oldpath, newpath)
}

func (osSystem) FlockCheck(path string) error {
	return flockCheckAtDirFD(unix.AT_FDCWD, path)
}

func flockCheckAtDirFD(dirFD int, name string) error {
	fd1, err := unix.Openat(dirFD, name, unix.O_RDWR|unix.O_CREAT|unix.O_EXCL|unix.O_NOFOLLOW|unix.O_NONBLOCK|unix.O_CLOEXEC, 0o600)
	if err != nil {
		return err
	}
	defer unix.Close(fd1)

	fd2, err := unix.Openat(dirFD, name, unix.O_RDWR|unix.O_NOFOLLOW|unix.O_NONBLOCK|unix.O_CLOEXEC, 0)
	if err != nil {
		return err
	}
	defer unix.Close(fd2)

	if err := unix.Flock(fd1, unix.LOCK_EX|unix.LOCK_NB); err != nil {
		return fmt.Errorf("acquire exclusive flock: %w", err)
	}
	if err := unix.Flock(fd2, unix.LOCK_EX|unix.LOCK_NB); err == nil {
		_ = unix.Flock(fd2, unix.LOCK_UN)
		_ = unix.Flock(fd1, unix.LOCK_UN)
		return errors.New("local advisory flock did not reject conflicting non-blocking lock")
	} else if !errors.Is(err, unix.EWOULDBLOCK) && !errors.Is(err, unix.EAGAIN) {
		_ = unix.Flock(fd1, unix.LOCK_UN)
		return fmt.Errorf("unexpected conflicting flock error: %w", err)
	}
	if err := unix.Flock(fd1, unix.LOCK_UN); err != nil {
		return fmt.Errorf("release initial flock: %w", err)
	}
	if err := unix.Flock(fd2, unix.LOCK_EX|unix.LOCK_NB); err != nil {
		return fmt.Errorf("re-acquire flock after unlock: %w", err)
	}
	if err := unix.Flock(fd2, unix.LOCK_UN); err != nil {
		return fmt.Errorf("release second flock: %w", err)
	}
	return nil
}
