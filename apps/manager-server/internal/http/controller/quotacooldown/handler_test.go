package quotacooldown

import (
	"encoding/json"
	"testing"

	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/model"
)

func TestConditionalRecoveryRequiresCompleteGeneration(t *testing.T) {
	for _, body := range []string{
		`{"mode":"conditional"}`,
		`{"mode":null}`,
		`{"expectedAccountId":null}`,
		`{"expectedCooldownId":42}`,
		`{"expectedUpdatedAtMs":123}`,
		`{"expectedCooldownId":null,"expectedUpdatedAtMs":null}`,
		`{"mode":"conditional","expectedCooldownId":0,"expectedUpdatedAtMs":123}`,
		`{"mode":"conditional","expectedCooldownId":"42","expectedUpdatedAtMs":123}`,
		`{"mode":"typo","expectedCooldownId":42,"expectedUpdatedAtMs":123}`,
	} {
		var req recoverRequest
		if err := json.Unmarshal([]byte(body), &req); err != nil {
			t.Fatal(err)
		}
		if expected, valid := req.expectation(); valid || expected != nil {
			t.Fatalf("accepted incomplete conditional request: %s", body)
		}
	}
}

func TestCooldownListUsesOnlyValidatedCodexIdentityEvidence(t *testing.T) {
	item := model.QuotaCooldown{
		Provider: "codex", AccountSnapshot: "MEMBER@example.com",
		EvidenceJSON: `{"workspace":"workspace-1","member":"member@example.com","other":"private evidence"}`,
	}
	mapped := mapCooldown(item)
	if mapped.IdentityConflict || mapped.AccountID != "workspace-1" || mapped.AccountSnapshot != "member@example.com" || mapped.Evidence != nil {
		t.Fatalf("mapped cooldown = %#v", mapped)
	}
	item.AccountSnapshot = "other@example.com"
	item.PreDisabledState = true
	mapped = mapCooldown(item)
	if !mapped.IdentityConflict || mapped.AccountID != "" || !mapped.EarlyRecoveryBlocked {
		t.Fatalf("conflicting cooldown = %#v", mapped)
	}
}

func TestParseCooldownEvidenceDropsMismatchedRecoverySource(t *testing.T) {
	evidence := parseCooldownEvidence(
		`{"provider":"xai","code":"subscription:free-usage-exhausted","recover_at_ms":1900000000000,"recover_at_estimated":false}`,
		2_000_000_000_000,
	)
	if evidence == nil {
		t.Fatal("valid xAI evidence was rejected")
	}
	if evidence.RecoverAtMS != 0 || evidence.RecoverAtEstimated {
		t.Fatalf("mismatched recovery source was exposed: %#v", evidence)
	}
}

func TestParseCooldownEvidenceRejectsOtherProviderCodes(t *testing.T) {
	evidence := parseCooldownEvidence(
		`{"provider":"xai","code":"rate-limited","model":"sk-sensitive-token"}`,
		2_000_000_000_000,
	)
	if evidence != nil {
		t.Fatalf("unrelated provider evidence was exposed: %#v", evidence)
	}
}
