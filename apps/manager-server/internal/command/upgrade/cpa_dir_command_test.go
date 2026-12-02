package upgrade

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	bootstrap "github.com/seakee/cpa-manager-plus/apps/manager-server/internal/domain/bootstrap"
	upgradeservice "github.com/seakee/cpa-manager-plus/apps/manager-server/internal/service/upgrade"
)

func findCheck(t *testing.T, checks []upgradeservice.Check, name string) upgradeservice.Check {
	t.Helper()
	for _, check := range checks {
		if check.Name == name {
			return check
		}
	}
	t.Fatalf("check %q not found in %+v", name, checks)
	return upgradeservice.Check{}
}

func resolvedTempDir(t *testing.T) string {
	t.Helper()
	dir, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatalf("resolve temp dir: %v", err)
	}
	return dir
}

func TestCPADirFlagOnPreflightRunAndReconcile(t *testing.T) {
	source := copyReadySource(t)

	cpaDir := filepath.Join(resolvedTempDir(t), "native-cpa")
	if err := os.MkdirAll(cpaDir, 0o755); err != nil {
		t.Fatalf("mkdir cpaDir: %v", err)
	}
	if err := os.WriteFile(filepath.Join(cpaDir, "config.yaml"), []byte("version: \"8.0.55\"\n"), 0o600); err != nil {
		t.Fatalf("write config.yaml: %v", err)
	}

	// 1. preflight with valid --cpa-dir reports managed_stack + version.
	code, stdout, stderr := run(t,
		"preflight",
		"--legacy", source,
		"--cpa-dir", cpaDir,
		"--source-version", bootstrap.PlannedDirectRelease,
		"--target-dir", t.TempDir(),
		"--json",
	)
	if code != 0 {
		t.Fatalf("preflight valid --cpa-dir exit = %d, want 0; stderr: %s", code, stderr)
	}
	var preflightReport upgradeservice.Report
	if err := json.Unmarshal([]byte(stdout), &preflightReport); err != nil {
		t.Fatalf("decode preflight report: %v; output: %s", err, stdout)
	}
	cpaCheck := findCheck(t, preflightReport.Checks, upgradeservice.CheckCPAClassification)
	if cpaCheck.Status != upgradeservice.StatusPass || cpaCheck.Detail != "kind=managed_stack cpaVersion=8.0.55" {
		t.Fatalf("preflight cpa check = %+v, want pass managed_stack 8.0.55", cpaCheck)
	}

	// 2. preflight with missing --cpa-dir reports external.
	missingDir := filepath.Join(resolvedTempDir(t), "absent-cpa")
	code, stdout, stderr = run(t,
		"preflight",
		"--legacy", source,
		"--cpa-dir", missingDir,
		"--source-version", bootstrap.PlannedDirectRelease,
		"--target-dir", t.TempDir(),
		"--json",
	)
	if code != 0 {
		t.Fatalf("preflight missing --cpa-dir exit = %d, want 0; stderr: %s", code, stderr)
	}
	preflightReport = upgradeservice.Report{}
	if err := json.Unmarshal([]byte(stdout), &preflightReport); err != nil {
		t.Fatalf("decode missing-dir report: %v", err)
	}
	cpaCheck = findCheck(t, preflightReport.Checks, upgradeservice.CheckCPAClassification)
	if cpaCheck.Status != upgradeservice.StatusPass || cpaCheck.Detail != "kind=external" {
		t.Fatalf("missing-dir cpa check = %+v, want pass kind=external", cpaCheck)
	}

	// 3. preflight with symlinked --cpa-dir blocks with CodeSourceSymlinked (exit 1).
	symlinkDir := filepath.Join(resolvedTempDir(t), "cpa-symlink")
	if err := os.Symlink(cpaDir, symlinkDir); err != nil {
		t.Fatalf("symlink cpaDir: %v", err)
	}
	code, stdout, _ = run(t,
		"preflight",
		"--legacy", source,
		"--cpa-dir", symlinkDir,
		"--source-version", bootstrap.PlannedDirectRelease,
		"--target-dir", t.TempDir(),
		"--json",
	)
	if code != 1 {
		t.Fatalf("preflight symlink --cpa-dir exit = %d, want 1", code)
	}
	preflightReport = upgradeservice.Report{}
	if err := json.Unmarshal([]byte(stdout), &preflightReport); err != nil {
		t.Fatalf("decode symlink report: %v", err)
	}
	if preflightReport.Ready || len(preflightReport.Blocked) != 1 || preflightReport.Blocked[0] != upgradeservice.CodeSourceSymlinked {
		t.Fatalf("symlink report = ready:%t blocked:%v, want blocked [%s]", preflightReport.Ready, preflightReport.Blocked, upgradeservice.CodeSourceSymlinked)
	}

	// 4. preflight with relative --cpa-dir blocks with CodeSourceUnreadable (exit 1).
	code, stdout, _ = run(t,
		"preflight",
		"--legacy", source,
		"--cpa-dir", "relative/cpa",
		"--source-version", bootstrap.PlannedDirectRelease,
		"--target-dir", t.TempDir(),
		"--json",
	)
	if code != 1 {
		t.Fatalf("preflight relative --cpa-dir exit = %d, want 1", code)
	}
	preflightReport = upgradeservice.Report{}
	if err := json.Unmarshal([]byte(stdout), &preflightReport); err != nil {
		t.Fatalf("decode relative report: %v", err)
	}
	if preflightReport.Ready || len(preflightReport.Blocked) != 1 || preflightReport.Blocked[0] != upgradeservice.CodeSourceUnreadable {
		t.Fatalf("relative report = ready:%t blocked:%v, want blocked [%s]", preflightReport.Ready, preflightReport.Blocked, upgradeservice.CodeSourceUnreadable)
	}

	// 5. run with symlinked --cpa-dir blocks before writing target.
	blockedTarget := t.TempDir()
	code, _, _ = run(t,
		"run",
		"--legacy", source,
		"--cpa-dir", symlinkDir,
		"--source-version", bootstrap.PlannedDirectRelease,
		"--target", blockedTarget,
		"--bundle", filepath.Join(t.TempDir(), "blocked-bundle"),
		"--json",
	)
	if code != 1 {
		t.Fatalf("run symlink --cpa-dir exit = %d, want 1", code)
	}
	if entries, err := os.ReadDir(blockedTarget); err != nil || len(entries) != 0 {
		t.Fatalf("blocked run modified target: entries=%v err=%v", entries, err)
	}

	// 6. run + reconcile with valid --cpa-dir succeed and propagate --cpa-dir in next command.
	target := t.TempDir()
	bundleBase, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatalf("resolve bundle temp dir: %v", err)
	}
	bundle := filepath.Join(bundleBase, "bundle")
	code, stdout, stderr = run(t,
		"run",
		"--legacy", source,
		"--cpa-dir", cpaDir,
		"--source-version", bootstrap.PlannedDirectRelease,
		"--target", target,
		"--bundle", bundle,
		"--json",
	)
	if code != 0 {
		t.Fatalf("run valid --cpa-dir exit = %d, want 0; stderr: %s", code, stderr)
	}
	var runOut runOutput
	if err := json.Unmarshal([]byte(stdout), &runOut); err != nil {
		t.Fatalf("decode run output: %v; stdout: %s", err, stdout)
	}
	if runOut.Preflight == nil {
		t.Fatal("run output omitted preflight report")
	}
	cpaCheck = findCheck(t, runOut.Preflight.Checks, upgradeservice.CheckCPAClassification)
	if cpaCheck.Detail != "kind=managed_stack cpaVersion=8.0.55" {
		t.Fatalf("run preflight cpa check = %+v, want managed_stack 8.0.55", cpaCheck)
	}
	if !strings.Contains(runOut.Next, "--cpa-dir") {
		t.Fatalf("run next command %q did not preserve --cpa-dir", runOut.Next)
	}

	// 7. reconcile blocks on symlinked --cpa-dir and succeeds on valid --cpa-dir.
	code, stdout, _ = run(t,
		"reconcile",
		"--legacy", source,
		"--cpa-dir", symlinkDir,
		"--source-version", bootstrap.PlannedDirectRelease,
		"--target", target,
		"--bundle", bundle,
		"--json",
	)
	if code != 1 {
		t.Fatalf("reconcile symlink --cpa-dir exit = %d, want 1", code)
	}
	var blockedReconcile reconcileOutput
	if err := json.Unmarshal([]byte(stdout), &blockedReconcile); err != nil {
		t.Fatalf("decode blocked reconcile output: %v", err)
	}
	if blockedReconcile.Preflight == nil || len(blockedReconcile.Preflight.Blocked) != 1 || blockedReconcile.Preflight.Blocked[0] != upgradeservice.CodeSourceSymlinked {
		t.Fatalf("reconcile symlink preflight = %+v, want blocked %s", blockedReconcile.Preflight, upgradeservice.CodeSourceSymlinked)
	}

	code, stdout, stderr = run(t,
		"reconcile",
		"--legacy", source,
		"--cpa-dir", cpaDir,
		"--source-version", bootstrap.PlannedDirectRelease,
		"--target", target,
		"--bundle", bundle,
		"--json",
	)
	if code != 0 {
		t.Fatalf("reconcile valid --cpa-dir exit = %d, want 0; stderr: %s; stdout: %s", code, stderr, stdout)
	}
	var recOut reconcileOutput
	if err := json.Unmarshal([]byte(stdout), &recOut); err != nil {
		t.Fatalf("decode reconcile output: %v", err)
	}
	if recOut.Preflight == nil {
		t.Fatal("reconcile output omitted preflight report")
	}
	cpaCheck = findCheck(t, recOut.Preflight.Checks, upgradeservice.CheckCPAClassification)
	if cpaCheck.Detail != "kind=managed_stack cpaVersion=8.0.55" {
		t.Fatalf("reconcile preflight cpa check = %+v, want managed_stack 8.0.55", cpaCheck)
	}
}

func TestUsageMentionsCPADirForPreflightRunAndReconcile(t *testing.T) {
	var buf bytes.Buffer
	writeUsage(&buf)
	usage := buf.String()
	for _, want := range []string{
		"preflight --legacy <dir> [--cpa-dir <dir>]",
		"run --legacy <dir> [--cpa-dir <dir>]",
		"reconcile --legacy <dir> [--cpa-dir <dir>]",
	} {
		if !strings.Contains(usage, want) {
			t.Fatalf("usage missing %q:\n%s", want, usage)
		}
	}
}

func TestWorkerCLIRefusesInvalidManagerIdentityEnv(t *testing.T) {
	source := copyReadySource(t)
	copied := t.TempDir()
	bundle := filepath.Join(t.TempDir(), "bundle")
	if runCode, _, stderr := run(t, "run", "--legacy", source, "--source-version", bootstrap.PlannedDirectRelease, "--target", copied, "--bundle", bundle); runCode != 0 {
		t.Fatalf("copy-in setup exit %d: %s", runCode, stderr)
	}
	t.Setenv("USAGE_DATA_DIR", copied)
	t.Setenv("USAGE_DB_PATH", "")
	t.Setenv("CPA_MANAGER_DATA_KEY", "")
	t.Setenv("CPA_MANAGER_DATA_KEY_FILE", "")
	t.Setenv("CPA_MANAGER_DATA_KEY_PATH", "")
	t.Setenv("CPA_MANAGER_CONFIG", filepath.Join(t.TempDir(), "absent-config.json"))
	t.Setenv("CPAMP_UPGRADE_WORKER_SOCKET", filepath.Join(t.TempDir(), "worker.sock"))
	t.Setenv("CPAMP_UPGRADE_SOURCE_ROOT", source)

	t.Run("half_configured_uid_without_gid", func(t *testing.T) {
		t.Setenv("CPAMP_UPGRADE_MANAGER_UID", "0")
		t.Setenv("CPAMP_UPGRADE_MANAGER_GID", "")
		code, _, _ := run(t, "worker")
		if code != 2 {
			t.Fatalf("half-configured identity exit = %d, want 2", code)
		}
	})

	t.Run("negative_uid", func(t *testing.T) {
		t.Setenv("CPAMP_UPGRADE_MANAGER_UID", "-1")
		t.Setenv("CPAMP_UPGRADE_MANAGER_GID", "0")
		code, _, _ := run(t, "worker")
		if code != 2 {
			t.Fatalf("negative uid exit = %d, want 2", code)
		}
	})
}

func TestWorkerCLIValidatesRestartSignalEnv(t *testing.T) {
	source := copyReadySource(t)
	copied := t.TempDir()
	bundle := filepath.Join(resolvedTempDir(t), "bundle")
	if runCode, _, stderr := run(t, "run", "--legacy", source, "--source-version", bootstrap.PlannedDirectRelease, "--target", copied, "--bundle", bundle); runCode != 0 {
		t.Fatalf("copy-in setup exit %d: %s", runCode, stderr)
	}
	t.Setenv("USAGE_DATA_DIR", copied)
	t.Setenv("USAGE_DB_PATH", "")
	t.Setenv("CPA_MANAGER_DATA_KEY", "")
	t.Setenv("CPA_MANAGER_DATA_KEY_FILE", "")
	t.Setenv("CPA_MANAGER_DATA_KEY_PATH", "")
	t.Setenv("CPA_MANAGER_CONFIG", filepath.Join(t.TempDir(), "absent-config.json"))
	t.Setenv("CPAMP_UPGRADE_WORKER_SOCKET", filepath.Join(t.TempDir(), "worker.sock"))
	t.Setenv("CPAMP_UPGRADE_SOURCE_ROOT", source)
	t.Setenv("CPAMP_UPGRADE_MANAGER_UID", "")
	t.Setenv("CPAMP_UPGRADE_MANAGER_GID", "")

	for _, bad := range []string{"SIGKILL", "SIGINT", "SIGUSR2", "sigusr1", "10"} {
		t.Run("rejects_"+bad, func(t *testing.T) {
			t.Setenv("CPAMP_UPGRADE_RESTART_SIGNAL", bad)
			var outBuf, errBuf bytes.Buffer
			err := Run(context.Background(), []string{"worker", "--restart-parent"}, &outBuf, &errBuf)
			if !errors.Is(err, ErrUsage) || !strings.Contains(err.Error(), "upgrade_restart_signal_invalid") {
				t.Fatalf("invalid restart signal %q err = %v, want ErrUsage with upgrade_restart_signal_invalid", bad, err)
			}
			if code := ExitCode(err); code != 2 {
				t.Fatalf("invalid restart signal %q exit = %d, want 2", bad, code)
			}
		})
	}

	for _, good := range []string{"", "SIGTERM", "SIGUSR1"} {
		name := good
		if name == "" {
			name = "default_empty"
		}
		t.Run("accepts_"+name, func(t *testing.T) {
			t.Setenv("CPAMP_UPGRADE_RESTART_SIGNAL", good)
			var outBuf, errBuf bytes.Buffer
			err := Run(context.Background(), []string{"worker", "--restart-parent"}, &outBuf, &errBuf)
			if err == nil {
				t.Fatalf("valid restart signal %q unexpectedly succeeded without a trusted Linux launcher parent", good)
			}
			if errors.Is(err, ErrUsage) || strings.Contains(err.Error(), "upgrade_restart_signal_invalid") {
				t.Fatalf("valid restart signal %q failed signal/usage validation: %v", good, err)
			}
		})
	}
}
