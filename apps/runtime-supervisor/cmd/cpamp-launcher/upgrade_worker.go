//go:build unix

package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

const upgradeWorkerSocket = "/run/cpamp-upgrade/worker.sock"

// configureUpgradeWorker admits only the script-prepared operation. The check
// precedes the central child reaper, so exec.Wait cannot race its Wait4 loop.
// A completed installation starts the normal three-process topology and does
// not leave a privileged migration listener or stale authentication proxy.
func configureUpgradeWorker(ctx context.Context, cfg *SupervisorConfig) error {
	env := parseEnvironMap(cfg.ManagerSpec.Env)
	socket := strings.TrimSpace(env["CPAMP_UPGRADE_WORKER_SOCKET"])
	if socket == "" {
		return nil
	}
	if err := validateUpgradeWorkerSocket(socket, cfg.NativeMode, cfg.NativeRunDir); err != nil {
		return err
	}
	if strings.TrimSpace(env["CPAMP_UPGRADE_SOURCE_ROOT"]) == "" {
		return errors.New("the upgrade source root is required")
	}

	checkCtx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	cmd := exec.CommandContext(checkCtx, cfg.ManagerSpec.Executable, "upgrade", "worker", "--check")
	cmd.Dir = cfg.ManagerSpec.Dir
	cmd.Env = cfg.ManagerSpec.Env
	output, err := cmd.Output()
	if err != nil {
		return fmt.Errorf("cannot inspect the prepared upgrade operation: %w", err)
	}
	required, err := decodeUpgradeWorkerCheck(output)
	if err != nil {
		return err
	}
	if !required {
		clean := make([]string, 0, len(cfg.ManagerSpec.Env))
		for _, item := range cfg.ManagerSpec.Env {
			if !strings.HasPrefix(item, "CPAMP_UPGRADE_") {
				clean = append(clean, item)
			}
		}
		cfg.ManagerSpec.Env = clean
		return nil
	}
	cfg.UpgradeSocket = socket

	overrides := map[string]string{
		"CPAMP_UPGRADE_MANAGER_UID": strconv.Itoa(cfg.ManagerSpec.UID),
		"CPAMP_UPGRADE_MANAGER_GID": strconv.Itoa(cfg.ManagerSpec.GID),
	}
	if cfg.NativeMode {
		overrides["CPAMP_UPGRADE_RESTART_SIGNAL"] = "SIGUSR1"
	} else {
		// Docker uses SIGTERM; strip any inherited restart signal override.
		overrides["CPAMP_UPGRADE_RESTART_SIGNAL"] = ""
	}
	if cfg.NativeMode && strings.TrimSpace(env["CPAMP_UPGRADE_BUNDLE_DIR"]) == "" && strings.TrimSpace(cfg.ManagerSpec.Dir) != "" {
		overrides["CPAMP_UPGRADE_BUNDLE_DIR"] = filepath.Join(filepath.Clean(cfg.ManagerSpec.Dir), "upgrade-backup")
	}
	workerEnv := withEnvOverrides(cfg.ManagerSpec.Env, overrides)
	workerUID := RootUID
	workerGID := RootGID
	clearSupp := true
	if cfg.NativeMode {
		clearSupp = false
		if os.Geteuid() != RootUID {
			workerUID = cfg.ManagerSpec.UID
			workerGID = cfg.ManagerSpec.GID
		}
	}

	cfg.UpgradeSpec = &ChildSpec{
		Name:       "upgrade-worker",
		Prefix:     "[upgrade-worker] ",
		Executable: cfg.ManagerSpec.Executable,
		Args:       []string{"upgrade", "worker", "--restart-parent"},
		Dir:        cfg.ManagerSpec.Dir,
		Env:        workerEnv,
		UID:        workerUID,
		GID:        workerGID,
		ClearSupp:  clearSupp,
		HasUmask:   true,
		Umask:      0o077,
	}
	return nil
}

func validateUpgradeWorkerSocket(socket string, nativeMode bool, nativeRunDir string) error {
	if !nativeMode {
		if socket != upgradeWorkerSocket {
			return errors.New("CPAMP_UPGRADE_WORKER_SOCKET must use the image-owned upgrade socket")
		}
		return nil
	}
	if socket == upgradeWorkerSocket {
		return nil
	}
	if trimmed := strings.TrimSpace(nativeRunDir); trimmed != "" {
		cleanedRunDir := filepath.Clean(trimmed)
		expected := filepath.Join(cleanedRunDir, "cpamp-upgrade", "worker.sock")
		if filepath.IsAbs(cleanedRunDir) && socket == expected {
			return nil
		}
	}
	return errors.New("CPAMP_UPGRADE_WORKER_SOCKET must use the runtime-owned upgrade socket")
}

func withEnvOverrides(base []string, overrides map[string]string) []string {
	out := make([]string, 0, len(base)+len(overrides))
	for _, item := range base {
		key, _, ok := strings.Cut(item, "=")
		if ok {
			if _, replaced := overrides[key]; replaced {
				continue
			}
		}
		out = append(out, item)
	}
	for _, key := range []string{
		"CPAMP_UPGRADE_BUNDLE_DIR",
		"CPAMP_UPGRADE_MANAGER_UID",
		"CPAMP_UPGRADE_MANAGER_GID",
		"CPAMP_UPGRADE_RESTART_SIGNAL",
	} {
		if val, ok := overrides[key]; ok && val != "" {
			out = append(out, key+"="+val)
		}
	}
	return out
}

func decodeUpgradeWorkerCheck(data []byte) (bool, error) {
	var document struct {
		Required *bool `json:"required"`
	}
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&document); err != nil || document.Required == nil {
		return false, errors.New("invalid prepared upgrade operation response")
	}
	if err := decoder.Decode(new(any)); err != io.EOF {
		return false, errors.New("invalid trailing prepared upgrade operation response")
	}
	return *document.Required, nil
}
