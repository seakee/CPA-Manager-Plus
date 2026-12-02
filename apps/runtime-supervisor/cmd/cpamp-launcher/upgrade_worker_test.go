//go:build unix

package main

import (
	"bytes"
	"context"
	"io"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"testing"
	"time"
)

type lockedBuffer struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (b *lockedBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.Write(p)
}

func (b *lockedBuffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.String()
}

func TestUpgradeWorkerAdmissionDoesNotFailOpen(t *testing.T) {
	for _, input := range []string{
		`{}`, `null`, `{"required":null}`, `{"required":"false"}`,
		`{"required":false,"stage":"unknown"}`, `{"required":false}{"required":true}`,
		`{"required":false} incomplete`,
	} {
		if _, err := decodeUpgradeWorkerCheck([]byte(input)); err == nil {
			t.Errorf("ambiguous operation admission was accepted: %s", input)
		}
	}
	for _, state := range []struct {
		document string
		required bool
	}{
		{`{"required":true}`, true},
		{`{"required":false}`, false},
	} {
		required, err := decodeUpgradeWorkerCheck([]byte(state.document))
		if err != nil || required != state.required {
			t.Errorf("operation admission = %t, %v for %s", required, err, state.document)
		}
	}
}

func TestUpgradeWorkerCannotOutliveLauncherShutdown(t *testing.T) {
	eventFile := filepath.Join(t.TempDir(), "events.log")
	supAddr := reserveLoopbackAddr(t)
	managerAddr := reserveLoopbackAddr(t)
	worker := helperChildSpec(t, "upgrade-worker", "CPAMP_TEST_EVENT_FILE="+eventFile)
	cfg := SupervisorConfig{
		SupervisorSpec:    helperChildSpec(t, "supervisor", "CPAMP_TEST_EVENT_FILE="+eventFile, "CPAMP_TEST_TCP_LISTEN_ADDR="+supAddr),
		ManagerSpec:       helperChildSpec(t, "manager", "CPAMP_TEST_EVENT_FILE="+eventFile, "CPAMP_TEST_HTTP_LISTEN_ADDR="+managerAddr),
		IngressSpec:       helperChildSpec(t, "ingress", "CPAMP_TEST_EVENT_FILE="+eventFile),
		UpgradeSpec:       &worker,
		SupervisorTCPAddr: supAddr,
		ManagerHealthURL:  "http://" + managerAddr + "/health",
		Timings:           fastTimings(),
		Stdout:            io.Discard,
		Stderr:            io.Discard,
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan error, 1)
	go func() {
		done <- RunSupervisor(ctx, cfg)
		close(done)
	}()
	t.Cleanup(func() {
		cancel()
		select {
		case <-done:
		case <-time.After(3 * time.Second):
			t.Error("launcher child cleanup did not finish")
		}
	})
	events := waitForEvents(t, eventFile, 4, func(events []recordedEvent) bool {
		roles := map[string]bool{}
		for _, event := range events {
			if event.Kind == "start" {
				roles[event.Role] = true
			}
		}
		return roles["supervisor"] && roles["upgrade-worker"] && roles["manager"] && roles["ingress"]
	})
	workerPID := 0
	for _, event := range events {
		if event.Role == "upgrade-worker" && event.Kind == "start" {
			workerPID = event.PID
		}
	}
	cancel()
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("launcher shutdown did not finish")
	}
	if workerPID == 0 {
		t.Fatal("upgrade worker never started")
	}
	if err := syscall.Kill(workerPID, 0); err != syscall.ESRCH {
		t.Fatalf("privileged upgrade worker survived shutdown: %v", err)
	}
	for _, event := range parseEvents(t, eventFile) {
		if event.Role == "upgrade-worker" && event.Kind == "sigterm" {
			return
		}
	}
	t.Fatal("upgrade worker was not included in graceful shutdown")
}

func TestUpgradeWorkerBoundedFailureStillStartsManagerAndIngress(t *testing.T) {
	t.Run("repeated_exit_1_aborts_socket_wait_and_starts_services", func(t *testing.T) {
		eventFile := filepath.Join(t.TempDir(), "events.log")
		sockDir, err := os.MkdirTemp("/tmp", "cpamp-uw-*")
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = os.RemoveAll(sockDir) })
		socketPath := filepath.Join(sockDir, "worker.sock")

		supAddr := reserveLoopbackAddr(t)
		managerAddr := reserveLoopbackAddr(t)
		worker := helperChildSpec(
			t,
			"upgrade-worker",
			"CPAMP_TEST_EVENT_FILE="+eventFile,
			"CPAMP_TEST_EXIT_AFTER_MS=10",
		)
		timings := fastTimings()
		timings.InitialBackoff = 15 * time.Millisecond
		timings.MaxBackoff = 40 * time.Millisecond
		timings.UpgradeWorkerReadyTimeout = 2 * time.Second
		timings.UpgradeWorkerMaxInitialFailures = 3

		var stderrBuf lockedBuffer
		cfg := SupervisorConfig{
			SupervisorSpec:    helperChildSpec(t, "supervisor", "CPAMP_TEST_EVENT_FILE="+eventFile, "CPAMP_TEST_TCP_LISTEN_ADDR="+supAddr),
			ManagerSpec:       helperChildSpec(t, "manager", "CPAMP_TEST_EVENT_FILE="+eventFile, "CPAMP_TEST_HTTP_LISTEN_ADDR="+managerAddr),
			IngressSpec:       helperChildSpec(t, "ingress", "CPAMP_TEST_EVENT_FILE="+eventFile),
			UpgradeSpec:       &worker,
			UpgradeSocket:     socketPath,
			SupervisorTCPAddr: supAddr,
			ManagerHealthURL:  "http://" + managerAddr + "/health",
			Timings:           timings,
			Stdout:            io.Discard,
			Stderr:            &stderrBuf,
		}

		ctx, cancel := context.WithCancel(context.Background())
		defer cancel()
		done := make(chan error, 1)
		startedAt := time.Now()
		go func() {
			done <- RunSupervisor(ctx, cfg)
			close(done)
		}()
		t.Cleanup(func() {
			cancel()
			select {
			case <-done:
			case <-time.After(3 * time.Second):
				t.Error("launcher child cleanup did not finish")
			}
		})

		waitForEvents(t, eventFile, 4, func(events []recordedEvent) bool {
			roles := map[string]bool{}
			crashes := 0
			for _, event := range events {
				if event.Kind == "start" {
					roles[event.Role] = true
				}
				if event.Role == "upgrade-worker" && event.Kind == "crash" {
					crashes++
				}
			}
			return crashes >= 3 && roles["supervisor"] && roles["manager"] && roles["ingress"]
		})
		if elapsed := time.Since(startedAt); elapsed >= 1500*time.Millisecond {
			t.Fatalf("manager and ingress took %s to start; expected fast failure-count bound well below 2s timeout", elapsed)
		}

		cancel()
		select {
		case runErr := <-done:
			if runErr != nil {
				t.Fatalf("RunSupervisor returned unexpected error: %v", runErr)
			}
		case <-time.After(3 * time.Second):
			t.Fatal("launcher shutdown did not finish")
		}
		if !strings.Contains(stderrBuf.String(), "upgrade worker not ready") {
			t.Fatalf("expected degraded upgrade worker warning in stderr, got:\n%s", stderrBuf.String())
		}
	})

	t.Run("unresponsive_socket_bounds_wait_by_timeout_and_starts_services", func(t *testing.T) {
		eventFile := filepath.Join(t.TempDir(), "events.log")
		sockDir, err := os.MkdirTemp("/tmp", "cpamp-uw-*")
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = os.RemoveAll(sockDir) })
		socketPath := filepath.Join(sockDir, "worker.sock")

		supAddr := reserveLoopbackAddr(t)
		managerAddr := reserveLoopbackAddr(t)
		worker := helperChildSpec(t, "upgrade-worker", "CPAMP_TEST_EVENT_FILE="+eventFile)
		timings := fastTimings()
		timings.UpgradeWorkerReadyTimeout = 120 * time.Millisecond

		var stderrBuf lockedBuffer
		cfg := SupervisorConfig{
			SupervisorSpec:    helperChildSpec(t, "supervisor", "CPAMP_TEST_EVENT_FILE="+eventFile, "CPAMP_TEST_TCP_LISTEN_ADDR="+supAddr),
			ManagerSpec:       helperChildSpec(t, "manager", "CPAMP_TEST_EVENT_FILE="+eventFile, "CPAMP_TEST_HTTP_LISTEN_ADDR="+managerAddr),
			IngressSpec:       helperChildSpec(t, "ingress", "CPAMP_TEST_EVENT_FILE="+eventFile),
			UpgradeSpec:       &worker,
			UpgradeSocket:     socketPath,
			SupervisorTCPAddr: supAddr,
			ManagerHealthURL:  "http://" + managerAddr + "/health",
			Timings:           timings,
			Stdout:            io.Discard,
			Stderr:            &stderrBuf,
		}

		ctx, cancel := context.WithCancel(context.Background())
		defer cancel()
		done := make(chan error, 1)
		go func() {
			done <- RunSupervisor(ctx, cfg)
			close(done)
		}()
		t.Cleanup(func() {
			cancel()
			select {
			case <-done:
			case <-time.After(3 * time.Second):
				t.Error("launcher child cleanup did not finish")
			}
		})

		waitForEvents(t, eventFile, 4, func(events []recordedEvent) bool {
			roles := map[string]bool{}
			for _, event := range events {
				if event.Kind == "start" {
					roles[event.Role] = true
				}
			}
			return roles["supervisor"] && roles["upgrade-worker"] && roles["manager"] && roles["ingress"]
		})

		cancel()
		select {
		case runErr := <-done:
			if runErr != nil {
				t.Fatalf("RunSupervisor returned unexpected error: %v", runErr)
			}
		case <-time.After(3 * time.Second):
			t.Fatal("launcher shutdown did not finish")
		}
		if !strings.Contains(stderrBuf.String(), "socket not ready after") {
			t.Fatalf("expected timeout warning in stderr, got:\n%s", stderrBuf.String())
		}
	})
}

func writeFakeUpgradeCheckBinary(t *testing.T, required bool) string {
	t.Helper()
	script := "#!/bin/sh\nprintf '{\"required\":false}\\n'\n"
	if required {
		script = "#!/bin/sh\nprintf '{\"required\":true}\\n'\n"
	}
	bin := filepath.Join(t.TempDir(), "cpamp-check")
	if err := os.WriteFile(bin, []byte(script), 0o755); err != nil {
		t.Fatalf("write fake check binary: %v", err)
	}
	return bin
}

func TestConfigureUpgradeWorkerSocketValidationDockerVsNative(t *testing.T) {
	runDir := t.TempDir()
	nativeSocket := filepath.Join(runDir, "cpamp-upgrade", "worker.sock")

	if err := validateUpgradeWorkerSocket(upgradeWorkerSocket, false, ""); err != nil {
		t.Fatalf("docker mode rejected default socket: %v", err)
	}
	if err := validateUpgradeWorkerSocket(nativeSocket, false, runDir); err == nil {
		t.Fatal("docker mode accepted non-image socket")
	}

	if err := validateUpgradeWorkerSocket(nativeSocket, true, runDir); err != nil {
		t.Fatalf("native mode rejected runtime-owned socket: %v", err)
	}
	if err := validateUpgradeWorkerSocket(upgradeWorkerSocket, true, runDir); err != nil {
		t.Fatalf("native mode rejected default socket compatibility: %v", err)
	}
	if err := validateUpgradeWorkerSocket(filepath.Join(t.TempDir(), "other.sock"), true, runDir); err == nil {
		t.Fatal("native mode accepted arbitrary socket path")
	}
	if err := validateUpgradeWorkerSocket(runDir+"/cpamp-upgrade/../worker.sock", true, runDir); err == nil {
		t.Fatal("native mode accepted uncleaned traversal socket path")
	}
}

func TestConfigureUpgradeWorkerInjectsAuthoritativeManagerIdentityAndNativeBundleDefault(t *testing.T) {
	checkTrueBin := writeFakeUpgradeCheckBinary(t, true)
	checkFalseBin := writeFakeUpgradeCheckBinary(t, false)

	t.Run("native_root_overwrites_manager_uid_gid_and_defaults_bundle", func(t *testing.T) {
		dataDir := t.TempDir()
		runDir := t.TempDir()
		sourceDir := t.TempDir()
		nativeSock := filepath.Join(runDir, "cpamp-upgrade", "worker.sock")

		cfg := SupervisorConfig{
			NativeMode:   true,
			NativeRunDir: runDir,
			ManagerSpec: ChildSpec{
				Name:       "manager",
				Executable: checkTrueBin,
				Dir:        dataDir,
				UID:        0,
				GID:        0,
				Env: []string{
					"CPAMP_UPGRADE_WORKER_SOCKET=" + nativeSock,
					"CPAMP_UPGRADE_SOURCE_ROOT=" + sourceDir,
					"CPAMP_UPGRADE_MANAGER_UID=10002",
					"CPAMP_UPGRADE_MANAGER_GID=10002",
					"CPAMP_UPGRADE_RESTART_SIGNAL=SIGTERM",
				},
			},
		}
		if err := configureUpgradeWorker(context.Background(), &cfg); err != nil {
			t.Fatalf("configureUpgradeWorker: %v", err)
		}
		if cfg.UpgradeSocket != nativeSock {
			t.Fatalf("UpgradeSocket = %q, want %q", cfg.UpgradeSocket, nativeSock)
		}
		if cfg.UpgradeSpec == nil {
			t.Fatal("UpgradeSpec = nil, want configured worker")
		}
		if cfg.UpgradeSpec.ClearSupp {
			t.Fatal("native UpgradeSpec.ClearSupp = true, want false")
		}
		workerEnv := parseEnvironMap(cfg.UpgradeSpec.Env)
		if workerEnv["CPAMP_UPGRADE_MANAGER_UID"] != "0" || workerEnv["CPAMP_UPGRADE_MANAGER_GID"] != "0" {
			t.Fatalf("worker manager identity env = %q:%q, want 0:0", workerEnv["CPAMP_UPGRADE_MANAGER_UID"], workerEnv["CPAMP_UPGRADE_MANAGER_GID"])
		}
		wantBundle := filepath.Join(dataDir, "upgrade-backup")
		if workerEnv["CPAMP_UPGRADE_BUNDLE_DIR"] != wantBundle {
			t.Fatalf("worker bundle dir = %q, want %q", workerEnv["CPAMP_UPGRADE_BUNDLE_DIR"], wantBundle)
		}
		if workerEnv["CPAMP_UPGRADE_RESTART_SIGNAL"] != "SIGUSR1" {
			t.Fatalf("native worker restart signal = %q, want SIGUSR1", workerEnv["CPAMP_UPGRADE_RESTART_SIGNAL"])
		}
	})

	t.Run("native_custom_non_10002_identity_and_explicit_bundle", func(t *testing.T) {
		dataDir := t.TempDir()
		runDir := t.TempDir()
		sourceDir := t.TempDir()
		explicitBundle := filepath.Join(t.TempDir(), "custom-backup")
		nativeSock := filepath.Join(runDir, "cpamp-upgrade", "worker.sock")

		cfg := SupervisorConfig{
			NativeMode:   true,
			NativeRunDir: runDir,
			ManagerSpec: ChildSpec{
				Name:       "manager",
				Executable: checkTrueBin,
				Dir:        dataDir,
				UID:        998,
				GID:        999,
				Env: []string{
					"CPAMP_UPGRADE_WORKER_SOCKET=" + nativeSock,
					"CPAMP_UPGRADE_SOURCE_ROOT=" + sourceDir,
					"CPAMP_UPGRADE_BUNDLE_DIR=" + explicitBundle,
				},
			},
		}
		if err := configureUpgradeWorker(context.Background(), &cfg); err != nil {
			t.Fatalf("configureUpgradeWorker: %v", err)
		}
		workerEnv := parseEnvironMap(cfg.UpgradeSpec.Env)
		if workerEnv["CPAMP_UPGRADE_MANAGER_UID"] != "998" || workerEnv["CPAMP_UPGRADE_MANAGER_GID"] != "999" {
			t.Fatalf("worker manager identity env = %q:%q, want 998:999", workerEnv["CPAMP_UPGRADE_MANAGER_UID"], workerEnv["CPAMP_UPGRADE_MANAGER_GID"])
		}
		if workerEnv["CPAMP_UPGRADE_BUNDLE_DIR"] != explicitBundle {
			t.Fatalf("worker bundle dir = %q, want %q", workerEnv["CPAMP_UPGRADE_BUNDLE_DIR"], explicitBundle)
		}
		if workerEnv["CPAMP_UPGRADE_RESTART_SIGNAL"] != "SIGUSR1" {
			t.Fatalf("native custom worker restart signal = %q, want SIGUSR1", workerEnv["CPAMP_UPGRADE_RESTART_SIGNAL"])
		}
	})

	t.Run("docker_mode_keeps_10002_identity_and_clearsupp", func(t *testing.T) {
		cfg := SupervisorConfig{
			NativeMode: false,
			ManagerSpec: ChildSpec{
				Name:       "manager",
				Executable: checkTrueBin,
				Dir:        t.TempDir(),
				UID:        ManagerUID,
				GID:        ManagerGID,
				Env: []string{
					"CPAMP_UPGRADE_WORKER_SOCKET=" + upgradeWorkerSocket,
					"CPAMP_UPGRADE_SOURCE_ROOT=" + t.TempDir(),
					"CPAMP_UPGRADE_RESTART_SIGNAL=SIGUSR1",
				},
			},
		}
		if err := configureUpgradeWorker(context.Background(), &cfg); err != nil {
			t.Fatalf("configureUpgradeWorker docker: %v", err)
		}
		if cfg.UpgradeSpec == nil || !cfg.UpgradeSpec.ClearSupp || cfg.UpgradeSpec.UID != RootUID || cfg.UpgradeSpec.GID != RootGID {
			t.Fatalf("docker UpgradeSpec = %+v, want root with ClearSupp=true", cfg.UpgradeSpec)
		}
		workerEnv := parseEnvironMap(cfg.UpgradeSpec.Env)
		if workerEnv["CPAMP_UPGRADE_MANAGER_UID"] != "10002" || workerEnv["CPAMP_UPGRADE_MANAGER_GID"] != "10002" {
			t.Fatalf("docker worker manager identity = %q:%q, want 10002:10002", workerEnv["CPAMP_UPGRADE_MANAGER_UID"], workerEnv["CPAMP_UPGRADE_MANAGER_GID"])
		}
		if _, hasBundle := workerEnv["CPAMP_UPGRADE_BUNDLE_DIR"]; hasBundle {
			t.Fatalf("docker mode unexpectedly injected CPAMP_UPGRADE_BUNDLE_DIR=%q", workerEnv["CPAMP_UPGRADE_BUNDLE_DIR"])
		}
		if _, hasRestartSig := workerEnv["CPAMP_UPGRADE_RESTART_SIGNAL"]; hasRestartSig {
			t.Fatalf("docker mode unexpectedly retained CPAMP_UPGRADE_RESTART_SIGNAL=%q", workerEnv["CPAMP_UPGRADE_RESTART_SIGNAL"])
		}
	})

	t.Run("completed_upgrade_strips_upgrade_env_vars", func(t *testing.T) {
		runDir := t.TempDir()
		nativeSock := filepath.Join(runDir, "cpamp-upgrade", "worker.sock")
		cfg := SupervisorConfig{
			NativeMode:   true,
			NativeRunDir: runDir,
			ManagerSpec: ChildSpec{
				Name:       "manager",
				Executable: checkFalseBin,
				Dir:        t.TempDir(),
				UID:        0,
				GID:        0,
				Env: []string{
					"KEEP_ME=1",
					"CPAMP_UPGRADE_WORKER_SOCKET=" + nativeSock,
					"CPAMP_UPGRADE_SOURCE_ROOT=" + t.TempDir(),
					"CPAMP_UPGRADE_BUNDLE_DIR=" + t.TempDir(),
					"CPAMP_UPGRADE_RESTART_SIGNAL=SIGUSR1",
				},
			},
		}
		if err := configureUpgradeWorker(context.Background(), &cfg); err != nil {
			t.Fatalf("configureUpgradeWorker completed: %v", err)
		}
		if cfg.UpgradeSpec != nil || cfg.UpgradeSocket != "" {
			t.Fatalf("completed upgrade left worker configured: spec=%+v sock=%q", cfg.UpgradeSpec, cfg.UpgradeSocket)
		}
		env := parseEnvironMap(cfg.ManagerSpec.Env)
		if env["KEEP_ME"] != "1" {
			t.Fatalf("unrelated env stripped: %+v", env)
		}
		for k := range env {
			if strings.HasPrefix(k, "CPAMP_UPGRADE_") {
				t.Fatalf("completed upgrade left %s in ManagerSpec.Env", k)
			}
		}
	})
}

func TestNativeActivationSIGUSR1ReturnsExecTransitionAndSIGTERMStopsCleanly(t *testing.T) {
	t.Run("sigusr1_returns_exec_transition_and_stops_children", func(t *testing.T) {
		eventFile := filepath.Join(t.TempDir(), "events.log")
		supAddr := reserveLoopbackAddr(t)
		managerAddr := reserveLoopbackAddr(t)
		worker := helperChildSpec(t, "upgrade-worker", "CPAMP_TEST_EVENT_FILE="+eventFile)
		wantLauncherPath := filepath.Join(t.TempDir(), "cpamp-launcher")
		wantArgs := []string{wantLauncherPath, "--mode=native", "--home=/opt/cpamp"}
		var onBeforeExecCalled atomic.Bool

		cfg := SupervisorConfig{
			SupervisorSpec:      helperChildSpec(t, "supervisor", "CPAMP_TEST_EVENT_FILE="+eventFile, "CPAMP_TEST_TCP_LISTEN_ADDR="+supAddr),
			ManagerSpec:         helperChildSpec(t, "manager", "CPAMP_TEST_EVENT_FILE="+eventFile, "CPAMP_TEST_HTTP_LISTEN_ADDR="+managerAddr),
			IngressSpec:         helperChildSpec(t, "ingress", "CPAMP_TEST_EVENT_FILE="+eventFile),
			UpgradeSpec:         &worker,
			NativeMode:          true,
			SupervisorTCPAddr:   supAddr,
			ManagerHealthURL:    "http://" + managerAddr + "/health",
			Timings:             fastTimings(),
			Stdout:              io.Discard,
			Stderr:              io.Discard,
			CurrentLauncherPath: wantLauncherPath,
			LauncherArgs:        wantArgs,
			BaseInstallRoot:     "/opt/cpamp",
			BaseVersion:         "v2.0.0-beta.2",
			BaseEnviron:         []string{"KEEP_NATIVE_ENV=1", "CPAMP_UPGRADE_WORKER_SOCKET=/run/cpamp-upgrade/worker.sock"},
			OnBeforeExec:        func() { onBeforeExecCalled.Store(true) },
		}

		ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, syscall.SIGINT)
		defer stop()

		type runResult struct {
			tr  *ExecTransition
			err error
		}
		done := make(chan runResult, 1)
		go func() {
			tr, err := RunSupervisorWithSlotTransition(ctx, cfg)
			done <- runResult{tr: tr, err: err}
			close(done)
		}()
		t.Cleanup(func() {
			stop()
			select {
			case <-done:
			case <-time.After(3 * time.Second):
				t.Error("launcher cleanup did not finish")
			}
		})

		events := waitForEvents(t, eventFile, 4, func(events []recordedEvent) bool {
			roles := map[string]bool{}
			for _, event := range events {
				if event.Kind == "start" {
					roles[event.Role] = true
				}
			}
			return roles["supervisor"] && roles["upgrade-worker"] && roles["manager"] && roles["ingress"]
		})
		startedPIDs := map[string]int{}
		for _, event := range events {
			if event.Kind == "start" {
				startedPIDs[event.Role] = event.PID
			}
		}

		if err := syscall.Kill(os.Getpid(), syscall.SIGUSR1); err != nil {
			t.Fatalf("send SIGUSR1: %v", err)
		}
		var res runResult
		select {
		case res = <-done:
		case <-time.After(5 * time.Second):
			t.Fatal("timed out waiting for SIGUSR1 activation transition")
		}
		if res.err != nil {
			t.Fatalf("RunSupervisorWithSlotTransition returned error: %v", res.err)
		}
		if res.tr == nil {
			t.Fatal("expected non-nil *ExecTransition on Native SIGUSR1 activation restart")
		}
		if res.tr.Path != wantLauncherPath {
			t.Fatalf("ExecTransition.Path = %q, want %q", res.tr.Path, wantLauncherPath)
		}
		if !slices.Equal(res.tr.Args, wantArgs) {
			t.Fatalf("ExecTransition.Args = %v, want %v", res.tr.Args, wantArgs)
		}
		trEnv := parseEnvironMap(res.tr.Env)
		if trEnv["KEEP_NATIVE_ENV"] != "1" || trEnv["CPAMP_BASE_INSTALL_ROOT"] != "/opt/cpamp" || trEnv["CPAMP_BASE_VERSION"] != "v2.0.0-beta.2" {
			t.Fatalf("unexpected ExecTransition.Env: %v", res.tr.Env)
		}
		if !onBeforeExecCalled.Load() {
			t.Fatal("expected OnBeforeExec to run before activation re-exec")
		}
		for role, pid := range startedPIDs {
			if err := syscall.Kill(pid, 0); err != syscall.ESRCH {
				t.Fatalf("child %s (pid %d) survived activation transition: %v", role, pid, err)
			}
		}
	})

	t.Run("sigterm_stops_cleanly_without_exec_transition", func(t *testing.T) {
		eventFile := filepath.Join(t.TempDir(), "events.log")
		supAddr := reserveLoopbackAddr(t)
		managerAddr := reserveLoopbackAddr(t)
		worker := helperChildSpec(t, "upgrade-worker", "CPAMP_TEST_EVENT_FILE="+eventFile)
		var onBeforeExecCalled atomic.Bool

		cfg := SupervisorConfig{
			SupervisorSpec:      helperChildSpec(t, "supervisor", "CPAMP_TEST_EVENT_FILE="+eventFile, "CPAMP_TEST_TCP_LISTEN_ADDR="+supAddr),
			ManagerSpec:         helperChildSpec(t, "manager", "CPAMP_TEST_EVENT_FILE="+eventFile, "CPAMP_TEST_HTTP_LISTEN_ADDR="+managerAddr),
			IngressSpec:         helperChildSpec(t, "ingress", "CPAMP_TEST_EVENT_FILE="+eventFile),
			UpgradeSpec:         &worker,
			NativeMode:          true,
			SupervisorTCPAddr:   supAddr,
			ManagerHealthURL:    "http://" + managerAddr + "/health",
			Timings:             fastTimings(),
			Stdout:              io.Discard,
			Stderr:              io.Discard,
			CurrentLauncherPath: filepath.Join(t.TempDir(), "cpamp-launcher"),
			OnBeforeExec:        func() { onBeforeExecCalled.Store(true) },
		}

		ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, syscall.SIGINT)
		defer stop()

		type runResult struct {
			tr  *ExecTransition
			err error
		}
		done := make(chan runResult, 1)
		go func() {
			tr, err := RunSupervisorWithSlotTransition(ctx, cfg)
			done <- runResult{tr: tr, err: err}
			close(done)
		}()
		t.Cleanup(func() {
			stop()
			select {
			case <-done:
			case <-time.After(3 * time.Second):
				t.Error("launcher cleanup did not finish")
			}
		})

		events := waitForEvents(t, eventFile, 4, func(events []recordedEvent) bool {
			roles := map[string]bool{}
			for _, event := range events {
				if event.Kind == "start" {
					roles[event.Role] = true
				}
			}
			return roles["supervisor"] && roles["upgrade-worker"] && roles["manager"] && roles["ingress"]
		})
		startedPIDs := map[string]int{}
		for _, event := range events {
			if event.Kind == "start" {
				startedPIDs[event.Role] = event.PID
			}
		}

		if err := syscall.Kill(os.Getpid(), syscall.SIGTERM); err != nil {
			t.Fatalf("send SIGTERM: %v", err)
		}
		var res runResult
		select {
		case res = <-done:
		case <-time.After(5 * time.Second):
			t.Fatal("timed out waiting for SIGTERM clean shutdown")
		}
		if res.err != nil {
			t.Fatalf("RunSupervisorWithSlotTransition returned error on SIGTERM: %v", res.err)
		}
		if res.tr != nil {
			t.Fatalf("expected nil *ExecTransition on SIGTERM clean stop, got %+v", res.tr)
		}
		if onBeforeExecCalled.Load() {
			t.Fatal("OnBeforeExec must not run on SIGTERM clean stop")
		}
		for role, pid := range startedPIDs {
			if err := syscall.Kill(pid, 0); err != syscall.ESRCH {
				t.Fatalf("child %s (pid %d) survived SIGTERM shutdown: %v", role, pid, err)
			}
		}
	})
}

func TestSubprocessNativeActivationSIGUSR1ReexecsIntoNormalV2AndSIGTERMExitsZero(t *testing.T) {
	fx := setupSubprocessNativeFixture(t, "v2.0.0-beta.2")
	shortRunDir, err := os.MkdirTemp("/tmp", "cpamp-act-*")
	if err != nil {
		t.Fatalf("create short run dir: %v", err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(shortRunDir) })
	nativeSocket := filepath.Join(shortRunDir, "cpamp-upgrade", "worker.sock")
	markerFile := filepath.Join(fx.HomeDir, "upgrade-required.marker")
	if err := os.WriteFile(markerFile, []byte("pending\n"), 0o600); err != nil {
		t.Fatalf("write marker file: %v", err)
	}

	cmd, launcherLogs := startSubprocessLauncher(
		t,
		fx,
		"CPAMP_NATIVE_RUN_DIR="+shortRunDir,
		"CPAMP_UPGRADE_WORKER_SOCKET="+nativeSocket,
		"CPAMP_UPGRADE_SOURCE_ROOT="+fx.DataDir,
		"CPAMP_TEST_UPGRADE_REQUIRED_MARKER="+markerFile,
	)
	initialLauncherPID := cmd.Process.Pid

	var initialHealth map[string]any
	waitForConditionMsg(t, 15*time.Second, func() bool {
		h, ok := queryManagerHealthMap(fx.ManagerAddr)
		if !ok {
			return false
		}
		initialHealth = h
		return h["upgrade_socket"] == nativeSocket
	}, func() string { return launcherLogs.String() })

	if got := int(initialHealth["launcher_pid"].(float64)); got != initialLauncherPID {
		t.Fatalf("initial launcher_pid = %d, want %d", got, initialLauncherPID)
	}
	initialManagerPID := int(initialHealth["manager_pid"].(float64))

	// Trigger activation through the simulated upgrade-worker Unix socket.
	unixClient := &http.Client{
		Transport: &http.Transport{
			DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
				var d net.Dialer
				return d.DialContext(ctx, "unix", nativeSocket)
			},
		},
		Timeout: 5 * time.Second,
	}
	resp, err := unixClient.Post("http://upgrade-worker/activate", "application/json", nil)
	if err != nil {
		t.Fatalf("POST /activate over upgrade socket failed: %v\nlogs:\n%s", err, launcherLogs.String())
	}
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("POST /activate status = %d, want 200", resp.StatusCode)
	}

	// Launcher must re-exec in-place under the SAME PID, re-run --check (now false),
	// strip CPAMP_UPGRADE_* from Manager, and keep serving healthy v2 without upgrade-worker.
	var postHealth map[string]any
	waitForConditionMsg(t, 15*time.Second, func() bool {
		h, ok := queryManagerHealthMap(fx.ManagerAddr)
		if !ok {
			return false
		}
		mgrPID, okPID := h["manager_pid"].(float64)
		if !okPID || int(mgrPID) == initialManagerPID {
			return false
		}
		postHealth = h
		return h["upgrade_socket"] == ""
	}, func() string { return launcherLogs.String() })

	if got := int(postHealth["launcher_pid"].(float64)); got != initialLauncherPID {
		t.Fatalf("post-activation launcher_pid = %d, want preserved PID %d", got, initialLauncherPID)
	}
	if _, err := os.Lstat(nativeSocket); !os.IsNotExist(err) {
		t.Fatalf("upgrade worker socket %s still exists after activation re-exec: %v", nativeSocket, err)
	}

	// External SIGTERM (systemctl stop) must still stop cpamp-launcher cleanly with exit 0.
	if err := cmd.Process.Signal(syscall.SIGTERM); err != nil {
		t.Fatalf("send SIGTERM to launcher: %v", err)
	}
	waitCh := make(chan error, 1)
	go func() { waitCh <- cmd.Wait() }()
	select {
	case waitErr := <-waitCh:
		if waitErr != nil {
			t.Fatalf("launcher SIGTERM exit error = %v, want clean exit 0\nlogs:\n%s", waitErr, launcherLogs.String())
		}
	case <-time.After(10 * time.Second):
		_ = cmd.Process.Kill()
		t.Fatalf("timed out waiting for launcher clean SIGTERM exit\nlogs:\n%s", launcherLogs.String())
	}
}
