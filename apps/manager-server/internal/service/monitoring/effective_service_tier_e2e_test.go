package monitoring

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/model"
	sqliterepo "github.com/seakee/cpa-manager-plus/apps/manager-server/internal/repository/sqlite"
	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/service/dashboard"
	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/service/pricing"
	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/store"
	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/usage"
	"math"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func openMonitoringTestStoreWithSQL(t *testing.T) (*store.Store, *sql.DB) {
	t.Helper()
	sqlDB, err := sqliterepo.Open(filepath.Join(t.TempDir(), "usage.sqlite"))
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	db := store.New(sqlDB)
	t.Cleanup(func() {
		_ = db.Close()
	})
	return db, sqlDB
}

func TestEffectiveServiceTierEndToEndSQLitePricingRollupMonitoringExportImport(t *testing.T) {
	db, sqlDB := openMonitoringTestStoreWithSQL(t)
	ctx := context.Background()
	fromMS := int64(1_778_011_200_000) // 2026-05-05T20:00:00Z (exact UTC hour boundary for hourly rollup consumption)
	toMS := fromMS + 60*60*1000

	// Configure distinct base vs fast/priority rates for gpt-6-astra and claude-sonnet-4-6.
	// gpt-6-astra Base: Prompt $2 / 1M, Completion $8 / 1M
	// gpt-6-astra Fast / priority: Prompt $5 / 1M, Completion $20 / 1M
	prices := map[string]store.ModelPrice{
		"gpt-6-astra": {
			Prompt:     2.0,
			Completion: 8.0,
			ServiceTiers: []model.ModelPriceServiceTier{
				{
					Mode:                 "fast",
					ServiceTier:          "priority",
					Prompt:               5.0,
					PromptConfigured:     true,
					Completion:           20.0,
					CompletionConfigured: true,
				},
			},
		},
		"claude-sonnet-4-6": {
			Prompt:     3.0,
			Completion: 15.0,
			ServiceTiers: []model.ModelPriceServiceTier{
				{
					Mode:                 "fast",
					ServiceTier:          "priority",
					Prompt:               6.0,
					PromptConfigured:     true,
					Completion:           30.0,
					CompletionConfigured: true,
				},
			},
		},
	}
	if err := db.SaveModelPrices(ctx, prices); err != nil {
		t.Fatalf("SaveModelPrices: %v", err)
	}

	mustNormalize := func(raw string) usage.Event {
		t.Helper()
		ev, err := usage.NormalizeRaw([]byte(raw))
		if err != nil {
			t.Fatalf("NormalizeRaw: %v", err)
		}
		return ev
	}
	ts := func(offsetMS int64) string {
		return time.UnixMilli(fromMS + offsetMS).UTC().Format(time.RFC3339Nano)
	}

	// 1) Codex override: client auto -> effective priority, upstream response default.
	//    1M prompt + 0.5M completion => Fast cost = 5 + 10 = $15 (vs base = 2 + 4 = $6).
	codexOverride := mustNormalize(fmt.Sprintf(`{
		"request_id": "e2e-codex-override",
		"timestamp": %q,
		"provider": "codex",
		"executor_type": "codex",
		"model": "gpt-6-astra-fast",
		"requested_model": "gpt-6-astra-fast",
		"resolved_model": "gpt-6-astra",
		"endpoint": "/v1/messages",
		"method": "POST",
		"path": "/v1/messages",
		"auth_index": "auth-codex-1",
		"source": "codex@example.com",
		"service_tier": "auto",
		"effective_service_tier": "priority",
		"response_service_tier": "default",
		"input_tokens": 1000000,
		"output_tokens": 500000,
		"total_tokens": 1500000
	}`, ts(1_000)))

	// 2) Codex regular auto (older CPA / no override): 1M prompt + 0.5M completion => Base cost = $6.
	codexNormal := mustNormalize(fmt.Sprintf(`{
		"request_id": "e2e-codex-normal",
		"timestamp": %q,
		"provider": "codex",
		"executor_type": "codex",
		"model": "gpt-6-astra",
		"requested_model": "gpt-6-astra",
		"resolved_model": "gpt-6-astra",
		"endpoint": "/v1/messages",
		"method": "POST",
		"path": "/v1/messages",
		"auth_index": "auth-codex-1",
		"source": "codex@example.com",
		"service_tier": "auto",
		"response_service_tier": "default",
		"input_tokens": 1000000,
		"output_tokens": 500000,
		"total_tokens": 1500000
	}`, ts(2_000)))

	// 3) Non-Codex (openai) with effective priority + response default => bills response tier ("default") => Base cost = $6.
	nonCodexWithResp := mustNormalize(fmt.Sprintf(`{
		"request_id": "e2e-openai-resp",
		"timestamp": %q,
		"provider": "openai-compatibility",
		"executor_type": "openai-compatibility",
		"model": "gpt-6-astra",
		"requested_model": "gpt-6-astra",
		"resolved_model": "gpt-6-astra",
		"endpoint": "/v1/responses",
		"method": "POST",
		"path": "/v1/responses",
		"auth_index": "auth-openai-1",
		"source": "openai@example.com",
		"service_tier": "auto",
		"effective_service_tier": "priority",
		"response_service_tier": "default",
		"input_tokens": 1000000,
		"output_tokens": 500000,
		"total_tokens": 1500000
	}`, ts(3_000)))

	// 4) Non-Codex (claude) with effective priority + empty response tier => bills outbound priority => Fast cost = 6 + 15 = $21 (vs base = 3 + 7.5 = $10.5).
	nonCodexEmptyResp := mustNormalize(fmt.Sprintf(`{
		"request_id": "e2e-claude-empty-resp",
		"timestamp": %q,
		"provider": "claude",
		"executor_type": "claude",
		"model": "claude-sonnet-4-6",
		"requested_model": "claude-sonnet-4-6",
		"resolved_model": "claude-sonnet-4-6",
		"endpoint": "/v1/messages",
		"method": "POST",
		"path": "/v1/messages",
		"auth_index": "auth-claude-1",
		"source": "claude@example.com",
		"service_tier": "auto",
		"effective_service_tier": "priority",
		"input_tokens": 1000000,
		"output_tokens": 500000,
		"total_tokens": 1500000
	}`, ts(4_000)))

	// Direct pricing helper check: verify actual USD cost hits Fast/priority rate vs base rate.
	gotOverrideCost := pricing.CostForModelCandidatesWithServiceTier(
		[]string{codexOverride.ResolvedModel, codexOverride.Model},
		codexOverride.ServiceTier,
		pricing.ModelTokens{
			InputTokens:  codexOverride.NormalizedTotalInputTokens,
			OutputTokens: codexOverride.OutputTokens,
		},
		prices,
	)
	if math.Abs(gotOverrideCost-15.0) > 1e-6 {
		t.Fatalf("direct pricing cost for codexOverride = %v, want 15.0 (base would be 6.0)", gotOverrideCost)
	}
	gotNormalCost := pricing.CostForModelCandidatesWithServiceTier(
		[]string{codexNormal.ResolvedModel, codexNormal.Model},
		codexNormal.ServiceTier,
		pricing.ModelTokens{
			InputTokens:  codexNormal.NormalizedTotalInputTokens,
			OutputTokens: codexNormal.OutputTokens,
		},
		prices,
	)
	if math.Abs(gotNormalCost-6.0) > 1e-6 {
		t.Fatalf("direct pricing cost for codexNormal = %v, want 6.0", gotNormalCost)
	}

	// Insert into actual SQLite via store -> repository/usageevent.InsertBatch.
	insertRes, err := db.InsertEvents(ctx, []usage.Event{codexOverride, codexNormal, nonCodexWithResp, nonCodexEmptyResp})
	if err != nil {
		t.Fatalf("InsertEvents: %v", err)
	}
	if insertRes.Inserted != 4 {
		t.Fatalf("inserted = %d, want 4", insertRes.Inserted)
	}

	// Verify actual SQLite stored columns (service_tier, request_service_tier, response_service_tier, raw_json).
	type dbRow struct {
		serviceTier  string
		requestTier  string
		responseTier string
		rawJSON      string
	}
	rowsByHash := make(map[string]dbRow, 4)
	rows, err := sqlDB.QueryContext(ctx, `
		select event_hash, coalesce(service_tier, ''), coalesce(request_service_tier, ''), coalesce(response_service_tier, ''), coalesce(raw_json, '')
		from usage_events
	`)
	if err != nil {
		t.Fatalf("query usage_events: %v", err)
	}
	defer rows.Close()
	for rows.Next() {
		var hash string
		var r dbRow
		if err := rows.Scan(&hash, &r.serviceTier, &r.requestTier, &r.responseTier, &r.rawJSON); err != nil {
			t.Fatalf("scan usage_events: %v", err)
		}
		rowsByHash[hash] = r
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("rows.Err: %v", err)
	}

	assertDBRow := func(name, hash, wantSvc, wantReq, wantResp string) dbRow {
		t.Helper()
		r, ok := rowsByHash[hash]
		if !ok {
			t.Fatalf("%s (%s) missing from usage_events", name, hash)
		}
		if r.serviceTier != wantSvc || r.requestTier != wantReq || r.responseTier != wantResp {
			t.Fatalf("%s DB tiers = (service=%q, request=%q, response=%q), want (%q, %q, %q)",
				name, r.serviceTier, r.requestTier, r.responseTier, wantSvc, wantReq, wantResp)
		}
		return r
	}

	overrideRow := assertDBRow("codexOverride", codexOverride.EventHash, "priority", "priority", "default")
	assertDBRow("codexNormal", codexNormal.EventHash, "auto", "auto", "default")
	assertDBRow("nonCodexWithResp", nonCodexWithResp.EventHash, "default", "priority", "default")
	assertDBRow("nonCodexEmptyResp", nonCodexEmptyResp.EventHash, "priority", "priority", "")

	// Verify raw_json retains unmodified original CPA tier evidence.
	var rawEvidence map[string]any
	if err := json.Unmarshal([]byte(overrideRow.rawJSON), &rawEvidence); err != nil {
		t.Fatalf("unmarshal stored raw_json: %v", err)
	}
	if rawEvidence["service_tier"] != "auto" ||
		rawEvidence["effective_service_tier"] != "priority" ||
		rawEvidence["response_service_tier"] != "default" {
		t.Fatalf("stored raw_json tiers = %#v, want auto/priority/default", rawEvidence)
	}

	// Expected total USD cost: 15 (codexOverride) + 6 (codexNormal) + 6 (nonCodexWithResp) + 21 (nonCodexEmptyResp) = 48.0.
	const wantTotalCost = 48.0
	assertAnalytics := func(stage string, target *store.Store, rollupEnabled bool) {
		t.Helper()
		resp, err := New(target, rollupEnabled).Analytics(ctx, Request{
			FromMS: fromMS,
			ToMS:   toMS,
			Include: Include{
				Summary:      true,
				Timeline:     true,
				ModelShare:   true,
				ModelStats:   true,
				ChannelShare: true,
				AccountStats: true,
				APIKeyStats:  true,
				EventsPage:   &EventsPage{Limit: 20},
			},
		})
		if err != nil {
			t.Fatalf("%s Analytics: %v", stage, err)
		}
		if resp.Summary == nil || math.Abs(resp.Summary.TotalCost-wantTotalCost) > 1e-6 {
			t.Fatalf("%s summary TotalCost = %#v, want %v", stage, resp.Summary, wantTotalCost)
		}
		if resp.Events == nil || len(resp.Events.Items) != 4 {
			t.Fatalf("%s events = %#v", stage, resp.Events)
		}
		byHash := make(map[string]EventRow, len(resp.Events.Items))
		for _, item := range resp.Events.Items {
			byHash[item.EventHash] = item
		}
		if got := byHash[codexOverride.EventHash].ServiceTier; got != "priority" {
			t.Fatalf("%s monitoring event row codexOverride ServiceTier = %q, want priority", stage, got)
		}
		if got := byHash[codexNormal.EventHash].ServiceTier; got != "auto" {
			t.Fatalf("%s monitoring event row codexNormal ServiceTier = %q, want auto", stage, got)
		}
		if got := byHash[nonCodexWithResp.EventHash].ServiceTier; got != "default" {
			t.Fatalf("%s monitoring event row nonCodexWithResp ServiceTier = %q, want default", stage, got)
		}
		if got := byHash[nonCodexEmptyResp.EventHash].ServiceTier; got != "priority" {
			t.Fatalf("%s monitoring event row nonCodexEmptyResp ServiceTier = %q, want priority", stage, got)
		}
		if len(resp.Timeline) != 1 || math.Abs(resp.Timeline[0].Cost-wantTotalCost) > 1e-6 {
			t.Fatalf("%s timeline = %#v, want cost %v", stage, resp.Timeline, wantTotalCost)
		}
		var modelCostSum float64
		for _, m := range resp.ModelStats {
			modelCostSum += m.Cost
		}
		if math.Abs(modelCostSum-wantTotalCost) > 1e-6 {
			t.Fatalf("%s model stats sum = %v, want %v (%#v)", stage, modelCostSum, wantTotalCost, resp.ModelStats)
		}
		var accountCostSum float64
		for _, a := range resp.AccountStats {
			accountCostSum += a.Cost
		}
		if math.Abs(accountCostSum-wantTotalCost) > 1e-6 {
			t.Fatalf("%s account stats sum = %v, want %v (%#v)", stage, accountCostSum, wantTotalCost, resp.AccountStats)
		}
		var apiKeyCostSum float64
		for _, k := range resp.APIKeyStats {
			apiKeyCostSum += k.Cost
		}
		if math.Abs(apiKeyCostSum-wantTotalCost) > 1e-6 {
			t.Fatalf("%s api key stats sum = %v, want %v (%#v)", stage, apiKeyCostSum, wantTotalCost, resp.APIKeyStats)
		}
		var channelCostSum float64
		for _, c := range resp.ChannelShare {
			channelCostSum += c.Cost
		}
		if math.Abs(channelCostSum-wantTotalCost) > 1e-6 {
			t.Fatalf("%s channel share sum = %v, want %v (%#v)", stage, channelCostSum, wantTotalCost, resp.ChannelShare)
		}
	}

	assertPricingHourlyRollupTiers := func(stage string, targetSQL *sql.DB) {
		t.Helper()
		rows, err := targetSQL.QueryContext(
			ctx,
			`select service_tier, sum(calls) from usage_pricing_hourly_rollups_v1 where bucket_ms = ? group by service_tier`,
			fromMS,
		)
		if err != nil {
			t.Fatalf("%s query usage_pricing_hourly_rollups_v1: %v", stage, err)
		}
		defer rows.Close()
		got := make(map[string]int64)
		for rows.Next() {
			var tier string
			var calls int64
			if err := rows.Scan(&tier, &calls); err != nil {
				t.Fatalf("%s scan usage_pricing_hourly_rollups_v1: %v", stage, err)
			}
			got[tier] = calls
		}
		if err := rows.Err(); err != nil {
			t.Fatalf("%s rows.Err: %v", stage, err)
		}
		if got["priority"] != 2 || got["auto"] != 1 || got["default"] != 1 || len(got) != 3 {
			t.Fatalf("%s usage_pricing_hourly_rollups_v1 tiers = %#v, want priority=2, auto=1, default=1", stage, got)
		}
	}

	// Verify Monitoring Analytics on raw path.
	assertAnalytics("raw", db, false)

	// Catch up ALL rollups/projections/pricing tables and verify both Monitoring & Dashboard!
	catchUpMonitoringArchiveDeleteReadiness(t, ctx, db)
	assertPricingHourlyRollupTiers("primary", sqlDB)
	assertAnalytics("rolled-up", db, true)
	dashSummary, err := dashboard.New(db, true).Summary(ctx, dashboard.SummaryParams{
		TodayStartMS: fromMS,
		NowMS:        toMS,
		TopModels:    10,
	})
	if err != nil {
		t.Fatalf("dashboard Summary: %v", err)
	}
	if math.Abs(dashSummary.Today.TotalCost-wantTotalCost) > 1e-6 {
		t.Fatalf("dashboard rolled Today.TotalCost = %v, want %v", dashSummary.Today.TotalCost, wantTotalCost)
	}

	// Verify JSONL export omits raw_json and preserves billing/service_tier on re-import into fresh DB!
	var jsonlBuf bytes.Buffer
	if err := db.WriteExportJSONL(ctx, &jsonlBuf, 0); err != nil {
		t.Fatalf("WriteExportJSONL: %v", err)
	}
	jsonlText := jsonlBuf.String()
	if strings.Contains(jsonlText, `"raw_json"`) {
		t.Fatalf("JSONL export leaked raw_json: %s", jsonlText)
	}
	parsedJSONL, err := usage.ParseImportPayload(jsonlBuf.Bytes())
	if err != nil {
		t.Fatalf("ParseImportPayload(JSONL): %v", err)
	}
	if len(parsedJSONL.Events) != 4 {
		t.Fatalf("re-imported JSONL events = %d, want 4", len(parsedJSONL.Events))
	}
	reimportDB, reimportSQL := openMonitoringTestStoreWithSQL(t)
	if err := reimportDB.SaveModelPrices(ctx, prices); err != nil {
		t.Fatalf("reimportDB SaveModelPrices: %v", err)
	}
	if _, err := reimportDB.InsertEvents(ctx, parsedJSONL.Events); err != nil {
		t.Fatalf("reimportDB InsertEvents: %v", err)
	}
	assertAnalytics("jsonl-reimported-raw", reimportDB, false)
	catchUpMonitoringArchiveDeleteReadiness(t, ctx, reimportDB)
	assertPricingHourlyRollupTiers("jsonl-reimported", reimportSQL)
	assertAnalytics("jsonl-reimported-rolled", reimportDB, true)
	// Verify Compatible Usage export (/v0/management/usage) + legacy re-import into fresh DB!
	var compatBuf bytes.Buffer
	if err := db.WriteCompatibleUsage(ctx, &compatBuf, 0); err != nil {
		t.Fatalf("WriteCompatibleUsage: %v", err)
	}
	parsedCompat, err := usage.ParseImportPayload(compatBuf.Bytes())
	if err != nil {
		t.Fatalf("ParseImportPayload(compat): %v", err)
	}
	if len(parsedCompat.Events) != 4 {
		t.Fatalf("re-imported compat events = %d, want 4", len(parsedCompat.Events))
	}
	compatDB, _ := openMonitoringTestStoreWithSQL(t)
	if err := compatDB.SaveModelPrices(ctx, prices); err != nil {
		t.Fatalf("compatDB SaveModelPrices: %v", err)
	}
	if _, err := compatDB.InsertEvents(ctx, parsedCompat.Events); err != nil {
		t.Fatalf("compatDB InsertEvents: %v", err)
	}
	compatSummary, err := New(compatDB).Analytics(ctx, Request{
		FromMS:  fromMS,
		ToMS:    toMS,
		Include: Include{Summary: true},
	})
	if err != nil {
		t.Fatalf("compatDB Analytics: %v", err)
	}
	if compatSummary.Summary == nil || math.Abs(compatSummary.Summary.TotalCost-wantTotalCost) > 1e-6 {
		t.Fatalf("compat re-imported TotalCost = %#v, want %v", compatSummary.Summary, wantTotalCost)
	}

	// Verify historical archive record import preserves archived service_tier=auto in SQLite
	// even when raw_json contains effective_service_tier=priority!
	archiveHash := testCanonicalHash("e2e-historical-archive-auto-event-hash")
	archiveLine := fmt.Sprintf(`{
		"_cpamp_archive_schema_version": 1,
		"_cpamp_archive_event_id": 99,
		"event_hash": %q,
		"timestamp_ms": %d,
		"timestamp": %q,
		"provider": "codex",
		"executor_type": "codex",
		"model": "gpt-6-astra",
		"resolved_model": "gpt-6-astra",
		"service_tier": "auto",
		"request_service_tier": "auto",
		"response_service_tier": "default",
		"cache_input_mode": "included_in_input",
		"input_tokens": 1000000,
		"output_tokens": 500000,
		"reasoning_tokens": 0,
		"cached_tokens": 0,
		"cache_tokens": 0,
		"cache_read_tokens": 0,
		"cache_creation_tokens": 0,
		"normalized_uncached_input_tokens": 1000000,
		"normalized_total_input_tokens": 1000000,
		"normalized_cache_read_tokens": 0,
		"normalized_cache_creation_tokens": 0,
		"total_tokens": 1500000,
		"header_quota_recover_at_ms": 0,
		"failed": 0,
		"fail_status_code": 0,
		"fail_summary": "",
		"fail_body": "",
		"raw_json": "{\"service_tier\":\"auto\",\"effective_service_tier\":\"priority\",\"response_service_tier\":\"default\"}",
		"created_at_ms": %d
	}`, archiveHash, fromMS+5_000, ts(5_000), fromMS+5_001)
	archiveRes, err := usage.ParseImportPayload([]byte(archiveLine))
	if err != nil {
		t.Fatalf("ParseImportPayload(archive): %v", err)
	}
	archiveDB, archiveSQL := openMonitoringTestStoreWithSQL(t)
	if err := archiveDB.SaveModelPrices(ctx, prices); err != nil {
		t.Fatalf("archiveDB SaveModelPrices: %v", err)
	}
	if _, err := archiveDB.InsertEvents(ctx, archiveRes.Events); err != nil {
		t.Fatalf("archiveDB InsertEvents: %v", err)
	}
	var archivedTier string
	if err := archiveSQL.QueryRowContext(ctx, `select service_tier from usage_events where event_hash = ?`, archiveHash).Scan(&archivedTier); err != nil {
		t.Fatalf("query archived tier: %v", err)
	}
	if archivedTier != "auto" {
		t.Fatalf("archived DB service_tier = %q, want auto (historical archive must not be recomputed)", archivedTier)
	}
	archiveAnalytics, err := New(archiveDB).Analytics(ctx, Request{
		FromMS:  fromMS,
		ToMS:    toMS,
		Include: Include{Summary: true},
	})
	if err != nil {
		t.Fatalf("archiveDB Analytics: %v", err)
	}
	if archiveAnalytics.Summary == nil || math.Abs(archiveAnalytics.Summary.TotalCost-6.0) > 1e-6 {
		t.Fatalf("archiveDB TotalCost = %#v, want 6.0 (base rate for preserved auto tier)", archiveAnalytics.Summary)
	}
}
