package model

import (
	"fmt"
	"strconv"
	"strings"
	"testing"
	"time"
)

func TestNormalizeCodexInspectionTimeZone(t *testing.T) {
	cases := []struct {
		name     string
		value    string
		fallback string
		want     string
	}{
		{"empty falls back to default", "", "Asia/Shanghai", "Asia/Shanghai"},
		{"empty with empty fallback", "", "", ""},
		{"valid IANA wins", "Asia/Tokyo", "Asia/Shanghai", "Asia/Tokyo"},
		{"invalid falls back", "Mars/Olympus", "Asia/Shanghai", "Asia/Shanghai"},
		{"whitespace is trimmed", "  Europe/Berlin  ", "", "Europe/Berlin"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := NormalizeCodexInspectionTimeZone(c.value, c.fallback); got != c.want {
				t.Fatalf("got %q, want %q", got, c.want)
			}
		})
	}
}

func TestValidateCodexInspectionTimeZone(t *testing.T) {
	cases := []struct {
		name    string
		value   string
		wantErr bool
	}{
		{"empty uses server default", "", false},
		{"valid IANA", "Asia/Shanghai", false},
		{"whitespace is trimmed", "  Europe/Berlin  ", false},
		{"invalid is rejected", "Mars/Olympus", true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			err := ValidateCodexInspectionTimeZone(c.value)
			if c.wantErr && err == nil {
				t.Fatal("expected error")
			}
			if !c.wantErr && err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
		})
	}
}

func TestResolveCodexInspectionLocation(t *testing.T) {
	if loc := ResolveCodexInspectionLocation(""); loc != time.Local {
		t.Fatalf("empty timezone should resolve to time.Local, got %v", loc)
	}
	if loc := ResolveCodexInspectionLocation("not-a-zone"); loc != time.Local {
		t.Fatalf("invalid timezone should resolve to time.Local, got %v", loc)
	}
	loc := ResolveCodexInspectionLocation("Asia/Shanghai")
	if loc == nil || !strings.Contains(loc.String(), "Asia/Shanghai") {
		t.Fatalf("expected Asia/Shanghai location, got %v", loc)
	}
}

func TestCodexInspectionScheduleDueWithTimeZone(t *testing.T) {
	enabled := true
	// 02:30 UTC == 10:30 Asia/Shanghai
	utcNow := time.Date(2026, 5, 22, 2, 30, 0, 0, time.UTC)

	cfg := DefaultCodexInspectionConfig()
	cfg.Enabled = &enabled
	cfg.Schedule.Mode = CodexInspectionScheduleModeTimePoints
	cfg.Schedule.TimePoints = []string{"10:30"}
	cfg.Schedule.TimeZone = "Asia/Shanghai"

	if !CodexInspectionScheduleDue(utcNow, time.Time{}, cfg) {
		t.Fatal("expected schedule to be due at 10:30 Asia/Shanghai")
	}

	// Same UTC moment is 22:30 in Pacific/Auckland; not due.
	cfg.Schedule.TimeZone = "Pacific/Auckland"
	cfg.Schedule.TimePoints = []string{"10:30"}
	if CodexInspectionScheduleDue(utcNow, time.Time{}, cfg) {
		t.Fatal("did not expect schedule to be due in Pacific/Auckland")
	}
}

func TestCodexInspectionTriggerKeyUsesTimeZone(t *testing.T) {
	utcNow := time.Date(2026, 5, 22, 2, 30, 0, 0, time.UTC)
	cfg := DefaultCodexInspectionConfig()
	cfg.Schedule.Mode = CodexInspectionScheduleModeTimePoints
	cfg.Schedule.TimePoints = []string{"10:30"}
	cfg.Schedule.TimeZone = "Asia/Shanghai"

	key := CodexInspectionTriggerKey(utcNow, cfg)
	if key != "2026-05-22 10:30" {
		t.Fatalf("trigger key in Asia/Shanghai = %q, want %q", key, "2026-05-22 10:30")
	}

	cfg.Schedule.TimeZone = "UTC"
	if got := CodexInspectionTriggerKey(utcNow, cfg); got != "2026-05-22 02:30" {
		t.Fatalf("trigger key in UTC = %q, want %q", got, "2026-05-22 02:30")
	}
}

func TestNormalizeCodexInspectionSchedulePreservesTimeZone(t *testing.T) {
	input := ManagerCodexInspectionScheduleConfig{
		Mode:       CodexInspectionScheduleModeTimePoints,
		TimePoints: []string{"09:00"},
		TimeZone:   "Asia/Shanghai",
	}
	out := NormalizeCodexInspectionSchedule(input, ManagerCodexInspectionScheduleConfig{})
	if out.TimeZone != "Asia/Shanghai" {
		t.Fatalf("TimeZone lost during normalize: %q", out.TimeZone)
	}

	bad := ManagerCodexInspectionScheduleConfig{
		Mode:       CodexInspectionScheduleModeTimePoints,
		TimePoints: []string{"09:00"},
		TimeZone:   "Mars/Olympus",
	}
	fallback := ManagerCodexInspectionScheduleConfig{TimeZone: "Europe/Berlin"}
	out = NormalizeCodexInspectionSchedule(bad, fallback)
	if out.TimeZone != "Europe/Berlin" {
		t.Fatalf("invalid TimeZone did not fall back, got %q", out.TimeZone)
	}
}

func TestCodexInspectionTargetTypesSupportLegacyAndCombinedSelection(t *testing.T) {
	fallback := DefaultCodexInspectionConfig()
	legacy := NormalizeCodexInspectionConfig(
		ManagerCodexInspectionConfig{TargetType: CodexInspectionTargetXAI},
		fallback,
	)
	if got := legacy.TargetProviders(); len(got) != 1 || got[0] != CodexInspectionTargetXAI || legacy.TargetType != CodexInspectionTargetXAI {
		t.Fatalf("legacy target type normalized to %#v / %q", got, legacy.TargetType)
	}

	combined := NormalizeCodexInspectionConfig(
		ManagerCodexInspectionConfig{TargetTypes: []string{" XAI ", "codex", "xai"}},
		fallback,
	)
	if got := combined.TargetProviders(); len(got) != 2 || got[0] != CodexInspectionTargetCodex || got[1] != CodexInspectionTargetXAI {
		t.Fatalf("combined target types = %#v", got)
	}
	if combined.TargetType != CodexInspectionTargetCodex || !combined.HasTargetProvider(CodexInspectionTargetXAI) {
		t.Fatalf("combined provider compatibility fields = %#v", combined)
	}
}

func TestValidateCodexInspectionTargetTypes(t *testing.T) {
	if err := ValidateCodexInspectionConfig(ManagerCodexInspectionConfig{TargetTypes: []string{}}); err == nil {
		t.Fatal("expected empty target types to be rejected")
	}
	if err := ValidateCodexInspectionConfig(ManagerCodexInspectionConfig{TargetTypes: []string{"codex", "anthropic"}}); err == nil {
		t.Fatal("expected unsupported target type to be rejected")
	}
}

func TestCodexInspectionXAIInferenceDefaultsAndOverrides(t *testing.T) {
	fallback := DefaultCodexInspectionConfig()
	defaults := NormalizeCodexInspectionConfig(ManagerCodexInspectionConfig{}, fallback)
	if defaults.XAIInferenceEnabled {
		t.Fatal("xAI inference should be disabled by default")
	}
	if defaults.XAIInferenceUserAgent != DefaultXAIInferenceUserAgent || defaults.XAIInferenceModel != DefaultXAIInspectionModel || defaults.XAIInferencePrompt != DefaultXAIInspectionPrompt {
		t.Fatalf("xAI inference defaults = %q / %q / %q", defaults.XAIInferenceUserAgent, defaults.XAIInferenceModel, defaults.XAIInferencePrompt)
	}

	custom := NormalizeCodexInspectionConfig(ManagerCodexInspectionConfig{
		XAIInferenceEnabled:   true,
		XAIInferenceUserAgent: " xai-custom-agent ",
		XAIInferenceModel:     " grok-custom ",
		XAIInferencePrompt:    " Reply briefly. ",
	}, fallback)
	if !custom.XAIInferenceEnabled {
		t.Fatal("xAI inference override was not enabled")
	}
	if custom.XAIInferenceUserAgent != "xai-custom-agent" || custom.XAIInferenceModel != "grok-custom" || custom.XAIInferencePrompt != "Reply briefly." {
		t.Fatalf("xAI inference overrides = %q / %q / %q", custom.XAIInferenceUserAgent, custom.XAIInferenceModel, custom.XAIInferencePrompt)
	}
}

func TestXAIGrokClientVersionConstantsMeetCompatibilityFloor(t *testing.T) {
	if DefaultXAIGrokClientVersion != "1.0.46" {
		t.Fatalf("DefaultXAIGrokClientVersion = %q, want %q", DefaultXAIGrokClientVersion, "1.0.46")
	}
	parts := strings.Split(DefaultXAIGrokClientVersion, ".")
	if len(parts) != 3 {
		t.Fatalf("DefaultXAIGrokClientVersion = %q, want major.minor.patch", DefaultXAIGrokClientVersion)
	}
	var semver [3]int
	for i, part := range parts {
		value, err := strconv.Atoi(part)
		if err != nil {
			t.Fatalf("parse semver component %q: %v", part, err)
		}
		semver[i] = value
	}
	floor := [3]int{1, 0, 13}
	meetsFloor := semver[0] > floor[0] ||
		(semver[0] == floor[0] && semver[1] > floor[1]) ||
		(semver[0] == floor[0] && semver[1] == floor[1] && semver[2] >= floor[2])
	if !meetsFloor {
		t.Fatalf("DefaultXAIGrokClientVersion %q is below compatibility floor 1.0.13", DefaultXAIGrokClientVersion)
	}

	wantGrokUA := "grok-pager/" + DefaultXAIGrokClientVersion + " grok-shell/" + DefaultXAIGrokClientVersion + " (macos; aarch64)"
	if DefaultXAIGrokUserAgent != wantGrokUA {
		t.Fatalf("DefaultXAIGrokUserAgent = %q, want %q", DefaultXAIGrokUserAgent, wantGrokUA)
	}
	wantInferenceUA := "xai-grok-workspace/" + DefaultXAIGrokClientVersion
	if DefaultXAIInferenceUserAgent != wantInferenceUA {
		t.Fatalf("DefaultXAIInferenceUserAgent = %q, want %q", DefaultXAIInferenceUserAgent, wantInferenceUA)
	}
}

func TestNormalizeXAIInferenceUserAgentUpgradesLegacyDefaultsAndPreservesCustom(t *testing.T) {
	legacyCases := []string{
		"xai-grok-workspace/0.2.101",
		"  xai-grok-workspace/0.2.101  ",
		"xai-grok-workspace/1.0.44",
		"\txai-grok-workspace/1.0.44\n",
	}
	for _, value := range legacyCases {
		if !IsLegacyDefaultXAIInferenceUserAgent(value) {
			t.Fatalf("IsLegacyDefaultXAIInferenceUserAgent(%q) = false, want true", value)
		}
	}

	nonLegacyCases := []string{
		"",
		"   ",
		DefaultXAIInferenceUserAgent,
		"my-custom-agent/1.0",
		"xai-grok-workspace/0.2.101-custom",
		"xai-grok-workspace/0.2.93",
		"XAI-GROK-WORKSPACE/0.2.101",
	}
	for _, value := range nonLegacyCases {
		if IsLegacyDefaultXAIInferenceUserAgent(value) {
			t.Fatalf("IsLegacyDefaultXAIInferenceUserAgent(%q) = true, want false", value)
		}
	}

	normalizeCases := []struct {
		name     string
		value    string
		fallback string
		want     string
	}{
		{"empty value and empty fallback", "", "", DefaultXAIInferenceUserAgent},
		{"empty value upgrades legacy 0.2.101 fallback", "   ", "xai-grok-workspace/0.2.101", DefaultXAIInferenceUserAgent},
		{"empty value upgrades legacy 1.0.44 fallback", "", "  xai-grok-workspace/1.0.44  ", DefaultXAIInferenceUserAgent},
		{"empty value preserves custom fallback", "", " my-custom-agent/1.0 ", "my-custom-agent/1.0"},
		{"legacy 0.2.101 upgrades to current default", "xai-grok-workspace/0.2.101", "my-custom-agent/1.0", DefaultXAIInferenceUserAgent},
		{"padded legacy 0.2.101 upgrades to current default", "  xai-grok-workspace/0.2.101  ", "", DefaultXAIInferenceUserAgent},
		{"legacy 1.0.44 upgrades to current default", "xai-grok-workspace/1.0.44", "my-custom-agent/1.0", DefaultXAIInferenceUserAgent},
		{"padded legacy 1.0.44 upgrades to current default", "  xai-grok-workspace/1.0.44  ", "", DefaultXAIInferenceUserAgent},
		{"current default stays current default", DefaultXAIInferenceUserAgent, "", DefaultXAIInferenceUserAgent},
		{"custom user agent preserved verbatim", "  my-custom-agent/1.0  ", DefaultXAIInferenceUserAgent, "my-custom-agent/1.0"},
		{"custom suffix on legacy version preserved", "xai-grok-workspace/0.2.101-custom", DefaultXAIInferenceUserAgent, "xai-grok-workspace/0.2.101-custom"},
		{"older non-allowlisted version preserved", "xai-grok-workspace/0.2.93", DefaultXAIInferenceUserAgent, "xai-grok-workspace/0.2.93"},
	}
	for _, tc := range normalizeCases {
		t.Run(tc.name, func(t *testing.T) {
			got := NormalizeXAIInferenceUserAgent(tc.value, tc.fallback)
			if got != tc.want {
				t.Fatalf("NormalizeXAIInferenceUserAgent(%q, %q) = %q, want %q", tc.value, tc.fallback, got, tc.want)
			}
			if again := NormalizeXAIInferenceUserAgent(got, tc.fallback); again != got {
				t.Fatalf("NormalizeXAIInferenceUserAgent not idempotent: first=%q second=%q", got, again)
			}
		})
	}

	fallback := DefaultCodexInspectionConfig()
	for _, tc := range []struct {
		name  string
		input string
		want  string
	}{
		{"legacy 0.2.101", "xai-grok-workspace/0.2.101", DefaultXAIInferenceUserAgent},
		{"legacy 0.2.101 with whitespace", "  xai-grok-workspace/0.2.101  ", DefaultXAIInferenceUserAgent},
		{"legacy 1.0.44", "xai-grok-workspace/1.0.44", DefaultXAIInferenceUserAgent},
		{"legacy 1.0.44 with whitespace", "  xai-grok-workspace/1.0.44  ", DefaultXAIInferenceUserAgent},
		{"custom ua", "my-custom-agent/1.0", "my-custom-agent/1.0"},
		{"custom legacy suffix", "xai-grok-workspace/0.2.101-custom", "xai-grok-workspace/0.2.101-custom"},
		{"custom older workspace ua", "xai-grok-workspace/0.2.93", "xai-grok-workspace/0.2.93"},
	} {
		t.Run("config_"+tc.name, func(t *testing.T) {
			normalized := NormalizeCodexInspectionConfig(ManagerCodexInspectionConfig{
				XAIInferenceUserAgent: tc.input,
			}, fallback)
			if normalized.XAIInferenceUserAgent != tc.want {
				t.Fatalf("NormalizeCodexInspectionConfig(%q) = %q, want %q", tc.input, normalized.XAIInferenceUserAgent, tc.want)
			}
			normalizedAgain := NormalizeCodexInspectionConfig(normalized, fallback)
			if normalizedAgain.XAIInferenceUserAgent != tc.want {
				t.Fatalf("NormalizeCodexInspectionConfig not idempotent: %q != %q", normalizedAgain.XAIInferenceUserAgent, tc.want)
			}

			rawJSON := fmt.Sprintf(`{"targetTypes":["xai"],"xaiInferenceUserAgent":%q}`, tc.input)
			unmarshaled := UnmarshalCodexInspectionSettings(rawJSON)
			if unmarshaled.XAIInferenceUserAgent != tc.want {
				t.Fatalf("UnmarshalCodexInspectionSettings(%q) = %q, want %q", tc.input, unmarshaled.XAIInferenceUserAgent, tc.want)
			}
			roundTripped := UnmarshalCodexInspectionSettings(MarshalCodexInspectionSettings(unmarshaled))
			if roundTripped.XAIInferenceUserAgent != tc.want {
				t.Fatalf("UnmarshalCodexInspectionSettings round-trip = %q, want %q", roundTripped.XAIInferenceUserAgent, tc.want)
			}
		})
	}

	legacyFallback := DefaultCodexInspectionConfig()
	legacyFallback.XAIInferenceUserAgent = "xai-grok-workspace/0.2.101"
	upgradedFromFallback := NormalizeCodexInspectionConfig(ManagerCodexInspectionConfig{}, legacyFallback)
	if upgradedFromFallback.XAIInferenceUserAgent != DefaultXAIInferenceUserAgent {
		t.Fatalf("legacy fallback not upgraded: got %q, want %q", upgradedFromFallback.XAIInferenceUserAgent, DefaultXAIInferenceUserAgent)
	}
}
