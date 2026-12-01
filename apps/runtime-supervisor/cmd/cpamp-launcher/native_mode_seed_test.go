//go:build unix

package main

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"gopkg.in/yaml.v3"
)

func TestSeedNativeGatewayConfigRelocatesActualSeedWithLiteralPathsAndBindAddr(t *testing.T) {
	// Load the real shipped docker/runtime/config.v8.default.seed.yaml so any
	// drift in seed indentation or structure is caught immediately.
	seedPath := filepath.Join("..", "..", "..", "..", "docker", "runtime", "config.v8.default.seed.yaml")
	if _, err := os.Stat(seedPath); err != nil {
		t.Fatalf("expected shipped seed at %q: %v", seedPath, err)
	}

	dir := t.TempDir()
	// Include literal "$1" and "$HOME" segments to verify regexp expansion cannot
	// corrupt native filesystem paths.
	gatewayDir := filepath.Join(dir, "home$1$HOME", "runtime", "gateway")
	if err := os.MkdirAll(gatewayDir, 0o700); err != nil {
		t.Fatal(err)
	}
	configPath := filepath.Join(gatewayDir, "config.yaml")
	keyFile := filepath.Join(dir, "bootstrap.key")

	if err := seedNativeGatewayConfig(configPath, seedPath, gatewayDir, "127.0.0.1:18317", keyFile); err != nil {
		t.Fatalf("seedNativeGatewayConfig: %v", err)
	}

	raw, err := os.ReadFile(configPath)
	if err != nil {
		t.Fatal(err)
	}
	got := string(raw)
	if strings.Contains(got, `"/runtime/gateway/plugins"`) || strings.Contains(got, `"/runtime/gateway/auth"`) {
		t.Fatalf("container-hardcoded /runtime/gateway paths remained in native seed:\n%s", got)
	}

	var parsed struct {
		Server struct {
			Host string `yaml:"host"`
			Port int    `yaml:"port"`
		} `yaml:"server"`
		Access struct {
			APIKeys []string `yaml:"api-keys"`
		} `yaml:"access"`
		OAuth struct {
			AuthDir string `yaml:"auth-dir"`
		} `yaml:"oauth"`
		Plugins struct {
			Enabled bool   `yaml:"enabled"`
			Dir     string `yaml:"dir"`
		} `yaml:"plugins"`
	}
	if err := yaml.Unmarshal(raw, &parsed); err != nil {
		t.Fatalf("parse rendered native seed: %v\n%s", err, got)
	}

	if parsed.Server.Host != "127.0.0.1" || parsed.Server.Port != 18317 {
		t.Fatalf("expected server 127.0.0.1:18317, got %s:%d\n%s", parsed.Server.Host, parsed.Server.Port, got)
	}
	wantAuth := filepath.Join(gatewayDir, "auth")
	wantPlugins := filepath.Join(gatewayDir, "plugins")
	if parsed.OAuth.AuthDir != wantAuth {
		t.Fatalf("oauth.auth-dir = %q, want %q", parsed.OAuth.AuthDir, wantAuth)
	}
	if parsed.Plugins.Dir != wantPlugins {
		t.Fatalf("plugins.dir = %q, want %q", parsed.Plugins.Dir, wantPlugins)
	}
	keyBytes, err := os.ReadFile(keyFile)
	if err != nil {
		t.Fatal(err)
	}
	wantKey := strings.TrimSpace(string(keyBytes))
	if len(parsed.Access.APIKeys) != 1 || parsed.Access.APIKeys[0] != wantKey {
		t.Fatalf("access.api-keys = %v, want [%q]", parsed.Access.APIKeys, wantKey)
	}
}

func TestSlotRollbackGuardAndPluginInventoryContinuity(t *testing.T) {
	doStatus := func(t *testing.T, addr, token string) slotStatusResponse {
		t.Helper()
		req, _ := http.NewRequest(http.MethodGet, "http://"+addr+"/v1/launcher/slot/status", nil)
		req.Header.Set("Authorization", "Bearer "+token)
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatalf("GET /status: %v", err)
		}
		defer resp.Body.Close()
		var st slotStatusResponse
		if err := json.NewDecoder(resp.Body).Decode(&st); err != nil {
			t.Fatalf("decode /status: %v", err)
		}
		return st
	}

	doRollback := func(t *testing.T, addr, token, expectedSlot string) (int, string) {
		t.Helper()
		body := `{"expected_active_slot":"` + expectedSlot + `","current_schema_generation":1}`
		req, _ := http.NewRequest(http.MethodPost, "http://"+addr+"/v1/launcher/slot/rollback", strings.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("Content-Type", "application/json")
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatalf("POST /rollback: %v", err)
		}
		defer resp.Body.Close()
		raw, _ := io.ReadAll(resp.Body)
		return resp.StatusCode, string(raw)
	}

	t.Run("blocks rollback to pre-relocation base after plugins.dir migrated to gateway/plugins", func(t *testing.T) {
		fx := setupSubprocessNativeFixture(t, "v2.0.0-beta.1")
		store := NewSlotStoreWithOwner(fx.CPAMPRoot, fx.SlotsDir, fx.SlotStatePath, 1, os.Geteuid(), false)
		baseInfo, err := ResolveBaseInstallation(LauncherCLIOptions{Mode: LauncherModeNative, HomeDir: fx.HomeDir}, os.Geteuid(), func(string) string { return "" })
		if err != nil {
			t.Fatal(err)
		}

		// Simulate committed PR A slot v2.0.0-beta.2 running on top of an
		// already-shipped pre-PR-A base v2.0.0-beta.1 (not in slot-capabilities.json).
		runtimeRoot := filepath.Dir(fx.CPAMPRoot)
		destRoot := filepath.Join(runtimeRoot, "supervisor", "destination")
		gatewayPlugins := filepath.Join(runtimeRoot, "gateway", "plugins", "linux", "amd64")
		for _, dir := range []string{destRoot, gatewayPlugins} {
			if err := os.MkdirAll(dir, 0o700); err != nil {
				t.Fatal(err)
			}
		}
		cfgPath := filepath.Join(destRoot, "config.yaml")
		migratedCfg := "config-version: 8\nplugins:\n  enabled: true\n  dir: \"" + filepath.Join(runtimeRoot, "gateway", "plugins") + "\"\n"
		if err := os.WriteFile(cfgPath, []byte(migratedCfg), 0o600); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(gatewayPlugins, "added-after-commit.so"), []byte("new-plugin"), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := store.WriteSlotState(SlotState{
			SchemaVersion:            1,
			State:                    SlotStateCommitted,
			ActiveSlot:               "v2.0.0-beta.2",
			PreviousSlot:             "",
			BaseVersionAtSwitch:      baseInfo.BaseVersion,
			SchemaGeneration:         1,
			PreviousSchemaGeneration: 1,
		}); err != nil {
			t.Fatal(err)
		}

		token := strings.Repeat("a", 48)
		srv, err := StartSlotControlServer(SlotControlConfig{
			ListenAddr:    "127.0.0.1:0",
			Mode:          LauncherModeNative,
			LauncherToken: token,
			Base:          baseInfo,
			RunningSlot:   "v2.0.0-beta.2",
			DataDir:       fx.DataDir,
			ManagerUID:    os.Geteuid(),
			Store:         store,
		})
		if err != nil {
			t.Fatal(err)
		}
		defer srv.Shutdown(t.Context())

		st := doStatus(t, srv.BoundAddr(), token)
		if st.RollbackAvailable || st.RollbackBlockedReason != SlotCodePluginDirRollbackIncompatible {
			t.Fatalf("expected rollback blocked (%s), got available=%v reason=%q", SlotCodePluginDirRollbackIncompatible, st.RollbackAvailable, st.RollbackBlockedReason)
		}
		code, body := doRollback(t, srv.BoundAddr(), token, "v2.0.0-beta.2")
		if code != http.StatusConflict || !strings.Contains(body, SlotCodePluginDirRollbackIncompatible) {
			t.Fatalf("expected 409 %s, got %d %s", SlotCodePluginDirRollbackIncompatible, code, body)
		}
		// Config and live plugin inventory remain untouched.
		gotCfg, _ := os.ReadFile(cfgPath)
		if string(gotCfg) != migratedCfg {
			t.Fatalf("config mutated on blocked rollback:\n%s", gotCfg)
		}
		if _, err := os.Stat(filepath.Join(gatewayPlugins, "added-after-commit.so")); err != nil {
			t.Fatalf("live plugin lost on blocked rollback: %v", err)
		}
	})

	t.Run("compatible slot rollback preserves post-commit plugin additions/upgrades/removals and CPA 8.1.x gateway/plugins dir", func(t *testing.T) {
		fx := setupSubprocessNativeFixture(t, "v2.0.0-beta.1")
		store := NewSlotStoreWithOwner(fx.CPAMPRoot, fx.SlotsDir, fx.SlotStatePath, 1, os.Geteuid(), false)
		baseInfo, err := ResolveBaseInstallation(LauncherCLIOptions{Mode: LauncherModeNative, HomeDir: fx.HomeDir}, os.Geteuid(), func(string) string { return "" })
		if err != nil {
			t.Fatal(err)
		}

		// Stage verified slot v2.0.0-beta.2 (PR A) as the rollback target and
		// record its capability as WriteSwitchSlotState does during activation.
		archBeta2, shaBeta2 := buildRealBinarySlotArchive(t, fx.TestSelfExe, "v2.0.0-beta.2", slotSubprocessBehavior{})
		if _, _, err := store.StageSlotArchive(bytes.NewReader(archBeta2), "v2.0.0-beta.2", shaBeta2, int64(len(archBeta2)), nil); err != nil {
			t.Fatal(err)
		}
		if err := store.RecordGatewayPluginDirSupport(SlotCapabilityTargetKey(baseInfo.BaseVersion, "v2.0.0-beta.2")); err != nil {
			t.Fatal(err)
		}

		runtimeRoot := filepath.Dir(fx.CPAMPRoot)
		destRoot := filepath.Join(runtimeRoot, "supervisor", "destination")
		legacyPlugins := filepath.Join(runtimeRoot, "supervisor", "plugins", "linux", "amd64")
		gatewayPluginsRoot := filepath.Join(runtimeRoot, "gateway", "plugins")
		gatewayPlugins := filepath.Join(gatewayPluginsRoot, "linux", "amd64")
		for _, dir := range []string{destRoot, legacyPlugins, gatewayPlugins} {
			if err := os.MkdirAll(dir, 0o700); err != nil {
				t.Fatal(err)
			}
		}
		// Legacy dir holds stale pre-migration inventory (removed-plugin.so + tracker-v2.0.13.so).
		if err := os.WriteFile(filepath.Join(legacyPlugins, "removed-plugin.so"), []byte("stale-removed"), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(legacyPlugins, "cap-token-usage-tracker-v2.0.13.so"), []byte("v2.0.13"), 0o755); err != nil {
			t.Fatal(err)
		}
		// Post-commit live gateway/plugins dir with CPA 8.1.x active:
		// removed removed-plugin.so, upgraded tracker to v2.0.14, added new-plugin.so.
		if err := os.WriteFile(filepath.Join(gatewayPlugins, "cap-token-usage-tracker-v2.0.14.so"), []byte("v2.0.14"), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(gatewayPlugins, "added-after-commit.so"), []byte("new-plugin"), 0o755); err != nil {
			t.Fatal(err)
		}
		cfgPath := filepath.Join(destRoot, "config.yaml")
		migratedCfg := "config-version: 8\nplugins:\n  enabled: true\n  dir: \"" + gatewayPluginsRoot + "\"\n"
		if err := os.WriteFile(cfgPath, []byte(migratedCfg), 0o600); err != nil {
			t.Fatal(err)
		}
		if err := store.WriteSlotState(SlotState{
			SchemaVersion:            1,
			State:                    SlotStateCommitted,
			ActiveSlot:               "v2.0.0-beta.3",
			PreviousSlot:             "v2.0.0-beta.2",
			BaseVersionAtSwitch:      baseInfo.BaseVersion,
			SchemaGeneration:         1,
			PreviousSchemaGeneration: 1,
		}); err != nil {
			t.Fatal(err)
		}

		token := strings.Repeat("b", 48)
		srv, err := StartSlotControlServer(SlotControlConfig{
			ListenAddr:    "127.0.0.1:0",
			Mode:          LauncherModeNative,
			LauncherToken: token,
			Base:          baseInfo,
			RunningSlot:   "v2.0.0-beta.3",
			DataDir:       fx.DataDir,
			ManagerUID:    os.Geteuid(),
			Store:         store,
		})
		if err != nil {
			t.Fatal(err)
		}
		defer srv.Shutdown(t.Context())

		st := doStatus(t, srv.BoundAddr(), token)
		if !st.RollbackAvailable || st.RollbackBlockedReason != "" {
			t.Fatalf("expected compatible slot rollback available, got available=%v reason=%q", st.RollbackAvailable, st.RollbackBlockedReason)
		}
		code, body := doRollback(t, srv.BoundAddr(), token, "v2.0.0-beta.3")
		if code != http.StatusAccepted {
			t.Fatalf("expected 202 Accepted for compatible slot rollback, got %d %s", code, body)
		}
		action := <-srv.SwitchChan()
		if err := WriteSwitchSlotState(store, baseInfo.BaseVersion, "v2.0.0-beta.3", action); err != nil {
			t.Fatalf("WriteSwitchSlotState rollback: %v", err)
		}

		// destination/config.yaml MUST stay on <gatewayDir>/plugins so CPA 8.1.x
		// keeps writing <gatewayDir>/data, and post-commit live plugins are untouched.
		gotCfg, err := os.ReadFile(cfgPath)
		if err != nil {
			t.Fatal(err)
		}
		if string(gotCfg) != migratedCfg {
			t.Fatalf("compatible rollback unexpectedly altered destination/config.yaml:\n%s", gotCfg)
		}
		if _, err := os.Stat(filepath.Join(gatewayPlugins, "added-after-commit.so")); err != nil {
			t.Fatalf("added plugin missing after compatible rollback: %v", err)
		}
		if _, err := os.Stat(filepath.Join(gatewayPlugins, "cap-token-usage-tracker-v2.0.14.so")); err != nil {
			t.Fatalf("upgraded plugin missing after compatible rollback: %v", err)
		}
		if _, err := os.Stat(filepath.Join(gatewayPlugins, "removed-plugin.so")); !os.IsNotExist(err) {
			t.Fatalf("removed plugin was resurrected after compatible rollback: err=%v", err)
		}
	})

	t.Run("allows rollback to pre-relocation base when plugins.dir has not migrated yet", func(t *testing.T) {
		fx := setupSubprocessNativeFixture(t, "v2.0.0-beta.1")
		store := NewSlotStoreWithOwner(fx.CPAMPRoot, fx.SlotsDir, fx.SlotStatePath, 1, os.Geteuid(), false)
		baseInfo, err := ResolveBaseInstallation(LauncherCLIOptions{Mode: LauncherModeNative, HomeDir: fx.HomeDir}, os.Geteuid(), func(string) string { return "" })
		if err != nil {
			t.Fatal(err)
		}

		runtimeRoot := filepath.Dir(fx.CPAMPRoot)
		destRoot := filepath.Join(runtimeRoot, "supervisor", "destination")
		if err := os.MkdirAll(destRoot, 0o700); err != nil {
			t.Fatal(err)
		}
		legacyCfg := "config-version: 8\nplugins:\n  enabled: true\n  dir: \"" + filepath.Join(runtimeRoot, "supervisor", "plugins") + "\"\n"
		if err := os.WriteFile(filepath.Join(destRoot, "config.yaml"), []byte(legacyCfg), 0o600); err != nil {
			t.Fatal(err)
		}
		if err := store.WriteSlotState(SlotState{
			SchemaVersion:            1,
			State:                    SlotStateCommitted,
			ActiveSlot:               "v2.0.0-beta.2",
			PreviousSlot:             "",
			BaseVersionAtSwitch:      baseInfo.BaseVersion,
			SchemaGeneration:         1,
			PreviousSchemaGeneration: 1,
		}); err != nil {
			t.Fatal(err)
		}

		token := strings.Repeat("c", 48)
		srv, err := StartSlotControlServer(SlotControlConfig{
			ListenAddr:    "127.0.0.1:0",
			Mode:          LauncherModeNative,
			LauncherToken: token,
			Base:          baseInfo,
			RunningSlot:   "v2.0.0-beta.2",
			DataDir:       fx.DataDir,
			ManagerUID:    os.Geteuid(),
			Store:         store,
		})
		if err != nil {
			t.Fatal(err)
		}
		defer srv.Shutdown(t.Context())

		st := doStatus(t, srv.BoundAddr(), token)
		if !st.RollbackAvailable || st.RollbackBlockedReason != "" {
			t.Fatalf("expected rollback available while plugins.dir is still legacy, got available=%v reason=%q", st.RollbackAvailable, st.RollbackBlockedReason)
		}
		code, body := doRollback(t, srv.BoundAddr(), token, "v2.0.0-beta.2")
		if code != http.StatusAccepted {
			t.Fatalf("expected 202 Accepted while plugins.dir is still legacy, got %d %s", code, body)
		}
	})

	t.Run("Docker rollback guard uses PreparedRuntime paths even when conflicting CPAMP_RUNTIME_JOURNAL_PATH is set", func(t *testing.T) {
		fx := setupSubprocessNativeFixture(t, "v2.0.0-beta.1")
		store := NewSlotStoreWithOwner(fx.CPAMPRoot, fx.SlotsDir, fx.SlotStatePath, 1, os.Geteuid(), false)
		baseInfo, err := ResolveBaseInstallation(LauncherCLIOptions{Mode: LauncherModeNative, HomeDir: fx.HomeDir}, os.Geteuid(), func(string) string { return "" })
		if err != nil {
			t.Fatal(err)
		}

		runtimeRoot := filepath.Dir(fx.CPAMPRoot)
		destRoot := filepath.Join(runtimeRoot, "supervisor", "destination")
		gatewayAuth := filepath.Join(runtimeRoot, "gateway", "auth")
		gatewayPlugins := filepath.Join(runtimeRoot, "gateway", "plugins")
		for _, dir := range []string{destRoot, gatewayAuth, gatewayPlugins} {
			if err := os.MkdirAll(dir, 0o700); err != nil {
				t.Fatal(err)
			}
		}
		migratedCfg := "config-version: 8\nplugins:\n  enabled: true\n  dir: \"" + gatewayPlugins + "\"\n"
		if err := os.WriteFile(filepath.Join(destRoot, "config.yaml"), []byte(migratedCfg), 0o600); err != nil {
			t.Fatal(err)
		}
		if err := store.WriteSlotState(SlotState{
			SchemaVersion:            1,
			State:                    SlotStateCommitted,
			ActiveSlot:               "v2.0.0-beta.2",
			PreviousSlot:             "",
			BaseVersionAtSwitch:      baseInfo.BaseVersion,
			SchemaGeneration:         1,
			PreviousSchemaGeneration: 1,
		}); err != nil {
			t.Fatal(err)
		}

		// Conflicting env var pointing at a non-existent supervisor directory.
		t.Setenv("CPAMP_RUNTIME_JOURNAL_PATH", filepath.Join(t.TempDir(), "bogus-sup", "operations.sqlite"))

		token := strings.Repeat("d", 48)
		srv, err := StartSlotControlServer(SlotControlConfig{
			ListenAddr:      "127.0.0.1:0",
			Mode:            LauncherModeDocker,
			LauncherToken:   token,
			Base:            baseInfo,
			RunningSlot:     "v2.0.0-beta.2",
			DataDir:         fx.DataDir,
			ManagerUID:      os.Geteuid(),
			Store:           store,
			DestinationRoot: destRoot,
			GatewayAuthDir:  gatewayAuth,
		})
		if err != nil {
			t.Fatal(err)
		}
		defer srv.Shutdown(t.Context())

		st := doStatus(t, srv.BoundAddr(), token)
		if st.RollbackAvailable || st.RollbackBlockedReason != SlotCodePluginDirRollbackIncompatible {
			t.Fatalf("Docker guard ignored real PreparedRuntime destination when conflicting env var was set: available=%v reason=%q", st.RollbackAvailable, st.RollbackBlockedReason)
		}
		code, body := doRollback(t, srv.BoundAddr(), token, "v2.0.0-beta.2")
		if code != http.StatusConflict || !strings.Contains(body, SlotCodePluginDirRollbackIncompatible) {
			t.Fatalf("expected 409 %s despite conflicting env var, got %d %s", SlotCodePluginDirRollbackIncompatible, code, body)
		}
	})

	t.Run("revalidates after supervisor stops when migration lands while rollback is in flight", func(t *testing.T) {
		fx := setupSubprocessNativeFixture(t, "v2.0.0-beta.1")
		store := NewSlotStoreWithOwner(fx.CPAMPRoot, fx.SlotsDir, fx.SlotStatePath, 1, os.Geteuid(), false)
		baseInfo, err := ResolveBaseInstallation(LauncherCLIOptions{Mode: LauncherModeNative, HomeDir: fx.HomeDir}, os.Geteuid(), func(string) string { return "" })
		if err != nil {
			t.Fatal(err)
		}

		runtimeRoot := filepath.Dir(fx.CPAMPRoot)
		destRoot := filepath.Join(runtimeRoot, "supervisor", "destination")
		gatewayAuth := filepath.Join(runtimeRoot, "gateway", "auth")
		gatewayPlugins := filepath.Join(runtimeRoot, "gateway", "plugins")
		for _, dir := range []string{destRoot, gatewayAuth, gatewayPlugins} {
			if err := os.MkdirAll(dir, 0o700); err != nil {
				t.Fatal(err)
			}
		}
		cfgPath := filepath.Join(destRoot, "config.yaml")
		legacyCfg := "config-version: 8\nplugins:\n  enabled: true\n  dir: \"" + filepath.Join(runtimeRoot, "supervisor", "plugins") + "\"\n"
		if err := os.WriteFile(cfgPath, []byte(legacyCfg), 0o600); err != nil {
			t.Fatal(err)
		}
		if err := store.WriteSlotState(SlotState{
			SchemaVersion:            1,
			State:                    SlotStateCommitted,
			ActiveSlot:               "v2.0.0-beta.2",
			PreviousSlot:             "",
			BaseVersionAtSwitch:      baseInfo.BaseVersion,
			SchemaGeneration:         1,
			PreviousSchemaGeneration: 1,
		}); err != nil {
			t.Fatal(err)
		}

		token := strings.Repeat("e", 48)
		srv, err := StartSlotControlServer(SlotControlConfig{
			ListenAddr:      "127.0.0.1:0",
			Mode:            LauncherModeNative,
			LauncherToken:   token,
			Base:            baseInfo,
			RunningSlot:     "v2.0.0-beta.2",
			DataDir:         fx.DataDir,
			ManagerUID:      os.Geteuid(),
			Store:           store,
			DestinationRoot: destRoot,
			GatewayAuthDir:  gatewayAuth,
		})
		if err != nil {
			t.Fatal(err)
		}
		defer srv.Shutdown(t.Context())

		currentLauncherPath := filepath.Join(fx.SlotsDir, "v2.0.0-beta.2", "bin", "cpamp-launcher")
		if err := os.MkdirAll(filepath.Dir(currentLauncherPath), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(currentLauncherPath, []byte("#!/bin/sh\nexit 0\n"), 0o755); err != nil {
			t.Fatal(err)
		}

		supAddr := reserveLoopbackAddr(t)
		mgrAddr := reserveLoopbackAddr(t)
		ingPubAddr := reserveLoopbackAddr(t)

		allReady := make(chan struct{})
		migratedCfg := "config-version: 8\nplugins:\n  enabled: true\n  dir: \"" + gatewayPlugins + "\"\n"
		errCh := make(chan error, 1)
		trCh := make(chan *ExecTransition, 1)
		go func() {
			tr, runErr := RunSupervisorWithSlotTransition(t.Context(), SupervisorConfig{
				SupervisorSpec:       helperChildSpec(t, "supervisor", "CPAMP_TEST_TCP_LISTEN_ADDR="+supAddr),
				ManagerSpec:          helperChildSpec(t, "manager", "CPAMP_TEST_HTTP_LISTEN_ADDR="+mgrAddr),
				IngressSpec:          helperChildSpec(t, "ingress", "CPAMP_TEST_TCP_LISTEN_ADDR="+ingPubAddr),
				SupervisorTCPAddr:    supAddr,
				ManagerHealthURL:     "http://" + mgrAddr + "/health",
				IngressPublicTCPAddr: ingPubAddr,
				Stdout:               io.Discard,
				Stderr:               io.Discard,
				SlotControl:          srv,
				SlotStore:            store,
				DestinationRoot:      destRoot,
				GatewayAuthDir:       gatewayAuth,
				BaseInstallRoot:      fx.HomeDir,
				BaseVersion:          baseInfo.BaseVersion,
				ActiveSlot:           "v2.0.0-beta.2",
				CurrentLauncherPath:  currentLauncherPath,
				OnAllReady:           func() { close(allReady) },
				OnBeforeExec: func() {
					// Simulate an in-flight CPA start completing plugins.dir
					// migration right before Supervisor finished draining.
					_ = os.WriteFile(cfgPath, []byte(migratedCfg), 0o600)
				},
			})
			trCh <- tr
			errCh <- runErr
		}()

		<-allReady
		// Rollback is initially accepted (202) because config still points to legacy dir.
		code, body := doRollback(t, srv.BoundAddr(), token, "v2.0.0-beta.2")
		if code != http.StatusAccepted {
			t.Fatalf("expected initial 202 Accepted before in-flight migration, got %d %s", code, body)
		}

		tr := <-trCh
		runErr := <-errCh
		if runErr != nil || tr == nil {
			t.Fatalf("expected late refusal to return relaunch ExecTransition for unchanged active slot, got tr=%v err=%v", tr, runErr)
		}
		if tr.Path != currentLauncherPath || tr.Path == baseInfo.LauncherExecutable {
			t.Fatalf("late refusal targeted %q, want current active slot launcher %q (must never exec incompatible base %q)", tr.Path, currentLauncherPath, baseInfo.LauncherExecutable)
		}
		hasActiveSlotEnv := false
		for _, kv := range tr.Env {
			if kv == "CPAMP_ACTIVE_SLOT=v2.0.0-beta.2" {
				hasActiveSlotEnv = true
				break
			}
		}
		if !hasActiveSlotEnv {
			t.Fatalf("relaunch transition env missing CPAMP_ACTIVE_SLOT=v2.0.0-beta.2: %v", tr.Env)
		}
		// slot-state.json MUST remain untouched at committed v2.0.0-beta.2.
		afterState, exists, err := store.ReadSlotStateIfExists()
		if err != nil || !exists || afterState.State != SlotStateCommitted || afterState.ActiveSlot != "v2.0.0-beta.2" {
			t.Fatalf("slot-state.json mutated despite aborted rollback: exists=%v err=%v state=%+v", exists, err, afterState)
		}

		// Simulate the relaunched active slot booting back up: verify it becomes
		// healthy (OnAllReady) and now immediately blocks rollback with 409.
		relaunchSrv, err := StartSlotControlServer(SlotControlConfig{
			ListenAddr:      "127.0.0.1:0",
			Mode:            LauncherModeNative,
			LauncherToken:   token,
			Base:            baseInfo,
			RunningSlot:     "v2.0.0-beta.2",
			DataDir:         fx.DataDir,
			ManagerUID:      os.Geteuid(),
			Store:           store,
			DestinationRoot: destRoot,
			GatewayAuthDir:  gatewayAuth,
		})
		if err != nil {
			t.Fatal(err)
		}
		defer relaunchSrv.Shutdown(t.Context())

		relaunchCtx, cancelRelaunch := context.WithCancel(t.Context())
		relaunchReady := make(chan struct{})
		relaunchDone := make(chan error, 1)
		supAddr2 := reserveLoopbackAddr(t)
		mgrAddr2 := reserveLoopbackAddr(t)
		ingPubAddr2 := reserveLoopbackAddr(t)
		go func() {
			_, err := RunSupervisorWithSlotTransition(relaunchCtx, SupervisorConfig{
				SupervisorSpec:       helperChildSpec(t, "supervisor", "CPAMP_TEST_TCP_LISTEN_ADDR="+supAddr2),
				ManagerSpec:          helperChildSpec(t, "manager", "CPAMP_TEST_HTTP_LISTEN_ADDR="+mgrAddr2),
				IngressSpec:          helperChildSpec(t, "ingress", "CPAMP_TEST_TCP_LISTEN_ADDR="+ingPubAddr2),
				SupervisorTCPAddr:    supAddr2,
				ManagerHealthURL:     "http://" + mgrAddr2 + "/health",
				IngressPublicTCPAddr: ingPubAddr2,
				Stdout:               io.Discard,
				Stderr:               io.Discard,
				SlotControl:          relaunchSrv,
				SlotStore:            store,
				DestinationRoot:      destRoot,
				GatewayAuthDir:       gatewayAuth,
				BaseInstallRoot:      fx.HomeDir,
				BaseVersion:          baseInfo.BaseVersion,
				ActiveSlot:           "v2.0.0-beta.2",
				CurrentLauncherPath:  currentLauncherPath,
				OnAllReady:           func() { close(relaunchReady) },
			})
			relaunchDone <- err
		}()
		<-relaunchReady
		stAfter := doStatus(t, relaunchSrv.BoundAddr(), token)
		if stAfter.RollbackAvailable || stAfter.RollbackBlockedReason != SlotCodePluginDirRollbackIncompatible {
			t.Fatalf("relaunched active slot should block rollback (%s), got available=%v reason=%q", SlotCodePluginDirRollbackIncompatible, stAfter.RollbackAvailable, stAfter.RollbackBlockedReason)
		}
		cancelRelaunch()
		if err := <-relaunchDone; err != nil {
			t.Fatalf("relaunched active slot shutdown: %v", err)
		}
	})
}

func TestGatewayColdStartWalkSucceedsWithOrphanMigrationTempFile(t *testing.T) {
	dataDir := t.TempDir()
	layout := ResolveRuntimeLayout(dataDir, filepath.Join(dataDir, "runtime"), filepath.Join(dataDir, "token"))
	for _, dir := range layout.GatewayDirs() {
		if err := os.MkdirAll(dir, 0o700); err != nil {
			t.Fatal(err)
		}
	}
	pluginsDir := filepath.Join(layout.GatewayPluginsDir, "linux", "amd64")
	if err := os.MkdirAll(pluginsDir, 0o700); err != nil {
		t.Fatal(err)
	}
	// Simulate a SIGKILL right before atomic renameNoReplaceAt: an orphan temp
	// file remains with Nlink == 1 (never Nlink == 2) alongside real plugins.
	if err := os.WriteFile(filepath.Join(pluginsDir, ".plugin-migrate-file-interrupted"), []byte("partial"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(pluginsDir, "cap-token-usage-tracker-v2.0.14.so"), []byte("plugin"), 0o755); err != nil {
		t.Fatal(err)
	}

	if err := repairGatewayTreeNoFollowFDWithChown(t.Context(), layout, os.Geteuid(), os.Getegid(), func(fd, uid, gid int) error {
		return nil
	}); err != nil {
		t.Fatalf("cold-start repairGatewayTreeNoFollowFDWithChown failed after interrupted migration temp file: %v", err)
	}
}
