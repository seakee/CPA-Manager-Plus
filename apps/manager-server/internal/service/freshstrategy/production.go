package freshstrategy

import (
	"bytes"
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io/fs"
	"runtime"
	"slices"
	"strings"

	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/domain/bootstrap"
	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/model"
	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/service/cpa"
)

// No installation path, environment variable or HTTP input selects this record.
// Original AQ manifests remain evidence, never an alternative authority.
//
//go:embed qualification
var productionEvidence embed.FS

// These are the consumer implementation bytes, separate from the original
// evidence runner HEADs. A semantic source change invalidates an old acceptance
// without requiring a self-referential commit SHA inside that same commit.
//
// The adoption classification is pinned through
// `cpa.SafeReadImplementationSHA256`, which embeds `cpa/adoption_ref.go`: that
// file decides the reference every item is gated under and the references each
// discovered root contributes, so a change to it must invalidate an acceptance
// exactly as a change to one of the files below does.
//
//go:embed production.go service.go adoption.go legacy_transition.go adoption_resource.go
var consumerImplementation embed.FS

var errProductionQualification = errors.New("production qualification unavailable")

type consumerKey struct {
	Strategy bootstrap.CPAStrategy
	Class    bootstrap.AdoptSourceClass
}

type qualifiedConsumer struct {
	Qualification     bootstrap.CPAQualification
	ArtifactID        model.RuntimeArtifactID
	AdoptionResources []bootstrap.AdoptionResourceDecision
}

var requiredQualificationPlatforms = []string{"linux/amd64", "linux/arm64"}

type productionRecord struct {
	SchemaVersion        int                                 `json:"schemaVersion"`
	ManagementGeneration string                              `json:"managementGeneration"`
	ImplementationSHA256 string                              `json:"implementationSha256"`
	Platforms            map[string]platformQualificationSet `json:"platforms"`
}

type platformQualificationSet struct {
	ArchiveSHA256 string                  `json:"archiveSha256"`
	BinarySHA256  string                  `json:"binarySha256"`
	ArtifactID    model.RuntimeArtifactID `json:"artifactId"`
	Consumers     []consumerRecord        `json:"consumers"`
}

type consumerRecord struct {
	Strategy         bootstrap.CPAStrategy      `json:"strategy"`
	SourceClass      bootstrap.AdoptSourceClass `json:"sourceClass"`
	Status           string                     `json:"status"`
	Evidence         []profileEvidence          `json:"evidence"`
	AcceptanceSHA256 string                     `json:"acceptanceSha256"`
	Limitations      []string                   `json:"limitations"`
	InvalidatedBy    []string                   `json:"invalidatedBy"`
	AdoptionEvidence *adoptionResourceEvidence  `json:"adoptionEvidence,omitempty"`
	LegacyTransition *legacyTransitionEvidence  `json:"legacyTransition,omitempty"`
	Applicability    *consumerApplicability     `json:"applicability,omitempty"`
}

// consumerApplicability is the closed, runtime-enforceable scope of an accepted
// consumer. An accepted record may claim only exactly the scope this build
// enforces. Evidence restrictions the running code cannot check (target host
// class, TLS/CA specifics, platform, topology, mediation) cannot be represented
// here, so the consumer must remain pending instead of being accepted with
// text-only limitations.
type consumerApplicability struct {
	Target               string `json:"target"`
	SourceTransport      string `json:"sourceTransport"`
	DestinationTransport string `json:"destinationTransport"`
	Config               string `json:"config"`
	Mode                 string `json:"mode"`
}

const (
	applicabilityTargetExactV8Artifact           = "exact_cpa_v8_artifact"
	applicabilityTargetBoundedV8Read             = "bounded_v8_management_surface"
	applicabilityTargetManagerOwnedV8Destination = "manager_owned_exact_v8_destination"

	applicabilitySourceNone       = "none"
	applicabilitySourceV8Read     = "bounded_v8_direct_safe_read"
	applicabilitySourceLegacyRead = "pinned_legacy_cpa_v8_1_12_direct_safe_read"

	applicabilityDestinationExternal  = "external_connection"
	applicabilityDestinationRuntimeV1 = "manager_runtime_private_v1"

	applicabilityConfigV8         = "cpa_v8"
	applicabilityConfigLegacyToV8 = "cpa_v8_1_12_source_to_cpa_v8_destination"

	applicabilityModeNewManaged   = "fresh_new_managed"
	applicabilityModeExternal     = "fresh_connect_external"
	applicabilityModeAdoptNetwork = "fresh_adopt_network_existing"
	applicabilityModeAdoptLegacy  = "fresh_adopt_legacy_managed"
)

// The following limitation keys are the only accepted limitations: each maps to
// a fact this build actually enforces. Free-text or unenforced review prose is
// not an authority and makes the consumer unqualified.
const (
	limitationManagementGenerationV8 = "management_generation_v8"
	limitationExactArtifactIdentity  = "exact_cpa_v8_artifact_identity"
	limitationReadOnlyBoundedRead    = "read_only_bounded_safe_read"
	limitationDirectTransport        = "direct_transport_no_proxy_no_redirect"
	limitationClientAPIKeysOnly      = "client_api_keys_only"
	limitationLegacyProfile          = "legacy_source_profile_cpa_v8_1_12"
	limitationSourcePreserved        = "source_preserved"
	limitationGatewayPending         = "gateway_pending"
)

func requiredConsumerApplicability(key consumerKey) (consumerApplicability, bool) {
	switch key {
	case consumerKey{bootstrap.NewManaged, bootstrap.AdoptSourceNone}:
		return consumerApplicability{
			Target: applicabilityTargetExactV8Artifact, SourceTransport: applicabilitySourceNone,
			DestinationTransport: applicabilityDestinationRuntimeV1, Config: applicabilityConfigV8,
			Mode: applicabilityModeNewManaged,
		}, true
	case consumerKey{bootstrap.ConnectExternal, bootstrap.AdoptSourceNone}:
		return consumerApplicability{
			Target: applicabilityTargetBoundedV8Read, SourceTransport: applicabilitySourceV8Read,
			DestinationTransport: applicabilityDestinationExternal, Config: applicabilityConfigV8,
			Mode: applicabilityModeExternal,
		}, true
	case consumerKey{bootstrap.AdoptExisting, bootstrap.AdoptNetworkExisting}:
		return consumerApplicability{
			Target: applicabilityTargetManagerOwnedV8Destination, SourceTransport: applicabilitySourceV8Read,
			DestinationTransport: applicabilityDestinationRuntimeV1, Config: applicabilityConfigV8,
			Mode: applicabilityModeAdoptNetwork,
		}, true
	case consumerKey{bootstrap.AdoptExisting, bootstrap.AdoptLegacyManaged}:
		return consumerApplicability{
			Target: applicabilityTargetManagerOwnedV8Destination, SourceTransport: applicabilitySourceLegacyRead,
			DestinationTransport: applicabilityDestinationRuntimeV1, Config: applicabilityConfigLegacyToV8,
			Mode: applicabilityModeAdoptLegacy,
		}, true
	}
	return consumerApplicability{}, false
}

func requiredConsumerLimitations(key consumerKey) []string {
	switch key {
	case consumerKey{bootstrap.NewManaged, bootstrap.AdoptSourceNone}:
		return []string{limitationManagementGenerationV8, limitationExactArtifactIdentity, limitationGatewayPending}
	case consumerKey{bootstrap.ConnectExternal, bootstrap.AdoptSourceNone}:
		return []string{limitationManagementGenerationV8, limitationReadOnlyBoundedRead, limitationDirectTransport, limitationGatewayPending}
	case consumerKey{bootstrap.AdoptExisting, bootstrap.AdoptNetworkExisting}:
		// A network adoption migrates more than the client keys: the executor
		// copies credentials, gateway configuration and the provider sections
		// that carry provider keys. The bound on what migrates is the evidence
		// chain, kind by kind, not a client-keys-only list.
		return []string{limitationManagementGenerationV8, limitationReadOnlyBoundedRead, limitationDirectTransport, limitationSourcePreserved, limitationGatewayPending}
	case consumerKey{bootstrap.AdoptExisting, bootstrap.AdoptLegacyManaged}:
		return []string{limitationManagementGenerationV8, limitationReadOnlyBoundedRead, limitationDirectTransport, limitationClientAPIKeysOnly, limitationLegacyProfile, limitationSourcePreserved, limitationGatewayPending}
	}
	return nil
}

// sameLimitationSet requires exactly the code-enforced limitations: a missing,
// extra, duplicate or free-text limitation cannot be enforced at runtime.
func sameLimitationSet(actual, expected []string) bool {
	if len(actual) != len(expected) {
		return false
	}
	seen := make(map[string]bool, len(actual))
	for _, limitation := range actual {
		if seen[limitation] {
			return false
		}
		seen[limitation] = true
	}
	for _, limitation := range expected {
		if !seen[limitation] {
			return false
		}
	}
	return true
}

// adoptionResourceEvidence binds one class-specific client-key resource chain:
// an immutable manifest, a per-run report, the exact implementation head and the
// three distinct caseRefs for source read, destination replay and destination
// verification. It is independent of the retained r4 background profile and of
// the legacy staging transition.
type adoptionResourceEvidence struct {
	Profile            string `json:"profile"`
	ManifestSHA256     string `json:"manifestSha256"`
	ReportSHA256       string `json:"reportSha256"`
	ImplementationHead string `json:"implementationHead"`
	ReadCaseRef        string `json:"readCaseRef"`
	ReplayCaseRef      string `json:"replayCaseRef"`
	VerifyCaseRef      string `json:"verifyCaseRef"`
}

type profileEvidence struct {
	Profile            string   `json:"profile"`
	ManifestSHA256     string   `json:"manifestSha256"`
	ReportSHA256       string   `json:"reportSha256"`
	ImplementationHead string   `json:"implementationHead"`
	CaseRefs           []string `json:"caseRefs"`
}

// NewProduction replaces injectable qualification with the single compiled
// consumer record. New remains the explicit server-side injection seam for
// synthetic tests; production wiring must use this constructor.
func NewProduction(options Options) *Service {
	options.Qualification = bootstrap.CPAQualification{}
	options.QualifiedArtifactID = ""
	options.AdoptionResources = nil
	consumers, err := loadProductionQualification(productionEvidence)
	if err != nil {
		consumers = nil // Invalid or unavailable evidence grants nothing.
	}
	return &Service{options: options, production: true, consumers: consumers}
}

func currentQualificationPlatform() string {
	return "linux/" + runtime.GOARCH
}

func loadProductionQualification(files fs.FS) (map[consumerKey]qualifiedConsumer, error) {
	return loadProductionQualificationForPlatform(files, currentQualificationPlatform())
}

func loadProductionQualificationForPlatform(files fs.FS, targetPlatform string) (map[consumerKey]qualifiedConsumer, error) {
	if !slices.Contains(requiredQualificationPlatforms, targetPlatform) {
		return nil, errProductionQualification
	}
	data, err := fs.ReadFile(files, "qualification/consumer.json")
	if err != nil {
		return nil, errProductionQualification
	}
	var record productionRecord
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&record) != nil {
		return nil, errProductionQualification
	}
	// This one checked-in record has canonical JSON bytes. Round-trip equality
	// also rejects duplicate, missing, case-folded and trailing JSON fields.
	canonical, err := json.MarshalIndent(record, "", "  ")
	if err != nil || !bytes.Equal(data, append(canonical, '\n')) || record.SchemaVersion != 2 ||
		record.ManagementGeneration != bootstrap.CPAManagementGenerationV8 ||
		len(record.Platforms) != len(requiredQualificationPlatforms) {
		return nil, errProductionQualification
	}
	// Validate every required platform completely before returning the target
	// platform's consumers so corruption or drift on either architecture fails
	// closed everywhere.
	byPlatform := make(map[string]map[consumerKey]qualifiedConsumer, len(requiredQualificationPlatforms))
	for _, platform := range requiredQualificationPlatforms {
		set, ok := record.Platforms[platform]
		if !ok {
			return nil, errProductionQualification
		}
		consumers, err := validatePlatformQualificationSet(files, record, platform, set)
		if err != nil {
			return nil, errProductionQualification
		}
		byPlatform[platform] = consumers
	}
	selected, ok := byPlatform[targetPlatform]
	if !ok {
		return nil, errProductionQualification
	}
	return selected, nil
}

func validatePlatformQualificationSet(files fs.FS, record productionRecord, platform string, set platformQualificationSet) (map[consumerKey]qualifiedConsumer, error) {
	_, wantArchive, wantBinary, ok := cpa.AcceptedLegacyManagedProfile(platform)
	if !ok || !hexDigest(set.ArchiveSHA256, 64) || !hexDigest(set.BinarySHA256, 64) ||
		set.ArchiveSHA256 != wantArchive || set.BinarySHA256 != wantBinary ||
		string(set.ArtifactID) != "sha256:"+set.BinarySHA256 || len(set.Consumers) != 4 {
		return nil, errProductionQualification
	}
	consumers := make(map[consumerKey]qualifiedConsumer, len(set.Consumers))
	for _, consumer := range set.Consumers {
		key := consumerKey{consumer.Strategy, consumer.SourceClass}
		profiles := requiredConsumerProfiles(key)
		if len(profiles) == 0 || len(consumer.Evidence) != len(profiles) || consumer.Limitations == nil ||
			!slices.Equal(consumer.InvalidatedBy, []string{"artifact", "manifest", "report", "implementation", "profile", "config", "mode"}) {
			return nil, errProductionQualification
		}
		if _, duplicate := consumers[key]; duplicate {
			return nil, errProductionQualification
		}
		for i, evidence := range consumer.Evidence {
			if evidence.Profile != profiles[i] || !hexDigest(evidence.ManifestSHA256, 64) ||
				!hexDigest(evidence.ReportSHA256, 64) || !hexDigest(evidence.ImplementationHead, 40) || evidence.CaseRefs == nil {
				return nil, errProductionQualification
			}
		}
		qualified := qualifiedConsumer{Qualification: bootstrap.CPAQualification{ManagementGeneration: record.ManagementGeneration}}
		if consumer.AdoptionEvidence != nil && key.Strategy != bootstrap.AdoptExisting {
			return nil, errProductionQualification
		}
		// Only the legacy consumer may carry a legacy transition binding, and
		// it is meaningful only once that consumer is accepted.
		if consumer.LegacyTransition != nil && key.Class != bootstrap.AdoptLegacyManaged {
			return nil, errProductionQualification
		}
		switch consumer.Status {
		case "pending":
			if consumer.AcceptanceSHA256 != "" || consumer.LegacyTransition != nil || consumer.AdoptionEvidence != nil ||
				consumer.Applicability != nil || len(consumer.Limitations) != 0 {
				return nil, errProductionQualification
			}
		case "accepted":
			// Acceptance is explicit and separate from an AQ PASS. The pinned
			// original independent review must be included in this build.
			if _, err := pinnedEvidence(files, consumer.AcceptanceSHA256, ".md"); err != nil ||
				record.ImplementationSHA256 != consumerImplementationSHA256() {
				return nil, errProductionQualification
			}
			// Acceptance is only valid for exactly the runtime-enforced scope.
			// A scope the running build cannot check, or any limitation outside
			// the enforced set, must keep the consumer pending.
			applicability, enforced := requiredConsumerApplicability(key)
			if !enforced || consumer.Applicability == nil || *consumer.Applicability != applicability ||
				!sameLimitationSet(consumer.Limitations, requiredConsumerLimitations(key)) {
				return nil, errProductionQualification
			}
			for _, evidence := range consumer.Evidence {
				if err := verifyProfileEvidence(files, platform, set, evidence); err != nil {
					return nil, errProductionQualification
				}
			}
			qualified.Qualification.ArtifactQualified = key.Strategy == bootstrap.NewManaged
			qualified.Qualification.RequiredProfileQualified = key.Strategy != bootstrap.NewManaged
			if key.Class == bootstrap.AdoptLegacyManaged {
				// Transition authority is independent of the source/profile
				// evidence and must be validated explicitly.
				if err := verifyLegacyTransition(files, platform, set, consumer); err != nil {
					return nil, errProductionQualification
				}
				qualified.Qualification.StagingV8TransitionQualified = true
			}
			if qualified.Qualification.ArtifactQualified {
				qualified.ArtifactID = set.ArtifactID
			}
			if consumer.AdoptionEvidence != nil {
				// Resource replay authority is independent of the source
				// profile, the retained r4 background report and the legacy
				// transition. Only its own class-specific chain may grant it.
				authorized, err := verifyAdoptionResourceEvidence(files, platform, set, consumer, key.Class)
				if err != nil {
					return nil, errProductionQualification
				}
				qualified.ArtifactID = set.ArtifactID
				// One decision per authorized reference: the kinds the real-CPA run
				// actually exercised, capped by the rules. A kind the source class
				// cannot carry is not authorized, so it is not migrated either.
				qualified.AdoptionResources = make([]bootstrap.AdoptionResourceDecision, 0, len(authorized))
				for _, ref := range authorized {
					kind, scope := adoptionResourceKindScope(ref)
					qualified.AdoptionResources = append(qualified.AdoptionResources, bootstrap.AdoptionResourceDecision{
						ResourceRef: ref, Kind: kind, Scope: scope,
						ReadEvidenceRef:   bootstrap.CapabilityEvidenceRef("preflight:" + string(ref) + "-read"),
						ReplayEvidenceRef: bootstrap.CapabilityEvidenceRef("preflight:" + string(ref) + "-replay"),
						VerifyEvidenceRef: bootstrap.CapabilityEvidenceRef("preflight:" + string(ref) + "-verify"),
						Qualification:     bootstrap.CapabilityQualified, Disposition: bootstrap.Migrate,
					})
				}
			}
		default:
			return nil, errProductionQualification
		}
		consumers[key] = qualified
	}
	return consumers, nil
}

type qualificationPlatformSpec struct {
	candidateID         string
	osName              string
	goArch              string
	assetName           string
	aqModeProfilePrefix string
}

func expectedPlatformSpec(platform string) (qualificationPlatformSpec, bool) {
	switch platform {
	case "linux/amd64":
		return qualificationPlatformSpec{
			candidateID:         "CPA8-8.1.12-linux-amd64-plugin",
			osName:              "linux",
			goArch:              "amd64",
			assetName:           "CLIProxyAPI_8.1.12_linux_amd64.tar.gz",
			aqModeProfilePrefix: "linux-amd64-network-none-",
		}, true
	case "linux/arm64":
		return qualificationPlatformSpec{
			candidateID:         "CPA8-8.1.12-linux-arm64-plugin",
			osName:              "linux",
			goArch:              "arm64",
			assetName:           "CLIProxyAPI_8.1.12_linux_aarch64.tar.gz",
			aqModeProfilePrefix: "linux-arm64-network-none-",
		}, true
	default:
		return qualificationPlatformSpec{}, false
	}
}

func validAQCandidatePlatform(platform, id, osName, arch, assetName string) bool {
	spec, ok := expectedPlatformSpec(platform)
	if !ok {
		return false
	}
	return id != "" && osName != "" && arch != "" && assetName != "" &&
		id == spec.candidateID && osName == spec.osName && arch == spec.goArch && assetName == spec.assetName
}

func validGoCandidatePlatform(platform, id, osName, arch, declaredPlatform, assetName string) bool {
	spec, ok := expectedPlatformSpec(platform)
	if !ok {
		return false
	}
	return id != "" && osName != "" && arch != "" && declaredPlatform != "" && assetName != "" &&
		id == spec.candidateID && osName == spec.osName && arch == spec.goArch &&
		declaredPlatform == platform && assetName == spec.assetName
}

func validReportRuntime(platform string, rt *evidenceRuntime) bool {
	spec, ok := expectedPlatformSpec(platform)
	if !ok || rt == nil {
		return false
	}
	return rt.Platform == platform && rt.Arch == spec.goArch
}

// adoptionResourceKindScope returns the resource kind and scope of one migrated
// reference, taken from the deciding rule rather than restated here.
func adoptionResourceKindScope(ref bootstrap.ResourceRef) (bootstrap.AdoptionResourceKind, bootstrap.AdoptionScope) {
	rule, ok := bootstrap.FreshAdoptionRule(ref)
	if !ok {
		return "", ""
	}
	return rule.Kind, rule.Scope
}

func consumerImplementationSHA256() string {
	return consumerImplementationDigest(cpa.SafeReadImplementationSHA256(), bootstrap.FreshStrategyImplementationSHA256())
}

// consumerImplementationDigest composes the compiled Fresh strategy, adoption
// and loader bytes with both safe-read families and the destination execution
// pin. Drift in any of them invalidates an old acceptance.
func consumerImplementationDigest(safeReadSHA256, freshStrategySHA256 string) string {
	pin, err := productionEvidence.ReadFile("qualification/runtime_destination_implementation.sha256")
	if err != nil || !hexDigest(strings.TrimSpace(string(pin)), 64) {
		return ""
	}
	hash := sha256.New()
	for _, name := range []string{"production.go", "service.go", "adoption.go", "legacy_transition.go", "adoption_resource.go"} {
		data, _ := consumerImplementation.ReadFile(name) // Required at compile time.
		_, _ = hash.Write(data)
	}
	_, _ = hash.Write([]byte(safeReadSHA256))
	_, _ = hash.Write([]byte(freshStrategySHA256))
	_, _ = hash.Write(pin)
	return hex.EncodeToString(hash.Sum(nil))
}

func requiredConsumerProfiles(key consumerKey) []string {
	switch key {
	case consumerKey{bootstrap.NewManaged, bootstrap.AdoptSourceNone}:
		return []string{"CPA8-MGMT-MIN-r1"}
	case consumerKey{bootstrap.ConnectExternal, bootstrap.AdoptSourceNone}:
		return []string{"CPA8-EXTERNAL-SAFETY-r1"}
	case consumerKey{bootstrap.AdoptExisting, bootstrap.AdoptLegacyManaged}, consumerKey{bootstrap.AdoptExisting, bootstrap.AdoptNetworkExisting}:
		return []string{"CPA8-EXTERNAL-SAFETY-r1", "CPA8-STAGE-r1"}
	}
	return nil
}

func hexDigest(value string, length int) bool {
	decoded, err := hex.DecodeString(value)
	return err == nil && len(value) == length && hex.EncodeToString(decoded) == value
}

func pinnedEvidence(files fs.FS, digest, extension string) ([]byte, error) {
	if !hexDigest(digest, 64) {
		return nil, errProductionQualification
	}
	data, err := fs.ReadFile(files, "qualification/evidence/"+digest+extension)
	actual := sha256.Sum256(data)
	if err != nil || len(data) == 0 || hex.EncodeToString(actual[:]) != digest {
		return nil, errProductionQualification
	}
	return data, nil
}

// Hashes bind the original immutable bytes, including fields outside these
// projections. Independent acceptance still owns coverage, limitations and
// applicability; this loader does not run or reinterpret AQ qualification.
func verifyProfileEvidence(files fs.FS, platform string, set platformQualificationSet, evidence profileEvidence) error {
	spec, ok := expectedPlatformSpec(platform)
	if !ok {
		return errProductionQualification
	}
	manifestBytes, err := pinnedEvidence(files, evidence.ManifestSHA256, ".json")
	if err != nil {
		return err
	}
	reportBytes, err := pinnedEvidence(files, evidence.ReportSHA256, ".json")
	if err != nil {
		return err
	}
	var manifest struct {
		SchemaVersion int
		ContractID    string
		Revision      string
		Candidate     struct{ ID, OS, Arch, AssetName, DeclaredSHA256 string }
		Profiles      []struct{ ID string }
		Cases         []struct {
			ID, ProofScope string
			ProfileRefs    []string
		}
	}
	var report struct {
		SchemaVersion                                int
		ContractID, ManifestRevision, ManifestSHA256 string
		Run                                          struct {
			ID               string `json:"id"`
			RunnerCommit     string `json:"runnerCommit"`
			FixtureInputRefs []struct {
				FixtureRef      string `json:"fixtureRef"`
				Revision        string `json:"revision"`
				ConfigProfileID string `json:"configProfileId"`
				ModeProfileID   string `json:"modeProfileId"`
			} `json:"fixtureInputRefs"`
		}
		ArtifactObservation struct{ CandidateRef, Provenance, ObservedArchiveSHA256, ObservedBinarySHA256 string }
		Results             []struct {
			CaseRef, ExecutionState, AssertionOutcome, Capability string
			EvidenceRefs                                          []string
		}
		Evidence []struct{ ID, Kind, SHA256 string }
	}
	if json.Unmarshal(manifestBytes, &manifest) != nil || json.Unmarshal(reportBytes, &report) != nil ||
		manifest.SchemaVersion != 1 || report.SchemaVersion != 1 || manifest.ContractID != "cpamp-cpa-v8-qualification" ||
		report.ContractID != manifest.ContractID || report.ManifestRevision != manifest.Revision ||
		report.ManifestSHA256 != evidence.ManifestSHA256 || report.Run.ID == "" ||
		report.Run.RunnerCommit != evidence.ImplementationHead ||
		!validAQCandidatePlatform(platform, manifest.Candidate.ID, manifest.Candidate.OS, manifest.Candidate.Arch, manifest.Candidate.AssetName) ||
		len(report.Run.FixtureInputRefs) == 0 ||
		report.ArtifactObservation.CandidateRef != manifest.Candidate.ID ||
		report.ArtifactObservation.Provenance != "locally-verified" ||
		manifest.Candidate.DeclaredSHA256 != set.ArchiveSHA256 ||
		report.ArtifactObservation.ObservedArchiveSHA256 != set.ArchiveSHA256 ||
		report.ArtifactObservation.ObservedBinarySHA256 != set.BinarySHA256 || len(evidence.CaseRefs) == 0 {
		return errProductionQualification
	}
	for _, ref := range report.Run.FixtureInputRefs {
		if !strings.HasPrefix(ref.ModeProfileID, spec.aqModeProfilePrefix) {
			return errProductionQualification
		}
	}
	if !slices.ContainsFunc(manifest.Profiles, func(p struct{ ID string }) bool { return p.ID == evidence.Profile }) {
		return errProductionQualification
	}
	seen := make(map[string]bool)
	for _, caseRef := range evidence.CaseRefs {
		if seen[caseRef] || caseRef == "" {
			return errProductionQualification
		}
		seen[caseRef] = true
		index := slices.IndexFunc(manifest.Cases, func(c struct {
			ID, ProofScope string
			ProfileRefs    []string
		}) bool {
			return c.ID == caseRef
		})
		if index < 0 || !slices.Contains(manifest.Cases[index].ProfileRefs, evidence.Profile) {
			return errProductionQualification
		}
		resultIndex := slices.IndexFunc(report.Results, func(r struct {
			CaseRef, ExecutionState, AssertionOutcome, Capability string
			EvidenceRefs                                          []string
		}) bool {
			return r.CaseRef == caseRef
		})
		if resultIndex < 0 {
			return errProductionQualification
		}
		result := report.Results[resultIndex]
		if result.ExecutionState != "completed" || result.AssertionOutcome != "pass" ||
			(result.Capability != "supported" && result.Capability != "limited") || len(result.EvidenceRefs) == 0 {
			return errProductionQualification
		}
		for _, ref := range result.EvidenceRefs {
			i := slices.IndexFunc(report.Evidence, func(e struct{ ID, Kind, SHA256 string }) bool { return e.ID == ref })
			if i < 0 || report.Evidence[i].Kind != "sanitized-trace" {
				return errProductionQualification
			}
			trace, err := pinnedEvidence(files, report.Evidence[i].SHA256, ".json")
			var binding struct {
				SchemaVersion  int
				RunID, CaseRef string
			}
			if err != nil || json.Unmarshal(trace, &binding) != nil || binding.SchemaVersion != 1 || binding.RunID != report.Run.ID || binding.CaseRef != caseRef {
				return errProductionQualification
			}
		}
	}
	return nil
}
