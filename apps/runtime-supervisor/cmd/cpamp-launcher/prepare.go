//go:build unix

package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/seakee/cpa-manager-plus/apps/runtime-supervisor/internal/artifact"
	"golang.org/x/sys/unix"
	"gopkg.in/yaml.v3"
)

const (
	DataDirMode        fs.FileMode = 0o1771
	RuntimeRootMode    fs.FileMode = 0o0711
	SupervisorDirMode  fs.FileMode = 0o0710
	GatewayDirMode     fs.FileMode = 0o0700
	GatewayConfigMode  fs.FileMode = 0o0600
	TokenDirMode       fs.FileMode = 0o0750
	TokenFileMode      fs.FileMode = 0o0640
	BootstrapFileMode  fs.FileMode = 0o0444
	TempSecretFileMode fs.FileMode = 0o0600
)

// FileStat describes the file metadata inspected by startup preparation.
type FileStat struct {
	Mode fs.FileMode
	UID  int
	GID  int
	Size int64
}

// UnixPerm returns the 12-bit Unix permission and special mode bits (0o7777).
func (s FileStat) UnixPerm() fs.FileMode {
	return NormalizeUnixPerm(s.Mode)
}

// NormalizeUnixPerm returns the 12-bit Unix permission mode (0o7777), mapping
// fs.ModeSticky/ModeSetgid/ModeSetuid into 0o1000/0o2000/0o4000.
func NormalizeUnixPerm(mode fs.FileMode) fs.FileMode {
	perm := mode & 0o7777
	if mode&fs.ModeSticky != 0 {
		perm |= 0o1000
	}
	if mode&fs.ModeSetgid != 0 {
		perm |= 0o2000
	}
	if mode&fs.ModeSetuid != 0 {
		perm |= 0o4000
	}
	return perm
}

// ToOSFileMode converts a 12-bit Unix mode (such as 0o1771) into the fs.FileMode
// representation expected by os.Chmod.
func ToOSFileMode(mode fs.FileMode) fs.FileMode {
	osMode := mode & fs.ModePerm
	if mode&0o1000 != 0 || mode&fs.ModeSticky != 0 {
		osMode |= fs.ModeSticky
	}
	if mode&0o2000 != 0 || mode&fs.ModeSetgid != 0 {
		osMode |= fs.ModeSetgid
	}
	if mode&0o4000 != 0 || mode&fs.ModeSetuid != 0 {
		osMode |= fs.ModeSetuid
	}
	return osMode
}

// System abstracts filesystem, ownership, permission, and randomness operations
// so startup preparation can be deterministically unit-tested without root privileges.
type System interface {
	Lstat(path string) (FileStat, error)
	ReadDir(path string) ([]fs.DirEntry, error)
	ReadFile(path string) ([]byte, error)
	WriteFile(path string, data []byte, perm fs.FileMode) error
	Mkdir(path string, perm fs.FileMode) error
	Chmod(path string, perm fs.FileMode) error
	Chown(path string, uid, gid int) error
	Lchown(path string, uid, gid int) error
	Link(oldname, newname string) error
	Symlink(oldname, newname string) error
	Readlink(name string) (string, error)
	Remove(path string) error
	ReadRandom(dst []byte) error
	Kill(pid int, sig syscall.Signal) error
	OpenPID(pid int) (PIDHandle, error)
	Getpid() int
	StatfsType(path string) (int64, error)
	MountID(path string) (int, error)
}

// PrepareConfig configures the launcher startup preparation step.
// Zero fields fall back to production defaults.
type PrepareConfig struct {
	DataDir                 string
	RuntimeRoot             string
	MountInfoPath           string
	ProcPath                string
	QuiesceTimeout          time.Duration
	ReapChildren            func()
	TokenFile               string
	SeedConfigPath          string
	SeedLineagePath         string
	PasswdPath              string
	GroupPath               string
	ExplicitRuntimeToken    string
	CPAUIDEnv               string
	CPAGIDEnv               string
	RuntimeAddr             string
	RuntimeIdentity         string
	CPAExecutablePath       string
	CPAArtifactManifestPath string
	RuntimeCPAAddr          string
	manifestFromEnv         bool
	LauncherControlAddr     string
	BaseVersion             string
	RunningSlot             string
	BaseInstallRoot         string
	ExpectedStorageID       string
	TrialHold               bool
	trustedSlotRoot         string
}

// PreparedRuntime holds the resolved paths, validated identities, and secret
// token produced by startup preparation.
type PreparedRuntime struct {
	Layout                  RuntimeLayout
	DataDir                 string
	RuntimeRoot             string
	BootstrapMarkerPath     string
	BootstrapIdentity       string
	SupervisorDir           string
	ArtifactRoot            string
	ArtifactCPARoot         string
	JournalPath             string
	GatewayDir              string
	GatewayAuthDir          string
	GatewayLogsDir          string
	GatewayPluginsDir       string
	GatewayConfigPath       string
	TokenDir                string
	TokenFile               string
	RuntimeToken            string
	LauncherTokenFile       string
	LauncherToken           string
	CPAUID                  int
	CPAGID                  int
	ManagerUID              int
	ManagerGID              int
	IngressUID              int
	IngressGID              int
	RuntimeAddr             string
	RuntimeIdentity         string
	CPAExecutablePath       string
	CPAArtifactManifestPath string
	RuntimeCPAAddr          string
	LauncherControlAddr     string
	BaseVersion             string
	BaseInstallRoot         string
	ExpectedStorageID       string
	RunningSlot             string
	TrialHold               bool
}

// SupervisorEnv returns the environment variables required by cpamp-runtime-supervisor.
func (p *PreparedRuntime) SupervisorEnv() []string {
	return []string{
		"CPAMP_RUNTIME_ADDR=" + p.RuntimeAddr,
		"CPAMP_RUNTIME_IDENTITY=" + p.RuntimeIdentity,
		"CPAMP_RUNTIME_TOKEN=" + p.RuntimeToken,
		"CPAMP_RUNTIME_JOURNAL_PATH=" + p.JournalPath,
		"CPAMP_CPA_EXECUTABLE=" + p.CPAExecutablePath,
		"CPAMP_CPA_ARTIFACT_MANIFEST=" + p.CPAArtifactManifestPath,
		"CPAMP_RUNTIME_CPA_ADDR=" + p.RuntimeCPAAddr,
		"CPAMP_RUNTIME_CPA_LISTEN_LOOPBACK=1",
		"CPAMP_RUNTIME_CPA_UID=" + strconv.Itoa(p.CPAUID),
		"CPAMP_RUNTIME_CPA_GID=" + strconv.Itoa(p.CPAGID),
	}
}

// PrepareConfigFromEnv constructs a PrepareConfig populated from process environment variables.
func PrepareConfigFromEnv() PrepareConfig {
	return PrepareConfig{
		DataDir:                 DefaultDataDir,
		MountInfoPath:           DefaultMountInfoPath,
		ProcPath:                DefaultProcPath,
		QuiesceTimeout:          CPAQuiescenceTimeout,
		TokenFile:               envOrDefault("CPAMP_RUNTIME_TOKEN_FILE", DefaultRuntimeTokenFile),
		SeedConfigPath:          DefaultSeedConfigPath,
		SeedLineagePath:         DefaultSeedLineagePath,
		PasswdPath:              DefaultPasswdPath,
		GroupPath:               DefaultGroupPath,
		ExplicitRuntimeToken:    os.Getenv("CPAMP_RUNTIME_TOKEN"),
		CPAUIDEnv:               envOrDefault("CPAMP_RUNTIME_CPA_UID", strconv.Itoa(CPAUID)),
		CPAGIDEnv:               envOrDefault("CPAMP_RUNTIME_CPA_GID", strconv.Itoa(CPAGID)),
		RuntimeAddr:             envOrDefault("CPAMP_RUNTIME_ADDR", DefaultRuntimeAddr),
		RuntimeIdentity:         envOrDefault("CPAMP_RUNTIME_IDENTITY", DefaultRuntimeIdentity),
		CPAExecutablePath:       envOrDefault("CPAMP_CPA_EXECUTABLE", DefaultCPAExecutablePath),
		CPAArtifactManifestPath: envOrDefault("CPAMP_CPA_ARTIFACT_MANIFEST", DefaultCPAArtifactManifestPath),
		RuntimeCPAAddr:          envOrDefault("CPAMP_RUNTIME_CPA_ADDR", DefaultRuntimeCPAAddr),
		manifestFromEnv:         os.Getenv("CPAMP_CPA_ARTIFACT_MANIFEST") != "",
		ExpectedStorageID:       os.Getenv("CPAMP_STORAGE_ID"),
		LauncherControlAddr:     envOrDefault("CPAMP_LAUNCHER_CONTROL_ADDR", DefaultLauncherControlAddr),
	}
}

// Prepare performs the launcher startup preparation step.
func Prepare(cfg PrepareConfig, sys System) (*PreparedRuntime, error) {
	return prepare(cfg, sys)
}

func prepare(cfg PrepareConfig, sys System) (*PreparedRuntime, error) {
	return prepareContext(context.Background(), cfg, sys)
}

// prepareContext performs startup preparation, stopping between steps and during
// the recursive ownership walk when ctx is canceled. Cancellation leaves no
// partially written file behind: every multi-step write is atomic.
func prepareContext(ctx context.Context, cfg PrepareConfig, sys System) (*PreparedRuntime, error) {
	if sys == nil {
		sys = DefaultSystem()
	}
	cfg = applyPrepareDefaults(cfg)
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if err := validateCanonicalServiceAddr("CPAMP_RUNTIME_ADDR", cfg.RuntimeAddr, DefaultRuntimeAddr); err != nil {
		return nil, err
	}
	if err := validateCanonicalServiceAddr("CPAMP_RUNTIME_CPA_ADDR", cfg.RuntimeCPAAddr, DefaultRuntimeCPAAddr); err != nil {
		return nil, err
	}

	cpaUID, cpaGID, err := validateCPAIdentity(cfg, sys)
	if err != nil {
		return nil, err
	}

	reapChildren := cfg.ReapChildren
	if reapChildren == nil {
		reapChildren = childReaperFromContext(ctx)
	}
	if reapChildren == nil {
		if _, isOSSys := sys.(osSystem); isOSSys {
			reapChildren = reapZombieChildrenNonBlocking
		}
	}
	if err := ensureCPAQuiescence(ctx, cfg.ProcPath, cpaUID, cfg.QuiesceTimeout, reapChildren, sys); err != nil {
		return nil, err
	}

	runtimeRoot := cfg.RuntimeRoot
	if runtimeRoot == "" {
		mountinfo, readErr := sys.ReadFile(cfg.MountInfoPath)
		if readErr != nil && !errors.Is(readErr, fs.ErrNotExist) {
			return nil, fmt.Errorf("failed to read mountinfo %s: %w", cfg.MountInfoPath, readErr)
		}
		runtimeRoot = SelectRuntimeRoot(mountinfo)
	}

	layout := ResolveRuntimeLayout(cfg.DataDir, runtimeRoot, cfg.TokenFile)

	if err := ctx.Err(); err != nil {
		return nil, err
	}

	seedBytes, err := sys.ReadFile(cfg.SeedConfigPath)
	if err != nil {
		return nil, fmt.Errorf("failed to read seed configuration %s: %w", cfg.SeedConfigPath, err)
	}
	enforceV8, err := shouldEnforceV8Bootstrap(resolveBootstrapManifestPath(cfg, layout), sys)
	if err != nil {
		return nil, err
	}
	var bootstrapIdentity string
	bootstrapState := v8BootstrapReady
	if enforceV8 {
		bootstrapIdentity = computeBootstrapIdentity(seedBytes)
		bootstrapState, err = checkV8Bootstrap(layout, seedBytes, bootstrapIdentity, cfg.SeedLineagePath, sys)
		if err != nil {
			return nil, err
		}
	}

	if err := checkPreparationState(layout, cfg.ExplicitRuntimeToken, cfg.ExpectedStorageID, sys); err != nil {
		return nil, err
	}

	if err := ctx.Err(); err != nil {
		return nil, err
	}

	if err := ensureDataDir(layout.DataDir, sys); err != nil {
		return nil, err
	}

	for _, trustedDir := range layout.TrustedRootOwnedDirs() {
		if err := ensureRootOwnedDirectory(trustedDir, sys); err != nil {
			return nil, err
		}
	}

	for _, gatewayDir := range layout.GatewayDirs() {
		if err := ensureRealDirectory(gatewayDir, sys); err != nil {
			return nil, err
		}
	}

	if err := setAndVerifyDirOwnershipAndMode(layout.RuntimeRoot, "runtime root", RootUID, RootGID, RuntimeRootMode, sys); err != nil {
		return nil, err
	}
	for _, slotRootDir := range []struct {
		path  string
		label string
		mode  fs.FileMode
	}{
		{layout.CPAMPRoot, "cpamp root", CPAMPRootMode},
		{layout.SlotsDir, "slots directory", SlotsDirMode},
	} {
		if err := setAndVerifyDirOwnershipAndMode(slotRootDir.path, slotRootDir.label, RootUID, RootGID, slotRootDir.mode, sys); err != nil {
			return nil, err
		}
	}

	if err := setAndVerifyDirOwnershipAndMode(layout.TokenDir, "token directory", RootUID, ManagerGID, TokenDirMode, sys); err != nil {
		return nil, err
	}

	for _, supDir := range layout.SupervisorDirs() {
		if err := setAndVerifyDirOwnershipAndMode(supDir, "supervisor directory", RootUID, cpaGID, SupervisorDirMode, sys); err != nil {
			return nil, err
		}
	}
	runtimeToken, err := prepareRuntimeToken(layout.TokenFile, cfg.ExplicitRuntimeToken, sys)
	if err != nil {
		return nil, err
	}
	launcherToken, err := prepareLauncherToken(layout.LauncherTokenFile, ManagerUID, ManagerGID, sys)
	if err != nil {
		return nil, err
	}

	if err := ensureGatewayConfig(layout.GatewayConfigPath, seedBytes, cpaUID, cpaGID, sys); err != nil {
		return nil, err
	}

	if bootstrapState == v8BootstrapInitialize {
		if err := setAndVerifyDirOwnershipAndMode(layout.GatewayDir, "gateway directory", cpaUID, cpaGID, GatewayDirMode, sys); err != nil {
			return nil, err
		}
		if err := initV8Bootstrap(layout, bootstrapIdentity, sys); err != nil {
			return nil, err
		}
	}
	if err := repairGatewayTree(ctx, layout, cpaUID, cpaGID, sys); err != nil {
		return nil, err
	}
	if layout.RuntimeRoot != DedicatedRuntimeMountPoint {
		if err := ensureRuntimeCompatSymlink(layout.RuntimeRoot, sys); err != nil {
			return nil, err
		}
	}

	return &PreparedRuntime{
		Layout:                  layout,
		DataDir:                 layout.DataDir,
		RuntimeRoot:             layout.RuntimeRoot,
		BootstrapMarkerPath:     layout.BootstrapMarkerPath,
		BootstrapIdentity:       bootstrapIdentity,
		SupervisorDir:           layout.SupervisorDir,
		ArtifactRoot:            layout.ArtifactRoot,
		ArtifactCPARoot:         layout.ArtifactCPARoot,
		JournalPath:             layout.JournalPath,
		GatewayDir:              layout.GatewayDir,
		GatewayAuthDir:          layout.GatewayAuthDir,
		GatewayLogsDir:          layout.GatewayLogsDir,
		GatewayPluginsDir:       layout.GatewayPluginsDir,
		GatewayConfigPath:       layout.GatewayConfigPath,
		TokenDir:                layout.TokenDir,
		TokenFile:               layout.TokenFile,
		RuntimeToken:            runtimeToken,
		LauncherTokenFile:       layout.LauncherTokenFile,
		LauncherToken:           launcherToken,
		CPAUID:                  cpaUID,
		CPAGID:                  cpaGID,
		ManagerUID:              ManagerUID,
		ManagerGID:              ManagerGID,
		IngressUID:              IngressUID,
		IngressGID:              IngressGID,
		RuntimeAddr:             cfg.RuntimeAddr,
		RuntimeIdentity:         cfg.RuntimeIdentity,
		CPAExecutablePath:       cfg.CPAExecutablePath,
		CPAArtifactManifestPath: cfg.CPAArtifactManifestPath,
		RuntimeCPAAddr:          cfg.RuntimeCPAAddr,
		LauncherControlAddr:     cfg.LauncherControlAddr,
		BaseVersion:             cfg.BaseVersion,
		BaseInstallRoot:         cfg.BaseInstallRoot,
		RunningSlot:             cfg.RunningSlot,
		ExpectedStorageID:       cfg.ExpectedStorageID,
		TrialHold:               cfg.TrialHold,
	}, nil
}

func applyPrepareDefaults(cfg PrepareConfig) PrepareConfig {
	if cfg.DataDir == "" {
		cfg.DataDir = DefaultDataDir
	}
	if cfg.MountInfoPath == "" {
		cfg.MountInfoPath = DefaultMountInfoPath
	}
	if cfg.ProcPath == "" {
		cfg.ProcPath = DefaultProcPath
	}
	if cfg.QuiesceTimeout <= 0 {
		cfg.QuiesceTimeout = CPAQuiescenceTimeout
	}
	if cfg.TokenFile == "" {
		cfg.TokenFile = filepath.Join(cfg.DataDir, "runtime-secret", "token")
	}
	cfg.SeedLineagePath = ResolveSeedLineagePath(cfg.SeedConfigPath, cfg.SeedLineagePath)
	if strings.TrimSpace(cfg.SeedConfigPath) == "" {
		cfg.SeedConfigPath = DefaultSeedConfigPath
	}
	if cfg.PasswdPath == "" {
		cfg.PasswdPath = DefaultPasswdPath
	}
	if cfg.GroupPath == "" {
		cfg.GroupPath = DefaultGroupPath
	}
	if cfg.CPAUIDEnv == "" {
		cfg.CPAUIDEnv = strconv.Itoa(CPAUID)
	}
	if cfg.CPAGIDEnv == "" {
		cfg.CPAGIDEnv = strconv.Itoa(CPAGID)
	}
	if cfg.RuntimeAddr == "" {
		cfg.RuntimeAddr = DefaultRuntimeAddr
	}
	if cfg.RuntimeIdentity == "" {
		cfg.RuntimeIdentity = DefaultRuntimeIdentity
	}
	if cfg.CPAExecutablePath == "" {
		cfg.CPAExecutablePath = DefaultCPAExecutablePath
	}
	if strings.TrimSpace(cfg.CPAArtifactManifestPath) == "" {
		cfg.CPAArtifactManifestPath = DefaultCPAArtifactManifestPath
	}
	if strings.TrimSpace(cfg.BaseInstallRoot) == "" {
		cfg.BaseInstallRoot = "/"
	}
	if cfg.RuntimeCPAAddr == "" {
		cfg.RuntimeCPAAddr = DefaultRuntimeCPAAddr
	}
	if cfg.LauncherControlAddr == "" {
		cfg.LauncherControlAddr = DefaultLauncherControlAddr
	}
	return cfg
}

func validateCPAIdentity(cfg PrepareConfig, sys System) (int, int, error) {
	if !isDecimalDigits(cfg.CPAUIDEnv) || !isDecimalDigits(cfg.CPAGIDEnv) {
		return 0, 0, errors.New("Runtime CPA UID/GID must be positive decimal integers")
	}
	uid, errUID := strconv.Atoi(cfg.CPAUIDEnv)
	gid, errGID := strconv.Atoi(cfg.CPAGIDEnv)
	if errUID != nil || errGID != nil || uid <= 0 || gid <= 0 {
		return 0, 0, errors.New("Runtime CPA UID/GID must be positive decimal integers")
	}
	if uid != CPAUID || gid != CPAGID {
		return 0, 0, errors.New("Runtime CPA UID/GID does not match the image-owned cpamp-cpa identity")
	}

	passwdBytes, err := sys.ReadFile(cfg.PasswdPath)
	if err != nil {
		return 0, 0, fmt.Errorf("Runtime CPA UID/GID does not match the image-owned cpamp-cpa identity: %w", err)
	}
	passwdUID, passwdGID, ok := lookupPasswdAccount(passwdBytes, CPAUserName)
	if !ok || passwdUID != uid || passwdGID != gid {
		return 0, 0, errors.New("Runtime CPA UID/GID does not match the image-owned cpamp-cpa identity")
	}

	groupBytes, err := sys.ReadFile(cfg.GroupPath)
	if err != nil {
		return 0, 0, fmt.Errorf("Runtime CPA UID/GID does not match the image-owned cpamp-cpa identity: %w", err)
	}
	groupGID, ok := lookupGroupAccount(groupBytes, CPAUserName)
	if !ok || groupGID != gid {
		return 0, 0, errors.New("Runtime CPA UID/GID does not match the image-owned cpamp-cpa identity")
	}

	return uid, gid, nil
}

// validateCanonicalServiceAddr enforces that embedded internal service
// addresses match their fixed canonical loopback host:port values so the
// listener and internal routing topology cannot diverge.
func validateCanonicalServiceAddr(name, addr, canonical string) error {
	if addr != canonical {
		return fmt.Errorf("%s must be the canonical loopback address %s, got %q", name, canonical, addr)
	}
	return nil
}

func isDecimalDigits(s string) bool {
	if s == "" {
		return false
	}
	for i := range len(s) {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	return true
}

func lookupPasswdAccount(content []byte, username string) (int, int, bool) {
	for _, rawLine := range strings.Split(string(content), "\n") {
		line := strings.TrimSpace(rawLine)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		fields := strings.Split(line, ":")
		if len(fields) < 4 || fields[0] != username {
			continue
		}
		uid, errUID := strconv.Atoi(fields[2])
		gid, errGID := strconv.Atoi(fields[3])
		if errUID != nil || errGID != nil {
			return 0, 0, false
		}
		return uid, gid, true
	}
	return 0, 0, false
}

func lookupGroupAccount(content []byte, groupname string) (int, bool) {
	for _, rawLine := range strings.Split(string(content), "\n") {
		line := strings.TrimSpace(rawLine)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		fields := strings.Split(line, ":")
		if len(fields) < 3 || fields[0] != groupname {
			continue
		}
		gid, err := strconv.Atoi(fields[2])
		if err != nil {
			return 0, false
		}
		return gid, true
	}
	return 0, false
}

func ensureDataDir(dataDir string, sys System) error {
	exists, err := checkDataDirectory(dataDir, sys)
	if err != nil {
		return err
	}
	if !exists {
		if mkErr := sys.Mkdir(dataDir, DataDirMode); mkErr != nil {
			return fmt.Errorf("failed to create data directory %s: %w", dataDir, mkErr)
		}
		if _, err := checkDataDirectory(dataDir, sys); err != nil {
			return err
		}
	}
	return setAndVerifyDirOwnershipAndMode(dataDir, "data directory", RootUID, ManagerGID, DataDirMode, sys)
}

func computeBootstrapIdentity(seedBytes []byte) string {
	digest := sha256.Sum256(seedBytes)
	return BootstrapIdentityPrefix + hex.EncodeToString(digest[:])
}

type artifactManifest struct {
	SchemaVersion       int         `json:"schemaVersion"`
	Engine              string      `json:"engine"`
	Version             string      `json:"version"`
	ArtifactID          artifact.ID `json:"artifactId"`
	SourceArchiveDigest string      `json:"sourceArchiveDigest,omitempty"`
}

func shouldEnforceV8Bootstrap(manifestPath string, sys System) (bool, error) {
	if strings.TrimSpace(manifestPath) == "" {
		return false, fmt.Errorf("%w: manifest path is empty", artifact.ErrManifestUnavailable)
	}
	manifestBytes, err := sys.ReadFile(manifestPath)
	if err != nil {
		return false, fmt.Errorf("failed to read CPA artifact manifest %s: %w", manifestPath, err)
	}
	var m artifactManifest
	dec := json.NewDecoder(bytes.NewReader(manifestBytes))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&m); err != nil {
		return false, fmt.Errorf("failed to parse CPA artifact manifest %s: %w", manifestPath, err)
	}
	var trailing any
	if err := dec.Decode(&trailing); !errors.Is(err, io.EOF) {
		return false, fmt.Errorf("failed to parse CPA artifact manifest %s: %w: manifest must contain one JSON value", manifestPath, artifact.ErrManifestInvalid)
	}
	obs := artifact.Observation{
		Engine:     m.Engine,
		ArtifactID: m.ArtifactID,
		Version:    m.Version,
	}
	if m.SchemaVersion != artifact.ManifestSchemaVersion || m.Version == "" || obs.Validate() != nil {
		return false, fmt.Errorf("invalid CPA artifact manifest %s: %w", manifestPath, artifact.ErrManifestInvalid)
	}
	major, ok := parseCanonicalSemverMajor(m.Version)
	if !ok {
		return false, fmt.Errorf("invalid CPA artifact manifest %s version %q: %w", manifestPath, m.Version, artifact.ErrManifestInvalid)
	}
	return major == 8, nil
}

func parseCanonicalSemverMajor(version string) (int, bool) {
	parts := strings.Split(version, ".")
	if len(parts) != 3 {
		return 0, false
	}
	for _, part := range parts {
		if !isDecimalDigits(part) {
			return 0, false
		}
	}
	major, err := strconv.Atoi(parts[0])
	if err != nil || major <= 0 {
		return 0, false
	}
	return major, true
}

func v8Refuse(reason string) error {
	return fmt.Errorf(
		"Default CPA v8 refuses existing or unknown Runtime data: %s; preserve the volume and use its original image. No automatic migration or rollback.",
		reason,
	)
}

// v8BootstrapState reports whether the volume already carries a trusted v8
// bootstrap identity or must be initialized.
type v8BootstrapState int

const (
	v8BootstrapReady v8BootstrapState = iota
	v8BootstrapInitialize
)

const (
	maxSeedLineageBytes     = 64 << 10
	maxBootstrapConfigBytes = 64 << 10
)

func isPathWithin(targetPath, rootPath string) bool {
	cleanTarget := filepath.Clean(strings.TrimSpace(targetPath))
	cleanRoot := filepath.Clean(strings.TrimSpace(rootPath))
	if cleanTarget == "" || cleanRoot == "" || cleanRoot == "." {
		return false
	}
	if cleanTarget == cleanRoot {
		return true
	}
	if cleanRoot == string(filepath.Separator) {
		return strings.HasPrefix(cleanTarget, string(filepath.Separator))
	}
	return strings.HasPrefix(cleanTarget, cleanRoot+string(filepath.Separator))
}

func resolveBootstrapManifestPath(cfg PrepareConfig, layout RuntimeLayout) string {
	manifestPath := strings.TrimSpace(cfg.CPAArtifactManifestPath)
	if manifestPath == "" || cfg.manifestFromEnv {
		return DefaultCPAArtifactManifestPath
	}
	if cfg.trustedSlotRoot != "" && isPathWithin(manifestPath, cfg.trustedSlotRoot) {
		return manifestPath
	}
	if isPathWithin(manifestPath, layout.DataDir) ||
		isPathWithin(manifestPath, layout.RuntimeRoot) ||
		isPathWithin(manifestPath, DedicatedRuntimeMountPoint) ||
		isPathWithin(manifestPath, layout.TokenDir) {
		return DefaultCPAArtifactManifestPath
	}
	return manifestPath
}

func readTrustedSeedLineage(seedLineagePath string, sys System) ([]byte, bool, error) {
	if _, isOSSys := sys.(osSystem); isOSSys {
		fd, err := unix.Openat(unix.AT_FDCWD, seedLineagePath, unix.O_RDONLY|unix.O_NOFOLLOW|unix.O_NONBLOCK|unix.O_CLOEXEC, 0)
		if err != nil {
			if errors.Is(err, fs.ErrNotExist) || errors.Is(err, unix.ENOENT) {
				return nil, false, nil
			}
			return nil, false, v8Refuse("invalid or untrusted seed lineage")
		}
		var st unix.Stat_t
		if err := unix.Fstat(fd, &st); err != nil {
			_ = unix.Close(fd)
			return nil, false, v8Refuse("invalid or untrusted seed lineage")
		}
		if (st.Mode&unix.S_IFMT) != unix.S_IFREG ||
			(st.Mode&(unix.S_ISUID|unix.S_ISGID|unix.S_ISVTX)) != 0 ||
			int(st.Uid) != RootUID || int(st.Gid) != RootGID ||
			(st.Mode&0o022) != 0 || st.Size <= 0 || st.Size > maxSeedLineageBytes {
			_ = unix.Close(fd)
			return nil, false, v8Refuse("invalid or untrusted seed lineage")
		}
		f := os.NewFile(uintptr(fd), seedLineagePath)
		if f == nil {
			_ = unix.Close(fd)
			return nil, false, v8Refuse("invalid or untrusted seed lineage")
		}
		data, readErr := io.ReadAll(io.LimitReader(f, maxSeedLineageBytes+1))
		closeErr := f.Close()
		if readErr != nil || closeErr != nil || len(data) == 0 || len(data) > maxSeedLineageBytes {
			return nil, false, v8Refuse("invalid or untrusted seed lineage")
		}
		return data, true, nil
	}

	info, err := sys.Lstat(seedLineagePath)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return nil, false, nil
		}
		return nil, false, v8Refuse("invalid or untrusted seed lineage")
	}
	if info.Mode&fs.ModeSymlink != 0 || info.Mode.Type() != 0 || !info.Mode.IsRegular() ||
		info.Mode&(fs.ModeSetuid|fs.ModeSetgid|fs.ModeSticky) != 0 ||
		info.UnixPerm()&0o7022 != 0 ||
		info.UID != RootUID || info.GID != RootGID ||
		info.Size <= 0 || info.Size > maxSeedLineageBytes {
		return nil, false, v8Refuse("invalid or untrusted seed lineage")
	}
	data, err := sys.ReadFile(seedLineagePath)
	if err != nil || len(data) == 0 || len(data) > maxSeedLineageBytes {
		return nil, false, v8Refuse("invalid or untrusted seed lineage")
	}
	return data, true, nil
}

// acceptsHistoricalBootstrap reads the append-only list shipped with the launcher,
// failing closed when the lineage file is untrusted or malformed.
func acceptsHistoricalBootstrap(identity, seedLineagePath string, sys System) (bool, error) {
	if strings.TrimSpace(seedLineagePath) == "" {
		seedLineagePath = DefaultSeedLineagePath
	}
	data, exists, err := readTrustedSeedLineage(seedLineagePath, sys)
	if err != nil || !exists {
		return false, err
	}
	var lineage struct {
		SchemaVersion               int      `json:"schemaVersion"`
		AcceptedBootstrapIdentities []string `json:"acceptedBootstrapIdentities"`
	}
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&lineage) != nil || lineage.SchemaVersion != 1 ||
		lineage.AcceptedBootstrapIdentities == nil ||
		!errors.Is(decoder.Decode(new(any)), io.EOF) {
		return false, v8Refuse("invalid or untrusted seed lineage")
	}
	for _, entry := range lineage.AcceptedBootstrapIdentities {
		digest, ok := strings.CutPrefix(entry, BootstrapIdentityPrefix)
		if !ok || !artifact.ID("sha256:"+digest).IsValid() {
			return false, v8Refuse("invalid or untrusted seed lineage")
		}
	}
	return slices.Contains(lineage.AcceptedBootstrapIdentities, identity), nil
}

// checkV8Bootstrap performs every v8 refusal check without mutating the volume,
// so an untrusted volume is refused before any chown or write happens.
func checkV8Bootstrap(layout RuntimeLayout, seedBytes []byte, identity, seedLineagePath string, sys System) (v8BootstrapState, error) {
	rootStat, rootErr := sys.Lstat(layout.RuntimeRoot)
	rootExists := rootErr == nil
	if rootErr != nil && !errors.Is(rootErr, fs.ErrNotExist) {
		return v8BootstrapReady, fmt.Errorf("failed to stat runtime root %s: %w", layout.RuntimeRoot, rootErr)
	}
	if rootExists {
		if rootStat.Mode&fs.ModeSymlink != 0 || !rootStat.Mode.IsDir() {
			return v8BootstrapReady, v8Refuse("invalid Runtime root")
		}
		if rootStat.UID != RootUID {
			return v8BootstrapReady, v8Refuse("untrusted Runtime root owner")
		}
	}

	markerStat, markerErr := sys.Lstat(layout.BootstrapMarkerPath)
	markerExists := markerErr == nil
	if markerErr != nil && !errors.Is(markerErr, fs.ErrNotExist) {
		return v8BootstrapReady, fmt.Errorf("failed to stat bootstrap marker %s: %w", layout.BootstrapMarkerPath, markerErr)
	}

	if markerExists {
		if markerStat.Mode&fs.ModeSymlink != 0 || markerStat.Mode.Type() != 0 || !markerStat.Mode.IsRegular() {
			return v8BootstrapReady, v8Refuse("invalid bootstrap identity")
		}
		if markerStat.Mode&(fs.ModeSetuid|fs.ModeSetgid|fs.ModeSticky) != 0 ||
			markerStat.UID != RootUID || markerStat.GID != RootGID || markerStat.UnixPerm() != BootstrapFileMode {
			return v8BootstrapReady, v8Refuse("untrusted bootstrap identity")
		}
		markerBytes, err := sys.ReadFile(layout.BootstrapMarkerPath)
		if err != nil {
			return v8BootstrapReady, v8Refuse("invalid bootstrap identity")
		}
		markerContent := strings.TrimRight(string(markerBytes), "\n")
		if markerContent != identity {
			accepted, lineageErr := acceptsHistoricalBootstrap(markerContent, seedLineagePath, sys)
			if lineageErr != nil {
				return v8BootstrapReady, lineageErr
			}
			if !accepted {
				return v8BootstrapReady, v8Refuse("different bootstrap identity")
			}
		}

		gwStat, gwErr := sys.Lstat(layout.GatewayDir)
		if gwErr != nil || gwStat.Mode&fs.ModeSymlink != 0 || gwStat.Mode.Type() != fs.ModeDir || !gwStat.Mode.IsDir() {
			return v8BootstrapReady, v8Refuse("invalid Gateway directory")
		}
		if gwStat.Mode&(fs.ModeSetuid|fs.ModeSetgid|fs.ModeSticky) != 0 ||
			gwStat.UID != CPAUID || gwStat.GID != CPAGID || gwStat.UnixPerm() != GatewayDirMode {
			return v8BootstrapReady, v8Refuse("untrusted Gateway directory ownership or permissions")
		}

		cfgStat, cfgErr := sys.Lstat(layout.GatewayConfigPath)
		if cfgErr != nil || cfgStat.Mode&fs.ModeSymlink != 0 || cfgStat.Mode.Type() != 0 || !cfgStat.Mode.IsRegular() {
			return v8BootstrapReady, v8Refuse("missing or invalid bootstrap config")
		}
		if cfgStat.Mode&(fs.ModeSetuid|fs.ModeSetgid|fs.ModeSticky) != 0 ||
			cfgStat.UID != CPAUID || cfgStat.GID != CPAGID || cfgStat.UnixPerm() != GatewayConfigMode {
			return v8BootstrapReady, v8Refuse("untrusted bootstrap config ownership or permissions")
		}
		if cfgStat.Size <= 0 || cfgStat.Size > maxBootstrapConfigBytes {
			return v8BootstrapReady, v8Refuse("invalid bootstrap config size")
		}
		cfgBytes, err := sys.ReadFile(layout.GatewayConfigPath)
		if err != nil {
			return v8BootstrapReady, v8Refuse("modified or incompatible bootstrap config")
		}
		if computeBootstrapIdentity(cfgBytes) != markerContent &&
			!(markerContent == identity && matchesBootstrapSeedWithPersistedServerID(seedBytes, cfgBytes)) {
			return v8BootstrapReady, v8Refuse("modified or incompatible bootstrap config")
		}
		return v8BootstrapReady, nil
	}

	if rootExists {
		entries, err := sys.ReadDir(layout.RuntimeRoot)
		if err != nil {
			return v8BootstrapReady, fmt.Errorf("failed to read runtime root %s: %w", layout.RuntimeRoot, err)
		}
		if len(entries) > 0 {
			return v8BootstrapReady, v8Refuse("nonempty volume without v8 bootstrap identity")
		}
	}
	return v8BootstrapInitialize, nil
}

// matchesBootstrapSeedWithPersistedServerID reports whether cfgBytes is the
// byte-exact CPA v8.1+ startup rewrite of seedBytes that only adds a canonical
// nonzero lowercase hyphenated UUID at server.server-id (preserving the rest
// of the packaged bootstrap seed verbatim).
func matchesBootstrapSeedWithPersistedServerID(seedBytes, cfgBytes []byte) bool {
	cfgDoc, ok := decodeSingleYAMLDocument(cfgBytes)
	if !ok {
		return false
	}
	cfgServer, ok := lookupUniqueMappingChild(cfgDoc.Content[0], "server")
	if !ok || cfgServer.Kind != yaml.MappingNode {
		return false
	}
	serverIDNode, ok := lookupUniqueMappingChild(cfgServer, "server-id")
	if !ok || serverIDNode.Kind != yaml.ScalarNode || serverIDNode.Tag != "!!str" || serverIDNode.Anchor != "" {
		return false
	}
	serverID := serverIDNode.Value
	if !isCanonicalNonzeroLowercaseUUID(serverID) {
		return false
	}

	seedDoc, ok := decodeSingleYAMLDocument(seedBytes)
	if !ok {
		return false
	}
	seedServer, ok := lookupUniqueMappingChild(seedDoc.Content[0], "server")
	if !ok || seedServer.Kind != yaml.MappingNode {
		return false
	}
	if hasMappingKey(seedServer, "server-id") {
		return false
	}
	seedServer.Content = append(
		seedServer.Content,
		&yaml.Node{Kind: yaml.ScalarNode, Tag: "!!str", Value: "server-id"},
		&yaml.Node{Kind: yaml.ScalarNode, Tag: "!!str", Value: serverID},
	)
	var expected bytes.Buffer
	enc := yaml.NewEncoder(&expected)
	enc.SetIndent(2)
	if err := enc.Encode(seedDoc); err != nil {
		_ = enc.Close()
		return false
	}
	if err := enc.Close(); err != nil {
		return false
	}
	return bytes.Equal(cfgBytes, expected.Bytes())
}

func decodeSingleYAMLDocument(data []byte) (*yaml.Node, bool) {
	dec := yaml.NewDecoder(bytes.NewReader(data))
	var doc yaml.Node
	if err := dec.Decode(&doc); err != nil {
		return nil, false
	}
	var trailing yaml.Node
	if err := dec.Decode(&trailing); !errors.Is(err, io.EOF) {
		return nil, false
	}
	if doc.Kind != yaml.DocumentNode || len(doc.Content) != 1 || doc.Content[0].Kind != yaml.MappingNode {
		return nil, false
	}
	return &doc, true
}

func hasMappingKey(m *yaml.Node, key string) bool {
	if m == nil || m.Kind != yaml.MappingNode || len(m.Content)%2 != 0 {
		return false
	}
	for i := 0; i < len(m.Content); i += 2 {
		k := m.Content[i]
		if k.Kind == yaml.ScalarNode && k.Value == key {
			return true
		}
	}
	return false
}

func lookupUniqueMappingChild(m *yaml.Node, key string) (*yaml.Node, bool) {
	if m == nil || m.Kind != yaml.MappingNode || len(m.Content)%2 != 0 {
		return nil, false
	}
	var found *yaml.Node
	for i := 0; i < len(m.Content); i += 2 {
		k := m.Content[i]
		if k.Kind == yaml.ScalarNode && k.Tag == "!!str" && k.Anchor == "" && k.Value == key {
			if found != nil {
				return nil, false
			}
			found = m.Content[i+1]
		}
	}
	if found == nil {
		return nil, false
	}
	return found, true
}

func isCanonicalNonzeroLowercaseUUID(s string) bool {
	if len(s) != 36 {
		return false
	}
	nonZero := false
	for i := range len(s) {
		c := s[i]
		switch i {
		case 8, 13, 18, 23:
			if c != '-' {
				return false
			}
		default:
			if !((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f')) {
				return false
			}
			if c != '0' {
				nonZero = true
			}
		}
	}
	return nonZero
}

// initV8Bootstrap atomically installs the trusted bootstrap identity marker
// after the runtime root, gateway directory, and initial gateway config exist.
func newStagingFilePath(targetPath string, sys System) (string, error) {
	var suffix [8]byte
	if err := sys.ReadRandom(suffix[:]); err != nil {
		return "", fmt.Errorf("failed to generate staging suffix for %s: %w", targetPath, err)
	}
	return fmt.Sprintf("%s.tmp.%d.%s", targetPath, sys.Getpid(), hex.EncodeToString(suffix[:])), nil
}

func initV8Bootstrap(layout RuntimeLayout, identity string, sys System) error {
	tmpFile, err := newStagingFilePath(layout.BootstrapMarkerPath, sys)
	if err != nil {
		return err
	}
	if err := sys.WriteFile(tmpFile, []byte(identity+"\n"), BootstrapFileMode); err != nil {
		return fmt.Errorf("failed to write bootstrap marker %s: %w", layout.BootstrapMarkerPath, err)
	}
	if err := setAndVerifyFileOwnershipAndMode(tmpFile, "bootstrap marker", RootUID, RootGID, BootstrapFileMode, sys); err != nil {
		_ = sys.Remove(tmpFile)
		return err
	}
	if err := sys.Link(tmpFile, layout.BootstrapMarkerPath); err != nil {
		_ = sys.Remove(tmpFile)
		return fmt.Errorf("failed to install bootstrap marker %s: %w", layout.BootstrapMarkerPath, err)
	}
	_ = sys.Remove(tmpFile)
	return nil
}

func ensureRootOwnedDirectory(dir string, sys System) error {
	exists, err := checkRootOwnedDirectory(dir, sys)
	if err != nil {
		return err
	}
	if !exists {
		if mkErr := sys.Mkdir(dir, SupervisorDirMode); mkErr != nil {
			return fmt.Errorf("failed to create directory %s: %w", dir, mkErr)
		}
		return requireRootOwnedDirectory(dir, sys)
	}
	return nil
}

func ensureRealDirectory(dir string, sys System) error {
	exists, err := checkRealGatewayDirectory(dir, sys)
	if err != nil {
		return err
	}
	if !exists {
		if mkErr := sys.Mkdir(dir, GatewayDirMode); mkErr != nil {
			return fmt.Errorf("failed to create gateway directory %s: %w", dir, mkErr)
		}
		return requireRealGatewayDirectory(dir, sys)
	}
	return nil
}

func validateRuntimeToken(candidate string) error {
	for i := range len(candidate) {
		if candidate[i] < 0x21 || candidate[i] > 0x7e {
			return errors.New("Runtime transport secret must not contain whitespace")
		}
	}
	if len(candidate) < 32 {
		return errors.New("Runtime transport secret must contain at least 32 bytes")
	}
	return nil
}

func prepareRuntimeToken(tokenFile, explicitToken string, sys System) (string, error) {
	runtimeToken, err := checkRuntimeToken(tokenFile, explicitToken, sys)
	if err != nil {
		return "", err
	}
	if runtimeToken == "" {
		candidate := explicitToken
		if candidate == "" {
			var randomBytes [32]byte
			if randErr := sys.ReadRandom(randomBytes[:]); randErr != nil {
				return "", fmt.Errorf("failed to generate Runtime transport secret: %w", randErr)
			}
			candidate = hex.EncodeToString(randomBytes[:])
		}
		tmpFile, randErr := newStagingFilePath(tokenFile, sys)
		if randErr != nil {
			return "", fmt.Errorf("failed to stage Runtime transport secret: %w", randErr)
		}
		if writeErr := sys.WriteFile(tmpFile, []byte(candidate), TempSecretFileMode); writeErr != nil {
			return "", errors.New("failed to initialize Runtime transport secret")
		}
		if chmodErr := sys.Chmod(tmpFile, TempSecretFileMode); chmodErr != nil {
			_ = sys.Remove(tmpFile)
			return "", errors.New("failed to initialize Runtime transport secret")
		}
		linkErr := sys.Link(tmpFile, tokenFile)
		_ = sys.Remove(tmpFile)
		if linkErr != nil {
			checkStat, checkErr := sys.Lstat(tokenFile)
			if checkErr != nil || checkStat.Mode&fs.ModeSymlink != 0 || !checkStat.Mode.IsRegular() {
				return "", errors.New("failed to initialize Runtime transport secret")
			}
		}
	}

	runtimeToken, err = checkRuntimeToken(tokenFile, explicitToken, sys)
	if err != nil {
		return "", err
	}
	if runtimeToken == "" {
		return "", errors.New("failed to initialize Runtime transport secret")
	}
	if err := setAndVerifyFileOwnershipAndMode(tokenFile, "token file", RootUID, ManagerGID, TokenFileMode, sys); err != nil {
		return "", err
	}
	return runtimeToken, nil
}

func prepareLauncherToken(tokenFile string, managerUID, managerGID int, sys System) (string, error) {
	launcherToken, err := checkLauncherToken(tokenFile, sys)
	if err != nil {
		return "", err
	}
	if launcherToken == "" {
		var randomBytes [32]byte
		if randErr := sys.ReadRandom(randomBytes[:]); randErr != nil {
			return "", fmt.Errorf("failed to generate Launcher control secret: %w", randErr)
		}
		candidate := hex.EncodeToString(randomBytes[:])
		tmpFile, randErr := newStagingFilePath(tokenFile, sys)
		if randErr != nil {
			return "", fmt.Errorf("failed to stage Launcher control secret: %w", randErr)
		}
		if writeErr := sys.WriteFile(tmpFile, []byte(candidate), TempSecretFileMode); writeErr != nil {
			return "", errors.New("failed to initialize Launcher control secret")
		}
		if chmodErr := sys.Chmod(tmpFile, TempSecretFileMode); chmodErr != nil {
			_ = sys.Remove(tmpFile)
			return "", errors.New("failed to initialize Launcher control secret")
		}
		linkErr := sys.Link(tmpFile, tokenFile)
		_ = sys.Remove(tmpFile)
		if linkErr != nil {
			checkStat, checkErr := sys.Lstat(tokenFile)
			if checkErr != nil || checkStat.Mode&fs.ModeSymlink != 0 || !checkStat.Mode.IsRegular() {
				return "", errors.New("failed to initialize Launcher control secret")
			}
		}
	}

	launcherToken, err = checkLauncherToken(tokenFile, sys)
	if err != nil {
		return "", err
	}
	if launcherToken == "" {
		return "", errors.New("failed to initialize Launcher control secret")
	}

	targetGID := managerGID
	targetMode := LauncherTokenFileModeDocker
	if managerUID == RootUID {
		targetGID = RootGID
		targetMode = LauncherTokenFileModeNative
	}
	if err := setAndVerifyFileOwnershipAndMode(tokenFile, "launcher token file", RootUID, targetGID, targetMode, sys); err != nil {
		return "", err
	}
	return launcherToken, nil
}

func ensureGatewayConfig(configPath string, seedBytes []byte, uid, gid int, sys System) error {
	exists, err := checkGatewayConfigFile(configPath, sys)
	if err != nil {
		return err
	}
	if exists {
		return nil
	}

	tmpFile, randErr := newStagingFilePath(configPath, sys)
	if randErr != nil {
		return fmt.Errorf("failed to stage Gateway configuration: %w", randErr)
	}
	if writeErr := sys.WriteFile(tmpFile, seedBytes, GatewayConfigMode); writeErr != nil {
		return errors.New("failed to initialize Gateway configuration")
	}
	// Publish the config with its final owner before installing the marker.
	// The marker and config must both survive cancellation during the walk.
	if err := setAndVerifyFileOwnershipAndMode(tmpFile, "Gateway configuration", uid, gid, GatewayConfigMode, sys); err != nil {
		_ = sys.Remove(tmpFile)
		return err
	}
	linkErr := sys.Link(tmpFile, configPath)
	_ = sys.Remove(tmpFile)
	if linkErr != nil {
		if ok, checkErr := checkGatewayConfigFile(configPath, sys); checkErr != nil || !ok {
			return errors.New("failed to initialize Gateway configuration")
		}
	}
	return nil
}

func repairGatewayTree(ctx context.Context, layout RuntimeLayout, cpaUID, cpaGID int, sys System) error {
	if _, isOSSys := sys.(osSystem); isOSSys {
		return repairGatewayTreeNoFollowFD(ctx, layout, cpaUID, cpaGID)
	}
	if err := lchownGatewayTreeNoFollow(ctx, layout.GatewayDir, layout.GatewayDir, cpaUID, cpaGID, sys); err != nil {
		return err
	}
	for _, gatewayDir := range layout.GatewayDirs() {
		if err := requireRealGatewayDirectory(gatewayDir, sys); err != nil {
			return err
		}
		if err := setAndVerifyDirOwnershipAndMode(gatewayDir, "gateway directory", cpaUID, cpaGID, GatewayDirMode, sys); err != nil {
			return err
		}
	}
	return nil
}

const maxGatewayWalkDepth = 16

func repairGatewayTreeNoFollowFD(ctx context.Context, layout RuntimeLayout, cpaUID, cpaGID int) error {
	return repairGatewayTreeNoFollowFDWithChown(ctx, layout, cpaUID, cpaGID, fchownGatewayEntryFD)
}

func repairGatewayTreeNoFollowFDWithChown(
	ctx context.Context,
	layout RuntimeLayout,
	cpaUID, cpaGID int,
	chownFD func(fd int, uid, gid int) error,
) error {
	rootFD, rootDev, err := openRealDirFDWithDev(unix.AT_FDCWD, layout.GatewayDir, layout.GatewayDir)
	if err != nil {
		return err
	}
	defer unix.Close(rootFD)

	for _, fullSubPath := range layout.GatewayDirs() {
		if fullSubPath == layout.GatewayDir {
			continue
		}
		subName := filepath.Base(fullSubPath)
		subFD, subDev, openErr := openRealDirFDWithDev(rootFD, subName, fullSubPath)
		if openErr != nil {
			return openErr
		}
		_ = unix.Close(subFD)
		if subDev != rootDev {
			return fmt.Errorf("Gateway state path crosses filesystem boundary: %s", fullSubPath)
		}
	}

	if err := walkGatewayDirFD(ctx, rootFD, layout.GatewayDir, rootDev, 0, cpaUID, cpaGID, chownFD); err != nil {
		return err
	}
	wantGatewayPerm := uint32(NormalizeUnixPerm(GatewayDirMode))
	if err := unix.Fchmod(rootFD, wantGatewayPerm); err != nil {
		return diagnoseStorageMutationError(layout.GatewayDir, "gateway directory", "chmod", cpaUID, cpaGID, GatewayDirMode, err, DefaultSystem())
	}
	var rootVerifySt unix.Stat_t
	if err := unix.Fstat(rootFD, &rootVerifySt); err != nil {
		return fmt.Errorf("failed to stat gateway directory %s after permission update: %w", layout.GatewayDir, err)
	}
	rootGot := fileStatFromUnix(rootVerifySt)
	if rootGot.UID != cpaUID || rootGot.GID != cpaGID || rootGot.UnixPerm() != fs.FileMode(wantGatewayPerm) {
		return diagnoseReadBackMismatch(layout.GatewayDir, "gateway directory", cpaUID, cpaGID, GatewayDirMode, rootGot, DefaultSystem())
	}
	for _, fullSubPath := range layout.GatewayDirs() {
		if fullSubPath == layout.GatewayDir {
			continue
		}
		subName := filepath.Base(fullSubPath)
		subFD, subDev, openErr := openRealDirFDWithDev(rootFD, subName, fullSubPath)
		if openErr != nil {
			return openErr
		}
		if subDev != rootDev {
			_ = unix.Close(subFD)
			return fmt.Errorf("Gateway state path crosses filesystem boundary: %s", fullSubPath)
		}
		chownErr := chownFD(subFD, cpaUID, cpaGID)
		if chownErr != nil {
			_ = unix.Close(subFD)
			return diagnoseStorageMutationError(fullSubPath, "gateway directory", "chown", cpaUID, cpaGID, GatewayDirMode, chownErr, DefaultSystem())
		}
		chmodErr := unix.Fchmod(subFD, wantGatewayPerm)
		if chmodErr != nil {
			_ = unix.Close(subFD)
			return diagnoseStorageMutationError(fullSubPath, "gateway directory", "chmod", cpaUID, cpaGID, GatewayDirMode, chmodErr, DefaultSystem())
		}
		var subVerifySt unix.Stat_t
		fstatErr := unix.Fstat(subFD, &subVerifySt)
		_ = unix.Close(subFD)
		if fstatErr != nil {
			return fmt.Errorf("failed to stat gateway directory %s after permission update: %w", fullSubPath, fstatErr)
		}
		subGot := fileStatFromUnix(subVerifySt)
		if subGot.UID != cpaUID || subGot.GID != cpaGID || subGot.UnixPerm() != fs.FileMode(wantGatewayPerm) {
			return diagnoseReadBackMismatch(fullSubPath, "gateway directory", cpaUID, cpaGID, GatewayDirMode, subGot, DefaultSystem())
		}
	}
	return nil
}

func openRealDirFD(parentFD int, name, displayPath string) (int, error) {
	fd, _, err := openRealDirFDWithDev(parentFD, name, displayPath)
	return fd, err
}

func openRealDirFDWithDev(parentFD int, name, displayPath string) (int, uint64, error) {
	fd, err := unix.Openat(parentFD, name, unix.O_RDONLY|unix.O_DIRECTORY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
	if err != nil {
		return -1, 0, fmt.Errorf("Gateway state path is not a real directory: %s: %w", displayPath, err)
	}
	var st unix.Stat_t
	if err := unix.Fstat(fd, &st); err != nil || (st.Mode&unix.S_IFMT) != unix.S_IFDIR {
		_ = unix.Close(fd)
		return -1, 0, fmt.Errorf("Gateway state path is not a real directory: %s", displayPath)
	}
	return fd, uint64(st.Dev), nil
}

func readDirFromFD(dirFD int, displayPath string) ([]fs.DirEntry, error) {
	dupFD, err := unix.Dup(dirFD)
	if err != nil {
		return nil, fmt.Errorf("failed to dup directory fd for %s: %w", displayPath, err)
	}
	unix.CloseOnExec(dupFD)
	f := os.NewFile(uintptr(dupFD), displayPath)
	if f == nil {
		_ = unix.Close(dupFD)
		return nil, fmt.Errorf("failed to wrap directory fd for %s", displayPath)
	}
	entries, readErr := f.ReadDir(-1)
	_ = f.Close()
	if readErr != nil {
		return nil, fmt.Errorf("failed to read directory %s: %w", displayPath, readErr)
	}
	slices.SortFunc(entries, func(a, b fs.DirEntry) int {
		return strings.Compare(a.Name(), b.Name())
	})
	return entries, nil
}

func readDirNoFollow(path string) ([]fs.DirEntry, error) {
	fd, err := openRealDirFD(unix.AT_FDCWD, path, path)
	if err != nil {
		return nil, err
	}
	defer unix.Close(fd)
	return readDirFromFD(fd, path)
}

func walkGatewayDirFD(
	ctx context.Context,
	dirFD int,
	dirPath string,
	expectedDev uint64,
	depth int,
	uid, gid int,
	chownFD func(fd int, uid, gid int) error,
) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if depth > maxGatewayWalkDepth {
		return fmt.Errorf("Gateway state path exceeds maximum depth %d: %s", maxGatewayWalkDepth, dirPath)
	}
	var dirSt unix.Stat_t
	if err := unix.Fstat(dirFD, &dirSt); err != nil {
		return fmt.Errorf("failed to fstat %s: %w", dirPath, err)
	}
	if (dirSt.Mode & unix.S_IFMT) != unix.S_IFDIR {
		return fmt.Errorf("Gateway state path is not a real directory: %s", dirPath)
	}
	if uint64(dirSt.Dev) != expectedDev {
		return fmt.Errorf("Gateway state path crosses filesystem boundary: %s", dirPath)
	}
	if depth == 0 {
		if err := chownFD(dirFD, uid, gid); err != nil {
			return fmt.Errorf("failed to fchown %s: %w", dirPath, err)
		}
		var verifyRootSt unix.Stat_t
		if statErr := unix.Fstat(dirFD, &verifyRootSt); statErr != nil {
			return fmt.Errorf("failed to stat %s after fchown: %w", dirPath, statErr)
		}
		if int(verifyRootSt.Uid) != uid || int(verifyRootSt.Gid) != gid {
			return fmt.Errorf(
				"filesystem did not persist ownership on %s: got uid:gid=%d:%d, want uid:gid=%d:%d",
				dirPath,
				verifyRootSt.Uid,
				verifyRootSt.Gid,
				uid,
				gid,
			)
		}
	}
	entries, err := readDirFromFD(dirFD, dirPath)
	if err != nil {
		return err
	}
	for _, entry := range entries {
		if err := ctx.Err(); err != nil {
			return err
		}
		if err := visitGatewayChildFD(ctx, dirFD, dirPath, entry.Name(), expectedDev, depth+1, uid, gid, chownFD); err != nil {
			return err
		}
	}
	return nil
}

func visitGatewayChildFD(
	ctx context.Context,
	dirFD int,
	dirPath, name string,
	expectedDev uint64,
	childDepth int,
	uid, gid int,
	chownFD func(fd int, uid, gid int) error,
) error {
	childPath := filepath.Join(dirPath, name)
	if childDepth > maxGatewayWalkDepth {
		return fmt.Errorf("Gateway state path exceeds maximum depth %d: %s", maxGatewayWalkDepth, childPath)
	}
	entryFD, st, openErr := openGatewayEntryNoFollow(dirFD, name, childPath)
	if openErr != nil {
		return openErr
	}
	if uint64(st.Dev) != expectedDev {
		_ = unix.Close(entryFD)
		return fmt.Errorf("Gateway state path crosses filesystem boundary: %s", childPath)
	}
	switch st.Mode & unix.S_IFMT {
	case unix.S_IFDIR:
		if err := chownFD(entryFD, uid, gid); err != nil {
			_ = unix.Close(entryFD)
			return fmt.Errorf("failed to fchown %s: %w", childPath, err)
		}
		childDirFD, dirOpenErr := openGatewayDirFromEntryFD(entryFD, childPath)
		_ = unix.Close(entryFD)
		if dirOpenErr != nil {
			return dirOpenErr
		}
		var childDirSt unix.Stat_t
		if statErr := unix.Fstat(childDirFD, &childDirSt); statErr != nil ||
			(childDirSt.Mode&unix.S_IFMT) != unix.S_IFDIR ||
			uint64(childDirSt.Dev) != expectedDev ||
			childDirSt.Ino != st.Ino {
			_ = unix.Close(childDirFD)
			return fmt.Errorf("Gateway state path is not a real directory: %s", childPath)
		}
		if int(childDirSt.Uid) != uid || int(childDirSt.Gid) != gid {
			_ = unix.Close(childDirFD)
			return fmt.Errorf(
				"filesystem did not persist ownership on %s: got uid:gid=%d:%d, want uid:gid=%d:%d",
				childPath,
				childDirSt.Uid,
				childDirSt.Gid,
				uid,
				gid,
			)
		}
		walkErr := walkGatewayDirFD(ctx, childDirFD, childPath, expectedDev, childDepth, uid, gid, chownFD)
		_ = unix.Close(childDirFD)
		return walkErr
	case unix.S_IFREG:
		if uint64(st.Nlink) > 1 {
			_ = unix.Close(entryFD)
			return fmt.Errorf("Gateway state regular file has multiple hard links: %s", childPath)
		}
		chownErr := chownFD(entryFD, uid, gid)
		if chownErr != nil {
			_ = unix.Close(entryFD)
			return fmt.Errorf("failed to fchown %s: %w", childPath, chownErr)
		}
		var verifyFileSt unix.Stat_t
		statErr := unix.Fstat(entryFD, &verifyFileSt)
		_ = unix.Close(entryFD)
		if statErr != nil {
			return fmt.Errorf("failed to stat %s after fchown: %w", childPath, statErr)
		}
		if int(verifyFileSt.Uid) != uid || int(verifyFileSt.Gid) != gid {
			return fmt.Errorf(
				"filesystem did not persist ownership on %s: got uid:gid=%d:%d, want uid:gid=%d:%d",
				childPath,
				verifyFileSt.Uid,
				verifyFileSt.Gid,
				uid,
				gid,
			)
		}
		return nil
	default:
		_ = unix.Close(entryFD)
		return fmt.Errorf("Gateway state path has unsupported file type: %s", childPath)
	}
}

func requireGatewayAncestorsRealDirs(rootDir, targetPath string, sys System) error {
	cleanRoot := filepath.Clean(rootDir)
	cleanTarget := filepath.Clean(targetPath)
	if cleanTarget == cleanRoot {
		return requireRealGatewayDirectory(cleanRoot, sys)
	}
	rel, err := filepath.Rel(cleanRoot, filepath.Dir(cleanTarget))
	if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return fmt.Errorf("Gateway state path is outside root %s: %s", cleanRoot, cleanTarget)
	}
	cur := cleanRoot
	if err := requireRealGatewayDirectory(cur, sys); err != nil {
		return err
	}
	if rel == "." {
		return nil
	}
	for _, part := range strings.Split(rel, string(filepath.Separator)) {
		cur = filepath.Join(cur, part)
		if err := requireRealGatewayDirectory(cur, sys); err != nil {
			return err
		}
	}
	return nil
}

func lchownGatewayTreeNoFollow(ctx context.Context, rootDir, path string, uid, gid int, sys System) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := requireGatewayAncestorsRealDirs(rootDir, path, sys); err != nil {
		return err
	}
	stat, err := sys.Lstat(path)
	if err != nil {
		return fmt.Errorf("failed to lstat %s: %w", path, err)
	}
	if err := sys.Lchown(path, uid, gid); err != nil {
		return fmt.Errorf("failed to lchown %s: %w", path, err)
	}
	verifyStat, err := sys.Lstat(path)
	if err != nil {
		return fmt.Errorf("failed to stat %s after lchown: %w", path, err)
	}
	if verifyStat.UID != uid || verifyStat.GID != gid {
		return fmt.Errorf(
			"filesystem did not persist ownership on %s: got uid:gid=%d:%d, want uid:gid=%d:%d",
			path,
			verifyStat.UID,
			verifyStat.GID,
			uid,
			gid,
		)
	}
	if stat.Mode&fs.ModeSymlink != 0 || !stat.Mode.IsDir() {
		return nil
	}
	entries, err := sys.ReadDir(path)
	if err != nil {
		return fmt.Errorf("Gateway state path is not a real directory: %s: %w", path, err)
	}
	if err := requireRealGatewayDirectory(path, sys); err != nil {
		return err
	}
	for _, entry := range entries {
		childPath := filepath.Join(path, entry.Name())
		if err := lchownGatewayTreeNoFollow(ctx, rootDir, childPath, uid, gid, sys); err != nil {
			return err
		}
	}
	return nil
}

type reapContextKey struct{}

func withChildReaper(ctx context.Context, reap func()) context.Context {
	if reap == nil {
		return ctx
	}
	return context.WithValue(ctx, reapContextKey{}, reap)
}

func childReaperFromContext(ctx context.Context) func() {
	if ctx == nil {
		return nil
	}
	if fn, ok := ctx.Value(reapContextKey{}).(func()); ok {
		return fn
	}
	return nil
}

func reapZombieChildrenNonBlocking() {
	for {
		var status syscall.WaitStatus
		wpid, err := syscall.Wait4(-1, &status, syscall.WNOHANG, nil)
		if wpid > 0 {
			continue
		}
		if err == nil || errors.Is(err, syscall.ECHILD) || errors.Is(err, syscall.EINTR) {
			return
		}
		return
	}
}
func envOrDefault(key, fallback string) string {
	if val := os.Getenv(key); val != "" {
		return val
	}
	return fallback
}

type osSystem struct{}

// DefaultSystem returns the real OS-backed System implementation.
func DefaultSystem() System {
	return osSystem{}
}

func (osSystem) Lstat(path string) (FileStat, error) {
	info, err := os.Lstat(path)
	if err != nil {
		return FileStat{}, err
	}
	uid, gid, ok := extractStatUIDGID(info)
	if !ok {
		return FileStat{}, fmt.Errorf("numeric file owner unavailable for %s", path)
	}
	mode := info.Mode()
	if mode&fs.ModeSticky != 0 {
		mode |= 0o1000
	}
	if mode&fs.ModeSetgid != 0 {
		mode |= 0o2000
	}
	if mode&fs.ModeSetuid != 0 {
		mode |= 0o4000
	}
	return FileStat{
		Mode: mode,
		UID:  uid,
		GID:  gid,
		Size: info.Size(),
	}, nil
}

func (osSystem) ReadDir(path string) ([]fs.DirEntry, error) {
	return readDirNoFollow(path)
}

func (osSystem) ReadFile(path string) ([]byte, error) {
	return os.ReadFile(path)
}

func (osSystem) WriteFile(path string, data []byte, perm fs.FileMode) error {
	fd, err := unix.Openat(
		unix.AT_FDCWD,
		path,
		unix.O_WRONLY|unix.O_CREAT|unix.O_EXCL|unix.O_NOFOLLOW|unix.O_NONBLOCK|unix.O_CLOEXEC,
		uint32(NormalizeUnixPerm(perm)),
	)
	if err != nil {
		return err
	}
	removeOnErr := true
	defer func() {
		if fd >= 0 {
			_ = unix.Close(fd)
		}
		if removeOnErr {
			_ = unix.Unlinkat(unix.AT_FDCWD, path, 0)
		}
	}()
	var st unix.Stat_t
	if err := unix.Fstat(fd, &st); err != nil {
		return err
	}
	if (st.Mode&unix.S_IFMT) != unix.S_IFREG || uint64(st.Nlink) != 1 {
		return fmt.Errorf("%s is not a single-link regular file", path)
	}
	if err := writeAllToFD(fd, data); err != nil {
		return err
	}
	if err := unix.Fsync(fd); err != nil {
		return err
	}
	if err := unix.Close(fd); err != nil {
		fd = -1
		return err
	}
	fd = -1
	removeOnErr = false
	return nil
}
func (osSystem) Mkdir(path string, perm fs.FileMode) error {
	return os.Mkdir(path, ToOSFileMode(perm))
}

func (osSystem) Chmod(path string, perm fs.FileMode) error {
	fd, err := unix.Openat(unix.AT_FDCWD, path, unix.O_RDONLY|unix.O_NOFOLLOW|unix.O_NONBLOCK|unix.O_CLOEXEC, 0)
	if err != nil {
		return err
	}
	defer unix.Close(fd)
	var st unix.Stat_t
	if err := unix.Fstat(fd, &st); err != nil {
		return err
	}
	switch st.Mode & unix.S_IFMT {
	case unix.S_IFREG, unix.S_IFDIR:
	default:
		return fmt.Errorf("%s is not a regular file or directory", path)
	}
	return unix.Fchmod(fd, uint32(NormalizeUnixPerm(perm)))
}

func (osSystem) Chown(path string, uid, gid int) error {
	fd, st, err := openGatewayEntryNoFollow(unix.AT_FDCWD, path, path)
	if err != nil {
		return err
	}
	defer unix.Close(fd)
	switch st.Mode & unix.S_IFMT {
	case unix.S_IFREG, unix.S_IFDIR:
	default:
		return fmt.Errorf("%s is not a regular file or directory", path)
	}
	return fchownGatewayEntryFD(fd, uid, gid)
}
func (osSystem) Lchown(path string, uid, gid int) error {
	return os.Lchown(path, uid, gid)
}

func (osSystem) Link(oldname, newname string) error {
	return os.Link(oldname, newname)
}

func (osSystem) Symlink(oldname, newname string) error {
	return os.Symlink(oldname, newname)
}

func (osSystem) Readlink(name string) (string, error) {
	return os.Readlink(name)
}

func ensureRuntimeCompatSymlink(runtimeRoot string, sys System) error {
	state, err := checkRuntimeCompatSymlinkState(runtimeRoot, sys)
	if err != nil {
		return err
	}
	switch state {
	case compatSymlinkValid:
		return sys.Lchown(DedicatedRuntimeMountPoint, RootUID, RootGID)
	case compatSymlinkEmptyDir:
		if rmErr := sys.Remove(DedicatedRuntimeMountPoint); rmErr != nil {
			return fmt.Errorf("failed to remove empty %s directory: %w", DedicatedRuntimeMountPoint, rmErr)
		}
	}

	if err := sys.Symlink(runtimeRoot, DedicatedRuntimeMountPoint); err != nil {
		return fmt.Errorf("failed to symlink %s -> %s: %w", DedicatedRuntimeMountPoint, runtimeRoot, err)
	}
	if err := sys.Lchown(DedicatedRuntimeMountPoint, RootUID, RootGID); err != nil {
		return fmt.Errorf("failed to lchown %s: %w", DedicatedRuntimeMountPoint, err)
	}
	return nil
}

func (osSystem) Remove(path string) error {
	return os.Remove(path)
}

func (osSystem) ReadRandom(dst []byte) error {
	_, err := rand.Read(dst)
	return err
}

func (osSystem) Kill(pid int, sig syscall.Signal) error {
	return syscall.Kill(pid, sig)
}

func (osSystem) OpenPID(pid int) (PIDHandle, error) {
	return openOSPIDHandle(pid)
}

func (osSystem) Getpid() int {
	return os.Getpid()
}

func (osSystem) StatfsType(path string) (int64, error) {
	return statfsMagic(path)
}

func (osSystem) MountID(path string) (int, error) {
	return lookupMountID(path)
}
func extractStatUIDGID(info fs.FileInfo) (int, int, bool) {
	if info == nil || info.Sys() == nil {
		return 0, 0, false
	}
	val := reflect.ValueOf(info.Sys())
	if val.Kind() == reflect.Pointer {
		if val.IsNil() {
			return 0, 0, false
		}
		val = val.Elem()
	}
	if val.Kind() != reflect.Struct {
		return 0, 0, false
	}
	uidField := val.FieldByName("Uid")
	gidField := val.FieldByName("Gid")
	if !uidField.IsValid() || !gidField.IsValid() {
		return 0, 0, false
	}
	uid, okUID := uintFieldToInt(uidField)
	gid, okGID := uintFieldToInt(gidField)
	if !okUID || !okGID {
		return 0, 0, false
	}
	return uid, gid, true
}

func uintFieldToInt(field reflect.Value) (int, bool) {
	switch field.Kind() {
	case reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64:
		return int(field.Uint()), true
	default:
		return 0, false
	}
}
