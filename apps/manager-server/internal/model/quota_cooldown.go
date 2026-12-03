package model

const (
	QuotaCooldownOwnerUsage429     = "cpamp_usage_429"
	QuotaCooldownOwnerXAIFreeUsage = "cpamp_xai_free_usage"

	QuotaCooldownStatusActive    = "active"
	QuotaCooldownStatusRecovered = "recovered"
	QuotaCooldownStatusSkipped   = "skipped"
)

type QuotaCooldown struct {
	ID               int64
	AuthFileName     string
	AuthIndex        string
	AccountSnapshot  string
	Provider         string
	ReasonCode       string
	WindowKind       string
	EvidenceJSON     string
	RecoverAtMS      int64
	Owner            string
	EventHash        string
	PreDisabledState bool
	Status           string
	DisabledAtMS     int64
	RecoveredAtMS    int64
	LastError        string
	CreatedAtMS      int64
	UpdatedAtMS      int64
}

// QuotaCooldownRecoveryExpectation ties early recovery to a specific observed
// record and to strong identity evidence from the caller's live credential.
type QuotaCooldownRecoveryExpectation struct {
	ID              int64
	UpdatedAtMS     int64
	AccountID       string
	AccountSnapshot string
}

type QuotaCooldownUpsert struct {
	AuthFileName        string
	AuthIndex           string
	AccountSnapshot     string
	Provider            string
	ReasonCode          string
	WindowKind          string
	EvidenceJSON        string
	RecoverAtMS         int64
	Owner               string
	EventHash           string
	PreDisabledState    bool
	ObservedEnabledAtMS int64
	DisabledAtMS        int64
}
