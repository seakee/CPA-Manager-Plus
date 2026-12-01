//go:build unix

package lifecycle

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"golang.org/x/sys/unix"
	"gopkg.in/yaml.v3"
)

func TestMigrateLegacyPluginsYAMLPreservesFieldsAndCopiesTree(t *testing.T) {
	f, r, destRoot := destinationFixture(t)
	r = newManagedRequest(r)
	r.PluginsEnabled = true
	if _, err := f.starter.StageDestination(t.Context(), r); err != nil {
		t.Fatalf("StageDestination: %v", err)
	}

	legacyDir := f.starter.destination.legacyPluginDir()
	targetDir := f.starter.destination.pluginDir()
	if legacyDir == targetDir {
		t.Fatalf("expected distinct legacyDir (%q) and targetDir (%q)", legacyDir, targetDir)
	}

	// Simulate an existing v2 installation staged by an earlier release:
	// destination/config.yaml was rewritten by CPA as YAML with comments,
	// provider configs, bcrypt secret-key, plugin configs, and legacy plugins.dir.
	soDir := filepath.Join(legacyDir, "linux", "amd64")
	if err := os.MkdirAll(soDir, 0o700); err != nil {
		t.Fatal(err)
	}
	shadowDir := filepath.Join(soDir, ".shadow")
	if err := os.MkdirAll(shadowDir, 0o700); err != nil {
		t.Fatal(err)
	}
	soBytes := []byte("fake-elf-plugin-payload-v2.0.13")
	soPath := filepath.Join(soDir, "cap-token-usage-tracker-v2.0.13.so")
	if err := os.WriteFile(soPath, soBytes, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(shadowDir, "stale-shadow.so"), []byte("ephemeral"), 0o644); err != nil {
		t.Fatal(err)
	}

	legacyYAML := `# user operator comment
config-version: 8
server:
  host: "0.0.0.0"
  port: 8317
management:
  allow-remote: true
  secret-key: "$2a$10$preservedBcryptHashValue01234567890123456789012345678"
  disable-control-panel: true
  disable-auto-update-panel: true
access:
  api-keys:
    - "sk-preserved-client-key"
oauth:
  auth-dir: "` + filepath.Join(destRoot, "auth") + `"
plugins:
  enabled: true
  dir: "` + legacyDir + `"
  store-sources:
    - "https://plugins.example.com/index.json"
  configs:
    cap-token-usage-tracker:
      enabled: true
      retention_days: 30
observability:
  logs:
    logging-to-file: false
  usage:
    usage-statistics-enabled: true
`
	configPath := filepath.Join(destRoot, "config.yaml")
	if err := os.WriteFile(configPath, []byte(legacyYAML), 0o600); err != nil {
		t.Fatal(err)
	}

	if used, err := DestinationUsesGatewayPluginDir(destRoot, gatewayAuthFixture(f)); err != nil || used {
		t.Fatalf("before migration DestinationUsesGatewayPluginDir = (%v, %v), want (false, nil)", used, err)
	}

	if err := f.starter.destination.migrateLegacyPluginsIfNeeded(); err != nil {
		t.Fatalf("migrateLegacyPluginsIfNeeded: %v", err)
	}

	if used, err := DestinationUsesGatewayPluginDir(destRoot, gatewayAuthFixture(f)); err != nil || !used {
		t.Fatalf("after migration DestinationUsesGatewayPluginDir = (%v, %v), want (true, nil)", used, err)
	}

	// Verify plugin binary migrated with identical content, Nlink == 1, and exec bit preserved,
	// while ephemeral .shadow was skipped and legacyDir was left intact.
	migratedSO := filepath.Join(targetDir, "linux", "amd64", "cap-token-usage-tracker-v2.0.13.so")
	gotSO, err := os.ReadFile(migratedSO)
	if err != nil || !bytes.Equal(gotSO, soBytes) {
		t.Fatalf("migrated plugin binary mismatch: err=%v len=%d", err, len(gotSO))
	}
	var migratedSt unix.Stat_t
	if err := unix.Lstat(migratedSO, &migratedSt); err != nil || migratedSt.Nlink != 1 || migratedSt.Mode&0o100 == 0 || migratedSt.Mode&0o022 != 0 {
		t.Fatalf("unexpected migrated binary stat: st=%+v err=%v", migratedSt, err)
	}
	if _, err := os.Lstat(filepath.Join(targetDir, "linux", "amd64", ".shadow")); !os.IsNotExist(err) {
		t.Fatalf("ephemeral .shadow should not be copied: err=%v", err)
	}
	if _, err := os.Lstat(soPath); err != nil {
		t.Fatalf("legacy plugin source should remain intact: %v", err)
	}

	// Verify config.yaml updated ONLY plugins.dir while preserving all fields and 0600 mode.
	cfgInfo, err := os.Lstat(configPath)
	if err != nil || cfgInfo.Mode().Perm() != 0o600 {
		t.Fatalf("config.yaml mode: info=%v err=%v", cfgInfo, err)
	}
	updatedBytes, err := os.ReadFile(configPath)
	if err != nil {
		t.Fatal(err)
	}
	var parsed map[string]any
	if err := yaml.Unmarshal(updatedBytes, &parsed); err != nil {
		t.Fatalf("parse updated yaml: %v\n%s", err, updatedBytes)
	}
	plugins := parsed["plugins"].(map[string]any)
	if plugins["dir"] != targetDir || plugins["enabled"] != true {
		t.Fatalf("unexpected plugins section: %#v", plugins)
	}
	configs := plugins["configs"].(map[string]any)
	tracker := configs["cap-token-usage-tracker"].(map[string]any)
	if tracker["retention_days"] != 30 {
		t.Fatalf("plugin config lost: %#v", tracker)
	}
	mgmt := parsed["management"].(map[string]any)
	if mgmt["secret-key"] != "$2a$10$preservedBcryptHashValue01234567890123456789012345678" {
		t.Fatalf("secret-key altered: %#v", mgmt)
	}
	if !strings.Contains(string(updatedBytes), "# user operator comment") {
		t.Fatalf("operator comment lost:\n%s", updatedBytes)
	}

	// Second call is an idempotent no-op.
	if err := f.starter.destination.migrateLegacyPluginsIfNeeded(); err != nil {
		t.Fatalf("idempotent second migration failed: %v", err)
	}
}

func TestMigrateLegacyPluginsDefersDuringSlotTrialAndMigratesAfterCommit(t *testing.T) {
	f, r, destRoot := destinationFixture(t)
	r = newManagedRequest(r)
	if _, err := f.starter.StageDestination(t.Context(), r); err != nil {
		t.Fatalf("StageDestination: %v", err)
	}

	legacyDir := f.starter.destination.legacyPluginDir()
	targetDir := f.starter.destination.pluginDir()
	if err := os.MkdirAll(legacyDir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(legacyDir, "tracker.so"), []byte("plugin-v2.0.13"), 0o755); err != nil {
		t.Fatal(err)
	}
	configPath := filepath.Join(destRoot, "config.yaml")
	raw, err := os.ReadFile(configPath)
	if err != nil {
		t.Fatal(err)
	}
	legacyConfig := strings.Replace(string(raw), targetDir, legacyDir, 1)
	if err := os.WriteFile(configPath, []byte(legacyConfig), 0o600); err != nil {
		t.Fatal(err)
	}

	// Write <runtimeRoot>/cpamp/slot-state.json in "trial" state (simulating an
	// already-shipped pre-PR-A base activating a PR A trial slot).
	runtimeRoot := filepath.Dir(filepath.Dir(destRoot))
	cpampDir := filepath.Join(runtimeRoot, "cpamp")
	if err := os.MkdirAll(cpampDir, 0o700); err != nil {
		t.Fatal(err)
	}
	slotStatePath := filepath.Join(cpampDir, "slot-state.json")
	if err := os.WriteFile(slotStatePath, []byte(`{"schema_version":1,"state":"trial","active_slot":"v2.0.0-beta.2"}`+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	// Starting CPA during trial MUST NOT rewrite destination/config.yaml so an
	// interrupted trial rolled back by the shipped old base launcher remains
	// compatible with the old Manager's <supervisorRoot>/plugins posture.
	if _, err := f.starter.startProcess(t.Context(), f.starter.executable); err != nil {
		t.Fatalf("startProcess during trial: %v", err)
	}
	afterTrial, err := os.ReadFile(configPath)
	if err != nil {
		t.Fatal(err)
	}
	if string(afterTrial) != legacyConfig {
		t.Fatalf("destination/config.yaml was mutated during slot trial:\n%s", afterTrial)
	}
	if used, err := DestinationUsesGatewayPluginDir(destRoot, gatewayAuthFixture(f)); err != nil || used {
		t.Fatalf("during trial DestinationUsesGatewayPluginDir = (%v, %v), want (false, nil)", used, err)
	}

	// Once the slot commits, the next CPA start migrates cleanly to <gatewayDir>/plugins.
	if err := os.WriteFile(slotStatePath, []byte(`{"schema_version":1,"state":"committed","active_slot":"v2.0.0-beta.2"}`+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := f.starter.startProcess(t.Context(), f.starter.executable); err != nil {
		t.Fatalf("startProcess after commit: %v", err)
	}
	if used, err := DestinationUsesGatewayPluginDir(destRoot, gatewayAuthFixture(f)); err != nil || !used {
		t.Fatalf("after commit DestinationUsesGatewayPluginDir = (%v, %v), want (true, nil)", used, err)
	}
	got, err := os.ReadFile(filepath.Join(targetDir, "tracker.so"))
	if err != nil || string(got) != "plugin-v2.0.13" {
		t.Fatalf("expected migrated tracker.so after commit, got %q err=%v", got, err)
	}
}

func TestMigrateLegacyPluginsCanonicalConfigWithUnrelatedAliasIsNoOp(t *testing.T) {
	f, r, destRoot := destinationFixture(t)
	r = newManagedRequest(r)
	if _, err := f.starter.StageDestination(t.Context(), r); err != nil {
		t.Fatalf("StageDestination: %v", err)
	}
	targetDir := f.starter.destination.pluginDir()
	canonicalWithAlias := `config-version: 8
defaults: &shared_timeout
  timeout: 30
server:
  host: "127.0.0.1"
  port: 8317
custom:
  inherited: *shared_timeout
plugins:
  enabled: true
  dir: "` + targetDir + `"
`
	configPath := filepath.Join(destRoot, "config.yaml")
	if err := os.WriteFile(configPath, []byte(canonicalWithAlias), 0o600); err != nil {
		t.Fatal(err)
	}

	if err := f.starter.destination.migrateLegacyPluginsIfNeeded(); err != nil {
		t.Fatalf("already-canonical config with unrelated alias must be a no-op, got: %v", err)
	}
	if _, err := f.starter.startProcess(t.Context(), f.starter.executable); err != nil {
		t.Fatalf("startProcess with already-canonical anchored config: %v", err)
	}
	after, err := os.ReadFile(configPath)
	if err != nil {
		t.Fatal(err)
	}
	if string(after) != canonicalWithAlias {
		t.Fatalf("already-canonical config was unexpectedly modified:\n%s", after)
	}
}

func TestPublishPluginTempFileFDNeverOverwritesConcurrentArrival(t *testing.T) {
	dir := t.TempDir()
	dirFD, err := unix.Open(dir, unix.O_RDONLY|unix.O_DIRECTORY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
	if err != nil {
		t.Fatal(err)
	}
	defer unix.Close(dirFD)

	var dirSt unix.Stat_t
	if err := unix.Fstat(dirFD, &dirSt); err != nil {
		t.Fatal(err)
	}

	digestOf := func(b []byte) string {
		sum := sha256.Sum256(b)
		return hex.EncodeToString(sum[:])
	}

	t.Run("differs from concurrent arrival -> refuses without overwriting", func(t *testing.T) {
		tmpName := ".plugin-migrate-file-diff"
		targetName := "plugin-conflict.so"
		if err := os.WriteFile(filepath.Join(dir, tmpName), []byte("migrated-old"), 0o600); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, targetName), []byte("concurrent-new"), 0o600); err != nil {
			t.Fatal(err)
		}
		var beforeSt unix.Stat_t
		if err := unix.Lstat(filepath.Join(dir, targetName), &beforeSt); err != nil {
			t.Fatal(err)
		}

		err := publishPluginTempFileFD(dirFD, tmpName, targetName, digestOf([]byte("migrated-old")), uint64(dirSt.Dev), nil)
		if !errors.Is(err, ErrPersistenceUnavailable) {
			t.Fatalf("expected ErrPersistenceUnavailable on concurrent differing target, got %v", err)
		}
		got, err := os.ReadFile(filepath.Join(dir, targetName))
		if err != nil || string(got) != "concurrent-new" {
			t.Fatalf("concurrent target was overwritten: got %q err=%v", got, err)
		}
		var afterSt unix.Stat_t
		if err := unix.Lstat(filepath.Join(dir, targetName), &afterSt); err != nil || afterSt.Ino != beforeSt.Ino {
			t.Fatalf("concurrent target inode changed: before=%d after=%d err=%v", beforeSt.Ino, afterSt.Ino, err)
		}
	})

	t.Run("matches concurrent arrival -> succeeds without replacing inode", func(t *testing.T) {
		tmpName := ".plugin-migrate-file-same"
		targetName := "plugin-same.so"
		payload := []byte("identical-payload")
		if err := os.WriteFile(filepath.Join(dir, tmpName), payload, 0o600); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, targetName), payload, 0o600); err != nil {
			t.Fatal(err)
		}
		var beforeSt unix.Stat_t
		if err := unix.Lstat(filepath.Join(dir, targetName), &beforeSt); err != nil {
			t.Fatal(err)
		}

		if err := publishPluginTempFileFD(dirFD, tmpName, targetName, digestOf(payload), uint64(dirSt.Dev), nil); err != nil {
			t.Fatalf("expected identical concurrent target to succeed, got %v", err)
		}
		var afterSt unix.Stat_t
		if err := unix.Lstat(filepath.Join(dir, targetName), &afterSt); err != nil || afterSt.Ino != beforeSt.Ino {
			t.Fatalf("identical target inode was unexpectedly replaced: before=%d after=%d err=%v", beforeSt.Ino, afterSt.Ino, err)
		}
	})

	t.Run("target absent -> publishes with Nlink == 1 and removes temp name", func(t *testing.T) {
		tmpName := ".plugin-migrate-file-fresh"
		targetName := "plugin-fresh.so"
		payload := []byte("fresh-payload")
		if err := os.WriteFile(filepath.Join(dir, tmpName), payload, 0o600); err != nil {
			t.Fatal(err)
		}
		if err := publishPluginTempFileFD(dirFD, tmpName, targetName, digestOf(payload), uint64(dirSt.Dev), nil); err != nil {
			t.Fatalf("publishPluginTempFileFD fresh: %v", err)
		}
		var st unix.Stat_t
		if err := unix.Lstat(filepath.Join(dir, targetName), &st); err != nil || st.Nlink != 1 {
			t.Fatalf("published target stat mismatch: st=%+v err=%v", st, err)
		}
		if _, err := os.Lstat(filepath.Join(dir, tmpName)); !os.IsNotExist(err) {
			t.Fatalf("temp file should have been unlinked after linkat: err=%v", err)
		}
	})
}

func TestMigrateLegacyPluginsJSONConfigAndStartProcessHook(t *testing.T) {
	f, r, destRoot := destinationFixture(t)
	r = newManagedRequest(r)
	if _, err := f.starter.StageDestination(t.Context(), r); err != nil {
		t.Fatalf("StageDestination: %v", err)
	}

	legacyDir := f.starter.destination.legacyPluginDir()
	targetDir := f.starter.destination.pluginDir()
	if err := os.MkdirAll(legacyDir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(legacyDir, "sample.so"), []byte("json-migrated"), 0o644); err != nil {
		t.Fatal(err)
	}

	// Simulate JSON-formatted destination/config.yaml staged before relocation.
	configPath := filepath.Join(destRoot, "config.yaml")
	raw, err := os.ReadFile(configPath)
	if err != nil {
		t.Fatal(err)
	}
	legacyJSON := strings.Replace(string(raw), targetDir, legacyDir, 1)
	if err := os.WriteFile(configPath, []byte(legacyJSON), 0o600); err != nil {
		t.Fatal(err)
	}

	// Calling startProcess triggers pre-spawn migration automatically.
	if _, err := f.starter.startProcess(t.Context(), f.starter.executable); err != nil {
		t.Fatalf("startProcess: %v", err)
	}
	got, err := os.ReadFile(filepath.Join(targetDir, "sample.so"))
	if err != nil || string(got) != "json-migrated" {
		t.Fatalf("expected migrated sample.so, got %q err=%v", got, err)
	}
	updated, err := os.ReadFile(configPath)
	if err != nil {
		t.Fatal(err)
	}
	var parsed map[string]any
	if err := json.Unmarshal(updated, &parsed); err != nil {
		if yErr := yaml.Unmarshal(updated, &parsed); yErr != nil {
			t.Fatalf("updated config failed both JSON (%v) and YAML (%v) parse:\n%s", err, yErr, updated)
		}
	}
	if parsed["plugins"].(map[string]any)["dir"] != targetDir {
		t.Fatalf("expected plugins.dir=%q, got %#v", targetDir, parsed["plugins"])
	}
}

func TestMigrateLegacyPluginsEnforcesLauncherGatewayDepthBoundary(t *testing.T) {
	// Gateway depth budget matches prepare.go (maxGatewayWalkDepth = 16):
	// gateway=0, gateway/plugins=1, d1..d14 = 2..15, leaf file at depth 16 -> ALLOWED.
	// d1..d15 = 2..16, leaf file at depth 17 -> REFUSED before publishing config.yaml.
	t.Run("depth 16 regular file succeeds", func(t *testing.T) {
		f, r, destRoot := destinationFixture(t)
		r = newManagedRequest(r)
		if _, err := f.starter.StageDestination(t.Context(), r); err != nil {
			t.Fatal(err)
		}
		legacyDir := f.starter.destination.legacyPluginDir()
		targetDir := f.starter.destination.pluginDir()
		nested := legacyDir
		for i := 0; i < 14; i++ {
			nested = filepath.Join(nested, "d")
		}
		if err := os.MkdirAll(nested, 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(nested, "ok.so"), []byte("depth16"), 0o644); err != nil {
			t.Fatal(err)
		}
		configPath := filepath.Join(destRoot, "config.yaml")
		raw, _ := os.ReadFile(configPath)
		_ = os.WriteFile(configPath, []byte(strings.Replace(string(raw), targetDir, legacyDir, 1)), 0o600)

		if err := f.starter.destination.migrateLegacyPluginsIfNeeded(); err != nil {
			t.Fatalf("expected depth 16 file to migrate cleanly, got %v", err)
		}
	})

	t.Run("depth 17 regular file is refused before config publish", func(t *testing.T) {
		f, r, destRoot := destinationFixture(t)
		r = newManagedRequest(r)
		if _, err := f.starter.StageDestination(t.Context(), r); err != nil {
			t.Fatal(err)
		}
		legacyDir := f.starter.destination.legacyPluginDir()
		targetDir := f.starter.destination.pluginDir()
		nested := legacyDir
		for i := 0; i < 15; i++ {
			nested = filepath.Join(nested, "d")
		}
		if err := os.MkdirAll(nested, 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(nested, "too-deep.so"), []byte("depth17"), 0o644); err != nil {
			t.Fatal(err)
		}
		configPath := filepath.Join(destRoot, "config.yaml")
		raw, _ := os.ReadFile(configPath)
		_ = os.WriteFile(configPath, []byte(strings.Replace(string(raw), targetDir, legacyDir, 1)), 0o600)

		if err := f.starter.destination.migrateLegacyPluginsIfNeeded(); !errors.Is(err, ErrPersistenceUnavailable) {
			t.Fatalf("expected ErrPersistenceUnavailable for depth 17 entry, got %v", err)
		}
		after, _ := os.ReadFile(configPath)
		if !strings.Contains(string(after), legacyDir) {
			t.Fatalf("config was rewritten despite depth refusal: %s", after)
		}
	})
}

func TestMigrateLegacyPluginsRefusesUntrustedTreesFIFOsAndAmbiguousYAML(t *testing.T) {
	t.Run("FIFO in legacy plugin tree fails promptly without blocking", func(t *testing.T) {
		f, r, destRoot := destinationFixture(t)
		r = newManagedRequest(r)
		if _, err := f.starter.StageDestination(t.Context(), r); err != nil {
			t.Fatal(err)
		}
		legacyDir := f.starter.destination.legacyPluginDir()
		targetDir := f.starter.destination.pluginDir()
		if err := os.MkdirAll(legacyDir, 0o700); err != nil {
			t.Fatal(err)
		}
		if err := unix.Mkfifo(filepath.Join(legacyDir, "trap.fifo"), 0o600); err != nil {
			t.Fatal(err)
		}
		configPath := filepath.Join(destRoot, "config.yaml")
		raw, _ := os.ReadFile(configPath)
		_ = os.WriteFile(configPath, []byte(strings.Replace(string(raw), targetDir, legacyDir, 1)), 0o600)

		done := make(chan error, 1)
		go func() {
			done <- f.starter.destination.migrateLegacyPluginsIfNeeded()
		}()
		select {
		case err := <-done:
			if !errors.Is(err, ErrPersistenceUnavailable) {
				t.Fatalf("expected ErrPersistenceUnavailable for legacy FIFO, got %v", err)
			}
		case <-time.After(2 * time.Second):
			t.Fatal("migration blocked on FIFO in legacy plugin tree")
		}
		after, _ := os.ReadFile(configPath)
		if !strings.Contains(string(after), legacyDir) {
			t.Fatalf("config modified despite FIFO refusal: %s", after)
		}
	})

	t.Run("FIFO at target plugin path fails promptly without blocking", func(t *testing.T) {
		f, r, destRoot := destinationFixture(t)
		r = newManagedRequest(r)
		if _, err := f.starter.StageDestination(t.Context(), r); err != nil {
			t.Fatal(err)
		}
		legacyDir := f.starter.destination.legacyPluginDir()
		targetDir := f.starter.destination.pluginDir()
		if err := os.MkdirAll(legacyDir, 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(legacyDir, "plugin.so"), []byte("payload"), 0o644); err != nil {
			t.Fatal(err)
		}
		if err := unix.Mkfifo(filepath.Join(targetDir, "plugin.so"), 0o600); err != nil {
			t.Fatal(err)
		}
		configPath := filepath.Join(destRoot, "config.yaml")
		raw, _ := os.ReadFile(configPath)
		_ = os.WriteFile(configPath, []byte(strings.Replace(string(raw), targetDir, legacyDir, 1)), 0o600)

		done := make(chan error, 1)
		go func() {
			done <- f.starter.destination.migrateLegacyPluginsIfNeeded()
		}()
		select {
		case err := <-done:
			if !errors.Is(err, ErrPersistenceUnavailable) {
				t.Fatalf("expected ErrPersistenceUnavailable for target FIFO, got %v", err)
			}
		case <-time.After(2 * time.Second):
			t.Fatal("migration blocked on FIFO at target plugin path")
		}
	})

	t.Run("symlink inside legacy plugin tree", func(t *testing.T) {
		f, r, destRoot := destinationFixture(t)
		r = newManagedRequest(r)
		if _, err := f.starter.StageDestination(t.Context(), r); err != nil {
			t.Fatal(err)
		}
		legacyDir := f.starter.destination.legacyPluginDir()
		targetDir := f.starter.destination.pluginDir()
		if err := os.MkdirAll(legacyDir, 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.Symlink("/etc/passwd", filepath.Join(legacyDir, "escape.so")); err != nil {
			t.Fatal(err)
		}
		configPath := filepath.Join(destRoot, "config.yaml")
		raw, _ := os.ReadFile(configPath)
		_ = os.WriteFile(configPath, []byte(strings.Replace(string(raw), targetDir, legacyDir, 1)), 0o600)

		if err := f.starter.destination.migrateLegacyPluginsIfNeeded(); !errors.Is(err, ErrPersistenceUnavailable) {
			t.Fatalf("expected ErrPersistenceUnavailable for symlink, got %v", err)
		}
		after, _ := os.ReadFile(configPath)
		if !strings.Contains(string(after), legacyDir) {
			t.Fatalf("config was modified despite refused migration: %s", after)
		}
	})

	t.Run("hardlink inside legacy plugin tree", func(t *testing.T) {
		f, r, destRoot := destinationFixture(t)
		r = newManagedRequest(r)
		if _, err := f.starter.StageDestination(t.Context(), r); err != nil {
			t.Fatal(err)
		}
		legacyDir := f.starter.destination.legacyPluginDir()
		targetDir := f.starter.destination.pluginDir()
		if err := os.MkdirAll(legacyDir, 0o700); err != nil {
			t.Fatal(err)
		}
		orig := filepath.Join(legacyDir, "a.so")
		if err := os.WriteFile(orig, []byte("payload"), 0o644); err != nil {
			t.Fatal(err)
		}
		if err := os.Link(orig, filepath.Join(legacyDir, "b.so")); err != nil {
			t.Fatal(err)
		}
		configPath := filepath.Join(destRoot, "config.yaml")
		raw, _ := os.ReadFile(configPath)
		_ = os.WriteFile(configPath, []byte(strings.Replace(string(raw), targetDir, legacyDir, 1)), 0o600)

		if err := f.starter.destination.migrateLegacyPluginsIfNeeded(); !errors.Is(err, ErrPersistenceUnavailable) {
			t.Fatalf("expected ErrPersistenceUnavailable for hardlink, got %v", err)
		}
	})

	t.Run("conflicting file already in target dir", func(t *testing.T) {
		f, r, destRoot := destinationFixture(t)
		r = newManagedRequest(r)
		if _, err := f.starter.StageDestination(t.Context(), r); err != nil {
			t.Fatal(err)
		}
		legacyDir := f.starter.destination.legacyPluginDir()
		targetDir := f.starter.destination.pluginDir()
		if err := os.MkdirAll(legacyDir, 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(legacyDir, "conflict.so"), []byte("old-bytes"), 0o644); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(targetDir, "conflict.so"), []byte("new-bytes"), 0o644); err != nil {
			t.Fatal(err)
		}
		configPath := filepath.Join(destRoot, "config.yaml")
		raw, _ := os.ReadFile(configPath)
		_ = os.WriteFile(configPath, []byte(strings.Replace(string(raw), targetDir, legacyDir, 1)), 0o600)

		if err := f.starter.destination.migrateLegacyPluginsIfNeeded(); !errors.Is(err, ErrPersistenceUnavailable) {
			t.Fatalf("expected ErrPersistenceUnavailable for conflicting target file, got %v", err)
		}
	})

	t.Run("duplicate keys, YAML merges, aliases, and multi-doc streams rejected when migrating", func(t *testing.T) {
		badDocs := map[string]string{
			"duplicate plugins key":   "plugins:\n  dir: \"/a\"\nplugins:\n  dir: \"/a\"\n",
			"duplicate dir key":       "plugins:\n  dir: \"/a\"\n  dir: \"/a\"\n",
			"unrelated duplicate key": "server:\n  port: 8317\n  port: 8318\nplugins:\n  dir: \"/a\"\n",
			"yaml merge key":          "defaults: &d\n  dir: \"/a\"\nplugins:\n  <<: *d\n",
			"anchored dir with alias": "plugins:\n  dir: &p \"/a\"\nother:\n  mirror: *p\n",
			"multi-document yaml":     "plugins:\n  dir: \"/a\"\n---\nplugins:\n  dir: \"/a\"\n",
		}
		for name, doc := range badDocs {
			if _, _, err := rewriteLegacyPluginDirConfig([]byte(doc), "/a", "/b"); !errors.Is(err, ErrPersistenceUnavailable) {
				t.Fatalf("%s: expected ErrPersistenceUnavailable, got %v", name, err)
			}
		}
	})

	t.Run("unrelated plugins.dir and canonical configs with aliases are untouched", func(t *testing.T) {
		for name, doc := range map[string]string{
			"custom dir": "plugins:\n  enabled: true\n  dir: \"/custom/plugins\"\n",
			"canonical dir with unrelated anchor and alias": "shared: &s\n  timeout: 15\nclient:\n  cfg: *s\nplugins:\n  enabled: true\n  dir: \"/b\"\n",
		} {
			updated, changed, err := rewriteLegacyPluginDirConfig([]byte(doc), "/a", "/b")
			if err != nil || changed || updated != nil {
				t.Fatalf("%s: expected untouched no-op, got changed=%v err=%v", name, changed, err)
			}
		}
	})
}
