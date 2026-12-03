package monitoring_test

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"fmt"
	"math"
	"path/filepath"
	"testing"
	"time"

	sqliterepo "github.com/seakee/cpa-manager-plus/apps/manager-server/internal/repository/sqlite"
	monitoringrepo "github.com/seakee/cpa-manager-plus/apps/manager-server/internal/repository/usagemonitoring"
	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/service/monitoring"
	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/store"
	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/usage"
)

func TestDailyRollupOutcomeRealSchemaAndQueryReadback(t *testing.T) {
	for _, tc := range []struct {
		name       string
		batchLimit int
	}{
		{name: "single_batch", batchLimit: 500},
		{name: "multi_batch_incremental", batchLimit: 17},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx := context.Background()
			sqlDB, err := sqliterepo.Open(filepath.Join(t.TempDir(), "usage.sqlite"))
			if err != nil {
				t.Fatalf("open production sqlite schema: %v", err)
			}
			t.Cleanup(func() { _ = sqlDB.Close() })
			db := store.New(sqlDB)
			if err := db.RunDerivedStartupMaintenance(ctx); err != nil {
				t.Fatalf("run derived startup maintenance: %v", err)
			}

			if err := db.SaveModelPrices(ctx, map[string]store.ModelPrice{
				"gpt-6-astra": {
					Prompt:                  2.0,
					Completion:              8.0,
					CacheRead:               0.5,
					CacheCreation:           2.5,
					PromptConfigured:        true,
					CompletionConfigured:    true,
					CacheReadConfigured:     true,
					CacheCreationConfigured: true,
					ServiceTiers: []store.ModelPriceServiceTier{{
						Mode:                    "fast",
						ServiceTier:             "priority",
						Prompt:                  4.0,
						Completion:              16.0,
						CacheRead:               1.0,
						CacheCreation:           5.0,
						PromptConfigured:        true,
						CompletionConfigured:    true,
						CacheReadConfigured:     true,
						CacheCreationConfigured: true,
					}},
				},
			}); err != nil {
				t.Fatalf("save model prices: %v", err)
			}

			dayStartMS := time.Date(2026, time.November, 1, 0, 0, 0, 0, time.UTC).UnixMilli()
			dayEndMS := dayStartMS + int64(24*time.Hour/time.Millisecond)

			initialEvents := make([]usage.Event, 0, 100)
			for i := 1; i <= 100; i++ {
				failed := i == 15 || i == 100
				var inputTokens, outputTokens, reasoningTokens, cacheReadTokens, cacheCreationTokens, totalTokens int64
				var latencyPtr *int64

				switch {
				case i == 15:
					// Failed zero-token call with no latency sample.
				case i == 100:
					// Failed call with partial input tokens and latency sample at batch tail.
					inputTokens = 400
					totalTokens = 400
					lat := int64(350)
					latencyPtr = &lat
				case i == 10 || i == 20 || i == 30:
					// Successful zero-token calls with no latency sample.
				default:
					// 95 normal successful calls.
					inputTokens = 1000
					cacheReadTokens = 200
					cacheCreationTokens = 100
					outputTokens = 300
					reasoningTokens = 50
					totalTokens = 1350
					lat := int64(120)
					latencyPtr = &lat
				}

				ts := dayStartMS + int64(i)*1000
				initialEvents = append(initialEvents, buildOutcomeTestEvent(
					fmt.Sprintf("%s-initial-%03d", tc.name, i),
					ts,
					"gpt-6-astra",
					"apikey-hash-main",
					"acct-main@example.com",
					"auth-main",
					"openai-main.json",
					"default",
					failed,
					inputTokens,
					outputTokens,
					reasoningTokens,
					cacheReadTokens,
					cacheCreationTokens,
					totalTokens,
					latencyPtr,
				))
			}

			res, err := db.InsertEvents(ctx, initialEvents)
			if err != nil {
				t.Fatalf("insert initial 100 events: %v", err)
			}
			if res.Inserted != 100 {
				t.Fatalf("inserted = %d, want 100", res.Inserted)
			}

			steps := catchUpAllMonitoringRollups(t, ctx, db, tc.batchLimit, dayStartMS+500_000)
			if tc.batchLimit == 500 && steps != 1 {
				t.Fatalf("single_batch stats catch-up steps = %d, want 1", steps)
			}
			if tc.batchLimit == 17 && steps < 6 {
				t.Fatalf("multi_batch stats catch-up steps = %d, want >= 6", steps)
			}

			// 1. Direct verification of both production daily rollup tables.
			for _, table := range []string{
				"usage_monitoring_account_daily_rollups_v1",
				"usage_monitoring_api_key_daily_rollups_v1",
			} {
				assertRollupOutcomeRows(t, ctx, sqlDB, table, "default", map[int]rollupRowExpectation{
					0: {
						calls:               98,
						inputTokens:         95_000,
						outputTokens:        28_500,
						reasoningTokens:     4_750,
						cacheReadTokens:     19_000,
						cacheCreationTokens: 9_500,
						totalTokens:         128_250,
						zeroTokenCalls:      3,
						latencySumMS:        11_400,
						latencySamples:      95,
					},
					1: {
						calls:               2,
						inputTokens:         400,
						outputTokens:        0,
						reasoningTokens:     0,
						cacheReadTokens:     0,
						cacheCreationTokens: 0,
						totalTokens:         400,
						zeroTokenCalls:      0,
						latencySumMS:        350,
						latencySamples:      1,
					},
				})
			}

			// 2. Repository query-layer readback verification (full-day window hits stored daily rollups).
			assertRepositoryReadbacksMatchRawAndExpected(t, ctx, db, dayStartMS, dayEndMS, expectedAggregateMetrics{
				totalCalls:          100,
				successCalls:        98,
				failureCalls:        2,
				inputTokens:         95_400,
				outputTokens:        28_500,
				reasoningTokens:     4_750,
				cacheReadTokens:     19_000,
				cacheCreationTokens: 9_500,
				totalTokens:         128_650,
				zeroTokenCalls:      3,
				latencySumMS:        11_750,
				latencySamples:      96,
			})

			// 3. Service-layer Analytics & AccountWindowUsage & Cost verification across IncludeFailed/FailedOnly.
			svc := monitoring.New(db)
			assertServiceAnalyticsAndCost(t, ctx, svc, dayStartMS, dayEndMS,
				100, 98, 2, 128_650, 3, 11750.0/96.0, 0.39505,
				98, 128_250, 3, 120.0, 0.39425,
				2, 400, 0, 350.0, 0.00080,
			)

			windowResp, err := svc.AccountWindowUsage(ctx, monitoring.AccountWindowUsageRequest{
				Windows: []monitoring.AccountWindowUsageTarget{{
					RequestKey:            "win-1",
					RowKey:                "row-1",
					ProviderWindowID:      "daily",
					FromMS:                dayStartMS,
					ToMS:                  dayEndMS,
					AccountSnapshot:       "acct-main@example.com",
					AuthLabelSnapshot:     "label-acct-main@example.com",
					AuthFileSnapshot:      "openai-main.json",
					AuthProviderSnapshot:  "openai",
					AuthAccountIDSnapshot: "org-acct-1",
					AuthIndex:             "auth-main",
					Source:                "openai-main.json",
				}},
			})
			if err != nil {
				t.Fatalf("account window usage: %v", err)
			}
			if len(windowResp.Items) != 1 {
				t.Fatalf("window items = %d, want 1", len(windowResp.Items))
			}
			winItem := windowResp.Items[0]
			if winItem.TotalRequests != 100 || winItem.SuccessCalls != 98 || winItem.FailureCalls != 2 || winItem.TotalTokens != 128_650 {
				t.Fatalf("window item counts = %+v", winItem)
			}
			assertFloatNear(t, "window total cost", winItem.TotalCost, 0.39505)

			// 4. Post-rollup append: append +5 successes & +3 failures to existing dimension AND +1 success / +1 failure to sibling dimension.
			appendEvents := make([]usage.Event, 0, 10)
			for j := 1; j <= 8; j++ {
				failed := j > 5
				lat := int64(200)
				if failed {
					lat = 500
				}
				inputTokens := int64(1000)
				outputTokens := int64(300)
				cacheRead := int64(200)
				cacheCreate := int64(100)
				reasoning := int64(50)
				total := int64(1350)
				if failed {
					inputTokens, outputTokens, cacheRead, cacheCreate, reasoning, total = 100, 0, 0, 0, 0, 100
				}
				appendEvents = append(appendEvents, buildOutcomeTestEvent(
					fmt.Sprintf("%s-append-same-%02d", tc.name, j),
					dayStartMS+200_000+int64(j)*1000,
					"gpt-6-astra",
					"apikey-hash-main",
					"acct-main@example.com",
					"auth-main",
					"openai-main.json",
					"default",
					failed,
					inputTokens,
					outputTokens,
					reasoning,
					cacheRead,
					cacheCreate,
					total,
					&lat,
				))
			}
			// Sibling dimension in same day: service_tier="priority", api_key_hash="apikey-hash-secondary"
			latSucc := int64(80)
			appendEvents = append(appendEvents, buildOutcomeTestEvent(
				fmt.Sprintf("%s-append-sibling-succ", tc.name),
				dayStartMS+300_000,
				"gpt-6-astra",
				"apikey-hash-secondary",
				"acct-main@example.com",
				"auth-main",
				"openai-main.json",
				"priority",
				false,
				500, 100, 0, 0, 0, 600,
				&latSucc,
			))
			latFail := int64(420)
			appendEvents = append(appendEvents, buildOutcomeTestEvent(
				fmt.Sprintf("%s-append-sibling-fail", tc.name),
				dayStartMS+301_000,
				"gpt-6-astra",
				"apikey-hash-secondary",
				"acct-main@example.com",
				"auth-main",
				"openai-main.json",
				"priority",
				true,
				0, 0, 0, 0, 0, 0,
				&latFail,
			))

			if _, err := db.InsertEvents(ctx, appendEvents); err != nil {
				t.Fatalf("insert post-rollup append events: %v", err)
			}
			_, appendRebuilt := catchUpAllMonitoringRollupsWithRebuildFlag(t, ctx, db, 3, dayStartMS+600_000)
			if appendRebuilt {
				t.Fatalf("post-rollup append unexpectedly triggered stats rebuild")
			}

			// Verify original "default" dimension updated cleanly to 103 success / 5 failure without corruption.
			for _, table := range []string{
				"usage_monitoring_account_daily_rollups_v1",
				"usage_monitoring_api_key_daily_rollups_v1",
			} {
				assertRollupOutcomeRows(t, ctx, sqlDB, table, "default", map[int]rollupRowExpectation{
					0: {
						calls:               103,
						inputTokens:         100_000,
						outputTokens:        30_000,
						reasoningTokens:     5_000,
						cacheReadTokens:     20_000,
						cacheCreationTokens: 10_000,
						totalTokens:         135_000,
						zeroTokenCalls:      3,
						latencySumMS:        12_400,
						latencySamples:      100,
					},
					1: {
						calls:               5,
						inputTokens:         700,
						outputTokens:        0,
						reasoningTokens:     0,
						cacheReadTokens:     0,
						cacheCreationTokens: 0,
						totalTokens:         700,
						zeroTokenCalls:      0,
						latencySumMS:        1_850,
						latencySamples:      4,
					},
				})
				assertRollupOutcomeRows(t, ctx, sqlDB, table, "priority", map[int]rollupRowExpectation{
					0: {
						calls:          1,
						inputTokens:    500,
						outputTokens:   100,
						totalTokens:    600,
						zeroTokenCalls: 0,
						latencySumMS:   80,
						latencySamples: 1,
					},
					1: {
						calls:          1,
						totalTokens:    0,
						zeroTokenCalls: 0,
						latencySumMS:   420,
						latencySamples: 1,
					},
				})
			}

			// Verify full day post-append repository & service readbacks match raw usage_events 100%.
			assertRepositoryReadbacksMatchRawAndExpected(t, ctx, db, dayStartMS, dayEndMS, expectedAggregateMetrics{
				totalCalls:          110,
				successCalls:        104,
				failureCalls:        6,
				inputTokens:         101_200,
				outputTokens:        30_100,
				reasoningTokens:     5_000,
				cacheReadTokens:     20_000,
				cacheCreationTokens: 10_000,
				totalTokens:         136_300,
				zeroTokenCalls:      3,
				latencySumMS:        14_750,
				latencySamples:      106,
			})

			// Expected post-append cost:
			// - default success: 100 * $0.00415 = $0.41500
			// - default failure: 700 * $2.0 / 1M = $0.00140
			// - priority success: 500 * $4.0 / 1M + 100 * $16.0 / 1M = $0.00200 + $0.00160 = $0.00360
			// - priority failure: 0 = $0.00000
			// Total = $0.42000 (success = $0.41860, failure = $0.00140)
			assertServiceAnalyticsAndCost(t, ctx, svc, dayStartMS, dayEndMS,
				110, 104, 6, 136_300, 3, 14750.0/106.0, 0.42000,
				104, 135_600, 3, 12480.0/101.0, 0.41860,
				6, 700, 0, 2270.0/5.0, 0.00140,
			)
		})
	}
}

func TestDailyRollupOutcomePreservesArchivedHistoryWithoutRebuild(t *testing.T) {
	ctx := context.Background()
	dbPath := filepath.Join(t.TempDir(), "usage.sqlite")

	openDB := func() (*sql.DB, *store.Store) {
		t.Helper()
		sqlDB, err := sqliterepo.Open(dbPath)
		if err != nil {
			t.Fatalf("open production sqlite schema: %v", err)
		}
		t.Cleanup(func() {
			_ = sqlDB.Close()
		})
		db := store.New(sqlDB)
		if err := db.RunDerivedStartupMaintenance(ctx); err != nil {
			t.Fatalf("run derived startup maintenance: %v", err)
		}
		return sqlDB, db
	}

	sqlDB, db := openDB()
	if err := db.SaveModelPrices(ctx, map[string]store.ModelPrice{
		"gpt-6-astra": {
			Prompt:                  2.0,
			Completion:              8.0,
			CacheRead:               0.5,
			CacheCreation:           2.5,
			PromptConfigured:        true,
			CompletionConfigured:    true,
			CacheReadConfigured:     true,
			CacheCreationConfigured: true,
		},
	}); err != nil {
		_ = sqlDB.Close()
		t.Fatalf("save model prices: %v", err)
	}

	day1StartMS := time.Date(2026, time.October, 31, 0, 0, 0, 0, time.UTC).UnixMilli()
	day2StartMS := day1StartMS + int64(24*time.Hour/time.Millisecond)
	day2EndMS := day2StartMS + int64(24*time.Hour/time.Millisecond)

	// Day 1: 8 successes (7 normal + 1 zero-token) and 2 failures (1 failed zero-token + 1 failed partial-token).
	day1Events := make([]usage.Event, 0, 10)
	for i := 1; i <= 10; i++ {
		failed := i == 9 || i == 10
		var inputTokens, outputTokens, reasoningTokens, cacheReadTokens, cacheCreationTokens, totalTokens int64
		var latencyPtr *int64
		switch i {
		case 8:
			// Successful zero-token call without latency sample.
		case 9:
			// Failed zero-token call without latency sample.
		case 10:
			// Failed call with partial input tokens and latency sample.
			inputTokens = 500
			totalTokens = 500
			lat := int64(400)
			latencyPtr = &lat
		default:
			inputTokens = 1000
			cacheReadTokens = 200
			cacheCreationTokens = 100
			outputTokens = 300
			reasoningTokens = 50
			totalTokens = 1350
			lat := int64(100)
			latencyPtr = &lat
		}
		day1Events = append(day1Events, buildOutcomeTestEvent(
			fmt.Sprintf("archive-day1-%02d", i),
			day1StartMS+int64(i)*1000,
			"gpt-6-astra",
			"apikey-hash-main",
			"acct-main@example.com",
			"auth-main",
			"openai-main.json",
			"default",
			failed,
			inputTokens,
			outputTokens,
			reasoningTokens,
			cacheReadTokens,
			cacheCreationTokens,
			totalTokens,
			latencyPtr,
		))
	}
	if res, err := db.InsertEvents(ctx, day1Events); err != nil || res.Inserted != 10 {
		_ = sqlDB.Close()
		t.Fatalf("insert day1 events: res=%+v err=%v", res, err)
	}
	catchUpAllMonitoringRollups(t, ctx, db, 500, day1StartMS+100_000)

	stateBefore, err := db.UsageMonitoringState(ctx, monitoringrepo.StatsRollupName)
	if err != nil {
		_ = sqlDB.Close()
		t.Fatalf("read stats state before archive: %v", err)
	}
	if stateBefore.Status != "ready" || stateBefore.SchemaVersion != monitoringrepo.SchemaVersion ||
		stateBefore.CoverageEventID != 10 || stateBefore.TargetEventID != 10 || stateBefore.StructureRevision == "" {
		_ = sqlDB.Close()
		t.Fatalf("unexpected stats state before archive: %+v", stateBefore)
	}

	// Simulate archive pruning of Day 1 raw usage_events after rollups have already covered them.
	if _, err := sqlDB.ExecContext(ctx, `delete from usage_events where id <= 10`); err != nil {
		_ = sqlDB.Close()
		t.Fatalf("prune archived day1 raw events: %v", err)
	}
	var remainingRaw int64
	if err := sqlDB.QueryRowContext(ctx, `select count(*) from usage_events`).Scan(&remainingRaw); err != nil {
		_ = sqlDB.Close()
		t.Fatalf("count remaining raw events: %v", err)
	}
	if remainingRaw != 0 {
		_ = sqlDB.Close()
		t.Fatalf("remaining raw events after archive prune = %d, want 0", remainingRaw)
	}
	if err := sqlDB.Close(); err != nil {
		t.Fatalf("close db before reopen: %v", err)
	}

	// Reopen via production sqliterepo.Open (Migrate) + RunDerivedStartupMaintenance:
	// must preserve structure_revision, watermark, and archived daily rollup rows without rebuild.
	sqlDB, db = openDB()
	t.Cleanup(func() { _ = sqlDB.Close() })

	noOpRes, err := db.CatchUpUsageMonitoringStats(ctx, 500, day2StartMS+10_000)
	if err != nil {
		t.Fatalf("post-restart no-op stats catch-up: %v", err)
	}
	if noOpRes.Rebuilt || noOpRes.Pending || noOpRes.Processed != 0 {
		t.Fatalf("post-restart no-op stats catch-up = %+v, want Rebuilt=false Pending=false Processed=0", noOpRes)
	}

	stateAfterRestart, err := db.UsageMonitoringState(ctx, monitoringrepo.StatsRollupName)
	if err != nil {
		t.Fatalf("read stats state after restart: %v", err)
	}
	if stateAfterRestart.Status != "ready" ||
		stateAfterRestart.SchemaVersion != stateBefore.SchemaVersion ||
		stateAfterRestart.StructureRevision != stateBefore.StructureRevision ||
		stateAfterRestart.CoverageEventID != stateBefore.CoverageEventID ||
		stateAfterRestart.TargetEventID != stateBefore.TargetEventID {
		t.Fatalf("stats state mutated across restart:\nbefore=%+v\n after=%+v", stateBefore, stateAfterRestart)
	}

	wantDay1 := map[int]rollupRowExpectation{
		0: {
			calls:               8,
			inputTokens:         7_000,
			outputTokens:        2_100,
			reasoningTokens:     350,
			cacheReadTokens:     1_400,
			cacheCreationTokens: 700,
			totalTokens:         9_450,
			zeroTokenCalls:      1,
			latencySumMS:        700,
			latencySamples:      7,
		},
		1: {
			calls:          2,
			inputTokens:    500,
			totalTokens:    500,
			zeroTokenCalls: 0,
			latencySumMS:   400,
			latencySamples: 1,
		},
	}
	for _, table := range []string{
		"usage_monitoring_account_daily_rollups_v1",
		"usage_monitoring_api_key_daily_rollups_v1",
	} {
		assertRollupOutcomeRowsForBucket(t, ctx, sqlDB, table, day1StartMS, "default", wantDay1)
	}

	// Append Day 2 events after archive pruning and catch up incrementally without rebuilding Day 1.
	day2Events := make([]usage.Event, 0, 10)
	for i := 1; i <= 10; i++ {
		failed := i == 9 || i == 10
		var inputTokens, outputTokens, reasoningTokens, cacheReadTokens, cacheCreationTokens, totalTokens int64
		var latencyPtr *int64
		switch i {
		case 8:
			// Successful zero-token call without latency sample.
		case 9:
			// Failed zero-token call without latency sample.
		case 10:
			inputTokens = 250
			totalTokens = 250
			lat := int64(300)
			latencyPtr = &lat
		default:
			inputTokens = 1000
			cacheReadTokens = 200
			cacheCreationTokens = 100
			outputTokens = 300
			reasoningTokens = 50
			totalTokens = 1350
			lat := int64(200)
			latencyPtr = &lat
		}
		day2Events = append(day2Events, buildOutcomeTestEvent(
			fmt.Sprintf("archive-day2-%02d", i),
			day2StartMS+int64(i)*1000,
			"gpt-6-astra",
			"apikey-hash-main",
			"acct-main@example.com",
			"auth-main",
			"openai-main.json",
			"default",
			failed,
			inputTokens,
			outputTokens,
			reasoningTokens,
			cacheReadTokens,
			cacheCreationTokens,
			totalTokens,
			latencyPtr,
		))
	}
	if res, err := db.InsertEvents(ctx, day2Events); err != nil || res.Inserted != 10 {
		t.Fatalf("insert day2 events: res=%+v err=%v", res, err)
	}
	steps, rebuilt := catchUpAllMonitoringRollupsWithRebuildFlag(t, ctx, db, 4, day2StartMS+100_000)
	if rebuilt {
		t.Fatalf("post-archive incremental stats catch-up unexpectedly triggered rebuild")
	}
	if steps < 3 {
		t.Fatalf("post-archive incremental stats steps = %d, want >= 3", steps)
	}

	stateFinal, err := db.UsageMonitoringState(ctx, monitoringrepo.StatsRollupName)
	if err != nil {
		t.Fatalf("read final stats state: %v", err)
	}
	if stateFinal.Status != "ready" ||
		stateFinal.StructureRevision != stateBefore.StructureRevision ||
		stateFinal.CoverageEventID != 20 ||
		stateFinal.TargetEventID != 20 {
		t.Fatalf("unexpected final stats state: %+v (before=%+v)", stateFinal, stateBefore)
	}

	wantDay2 := map[int]rollupRowExpectation{
		0: {
			calls:               8,
			inputTokens:         7_000,
			outputTokens:        2_100,
			reasoningTokens:     350,
			cacheReadTokens:     1_400,
			cacheCreationTokens: 700,
			totalTokens:         9_450,
			zeroTokenCalls:      1,
			latencySumMS:        1_400,
			latencySamples:      7,
		},
		1: {
			calls:          2,
			inputTokens:    250,
			totalTokens:    250,
			zeroTokenCalls: 0,
			latencySumMS:   300,
			latencySamples: 1,
		},
	}
	for _, table := range []string{
		"usage_monitoring_account_daily_rollups_v1",
		"usage_monitoring_api_key_daily_rollups_v1",
	} {
		assertRollupOutcomeRowsForBucket(t, ctx, sqlDB, table, day1StartMS, "default", wantDay1)
		assertRollupOutcomeRowsForBucket(t, ctx, sqlDB, table, day2StartMS, "default", wantDay2)
	}

	// Query-side readbacks must still serve archived Day 1 accurately (with 0 raw usage_events for Day 1)
	// as well as combined archived Day 1 + live Day 2 across IncludeFailed / success-only / FailedOnly.
	svc := monitoring.New(db)
	assertServiceAnalyticsAndCost(t, ctx, svc, day1StartMS, day2StartMS,
		10, 8, 2, 9_950, 1, 1100.0/8.0, 0.03005,
		8, 9_450, 1, 100.0, 0.02905,
		2, 500, 0, 400.0, 0.00100,
	)
	assertServiceAnalyticsAndCost(t, ctx, svc, day1StartMS, day2EndMS,
		20, 16, 4, 19_650, 2, 2800.0/16.0, 0.05960,
		16, 18_900, 2, 2100.0/14.0, 0.05810,
		4, 750, 0, 700.0/2.0, 0.00150,
	)
}

type rollupRowExpectation struct {
	calls               int64
	inputTokens         int64
	outputTokens        int64
	reasoningTokens     int64
	cacheReadTokens     int64
	cacheCreationTokens int64
	totalTokens         int64
	zeroTokenCalls      int64
	latencySumMS        int64
	latencySamples      int64
}

type expectedAggregateMetrics struct {
	totalCalls          int64
	successCalls        int64
	failureCalls        int64
	inputTokens         int64
	outputTokens        int64
	reasoningTokens     int64
	cacheReadTokens     int64
	cacheCreationTokens int64
	totalTokens         int64
	zeroTokenCalls      int64
	latencySumMS        int64
	latencySamples      int64
}

func assertRollupOutcomeRows(
	t *testing.T,
	ctx context.Context,
	sqlDB *sql.DB,
	table string,
	serviceTier string,
	want map[int]rollupRowExpectation,
) {
	t.Helper()
	assertRollupOutcomeRowsQuery(t, ctx, sqlDB, table, serviceTier, `select
		failed, calls, input_tokens, output_tokens, reasoning_tokens,
		cache_read_tokens, cache_creation_tokens, total_tokens,
		zero_token_calls, latency_sum_ms, latency_samples
	from `+table+`
	where service_tier = ?
	order by failed`, []any{serviceTier}, want)
}

func assertRollupOutcomeRowsForBucket(
	t *testing.T,
	ctx context.Context,
	sqlDB *sql.DB,
	table string,
	bucketMS int64,
	serviceTier string,
	want map[int]rollupRowExpectation,
) {
	t.Helper()
	label := fmt.Sprintf("%s@%d", serviceTier, bucketMS)
	assertRollupOutcomeRowsQuery(t, ctx, sqlDB, table, label, `select
		failed, calls, input_tokens, output_tokens, reasoning_tokens,
		cache_read_tokens, cache_creation_tokens, total_tokens,
		zero_token_calls, latency_sum_ms, latency_samples
	from `+table+`
	where bucket_ms = ? and service_tier = ?
	order by failed`, []any{bucketMS, serviceTier}, want)
}

func assertRollupOutcomeRowsQuery(
	t *testing.T,
	ctx context.Context,
	sqlDB *sql.DB,
	table string,
	serviceTier string,
	query string,
	args []any,
	want map[int]rollupRowExpectation,
) {
	t.Helper()
	rows, err := sqlDB.QueryContext(ctx, query, args...)
	if err != nil {
		t.Fatalf("query %s (%s): %v", table, serviceTier, err)
	}
	defer rows.Close()

	got := map[int]rollupRowExpectation{}
	for rows.Next() {
		var failed int
		var r rollupRowExpectation
		if err := rows.Scan(
			&failed, &r.calls, &r.inputTokens, &r.outputTokens, &r.reasoningTokens,
			&r.cacheReadTokens, &r.cacheCreationTokens, &r.totalTokens,
			&r.zeroTokenCalls, &r.latencySumMS, &r.latencySamples,
		); err != nil {
			t.Fatalf("scan %s (%s): %v", table, serviceTier, err)
		}
		if _, duplicate := got[failed]; duplicate {
			t.Fatalf("%s (%s) produced duplicate row for failed=%d", table, serviceTier, failed)
		}
		got[failed] = r
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("rows err %s (%s): %v", table, serviceTier, err)
	}
	if len(got) != len(want) {
		t.Fatalf("%s (%s) row count = %d, want %d; got=%+v", table, serviceTier, len(got), len(want), got)
	}
	for failed, expected := range want {
		actual, ok := got[failed]
		if !ok {
			t.Fatalf("%s (%s) missing failed=%d row; got=%+v", table, serviceTier, failed, got)
		}
		if actual != expected {
			t.Fatalf("%s (%s) failed=%d mismatch:\n got=%+v\nwant=%+v", table, serviceTier, failed, actual, expected)
		}
	}
}

func assertRepositoryReadbacksMatchRawAndExpected(
	t *testing.T,
	ctx context.Context,
	db *store.Store,
	fromMS, toMS int64,
	want expectedAggregateMetrics,
) {
	t.Helper()
	filter := store.AnalyticsFilter{
		FromMS:        fromMS,
		ToMS:          toMS,
		IncludeFailed: true,
	}

	agg, _, ok, err := db.UsageMonitoringAggregate(ctx, filter)
	if err != nil || !ok {
		t.Fatalf("UsageMonitoringAggregate: ok=%v err=%v", ok, err)
	}
	rawAgg, err := db.UsageEvents.AggregateWithFilter(ctx, filter)
	if err != nil {
		t.Fatalf("raw AggregateWithFilter: %v", err)
	}
	if agg.TotalCalls != want.totalCalls || agg.SuccessCalls != want.successCalls || agg.FailureCalls != want.failureCalls ||
		agg.InputTokens != want.inputTokens || agg.OutputTokens != want.outputTokens || agg.ReasoningTokens != want.reasoningTokens ||
		agg.CacheReadTokens != want.cacheReadTokens || agg.CacheCreationTokens != want.cacheCreationTokens ||
		agg.TotalTokens != want.totalTokens || agg.ZeroTokenCalls != want.zeroTokenCalls {
		t.Fatalf("aggregate mismatch:\n got=%+v\nwant=%+v", agg, want)
	}
	wantAvgLat := float64(want.latencySumMS) / float64(want.latencySamples)
	if !agg.AvgLatencyMS.Valid || math.Abs(agg.AvgLatencyMS.Float64-wantAvgLat) > 1e-9 {
		t.Fatalf("aggregate AvgLatencyMS = %+v, want %v", agg.AvgLatencyMS, wantAvgLat)
	}
	if !rawAgg.AvgLatencyMS.Valid || math.Abs(agg.AvgLatencyMS.Float64-rawAgg.AvgLatencyMS.Float64) > 1e-9 ||
		agg.SuccessCalls != rawAgg.SuccessCalls || agg.FailureCalls != rawAgg.FailureCalls || agg.ZeroTokenCalls != rawAgg.ZeroTokenCalls {
		t.Fatalf("aggregate vs raw mismatch:\nrollup=%+v\n   raw=%+v", agg, rawAgg)
	}

	acctStats, _, ok, err := db.UsageMonitoringAccountStats(ctx, filter)
	if err != nil || !ok {
		t.Fatalf("UsageMonitoringAccountStats: ok=%v err=%v", ok, err)
	}
	rawAcctStats, err := db.UsageEvents.AccountModelStatsWithFilter(ctx, filter)
	if err != nil {
		t.Fatalf("raw AccountModelStatsWithFilter: %v", err)
	}
	if len(acctStats) != len(rawAcctStats) {
		t.Fatalf("account stats len = %d, want %d", len(acctStats), len(rawAcctStats))
	}
	var acctCalls, acctSucc, acctFail, acctLatSamples, acctLatSum int64
	for i := range acctStats {
		acctCalls += acctStats[i].Calls
		acctSucc += acctStats[i].SuccessCalls
		acctFail += acctStats[i].FailureCalls
		acctLatSamples += acctStats[i].LatencySamples
		acctLatSum += acctStats[i].LatencySumMS
		if acctStats[i].Calls != rawAcctStats[i].Calls ||
			acctStats[i].SuccessCalls != rawAcctStats[i].SuccessCalls ||
			acctStats[i].FailureCalls != rawAcctStats[i].FailureCalls ||
			acctStats[i].TotalTokens != rawAcctStats[i].TotalTokens ||
			acctStats[i].LatencySamples != rawAcctStats[i].LatencySamples ||
			math.Abs(acctStats[i].AvgLatencyMS.Float64-rawAcctStats[i].AvgLatencyMS.Float64) > 1e-9 {
			t.Fatalf("account stat[%d] vs raw mismatch:\nrollup=%+v\n   raw=%+v", i, acctStats[i], rawAcctStats[i])
		}
	}
	if acctCalls != want.totalCalls || acctSucc != want.successCalls || acctFail != want.failureCalls ||
		acctLatSamples != want.latencySamples || acctLatSum != want.latencySumMS {
		t.Fatalf("account stats totals = calls:%d succ:%d fail:%d latSamples:%d latSum:%d; want %+v",
			acctCalls, acctSucc, acctFail, acctLatSamples, acctLatSum, want)
	}

	keyStats, _, ok, err := db.UsageMonitoringAPIKeyStats(ctx, filter)
	if err != nil || !ok {
		t.Fatalf("UsageMonitoringAPIKeyStats: ok=%v err=%v", ok, err)
	}
	rawKeyStats, err := db.UsageEvents.APIKeyModelStatsWithFilter(ctx, filter)
	if err != nil {
		t.Fatalf("raw APIKeyModelStatsWithFilter: %v", err)
	}
	if len(keyStats) != len(rawKeyStats) {
		t.Fatalf("api key stats len = %d, want %d", len(keyStats), len(rawKeyStats))
	}
	var keyCalls, keySucc, keyFail, keyLatSamples int64
	for i := range keyStats {
		keyCalls += keyStats[i].Calls
		keySucc += keyStats[i].SuccessCalls
		keyFail += keyStats[i].FailureCalls
		keyLatSamples += keyStats[i].LatencySamples
		if keyStats[i].Calls != rawKeyStats[i].Calls ||
			keyStats[i].SuccessCalls != rawKeyStats[i].SuccessCalls ||
			keyStats[i].FailureCalls != rawKeyStats[i].FailureCalls ||
			keyStats[i].TotalTokens != rawKeyStats[i].TotalTokens ||
			keyStats[i].LatencySamples != rawKeyStats[i].LatencySamples ||
			math.Abs(keyStats[i].AvgLatencyMS.Float64-rawKeyStats[i].AvgLatencyMS.Float64) > 1e-9 {
			t.Fatalf("api key stat[%d] vs raw mismatch:\nrollup=%+v\n   raw=%+v", i, keyStats[i], rawKeyStats[i])
		}
	}
	if keyCalls != want.totalCalls || keySucc != want.successCalls || keyFail != want.failureCalls || keyLatSamples != want.latencySamples {
		t.Fatalf("api key stats totals = calls:%d succ:%d fail:%d latSamples:%d; want %+v",
			keyCalls, keySucc, keyFail, keyLatSamples, want)
	}
}

func assertServiceAnalyticsAndCost(
	t *testing.T,
	ctx context.Context,
	svc *monitoring.Service,
	fromMS, toMS int64,
	wantAllCalls, wantSuccCalls, wantFailCalls, wantAllTokens, wantZeroTokens int64,
	wantAllAvgLat, wantAllCost float64,
	wantSuccOnlyCalls, wantSuccOnlyTokens, wantSuccOnlyZero int64,
	wantSuccOnlyAvgLat, wantSuccOnlyCost float64,
	wantFailOnlyCalls, wantFailOnlyTokens, wantFailOnlyZero int64,
	wantFailOnlyAvgLat, wantFailOnlyCost float64,
) {
	t.Helper()
	include := monitoring.Include{
		Summary:      true,
		ModelStats:   true,
		AccountStats: true,
		APIKeyStats:  true,
	}

	boolPtr := func(v bool) *bool { return &v }

	// A. IncludeFailed = true (default)
	allResp, err := svc.Analytics(ctx, monitoring.Request{
		FromMS:  fromMS,
		ToMS:    toMS,
		NowMS:   toMS,
		Filters: monitoring.Filters{IncludeFailed: boolPtr(true)},
		Include: include,
	})
	if err != nil {
		t.Fatalf("Analytics(IncludeFailed=true): %v", err)
	}
	if allResp.Summary == nil ||
		allResp.Summary.TotalCalls != wantAllCalls ||
		allResp.Summary.SuccessCalls != wantSuccCalls ||
		allResp.Summary.FailureCalls != wantFailCalls ||
		allResp.Summary.TotalTokens != wantAllTokens ||
		allResp.Summary.ZeroTokenCalls != wantZeroTokens {
		t.Fatalf("Summary(IncludeFailed=true) = %+v", allResp.Summary)
	}
	if allResp.Summary.AverageLatencyMS == nil {
		t.Fatalf("Summary(IncludeFailed=true) AverageLatencyMS is nil")
	}
	assertFloatNear(t, "Summary(all).AverageLatencyMS", *allResp.Summary.AverageLatencyMS, wantAllAvgLat)
	assertFloatNear(t, "Summary(all).TotalCost", allResp.Summary.TotalCost, wantAllCost)

	if len(allResp.ModelStats) != 1 ||
		allResp.ModelStats[0].Calls != wantAllCalls ||
		allResp.ModelStats[0].SuccessCalls != wantSuccCalls ||
		allResp.ModelStats[0].FailureCalls != wantFailCalls {
		t.Fatalf("ModelStats(all) = %+v", allResp.ModelStats)
	}
	assertFloatNear(t, "ModelStats(all).Cost", allResp.ModelStats[0].Cost, wantAllCost)

	if len(allResp.AccountStats) != 1 ||
		allResp.AccountStats[0].Calls != wantAllCalls ||
		allResp.AccountStats[0].SuccessCalls != wantSuccCalls ||
		allResp.AccountStats[0].FailureCalls != wantFailCalls {
		t.Fatalf("AccountStats(all) = %+v", allResp.AccountStats)
	}
	assertFloatNear(t, "AccountStats(all).Cost", allResp.AccountStats[0].Cost, wantAllCost)
	if allResp.AccountStats[0].AvgLatencyMS == nil {
		t.Fatalf("AccountStats(all).AvgLatencyMS = nil, want %v", wantAllAvgLat)
	}
	assertFloatNear(t, "AccountStats(all).AvgLatencyMS", *allResp.AccountStats[0].AvgLatencyMS, wantAllAvgLat)
	var apiCalls, apiSucc, apiFail int64
	var apiCost float64
	for _, row := range allResp.APIKeyStats {
		apiCalls += row.Calls
		apiSucc += row.SuccessCalls
		apiFail += row.FailureCalls
		apiCost += row.Cost
	}
	if apiCalls != wantAllCalls || apiSucc != wantSuccCalls || apiFail != wantFailCalls {
		t.Fatalf("APIKeyStats(all) = %+v", allResp.APIKeyStats)
	}
	assertFloatNear(t, "APIKeyStats(all).Cost", apiCost, wantAllCost)

	// B. IncludeFailed = false (success only)
	succResp, err := svc.Analytics(ctx, monitoring.Request{
		FromMS:  fromMS,
		ToMS:    toMS,
		NowMS:   toMS,
		Filters: monitoring.Filters{IncludeFailed: boolPtr(false)},
		Include: include,
	})
	if err != nil {
		t.Fatalf("Analytics(IncludeFailed=false): %v", err)
	}
	if succResp.Summary == nil ||
		succResp.Summary.TotalCalls != wantSuccOnlyCalls ||
		succResp.Summary.SuccessCalls != wantSuccOnlyCalls ||
		succResp.Summary.FailureCalls != 0 ||
		succResp.Summary.TotalTokens != wantSuccOnlyTokens ||
		succResp.Summary.ZeroTokenCalls != wantSuccOnlyZero {
		t.Fatalf("Summary(IncludeFailed=false) = %+v", succResp.Summary)
	}
	if succResp.Summary.AverageLatencyMS == nil {
		t.Fatalf("Summary(succ).AverageLatencyMS = nil, want %v", wantSuccOnlyAvgLat)
	}
	assertFloatNear(t, "Summary(succ).AverageLatencyMS", *succResp.Summary.AverageLatencyMS, wantSuccOnlyAvgLat)
	assertFloatNear(t, "Summary(succ).TotalCost", succResp.Summary.TotalCost, wantSuccOnlyCost)
	assertAnalyticsBreakdownTotals(t, "succ", succResp, wantSuccOnlyCalls, wantSuccOnlyCalls, 0, wantSuccOnlyAvgLat, wantSuccOnlyCost)

	// C. FailedOnly = true
	failResp, err := svc.Analytics(ctx, monitoring.Request{
		FromMS:  fromMS,
		ToMS:    toMS,
		NowMS:   toMS,
		Filters: monitoring.Filters{IncludeFailed: boolPtr(true), FailedOnly: true},
		Include: include,
	})
	if err != nil {
		t.Fatalf("Analytics(FailedOnly=true): %v", err)
	}
	if failResp.Summary == nil ||
		failResp.Summary.TotalCalls != wantFailOnlyCalls ||
		failResp.Summary.SuccessCalls != 0 ||
		failResp.Summary.FailureCalls != wantFailOnlyCalls ||
		failResp.Summary.TotalTokens != wantFailOnlyTokens ||
		failResp.Summary.ZeroTokenCalls != wantFailOnlyZero {
		t.Fatalf("Summary(FailedOnly=true) = %+v", failResp.Summary)
	}
	if failResp.Summary.AverageLatencyMS == nil {
		t.Fatalf("Summary(fail).AverageLatencyMS = nil, want %v", wantFailOnlyAvgLat)
	}
	assertFloatNear(t, "Summary(fail).AverageLatencyMS", *failResp.Summary.AverageLatencyMS, wantFailOnlyAvgLat)
	assertFloatNear(t, "Summary(fail).TotalCost", failResp.Summary.TotalCost, wantFailOnlyCost)
	assertAnalyticsBreakdownTotals(t, "fail", failResp, wantFailOnlyCalls, 0, wantFailOnlyCalls, wantFailOnlyAvgLat, wantFailOnlyCost)
}

func assertAnalyticsBreakdownTotals(
	t *testing.T,
	label string,
	resp monitoring.Response,
	wantCalls, wantSucc, wantFail int64,
	wantAvgLat, wantCost float64,
) {
	t.Helper()
	if len(resp.ModelStats) != 1 ||
		resp.ModelStats[0].Calls != wantCalls ||
		resp.ModelStats[0].SuccessCalls != wantSucc ||
		resp.ModelStats[0].FailureCalls != wantFail {
		t.Fatalf("ModelStats(%s) = %+v", label, resp.ModelStats)
	}
	assertFloatNear(t, fmt.Sprintf("ModelStats(%s).Cost", label), resp.ModelStats[0].Cost, wantCost)

	if len(resp.AccountStats) != 1 ||
		resp.AccountStats[0].Calls != wantCalls ||
		resp.AccountStats[0].SuccessCalls != wantSucc ||
		resp.AccountStats[0].FailureCalls != wantFail {
		t.Fatalf("AccountStats(%s) = %+v", label, resp.AccountStats)
	}
	assertFloatNear(t, fmt.Sprintf("AccountStats(%s).Cost", label), resp.AccountStats[0].Cost, wantCost)
	if resp.AccountStats[0].AvgLatencyMS == nil {
		t.Fatalf("AccountStats(%s).AvgLatencyMS is nil", label)
	}
	assertFloatNear(t, fmt.Sprintf("AccountStats(%s).AvgLatencyMS", label), *resp.AccountStats[0].AvgLatencyMS, wantAvgLat)

	var apiCalls, apiSucc, apiFail int64
	var apiCost float64
	for _, row := range resp.APIKeyStats {
		apiCalls += row.Calls
		apiSucc += row.SuccessCalls
		apiFail += row.FailureCalls
		apiCost += row.Cost
	}
	if apiCalls != wantCalls || apiSucc != wantSucc || apiFail != wantFail {
		t.Fatalf("APIKeyStats(%s) = %+v", label, resp.APIKeyStats)
	}
	assertFloatNear(t, fmt.Sprintf("APIKeyStats(%s).Cost", label), apiCost, wantCost)
}

func assertFloatNear(t *testing.T, label string, got, want float64) {
	t.Helper()
	if math.Abs(got-want) > 1e-9 {
		t.Fatalf("%s = %.12f, want %.12f", label, got, want)
	}
}

func catchUpAllMonitoringRollups(t *testing.T, ctx context.Context, db *store.Store, statsBatchLimit int, nowMS int64) int {
	t.Helper()
	steps, _ := catchUpAllMonitoringRollupsWithRebuildFlag(t, ctx, db, statsBatchLimit, nowMS)
	return steps
}

func catchUpAllMonitoringRollupsWithRebuildFlag(t *testing.T, ctx context.Context, db *store.Store, statsBatchLimit int, nowMS int64) (int, bool) {
	t.Helper()
	for _, fn := range []func(context.Context, int, int64) (store.UsageMonitoringCatchUpResult, error){
		db.CatchUpUsageMonitoringProjection,
		db.CatchUpUsageMonitoringMetadata,
	} {
		for {
			res, err := fn(ctx, 500, nowMS)
			if err != nil {
				t.Fatalf("catch up projection/metadata: %v", err)
			}
			if !res.Pending {
				break
			}
		}
	}
	statsSteps := 0
	rebuilt := false
	for {
		res, err := db.CatchUpUsageMonitoringStats(ctx, statsBatchLimit, nowMS)
		if err != nil {
			t.Fatalf("catch up stats: %v", err)
		}
		statsSteps++
		if res.Rebuilt {
			rebuilt = true
		}
		if !res.Pending {
			break
		}
	}
	state, err := db.UsageMonitoringState(ctx, monitoringrepo.StatsRollupName)
	if err != nil {
		t.Fatalf("read stats rollup state: %v", err)
	}
	if state.Status != "ready" {
		t.Fatalf("stats rollup status = %q, want ready", state.Status)
	}
	return statsSteps, rebuilt
}

func buildOutcomeTestEvent(
	seed string,
	timestampMS int64,
	modelID string,
	apiKeyHash string,
	account string,
	authIndex string,
	authFile string,
	serviceTier string,
	failed bool,
	inputTokens int64,
	outputTokens int64,
	reasoningTokens int64,
	cacheReadTokens int64,
	cacheCreationTokens int64,
	totalTokens int64,
	latencyMS *int64,
) usage.Event {
	sum := sha256.Sum256([]byte(seed))
	return usage.Event{
		EventHash:             hex.EncodeToString(sum[:]),
		TimestampMS:           timestampMS,
		Timestamp:             time.UnixMilli(timestampMS).UTC().Format(time.RFC3339Nano),
		Provider:              "openai",
		ExecutorType:          "openai",
		Model:                 modelID,
		RequestedModel:        modelID,
		ResolvedModel:         modelID,
		Endpoint:              "POST /v1/responses",
		Method:                "POST",
		Path:                  "/v1/responses",
		AuthIndex:             authIndex,
		Source:                authFile,
		SourceHash:            "hash-" + authIndex,
		APIKeyHash:            apiKeyHash,
		AccountSnapshot:       account,
		AuthLabelSnapshot:     "label-" + account,
		AuthFileSnapshot:      authFile,
		AuthProviderSnapshot:  "openai",
		AuthAccountIDSnapshot: "org-acct-1",
		AuthProjectIDSnapshot: "proj-main",
		ServiceTier:           serviceTier,
		RequestServiceTier:    serviceTier,
		ResponseServiceTier:   serviceTier,
		CacheInputMode:        usage.CacheInputModeIncluded,
		InputTokens:           inputTokens,
		OutputTokens:          outputTokens,
		ReasoningTokens:       reasoningTokens,
		CacheReadTokens:       cacheReadTokens,
		CacheCreationTokens:   cacheCreationTokens,
		TotalTokens:           totalTokens,
		LatencyMS:             latencyMS,
		Failed:                failed,
		CreatedAtMS:           timestampMS,
	}
}
