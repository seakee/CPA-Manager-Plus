package modelprice

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/app"
	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/model"
	sqliterepo "github.com/seakee/cpa-manager-plus/apps/manager-server/internal/repository/sqlite"
	adminauthsvc "github.com/seakee/cpa-manager-plus/apps/manager-server/internal/service/adminauth"
	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/service/cpa"
	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/service/freshconfig"
	modelpricesvc "github.com/seakee/cpa-manager-plus/apps/manager-server/internal/service/modelprice"
	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/store"
	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/testutil"
	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/usage"
)

func TestHandleUsageSummaryUsesQueryLimitAndPanelAuthorization(t *testing.T) {
	cfg := testutil.NewConfig(t)
	cfg.QueryLimit = 1
	st := testutil.NewStore(t, cfg)
	if _, err := st.UsageEvents.InsertBatch(context.Background(), []usage.Event{
		{EventHash: "0000000000000000000000000000000000000000000000000000000000000001", TimestampMS: 100, Timestamp: "2026-01-01T00:00:00Z", Model: "gpt-old", CreatedAtMS: 100},
		{EventHash: "0000000000000000000000000000000000000000000000000000000000000002", TimestampMS: 200, Timestamp: "2026-01-01T00:00:01Z", Model: "gpt-new", CreatedAtMS: 200},
	}); err != nil {
		t.Fatalf("insert events: %v", err)
	}

	handler := &Handler{App: &app.Context{
		Config:            cfg,
		AdminAuthService:  adminauthsvc.New(cfg, st),
		ModelPriceService: modelpricesvc.New(st, nil),
	}}

	unauthorized := httptest.NewRecorder()
	handler.Handle(unauthorized, httptest.NewRequest(http.MethodGet, "/v0/management/model-prices/usage-summary", nil))
	if unauthorized.Code != http.StatusUnauthorized {
		t.Fatalf("unauthorized status = %d body = %s", unauthorized.Code, unauthorized.Body.String())
	}

	req := httptest.NewRequest(http.MethodGet, "/v0/management/model-prices/usage-summary", nil)
	req.Header.Set("Authorization", "Bearer "+testutil.AdminKey)
	recorder := httptest.NewRecorder()
	handler.Handle(recorder, req)
	if recorder.Code != http.StatusOK {
		t.Fatalf("status = %d body = %s", recorder.Code, recorder.Body.String())
	}

	var summary model.ModelUsageSummary
	if err := json.NewDecoder(recorder.Body).Decode(&summary); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if summary.SampledEvents != 1 || summary.TotalEvents != 2 || !summary.Truncated {
		t.Fatalf("summary metadata = %#v", summary)
	}
	if len(summary.Models) != 1 || summary.Models[0].Model != "gpt-new" || summary.Models[0].Calls != 1 || summary.Models[0].RequestedCalls != 1 {
		t.Fatalf("models = %#v", summary.Models)
	}
}

func TestHandleModelPricesPutStructureChangeAfterRawDeletionReturns409(t *testing.T) {
	cfg := testutil.NewConfig(t)
	st := testutil.NewStore(t, cfg)
	ctx := context.Background()

	initialPrices := map[string]store.ModelPrice{
		"model-a": {Prompt: 1.0, Completion: 2.0},
	}
	if err := st.ModelPrices.ReplaceAll(ctx, initialPrices); err != nil {
		t.Fatalf("initial ReplaceAll: %v", err)
	}

	rawDB, err := sqliterepo.Open(cfg.DBPath)
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	defer rawDB.Close()
	conn, err := rawDB.Conn(ctx)
	if err != nil {
		t.Fatalf("open sqlite conn: %v", err)
	}
	defer conn.Close()
	if _, err := conn.ExecContext(ctx, `pragma foreign_keys = off`); err != nil {
		t.Fatalf("disable foreign keys: %v", err)
	}
	if _, err := conn.ExecContext(ctx, `insert into usage_archive_event_refs(
		event_hash, run_id, segment_sequence, raw_event_id, timestamp_ms, archived_at_ms, raw_deleted_at_ms
	) values('hash-deleted', 'run-1', 1, 1, 1000, 1000, 2000)`); err != nil {
		t.Fatalf("insert archive ref: %v", err)
	}

	handler := &Handler{App: &app.Context{
		Config:            cfg,
		AdminAuthService:  adminauthsvc.New(cfg, st),
		ModelPriceService: modelpricesvc.New(st, nil),
	}}

	body := []byte(`{"prices":{"model-a":{"prompt":1.0,"completion":2.0},"model-b":{"prompt":3.0,"completion":4.0}}}`)
	req := httptest.NewRequest(http.MethodPut, "/v0/management/model-prices", bytes.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+testutil.AdminKey)
	req.Header.Set("Content-Type", "application/json")
	recorder := httptest.NewRecorder()
	handler.Handle(recorder, req)

	if recorder.Code != http.StatusConflict {
		t.Fatalf("status = %d, want 409 body = %s", recorder.Code, recorder.Body.String())
	}
	var errResp map[string]any
	if err := json.NewDecoder(recorder.Body).Decode(&errResp); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if errResp["code"] != "model_price_structure_locked_by_usage_archive" {
		t.Fatalf("code = %v, want model_price_structure_locked_by_usage_archive", errResp["code"])
	}
}

func TestHandleModelPricesSyncStructureChangeAfterRawDeletionReturns409(t *testing.T) {
	cfg := testutil.NewConfig(t)
	st := testutil.NewStore(t, cfg)
	ctx := context.Background()

	initialPrices := map[string]store.ModelPrice{
		"model-a": {Prompt: 1.0, Completion: 2.0},
	}
	if err := st.ModelPrices.ReplaceAll(ctx, initialPrices); err != nil {
		t.Fatalf("initial ReplaceAll: %v", err)
	}

	rawDB, err := sqliterepo.Open(cfg.DBPath)
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	defer rawDB.Close()
	conn, err := rawDB.Conn(ctx)
	if err != nil {
		t.Fatalf("open sqlite conn: %v", err)
	}
	defer conn.Close()
	if _, err := conn.ExecContext(ctx, `pragma foreign_keys = off`); err != nil {
		t.Fatalf("disable foreign keys: %v", err)
	}
	if _, err := conn.ExecContext(ctx, `insert into usage_archive_event_refs(
		event_hash, run_id, segment_sequence, raw_event_id, timestamp_ms, archived_at_ms, raw_deleted_at_ms
	) values('hash-deleted', 'run-1', 1, 1, 1000, 1000, 2000)`); err != nil {
		t.Fatalf("insert archive ref: %v", err)
	}

	oldTransport := http.DefaultTransport
	http.DefaultTransport = roundTripperFunc(func(req *http.Request) (*http.Response, error) {
		rec := httptest.NewRecorder()
		rec.Header().Set("Content-Type", "application/json")
		_, _ = rec.Write([]byte(`{
			"model-b": {"input_cost_per_token": 0.000003, "output_cost_per_token": 0.000004}
		}`))
		return rec.Result(), nil
	})
	defer func() { http.DefaultTransport = oldTransport }()

	syncURL := "http://mock-upstream-litellm/prices"
	handler := &Handler{App: &app.Context{
		Config:            cfg,
		AdminAuthService:  adminauthsvc.New(cfg, st),
		ModelPriceService: modelpricesvc.New(st, &syncURL),
	}}

	body := []byte(`{"models":["model-b"]}`)
	req := httptest.NewRequest(http.MethodPost, "/v0/management/model-prices/sync", bytes.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+testutil.AdminKey)
	req.Header.Set("Content-Type", "application/json")
	recorder := httptest.NewRecorder()
	handler.Handle(recorder, req)

	if recorder.Code != http.StatusConflict {
		t.Fatalf("status = %d, want 409 body = %s", recorder.Code, recorder.Body.String())
	}
	var errResp map[string]any
	if err := json.NewDecoder(recorder.Body).Decode(&errResp); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if errResp["code"] != "model_price_structure_locked_by_usage_archive" {
		t.Fatalf("code = %v, want model_price_structure_locked_by_usage_archive", errResp["code"])
	}
}

func TestHandleModelPricesPutInvalidPriceReturns400(t *testing.T) {
	cfg := testutil.NewConfig(t)
	st := testutil.NewStore(t, cfg)

	handler := &Handler{App: &app.Context{
		Config:            cfg,
		AdminAuthService:  adminauthsvc.New(cfg, st),
		ModelPriceService: modelpricesvc.New(st, nil),
	}}

	body := []byte(`{"prices":null}`)
	req := httptest.NewRequest(http.MethodPut, "/v0/management/model-prices", bytes.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+testutil.AdminKey)
	req.Header.Set("Content-Type", "application/json")
	recorder := httptest.NewRecorder()
	handler.Handle(recorder, req)

	if recorder.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want 400 body = %s", recorder.Code, recorder.Body.String())
	}
}

func TestHandleModelPricesSyncUpstreamFailureReturns502(t *testing.T) {
	cfg := testutil.NewConfig(t)
	st := testutil.NewStore(t, cfg)

	oldTransport := http.DefaultTransport
	http.DefaultTransport = roundTripperFunc(func(req *http.Request) (*http.Response, error) {
		rec := httptest.NewRecorder()
		rec.WriteHeader(http.StatusInternalServerError)
		_, _ = rec.Write([]byte(`internal server error`))
		return rec.Result(), nil
	})
	defer func() { http.DefaultTransport = oldTransport }()

	syncURL := "http://mock-upstream-litellm/prices"
	handler := &Handler{App: &app.Context{
		Config:            cfg,
		AdminAuthService:  adminauthsvc.New(cfg, st),
		ModelPriceService: modelpricesvc.New(st, &syncURL),
	}}

	body := []byte(`{"models":["model-a"]}`)
	req := httptest.NewRequest(http.MethodPost, "/v0/management/model-prices/sync", bytes.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+testutil.AdminKey)
	req.Header.Set("Content-Type", "application/json")
	recorder := httptest.NewRecorder()
	handler.Handle(recorder, req)

	if recorder.Code != http.StatusBadGateway {
		t.Fatalf("status = %d, want 502 body = %s", recorder.Code, recorder.Body.String())
	}
}

type roundTripperFunc func(*http.Request) (*http.Response, error)

func (f roundTripperFunc) RoundTrip(req *http.Request) (*http.Response, error) {
	return f(req)
}

type staticSetupResolver struct {
	setup store.Setup
}

func (r staticSetupResolver) ResolveSetup(ctx context.Context) (store.Setup, bool, error) {
	return r.setup, true, nil
}

func TestHandleRuntimeModels_AuthorizationAndResponse(t *testing.T) {
	cpaServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v8/management/config/access/api-keys":
			if r.Header.Get("Authorization") != "Bearer mgmt-key" {
				http.Error(w, "unauthorized", http.StatusUnauthorized)
				return
			}
			_ = json.NewEncoder(w).Encode([]string{"test-key"})
		case "/v1/models":
			if r.Header.Get("Authorization") != "Bearer test-key" {
				http.Error(w, "unauthorized", http.StatusUnauthorized)
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"data": []map[string]any{
					{"id": "m2"},
					{"id": "m1"},
				},
			})
		default:
			http.NotFound(w, r)
		}
	}))
	defer cpaServer.Close()

	cfg := testutil.NewConfig(t)
	st := testutil.NewStore(t, cfg)
	if err := st.SaveModelPrices(context.Background(), map[string]store.ModelPrice{
		"m1": {Prompt: 1.0, Completion: 2.0, Source: "manual"},
	}); err != nil {
		t.Fatalf("save initial price: %v", err)
	}
	resolver := staticSetupResolver{
		setup: store.Setup{
			CPAUpstreamURL: cpaServer.URL,
			ManagementKey:  "mgmt-key",
		},
	}

	handler := &Handler{App: &app.Context{
		Config:            cfg,
		AdminAuthService:  adminauthsvc.New(cfg, st),
		ModelPriceService: modelpricesvc.New(st, nil, resolver),
	}}

	unauth := httptest.NewRecorder()
	handler.Handle(unauth, httptest.NewRequest(http.MethodGet, "/v0/management/model-prices/runtime-models", nil))
	if unauth.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401, got %d", unauth.Code)
	}

	req := httptest.NewRequest(http.MethodGet, "/v0/management/model-prices/runtime-models", nil)
	req.Header.Set("Authorization", "Bearer "+testutil.AdminKey)
	recorder := httptest.NewRecorder()
	handler.Handle(recorder, req)
	if recorder.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d, body: %s", recorder.Code, recorder.Body.String())
	}

	var status modelpricesvc.RuntimeModelPricingStatus
	if err := json.NewDecoder(recorder.Body).Decode(&status); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if status.Count != 2 || status.UnpricedCount != 1 {
		t.Fatalf("expected count=2 and unpricedCount=1, got %d, %d", status.Count, status.UnpricedCount)
	}
	if len(status.Models) != 2 || status.Models[0] != "m1" || status.Models[1] != "m2" {
		t.Fatalf("unexpected models: %#v", status.Models)
	}
	if len(status.UnpricedModels) != 1 || status.UnpricedModels[0] != "m2" {
		t.Fatalf("unexpected unpricedModels: %#v", status.UnpricedModels)
	}
}

func TestHandleRuntimeModelsAndSync_ExternalGateErrorMapping(t *testing.T) {
	cases := []struct {
		name       string
		gateErr    error
		wantStatus int
		wantCode   string
	}{
		{
			name:       "management_rejected",
			gateErr:    cpa.ErrManagementRejected,
			wantStatus: http.StatusConflict,
			wantCode:   freshconfig.ReasonManagementRejected,
		},
		{
			name:       "target_moved",
			gateErr:    cpa.ErrExternalTargetMoved,
			wantStatus: http.StatusConflict,
			wantCode:   freshconfig.ReasonTargetMoved,
		},
		{
			name:       "authority_unavailable",
			gateErr:    cpa.ErrExternalRejectionUnavailable,
			wantStatus: http.StatusServiceUnavailable,
			wantCode:   "external_cpa_authority_unavailable",
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			cfg := testutil.NewConfig(t)
			st := testutil.NewStore(t, cfg)
			handler := &Handler{App: &app.Context{
				Config:            cfg,
				AdminAuthService:  adminauthsvc.New(cfg, st),
				ModelPriceService: modelpricesvc.New(st, nil),
			}}
			gatedCtx := cpa.WithExternalSavedCredentialGate(context.Background(), func(context.Context, func(context.Context, cpa.ExternalSavedCredentialTarget) error) error {
				return tc.gateErr
			})

			// GET /v0/management/model-prices/runtime-models
			getReq := httptest.NewRequest(http.MethodGet, "/v0/management/model-prices/runtime-models", nil).WithContext(gatedCtx)
			getReq.Header.Set("Authorization", "Bearer "+testutil.AdminKey)
			getRec := httptest.NewRecorder()
			handler.Handle(getRec, getReq)
			if getRec.Code != tc.wantStatus {
				t.Fatalf("GET runtime-models status = %d, want %d body = %s", getRec.Code, tc.wantStatus, getRec.Body.String())
			}
			var getPayload map[string]string
			if err := json.NewDecoder(getRec.Body).Decode(&getPayload); err != nil {
				t.Fatalf("decode GET payload: %v", err)
			}
			if getPayload["code"] != tc.wantCode {
				t.Fatalf("GET runtime-models code = %q, want %q", getPayload["code"], tc.wantCode)
			}

			// POST /v0/management/model-prices/sync with includeRuntimeModels: true
			syncReq := httptest.NewRequest(http.MethodPost, "/v0/management/model-prices/sync", bytes.NewReader([]byte(`{"includeRuntimeModels":true}`))).WithContext(gatedCtx)
			syncReq.Header.Set("Authorization", "Bearer "+testutil.AdminKey)
			syncReq.Header.Set("Content-Type", "application/json")
			syncRec := httptest.NewRecorder()
			handler.Handle(syncRec, syncReq)
			if syncRec.Code != tc.wantStatus {
				t.Fatalf("POST sync status = %d, want %d body = %s", syncRec.Code, tc.wantStatus, syncRec.Body.String())
			}
			var syncPayload map[string]string
			if err := json.NewDecoder(syncRec.Body).Decode(&syncPayload); err != nil {
				t.Fatalf("decode POST payload: %v", err)
			}
			if syncPayload["code"] != tc.wantCode {
				t.Fatalf("POST sync code = %q, want %q", syncPayload["code"], tc.wantCode)
			}
		})
	}
}
