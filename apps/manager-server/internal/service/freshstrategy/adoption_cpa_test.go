package freshstrategy

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/domain/bootstrap"
	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/model"
	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/repository/freshstore"
	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/repository/sqlite"
	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/security"
	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/service/cpa"
	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/service/freshadopt"
	runtimeservice "github.com/seakee/cpa-manager-plus/apps/manager-server/internal/service/runtime"
)

const (
	realCPA8Version           = cpa.AcceptedLegacyManagedVersion
	realCPA8HeaderVersion     = "8.1.12"
	legacyTransitionOutputKey = "CPAMP_TEST_FRESH_TRANSITION_OUT"
	legacyTransitionHeadKey   = "CPAMP_TEST_FRESH_TRANSITION_HEAD"
	legacyTransitionTreeKey   = "CPAMP_TEST_FRESH_TRANSITION_TREE"
	evidenceSourceHeadKey     = "CPAMP_TEST_FRESH_TRANSITION_SOURCE_HEAD"
	adoptionResourceOutputKey = "CPAMP_TEST_FRESH_RESOURCE_OUT_DIR"
	// destinationAddress is the listener the Runtime image stages: Compose sets
	// CPAMP_RUNTIME_CPA_ADDR to this address and CPAMP_RUNTIME_CPA_UID/GID to the
	// image's CPA identity, so the destination document carries
	// server.host 0.0.0.0 and server.port 8317. The Adopt posture pins both, so
	// evidence against any other listener would prove a destination the product
	// never stages.
	destinationAddress = "127.0.0.1:8317"
	destinationCpaUID  = "10001"
	destinationCpaGID  = "10001"
)

func realCPA8PlatformProfile(t *testing.T, platform string) (version, archiveSHA256, binarySHA256, candidateID string) {
	t.Helper()
	version, archiveSHA256, binarySHA256, ok := cpa.AcceptedLegacyManagedProfile(platform)
	if !ok {
		t.Fatalf("unsupported CPA qualification platform %q", platform)
	}
	arch := strings.TrimPrefix(platform, "linux/")
	candidateID = "CPA8-" + strings.TrimPrefix(version, "v") + "-linux-" + arch + "-plugin"
	return version, archiveSHA256, binarySHA256, candidateID
}

func currentRealCPA8Platform(t *testing.T) string {
	t.Helper()
	platform := "linux/" + runtime.GOARCH
	if _, _, _, ok := cpa.AcceptedLegacyManagedProfile(platform); !ok {
		t.Fatalf("unsupported CPA qualification platform %q", platform)
	}
	return platform
}

// These controlled-source runs are implementation evidence, not an independent
// acceptance. Only the test constructor injects resource/profile qualification.
//
// The legacy_managed case points Fresh at a real pinned CPA v8.1.12 process
// started with a legacy-layout configuration document. The legacy v0 safe read
// observes that process (`X-CPA-VERSION: 8.1.12`); the existing Supervisor
// StageDestination child operation then creates the Manager-owned exact v8
// destination, proving the staging-v8 transition without running any < v8
// executable.
func TestAdoptionExactCPAV8WithSupervisor(t *testing.T) {
	cpaPath, supervisorPath := os.Getenv("CPAMP_TEST_CPA_V8"), os.Getenv("CPAMP_TEST_RUNTIME")
	if cpaPath == "" || supervisorPath == "" {
		t.Skip("requires exact CPA candidate and built Supervisor; CI runs explicitly")
	}
	legacyCPAPath := os.Getenv("CPAMP_TEST_CPA_LEGACY")
	if legacyCPAPath == "" {
		legacyCPAPath = cpaPath
	}
	if runtime.GOOS != "linux" || (runtime.GOARCH != "amd64" && runtime.GOARCH != "arm64") {
		t.Fatal("exact evidence requires linux/amd64 or linux/arm64")
	}
	platform := currentRealCPA8Platform(t)
	targetVersion, targetArchiveSHA256, targetBinarySHA256, _ := realCPA8PlatformProfile(t, platform)
	data, err := os.ReadFile(cpaPath)
	if err != nil {
		t.Fatal(err)
	}
	digest := sha256.Sum256(data)
	if hex.EncodeToString(digest[:]) != targetBinarySHA256 {
		t.Fatal("candidate executable digest mismatch")
	}
	for _, class := range []bootstrap.AdoptSourceClass{bootstrap.AdoptNetworkExisting, bootstrap.AdoptLegacyManaged} {
		t.Run(string(class), func(t *testing.T) {
			root := t.TempDir()
			sourceRoot := filepath.Join(root, "source")
			// The Supervisor root is named exactly as it is in the installation
			// (`<runtime root>/supervisor`, journal beside the destination). The
			// Adopt posture pins the Supervisor-owned directories, so a harness that
			// laid them out differently would prove a destination the product never
			// stages.
			targetRoot := filepath.Join(root, "supervisor")
			for _, dir := range []string{sourceRoot, targetRoot, filepath.Join(sourceRoot, "auth")} {
				if err := os.Mkdir(dir, 0o700); err != nil {
					t.Fatal(err)
				}
			}
			if os.Geteuid() != 0 {
				// The image's layout is root-owned: /runtime is 0711 and the
				// Supervisor root is root:<cpa gid> 0710, with the CPA child running as
				// the image identity. Without that, the destination cannot start.
				t.Fatal("the exact destination layout requires root")
			}
			if err := os.Chmod(root, 0o711); err != nil {
				t.Fatal(err)
			}
			// In the image the runtime root sits under a traversable parent (`/` is
			// 0755). The testing package's own temp parent is 0700 root-owned, so the
			// CPA identity could not reach the runtime root at all: CPA v8 failed to
			// open its own config with permission denied and never listened, which no
			// product proof can succeed against. Make the path to the runtime root
			// traversable for the child, as the image's is; the runtime root and the
			// Supervisor root keep the image's modes.
			if err := os.Chmod(filepath.Dir(root), 0o711); err != nil {
				t.Fatal(err)
			}
			if err := os.Chown(targetRoot, 0, 10001); err != nil {
				t.Fatal(err)
			}
			if err := os.Chmod(targetRoot, 0o710); err != nil {
				t.Fatal(err)
			}
			// The destination port is the image's single port, so consecutive
			// subtests wait for the previous child to release it.
			waitTest(t, func() bool {
				listener, err := net.Listen("tcp", destinationAddress)
				if err != nil {
					return false
				}
				return listener.Close() == nil
			})
			sourceAddr, targetAddr, runtimeAddr := freeTestAddress(t), destinationAddress, freeTestAddress(t)
			sourceURL := "http://" + sourceAddr
			sourceKey := "isolated-source-management-key"
			clientKeys := make([]string, 133)
			for i := range clientKeys {
				clientKeys[i] = "isolated-client-" + strconv.Itoa(i)
			}
			var source *exec.Cmd
			if class == bootstrap.AdoptLegacyManaged {
				if legacyCPAPath == "" {
					t.Fatalf("legacy_managed evidence requires pinned CPA %s executable", targetVersion)
				}
				legacyBytes, err := os.ReadFile(legacyCPAPath)
				if err != nil {
					t.Fatal(err)
				}
				legacyDigest := sha256.Sum256(legacyBytes)
				if hex.EncodeToString(legacyDigest[:]) != targetBinarySHA256 {
					t.Fatalf("legacy_managed CPA executable does not match the accepted %s source profile for %s", targetVersion, platform)
				}
				if archive := os.Getenv("CPAMP_TEST_CPA_LEGACY_ARCHIVE_SHA256"); archive != "" && archive != targetArchiveSHA256 {
					t.Fatalf("legacy_managed CPA archive does not match the accepted %s source profile for %s", targetVersion, platform)
				}
				_, sourcePort, _ := net.SplitHostPort(sourceAddr)
				legacyConfig := map[string]any{
					"host":              "127.0.0.1",
					"port":              json.Number(sourcePort),
					"auth-dir":          filepath.Join(sourceRoot, "auth"),
					"remote-management": map[string]any{"secret-key": sourceKey, "disable-control-panel": true, "disable-auto-update-panel": true},
					"api-keys":          clientKeys,
					"plugins":           map[string]any{"enabled": false},
				}
				configPath := filepath.Join(sourceRoot, "config.yaml")
				writeTestJSON(t, configPath, legacyConfig)
				source = exec.Command(legacyCPAPath, "-config", configPath)
				source.Dir = sourceRoot
				if err = source.Start(); err != nil {
					t.Fatal(err)
				}
				defer killTestProcess(source)
				waitTest(t, func() bool {
					observed, err := cpa.ReadLegacyManagedAdoptionSnapshot(t.Context(), sourceURL, sourceKey)
					return err == nil && slices.Equal(observed.APIKeys, clientKeys)
				})
				if _, err := cpa.ReadLegacyManagedAdoptionSnapshot(t.Context(), sourceURL, "wrong-source-management-key"); !errors.Is(err, cpa.LegacyAuthenticationRejected) {
					t.Fatalf("legacy_managed v0 surface did not enforce management authentication: %v", err)
				}
				waitClientModels(t, sourceAddr, clientKeys[0])
			} else {
				_, sourcePort, _ := net.SplitHostPort(sourceAddr)
				// The source carries a non-default value in every migrated kind, so
				// the adoption executor has something real to copy out of it.
				sourceConfig := map[string]any{
					"config-version": 8,
					"server": map[string]any{
						"host":         "127.0.0.1",
						"port":         json.Number(sourcePort),
						"github-token": "test-github-token",
					},
					"oauth": map[string]any{
						"auth-dir":              filepath.Join(sourceRoot, "auth"),
						"model-alias":           map[string]any{"claude": []any{map[string]any{"name": "claude-3", "alias": "claude-alias"}}},
						"excluded-models":       map[string]any{"gemini": []any{"gemini-hidden"}},
						"settings":              map[string]any{"claude": []any{map[string]any{"name": "claude-3", "max-context-length": json.Number("200000")}}},
						"request-scoped-errors": map[string]any{"claude": []any{map[string]any{"status": json.Number("429"), "action": "stop"}}},
						"providers": map[string]any{
							"codex": map[string]any{
								"live-media-relay": map[string]any{
									"enabled":                    true,
									"disable-private-remote-ips": true,
									"udp-port-min":               json.Number("40000"),
									"udp-port-max":               json.Number("40100"),
									"ice-servers": []any{
										map[string]any{
											"urls":       []any{"turns:relay.internal:5349"},
											"username":   "test-turn-user",
											"credential": "test-turn-cred",
										},
									},
								},
							},
						},
					},
					"management": map[string]any{"secret-key": sourceKey, "disable-control-panel": true, "disable-auto-update-panel": true},
					"access":     map[string]any{"api-keys": clientKeys},
					"plugins": map[string]any{
						"enabled":       false,
						"store-sources": []any{"https://plugins.internal/index.json"},
						"configs":       map[string]any{"demo-plugin": map[string]any{"timeout": json.Number("10")}},
					},
					"observability": map[string]any{
						"logs": map[string]any{"debug": true, "request-log": true},
					},
					"credentials": map[string]any{
						"concurrency": map[string]any{"max-limit": json.Number("8"), "reclaim-grace": "15s", "lifecycle-config-revision": json.Number("99")},
					},
					"routing": map[string]any{
						"strategy":           "round-robin",
						"force-model-prefix": true,
						"retry":              map[string]any{"request-retry": json.Number("4"), "max-retry-credentials": json.Number("3")},
						"cooldown":           map[string]any{"disable-cooling": true},
					},
					"requests": map[string]any{
						"proxy-url": "http://proxy.internal:8080",
						"streaming": map[string]any{"keepalive-seconds": json.Number("120")},
						"payload":   map[string]any{"default": []any{map[string]any{"models": []any{map[string]any{"name": "gpt-4o"}}, "params": map[string]any{"temperature": json.Number("1")}}}},
					},
					"multimedia": map[string]any{"disable-image-generation": "chat"},
					"upstream":   map[string]any{"codex": map[string]any{"response-steering": true}, "claude": map[string]any{"model-level-cooling": true}},
					"client":     map[string]any{"codex": map[string]any{"enable-apply-patch": true}},
					"api-keys": map[string]any{
						"claude": []any{map[string]any{"name": "claude-group", "keys": []any{map[string]any{"api-key": "src-provider-claude-key"}}}},
					},
				}
				for name, body := range classSourceCredentials() {
					writeTestJSON(t, filepath.Join(sourceRoot, "auth", name), body)
				}
				configPath := filepath.Join(sourceRoot, "config.yaml")
				writeTestJSON(t, configPath, sourceConfig)
				source = exec.Command(cpaPath, "-config", configPath)
				source.Dir = sourceRoot
				if err = source.Start(); err != nil {
					t.Fatal(err)
				}
				defer killTestProcess(source)
				waitTest(t, func() bool {
					_, err := cpa.ReadV8AdoptionKeys(t.Context(), sourceURL, sourceKey)
					return err == nil
				})
			}
			before := directoryDigest(t, sourceRoot)
			manifest := filepath.Join(targetRoot, "artifact.json")
			writeTestJSON(t, manifest, map[string]any{"schemaVersion": 1, "engine": "cpa", "version": targetVersion, "artifactId": "sha256:" + targetBinarySHA256})
			token := "isolated-runtime-transport-token"
			supervisor := exec.Command(supervisorPath)
			supervisor.Dir = targetRoot
			supervisor.Env = append(os.Environ(), "CPAMP_RUNTIME_ADDR="+runtimeAddr, "CPAMP_RUNTIME_IDENTITY=isolated-adopt-runtime", "CPAMP_RUNTIME_TOKEN="+token, "CPAMP_RUNTIME_JOURNAL_PATH="+filepath.Join(targetRoot, "operations.sqlite"), "CPAMP_CPA_EXECUTABLE="+cpaPath, "CPAMP_CPA_ARTIFACT_MANIFEST="+manifest, "CPAMP_RUNTIME_CPA_ADDR="+targetAddr,
				"CPAMP_RUNTIME_CPA_UID="+destinationCpaUID, "CPAMP_RUNTIME_CPA_GID="+destinationCpaGID)
			if err = supervisor.Start(); err != nil {
				t.Fatal(err)
			}
			defer killTestProcess(supervisor)
			direct := runtimeservice.NewEmbeddedClient("http://"+runtimeAddr, token)
			var status model.RuntimeObservedStatus
			waitTest(t, func() bool { var err error; status, err = direct.Status(t.Context()); return err == nil })
			defer func() {
				ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
				defer cancel()
				current, err := direct.Status(ctx)
				if err == nil {
					_, _ = direct.Stop(ctx, model.RuntimeMutationRequest{OperationID: "test-destination-cleanup", ExpectedRuntimeIdentity: current.Identity, ExpectedRuntimeGeneration: current.Generation})
				}
			}()
			upstream, _ := url.Parse("http://" + runtimeAddr)
			transport := http.DefaultTransport.(*http.Transport).Clone()
			transport.Proxy = nil
			defer transport.CloseIdleConnections()
			var lostStage, lostStart atomic.Bool
			var stageRequests, startRequests atomic.Int32
			proxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				request := r.Clone(r.Context())
				request.URL.Scheme = upstream.Scheme
				request.URL.Host = upstream.Host
				request.RequestURI = ""
				response, err := transport.RoundTrip(request)
				if err != nil {
					w.WriteHeader(502)
					return
				}
				defer response.Body.Close()
				body, _ := io.ReadAll(io.LimitReader(response.Body, 64<<10))
				if r.URL.Path == "/v1/runtime/operations/stage-destination" && response.StatusCode == 200 {
					stageRequests.Add(1)
				}
				if r.URL.Path == "/v1/runtime/operations/start" && response.StatusCode == 200 {
					startRequests.Add(1)
				}
				lose := r.URL.Path == "/v1/runtime/operations/stage-destination" && !lostStage.Swap(true) || r.URL.Path == "/v1/runtime/operations/start" && !lostStart.Swap(true)
				if lose && response.StatusCode == 200 {
					conn, _, err := w.(http.Hijacker).Hijack()
					if err == nil {
						_ = conn.Close()
					}
					return
				}
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(response.StatusCode)
				_, _ = w.Write(body)
			}))
			defer proxy.Close()
			client := runtimeservice.NewEmbeddedClient(proxy.URL, token)
			protector, _ := security.NewProtector([]byte("isolated-exact-cpa-data-key"))
			q := qualified()
			q.StagingV8TransitionQualified = class == bootstrap.AdoptLegacyManaged
			expectedArtifact := model.RuntimeArtifactID("sha256:" + targetBinarySHA256)
			options := Options{Runtime: client, Protector: protector, Qualification: q, QualifiedArtifactID: expectedArtifact, AdoptionResources: acceptedKeys(), DestinationBaseURL: "http://" + targetAddr}
			request := Request{Strategy: bootstrap.AdoptExisting, BaseURL: sourceURL, ManagementKey: sourceKey, AdoptSourceClass: class, ExpectedRuntimeIdentity: status.Identity, ExpectedRuntimeGeneration: status.Generation, ExpectedArtifactID: options.QualifiedArtifactID}
			dbPath := filepath.Join(root, "manager.sqlite")
			db, err := sqlite.Open(dbPath)
			if err != nil {
				t.Fatal(err)
			}
			defer func() { _ = db.Close() }()
			admin, _ := security.NewAdminCredential("isolated-cpa-adoption-admin-key", "host")
			identity := bootstrap.FreshIdentity{AdmissionID: "real-admission", InstallationID: "real-installation", Generation: "real-generation", DatabasePath: dbPath, OperationID: "real-adopt-operation"}
			store := freshstore.New(db)
			record, err := store.Create(t.Context(), identity, &admin)
			if err != nil {
				t.Fatal(err)
			}
			staged, err := New(options).Execute(t.Context(), record.Operation, request)
			if err != nil {
				t.Fatal(err)
			}
			record, err = store.Update(t.Context(), identity, record.Operation.Revision, func(r *freshstore.Record) error {
				r.Operation.Strategy = staged.Checkpoint
				r.AdoptionCiphertext = staged.AdoptionCiphertext
				return nil
			})
			if err != nil {
				t.Fatal(err)
			}
			// Reopen actual SQLite before effects, then reconstruct the adapter for
			// every retry. The frozen encrypted payload survives a Manager restart.
			if err = db.Close(); err != nil {
				t.Fatal(err)
			}
			db, err = sqlite.Open(dbPath)
			if err != nil {
				t.Fatal(err)
			}
			store = freshstore.New(db)
			record, err = store.Load(t.Context())
			if err != nil {
				t.Fatal(err)
			}
			request.AdoptionCiphertext = record.AdoptionCiphertext
			stageCallsBefore, startCallsBefore := stageRequests.Load(), startRequests.Load()
			for i := 0; i < 2; i++ {
				if result, err := New(options).Execute(t.Context(), record.Operation, request); err == nil || result.Checkpoint.Stage == "committed" {
					t.Fatal("lost mutation response committed target")
				}
			}
			if record.Operation.Strategy.Stage != "staged" {
				t.Fatal("durable checkpoint committed before verified readback")
			}
			var committed Result
			waitTest(t, func() bool {
				var err error
				committed, err = New(options).Execute(t.Context(), record.Operation, request)
				return err == nil && committed.Checkpoint.Stage == "committed"
			})
			record, err = store.Update(t.Context(), identity, record.Operation.Revision, func(r *freshstore.Record) error {
				r.Operation.Strategy = committed.Checkpoint
				r.Connection = &model.ManagerCPAConnectionConfig{CPABaseURL: committed.Connection.BaseURL, ManagementKey: committed.Connection.ManagementKeyCiphertext}
				return nil
			})
			if err != nil {
				t.Fatal(err)
			}
			if _, err = New(options).Execute(t.Context(), record.Operation, request); err != nil {
				t.Fatal("committed replay", err)
			}
			stageCallsCommitted, startCallsCommitted := stageRequests.Load(), startRequests.Load()
			if stageCallsCommitted == stageCallsBefore || startCallsCommitted == startCallsBefore {
				t.Fatal("lost responses were not actually exercised")
			}
			if _, err = New(options).Execute(t.Context(), record.Operation, request); err != nil || stageRequests.Load() != stageCallsCommitted || startRequests.Load() != startCallsCommitted {
				t.Fatal("committed replay mutated destination or changed child operation IDs")
			}
			// Never alias the preserved source with the Manager-owned destination.
			if committed.Connection.BaseURL != "http://"+targetAddr || committed.Connection.BaseURL == sourceURL {
				t.Fatal("destination aliased the preserved source")
			}
			if before != directoryDigest(t, sourceRoot) {
				t.Fatal("source config or native resource state changed")
			}
			if !lostStage.Load() || !lostStart.Load() || !record.Operation.GatewayPending {
				t.Fatal("lost response/Gateway boundary was not exercised")
			}

			// Decrypt the Manager-owned destination snapshot only to verify its
			// bounds: same Fresh child OperationID, new management key, source
			// client keys, exact artifact.
			plainSnapshot, err := protector.UnprotectString(record.AdoptionCiphertext)
			if err != nil {
				t.Fatal(err)
			}
			var snapshot adoptionSnapshot
			if err = json.Unmarshal([]byte(plainSnapshot), &snapshot); err != nil {
				t.Fatal(err)
			}
			if snapshot.SourceManagementKey != sourceKey || snapshot.DestinationURL != "http://"+targetAddr ||
				snapshot.Destination.OperationID != string(identity.OperationID)+":adopt-destination" ||
				snapshot.Destination.SourceClass != string(class) ||
				snapshot.Destination.ExpectedActiveArtifactID != expectedArtifact ||
				snapshot.Destination.ManagementKey == sourceKey || len(snapshot.Destination.ManagementKey) != 64 {
				t.Fatalf("destination snapshot bounds changed: %+v", snapshot.Destination)
			}
			if !reflect.DeepEqual(snapshot.Destination.APIKeys, clientKeys) {
				t.Fatal("destination did not receive the source client API keys")
			}
			destinationKeys, err := cpa.ReadV8AdoptionKeys(t.Context(), "http://"+targetAddr, snapshot.Destination.ManagementKey)
			if err != nil || !reflect.DeepEqual(destinationKeys, clientKeys) {
				t.Fatalf("destination v8 readback: %v %v", destinationKeys, err)
			}
			if err = cpa.VerifyV8Adoption(t.Context(), "http://"+targetAddr, snapshot.Destination.ManagementKey, clientKeys); err != nil {
				t.Fatalf("destination verification: %v", err)
			}
			finalStatus, err := direct.Status(t.Context())
			if err != nil || finalStatus.ActiveGatewayArtifact == nil || finalStatus.ActiveGatewayArtifact.ArtifactID != expectedArtifact ||
				string(finalStatus.CPAObservedVersion) != targetVersion || finalStatus.Identity != status.Identity || finalStatus.Generation != status.Generation {
				t.Fatalf("destination is not the accepted exact v8 target: %+v %v", finalStatus, err)
			}
			// The exact v8 destination serves the v0 compatibility endpoint with
			// X-CPA-VERSION: 8.1.12. Self-adoption against the destination URL is
			// refused by identity conflict, while any below-v8 v0 surface is
			// refused fail-closed by version metadata.
			directHTTP := &http.Client{Transport: &http.Transport{Proxy: nil}, Timeout: 5 * time.Second}
			v0Request, _ := http.NewRequest(http.MethodGet, "http://"+targetAddr+"/v0/management/config", nil)
			v0Request.Header.Set("Authorization", "Bearer "+snapshot.Destination.ManagementKey)
			v0Response, err := directHTTP.Do(v0Request)
			if err != nil || v0Response.StatusCode != http.StatusOK || v0Response.Header.Get("X-CPA-VERSION") != realCPA8HeaderVersion {
				t.Fatalf("exact v8 destination v0 compatibility endpoint mismatch: err=%v", err)
			}
			_, _ = io.Copy(io.Discard, io.LimitReader(v0Response.Body, 1<<20))
			_ = v0Response.Body.Close()
			selfRequest := request
			selfRequest.BaseURL = "http://" + targetAddr
			selfRequest.AdoptionCiphertext = ""
			var selfBlocker *Blocker
			if _, selfErr := New(options).Execute(t.Context(), operation(), selfRequest); !errors.As(selfErr, &selfBlocker) || selfBlocker.Code != "adoption_destination_identity_conflict" {
				t.Fatalf("self-adoption against the destination URL was not refused: %v", selfErr)
			}
			belowV8 := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				w.Header().Set("Content-Type", "application/json")
				w.Header().Set("X-CPA-VERSION", "7.0.12")
				_, _ = w.Write([]byte(`{"tls":{"enable":false},"api-keys":["obsolete-v7-key"]}`))
			}))
			_, belowV8Err := cpa.ReadLegacyManagedAdoptionSnapshot(t.Context(), belowV8.URL, sourceKey)
			belowV8.Close()
			if !errors.Is(belowV8Err, cpa.LegacySourceProfileUnsupported) {
				t.Fatalf("below-v8 v0 surface was accepted as legacy_managed: %v", belowV8Err)
			}
			// The adopted destination carries the installation's own template facts:
			// usage statistics are on, because Key usage and the Key workspace read
			// the destination's aggregation, and the Adopt posture proves with the
			// install-derived management credential.
			var template struct {
				Observability struct {
					Usage struct {
						Enabled *bool `json:"usage-statistics-enabled"`
					} `json:"usage"`
				} `json:"observability"`
			}
			configRequest, _ := http.NewRequest(http.MethodGet, "http://"+targetAddr+"/v8/management/config", nil)
			configRequest.Header.Set("Authorization", "Bearer "+snapshot.Destination.ManagementKey)
			configResponse, err := directHTTP.Do(configRequest)
			if err != nil {
				t.Fatal(err)
			}
			configBody, _ := io.ReadAll(configResponse.Body)
			_ = configResponse.Body.Close()
			if configResponse.StatusCode != http.StatusOK || json.Unmarshal(configBody, &template) != nil ||
				template.Observability.Usage.Enabled == nil || !*template.Observability.Usage.Enabled {
				t.Fatalf("the adopted destination does not record usage statistics: %s", configBody)
			}
			if snap, snapErr := cpa.ProveAdoptedDestination(t.Context(), "http://"+targetAddr, snapshot.Destination.ManagementKey, targetRoot); snapErr != nil || len(snap) == 0 {
				t.Fatalf("the adopted destination does not prove the install-derived authority: %v", snapErr)
			}
			directHTTP.CloseIdleConnections()
			// Exercise the migrated kinds for real: the adoption executor copies
			// the source's credentials, gateway configuration and provider
			// sections into the exact v8 destination, and only what it recorded as
			// migrated may be claimed in the resource chain.
			kindCounts := witnessMigrationKinds(t, class, sourceURL, sourceKey, "http://"+targetAddr, snapshot.Destination.ManagementKey, len(clientKeys))
			if before != directoryDigest(t, sourceRoot) {
				t.Fatal("the migration executor modified the source")
			}
			if snap, snapErr := cpa.ProveAdoptedDestination(t.Context(), "http://"+targetAddr, snapshot.Destination.ManagementKey, targetRoot); snapErr != nil || len(snap) == 0 {
				t.Fatalf("the adopted destination failed posture proof after full config migration: %v", snapErr)
			}
			// Emit the class-specific resource chain while both the source and the
			// exact v8 destination are still live and verified. It is separate
			// from the legacy transition chain.
			writeAdoptionResourceEvidence(t, class, record, finalStatus, expectedArtifact, sourceURL, sourceKey, clientKeys, kindCounts, snapshot, legacyCPAPath)

			if class == bootstrap.AdoptLegacyManaged {
				// The legacy-managed v8.1.12 process remains live, byte-preserved,
				// and authenticated solely with its own source management secret.
				waitClientModels(t, sourceAddr, clientKeys[0])
				legacy, err := cpa.ReadLegacyManagedAdoptionSnapshot(t.Context(), sourceURL, sourceKey)
				if err != nil || !reflect.DeepEqual(legacy.APIKeys, clientKeys) {
					t.Fatalf("legacy source no longer readable or preserved: %v", err)
				}
				if _, err := cpa.ReadLegacyManagedAdoptionSnapshot(t.Context(), sourceURL, snapshot.Destination.ManagementKey); !errors.Is(err, cpa.LegacyAuthenticationRejected) {
					t.Fatalf("preserved legacy source accepted destination management secret: %v", err)
				}
				if before != directoryDigest(t, sourceRoot) {
					t.Fatal("legacy source changed during transition")
				}
			}

			if _, err = direct.Stop(t.Context(), model.RuntimeMutationRequest{OperationID: "test-restart-owned-target", ExpectedRuntimeIdentity: status.Identity, ExpectedRuntimeGeneration: status.Generation}); err != nil {
				t.Fatal(err)
			}
			restarted := exec.Command(supervisorPath)
			restarted.Dir = supervisor.Dir
			restarted.Env = supervisor.Env
			killTestProcess(supervisor)
			if err = restarted.Start(); err != nil {
				t.Fatal(err)
			}
			defer killTestProcess(restarted)
			waitTest(t, func() bool {
				current, err := direct.Status(t.Context())
				return err == nil && current.Generation != status.Generation
			})
			if _, err = New(options).Execute(t.Context(), record.Operation, request); err == nil {
				t.Fatal("new Supervisor incarnation accepted the old Runtime generation")
			}
			if before != directoryDigest(t, sourceRoot) {
				t.Fatal("Supervisor restart changed source")
			}
			if class == bootstrap.AdoptLegacyManaged {
				keys, err := cpa.ReadLegacyManagedAdoptionSnapshot(t.Context(), sourceURL, sourceKey)
				if err != nil || !reflect.DeepEqual(keys.APIKeys, clientKeys) {
					t.Fatal("qualified legacy source no longer usable")
				}
				// Emit the sanitized manifest/report/observation evidence only
				// after every transition, preservation and restart-fence
				// assertion passed.
				legacyBytes, err := os.ReadFile(legacyCPAPath)
				if err != nil {
					t.Fatal(err)
				}
				writeLegacyTransitionEvidence(t, record, finalStatus, expectedArtifact, legacyBytes)
			} else {
				keys, err := cpa.ReadV8AdoptionKeys(t.Context(), sourceURL, sourceKey)
				if err != nil || !slices.Equal(keys, clientKeys) {
					t.Fatal("qualified staging source no longer usable")
				}
			}
			t.Logf("exact artifact=%s class=%s source-preserved=true destination-readback=true destination-verified=true sqlite-reopen=true lost-stage-reply=true lost-start-reply=true runtime-restart-fenced=true production-acceptance=pending", options.QualifiedArtifactID, class)
		})
	}
}

// writeLegacyTransitionEvidence emits the sanitized, content-addressed CI
// evidence only when the workflow asks for it. It is review input, never
// compiled production authority, and it never writes consumer.json.
func writeLegacyTransitionEvidence(t *testing.T, record freshstore.Record, status model.RuntimeObservedStatus, artifact model.RuntimeArtifactID, legacyBinary []byte) {
	t.Helper()
	name := os.Getenv(legacyTransitionOutputKey)
	if name == "" {
		return
	}
	if strings.TrimSpace(name) != name {
		t.Fatal("invalid transition evidence path")
	}
	head, tree := os.Getenv(legacyTransitionHeadKey), os.Getenv(legacyTransitionTreeKey)
	if !validEvidenceDigest(head, 40) || !validEvidenceDigest(tree, 40) {
		t.Fatal("transition evidence requires exact tested commit and tree")
	}
	platform := currentRealCPA8Platform(t)
	legacyVersion, legacyArchiveSHA256, legacyBinarySHA256, _ := realCPA8PlatformProfile(t, platform)
	legacyDigest := sha256.Sum256(legacyBinary)
	if hex.EncodeToString(legacyDigest[:]) != legacyBinarySHA256 {
		t.Fatalf("legacy_managed CPA executable does not match the accepted %s source profile for %s", legacyVersion, platform)
	}
	manifestName, manifestData, manifest := producerLegacyTransitionManifestForPlatform(t, platform)
	if manifest.SchemaVersion != 1 || manifest.ContractID != "cpamp-cpa-v8-qualification" ||
		!validGoCandidatePlatform(platform, manifest.Candidate.ID, manifest.Candidate.OS, manifest.Candidate.Arch, manifest.Candidate.Platform, manifest.Candidate.AssetName) ||
		manifest.Candidate.DeclaredSHA256 != legacyArchiveSHA256 || manifest.Candidate.ArtifactID != string(artifact) ||
		manifest.LegacySource.Version != legacyVersion ||
		manifest.LegacySource.ArchiveSHA256 != legacyArchiveSHA256 ||
		manifest.LegacySource.BinarySHA256 != legacyBinarySHA256 ||
		len(manifest.Cases) != 1 || manifest.Cases[0].ID != acceptedLegacyTransitionCaseRef {
		t.Fatalf("checked-in transition manifest does not bind this run: %s", manifestName)
	}
	stagingV8Verified := string(status.CPAObservedVersion) == legacyVersion && status.ActiveGatewayArtifact != nil && status.ActiveGatewayArtifact.ArtifactID == artifact
	if !stagingV8Verified || !record.Operation.GatewayPending {
		t.Fatal("transition evidence requires a verified exact v8 destination and pending Gateway")
	}
	observationData, reportData, authorityData := legacyTransitionEvidencePayloadForPlatform(t, platform, manifestData, manifest, artifact,
		stagingV8Verified, record.Operation.GatewayPending, head, tree, os.Getenv(evidenceSourceHeadKey))
	directory := filepath.Dir(name)
	if err := os.WriteFile(name, observationData, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(directory, "fresh-legacy-transition-report.json"), reportData, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(directory, "fresh-legacy-transition-manifest.json"), manifestData, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(directory, "fresh-legacy-transition-authority.json"), authorityData, 0o600); err != nil {
		t.Fatal(err)
	}
}

// legacyTransitionEvidencePayload builds the exact sanitized CI bytes without
// touching the filesystem, so regression tests can feed the same generator
// output back into the production loader.
func legacyTransitionEvidencePayloadForPlatform(t *testing.T, platform string, manifestData []byte, manifest legacyTransitionManifest, artifact model.RuntimeArtifactID, stagingV8Verified, gatewayPending bool, head, tree, sourceHead string) ([]byte, []byte, []byte) {
	t.Helper()
	spec, ok := expectedPlatformSpec(platform)
	if !ok {
		t.Fatalf("unsupported CPA qualification platform %q", platform)
	}
	version, archiveSHA256, binarySHA256, _ := realCPA8PlatformProfile(t, platform)
	observation := map[string]any{
		"schemaVersion":                1,
		"caseRef":                      acceptedLegacyTransitionCaseRef,
		"platform":                     platform,
		"sourceClass":                  string(bootstrap.AdoptLegacyManaged),
		"legacyVersion":                version,
		"legacyArchiveSha256":          archiveSHA256,
		"legacyBinarySha256":           binarySHA256,
		"targetVersion":                version,
		"targetArchiveSha256":          archiveSHA256,
		"targetBinarySha256":           binarySHA256,
		"targetArtifactId":             string(artifact),
		"consumerImplementationSha256": consumerImplementationSHA256(),
		"sourcePreserved":              true,
		"legacyReadVerified":           true,
		"stagingV8Verified":            stagingV8Verified,
		"destinationVerified":          true,
		"gatewayPending":               gatewayPending,
		"sourceHead":                   sourceHead,
		"testedCommit":                 head,
		"testedTree":                   tree,
	}
	observationData := encodeJSON(t, observation)
	observationSHA := sha256Hex(observationData)
	report := map[string]any{
		"schemaVersion":    1,
		"contractId":       manifest.ContractID,
		"manifestRevision": manifest.Revision,
		"manifestSha256":   sha256Hex(manifestData),
		"runtime":          map[string]any{"platform": platform, "arch": spec.goArch},
		"run":              map[string]any{"id": "cpamp-fresh-legacy-transition-" + spec.goArch + "-" + head[:12], "runnerCommit": head, "testedTree": tree},
		"artifactObservation": map[string]any{
			"candidateRef":          manifest.Candidate.ID,
			"provenance":            "locally-verified",
			"observedArchiveSha256": archiveSHA256,
			"observedBinarySha256":  binarySHA256,
		},
		"results": []any{map[string]any{
			"caseRef": acceptedLegacyTransitionCaseRef, "executionState": "completed",
			"assertionOutcome": "pass", "capability": "supported",
			"evidenceRefs": []string{acceptedLegacyTransitionCaseRef},
		}},
		"evidence": []any{map[string]any{"id": acceptedLegacyTransitionCaseRef, "kind": "sanitized-trace", "sha256": observationSHA}},
	}
	reportData := encodeJSON(t, report)
	reportSHA := sha256Hex(reportData)
	authority := map[string]any{
		"schemaVersion": 1,
		"caseRef":       acceptedLegacyTransitionCaseRef,
		"profile":       acceptedLegacyTransitionProfile,
		"manifest":      map[string]any{"file": "fresh-legacy-transition-manifest.json", "sha256": sha256Hex(manifestData)},
		"report":        map[string]any{"file": "fresh-legacy-transition-report.json", "sha256": reportSHA},
		"observation":   map[string]any{"file": "fresh-legacy-transition.json", "sha256": observationSHA},
		"legacyVersion": version, "legacyArchiveSha256": archiveSHA256,
		"legacyBinarySha256":   binarySHA256,
		"targetArtifactId":     string(artifact),
		"productionAcceptance": "pending",
	}
	return observationData, reportData, encodeJSON(t, authority)
}

// classSourceCredentials are the credential files a v8 source of this run
// serves. They are real CPA auth-file shapes: `buildAuthFromFileData` requires a
// JSON object before it will synthesize anything, so a body that is not one can
// never be copied and is not part of the claim.
func classSourceCredentials() map[string]map[string]any {
	return map[string]map[string]any{
		"evidence-claude.json": {"type": "claude", "access_token": "class-claude-token"},
		"evidence-codex.json":  {"type": "codex", "access_token": "class-codex-token", "disabled": true},
	}
}

// witnessMigrationKinds runs the real adoption executor from the live source to
// the verified exact v8 destination and returns the per-kind item counts it
// actually recorded as migrated. A kind with no migrated item is absent from the
// map, so the evidence can never claim more than the executor copied.
//
// This is the only producer of those counts. Asserting them would make the
// resource chain self-referential; running the executor against two real CPA
// processes is what makes a `migrate` decision evidence-backed.
func witnessMigrationKinds(t *testing.T, class bootstrap.AdoptSourceClass, sourceURL, sourceKey, destinationURL, destinationKey string, clientKeyCount int) map[string]int {
	t.Helper()
	// The client keys are the one kind every source class carries: the
	// destination was brought up with the source's own key list and the class
	// chain read it back above.
	counts := map[string]int{"client-api-keys": clientKeyCount}
	if class != bootstrap.AdoptNetworkExisting {
		// This pinned CPA v8 legacy-layout profile qualifies only the safe-read
		// client-key transfer. It does not grant the executor authority to migrate
		// credentials or other configuration through the source's v8 APIs.
		return counts
	}
	source, err := freshadopt.NewSource(t.Context(), freshadopt.Endpoint{BaseURL: sourceURL, ManagementKey: sourceKey})
	if err != nil {
		t.Fatal(err)
	}
	defer source.Close()
	destination, err := freshadopt.NewDestination(t.Context(), freshadopt.Endpoint{BaseURL: destinationURL, ManagementKey: destinationKey})
	if err != nil {
		t.Fatal(err)
	}
	defer destination.Close()
	// The source document is read before the run and compared with the
	// destination afterwards. This is an independent observation of both ends:
	// the executor's own outcomes are not taken on trust.
	sourceDocument, err := source.ReadConfigDocument(t.Context())
	if err != nil {
		t.Fatalf("source configuration unavailable: %v", err)
	}
	initialConcurrency, initialConcPresence, _ := destination.ReadConfigValue(t.Context(), "credentials.concurrency")
	initialConcurrencyRevs := extractWitnessConcurrencyRevisions(initialConcurrency)
	// The checkpoint is the durable record the run is building; a run whose
	// record the store would refuse is not evidence of anything.
	var durable freshstore.AdoptionSummary
	result, err := freshadopt.New(source, destination, decisionsForMigratedRefs()).Run(t.Context(), freshstore.AdoptionSummary{}, func(current freshstore.AdoptionSummary) error {
		durable = current
		return nil
	})
	if err != nil {
		t.Fatalf("adoption executor: %v", err)
	}
	if err = freshstore.ValidateAdoptionSummary(result.Summary); err != nil {
		t.Fatalf("the executor produced an invalid record: %v", err)
	}
	if err = freshstore.ValidateAdoptionSummary(durable); err != nil {
		t.Fatalf("the executor checkpointed an invalid record: %v", err)
	}
	// Every migrated item is counted under the reference the executor itself
	// classified it into, so a kind is authorized by the items of that kind and
	// never by another kind's items: a leaf the gateway table does not name stays
	// out of the routing count, and a section is only a provider count.
	names := adoptionResourceKindNames()
	for _, item := range result.Summary.Items {
		if item.Outcome != freshstore.AdoptionMigrated {
			continue
		}
		name, ok := names[freshadopt.ItemRef(item)]
		if !ok {
			t.Fatalf("the executor migrated %s under no authorized reference", item.Item)
		}
		counts[name]++
	}
	if counts["cpa-auth-files"] == 0 || counts["cpa-config-routing"] == 0 || counts["provider-state-api-keys"] == 0 {
		t.Fatalf("the executor migrated no item of every claimed kind: %v", counts)
	}
	// Independent destination read-back: every credential file the source served
	// is present byte-identically, and every gateway path the request reaches is
	// the source's value. A migrated item that this read does not confirm is not
	// evidence the kind was copied.
	for name := range classSourceCredentials() {
		sourceBytes, err := source.DownloadCredential(t.Context(), name)
		if err != nil {
			t.Fatalf("%s: source download failed: %v", name, err)
		}
		state, err := destination.CredentialState(t.Context(), name)
		if err != nil || !state.Present {
			t.Fatalf("%s: absent on the destination: %+v %v", name, state, err)
		}
		destinationBytes, err := destination.DownloadCredential(t.Context(), name)
		if err != nil || sha256Hex(destinationBytes) != sha256Hex(sourceBytes) {
			t.Fatalf("%s: destination bytes differ from the source: %v", name, err)
		}
	}
	var verifiedRouting, verifiedProvider int
	for _, path := range slices.Concat(cpa.ConfigLeafPaths(), cpa.ConfigRuleFamilyPaths()) {
		want, presence := cpa.LookupConfigValue(sourceDocument, path)
		if presence != cpa.ConfigPresent || freshadopt.ManagerOwned(path) {
			continue
		}
		got, seen, err := destination.ReadConfigValue(t.Context(), path)
		if err != nil || seen != cpa.ConfigPresent {
			continue
		}
		if reflect.DeepEqual(got, want) {
			verifiedRouting++
		}
	}
	for _, section := range freshadopt.ProviderSections() {
		want, presence := cpa.LookupConfigValue(sourceDocument, section)
		if presence != cpa.ConfigPresent {
			continue
		}
		if section == "credentials.concurrency" {
			cleaned := stripWitnessMapKeys(want, "lifecycle-config-revision", "observation-barrier-revision")
			if len(cleaned) == 0 {
				continue
			}
			want = cleaned
		}
		got, seen, err := destination.ReadConfigValue(t.Context(), section)
		if err != nil || seen != cpa.ConfigPresent {
			continue
		}
		if section == "credentials.concurrency" {
			got = stripWitnessMapKeys(got, "lifecycle-config-revision", "observation-barrier-revision")
		}
		if reflect.DeepEqual(got, want) {
			switch cpa.AdoptionItemRef(section) {
			case bootstrap.AdoptionRefConfigRouting:
				verifiedRouting++
			case bootstrap.AdoptionRefProviderStateAPIKeys:
				verifiedProvider++
			}
		}
	}
	if verifiedRouting != counts["cpa-config-routing"] || verifiedProvider != counts["provider-state-api-keys"] {
		t.Fatalf("destination read-back disagrees with the recorded outcomes: routing %d/%d, provider %d/%d",
			verifiedRouting, counts["cpa-config-routing"], verifiedProvider, counts["provider-state-api-keys"])
	}
	// Verify coupled live-media-relay ports, disable-private-remote-ips, and
	// unredacted TURN ice-servers landed accurately on the real CPA destination.
	for _, check := range []struct {
		path string
		want any
	}{
		{path: "oauth.providers.codex.live-media-relay.enabled", want: true},
		{path: "oauth.providers.codex.live-media-relay.disable-private-remote-ips", want: true},
		{path: "oauth.providers.codex.live-media-relay.udp-port-min", want: json.Number("40000")},
		{path: "oauth.providers.codex.live-media-relay.udp-port-max", want: json.Number("40100")},
	} {
		got, seen, err := destination.ReadConfigValue(t.Context(), check.path)
		if err != nil || seen != cpa.ConfigPresent || !reflect.DeepEqual(got, check.want) {
			t.Fatalf("destination %s = (%#v, %v, %v), want (%#v, present, nil)", check.path, got, seen, err, check.want)
		}
	}
	gotICE, seenICE, err := destination.ReadConfigValue(t.Context(), "oauth.providers.codex.live-media-relay.ice-servers")
	iceSlice, _ := gotICE.([]any)
	if err != nil || seenICE != cpa.ConfigPresent || len(iceSlice) != 1 {
		t.Fatalf("destination live-media-relay.ice-servers = (%#v, %v, %v), want 1 entry", gotICE, seenICE, err)
	}
	iceEntry, _ := iceSlice[0].(map[string]any)
	if iceEntry["username"] != "test-turn-user" || iceEntry["credential"] != "test-turn-cred" {
		t.Fatalf("destination live-media-relay.ice-servers credentials mismatch: %#v", iceEntry)
	}
	// Verify credentials.concurrency migrated without copying source's
	// lifecycle-config-revision and preserved any initial non-zero destination
	// revisions if present.
	afterConc, afterConcPresence, err := destination.ReadConfigValue(t.Context(), "credentials.concurrency")
	if err != nil || afterConcPresence != cpa.ConfigPresent {
		t.Fatalf("destination credentials.concurrency missing after migration: (%#v, %v, %v)", afterConc, afterConcPresence, err)
	}
	afterConcMap, _ := afterConc.(map[string]any)
	if !reflect.DeepEqual(afterConcMap["max-limit"], json.Number("8")) || afterConcMap["reclaim-grace"] != "15s" {
		t.Fatalf("destination credentials.concurrency values mismatch: %#v", afterConcMap)
	}
	if initialConcPresence == cpa.ConfigPresent && len(initialConcurrencyRevs) > 0 {
		afterRevs := extractWitnessConcurrencyRevisions(afterConc)
		if !reflect.DeepEqual(afterRevs, initialConcurrencyRevs) {
			t.Fatalf("destination credentials.concurrency revisions changed: got %#v, want %#v", afterRevs, initialConcurrencyRevs)
		}
	} else if rev, ok := afterConcMap["lifecycle-config-revision"]; ok && rev == json.Number("99") {
		t.Fatalf("source credentials.concurrency lifecycle-config-revision leaked to destination: %#v", afterConcMap)
	}
	t.Logf("adoption executor witness: %v", counts)
	return counts
}

func stripWitnessMapKeys(value any, drop ...string) map[string]any {
	mapping, ok := value.(map[string]any)
	if !ok || mapping == nil {
		return nil
	}
	out := make(map[string]any, len(mapping))
	for k, v := range mapping {
		out[k] = v
	}
	for _, key := range drop {
		delete(out, key)
	}
	return out
}

func extractWitnessConcurrencyRevisions(value any) map[string]any {
	mapping, ok := value.(map[string]any)
	if !ok || mapping == nil {
		return nil
	}
	revs := map[string]any{}
	for _, key := range []string{"lifecycle-config-revision", "observation-barrier-revision"} {
		if raw, exists := mapping[key]; exists && raw != nil && raw != "" && raw != json.Number("0") {
			revs[key] = raw
		}
	}
	return revs
}

// writeAdoptionResourceEvidence emits the class-specific client-key resource
// chain: manifest copy, report and three distinct sanitized traces. It is
// review input, never compiled authority, and never writes consumer.json.
func writeAdoptionResourceEvidence(t *testing.T, class bootstrap.AdoptSourceClass, record freshstore.Record, status model.RuntimeObservedStatus, artifact model.RuntimeArtifactID, sourceURL, sourceKey string, clientKeys []string, kindCounts map[string]int, snapshot adoptionSnapshot, legacyCPAPath string) {
	t.Helper()
	directory := strings.TrimSpace(os.Getenv(adoptionResourceOutputKey))
	if directory == "" {
		return
	}
	if strings.TrimSpace(directory) != directory {
		t.Fatal("invalid resource evidence path")
	}
	head, tree := os.Getenv(legacyTransitionHeadKey), os.Getenv(legacyTransitionTreeKey)
	if !validEvidenceDigest(head, 40) || !validEvidenceDigest(tree, 40) {
		t.Fatal("resource evidence requires exact tested commit and tree")
	}
	platform := currentRealCPA8Platform(t)
	version, archiveSHA256, binarySHA256, _ := realCPA8PlatformProfile(t, platform)
	manifestName, manifestData, manifest := producerAdoptionResourceManifestForPlatform(t, platform, class)
	if !validGoCandidatePlatform(platform, manifest.Candidate.ID, manifest.Candidate.OS, manifest.Candidate.Arch, manifest.Candidate.Platform, manifest.Candidate.AssetName) ||
		manifest.Candidate.ArtifactID != string(artifact) || manifest.Candidate.DeclaredSHA256 != archiveSHA256 ||
		manifest.SourceClass != class || manifest.SchemaVersion != 1 || manifest.ContractID != adoptionResourceContract {
		t.Fatalf("checked-in resource manifest does not bind this run: %s", manifestName)
	}
	switch class {
	case bootstrap.AdoptNetworkExisting:
		if manifest.SourceProfile != adoptionResourceSourceCPAV8 || manifest.LegacySource != nil {
			t.Fatal("network resource manifest source drifted")
		}
	case bootstrap.AdoptLegacyManaged:
		legacyBytes, err := os.ReadFile(legacyCPAPath)
		if err != nil {
			t.Fatal(err)
		}
		legacyDigest := sha256.Sum256(legacyBytes)
		if hex.EncodeToString(legacyDigest[:]) != binarySHA256 ||
			manifest.LegacySource == nil || manifest.LegacySource.Version != version ||
			manifest.LegacySource.ArchiveSHA256 != archiveSHA256 ||
			manifest.LegacySource.BinarySHA256 != binarySHA256 {
			t.Fatal("legacy resource manifest does not bind the pinned source profile")
		}
	}
	var keys []string
	switch class {
	case bootstrap.AdoptNetworkExisting:
		observation, err := cpa.ReadV8AdoptionSnapshot(t.Context(), sourceURL, sourceKey)
		if err != nil {
			t.Fatal(err)
		}
		keys = observation.APIKeys
	case bootstrap.AdoptLegacyManaged:
		observation, err := cpa.ReadLegacyManagedAdoptionSnapshot(t.Context(), sourceURL, sourceKey)
		if err != nil {
			t.Fatal(err)
		}
		keys = observation.APIKeys
	}
	if !slices.Equal(keys, clientKeys) {
		t.Fatal("resource read evidence does not match the observed source keys")
	}
	read := adoptionResourceReadTrace{ReadVerified: true, ClientKeyCount: len(keys), ResourceCounts: kindCounts}
	if class == bootstrap.AdoptNetworkExisting {
		read.ManagementGeneration = "v8"
	} else {
		read.LegacyVersion = version
		read.LegacyArchiveSHA256 = archiveSHA256
		read.LegacyBinarySHA256 = binarySHA256
	}
	if !slices.Equal(snapshot.Destination.APIKeys, clientKeys) || snapshot.Destination.ExpectedActiveArtifactID != artifact ||
		snapshot.Destination.SourceClass != string(class) {
		t.Fatal("resource replay evidence does not match the staged destination")
	}
	replay := adoptionResourceReplayTrace{
		ReplayVerified: true, TargetArtifactID: string(artifact), TargetArchiveSHA256: archiveSHA256,
		TargetBinarySHA256: binarySHA256, SourcePreserved: true, GatewayPending: record.Operation.GatewayPending,
		CopiedResources: kindCounts,
	}
	destinationKeys, err := cpa.ReadV8AdoptionKeys(t.Context(), snapshot.DestinationURL, snapshot.Destination.ManagementKey)
	if err != nil || !slices.Equal(destinationKeys, clientKeys) {
		t.Fatalf("resource readback evidence unavailable: %v", err)
	}
	if err = cpa.VerifyV8Adoption(t.Context(), snapshot.DestinationURL, snapshot.Destination.ManagementKey, clientKeys); err != nil {
		t.Fatalf("resource effective-auth evidence unavailable: %v", err)
	}
	if status.ActiveGatewayArtifact == nil || status.ActiveGatewayArtifact.ArtifactID != artifact {
		t.Fatal("resource verify evidence requires the exact observed artifact")
	}
	verify := adoptionResourceVerifyTrace{
		ReadbackVerified: true, EffectiveAuthVerified: true, DestinationVerified: true,
		TargetArtifactID: string(artifact), TargetArchiveSHA256: archiveSHA256,
		TargetBinarySHA256: binarySHA256, GatewayPending: record.Operation.GatewayPending,
		VerifiedResources: kindCounts,
	}
	readData, replayData, verifyData, reportData, authorityData := adoptionResourceEvidencePayloadForPlatform(t, platform, manifestData, manifest, class, artifact, read, replay, verify, head, tree)
	short := "network"
	if class == bootstrap.AdoptLegacyManaged {
		short = "legacy"
	}
	write := func(name string, data []byte) {
		if err := os.WriteFile(filepath.Join(directory, name), data, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	write("fresh-adoption-resource-"+short+"-read.json", readData)
	write("fresh-adoption-resource-"+short+"-replay.json", replayData)
	write("fresh-adoption-resource-"+short+"-verify.json", verifyData)
	write("fresh-adoption-resource-"+short+"-report.json", reportData)
	write("fresh-adoption-resource-"+short+"-manifest.json", manifestData)
	write("fresh-adoption-resource-"+short+"-authority.json", authorityData)
}

// adoptionResourceEvidencePayload builds the exact sanitized resource evidence
// bytes without filesystem access, so tests can feed the generator output back
// into the production loader.
func adoptionResourceEvidencePayloadForPlatform(t *testing.T, platform string, manifestData []byte, manifest adoptionResourceManifest, class bootstrap.AdoptSourceClass, artifact model.RuntimeArtifactID, read adoptionResourceReadTrace, replay adoptionResourceReplayTrace, verify adoptionResourceVerifyTrace, head, tree string) ([]byte, []byte, []byte, []byte, []byte) {
	t.Helper()
	spec, ok := expectedPlatformSpec(platform)
	if !ok {
		t.Fatalf("unsupported CPA qualification platform %q", platform)
	}
	version, archiveSHA256, binarySHA256, _ := realCPA8PlatformProfile(t, platform)
	short := "network"
	if class == bootstrap.AdoptLegacyManaged {
		short = "legacy"
	}
	runID := "cpamp-fresh-adoption-resource-" + short + "-" + spec.goArch + "-" + head[:12]
	implementation := consumerImplementationSHA256()
	read.SchemaVersion, read.RunID, read.CaseRef, read.Platform, read.SourceClass, read.ConsumerImplementationSHA256 = 1, runID, manifest.Cases[0].ID, platform, string(class), implementation
	replay.SchemaVersion, replay.RunID, replay.CaseRef, replay.Platform, replay.SourceClass, replay.ConsumerImplementationSHA256 = 1, runID, manifest.Cases[1].ID, platform, string(class), implementation
	verify.SchemaVersion, verify.RunID, verify.CaseRef, verify.Platform, verify.SourceClass, verify.ConsumerImplementationSHA256 = 1, runID, manifest.Cases[2].ID, platform, string(class), implementation
	readData := encodeJSON(t, read)
	replayData := encodeJSON(t, replay)
	verifyData := encodeJSON(t, verify)
	report := evidenceReport{
		SchemaVersion: 1, ContractID: manifest.ContractID, ManifestRevision: manifest.Revision,
		ManifestSHA256: sha256Hex(manifestData),
		Runtime:        &evidenceRuntime{Platform: platform, Arch: spec.goArch},
		Run:            evidenceRun{ID: runID, RunnerCommit: head, TestedTree: tree},
		ArtifactObservation: evidenceArtifactObservation{
			CandidateRef: manifest.Candidate.ID, Provenance: "locally-verified",
			ObservedArchiveSHA256: archiveSHA256, ObservedBinarySHA256: binarySHA256,
		},
		Results: []evidenceResult{
			{CaseRef: read.CaseRef, ExecutionState: "completed", AssertionOutcome: "pass", Capability: "supported", EvidenceRefs: []string{read.CaseRef}},
			{CaseRef: replay.CaseRef, ExecutionState: "completed", AssertionOutcome: "pass", Capability: "supported", EvidenceRefs: []string{replay.CaseRef}},
			{CaseRef: verify.CaseRef, ExecutionState: "completed", AssertionOutcome: "pass", Capability: "supported", EvidenceRefs: []string{verify.CaseRef}},
		},
		Evidence: []evidenceTraceRef{
			{ID: read.CaseRef, Kind: "sanitized-trace", SHA256: sha256Hex(readData)},
			{ID: replay.CaseRef, Kind: "sanitized-trace", SHA256: sha256Hex(replayData)},
			{ID: verify.CaseRef, Kind: "sanitized-trace", SHA256: sha256Hex(verifyData)},
		},
	}
	reportData := encodeJSON(t, report)
	reportSHA := sha256Hex(reportData)
	authority := map[string]any{
		"schemaVersion": 1, "profile": adoptionResourceProfile, "sourceClass": string(class),
		"caseRefs": []string{read.CaseRef, replay.CaseRef, verify.CaseRef},
		"manifest": map[string]any{"file": "fresh-adoption-resource-" + short + "-manifest.json", "sha256": sha256Hex(manifestData)},
		"report":   map[string]any{"file": "fresh-adoption-resource-" + short + "-report.json", "sha256": reportSHA},
		"traces": map[string]any{
			"read":   map[string]any{"file": "fresh-adoption-resource-" + short + "-read.json", "sha256": sha256Hex(readData)},
			"replay": map[string]any{"file": "fresh-adoption-resource-" + short + "-replay.json", "sha256": sha256Hex(replayData)},
			"verify": map[string]any{"file": "fresh-adoption-resource-" + short + "-verify.json", "sha256": sha256Hex(verifyData)},
		},
		"targetArtifactId": string(artifact), "legacyVersion": version,
		"legacyArchiveSha256":  archiveSHA256,
		"legacyBinarySha256":   binarySHA256,
		"productionAcceptance": "pending",
	}
	return readData, replayData, verifyData, reportData, encodeJSON(t, authority)
}

func validEvidenceDigest(value string, length int) bool {
	if len(value) != length {
		return false
	}
	decoded, err := hex.DecodeString(value)
	return err == nil && hex.EncodeToString(decoded) == value
}

func freeTestAddress(t *testing.T) string {
	t.Helper()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	address := l.Addr().String()
	_ = l.Close()
	return address
}
func writeTestJSON(t *testing.T, name string, value any) {
	t.Helper()
	data, err := json.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(name, data, 0o600); err != nil {
		t.Fatal(err)
	}
}
func killTestProcess(command *exec.Cmd) {
	if command.Process != nil {
		_ = command.Process.Kill()
		_ = command.Wait()
	}
}
func waitClientModels(t *testing.T, address, key string) {
	t.Helper()
	client := &http.Client{Timeout: time.Second}
	waitTest(t, func() bool {
		request, _ := http.NewRequest(http.MethodGet, "http://"+address+"/v1/models", nil)
		request.Header.Set("Authorization", "Bearer "+key)
		response, err := client.Do(request)
		if err != nil {
			return false
		}
		_, _ = io.Copy(io.Discard, io.LimitReader(response.Body, 1<<20))
		_ = response.Body.Close()
		return response.StatusCode == http.StatusOK
	})
}

func waitTest(t *testing.T, ready func() bool) {
	t.Helper()
	deadline := time.Now().Add(20 * time.Second)
	for time.Now().Before(deadline) {
		if ready() {
			return
		}
		time.Sleep(100 * time.Millisecond)
	}
	t.Fatal("controlled CPA/Runtime observation did not become available")
}
func directoryDigest(t *testing.T, root string) string {
	t.Helper()
	h := sha256.New()
	err := filepath.WalkDir(root, func(name string, entry os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if entry.IsDir() {
			return nil
		}
		relative, _ := filepath.Rel(root, name)
		_, _ = io.WriteString(h, relative)
		data, err := os.ReadFile(name)
		if err != nil {
			return err
		}
		_, _ = h.Write(data)
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return hex.EncodeToString(h.Sum(nil))
}
