package usage

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestNormalizeRawEffectiveServiceTierSupplementalEdgeCases(t *testing.T) {
	tests := []struct {
		name         string
		raw          string
		wantService  string
		wantRequest  string
		wantResponse string
	}{
		{
			name: "codex original priority without override and without effective_service_tier",
			raw: `{
				"request_id": "req-codex-orig-priority-old",
				"timestamp_ms": 1778010001000,
				"provider": "codex",
				"executor_type": "codex",
				"model": "gpt-6-astra",
				"service_tier": "priority",
				"response_service_tier": "default",
				"input_tokens": 1000,
				"output_tokens": 200
			}`,
			wantService:  "priority",
			wantRequest:  "priority",
			wantResponse: "default",
		},
		{
			name: "codex original priority with matching effective_service_tier",
			raw: `{
				"request_id": "req-codex-orig-priority-new",
				"timestamp_ms": 1778010002000,
				"provider": "codex",
				"executor_type": "codex",
				"model": "gpt-6-astra",
				"service_tier": "priority",
				"effective_service_tier": "priority",
				"response_service_tier": "default",
				"input_tokens": 1000,
				"output_tokens": 200
			}`,
			wantService:  "priority",
			wantRequest:  "priority",
			wantResponse: "default",
		},
		{
			name: "codex whitespace-only effective_service_tier falls back to service_tier",
			raw: `{
				"request_id": "req-codex-ws-effective",
				"timestamp_ms": 1778010003000,
				"provider": "codex",
				"executor_type": "codex",
				"model": "gpt-6-astra",
				"service_tier": "auto",
				"effective_service_tier": "   \t\n ",
				"response_service_tier": "default",
				"input_tokens": 1000,
				"output_tokens": 200
			}`,
			wantService:  "auto",
			wantRequest:  "auto",
			wantResponse: "default",
		},
		{
			name: "codex override downgrades client priority to default",
			raw: `{
				"request_id": "req-codex-downgrade",
				"timestamp_ms": 1778010004000,
				"provider": "codex",
				"executor_type": "codex",
				"model": "gpt-6-astra",
				"service_tier": "priority",
				"effective_service_tier": "default",
				"response_service_tier": "default",
				"input_tokens": 1000,
				"output_tokens": 200
			}`,
			wantService:  "default",
			wantRequest:  "default",
			wantResponse: "default",
		},
		{
			name: "camelCase effectiveServiceTier with whitespace falls back to camelCase serviceTier",
			raw: `{
				"requestId": "req-codex-camel-ws",
				"timestampMs": 1778010005000,
				"provider": "codex",
				"executorType": "codex",
				"model": "gpt-6-astra",
				"serviceTier": "priority",
				"effectiveServiceTier": "   ",
				"responseServiceTier": "default",
				"inputTokens": 1000,
				"outputTokens": 200
			}`,
			wantService:  "priority",
			wantRequest:  "priority",
			wantResponse: "default",
		},
		{
			name: "non-codex claude with effective_service_tier and response_service_tier keeps response tier",
			raw: `{
				"request_id": "req-claude-with-resp",
				"timestamp_ms": 1778010006000,
				"provider": "claude",
				"executor_type": "claude",
				"model": "claude-sonnet-4-6",
				"service_tier": "auto",
				"effective_service_tier": "priority",
				"response_service_tier": "standard",
				"input_tokens": 1000,
				"output_tokens": 200
			}`,
			wantService:  "standard",
			wantRequest:  "priority",
			wantResponse: "standard",
		},
		{
			name: "non-codex openai with effective_service_tier and empty response_service_tier falls back to outbound effective tier",
			raw: `{
				"request_id": "req-openai-no-resp",
				"timestamp_ms": 1778010007000,
				"provider": "openai-compatibility",
				"executor_type": "openai-compatibility",
				"model": "gpt-5.4",
				"service_tier": "auto",
				"effective_service_tier": "priority",
				"input_tokens": 1000,
				"output_tokens": 200
			}`,
			wantService:  "priority",
			wantRequest:  "priority",
			wantResponse: "",
		},
		{
			name: "non-codex claude with effective_service_tier and empty response_service_tier uses outbound effective tier",
			raw: `{
				"request_id": "req-claude-no-resp",
				"timestamp_ms": 1778010008000,
				"provider": "claude",
				"executor_type": "claude",
				"model": "claude-sonnet-4-6",
				"service_tier": "auto",
				"effective_service_tier": "priority",
				"response_service_tier": "",
				"input_tokens": 1000,
				"output_tokens": 200
			}`,
			wantService:  "priority",
			wantRequest:  "priority",
			wantResponse: "",
		},
		{
			name: "codex numeric effective_service_tier is ignored and falls back to service_tier",
			raw: `{
				"request_id": "req-codex-num-effective",
				"timestamp_ms": 1778010010000,
				"provider": "codex",
				"executor_type": "codex",
				"model": "gpt-6-astra",
				"service_tier": "priority",
				"effective_service_tier": 123,
				"response_service_tier": "default",
				"input_tokens": 1000,
				"output_tokens": 200
			}`,
			wantService:  "priority",
			wantRequest:  "priority",
			wantResponse: "default",
		},
		{
			name: "codex object effective_service_tier is ignored and falls back to service_tier",
			raw: `{
				"request_id": "req-codex-obj-effective",
				"timestamp_ms": 1778010011000,
				"provider": "codex",
				"executor_type": "codex",
				"model": "gpt-6-astra",
				"service_tier": "auto",
				"effective_service_tier": {},
				"response_service_tier": "default",
				"input_tokens": 1000,
				"output_tokens": 200
			}`,
			wantService:  "auto",
			wantRequest:  "auto",
			wantResponse: "default",
		},
		{
			name: "codex boolean effective_service_tier is ignored and falls back to service_tier",
			raw: `{
				"request_id": "req-codex-bool-effective",
				"timestamp_ms": 1778010012000,
				"provider": "codex",
				"executor_type": "codex",
				"model": "gpt-6-astra",
				"service_tier": "priority",
				"effective_service_tier": true,
				"response_service_tier": "default",
				"input_tokens": 1000,
				"output_tokens": 200
			}`,
			wantService:  "priority",
			wantRequest:  "priority",
			wantResponse: "default",
		},
		{
			name: "codex array effective_service_tier is ignored and falls back to service_tier",
			raw: `{
				"request_id": "req-codex-arr-effective",
				"timestamp_ms": 1778010013000,
				"provider": "codex",
				"executor_type": "codex",
				"model": "gpt-6-astra",
				"service_tier": "auto",
				"effective_service_tier": [],
				"response_service_tier": "default",
				"input_tokens": 1000,
				"output_tokens": 200
			}`,
			wantService:  "auto",
			wantRequest:  "auto",
			wantResponse: "default",
		},
		{
			name: "empty effective_service_tier does not shadow camelCase effectiveServiceTier",
			raw: `{
				"request_id": "req-codex-empty-snake-camel-effective",
				"timestamp_ms": 1778010014000,
				"provider": "codex",
				"executor_type": "codex",
				"model": "gpt-6-astra",
				"service_tier": "auto",
				"effective_service_tier": "",
				"effectiveServiceTier": "priority",
				"response_service_tier": "default",
				"input_tokens": 1000,
				"output_tokens": 200
			}`,
			wantService:  "priority",
			wantRequest:  "priority",
			wantResponse: "default",
		},
		{
			name: "whitespace effective_service_tier does not shadow camelCase effectiveServiceTier",
			raw: `{
				"request_id": "req-codex-ws-snake-camel-effective",
				"timestamp_ms": 1778010015000,
				"provider": "codex",
				"executor_type": "codex",
				"model": "gpt-6-astra",
				"service_tier": "auto",
				"effective_service_tier": "  \t\n ",
				"effectiveServiceTier": "priority",
				"response_service_tier": "default",
				"input_tokens": 1000,
				"output_tokens": 200
			}`,
			wantService:  "priority",
			wantRequest:  "priority",
			wantResponse: "default",
		},
		{
			name: "empty request_service_tier does not shadow service_tier",
			raw: `{
				"request_id": "req-codex-empty-req-fallback",
				"timestamp_ms": 1778010016000,
				"provider": "codex",
				"executor_type": "codex",
				"model": "gpt-6-astra",
				"request_service_tier": "",
				"service_tier": "priority",
				"response_service_tier": "default",
				"input_tokens": 1000,
				"output_tokens": 200
			}`,
			wantService:  "priority",
			wantRequest:  "priority",
			wantResponse: "default",
		},
		{
			name: "whitespace request_service_tier does not shadow service_tier",
			raw: `{
				"request_id": "req-codex-ws-req-fallback",
				"timestamp_ms": 1778010017000,
				"provider": "codex",
				"executor_type": "codex",
				"model": "gpt-6-astra",
				"request_service_tier": "   ",
				"service_tier": "auto",
				"response_service_tier": "default",
				"input_tokens": 1000,
				"output_tokens": 200
			}`,
			wantService:  "auto",
			wantRequest:  "auto",
			wantResponse: "default",
		},
		{
			name: "empty response_service_tier does not shadow camelCase responseServiceTier",
			raw: `{
				"request_id": "req-claude-empty-snake-camel-resp",
				"timestamp_ms": 1778010018000,
				"provider": "claude",
				"executor_type": "claude",
				"model": "claude-sonnet-4-6",
				"service_tier": "auto",
				"effective_service_tier": "priority",
				"response_service_tier": "   ",
				"responseServiceTier": "standard",
				"input_tokens": 1000,
				"output_tokens": 200
			}`,
			wantService:  "standard",
			wantRequest:  "priority",
			wantResponse: "standard",
		},
		{
			name: "non-string response_service_tier is ignored for non-codex provider",
			raw: `{
				"request_id": "req-claude-nonstring-resp",
				"timestamp_ms": 1778010019000,
				"provider": "claude",
				"executor_type": "claude",
				"model": "claude-sonnet-4-6",
				"service_tier": "auto",
				"effective_service_tier": "priority",
				"response_service_tier": 123,
				"input_tokens": 1000,
				"output_tokens": 200
			}`,
			wantService:  "priority",
			wantRequest:  "priority",
			wantResponse: "",
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			ev, err := NormalizeRaw([]byte(tc.raw))
			if err != nil {
				t.Fatalf("NormalizeRaw: %v", err)
			}
			if ev.ServiceTier != tc.wantService {
				t.Errorf("ServiceTier = %q, want %q", ev.ServiceTier, tc.wantService)
			}
			if ev.RequestServiceTier != tc.wantRequest {
				t.Errorf("RequestServiceTier = %q, want %q", ev.RequestServiceTier, tc.wantRequest)
			}
			if ev.ResponseServiceTier != tc.wantResponse {
				t.Errorf("ResponseServiceTier = %q, want %q", ev.ResponseServiceTier, tc.wantResponse)
			}

			// Re-normalization idempotency from marshaled Event JSON.
			encoded, err := json.Marshal(ev)
			if err != nil {
				t.Fatalf("json.Marshal(ev): %v", err)
			}
			reNormalized, err := NormalizeRaw(encoded)
			if err != nil {
				t.Fatalf("NormalizeRaw(marshaled): %v", err)
			}
			if reNormalized.ServiceTier != ev.ServiceTier ||
				reNormalized.RequestServiceTier != ev.RequestServiceTier ||
				reNormalized.ResponseServiceTier != ev.ResponseServiceTier {
				t.Errorf("re-normalized from Event JSON drifted: got (%q,%q,%q), want (%q,%q,%q)",
					reNormalized.ServiceTier, reNormalized.RequestServiceTier, reNormalized.ResponseServiceTier,
					ev.ServiceTier, ev.RequestServiceTier, ev.ResponseServiceTier)
			}

			// Re-normalization idempotency from RawJSON.
			reNormalizedRaw, err := NormalizeRaw([]byte(ev.RawJSON))
			if err != nil {
				t.Fatalf("NormalizeRaw(ev.RawJSON): %v", err)
			}
			if reNormalizedRaw.ServiceTier != ev.ServiceTier ||
				reNormalizedRaw.RequestServiceTier != ev.RequestServiceTier ||
				reNormalizedRaw.ResponseServiceTier != ev.ResponseServiceTier {
				t.Errorf("re-normalized from RawJSON drifted: got (%q,%q,%q), want (%q,%q,%q)",
					reNormalizedRaw.ServiceTier, reNormalizedRaw.RequestServiceTier, reNormalizedRaw.ResponseServiceTier,
					ev.ServiceTier, ev.RequestServiceTier, ev.ResponseServiceTier)
			}
		})
	}
}

func TestArchiveImportPreservesHistoricalTierEvenWhenRawJSONHasEffectiveServiceTier(t *testing.T) {
	payload := `{
		"_cpamp_archive_schema_version": 1,
		"_cpamp_archive_event_id": 42,
		"event_hash": "archive-tier-preserve-hash",
		"timestamp_ms": 1778010009000,
		"timestamp": "2026-05-06T00:00:09Z",
		"provider": "codex",
		"executor_type": "codex",
		"model": "gpt-6-astra",
		"service_tier": "auto",
		"request_service_tier": "auto",
		"response_service_tier": "default",
		"cache_input_mode": "included_in_input",
		"input_tokens": 1000,
		"output_tokens": 200,
		"reasoning_tokens": 0,
		"cached_tokens": 0,
		"cache_tokens": 0,
		"cache_read_tokens": 0,
		"cache_creation_tokens": 0,
		"normalized_uncached_input_tokens": 1000,
		"normalized_total_input_tokens": 1000,
		"normalized_cache_read_tokens": 0,
		"normalized_cache_creation_tokens": 0,
		"total_tokens": 1200,
		"header_quota_recover_at_ms": 0,
		"failed": 0,
		"fail_status_code": 0,
		"fail_summary": "",
		"fail_body": "",
		"raw_json": "{\"service_tier\":\"auto\",\"effective_service_tier\":\"priority\",\"response_service_tier\":\"default\"}",
		"created_at_ms": 1778010009001
	}`

	res, err := ParseImportPayload([]byte(payload))
	if err != nil {
		t.Fatalf("ParseImportPayload: %v", err)
	}
	if len(res.Events) != 1 {
		t.Fatalf("len(Events) = %d, want 1", len(res.Events))
	}
	ev := res.Events[0]
	if !ev.PreserveArchiveDerivedFields {
		t.Fatal("PreserveArchiveDerivedFields = false, want true")
	}
	if ev.ServiceTier != "auto" || ev.RequestServiceTier != "auto" || ev.ResponseServiceTier != "default" {
		t.Fatalf("archived tiers mutated: (%q,%q,%q), want (auto,auto,default)",
			ev.ServiceTier, ev.RequestServiceTier, ev.ResponseServiceTier)
	}
	if !strings.Contains(ev.RawJSON, `"effective_service_tier":"priority"`) {
		t.Fatalf("raw_json lost original evidence: %s", ev.RawJSON)
	}
}

func TestFirstTrimmedStringIgnoresNonStringAndBlankValues(t *testing.T) {
	tests := []struct {
		name   string
		record map[string]any
		keys   []string
		want   string
	}{
		{
			name:   "nil record returns empty",
			record: nil,
			keys:   []string{"effective_service_tier"},
			want:   "",
		},
		{
			name: "skips nil, empty, whitespace, and non-string values before trimmed string",
			record: map[string]any{
				"k_nil":    nil,
				"k_empty":  "",
				"k_ws":     " \t\n ",
				"k_num":    float64(123),
				"k_obj":    map[string]any{"tier": "priority"},
				"k_bool":   true,
				"k_arr":    []any{"priority"},
				"k_target": "  priority  ",
			},
			keys: []string{"k_missing", "k_nil", "k_empty", "k_ws", "k_num", "k_obj", "k_bool", "k_arr", "k_target"},
			want: "priority",
		},
		{
			name: "returns empty when all candidate values are non-string or blank",
			record: map[string]any{
				"k_num":  123,
				"k_obj":  map[string]any{},
				"k_bool": true,
				"k_arr":  []any{},
				"k_ws":   "   ",
			},
			keys: []string{"k_num", "k_obj", "k_bool", "k_arr", "k_ws"},
			want: "",
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if got := firstTrimmedString(tc.record, tc.keys...); got != tc.want {
				t.Fatalf("firstTrimmedString() = %q, want %q", got, tc.want)
			}
		})
	}
}
