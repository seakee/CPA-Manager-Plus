package config

import (
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"testing"
	"time"
)

func TestInspectionConfigStrictMissingMalformedAndExistingPaths(t *testing.T) {
	clearConfigEnv(t)
	dir := t.TempDir()
	path := filepath.Join(dir, "config.json")
	t.Setenv(configEnvKey, path)
	if _, err := LoadForInspection(); err == nil {
		t.Fatal("missing explicit config accepted")
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatal("inspection created config")
	}
	for _, test := range []struct {
		raw       string
		wantError bool
	}{
		{`{broken`, true}, {`{"dataDir":"owned"}`, false}, {`{"cpaUpstreamUrl":"https://owned.invalid"}`, false},
		{`{"retiredSource":{"managementKey":"owned"}}`, false},
	} {
		if err := os.WriteFile(path, []byte(test.raw), 0600); err != nil {
			t.Fatal(err)
		}
		_, err := LoadForInspection()
		if (err != nil) != test.wantError {
			t.Fatalf("error=%v", err)
		}
		after, err := os.ReadFile(path)
		if err != nil || string(after) != test.raw {
			t.Fatal("inspection changed config")
		}
	}
}

func TestInspectionLocationsIgnoreRuntimeEnvironmentAndNeverReadSecrets(t *testing.T) {
	clearConfigEnv(t)
	dir := t.TempDir()
	path := filepath.Join(dir, "config.json")
	if err := os.WriteFile(path, []byte(`{"dataDir":"source-data","dataKeyPath":"source.key","managementKeyFile":"unused-secret"}`), 0600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("USAGE_DATA_DIR", filepath.Join(dir, "unrelated-runtime"))
	t.Setenv("CPA_MANAGER_DATA_KEY", "UNRELATED_SECRET")
	cfg, err := ResolveInspectionLocations(path, filepath.Join(dir, "usage.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	if cfg.DataKey != "" || cfg.ManagementKey != "" || cfg.DataKeyPath != filepath.Join(dir, "source.key") || cfg.UsageArchiveDir != filepath.Join(dir, "source-data", "usage-archives") {
		t.Fatal("source paths consumed runtime credentials or overrides")
	}
}

func TestConfigRejectsSymbolicLinksBeforeParsing(t *testing.T) {
	for _, targetKind := range []string{"valid", "malformed", "missing"} {
		t.Run(targetKind, func(t *testing.T) {
			clearConfigEnv(t)
			dir := t.TempDir()
			target := filepath.Join(dir, "target.json")
			raw := `{"dataDir":"."}`
			if targetKind == "malformed" {
				raw = `{broken`
			}
			if targetKind != "missing" {
				if err := os.WriteFile(target, []byte(raw), 0600); err != nil {
					t.Fatal(err)
				}
			}
			path := filepath.Join(dir, "config.json")
			if err := os.Symlink(target, path); err != nil {
				t.Fatal(err)
			}
			t.Setenv(configEnvKey, path)
			for _, load := range []func() (Config, error){LoadForInspection, Load, func() (Config, error) {
				return ResolveInspectionLocations(path, filepath.Join(dir, "usage.sqlite"))
			}} {
				if _, err := load(); err == nil || !strings.Contains(err.Error(), "config is not a regular file") {
					t.Fatalf("config link was followed before rejection: %v", err)
				}
			}
			if targetKind == "missing" {
				if _, err := os.Lstat(target); !os.IsNotExist(err) {
					t.Fatal("config link created its missing target")
				}
			} else if after, err := os.ReadFile(target); err != nil || string(after) != raw {
				t.Fatal("config link rejection changed target")
			}
		})
	}
}

func TestInspectionDefaultKeyLocationMatchesSourceConfig(t *testing.T) {
	clearConfigEnv(t)
	dir := t.TempDir()
	path := filepath.Join(dir, "config.json")
	if err := os.WriteFile(path, []byte(`{"dbPath":"custom/usage.sqlite"}`), 0600); err != nil {
		t.Fatal(err)
	}
	t.Setenv(configEnvKey, path)
	source, err := LoadForInspection()
	if err != nil {
		t.Fatal(err)
	}
	inspection, err := ResolveInspectionLocations(path, source.DBPath)
	if err != nil {
		t.Fatal(err)
	}
	if inspection.DataKeyPath != source.DataKeyPath || inspection.UsageArchiveDir != source.UsageArchiveDir {
		t.Fatalf("source key/archive=%s/%s inspection=%s/%s", source.DataKeyPath, source.UsageArchiveDir, inspection.DataKeyPath, inspection.UsageArchiveDir)
	}
}

func TestLoadCreatesDefaultConfig(t *testing.T) {
	clearConfigEnv(t)
	dir := t.TempDir()
	configPath := filepath.Join(dir, "config.json")
	t.Setenv(configEnvKey, configPath)

	cfg, err := Load()
	if err != nil {
		t.Fatalf("Load() error = %v", err)
	}
	if cfg.HTTPAddr != "0.0.0.0:18317" {
		t.Fatalf("HTTPAddr = %q", cfg.HTTPAddr)
	}
	if want := filepath.Join(dir, "data", "usage.sqlite"); cfg.DBPath != want {
		t.Fatalf("DBPath = %q, want %q", cfg.DBPath, want)
	}
	if !cfg.DashboardHourlyRollupEnabled {
		t.Fatal("DashboardHourlyRollupEnabled = false by default")
	}
	if want := filepath.Join(dir, "data", "usage-archives"); cfg.UsageArchiveDir != want {
		t.Fatalf("UsageArchiveDir = %q, want %q", cfg.UsageArchiveDir, want)
	}
	if cfg.UsageImportChunkBytes != DefaultUsageImportChunkBytes ||
		cfg.UsageImportDiskQuotaBytes != DefaultUsageImportDiskQuotaBytes ||
		cfg.UsageImportMaxSessions != DefaultUsageImportMaxSessions ||
		cfg.UsageImportSessionTTL != DefaultUsageImportSessionTTL ||
		cfg.UsageArchiveRetentionEnabled || cfg.UsageArchiveRetentionDays != DefaultUsageArchiveRetentionDays {
		t.Fatalf("usage import defaults = %#v", cfg)
	}

	data, err := os.ReadFile(configPath)
	if err != nil {
		t.Fatalf("read generated config: %v", err)
	}
	if !strings.Contains(string(data), `"dataDir": "./data"`) {
		t.Fatalf("generated config does not contain relative dataDir: %s", data)
	}
}

func TestLoadWithoutCreatingDefaultDoesNotCreateConfig(t *testing.T) {
	clearConfigEnv(t)
	dir := t.TempDir()
	configPath := filepath.Join(dir, "config.json")
	t.Setenv(configEnvKey, configPath)

	cfg, err := LoadWithoutCreatingDefault()
	if err != nil {
		t.Fatalf("LoadWithoutCreatingDefault() error = %v", err)
	}
	if want := filepath.Join(dir, "data", "usage.sqlite"); cfg.DBPath != want {
		t.Fatalf("DBPath = %q, want %q", cfg.DBPath, want)
	}
	if _, err := os.Stat(configPath); !os.IsNotExist(err) {
		t.Fatalf("config file exists or stat failed: %v", err)
	}
}

func TestLoadReadsConfigAndResolvesRelativePaths(t *testing.T) {
	clearConfigEnv(t)
	dir := t.TempDir()
	configPath := filepath.Join(dir, "config.json")
	secretPath := filepath.Join(dir, "secret.txt")
	if err := os.WriteFile(secretPath, []byte("secret-value\n"), 0o600); err != nil {
		t.Fatalf("write secret: %v", err)
	}
	if err := os.WriteFile(configPath, []byte(`{
  "httpAddr": "127.0.0.1:19000",
  "dataDir": "state",
  "cpaUpstreamUrl": "http://cpa.local:8317",
  "managementKeyFile": "secret.txt",
  "collectorMode": "http",
  "queue": "custom-usage",
  "popSide": "left",
  "batchSize": 7,
	  "pollIntervalMs": 250,
	  "queryLimit": 900,
	  "pprofAddr": "127.0.0.1:6060",
	  "panelPath": "panel.html",
  "corsOrigins": ["http://panel.local"],
  "tlsSkipVerify": true,
  "quotaCooldownEnabled": true,
	  "accountActionsEnabled": true,
	  "accountActionsAutoDisable": true,
	  "usageImportChunkBytes": 1048576,
	  "usageImportDiskQuotaBytes": 1073741824,
	  "usageImportMaxSessions": 3,
	  "usageImportSessionTTLMinutes": 120,
	  "usageArchiveRetentionEnabled": true,
	  "usageArchiveRetentionDays": 45
}`), 0o644); err != nil {
		t.Fatalf("write config: %v", err)
	}
	t.Setenv(configEnvKey, configPath)

	cfg, err := Load()
	if err != nil {
		t.Fatalf("Load() error = %v", err)
	}
	if cfg.HTTPAddr != "127.0.0.1:19000" {
		t.Fatalf("HTTPAddr = %q", cfg.HTTPAddr)
	}
	if want := filepath.Join(dir, "state", "usage.sqlite"); cfg.DBPath != want {
		t.Fatalf("DBPath = %q, want %q", cfg.DBPath, want)
	}
	if cfg.CPAUpstreamURL != "http://cpa.local:8317" {
		t.Fatalf("CPAUpstreamURL = %q", cfg.CPAUpstreamURL)
	}
	if cfg.ManagementKey != "secret-value" {
		t.Fatalf("ManagementKey = %q", cfg.ManagementKey)
	}
	if cfg.CollectorMode != "http" || cfg.Queue != "custom-usage" || cfg.PopSide != "left" {
		t.Fatalf("collector config = %#v", cfg)
	}
	if cfg.BatchSize != 7 || cfg.PollInterval != 250*time.Millisecond || cfg.QueryLimit != 900 {
		t.Fatalf("numeric config = %#v", cfg)
	}
	if cfg.PprofAddr != "127.0.0.1:6060" {
		t.Fatalf("PprofAddr = %q", cfg.PprofAddr)
	}
	if want := filepath.Join(dir, "panel.html"); cfg.PanelPath != want {
		t.Fatalf("PanelPath = %q, want %q", cfg.PanelPath, want)
	}
	if len(cfg.CORSOrigins) != 1 || cfg.CORSOrigins[0] != "http://panel.local" {
		t.Fatalf("CORSOrigins = %#v", cfg.CORSOrigins)
	}
	if !cfg.TLSSkipVerify {
		t.Fatal("TLSSkipVerify = false")
	}
	if !cfg.QuotaCooldownEnabled {
		t.Fatal("QuotaCooldownEnabled = false")
	}
	if !cfg.AccountActionsEnabled {
		t.Fatal("AccountActionsEnabled = false")
	}
	if !cfg.AccountActionsAutoDisable {
		t.Fatal("AccountActionsAutoDisable = false")
	}
	if cfg.UsageImportChunkBytes != 1048576 || cfg.UsageImportDiskQuotaBytes != 1073741824 ||
		cfg.UsageImportMaxSessions != 3 || cfg.UsageImportSessionTTL != 2*time.Hour {
		t.Fatalf("usage import config = %#v", cfg)
	}
	if !cfg.UsageArchiveRetentionEnabled || cfg.UsageArchiveRetentionDays != 45 {
		t.Fatalf("usage archive retention config = %#v", cfg)
	}
	if want := filepath.Join(dir, "state", "usage-archives"); cfg.UsageArchiveDir != want {
		t.Fatalf("UsageArchiveDir = %q, want %q", cfg.UsageArchiveDir, want)
	}
}

func TestLoadEnvOverridesConfig(t *testing.T) {
	clearConfigEnv(t)
	dir := t.TempDir()
	configPath := filepath.Join(dir, "config.json")
	if err := os.WriteFile(configPath, []byte(`{
  "httpAddr": "127.0.0.1:19000",
  "dataDir": "state",
  "managementKeyFile": "secret.txt",
  "batchSize": 7
}`), 0o644); err != nil {
		t.Fatalf("write config: %v", err)
	}
	t.Setenv(configEnvKey, configPath)
	t.Setenv("HTTP_ADDR", "127.0.0.1:19001")
	t.Setenv("USAGE_DATA_DIR", filepath.Join(dir, "env-data"))
	t.Setenv("CPA_MANAGEMENT_KEY", "env-secret")
	t.Setenv("USAGE_BATCH_SIZE", "12")
	t.Setenv("CPA_MANAGER_PPROF_ADDR", "[::1]:6061")
	t.Setenv("USAGE_DASHBOARD_HOURLY_ROLLUP_ENABLED", "false")
	t.Setenv("USAGE_IMPORT_CHUNK_BYTES", "2097152")
	t.Setenv("USAGE_IMPORT_DISK_QUOTA_BYTES", "2147483648")
	t.Setenv("USAGE_IMPORT_MAX_SESSIONS", "4")
	t.Setenv("USAGE_IMPORT_SESSION_TTL_MINUTES", "30")
	t.Setenv("CPAMP_RUNTIME_URL", "http://cpamp-runtime:9081")
	t.Setenv("CPAMP_RUNTIME_TOKEN_FILE", "/run/cpamp/runtime-secret/token")
	t.Setenv("USAGE_ARCHIVE_RETENTION_ENABLED", "true")
	t.Setenv("USAGE_ARCHIVE_RETENTION_DAYS", "60")

	cfg, err := Load()
	if err != nil {
		t.Fatalf("Load() error = %v", err)
	}
	if cfg.HTTPAddr != "127.0.0.1:19001" {
		t.Fatalf("HTTPAddr = %q", cfg.HTTPAddr)
	}
	if want := filepath.Join(dir, "env-data", "usage.sqlite"); cfg.DBPath != want {
		t.Fatalf("DBPath = %q, want %q", cfg.DBPath, want)
	}
	if cfg.ManagementKey != "env-secret" {
		t.Fatalf("ManagementKey = %q", cfg.ManagementKey)
	}
	if cfg.BatchSize != 12 {
		t.Fatalf("BatchSize = %d", cfg.BatchSize)
	}
	if cfg.PprofAddr != "[::1]:6061" {
		t.Fatalf("PprofAddr = %q", cfg.PprofAddr)
	}
	if cfg.DashboardHourlyRollupEnabled {
		t.Fatal("DashboardHourlyRollupEnabled = true, want false")
	}
	if cfg.UsageImportChunkBytes != 2097152 || cfg.UsageImportDiskQuotaBytes != 2147483648 ||
		cfg.UsageImportMaxSessions != 4 || cfg.UsageImportSessionTTL != 30*time.Minute {
		t.Fatalf("usage import env config = %#v", cfg)
	}
	if !cfg.EmbeddedRuntimeConfigured() || cfg.RuntimeURL != "http://cpamp-runtime:9081" ||
		cfg.RuntimeTokenFile != "/run/cpamp/runtime-secret/token" {
		t.Fatalf("embedded Runtime config = %#v", cfg)
	}
	if !cfg.UsageArchiveRetentionEnabled || cfg.UsageArchiveRetentionDays != 60 {
		t.Fatalf("usage archive retention env config = %#v", cfg)
	}
	if want := filepath.Join(dir, "env-data", "usage-archives"); cfg.UsageArchiveDir != want {
		t.Fatalf("UsageArchiveDir = %q, want %q", cfg.UsageArchiveDir, want)
	}
}

func TestLoadRejectsInvalidUsageArchiveRetentionDays(t *testing.T) {
	for _, test := range []struct {
		name  string
		value string
	}{
		{name: "zero", value: "0"},
		{name: "negative", value: "-1"},
		{name: "not an integer", value: "thirty"},
		{name: "integer overflow", value: "9223372036854775808"},
		{name: "duration overflow", value: strconv.FormatInt(maxUsageArchiveRetentionDays+1, 10)},
	} {
		t.Run("environment/"+test.name, func(t *testing.T) {
			clearConfigEnv(t)
			dir := t.TempDir()
			t.Setenv(configEnvKey, filepath.Join(dir, "missing-config.json"))
			t.Setenv("USAGE_ARCHIVE_RETENTION_ENABLED", "true")
			t.Setenv("USAGE_ARCHIVE_RETENTION_DAYS", test.value)
			if _, err := LoadWithoutCreatingDefault(); err == nil {
				t.Fatalf("retention days %q unexpectedly loaded", test.value)
			}
		})
	}

	for _, test := range []struct {
		name  string
		value string
	}{
		{name: "zero", value: "0"},
		{name: "negative", value: "-1"},
		{name: "duration overflow", value: strconv.FormatInt(maxUsageArchiveRetentionDays+1, 10)},
	} {
		t.Run("config/"+test.name, func(t *testing.T) {
			clearConfigEnv(t)
			dir := t.TempDir()
			configPath := filepath.Join(dir, "config.json")
			contents := `{"usageArchiveRetentionEnabled":true,"usageArchiveRetentionDays":` + test.value + `}`
			if err := os.WriteFile(configPath, []byte(contents), 0o600); err != nil {
				t.Fatalf("write config: %v", err)
			}
			t.Setenv(configEnvKey, configPath)
			if _, err := Load(); err == nil {
				t.Fatalf("retention days %q unexpectedly loaded", test.value)
			}
		})
	}
}

func TestLoadRetentionDaysEnvironmentOverridesInvalidFileValue(t *testing.T) {
	clearConfigEnv(t)
	dir := t.TempDir()
	configPath := filepath.Join(dir, "config.json")
	if err := os.WriteFile(configPath, []byte(`{"usageArchiveRetentionEnabled":true,"usageArchiveRetentionDays":0}`), 0o600); err != nil {
		t.Fatalf("write config: %v", err)
	}
	t.Setenv(configEnvKey, configPath)
	t.Setenv("USAGE_ARCHIVE_RETENTION_DAYS", "45")

	cfg, err := Load()
	if err != nil {
		t.Fatalf("load overridden retention days: %v", err)
	}
	if !cfg.UsageArchiveRetentionEnabled || cfg.UsageArchiveRetentionDays != 45 {
		t.Fatalf("overridden retention config = %#v", cfg)
	}
}

func TestLoadCustomDBPathSuppliesArchiveDirectoryWithoutMovingDataKey(t *testing.T) {
	t.Run("environment", func(t *testing.T) {
		clearConfigEnv(t)
		dir := t.TempDir()
		t.Setenv(configEnvKey, filepath.Join(dir, "missing-config.json"))
		customDB := filepath.Join(dir, "custom", "history.sqlite")
		t.Setenv("USAGE_DB_PATH", customDB)

		cfg, err := LoadWithoutCreatingDefault()
		if err != nil {
			t.Fatalf("load environment DB path: %v", err)
		}
		wantDataDir := filepath.Join(dir, "data")
		if cfg.DBPath != customDB || cfg.DataDir != wantDataDir {
			t.Fatalf("custom environment DB config = %#v", cfg)
		}
		if want := filepath.Join(wantDataDir, "data.key"); cfg.DataKeyPath != want {
			t.Fatalf("DataKeyPath = %q, want %q", cfg.DataKeyPath, want)
		}
		if want := filepath.Join(filepath.Dir(customDB), "usage-archives"); cfg.UsageArchiveDir != want {
			t.Fatalf("UsageArchiveDir = %q, want %q", cfg.UsageArchiveDir, want)
		}
	})

	t.Run("config file", func(t *testing.T) {
		clearConfigEnv(t)
		dir := t.TempDir()
		configPath := filepath.Join(dir, "config.json")
		if err := os.WriteFile(configPath, []byte(`{"dbPath":"state/history.sqlite"}`), 0o600); err != nil {
			t.Fatalf("write config: %v", err)
		}
		t.Setenv(configEnvKey, configPath)

		cfg, err := Load()
		if err != nil {
			t.Fatalf("load config DB path: %v", err)
		}
		wantDB := filepath.Join(dir, "state", "history.sqlite")
		wantDataDir := filepath.Join(dir, "data")
		if cfg.DBPath != wantDB || cfg.DataDir != wantDataDir {
			t.Fatalf("custom config DB config = %#v", cfg)
		}
		if want := filepath.Join(wantDataDir, "data.key"); cfg.DataKeyPath != want {
			t.Fatalf("DataKeyPath = %q, want %q", cfg.DataKeyPath, want)
		}
		if want := filepath.Join(filepath.Dir(wantDB), "usage-archives"); cfg.UsageArchiveDir != want {
			t.Fatalf("UsageArchiveDir = %q, want %q", cfg.UsageArchiveDir, want)
		}
	})

}

func TestNormalizeCollectorMode(t *testing.T) {
	cases := []struct {
		input string
		want  string
	}{
		{"", "auto"},
		{"AUTO", "auto"},
		{"http", "http"},
		{"HTTP", "http"},
		{"resp", "resp"},
		{"subscribe", "subscribe"},
		{" Subscribe ", "subscribe"},
		{"unknown", "auto"},
	}
	for _, tc := range cases {
		if got := normalizeCollectorMode(tc.input); got != tc.want {
			t.Errorf("normalizeCollectorMode(%q) = %q, want %q", tc.input, got, tc.want)
		}
	}
}

func TestTrustedSupervisorRootsMatchesDeploymentLayouts(t *testing.T) {
	clearConfigEnv(t)
	if runtime.GOOS == "windows" {
		for name, cfg := range map[string]Config{
			"empty":        {},
			"posix-data":   {DataDir: "/data"},
			"drive-volume": {DataDir: `C:\ProgramData\cpa-manager-plus\data`},
			"unc-volume":   {DataDir: `\\server\share\cpa-manager-plus\data`},
		} {
			if got := cfg.TrustedSupervisorRoots(); len(got) != 0 {
				t.Fatalf("windows %s roots = %v, want fail-closed empty slice", name, got)
			}
		}
		customRoot := t.TempDir()
		t.Setenv("USAGE_DATA_DIR", filepath.Join(customRoot, "data"))
		t.Setenv("CPAMP_RUNTIME_DATA_DIR", filepath.Join(customRoot, "rt-data"))
		t.Setenv("CPAMP_RUNTIME_JOURNAL_PATH", filepath.Join(customRoot, "custom-sup", "operations.sqlite"))
		loaded, err := LoadWithoutCreatingDefault()
		if err != nil {
			t.Fatalf("LoadWithoutCreatingDefault() error = %v", err)
		}
		if got := loaded.TrustedSupervisorRoots(); len(got) != 0 {
			t.Fatalf("windows env-configured roots = %v, want fail-closed empty slice", got)
		}
		return
	}

	if got := (Config{}).TrustedSupervisorRoots(); len(got) != 2 || got[0] != "/data/runtime/supervisor" || got[1] != "/runtime/supervisor" {
		t.Fatalf("empty DataDir roots = %v, want container defaults", got)
	}
	if got := (Config{DataDir: "/data"}).TrustedSupervisorRoots(); len(got) != 2 || got[0] != "/data/runtime/supervisor" || got[1] != "/runtime/supervisor" {
		t.Fatalf("/data DataDir roots = %v, want container defaults", got)
	}
	if got := (Config{DataDir: "/opt/cpa-manager-plus/data"}).TrustedSupervisorRoots(); len(got) != 1 || got[0] != "/opt/cpa-manager-plus/data/runtime/supervisor" {
		t.Fatalf("native /opt DataDir roots = %v, want [/opt/cpa-manager-plus/data/runtime/supervisor]", got)
	}
	if got := (Config{DataDir: "/var/lib/cpa-manager-plus"}).TrustedSupervisorRoots(); len(got) != 1 || got[0] != "/var/lib/cpa-manager-plus/runtime/supervisor" {
		t.Fatalf("custom DataDir roots = %v, want [/var/lib/cpa-manager-plus/runtime/supervisor]", got)
	}

	customRoot := t.TempDir()
	t.Setenv("USAGE_DATA_DIR", filepath.Join(customRoot, "data"))
	t.Setenv("CPAMP_RUNTIME_DATA_DIR", filepath.Join(customRoot, "rt-data"))
	loaded, err := LoadWithoutCreatingDefault()
	if err != nil {
		t.Fatalf("LoadWithoutCreatingDefault() error = %v", err)
	}
	wantRT := filepath.ToSlash(filepath.Join(customRoot, "rt-data", "supervisor"))
	if got := loaded.TrustedSupervisorRoots(); len(got) != 1 || got[0] != wantRT {
		t.Fatalf("CPAMP_RUNTIME_DATA_DIR roots = %v, want [%s]", got, wantRT)
	}

	t.Setenv("CPAMP_RUNTIME_JOURNAL_PATH", filepath.Join(customRoot, "custom-sup", "operations.sqlite"))
	loadedJournal, err := LoadWithoutCreatingDefault()
	if err != nil {
		t.Fatalf("LoadWithoutCreatingDefault() error = %v", err)
	}
	wantSup := filepath.ToSlash(filepath.Join(customRoot, "custom-sup"))
	if got := loadedJournal.TrustedSupervisorRoots(); len(got) != 1 || got[0] != wantSup {
		t.Fatalf("CPAMP_RUNTIME_JOURNAL_PATH roots = %v, want [%s]", got, wantSup)
	}
}

func TestCPAMPEnvPrecedenceAndLegacyFallback(t *testing.T) {
	clearConfigEnv(t)
	dir := t.TempDir()

	legacyCfgPath := filepath.Join(dir, "legacy-config.json")
	primaryCfgPath := filepath.Join(dir, "primary-config.json")
	if err := os.WriteFile(legacyCfgPath, []byte(`{"httpAddr":"127.0.0.1:19101"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(primaryCfgPath, []byte(`{"httpAddr":"127.0.0.1:19102"}`), 0o600); err != nil {
		t.Fatal(err)
	}

	legacyAdminFile := filepath.Join(dir, "legacy-admin.key")
	primaryAdminFile := filepath.Join(dir, "primary-admin.key")
	legacyDataFile := filepath.Join(dir, "legacy-data.key")
	primaryDataFile := filepath.Join(dir, "primary-data.key")
	for path, content := range map[string]string{
		legacyAdminFile:  "legacy-admin-from-file",
		primaryAdminFile: "primary-admin-from-file",
		legacyDataFile:   "legacy-data-from-file",
		primaryDataFile:  "primary-data-from-file",
	} {
		if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
			t.Fatal(err)
		}
	}

	// 1. Legacy CPA_MANAGER_* fallback works when CPAMP_* is unset.
	t.Setenv("CPA_MANAGER_CONFIG", legacyCfgPath)
	t.Setenv("CPA_MANAGER_ADMIN_KEY_FILE", legacyAdminFile)
	t.Setenv("CPA_MANAGER_DATA_KEY_FILE", legacyDataFile)
	t.Setenv("CPA_MANAGER_DATA_KEY_PATH", filepath.Join(dir, "legacy.data.key"))
	t.Setenv("CPA_MANAGER_PPROF_ADDR", "127.0.0.1:6061")

	cfg, err := LoadWithoutCreatingDefault()
	if err != nil {
		t.Fatalf("legacy fallback LoadWithoutCreatingDefault() error = %v", err)
	}
	if cfg.HTTPAddr != "127.0.0.1:19101" || cfg.AdminKey != "legacy-admin-from-file" || !cfg.AdminAuthorityConfigured ||
		cfg.DataKey != "legacy-data-from-file" || cfg.DataKeyPath != filepath.Join(dir, "legacy.data.key") ||
		cfg.PprofAddr != "127.0.0.1:6061" {
		t.Fatalf("unexpected legacy fallback config: %+v", cfg)
	}
	if got, err := InspectionConfigPath(); err != nil || got != legacyCfgPath {
		t.Fatalf("legacy InspectionConfigPath() = %q, %v; want %q", got, err, legacyCfgPath)
	}

	// Legacy inline beats legacy file.
	t.Setenv("CPA_MANAGER_ADMIN_KEY", "legacy-admin-inline")
	t.Setenv("CPA_MANAGER_DATA_KEY", "legacy-data-inline")
	cfg, err = LoadWithoutCreatingDefault()
	if err != nil {
		t.Fatalf("legacy inline LoadWithoutCreatingDefault() error = %v", err)
	}
	if cfg.AdminKey != "legacy-admin-inline" || cfg.DataKey != "legacy-data-inline" {
		t.Fatalf("unexpected legacy inline secrets: admin=%q data=%q", cfg.AdminKey, cfg.DataKey)
	}

	// 2. Primary CPAMP_* file/path/config overrides legacy CPA_MANAGER_* (including legacy inline).
	t.Setenv("CPAMP_CONFIG", primaryCfgPath)
	t.Setenv("CPAMP_ADMIN_KEY_FILE", primaryAdminFile)
	t.Setenv("CPAMP_DATA_KEY_FILE", primaryDataFile)
	t.Setenv("CPAMP_DATA_KEY_PATH", filepath.Join(dir, "primary.data.key"))
	t.Setenv("CPAMP_PPROF_ADDR", "127.0.0.1:6062")

	cfg, err = LoadWithoutCreatingDefault()
	if err != nil {
		t.Fatalf("primary file LoadWithoutCreatingDefault() error = %v", err)
	}
	if cfg.HTTPAddr != "127.0.0.1:19102" || cfg.AdminKey != "primary-admin-from-file" || !cfg.AdminAuthorityConfigured ||
		cfg.DataKey != "primary-data-from-file" || cfg.DataKeyPath != filepath.Join(dir, "primary.data.key") ||
		cfg.PprofAddr != "127.0.0.1:6062" {
		t.Fatalf("unexpected primary file config: %+v", cfg)
	}
	if got, err := InspectionConfigPath(); err != nil || got != primaryCfgPath {
		t.Fatalf("primary InspectionConfigPath() = %q, %v; want %q", got, err, primaryCfgPath)
	}

	// 3. Primary CPAMP_* inline beats primary CPAMP_* file.
	t.Setenv("CPAMP_ADMIN_KEY", "primary-admin-inline")
	t.Setenv("CPAMP_DATA_KEY", "primary-data-inline")
	cfg, err = LoadWithoutCreatingDefault()
	if err != nil {
		t.Fatalf("primary inline LoadWithoutCreatingDefault() error = %v", err)
	}
	if cfg.AdminKey != "primary-admin-inline" || cfg.DataKey != "primary-data-inline" {
		t.Fatalf("unexpected primary inline secrets: admin=%q data=%q", cfg.AdminKey, cfg.DataKey)
	}
}

func clearConfigEnv(t *testing.T) {
	t.Helper()
	for _, key := range []string{
		configEnvKey,
		legacyConfigEnvKey,
		"HTTP_ADDR",
		"USAGE_DATA_DIR",
		"USAGE_DB_PATH",
		"CPA_UPSTREAM_URL",
		"CPA_MANAGEMENT_KEY",
		"CPA_MANAGEMENT_KEY_FILE",
		"CPAMP_ADMIN_KEY",
		"CPAMP_ADMIN_KEY_FILE",
		"CPA_MANAGER_ADMIN_KEY",
		"CPA_MANAGER_ADMIN_KEY_FILE",
		"CPAMP_DATA_KEY",
		"CPAMP_DATA_KEY_FILE",
		"CPAMP_DATA_KEY_PATH",
		"CPA_MANAGER_DATA_KEY",
		"CPA_MANAGER_DATA_KEY_FILE",
		"CPA_MANAGER_DATA_KEY_PATH",
		"USAGE_COLLECTOR_MODE",
		"USAGE_RESP_QUEUE",
		"USAGE_RESP_POP_SIDE",
		"USAGE_BATCH_SIZE",
		"USAGE_POLL_INTERVAL_MS",
		"USAGE_QUERY_LIMIT",
		"CPAMP_PPROF_ADDR",
		"CPA_MANAGER_PPROF_ADDR",
		"USAGE_CORS_ORIGINS",
		"USAGE_RESP_TLS_SKIP_VERIFY",
		"USAGE_QUOTA_COOLDOWN_ENABLED",
		"USAGE_ACCOUNT_ACTIONS_ENABLED",
		"USAGE_ACCOUNT_ACTIONS_AUTO_DISABLE",
		"USAGE_DASHBOARD_HOURLY_ROLLUP_ENABLED",
		"USAGE_IMPORT_CHUNK_BYTES",
		"USAGE_IMPORT_DISK_QUOTA_BYTES",
		"USAGE_IMPORT_MAX_SESSIONS",
		"USAGE_IMPORT_SESSION_TTL_MINUTES",
		"CPAMP_RUNTIME_URL",
		"CPAMP_RUNTIME_TOKEN_FILE",
		"CPAMP_RUNTIME_DATA_DIR",
		"CPAMP_RUNTIME_JOURNAL_PATH",
		"USAGE_ARCHIVE_RETENTION_ENABLED",
		"USAGE_ARCHIVE_RETENTION_DAYS",

		"PANEL_PATH",
	} {
		t.Setenv(key, "")
	}
}
