//go:build unix

package main

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
)

func TestParseStorageCheckArgs(t *testing.T) {
	opts, err := ParseStorageCheckArgs(nil)
	if err != nil {
		t.Fatalf("default ParseStorageCheckArgs failed: %v", err)
	}
	if opts.DataDir != DefaultDataDir || opts.RequireEmpty || opts.InitStorageID || opts.JSON {
		t.Fatalf("unexpected defaults: %+v", opts)
	}

	opts, err = ParseStorageCheckArgs([]string{
		"--data-dir", "/srv/cpamp/data/",
		"--require-empty",
		"--expect-storage-id=cpamp-storage-0123456789abcdef0123456789abcdef",
		"--init-storage-id",
		"--json",
	})
	if err != nil {
		t.Fatalf("ParseStorageCheckArgs valid flags failed: %v", err)
	}
	if opts.DataDir != "/srv/cpamp/data" || !opts.RequireEmpty || !opts.InitStorageID || !opts.JSON ||
		opts.ExpectStorageID != "cpamp-storage-0123456789abcdef0123456789abcdef" {
		t.Fatalf("unexpected parsed options: %+v", opts)
	}

	for _, tc := range []struct {
		name string
		args []string
		want string
	}{
		{name: "relative path", args: []string{"--data-dir", "relative/dir"}, want: "must be an absolute path"},
		{name: "root dir", args: []string{"--data-dir", "/"}, want: "must not be /"},
		{name: "missing data-dir value", args: []string{"--data-dir"}, want: "requires a directory path"},
		{name: "invalid storage id", args: []string{"--expect-storage-id", "../escape"}, want: "invalid --expect-storage-id"},
		{name: "unknown flag", args: []string{"--bogus"}, want: "unsupported storage-check argument"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := ParseStorageCheckArgs(tc.args); err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("expected error containing %q, got %v", tc.want, err)
			}
		})
	}
}

func TestRunStorageCheckFakeSystem(t *testing.T) {
	t.Run("empty dir probe succeeds and leaves directory empty", func(t *testing.T) {
		sys := newFakeSystem(t)
		sys.mustSeedDir(t, "/data", 1000, 1000, 0o0755)

		report, err := runStorageCheck(StorageCheckOptions{
			DataDir:      "/data",
			RequireEmpty: true,
			JSON:         true,
		}, sys)
		if err != nil {
			t.Fatalf("runStorageCheck failed: %v", err)
		}
		if !report.OK || !report.Empty || report.StorageID != "" || report.StorageIDInitialized {
			t.Fatalf("unexpected report: %+v", report)
		}
		for _, check := range []string{"directory", "emptiness", "dataRoot", "managerStickyDir", "cpaPrivateDir", "tokenFile", "atomicRename", "flock", "storageId"} {
			if report.Checks[check] != "ok" {
				t.Fatalf("expected check %q=ok, got %q", check, report.Checks[check])
			}
		}
		entries, err := sys.ReadDir("/data")
		if err != nil || len(entries) != 0 {
			t.Fatalf("expected /data to remain empty after probe, entries=%v err=%v", entries, err)
		}
	})

	t.Run("init-storage-id creates and verifies .cpamp-storage-id idempotently", func(t *testing.T) {
		sys := newFakeSystem(t)
		sys.mustSeedDir(t, "/data", 1000, 1000, 0o0755)

		first, err := runStorageCheck(StorageCheckOptions{
			DataDir:       "/data",
			RequireEmpty:  true,
			InitStorageID: true,
		}, sys)
		if err != nil {
			t.Fatalf("initial storage-check --init-storage-id failed: %v", err)
		}
		if !first.StorageIDInitialized || !strings.HasPrefix(first.StorageID, "cpamp-storage-") {
			t.Fatalf("unexpected initialized report: %+v", first)
		}
		sys.assertNode(t, "/data/.cpamp-storage-id", RootUID, RootGID, StorageIDFileMode, false)

		second, err := runStorageCheck(StorageCheckOptions{
			DataDir:         "/data",
			InitStorageID:   true,
			ExpectStorageID: first.StorageID,
		}, sys)
		if err != nil {
			t.Fatalf("repeat storage-check failed: %v", err)
		}
		if second.StorageIDInitialized || second.StorageID != first.StorageID {
			t.Fatalf("expected idempotent reuse of storage ID, got %+v", second)
		}

		// Explicit storage ID initialization when absent, and mismatch refusal when different.
		sysExplicit := newFakeSystem(t)
		sysExplicit.mustSeedDir(t, "/data", 1000, 1000, 0o0755)
		const pinnedID = "cpamp-storage-abcdef0123456789abcdef0123456789"
		initRes, err := runStorageCheck(StorageCheckOptions{
			DataDir:         "/data",
			RequireEmpty:    true,
			InitStorageID:   true,
			ExpectStorageID: pinnedID,
		}, sysExplicit)
		if err != nil || !initRes.StorageIDInitialized || initRes.StorageID != pinnedID {
			t.Fatalf("explicit init storage ID failed: report=%+v err=%v", initRes, err)
		}

		if _, err := runStorageCheck(StorageCheckOptions{
			DataDir:         "/data",
			ExpectStorageID: "cpamp-storage-11111111111111111111111111111111",
		}, sysExplicit); err == nil || !strings.Contains(err.Error(), "storage identity mismatch") {
			t.Fatalf("expected mismatch error, got: %v", err)
		}
	})

	t.Run("require-empty rejects non-empty dir", func(t *testing.T) {
		sys := newFakeSystem(t)
		sys.mustSeedDir(t, "/data", RootUID, ManagerGID, DataDirMode)
		sys.mustSeedFile(t, "/data/existing.txt", []byte("existing"), ManagerUID, ManagerGID, 0o0600)

		report, err := runStorageCheck(StorageCheckOptions{
			DataDir:      "/data",
			RequireEmpty: true,
		}, sys)
		if err == nil || !strings.Contains(err.Error(), "not empty") {
			t.Fatalf("expected not-empty error, got report=%+v err=%v", report, err)
		}
		if report.Checks["emptiness"] != "failed" {
			t.Fatalf("expected emptiness check marked failed, got %+v", report.Checks)
		}
	})

	t.Run("rejects symlinked dataDir, non-POSIX fs, broken flock, rename failure, and pre-created /data/runtime", func(t *testing.T) {
		sysSym := newFakeSystem(t)
		sysSym.mustSeedDir(t, "/real-data", RootUID, RootGID, 0o0755)
		sysSym.mustSeedSymlink(t, "/real-data", "/data", RootUID, RootGID)
		if _, err := runStorageCheck(StorageCheckOptions{DataDir: "/data"}, sysSym); err == nil || !strings.Contains(err.Error(), "must be a real directory") {
			t.Fatalf("expected symlinked dataDir error, got: %v", err)
		}

		sysNonPOSIX := newFakeSystem(t)
		sysNonPOSIX.mustSeedDir(t, "/data", 1000, 1000, 0o0755)
		sysNonPOSIX.dataMagic = fsMagicNTFS
		sysNonPOSIX.ignoreChown = true
		if _, err := runStorageCheck(StorageCheckOptions{DataDir: "/data"}, sysNonPOSIX); err == nil || !strings.Contains(err.Error(), "NTFS") {
			t.Fatalf("expected NTFS diagnostic, got: %v", err)
		}

		sysFlock := newFakeSystem(t)
		sysFlock.mustSeedDir(t, "/data", 1000, 1000, 0o0755)
		sysFlock.flockErr = syscall.ENOLCK
		if _, err := runStorageCheck(StorageCheckOptions{DataDir: "/data"}, sysFlock); err == nil || !strings.Contains(err.Error(), "advisory flock") {
			t.Fatalf("expected flock diagnostic, got: %v", err)
		}

		sysRename := newFakeSystem(t)
		sysRename.mustSeedDir(t, "/data", 1000, 1000, 0o0755)
		sysRename.renameErr = syscall.EROFS
		if _, err := runStorageCheck(StorageCheckOptions{DataDir: "/data"}, sysRename); err == nil || !strings.Contains(err.Error(), "read-only") {
			t.Fatalf("expected rename read-only diagnostic, got: %v", err)
		}

		sysPrecreated := newFakeSystem(t)
		sysPrecreated.mustSeedDir(t, "/data", 1000, 1000, 0o0755)
		sysPrecreated.mustSeedDir(t, "/data/runtime", 1000, 1000, 0o0755)
		if _, err := runStorageCheck(StorageCheckOptions{DataDir: "/data"}, sysPrecreated); err == nil || !strings.Contains(err.Error(), "Supervisor persisted directory owner is not root: /data/runtime (uid 1000)") {
			t.Fatalf("expected pre-created /data/runtime diagnostic, got: %v", err)
		}
	})
}

func TestRunStorageCheckRealOSSystemAndCLI(t *testing.T) {
	dir := t.TempDir()
	uid := os.Getuid()
	gid := os.Getgid()
	if err := os.Chown(dir, uid, gid); err != nil {
		t.Fatalf("normalize temp dir owner: %v", err)
	}
	if err := os.Chmod(dir, 0o755); err != nil {
		t.Fatalf("chmod temp dir: %v", err)
	}

	report, err := runStorageCheck(StorageCheckOptions{
		DataDir:       dir,
		RequireEmpty:  true,
		InitStorageID: true,
		JSON:          true,
		probeOwnerUID: &uid,
		probeOwnerGID: &gid,
		probeCPAUid:   &uid,
		probeCPAGid:   &gid,
		probeMgrGID:   &gid,
	}, DefaultSystem())
	if err != nil {
		t.Fatalf("real osSystem runStorageCheck failed: %v", err)
	}
	if !report.OK || !report.Empty || !report.StorageIDInitialized || report.StorageID == "" || report.Checks["dataRoot"] != "ok" {
		t.Fatalf("unexpected osSystem storage-check report: %+v", report)
	}

	// Probing dataRoot restored pre-existing mode (0755) cleanly.
	rootInfo, err := os.Stat(dir)
	if err != nil {
		t.Fatalf("Stat(%s): %v", dir, err)
	}
	if rootInfo.Mode()&os.ModePerm != 0o755 || rootInfo.Mode()&os.ModeSticky != 0 {
		t.Fatalf("expected original 0755 permissions restored on %s, got %v", dir, rootInfo.Mode())
	}

	// Verify probe directory was completely removed and only .cpamp-storage-id remains.
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatalf("ReadDir(%s): %v", dir, err)
	}
	if len(entries) != 1 || entries[0].Name() != StorageIDFileName {
		t.Fatalf("expected only %s in %s, got %v", StorageIDFileName, dir, entries)
	}
	// Verify real CLI handler emits valid JSON with allowNonLinux/allowNonRoot hooks.
	var stdout, stderr bytes.Buffer
	err = runStorageCheckCommand(
		[]string{"--data-dir", dir, "--expect-storage-id", report.StorageID, "--json"},
		launcherRuntimeHooks{allowNonLinux: true, allowNonRoot: true},
		&stdout,
		&stderr,
	)
	if err != nil {
		t.Fatalf("runStorageCheckCommand failed: %v (stdout=%s stderr=%s)", err, stdout.String(), stderr.String())
	}
	var parsed StorageCheckReport
	if err := json.Unmarshal(stdout.Bytes(), &parsed); err != nil {
		t.Fatalf("invalid JSON from storage-check: %v (raw=%s)", err, stdout.String())
	}
	if !parsed.OK || parsed.StorageID != report.StorageID || parsed.Empty {
		t.Fatalf("unexpected parsed CLI JSON: %+v", parsed)
	}

	// Verify --help works without root or Linux privilege checks.
	if err := runLauncherEntrypoint([]string{"cpamp-launcher", "storage-check", "--help"}, nil, launcherRuntimeHooks{}); err != nil {
		t.Fatalf("storage-check --help should succeed without root/linux, got: %v", err)
	}

	// Verify real symlinked dataDir fails closed on osSystem.
	symDir := filepath.Join(t.TempDir(), "link-data")
	if err := os.Symlink(dir, symDir); err != nil {
		t.Fatalf("symlink: %v", err)
	}
	if _, err := runStorageCheck(StorageCheckOptions{
		DataDir:       symDir,
		probeOwnerUID: &uid,
		probeOwnerGID: &gid,
		probeCPAUid:   &uid,
		probeCPAGid:   &gid,
		probeMgrGID:   &gid,
	}, DefaultSystem()); err == nil || !strings.Contains(err.Error(), "must be a real directory") {
		t.Fatalf("expected symlinked osSystem dataDir refusal, got: %v", err)
	}
}

func TestVerifyStorageIdentityRealOSSystem(t *testing.T) {
	sys := DefaultSystem()
	uid := os.Getuid()
	gid := os.Getgid()
	validID := "cpamp-storage-0123456789abcdef0123456789abcdef"

	t.Run("missing file fails closed when expected ID configured", func(t *testing.T) {
		dir := t.TempDir()
		if err := os.Chown(dir, uid, gid); err != nil {
			t.Fatalf("Chown dir: %v", err)
		}
		_, err := verifyStorageIDWithOwner(dir, validID, uid, gid, false, sys)
		if err == nil || !strings.Contains(err.Error(), "does not exist") {
			t.Fatalf("expected missing .cpamp-storage-id error, got: %v", err)
		}
		// Empty expected ID skips verification cleanly.
		got, err := verifyStorageIDWithOwner(dir, "", uid, gid, false, sys)
		if err != nil || got != "" {
			t.Fatalf("expected empty expectedID skip, got (%q, %v)", got, err)
		}
	})

	t.Run("accepts 0600 and 0644 files and rejects symlink, untrusted mode, and mismatch", func(t *testing.T) {
		dir := t.TempDir()
		if err := os.Chown(dir, uid, gid); err != nil {
			t.Fatalf("Chown dir: %v", err)
		}
		idPath := filepath.Join(dir, StorageIDFileName)
		if err := os.WriteFile(idPath, []byte(validID+"\n"), 0o600); err != nil {
			t.Fatalf("WriteFile: %v", err)
		}
		if err := os.Chown(idPath, uid, gid); err != nil {
			t.Fatalf("Chown idPath: %v", err)
		}
		got, err := verifyStorageIDWithOwner(dir, validID, uid, gid, true, sys)
		if err != nil || got != validID {
			t.Fatalf("expected 0600 verification success, got (%q, %v)", got, err)
		}

		if err := os.Chmod(idPath, 0o644); err != nil {
			t.Fatalf("Chmod 0644: %v", err)
		}
		got, err = verifyStorageIDWithOwner(dir, validID, uid, gid, true, sys)
		if err != nil || got != validID {
			t.Fatalf("expected 0644 verification success, got (%q, %v)", got, err)
		}

		// Mismatch refuses clearly.
		otherID := "cpamp-storage-fedcba9876543210fedcba9876543210"
		if _, err := verifyStorageIDWithOwner(dir, otherID, uid, gid, false, sys); err == nil || !strings.Contains(err.Error(), "does not match") {
			t.Fatalf("expected mismatch error, got: %v", err)
		}

		// Untrusted writable mode (0666) refuses.
		if err := os.Chmod(idPath, 0o666); err != nil {
			t.Fatalf("Chmod 0666: %v", err)
		}
		if _, err := verifyStorageIDWithOwner(dir, validID, uid, gid, false, sys); err == nil || !strings.Contains(err.Error(), "untrusted mode 0666") {
			t.Fatalf("expected untrusted mode 0666 error, got: %v", err)
		}
		if err := os.Remove(idPath); err != nil {
			t.Fatalf("Remove: %v", err)
		}

		// Symlinked .cpamp-storage-id fails closed.
		outside := filepath.Join(t.TempDir(), "outside-id")
		if err := os.WriteFile(outside, []byte(validID+"\n"), 0o600); err != nil {
			t.Fatalf("WriteFile outside: %v", err)
		}
		if err := os.Symlink(outside, idPath); err != nil {
			t.Fatalf("Symlink: %v", err)
		}
		if _, err := verifyStorageIDWithOwner(dir, validID, uid, gid, false, sys); err == nil || !strings.Contains(err.Error(), "not a regular file") {
			t.Fatalf("expected symlink refusal, got: %v", err)
		}
	})

	t.Run("writeStorageIDFileFD non-replacing install refuses overwrite of existing file", func(t *testing.T) {
		dir := t.TempDir()
		if err := os.Chown(dir, uid, gid); err != nil {
			t.Fatalf("Chown dir: %v", err)
		}
		if err := writeStorageIDFileFD(dir, ".cpamp-storage-id.tmp.test1", validID, uid, gid, sys); err != nil {
			t.Fatalf("initial writeStorageIDFileFD failed: %v", err)
		}
		otherID := "cpamp-storage-fedcba9876543210fedcba9876543210"
		if err := writeStorageIDFileFD(dir, ".cpamp-storage-id.tmp.test2", otherID, uid, gid, sys); err == nil {
			t.Fatal("expected non-replacing atomic rename to refuse overwriting existing .cpamp-storage-id")
		}
		got, err := verifyStorageIDWithOwner(dir, validID, uid, gid, true, sys)
		if err != nil || got != validID {
			t.Fatalf("expected original storage ID preserved, got (%q, %v)", got, err)
		}
	})

	t.Run("rejects FIFO without blocking on storage identity and osSystem file operations", func(t *testing.T) {
		dir := t.TempDir()
		if err := os.Chown(dir, uid, gid); err != nil {
			t.Fatalf("Chown dir: %v", err)
		}
		fifoID := filepath.Join(dir, StorageIDFileName)
		if err := syscall.Mkfifo(fifoID, 0o600); err != nil {
			t.Fatalf("Mkfifo: %v", err)
		}
		if _, err := verifyStorageIDWithOwner(dir, validID, uid, gid, true, sys); err == nil || !strings.Contains(err.Error(), "not a regular file") {
			t.Fatalf("expected FIFO .cpamp-storage-id refusal without blocking, got: %v", err)
		}
		if err := sys.Chmod(fifoID, 0o644); err == nil || !strings.Contains(err.Error(), "not a regular file") {
			t.Fatalf("expected osSystem.Chmod FIFO refusal, got: %v", err)
		}
		if err := sys.Chown(fifoID, uid, gid); err == nil || !strings.Contains(err.Error(), "not a regular file") {
			t.Fatalf("expected osSystem.Chown FIFO refusal, got: %v", err)
		}
		if err := sys.WriteFile(fifoID, []byte("x"), 0o600); err == nil {
			t.Fatal("expected osSystem.WriteFile FIFO refusal")
		}
		existingReg := filepath.Join(dir, "existing-regular.tmp")
		if err := os.WriteFile(existingReg, []byte("preexisting\n"), 0o600); err != nil {
			t.Fatalf("WriteFile existing-regular.tmp: %v", err)
		}
		if err := sys.WriteFile(existingReg, []byte("overwrite\n"), 0o600); err == nil {
			t.Fatal("expected osSystem.WriteFile exclusive creation (O_EXCL) to refuse existing regular file")
		}
		gotBytes, err := os.ReadFile(existingReg)
		if err != nil || string(gotBytes) != "preexisting\n" {
			t.Fatalf("expected existing regular file content preserved, got (%q, %v)", string(gotBytes), err)
		}
	})

	t.Run("require-empty with init-storage-id distinguishes empty, self-initialized, and foreign non-empty dirs", func(t *testing.T) {
		dir := t.TempDir()
		// Intentionally do NOT pre-chown dir so TMPDIR=/tmp BSD group inheritance on Darwin is exercised directly.
		var stdout, stderr bytes.Buffer
		hooks := launcherRuntimeHooks{allowNonLinux: true, allowNonRoot: true}

		// 1. Empty directory initializes .cpamp-storage-id cleanly.
		if err := runStorageCheckCommand(
			[]string{"--data-dir", dir, "--require-empty", "--init-storage-id", "--expect-storage-id", validID, "--json"},
			hooks,
			&stdout,
			&stderr,
		); err != nil {
			t.Fatalf("empty dir self-init failed: %v (stderr=%s stdout=%s)", err, stderr.String(), stdout.String())
		}

		// 2. Re-running with the same operation storage ID succeeds idempotently when only .cpamp-storage-id exists.
		stdout.Reset()
		stderr.Reset()
		if err := runStorageCheckCommand(
			[]string{"--data-dir", dir, "--require-empty", "--init-storage-id", "--expect-storage-id", validID, "--json"},
			hooks,
			&stdout,
			&stderr,
		); err != nil {
			t.Fatalf("self-initialized dir retry failed: %v (stderr=%s stdout=%s)", err, stderr.String(), stdout.String())
		}

		// 3. Different expected storage ID fails closed.
		otherID := "cpamp-storage-fedcba9876543210fedcba9876543210"
		stdout.Reset()
		stderr.Reset()
		if err := runStorageCheckCommand(
			[]string{"--data-dir", dir, "--require-empty", "--init-storage-id", "--expect-storage-id", otherID, "--json"},
			hooks,
			&stdout,
			&stderr,
		); err == nil || !strings.Contains(err.Error(), "mismatch") {
			t.Fatalf("expected foreign storage ID refusal, got: %v", err)
		}

		// 4. Extra foreign file alongside .cpamp-storage-id fails closed under --require-empty.
		if err := os.WriteFile(filepath.Join(dir, "foreign.txt"), []byte("foreign\n"), 0o600); err != nil {
			t.Fatalf("WriteFile foreign.txt: %v", err)
		}
		stdout.Reset()
		stderr.Reset()
		if err := runStorageCheckCommand(
			[]string{"--data-dir", dir, "--require-empty", "--init-storage-id", "--expect-storage-id", validID, "--json"},
			hooks,
			&stdout,
			&stderr,
		); err == nil || !strings.Contains(err.Error(), "not empty") {
			t.Fatalf("expected foreign entry refusal under --require-empty, got: %v", err)
		}
	})

	t.Run("rejects hard-linked storage identity file and normalizes setgid parent staging dir", func(t *testing.T) {
		dir := t.TempDir()
		if err := os.Chown(dir, uid, gid); err != nil {
			t.Fatalf("Chown dir: %v", err)
		}
		if err := os.Chmod(dir, os.ModeSetgid|0o755); err != nil {
			t.Fatalf("Chmod setgid dir: %v", err)
		}
		if err := writeStorageIDFileFD(dir, ".cpamp-storage-id.tmp.setgid", validID, uid, gid, sys); err != nil {
			t.Fatalf("writeStorageIDFileFD under setgid parent failed: %v", err)
		}
		idPath := filepath.Join(dir, StorageIDFileName)
		hardLinkPath := filepath.Join(dir, "extra-link")
		if err := os.Link(idPath, hardLinkPath); err != nil {
			t.Fatalf("Link: %v", err)
		}
		if _, err := verifyStorageIDWithOwner(dir, validID, uid, gid, true, sys); err == nil || !strings.Contains(err.Error(), "single-link") {
			t.Fatalf("expected multi-link storage identity refusal, got: %v", err)
		}
	})
}
