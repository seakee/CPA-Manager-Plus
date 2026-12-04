package proxy

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/config"
	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/service/managerconfig"
	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/store"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (fn roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) {
	return fn(r)
}

func newProxyGuardTestService(t *testing.T, cpaBaseURL string, transport http.RoundTripper) *Service {
	t.Helper()
	st, err := store.Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatalf("open test store: %v", err)
	}
	t.Cleanup(func() { _ = st.Close() })

	if err := st.SaveSetup(context.Background(), store.Setup{
		CPAUpstreamURL: cpaBaseURL,
		ManagementKey:  "mgmt-secret-key",
	}); err != nil {
		t.Fatalf("save setup: %v", err)
	}
	cfg := config.Config{}
	managerConfigSvc := managerconfig.New(cfg, st, nil)
	svc := New(managerConfigSvc, st)
	svc.transport = transport
	return svc
}

func TestValidateManagerConfigYAMLAllowRemoteRules(t *testing.T) {
	tests := []struct {
		name    string
		body    string
		wantErr bool
	}{
		{
			name: "legacy remote-management true",
			body: "remote-management:\n  allow-remote: true\n  disable-control-panel: true\n",
		},
		{
			name: "canonical v8 management true",
			body: "management:\n  allow-remote: true\n  disable-control-panel: true\n",
		},
		{
			name: "canonical management true overrides legacy false",
			body: "remote-management:\n  allow-remote: false\nmanagement:\n  allow-remote: true\n",
		},
		{
			name:    "canonical management false overrides legacy true",
			body:    "remote-management:\n  allow-remote: true\nmanagement:\n  allow-remote: false\n",
			wantErr: true,
		},
		{
			name:    "canonical empty mapping shadows legacy true",
			body:    "remote-management:\n  allow-remote: true\nmanagement: {}\n",
			wantErr: true,
		},
		{
			name:    "canonical null shadows legacy true",
			body:    "remote-management:\n  allow-remote: true\nmanagement: null\n",
			wantErr: true,
		},
		{
			name: "unrelated flow mapping and aliases allowed",
			body: "base: &b\n  enabled: true\nrouting:\n  extra: {foo: bar}\noauth: *b\nmanagement:\n  allow-remote: true\n",
		},
		{
			name:    "flow mapping in management rejected fail closed",
			body:    "management: {allow-remote: true}\n",
			wantErr: true,
		},
		{
			name:    "alias inside management rejected fail closed",
			body:    "flags:\n  yes: &y true\nmanagement:\n  allow-remote: *y\n",
			wantErr: true,
		},
		{
			name:    "duplicate key in management rejected",
			body:    "management:\n  allow-remote: true\n  allow-remote: false\n",
			wantErr: true,
		},
		{
			name:    "duplicate key in shadowed legacy section rejected",
			body:    "remote-management:\n  allow-remote: true\n  allow-remote: false\nmanagement:\n  allow-remote: true\n",
			wantErr: true,
		},
		{
			name:    "multiple yaml documents rejected",
			body:    "management:\n  allow-remote: true\n---\nmanagement:\n  allow-remote: false\n",
			wantErr: true,
		},
		{
			name:    "quoted string true rejected",
			body:    "management:\n  allow-remote: 'true'\n",
			wantErr: true,
		},
		{
			name:    "false rejected",
			body:    "management:\n  allow-remote: false\n",
			wantErr: true,
		},
		{
			name:    "missing allow-remote rejected",
			body:    "management:\n  disable-control-panel: true\n",
			wantErr: true,
		},
		{
			name:    "empty yaml rejected",
			body:    "",
			wantErr: true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := validateManagerConfigYAML([]byte(tt.body))
			if tt.wantErr && err == nil {
				t.Fatal("validateManagerConfigYAML succeeded, want error")
			}
			if !tt.wantErr && err != nil {
				t.Fatalf("validateManagerConfigYAML error = %v", err)
			}
		})
	}
}

func TestValidateManagerConfigYAMLNeverLeaksSecretsInError(t *testing.T) {
	secret := "super-secret-value-12345"
	body := fmt.Sprintf("management:\n  allow-remote: false\n  secret-key: %s\n", secret)
	err := validateManagerConfigYAML([]byte(body))
	if err == nil {
		t.Fatal("expected error for allow-remote: false")
	}
	if strings.Contains(err.Error(), secret) {
		t.Fatalf("error leaked secret: %q", err.Error())
	}
}

func TestInspectManagerConfigSafetyRestoresAndBoundsBody(t *testing.T) {
	validBody := "remote-management:\n  allow-remote: true\n"
	req, err := http.NewRequest(http.MethodPut, "/v0/management/config.yaml", strings.NewReader(validBody))
	if err != nil {
		t.Fatalf("new request: %v", err)
	}
	if err := inspectManagerConfigSafety(req); err != nil {
		t.Fatalf("inspectManagerConfigSafety error = %v", err)
	}
	restored, err := io.ReadAll(req.Body)
	if err != nil {
		t.Fatalf("read restored body: %v", err)
	}
	if string(restored) != validBody {
		t.Fatalf("restored body = %q, want %q", restored, validBody)
	}
	if req.ContentLength != int64(len(validBody)) {
		t.Fatalf("ContentLength = %d, want %d", req.ContentLength, len(validBody))
	}

	nonConfigReq, err := http.NewRequest(http.MethodPut, "/v0/management/debug", strings.NewReader(`{"value":false}`))
	if err != nil {
		t.Fatalf("new non-config request: %v", err)
	}
	if err := inspectManagerConfigSafety(nonConfigReq); err != nil {
		t.Fatalf("expected unrelated route to pass, got %v", err)
	}

	oversized := bytes.Repeat([]byte("a"), int(maxManagerConfigRequestBytes)+1)
	oversizeReq, err := http.NewRequest(http.MethodPut, "/v0/management/config.yaml", bytes.NewReader(oversized))
	if err != nil {
		t.Fatalf("new oversize request: %v", err)
	}
	if err := inspectManagerConfigSafety(oversizeReq); err != errManagerConfigBodyTooLarge {
		t.Fatalf("oversize error = %v, want %v", err, errManagerConfigBodyTooLarge)
	}
}

func TestProxyManagementAllowsDisableAllowRemoteOnLoopbackUpstream(t *testing.T) {
	var upstreamHits int
	var forwardedBody string
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		upstreamHits++
		raw, _ := io.ReadAll(r.Body)
		forwardedBody = string(raw)
		w.WriteHeader(http.StatusOK)
	}))
	defer upstream.Close()

	svc := newProxyGuardTestService(t, upstream.URL, nil)
	payload := "remote-management:\n  allow-remote: false\n"
	req := httptest.NewRequest(http.MethodPut, "/v0/management/config.yaml", strings.NewReader(payload))
	rec := httptest.NewRecorder()

	var errStatus int
	svc.ProxyManagement(rec, req, func(w http.ResponseWriter, status int, err error) {
		errStatus = status
		http.Error(w, err.Error(), status)
	})

	if errStatus != 0 {
		t.Fatalf("unexpected proxy error status=%d body=%q", errStatus, rec.Body.String())
	}
	if rec.Code != http.StatusOK {
		t.Fatalf("response status = %d, want %d", rec.Code, http.StatusOK)
	}
	if upstreamHits != 1 || forwardedBody != payload {
		t.Fatalf("upstreamHits=%d forwardedBody=%q", upstreamHits, forwardedBody)
	}
}

func TestProxyManagementGuardsNonLoopbackAllowRemote(t *testing.T) {
	t.Run("rejects disabling allow-remote without hitting upstream", func(t *testing.T) {
		var upstreamHits int
		svc := newProxyGuardTestService(t, "http://cpa.internal:8317", roundTripFunc(func(_ *http.Request) (*http.Response, error) {
			upstreamHits++
			return &http.Response{StatusCode: http.StatusOK, Body: http.NoBody, Header: make(http.Header)}, nil
		}))

		for _, targetPath := range []string{"/v0/management/config.yaml", "/v0/management/./config.yaml"} {
			req := httptest.NewRequest(http.MethodPut, targetPath, strings.NewReader("management:\n  allow-remote: false\n"))
			rec := httptest.NewRecorder()
			svc.ProxyManagement(rec, req, func(w http.ResponseWriter, status int, err error) {
				http.Error(w, err.Error(), status)
			})
			if rec.Code != http.StatusUnprocessableEntity {
				t.Fatalf("%s status = %d, want %d", targetPath, rec.Code, http.StatusUnprocessableEntity)
			}
			if upstreamHits != 0 {
				t.Fatalf("upstreamHits = %d, want 0", upstreamHits)
			}
		}
	})

	t.Run("returns 413 on oversized config upload", func(t *testing.T) {
		var upstreamHits int
		svc := newProxyGuardTestService(t, "http://cpa.internal:8317", roundTripFunc(func(_ *http.Request) (*http.Response, error) {
			upstreamHits++
			return &http.Response{StatusCode: http.StatusOK, Body: http.NoBody, Header: make(http.Header)}, nil
		}))
		oversized := bytes.Repeat([]byte("a"), int(maxManagerConfigRequestBytes)+1)
		req := httptest.NewRequest(http.MethodPut, "/v0/management/config.yaml", bytes.NewReader(oversized))
		rec := httptest.NewRecorder()
		svc.ProxyManagement(rec, req, func(w http.ResponseWriter, status int, err error) {
			http.Error(w, err.Error(), status)
		})
		if rec.Code != http.StatusRequestEntityTooLarge {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusRequestEntityTooLarge)
		}
		if upstreamHits != 0 {
			t.Fatalf("upstreamHits = %d, want 0", upstreamHits)
		}
	})

	t.Run("forwards valid legacy and canonical configs with intact body", func(t *testing.T) {
		for _, payload := range []string{
			"remote-management:\n  allow-remote: true\n",
			"management:\n  allow-remote: true\n",
		} {
			var forwardedBody string
			var authHeader string
			svc := newProxyGuardTestService(t, "http://cpa.internal:8317", roundTripFunc(func(r *http.Request) (*http.Response, error) {
				raw, _ := io.ReadAll(r.Body)
				forwardedBody = string(raw)
				authHeader = r.Header.Get("Authorization")
				return &http.Response{
					StatusCode: http.StatusOK,
					Body:       io.NopCloser(strings.NewReader(`{"status":"ok"}`)),
					Header:     http.Header{"Content-Type": {"application/json"}},
				}, nil
			}))
			req := httptest.NewRequest(http.MethodPut, "/v0/management/config.yaml", strings.NewReader(payload))
			rec := httptest.NewRecorder()
			svc.ProxyManagement(rec, req, func(w http.ResponseWriter, status int, err error) {
				http.Error(w, err.Error(), status)
			})
			if rec.Code != http.StatusOK {
				t.Fatalf("status = %d body=%q, want 200", rec.Code, rec.Body.String())
			}
			if forwardedBody != payload {
				t.Fatalf("forwardedBody = %q, want %q", forwardedBody, payload)
			}
			if authHeader != "Bearer mgmt-secret-key" {
				t.Fatalf("Authorization = %q", authHeader)
			}
		}
	})
}
