package upgradeworker

import (
	"errors"
	"math"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"testing"
	"time"
)

func TestWalkTargetOwnershipRepairsAllowlistedMembersAndExcludesRuntime(t *testing.T) {
	targetRoot, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatalf("resolve target root: %v", err)
	}
	for _, rel := range []string{
		"usage.sqlite",
		"usage.sqlite-wal",
		"usage.sqlite-shm",
		"usage.sqlite-journal",
		"usage.sqlite.manager.lock",
		"data.key",
		"runtime-secret",
		"usage.sqlite.lock",
	} {
		if err := os.WriteFile(filepath.Join(targetRoot, rel), []byte("data"), 0o600); err != nil {
			t.Fatalf("write %s: %v", rel, err)
		}
	}
	if err := os.MkdirAll(filepath.Join(targetRoot, "usage-archives", "2026-03"), 0o750); err != nil {
		t.Fatalf("mkdir usage-archives: %v", err)
	}
	if err := os.WriteFile(filepath.Join(targetRoot, "usage-archives", "2026-03", "segment-000001.jsonl"), []byte("{}\n"), 0o600); err != nil {
		t.Fatalf("write archive: %v", err)
	}
	if err := os.MkdirAll(filepath.Join(targetRoot, ".upgrade-copy-in"), 0o750); err != nil {
		t.Fatalf("mkdir .upgrade-copy-in: %v", err)
	}
	if err := os.WriteFile(filepath.Join(targetRoot, ".upgrade-copy-in", "copy-in.json"), []byte("{}"), 0o600); err != nil {
		t.Fatalf("write marker: %v", err)
	}
	if err := os.MkdirAll(filepath.Join(targetRoot, "runtime", "cpa"), 0o750); err != nil {
		t.Fatalf("mkdir runtime dir: %v", err)
	}
	if err := os.WriteFile(filepath.Join(targetRoot, "runtime", "cpa", "bin"), []byte("bin"), 0o600); err != nil {
		t.Fatalf("write runtime file: %v", err)
	}

	var visited []string
	if err := walkTargetOwnership(targetRoot, func(relPath, _ string, _ os.FileInfo) error {
		visited = append(visited, filepath.ToSlash(relPath))
		return nil
	}); err != nil {
		t.Fatalf("walkTargetOwnership: %v", err)
	}

	want := []string{
		".upgrade-copy-in",
		".upgrade-copy-in/copy-in.json",
		"data.key",
		"usage-archives",
		"usage-archives/2026-03",
		"usage-archives/2026-03/segment-000001.jsonl",
		"usage.sqlite",
		"usage.sqlite-journal",
		"usage.sqlite-shm",
		"usage.sqlite-wal",
		"usage.sqlite.manager.lock",
	}
	slices.Sort(visited)
	if !slices.Equal(visited, want) {
		t.Fatalf("visited = %v, want %v", visited, want)
	}
}

func TestWalkTargetOwnershipFailsClosedOnSymlinksAndHardlinks(t *testing.T) {
	outside := t.TempDir()
	outsideFile := filepath.Join(outside, "outside.txt")
	if err := os.WriteFile(outsideFile, []byte("outside"), 0o600); err != nil {
		t.Fatalf("write outside file: %v", err)
	}

	t.Run("symlinked_wal", func(t *testing.T) {
		targetRoot, err := filepath.EvalSymlinks(t.TempDir())
		if err != nil {
			t.Fatalf("resolve target root: %v", err)
		}
		if err := os.Symlink(outsideFile, filepath.Join(targetRoot, "usage.sqlite-wal")); err != nil {
			t.Fatalf("symlink wal: %v", err)
		}
		if err := walkTargetOwnership(targetRoot, nil); err == nil {
			t.Fatal("expected symlinked usage.sqlite-wal to fail closed")
		}
	})

	t.Run("symlinked_nested_archive", func(t *testing.T) {
		targetRoot, err := filepath.EvalSymlinks(t.TempDir())
		if err != nil {
			t.Fatalf("resolve target root: %v", err)
		}
		archiveDir := filepath.Join(targetRoot, "usage-archives")
		if err := os.MkdirAll(archiveDir, 0o750); err != nil {
			t.Fatalf("mkdir usage-archives: %v", err)
		}
		if err := os.Symlink(outsideFile, filepath.Join(archiveDir, "linked.jsonl")); err != nil {
			t.Fatalf("symlink archive: %v", err)
		}
		if err := walkTargetOwnership(targetRoot, nil); err == nil {
			t.Fatal("expected symlink inside usage-archives to fail closed")
		}
	})

	t.Run("hardlinked_lock_file", func(t *testing.T) {
		targetRoot, err := filepath.EvalSymlinks(t.TempDir())
		if err != nil {
			t.Fatalf("resolve target root: %v", err)
		}
		sibling := filepath.Join(targetRoot, "other.txt")
		if err := os.WriteFile(sibling, []byte("shared"), 0o600); err != nil {
			t.Fatalf("write sibling: %v", err)
		}
		if err := os.Link(sibling, filepath.Join(targetRoot, "usage.sqlite.manager.lock")); err != nil {
			t.Skipf("hardlinks unsupported in temp filesystem: %v", err)
		}
		if err := walkTargetOwnership(targetRoot, nil); err == nil {
			t.Fatal("expected multi-link regular file to fail closed")
		}
	})
}

func TestSocketPeerEnforcementRefusesUntrustedPeer(t *testing.T) {
	svc := &Service{}
	req := httptest.NewRequest(http.MethodGet, "http://upgrade-worker/.well-known/cpamp-bootstrap/api/v1/installation/upgrade/status", nil)
	req = req.WithContext(withSocketPeerEnforcement(req.Context(), false))
	rec := httptest.NewRecorder()
	svc.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("status = %d, want 403", rec.Code)
	}
}

func TestWalkTargetOwnershipEnforcesDepthBound(t *testing.T) {
	targetRoot, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatalf("resolve target root: %v", err)
	}
	deep := filepath.Join(targetRoot, "usage-archives")
	for i := range maxTargetOwnershipDepth {
		deep = filepath.Join(deep, "d"+strconv.Itoa(i))
	}
	if err := os.MkdirAll(deep, 0o750); err != nil {
		t.Fatalf("mkdir deep archive tree: %v", err)
	}
	if err := walkTargetOwnership(targetRoot, nil); !errors.Is(err, errTargetOwnershipUnsupported) {
		t.Fatalf("walkTargetOwnership deep error = %v, want %v", err, errTargetOwnershipUnsupported)
	}
}

func TestIsMutatingWizardRouteIncludesVerifyRoutingAndArtifactMutations(t *testing.T) {
	for _, tc := range []struct {
		method       string
		target       string
		wantMutating bool
		wantRepair   bool
	}{
		{http.MethodPost, "http://upgrade-worker/.well-known/cpamp-bootstrap/api/v1/installation/upgrade/verify", true, true},
		{http.MethodPost, "http://upgrade-worker/installation/upgrade/verify", false, false},
		{http.MethodGet, "http://upgrade-worker/.well-known/cpamp-bootstrap/api/v1/installation/upgrade/verify", false, false},
		{http.MethodPost, "http://upgrade-worker/.well-known/cpamp-bootstrap/api/v1/installation/upgrade/verify?x=1", false, false},
		{http.MethodPost, "http://upgrade-worker/.well-known/cpamp-bootstrap/api/v1/installation/upgrade/routing", true, true},
		{http.MethodPost, "http://upgrade-worker/.well-known/cpamp-bootstrap/api/v1/installation/upgrade/runtime/artifact/probe", true, true},
		{http.MethodPost, "http://upgrade-worker/.well-known/cpamp-bootstrap/api/v1/installation/upgrade/runtime/artifact/acquire", true, true},
		{http.MethodPut, "http://upgrade-worker/.well-known/cpamp-bootstrap/api/v1/installation/upgrade/runtime/artifact/upload", true, true},
		{http.MethodGet, "http://upgrade-worker/.well-known/cpamp-bootstrap/api/v1/installation/upgrade/status", false, false},
	} {
		req := httptest.NewRequest(tc.method, tc.target, nil)
		gotMut, gotRep := isMutatingWizardRoute(req)
		if gotMut != tc.wantMutating || gotRep != tc.wantRepair {
			t.Fatalf("%s %s = (%v, %v), want (%v, %v)", tc.method, tc.target, gotMut, gotRep, tc.wantMutating, tc.wantRepair)
		}
	}
}

func TestParseManagerIdentityDefaultsAndValidation(t *testing.T) {
	id, err := ParseManagerIdentity("", "")
	if err != nil || id != (ManagerIdentity{UID: ManagerUID, GID: ManagerGID}) {
		t.Fatalf("default identity = (%+v, %v), want (%d:%d, nil)", id, err, ManagerUID, ManagerGID)
	}

	for _, tc := range []struct {
		uidRaw, gidRaw string
		want           ManagerIdentity
	}{
		{"0", "0", ManagerIdentity{UID: 0, GID: 0}},
		{"998", "998", ManagerIdentity{UID: 998, GID: 998}},
		{" 10005 ", " 10006 ", ManagerIdentity{UID: 10005, GID: 10006}},
	} {
		got, err := ParseManagerIdentity(tc.uidRaw, tc.gidRaw)
		if err != nil || got != tc.want {
			t.Fatalf("ParseManagerIdentity(%q, %q) = (%+v, %v), want (%+v, nil)", tc.uidRaw, tc.gidRaw, got, err, tc.want)
		}
	}

	for _, bad := range [][2]string{
		{"0", ""},
		{"", "0"},
		{"-1", "0"},
		{"0", "-1"},
		{"+0", "0"},
		{"abc", "0"},
		{"4294967295", "0"},
		{"0", "4294967295"},
	} {
		if _, err := ParseManagerIdentity(bad[0], bad[1]); !errors.Is(err, errTargetOwnershipIdentityInvalid) {
			t.Fatalf("ParseManagerIdentity(%q, %q) err = %v, want %v", bad[0], bad[1], err, errTargetOwnershipIdentityInvalid)
		}
	}
}

func TestPeerMatchesPolicyEnforcesConfiguredManagerIdentity(t *testing.T) {
	nativeRoot := ManagerIdentity{UID: 0, GID: 0}
	if !peerMatchesPolicy(100, 0, 0, nativeRoot) {
		t.Fatal("native root policy refused uid 0")
	}
	if peerMatchesPolicy(100, ManagerUID, ManagerGID, nativeRoot) {
		t.Fatal("native root policy must refuse Docker 10002:10002")
	}
	if peerMatchesPolicy(0, 0, 0, nativeRoot) {
		t.Fatal("invalid pid 0 must be refused")
	}

	nativeCustom := ManagerIdentity{UID: 998, GID: 998}
	if !peerMatchesPolicy(100, 0, 0, nativeCustom) {
		t.Fatal("native custom policy refused root launcher probe")
	}
	if !peerMatchesPolicy(100, 998, 998, nativeCustom) {
		t.Fatal("native custom policy refused matching 998:998 manager")
	}
	if peerMatchesPolicy(100, 998, 999, nativeCustom) {
		t.Fatal("native custom policy accepted mismatched GID")
	}
	if peerMatchesPolicy(100, ManagerUID, ManagerGID, nativeCustom) {
		t.Fatal("native custom policy accepted Docker 10002:10002")
	}
	if peerMatchesPolicy(100, 10001, 10001, nativeCustom) {
		t.Fatal("native custom policy accepted CPA 10001:10001")
	}

	dockerDefault := DefaultManagerIdentity()
	if !peerMatchesPolicy(100, 0, 0, dockerDefault) || !peerMatchesPolicy(100, ManagerUID, ManagerGID, dockerDefault) {
		t.Fatal("docker default policy refused root or 10002:10002")
	}
	if peerMatchesPolicy(100, ManagerUID, ManagerGID+1, dockerDefault) {
		t.Fatal("docker default policy accepted mismatched GID")
	}

	if peerMatchesPolicy(100, 0, 0, ManagerIdentity{UID: -1, GID: 0}) {
		t.Fatal("invalid identity must fail closed even for uid 0")
	}
}

func TestSocketPermissionsForGIDTightensRootSocket(t *testing.T) {
	dirMode, sockMode := socketPermissionsForGID(0)
	if dirMode != 0o700 || sockMode != 0o600 {
		t.Fatalf("gid 0 modes = (%#o, %#o), want (0700, 0600)", dirMode, sockMode)
	}
	dirMode, sockMode = socketPermissionsForGID(998)
	if dirMode != 0o750 || sockMode != 0o660 {
		t.Fatalf("gid 998 modes = (%#o, %#o), want (0750, 0660)", dirMode, sockMode)
	}
}

func TestRepairTargetOwnershipForValidatesIdentityAndPreservesInvariants(t *testing.T) {
	targetRoot, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatalf("resolve target root: %v", err)
	}
	if err := RepairTargetOwnershipFor(targetRoot, -1, 0); !errors.Is(err, errTargetOwnershipIdentityInvalid) {
		t.Fatalf("negative uid error = %v, want %v", err, errTargetOwnershipIdentityInvalid)
	}
	if err := ServeWithIdentity(t.Context(), filepath.Join(targetRoot, "worker.sock"), http.NotFoundHandler(), ManagerIdentity{UID: 0, GID: -1}); !errors.Is(err, errTargetOwnershipIdentityInvalid) {
		t.Fatalf("negative gid ServeWithIdentity error = %v, want %v", err, errTargetOwnershipIdentityInvalid)
	}
	badIdentity := ManagerIdentity{UID: -1, GID: 0}
	if _, err := New(t.Context(), Options{
		TargetRoot:   targetRoot,
		SourceRoot:   t.TempDir(),
		ManagerOwner: &badIdentity,
	}); !errors.Is(err, errTargetOwnershipIdentityInvalid) {
		t.Fatalf("New with invalid ManagerOwner error = %v, want %v", err, errTargetOwnershipIdentityInvalid)
	}
}

func TestManagerIdentityUpperBoundValidation(t *testing.T) {
	maxValidStr := strconv.FormatUint(uint64(math.MaxUint32-1), 10)
	if uint64(math.MaxInt) >= uint64(math.MaxUint32-1) {
		got, err := ParseManagerIdentity(maxValidStr, maxValidStr)
		want := ManagerIdentity{UID: int(uint64(math.MaxUint32 - 1)), GID: int(uint64(math.MaxUint32 - 1))}
		if err != nil || got != want {
			t.Fatalf("ParseManagerIdentity(%q, %q) = (%+v, %v), want (%+v, nil)", maxValidStr, maxValidStr, got, err, want)
		}
		if err := want.Validate(); err != nil {
			t.Fatalf("Validate(MaxUint32-1) = %v, want nil", err)
		}
	}

	for _, bad := range [][2]string{
		{strconv.FormatUint(math.MaxUint32, 10), "0"},
		{"0", strconv.FormatUint(math.MaxUint32, 10)},
		{strconv.FormatUint(uint64(math.MaxUint32)+1, 10), "0"},
		{"0", strconv.FormatUint(uint64(math.MaxUint32)+1, 10)},
		{"18446744073709551615", "0"},
		{"0", "18446744073709551616"},
	} {
		if _, err := ParseManagerIdentity(bad[0], bad[1]); !errors.Is(err, errTargetOwnershipIdentityInvalid) {
			t.Fatalf("ParseManagerIdentity(%q, %q) err = %v, want %v", bad[0], bad[1], err, errTargetOwnershipIdentityInvalid)
		}
	}

	if uint64(math.MaxInt) >= math.MaxUint32 {
		targetRoot, err := filepath.EvalSymlinks(t.TempDir())
		if err != nil {
			t.Fatalf("resolve target root: %v", err)
		}
		maxU32 := int(uint64(math.MaxUint32))
		overU32 := int(uint64(math.MaxUint32) + 1)
		for _, bad := range []ManagerIdentity{
			{UID: maxU32, GID: 0},
			{UID: 0, GID: maxU32},
			{UID: overU32, GID: 0},
			{UID: 0, GID: overU32},
		} {
			if err := bad.Validate(); !errors.Is(err, errTargetOwnershipIdentityInvalid) {
				t.Fatalf("Validate(%+v) = %v, want %v", bad, err, errTargetOwnershipIdentityInvalid)
			}
			if peerMatchesPolicy(100, 0, 0, bad) {
				t.Fatalf("peerMatchesPolicy accepted out-of-range identity %+v", bad)
			}
			if err := RepairTargetOwnershipFor(targetRoot, bad.UID, bad.GID); !errors.Is(err, errTargetOwnershipIdentityInvalid) {
				t.Fatalf("RepairTargetOwnershipFor(%+v) = %v, want %v", bad, err, errTargetOwnershipIdentityInvalid)
			}
			if err := ServeWithIdentity(t.Context(), filepath.Join(targetRoot, "worker.sock"), http.NotFoundHandler(), bad); !errors.Is(err, errTargetOwnershipIdentityInvalid) {
				t.Fatalf("ServeWithIdentity(%+v) = %v, want %v", bad, err, errTargetOwnershipIdentityInvalid)
			}
		}
	}
}

func TestParseRestartSignalFailClosed(t *testing.T) {
	for _, tc := range []struct {
		raw  string
		want string
	}{
		{"", RestartSignalSIGTERM},
		{"   ", RestartSignalSIGTERM},
		{"SIGTERM", RestartSignalSIGTERM},
		{" SIGTERM ", RestartSignalSIGTERM},
		{"SIGUSR1", RestartSignalSIGUSR1},
		{" SIGUSR1 ", RestartSignalSIGUSR1},
	} {
		got, err := ParseRestartSignal(tc.raw)
		if err != nil || got != tc.want {
			t.Fatalf("ParseRestartSignal(%q) = (%q, %v), want (%q, nil)", tc.raw, got, err, tc.want)
		}
	}

	for _, bad := range []string{
		"SIGKILL",
		"SIGINT",
		"SIGUSR2",
		"SIGHUP",
		"sigterm",
		"sigusr1",
		"15",
		"10",
		"SIGTERM,SIGUSR1",
	} {
		if _, err := ParseRestartSignal(bad); !errors.Is(err, errRestartSignalInvalid) {
			t.Fatalf("ParseRestartSignal(%q) err = %v, want %v", bad, err, errRestartSignalInvalid)
		}
		if _, err := BindLauncherParentRestartWithSignal(time.Millisecond, bad); !errors.Is(err, errRestartSignalInvalid) {
			t.Fatalf("BindLauncherParentRestartWithSignal(%q) err = %v, want %v", bad, err, errRestartSignalInvalid)
		}
	}

	t.Setenv(RestartSignalEnvironment, "SIGUSR1")
	if got, err := ResolveRestartSignalFromEnv(); err != nil || got != RestartSignalSIGUSR1 {
		t.Fatalf("ResolveRestartSignalFromEnv(SIGUSR1) = (%q, %v), want (%q, nil)", got, err, RestartSignalSIGUSR1)
	}
	t.Setenv(RestartSignalEnvironment, "")
	if got, err := ResolveRestartSignalFromEnv(); err != nil || got != RestartSignalSIGTERM {
		t.Fatalf("ResolveRestartSignalFromEnv(\"\") = (%q, %v), want (%q, nil)", got, err, RestartSignalSIGTERM)
	}
	t.Setenv(RestartSignalEnvironment, "SIGKILL")
	if _, err := ResolveRestartSignalFromEnv(); !errors.Is(err, errRestartSignalInvalid) {
		t.Fatalf("ResolveRestartSignalFromEnv(SIGKILL) err = %v, want %v", err, errRestartSignalInvalid)
	}
}
