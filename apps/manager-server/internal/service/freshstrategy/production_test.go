package freshstrategy

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"testing/fstest"

	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/domain/bootstrap"
	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/model"
	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/security"
	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/service/cpa"
)

func TestRuntimeDestinationImplementationPinMatchesExecutionChain(t *testing.T) {
	root := filepath.Clean(filepath.Join("..", "..", "..", "..", ".."))
	paths := []string{
		"apps/manager-server/internal/model/runtime.go",
		"apps/manager-server/internal/model/runtime_destination.go",
		"apps/manager-server/internal/service/runtime/destination.go",
		"apps/manager-server/internal/service/runtime/embedded.go",
		"apps/runtime-supervisor/cmd/cpamp-runtime-supervisor/runtime.go",
		"apps/runtime-supervisor/internal/lifecycle/destination.go",
		"apps/runtime-supervisor/internal/lifecycle/start.go",
		"apps/runtime-supervisor/internal/lifecycle/restart.go",
		"apps/runtime-supervisor/internal/lifecycle/recovery.go",
		"apps/runtime-supervisor/internal/protocol/destination.go",
		"apps/runtime-supervisor/internal/protocol/handler.go",
	}
	hash := sha256.New()
	for _, name := range paths {
		data, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(name)))
		if err != nil {
			t.Fatal(err)
		}
		_, _ = io.WriteString(hash, name+"\n")
		_, _ = hash.Write(data)
		_, _ = hash.Write([]byte("\n"))
	}
	pin, err := productionEvidence.ReadFile("qualification/runtime_destination_implementation.sha256")
	if err != nil {
		t.Fatal(err)
	}
	got := hex.EncodeToString(hash.Sum(nil))
	if strings.TrimSpace(string(pin)) != got {
		t.Fatalf("Runtime destination implementation pin=%s current=%s", strings.TrimSpace(string(pin)), got)
	}
}

func TestProductionRecordContainsOnlyIndependentlyReviewedConsumers(t *testing.T) {
	data, err := productionEvidence.ReadFile("qualification/consumer.json")
	if err != nil {
		t.Fatal(err)
	}
	var record productionRecord
	if err := json.Unmarshal(data, &record); err != nil {
		t.Fatal(err)
	}
	if record.SchemaVersion != 2 || record.ImplementationSHA256 != consumerImplementationSHA256() || len(record.Platforms) != len(requiredQualificationPlatforms) {
		t.Fatalf("compiled consumer record drifted: schemaVersion=%d platforms=%d", record.SchemaVersion, len(record.Platforms))
	}
	for _, platform := range requiredQualificationPlatforms {
		consumers, err := loadProductionQualificationForPlatform(productionEvidence, platform)
		if err != nil || len(consumers) != 4 {
			t.Fatalf("compiled consumer record for %s: %v", platform, err)
		}
		set, ok := record.Platforms[platform]
		if !ok {
			t.Fatalf("missing platform %s in compiled consumer record", platform)
		}
		for _, item := range set.Consumers {
			key := consumerKey{item.Strategy, item.SourceClass}
			applicable, ok := requiredConsumerApplicability(key)
			if item.Status != "accepted" || !ok || item.Applicability == nil || *item.Applicability != applicable ||
				!sameLimitationSet(item.Limitations, requiredConsumerLimitations(key)) {
				t.Fatalf("unaccepted or unenforced consumer %s/%v", platform, key)
			}
			if item.AcceptanceSHA256 == "" {
				t.Fatalf("missing acceptance review %s/%v", platform, key)
			}
			if _, err := pinnedEvidence(productionEvidence, item.AcceptanceSHA256, ".md"); err != nil {
				t.Fatal(err)
			}
			loaded := consumers[key]
			expected := bootstrap.CPAQualification{
				ManagementGeneration:         bootstrap.CPAManagementGenerationV8,
				ArtifactQualified:            item.Strategy == bootstrap.NewManaged,
				RequiredProfileQualified:     item.Strategy != bootstrap.NewManaged,
				StagingV8TransitionQualified: item.SourceClass == bootstrap.AdoptLegacyManaged,
			}
			if loaded.Qualification != expected {
				t.Fatalf("qualification crossed consumer boundaries for %s/%v: %+v", platform, key, loaded.Qualification)
			}
			if item.Strategy == bootstrap.NewManaged && (!loaded.Qualification.ArtifactQualified || loaded.ArtifactID != set.ArtifactID) {
				t.Fatalf("%s: New Managed exact artifact not accepted", platform)
			}
			if item.Strategy == bootstrap.ConnectExternal && !loaded.Qualification.RequiredProfileQualified {
				t.Fatalf("%s: External safe read not accepted", platform)
			}
			if item.Strategy == bootstrap.AdoptExisting && (!loaded.Qualification.RequiredProfileQualified || len(loaded.AdoptionResources) != expectedAdoptionResourceCount(item.SourceClass) || loaded.ArtifactID != set.ArtifactID) {
				t.Fatalf("%s: Adoption resource not independently accepted", platform)
			}
			if item.SourceClass == bootstrap.AdoptLegacyManaged && !loaded.Qualification.StagingV8TransitionQualified {
				t.Fatalf("%s: Legacy transition qualification not accepted", platform)
			}
			if item.Strategy == bootstrap.AdoptExisting {
				for _, resource := range loaded.AdoptionResources {
					rule, ok := bootstrap.FreshAdoptionRule(resource.ResourceRef)
					if !ok || resource.Kind != rule.Kind || resource.Scope != rule.Scope ||
						resource.Qualification != bootstrap.CapabilityQualified || resource.Disposition != bootstrap.Migrate {
						t.Fatalf("unaccepted resource migration for %s/%v: %+v", platform, key, resource)
					}
				}
			} else if len(loaded.AdoptionResources) != 0 || (item.Strategy == bootstrap.ConnectExternal && loaded.ArtifactID != "") {
				t.Fatalf("source-only qualification gained destination authority for %s/%v", platform, key)
			}
		}
	}
}

func TestProductionConstructorDiscardsInjectedQualification(t *testing.T) {
	runtime := &managedRuntime{}
	service := NewProduction(Options{Runtime: runtime, Qualification: bootstrap.CPAQualification{
		ManagementGeneration: "v8", ArtifactQualified: true, RequiredProfileQualified: true,
		StagingV8TransitionQualified: true,
	}, QualifiedArtifactID: model.RuntimeArtifactID("sha256:" + strings.Repeat("a", 64)),
		AdoptionResources: acceptedKeys()})
	if service.options.Qualification.ArtifactQualified || service.options.Qualification.RequiredProfileQualified ||
		service.options.Qualification.StagingV8TransitionQualified || service.options.QualifiedArtifactID != "" ||
		len(service.options.AdoptionResources) != 0 {
		t.Fatal("injected qualification was not discarded by production constructor")
	}
	// No request-supplied status can enlarge compiled qualification.
	if len(service.consumers) != 4 {
		t.Fatal("missing accepted compiled consumers")
	}
	// A failed or withdrawn compiled record must not fall back to the injected
	// options, even after production normally has accepted consumers.
	service.consumers = nil
	var requests atomic.Int32
	source := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests.Add(1)
		t.Error("unqualified production consumer touched source")
	}))
	defer source.Close()
	for _, item := range []struct {
		strategy bootstrap.CPAStrategy
		class    bootstrap.AdoptSourceClass
		blocker  string
	}{
		{bootstrap.NewManaged, "", "exact_v8_artifact_qualification_required"},
		{bootstrap.ConnectExternal, "", "required_v8_profile_qualification_required"},
		{bootstrap.AdoptExisting, bootstrap.AdoptNetworkExisting, "adoption_source_qualification_required"},
		{bootstrap.AdoptExisting, bootstrap.AdoptLegacyManaged, "adoption_source_qualification_required"},
	} {
		for attempt := 0; attempt < 2; attempt++ {
			result, err := service.Execute(context.Background(), operation(), Request{Strategy: item.strategy, AdoptSourceClass: item.class, BaseURL: source.URL, ManagementKey: "private-source-secret"})
			var blocker *Blocker
			if !errors.As(err, &blocker) || blocker.Code != item.blocker || result.Checkpoint.Strategy != "" || !result.GatewayPending {
				t.Fatalf("%s/%s: %+v %v", item.strategy, item.class, result, err)
			}
		}
	}
	if requests.Load() != 0 || len(runtime.starts) != 0 {
		t.Fatal("unqualified production strategy had effects")
	}
}

func currentTestPlatform(t *testing.T) string {
	t.Helper()
	return currentRealCPA8Platform(t)
}

func updatePlatformSet(record *productionRecord, platform string, fn func(*platformQualificationSet)) {
	set := record.Platforms[platform]
	fn(&set)
	record.Platforms[platform] = set
}

func syntheticPendingConsumers() []consumerRecord {
	invalidated := []string{"artifact", "manifest", "report", "implementation", "profile", "config", "mode"}
	head := strings.Repeat("a", 40)
	zeroDigest := strings.Repeat("0", 64)
	makeEvidence := func(profiles ...string) []profileEvidence {
		out := make([]profileEvidence, 0, len(profiles))
		for _, profile := range profiles {
			out = append(out, profileEvidence{
				Profile:            profile,
				ManifestSHA256:     zeroDigest,
				ReportSHA256:       zeroDigest,
				ImplementationHead: head,
				CaseRefs:           []string{},
			})
		}
		return out
	}
	return []consumerRecord{
		{
			Strategy:      bootstrap.NewManaged,
			SourceClass:   bootstrap.AdoptSourceNone,
			Status:        "pending",
			Evidence:      makeEvidence("CPA8-MGMT-MIN-r1"),
			Limitations:   []string{},
			InvalidatedBy: slices.Clone(invalidated),
		},
		{
			Strategy:      bootstrap.ConnectExternal,
			SourceClass:   bootstrap.AdoptSourceNone,
			Status:        "pending",
			Evidence:      makeEvidence("CPA8-EXTERNAL-SAFETY-r1"),
			Limitations:   []string{},
			InvalidatedBy: slices.Clone(invalidated),
		},
		{
			Strategy:      bootstrap.AdoptExisting,
			SourceClass:   bootstrap.AdoptNetworkExisting,
			Status:        "pending",
			Evidence:      makeEvidence("CPA8-EXTERNAL-SAFETY-r1", "CPA8-STAGE-r1"),
			Limitations:   []string{},
			InvalidatedBy: slices.Clone(invalidated),
		},
		{
			Strategy:      bootstrap.AdoptExisting,
			SourceClass:   bootstrap.AdoptLegacyManaged,
			Status:        "pending",
			Evidence:      makeEvidence("CPA8-EXTERNAL-SAFETY-r1", "CPA8-STAGE-r1"),
			Limitations:   []string{},
			InvalidatedBy: slices.Clone(invalidated),
		},
	}
}

func acceptSyntheticConsumer(t *testing.T, files fstest.MapFS, record *productionRecord, platform string, consumerIndex int) {
	t.Helper()
	spec, ok := expectedPlatformSpec(platform)
	if !ok {
		t.Fatalf("unsupported synthetic platform %q", platform)
	}
	updatePlatformSet(record, platform, func(set *platformQualificationSet) {
		consumer := &set.Consumers[consumerIndex]
		consumer.Status = "accepted"
		consumer.AcceptanceSHA256 = storeSyntheticEvidence(files, []byte("Synthetic independent acceptance for "+platform+" loader tests only.\n"), ".md")
		key := consumerKey{consumer.Strategy, consumer.SourceClass}
		applicability, enforced := requiredConsumerApplicability(key)
		if !enforced {
			t.Fatalf("no enforced applicability for %v", key)
		}
		consumer.Applicability = &applicability
		consumer.Limitations = slices.Clone(requiredConsumerLimitations(key))
		for i := range consumer.Evidence {
			evidence := &consumer.Evidence[i]
			caseRef := "test-" + spec.goArch + "-" + evidence.Profile
			evidence.CaseRefs = []string{caseRef}
			manifest := map[string]any{
				"schemaVersion": 1, "contractId": "cpamp-cpa-v8-qualification", "revision": "r-test",
				"candidate": map[string]any{
					"id": spec.candidateID, "os": spec.osName, "arch": spec.goArch,
					"assetName": spec.assetName, "declaredSha256": set.ArchiveSHA256,
				},
				"profiles": []any{map[string]any{"id": evidence.Profile}},
				"cases":    []any{map[string]any{"id": caseRef, "profileRefs": []string{evidence.Profile}, "proofScope": "upstream-function"}},
			}
			evidence.ManifestSHA256 = storeSyntheticEvidence(files, encodeJSON(t, manifest), ".json")
			traceHash := storeSyntheticEvidence(files, encodeJSON(t, map[string]any{"schemaVersion": 1, "runId": "test-run-" + spec.goArch, "caseRef": caseRef}), ".json")
			report := map[string]any{
				"schemaVersion": 1, "contractId": "cpamp-cpa-v8-qualification", "manifestRevision": "r-test", "manifestSha256": evidence.ManifestSHA256,
				"run": map[string]any{
					"id":           "test-run-" + spec.goArch,
					"runnerCommit": evidence.ImplementationHead,
					"fixtureInputRefs": []any{
						map[string]any{
							"fixtureRef":      "CPA8-TEST-" + evidence.Profile,
							"revision":        "r-test",
							"configProfileId": "test-config-r-test",
							"modeProfileId":   spec.aqModeProfilePrefix + "r-test",
						},
					},
				},
				"artifactObservation": map[string]any{"candidateRef": spec.candidateID, "provenance": "locally-verified", "observedArchiveSha256": set.ArchiveSHA256, "observedBinarySha256": set.BinarySHA256},
				"results":             []any{map[string]any{"caseRef": caseRef, "executionState": "completed", "assertionOutcome": "pass", "capability": "supported", "evidenceRefs": []string{"test-trace"}}},
				"evidence":            []any{map[string]any{"id": "test-trace", "kind": "sanitized-trace", "sha256": traceHash}},
			}
			evidence.ReportSHA256 = storeSyntheticEvidence(files, encodeJSON(t, report), ".json")
		}
	})
	if record.Platforms[platform].Consumers[consumerIndex].SourceClass == bootstrap.AdoptLegacyManaged {
		attachSyntheticLegacyTransitionForPlatform(t, files, record, platform, consumerIndex, nil, nil)
	}
}

// This fixture is deliberately created only in test memory. Its synthetic
// review, report and trace are never embedded in a production binary.
func acceptedConsumerFixture(t *testing.T, consumerIndex int) (productionRecord, fstest.MapFS) {
	t.Helper()
	files := fstest.MapFS{}
	record := productionRecord{
		SchemaVersion:        2,
		ManagementGeneration: bootstrap.CPAManagementGenerationV8,
		ImplementationSHA256: consumerImplementationSHA256(),
		Platforms:            make(map[string]platformQualificationSet, len(requiredQualificationPlatforms)),
	}
	for _, platform := range requiredQualificationPlatforms {
		_, archiveSHA256, binarySHA256, _ := realCPA8PlatformProfile(t, platform)
		record.Platforms[platform] = platformQualificationSet{
			ArchiveSHA256: archiveSHA256,
			BinarySHA256:  binarySHA256,
			ArtifactID:    model.RuntimeArtifactID("sha256:" + binarySHA256),
			Consumers:     syntheticPendingConsumers(),
		}
		acceptSyntheticConsumer(t, files, &record, platform, consumerIndex)
	}
	writeSyntheticRecord(t, files, record)
	return record, files
}

func allAcceptedConsumerFixture(t *testing.T) (productionRecord, fstest.MapFS) {
	t.Helper()
	files := fstest.MapFS{}
	record := productionRecord{
		SchemaVersion:        2,
		ManagementGeneration: bootstrap.CPAManagementGenerationV8,
		ImplementationSHA256: consumerImplementationSHA256(),
		Platforms:            make(map[string]platformQualificationSet, len(requiredQualificationPlatforms)),
	}
	for _, platform := range requiredQualificationPlatforms {
		_, archiveSHA256, binarySHA256, _ := realCPA8PlatformProfile(t, platform)
		record.Platforms[platform] = platformQualificationSet{
			ArchiveSHA256: archiveSHA256,
			BinarySHA256:  binarySHA256,
			ArtifactID:    model.RuntimeArtifactID("sha256:" + binarySHA256),
			Consumers:     syntheticPendingConsumers(),
		}
		for idx := range 4 {
			acceptSyntheticConsumer(t, files, &record, platform, idx)
		}
		attachSyntheticAdoptionResourceForPlatformAndClass(t, files, &record, platform, 2, bootstrap.AdoptNetworkExisting, nil, nil)
		attachSyntheticAdoptionResourceForPlatformAndClass(t, files, &record, platform, 3, bootstrap.AdoptLegacyManaged, nil, nil)
	}
	writeSyntheticRecord(t, files, record)
	return record, files
}

type syntheticLegacyTransition struct {
	head        string
	manifest    legacyTransitionManifest
	report      evidenceReport
	observation legacyTransitionBinding
	binding     legacyTransitionEvidence
}

func syntheticLegacyTransitionDefaultsForPlatform(t *testing.T, platform string, set platformQualificationSet) syntheticLegacyTransition {
	t.Helper()
	spec, ok := expectedPlatformSpec(platform)
	if !ok {
		t.Fatalf("unsupported synthetic platform %q", platform)
	}
	version, archiveSHA256, binarySHA256, candidateID := realCPA8PlatformProfile(t, platform)
	head := strings.Repeat("a", 40)
	return syntheticLegacyTransition{
		head: head,
		manifest: legacyTransitionManifest{
			SchemaVersion: 1,
			ContractID:    "cpamp-cpa-v8-qualification",
			Revision:      acceptedLegacyTransitionCaseRef,
			Candidate: evidenceCandidate{
				ID:             candidateID,
				OS:             spec.osName,
				Arch:           spec.goArch,
				Platform:       platform,
				AssetName:      spec.assetName,
				DeclaredSHA256: set.ArchiveSHA256,
				ArtifactID:     string(set.ArtifactID),
			},
			Profiles: []evidenceProfile{{ID: "CPA8-STAGE-r1"}},
			Cases: []evidenceCase{{
				ID:          acceptedLegacyTransitionCaseRef,
				ProfileRefs: []string{"CPA8-STAGE-r1"},
				ProofScope:  "fresh-legacy-staging-transition",
			}},
			LegacySource: evidenceSource{
				Version:       version,
				ArchiveSHA256: archiveSHA256,
				BinarySHA256:  binarySHA256,
			},
		},
		report: evidenceReport{
			SchemaVersion: 1,
			ContractID:    "cpamp-cpa-v8-qualification",
			Runtime:       &evidenceRuntime{Platform: platform, Arch: spec.goArch},
			Run:           evidenceRun{ID: "test-legacy-transition-run-" + spec.goArch, RunnerCommit: head},
			ArtifactObservation: evidenceArtifactObservation{
				CandidateRef:          candidateID,
				Provenance:            "locally-verified",
				ObservedArchiveSHA256: set.ArchiveSHA256,
				ObservedBinarySHA256:  set.BinarySHA256,
			},
			Results: []evidenceResult{{
				CaseRef:          acceptedLegacyTransitionCaseRef,
				ExecutionState:   "completed",
				AssertionOutcome: "pass",
				Capability:       "supported",
				EvidenceRefs:     []string{acceptedLegacyTransitionCaseRef},
			}},
			Evidence: []evidenceTraceRef{{ID: acceptedLegacyTransitionCaseRef, Kind: "sanitized-trace"}},
		},
		observation: legacyTransitionBinding{
			SchemaVersion:                1,
			CaseRef:                      acceptedLegacyTransitionCaseRef,
			Platform:                     platform,
			SourceClass:                  string(bootstrap.AdoptLegacyManaged),
			LegacyVersion:                version,
			LegacyArchiveSHA256:          archiveSHA256,
			LegacyBinarySHA256:           binarySHA256,
			TargetArtifactID:             string(set.ArtifactID),
			TargetArchiveSHA256:          set.ArchiveSHA256,
			TargetBinarySHA256:           set.BinarySHA256,
			ConsumerImplementationSHA256: consumerImplementationSHA256(),
			SourcePreserved:              true,
			LegacyReadVerified:           true,
			StagingV8Verified:            true,
			DestinationVerified:          true,
			GatewayPending:               true,
		},
	}
}

// attachSyntheticLegacyTransition creates the separate manifest -> report ->
// case -> head -> observation chain in test memory only for the current test
// platform. It is never compiled authority; mutate rewrites content before
// content-addressing, while corrupt deletes or alters already-addressed bytes.
func attachSyntheticLegacyTransition(t *testing.T, files fstest.MapFS, record *productionRecord, index int, mutate func(*syntheticLegacyTransition), corrupt func(fstest.MapFS, syntheticLegacyTransition)) {
	attachSyntheticLegacyTransitionForPlatform(t, files, record, currentTestPlatform(t), index, mutate, corrupt)
}

func attachSyntheticLegacyTransitionForPlatform(t *testing.T, files fstest.MapFS, record *productionRecord, platform string, index int, mutate func(*syntheticLegacyTransition), corrupt func(fstest.MapFS, syntheticLegacyTransition)) {
	t.Helper()
	version, archiveSHA256, binarySHA256, _ := realCPA8PlatformProfile(t, platform)
	set := record.Platforms[platform]
	s := syntheticLegacyTransitionDefaultsForPlatform(t, platform, set)
	if mutate != nil {
		mutate(&s)
	}
	observationData := encodeJSON(t, s.observation)
	if s.binding.EvidenceSHA256 == "" {
		s.binding.EvidenceSHA256 = sha256Hex(observationData)
	}
	if len(s.report.Evidence) > 0 && s.report.Evidence[0].SHA256 == "" {
		s.report.Evidence[0].SHA256 = s.binding.EvidenceSHA256
	}
	manifestData := encodeJSON(t, s.manifest)
	if s.binding.ManifestSHA256 == "" {
		s.binding.ManifestSHA256 = sha256Hex(manifestData)
	}
	if s.report.ManifestSHA256 == "" {
		s.report.ManifestSHA256 = s.binding.ManifestSHA256
	}
	if s.report.ManifestRevision == "" {
		s.report.ManifestRevision = s.manifest.Revision
	}
	reportData := encodeJSON(t, s.report)
	if s.binding.ReportSHA256 == "" {
		s.binding.ReportSHA256 = sha256Hex(reportData)
	}
	if s.binding.Profile == "" {
		s.binding.Profile = "CPA8-STAGE-r1"
	}
	if s.binding.CaseRef == "" {
		s.binding.CaseRef = acceptedLegacyTransitionCaseRef
	}
	if s.binding.ImplementationHead == "" {
		s.binding.ImplementationHead = s.head
	}
	if s.binding.LegacyVersion == "" {
		s.binding.LegacyVersion = version
	}
	if s.binding.LegacyArchiveSHA256 == "" {
		s.binding.LegacyArchiveSHA256 = archiveSHA256
	}
	if s.binding.LegacyBinarySHA256 == "" {
		s.binding.LegacyBinarySHA256 = binarySHA256
	}
	files["qualification/evidence/"+s.binding.ManifestSHA256+".json"] = &fstest.MapFile{Data: manifestData}
	files["qualification/evidence/"+s.binding.ReportSHA256+".json"] = &fstest.MapFile{Data: reportData}
	files["qualification/evidence/"+s.binding.EvidenceSHA256+".json"] = &fstest.MapFile{Data: observationData}
	if corrupt != nil {
		corrupt(files, s)
	}
	set.Consumers[index].LegacyTransition = &s.binding
	record.Platforms[platform] = set
}

func sha256Hex(data []byte) string {
	digest := sha256.Sum256(data)
	return hex.EncodeToString(digest[:])
}

func encodeJSON(t *testing.T, value any) []byte {
	t.Helper()
	data, err := json.MarshalIndent(value, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	return append(data, '\n')
}

func writeSyntheticRecord(t *testing.T, files fstest.MapFS, record productionRecord) {
	t.Helper()
	files["qualification/consumer.json"] = &fstest.MapFile{Data: encodeJSON(t, record)}
}

func storeSyntheticEvidence(files fstest.MapFS, data []byte, extension string) string {
	digest := sha256.Sum256(data)
	id := hex.EncodeToString(digest[:])
	files["qualification/evidence/"+id+extension] = &fstest.MapFile{Data: data}
	return id
}

func TestProductionLoaderRejectsMalformedAuthority(t *testing.T) {
	_, validFiles := acceptedConsumerFixture(t, 0)
	base := validFiles["qualification/consumer.json"].Data
	for name, data := range map[string][]byte{
		"missing":       nil,
		"invalid":       []byte("{"),
		"schema v1":     bytes.Replace(base, []byte(`"schemaVersion": 2,`), []byte(`"schemaVersion": 1,`), 1),
		"unknown":       bytes.Replace(base, []byte(`"schemaVersion": 2,`), []byte(`"schemaVersion": 2, "unknown": true,`), 1),
		"duplicate":     bytes.Replace(base, []byte(`"schemaVersion": 2,`), []byte(`"schemaVersion": 2, "schemaVersion": 2,`), 1),
		"missing field": bytes.Replace(base, []byte("  \"managementGeneration\": \"v8\",\n"), nil, 1),
		"case folded":   bytes.Replace(base, []byte("schemaVersion"), []byte("SchemaVersion"), 1),
		"trailing":      append(append([]byte{}, base...), []byte("{}")...),
	} {
		t.Run(name, func(t *testing.T) {
			files := fstest.MapFS{}
			for k, v := range validFiles {
				if k != "qualification/consumer.json" {
					files[k] = v
				}
			}
			if data != nil {
				if name != "invalid" && name != "trailing" && bytes.Equal(base, data) {
					t.Fatal("malformed control did not change source")
				}
				files["qualification/consumer.json"] = &fstest.MapFile{Data: data}
			}
			if consumers, err := loadProductionQualification(files); err == nil || consumers != nil {
				t.Fatal("malformed authority granted qualification")
			}
		})
	}
}

func TestProductionLoaderBindsArtifactProfileEvidenceAndHead(t *testing.T) {
	platform := currentTestPlatform(t)
	spec, _ := expectedPlatformSpec(platform)
	otherPlatform := "linux/arm64"
	if platform == "linux/arm64" {
		otherPlatform = "linux/amd64"
	}
	otherSpec, _ := expectedPlatformSpec(otherPlatform)
	mutateCurrent := func(fn func(*platformQualificationSet)) func(*productionRecord, fstest.MapFS) {
		return func(r *productionRecord, _ fstest.MapFS) {
			updatePlatformSet(r, platform, fn)
		}
	}
	mutateAQ := func(editManifest func(map[string]any), editReport func(map[string]any, fstest.MapFS)) func(*productionRecord, fstest.MapFS) {
		return func(r *productionRecord, f fstest.MapFS) {
			ev := r.Platforms[platform].Consumers[0].Evidence[0]
			manifestSHA := ev.ManifestSHA256
			if editManifest != nil {
				var m map[string]any
				_ = json.Unmarshal(f["qualification/evidence/"+ev.ManifestSHA256+".json"].Data, &m)
				editManifest(m)
				manifestSHA = storeSyntheticEvidence(f, encodeJSON(t, m), ".json")
			}
			var rep map[string]any
			_ = json.Unmarshal(f["qualification/evidence/"+ev.ReportSHA256+".json"].Data, &rep)
			rep["manifestSha256"] = manifestSHA
			if editReport != nil {
				editReport(rep, f)
			}
			reportSHA := storeSyntheticEvidence(f, encodeJSON(t, rep), ".json")
			updatePlatformSet(r, platform, func(s *platformQualificationSet) {
				s.Consumers[0].Evidence[0].ManifestSHA256 = manifestSHA
				s.Consumers[0].Evidence[0].ReportSHA256 = reportSHA
			})
		}
	}
	for name, mutate := range map[string]func(*productionRecord, fstest.MapFS){
		"consumer implementation drift": func(r *productionRecord, _ fstest.MapFS) { r.ImplementationSHA256 = strings.Repeat("a", 64) },
		"artifact identity": mutateCurrent(func(s *platformQualificationSet) {
			s.ArtifactID = model.RuntimeArtifactID("sha256:" + strings.Repeat("a", 64))
		}),
		"archive digest": mutateCurrent(func(s *platformQualificationSet) { s.ArchiveSHA256 = strings.Repeat("a", 64) }),
		"binary digest": mutateCurrent(func(s *platformQualificationSet) {
			s.BinarySHA256 = strings.Repeat("a", 64)
			s.ArtifactID = model.RuntimeArtifactID("sha256:" + s.BinarySHA256)
		}),
		"profile": mutateCurrent(func(s *platformQualificationSet) { s.Consumers[0].Evidence[0].Profile = "CPA8-STAGE-r1" }),
		"execution head": mutateCurrent(func(s *platformQualificationSet) {
			s.Consumers[0].Evidence[0].ImplementationHead = strings.Repeat("b", 40)
		}),
		"empty cases": mutateCurrent(func(s *platformQualificationSet) { s.Consumers[0].Evidence[0].CaseRefs = []string{} }),
		"different case": mutateCurrent(func(s *platformQualificationSet) {
			s.Consumers[0].Evidence[0].CaseRefs = []string{"not-observed"}
		}),
		"duplicate case": mutateCurrent(func(s *platformQualificationSet) {
			e := &s.Consumers[0].Evidence[0]
			e.CaseRefs = append(e.CaseRefs, e.CaseRefs[0])
		}),
		"missing acceptance":   mutateCurrent(func(s *platformQualificationSet) { s.Consumers[0].AcceptanceSHA256 = "" }),
		"missing limitations":  mutateCurrent(func(s *platformQualificationSet) { s.Consumers[0].Limitations = []string{} }),
		"missing invalidation": mutateCurrent(func(s *platformQualificationSet) { s.Consumers[0].InvalidatedBy = []string{} }),
		"missing applicability": mutateCurrent(func(s *platformQualificationSet) {
			s.Consumers[0].Applicability = nil
		}),
		"applicability target": mutateCurrent(func(s *platformQualificationSet) {
			s.Consumers[0].Applicability.Target = applicabilityTargetBoundedV8Read
		}),
		"applicability source transport": mutateCurrent(func(s *platformQualificationSet) {
			s.Consumers[0].Applicability.SourceTransport = applicabilitySourceV8Read
		}),
		"applicability destination transport": mutateCurrent(func(s *platformQualificationSet) {
			s.Consumers[0].Applicability.DestinationTransport = applicabilityDestinationExternal
		}),
		"applicability config": mutateCurrent(func(s *platformQualificationSet) {
			s.Consumers[0].Applicability.Config = applicabilityConfigLegacyToV8
		}),
		"applicability mode": mutateCurrent(func(s *platformQualificationSet) {
			s.Consumers[0].Applicability.Mode = applicabilityModeAdoptNetwork
		}),
		"limitations free text": mutateCurrent(func(s *platformQualificationSet) {
			s.Consumers[0].Limitations = append(s.Consumers[0].Limitations, "only supported on linux amd64")
		}),
		"limitations duplicate": mutateCurrent(func(s *platformQualificationSet) {
			s.Consumers[0].Limitations = append(s.Consumers[0].Limitations, s.Consumers[0].Limitations[0])
		}),
		"limitations incomplete": mutateCurrent(func(s *platformQualificationSet) {
			s.Consumers[0].Limitations = s.Consumers[0].Limitations[1:]
		}),
		"limitations unenforceable": mutateCurrent(func(s *platformQualificationSet) {
			s.Consumers[0].Limitations = []string{limitationGatewayPending, "private_network_targets_only"}
		}),
		"duplicate consumer":     mutateCurrent(func(s *platformQualificationSet) { s.Consumers[1] = s.Consumers[0] }),
		"missing legacy profile": mutateCurrent(func(s *platformQualificationSet) { s.Consumers[3].Evidence = s.Consumers[3].Evidence[1:] }),
		"missing original manifest": func(r *productionRecord, f fstest.MapFS) {
			delete(f, "qualification/evidence/"+r.Platforms[platform].Consumers[0].Evidence[0].ManifestSHA256+".json")
		},
		"report drift": func(r *productionRecord, f fstest.MapFS) {
			f["qualification/evidence/"+r.Platforms[platform].Consumers[0].Evidence[0].ReportSHA256+".json"].Data = []byte("{}")
		},
		"review drift": func(r *productionRecord, f fstest.MapFS) {
			f["qualification/evidence/"+r.Platforms[platform].Consumers[0].AcceptanceSHA256+".md"].Data = []byte("different review")
		},
		"trace missing": func(r *productionRecord, f fstest.MapFS) {
			var report struct{ Evidence []struct{ SHA256 string } }
			_ = json.Unmarshal(f["qualification/evidence/"+r.Platforms[platform].Consumers[0].Evidence[0].ReportSHA256+".json"].Data, &report)
			delete(f, "qualification/evidence/"+report.Evidence[0].SHA256+".json")
		},
		"profile manifest declaredSha256 mismatch": func(r *productionRecord, f fstest.MapFS) {
			ev := r.Platforms[platform].Consumers[0].Evidence[0]
			var m map[string]any
			_ = json.Unmarshal(f["qualification/evidence/"+ev.ManifestSHA256+".json"].Data, &m)
			m["candidate"].(map[string]any)["declaredSha256"] = strings.Repeat("a", 64)
			newManifestSHA := storeSyntheticEvidence(f, encodeJSON(t, m), ".json")
			var rep map[string]any
			_ = json.Unmarshal(f["qualification/evidence/"+ev.ReportSHA256+".json"].Data, &rep)
			rep["manifestSha256"] = newManifestSHA
			newReportSHA := storeSyntheticEvidence(f, encodeJSON(t, rep), ".json")
			updatePlatformSet(r, platform, func(s *platformQualificationSet) {
				s.Consumers[0].Evidence[0].ManifestSHA256 = newManifestSHA
				s.Consumers[0].Evidence[0].ReportSHA256 = newReportSHA
			})
		},
		"profile report observedBinarySha256 mismatch": func(r *productionRecord, f fstest.MapFS) {
			ev := r.Platforms[platform].Consumers[0].Evidence[0]
			var rep map[string]any
			_ = json.Unmarshal(f["qualification/evidence/"+ev.ReportSHA256+".json"].Data, &rep)
			rep["artifactObservation"].(map[string]any)["observedBinarySha256"] = strings.Repeat("a", 64)
			newReportSHA := storeSyntheticEvidence(f, encodeJSON(t, rep), ".json")
			updatePlatformSet(r, platform, func(s *platformQualificationSet) {
				s.Consumers[0].Evidence[0].ReportSHA256 = newReportSHA
			})
		},
		"aq manifest candidate id omitted": mutateAQ(
			func(m map[string]any) { delete(m["candidate"].(map[string]any), "id") },
			func(rep map[string]any, _ fstest.MapFS) { rep["artifactObservation"].(map[string]any)["candidateRef"] = "" },
		),
		"aq manifest candidate id wrong arch": mutateAQ(
			func(m map[string]any) { m["candidate"].(map[string]any)["id"] = otherSpec.candidateID },
			func(rep map[string]any, _ fstest.MapFS) {
				rep["artifactObservation"].(map[string]any)["candidateRef"] = otherSpec.candidateID
			},
		),
		"aq manifest candidate os omitted": mutateAQ(
			func(m map[string]any) { delete(m["candidate"].(map[string]any), "os") }, nil,
		),
		"aq manifest candidate os wrong": mutateAQ(
			func(m map[string]any) { m["candidate"].(map[string]any)["os"] = "darwin" }, nil,
		),
		"aq manifest candidate arch omitted": mutateAQ(
			func(m map[string]any) { delete(m["candidate"].(map[string]any), "arch") }, nil,
		),
		"aq manifest candidate arch wrong": mutateAQ(
			func(m map[string]any) { m["candidate"].(map[string]any)["arch"] = otherSpec.goArch }, nil,
		),
		"aq manifest candidate assetName omitted": mutateAQ(
			func(m map[string]any) { delete(m["candidate"].(map[string]any), "assetName") }, nil,
		),
		"aq manifest candidate assetName wrong": mutateAQ(
			func(m map[string]any) { m["candidate"].(map[string]any)["assetName"] = otherSpec.assetName }, nil,
		),
		"aq report run id empty": mutateAQ(nil, func(rep map[string]any, f fstest.MapFS) {
			rep["run"].(map[string]any)["id"] = ""
			evList := rep["evidence"].([]any)
			evEntry := evList[0].(map[string]any)
			var trace map[string]any
			_ = json.Unmarshal(f["qualification/evidence/"+evEntry["sha256"].(string)+".json"].Data, &trace)
			trace["runId"] = ""
			evEntry["sha256"] = storeSyntheticEvidence(f, encodeJSON(t, trace), ".json")
		}),
		"aq report fixtureInputRefs omitted": mutateAQ(nil, func(rep map[string]any, _ fstest.MapFS) {
			delete(rep["run"].(map[string]any), "fixtureInputRefs")
		}),
		"aq report fixtureInputRefs empty": mutateAQ(nil, func(rep map[string]any, _ fstest.MapFS) {
			rep["run"].(map[string]any)["fixtureInputRefs"] = []any{}
		}),
		"aq report fixtureInputRefs empty modeProfileId": mutateAQ(nil, func(rep map[string]any, _ fstest.MapFS) {
			refs := rep["run"].(map[string]any)["fixtureInputRefs"].([]any)
			refs[0].(map[string]any)["modeProfileId"] = ""
		}),
		"aq report fixtureInputRefs wrong arch modeProfileId": mutateAQ(nil, func(rep map[string]any, _ fstest.MapFS) {
			refs := rep["run"].(map[string]any)["fixtureInputRefs"].([]any)
			refs[0].(map[string]any)["modeProfileId"] = otherSpec.aqModeProfilePrefix + "r-test"
		}),
		"aq report fixtureInputRefs mixed arch modeProfileId": mutateAQ(nil, func(rep map[string]any, _ fstest.MapFS) {
			run := rep["run"].(map[string]any)
			run["fixtureInputRefs"] = []any{
				map[string]any{
					"fixtureRef":      "CPA8-TEST-1",
					"revision":        "r-test",
					"configProfileId": "test-config-r-test",
					"modeProfileId":   spec.aqModeProfilePrefix + "r-test",
				},
				map[string]any{
					"fixtureRef":      "CPA8-TEST-2",
					"revision":        "r-test",
					"configProfileId": "test-config-r-test",
					"modeProfileId":   otherSpec.aqModeProfilePrefix + "r-test",
				},
			}
		}),
		"aq report fixtureInputRefs offline modeProfileId": mutateAQ(nil, func(rep map[string]any, _ fstest.MapFS) {
			refs := rep["run"].(map[string]any)["fixtureInputRefs"].([]any)
			refs[0].(map[string]any)["modeProfileId"] = "offline-fixture-r5"
		}),
	} {
		t.Run(name, func(t *testing.T) {
			record, files := acceptedConsumerFixture(t, 0)
			if consumers, err := loadProductionQualification(files); err != nil || !consumers[consumerKey{bootstrap.NewManaged, ""}].Qualification.ArtifactQualified {
				t.Fatalf("positive synthetic control: %v", err)
			}
			mutate(&record, files)
			writeSyntheticRecord(t, files, record)
			if consumers, err := loadProductionQualification(files); err == nil || consumers != nil {
				t.Fatal("mismatched evidence granted qualification")
			}
		})
	}
}

func TestLoadProductionQualificationDualArchSelectionAndFailClosed(t *testing.T) {
	_, files := allAcceptedConsumerFixture(t)
	amd64Consumers, err := loadProductionQualificationForPlatform(files, "linux/amd64")
	if err != nil || len(amd64Consumers) != 4 {
		t.Fatalf("load linux/amd64: %v", err)
	}
	arm64Consumers, err := loadProductionQualificationForPlatform(files, "linux/arm64")
	if err != nil || len(arm64Consumers) != 4 {
		t.Fatalf("load linux/arm64: %v", err)
	}
	wantAMD64 := model.RuntimeArtifactID("sha256:" + cpa.AcceptedLegacyManagedBinarySHA256)
	wantARM64 := model.RuntimeArtifactID("sha256:" + cpa.AcceptedLegacyManagedARM64BinarySHA256)
	if wantAMD64 == wantARM64 {
		t.Fatal("amd64 and arm64 artifacts must be distinct")
	}
	for _, check := range []struct {
		name      string
		consumers map[consumerKey]qualifiedConsumer
		want      model.RuntimeArtifactID
	}{
		{"linux/amd64", amd64Consumers, wantAMD64},
		{"linux/arm64", arm64Consumers, wantARM64},
	} {
		newManaged := check.consumers[consumerKey{bootstrap.NewManaged, bootstrap.AdoptSourceNone}]
		external := check.consumers[consumerKey{bootstrap.ConnectExternal, bootstrap.AdoptSourceNone}]
		network := check.consumers[consumerKey{bootstrap.AdoptExisting, bootstrap.AdoptNetworkExisting}]
		legacy := check.consumers[consumerKey{bootstrap.AdoptExisting, bootstrap.AdoptLegacyManaged}]
		if !newManaged.Qualification.ArtifactQualified || newManaged.ArtifactID != check.want {
			t.Fatalf("%s NewManaged mismatch: %+v", check.name, newManaged)
		}
		if !external.Qualification.RequiredProfileQualified || external.ArtifactID != "" {
			t.Fatalf("%s ConnectExternal mismatch: %+v", check.name, external)
		}
		if !network.Qualification.RequiredProfileQualified || network.ArtifactID != check.want || len(network.AdoptionResources) != expectedAdoptionResourceCount(bootstrap.AdoptNetworkExisting) {
			t.Fatalf("%s AdoptNetworkExisting mismatch: %+v", check.name, network)
		}
		if !legacy.Qualification.StagingV8TransitionQualified || legacy.ArtifactID != check.want || len(legacy.AdoptionResources) != expectedAdoptionResourceCount(bootstrap.AdoptLegacyManaged) {
			t.Fatalf("%s AdoptLegacyManaged mismatch: %+v", check.name, legacy)
		}
	}
	for _, unsupported := range []string{"", "linux/386", "linux/riscv64", "darwin/amd64", "darwin/arm64", "windows/amd64"} {
		if consumers, err := loadProductionQualificationForPlatform(files, unsupported); !errors.Is(err, errProductionQualification) || consumers != nil {
			t.Fatalf("unsupported target platform %q was not refused fail-closed: consumers=%v err=%v", unsupported, consumers, err)
		}
	}
}

func TestLoadProductionQualificationValidatesBothPlatformsBeforeReturning(t *testing.T) {
	cases := map[string]func(*productionRecord, fstest.MapFS){
		"arm64 report tampered fails amd64 load": func(r *productionRecord, f fstest.MapFS) {
			f["qualification/evidence/"+r.Platforms["linux/arm64"].Consumers[0].Evidence[0].ReportSHA256+".json"].Data = []byte("{}")
		},
		"amd64 report tampered fails arm64 load": func(r *productionRecord, f fstest.MapFS) {
			f["qualification/evidence/"+r.Platforms["linux/amd64"].Consumers[0].Evidence[0].ReportSHA256+".json"].Data = []byte("{}")
		},
		"arm64 legacy hash tampered fails amd64 load": func(r *productionRecord, _ fstest.MapFS) {
			updatePlatformSet(r, "linux/arm64", func(s *platformQualificationSet) {
				s.Consumers[3].LegacyTransition.LegacyBinarySHA256 = cpa.AcceptedLegacyManagedBinarySHA256
			})
		},
		"swapped platforms fail closed": func(r *productionRecord, _ fstest.MapFS) {
			r.Platforms["linux/amd64"], r.Platforms["linux/arm64"] = r.Platforms["linux/arm64"], r.Platforms["linux/amd64"]
		},
		"missing arm64 platform fails amd64 load": func(r *productionRecord, _ fstest.MapFS) {
			delete(r.Platforms, "linux/arm64")
		},
		"missing amd64 platform fails arm64 load": func(r *productionRecord, _ fstest.MapFS) {
			delete(r.Platforms, "linux/amd64")
		},
		"extra unknown platform fails closed": func(r *productionRecord, _ fstest.MapFS) {
			r.Platforms["linux/386"] = r.Platforms["linux/amd64"]
		},
		"cross-arch modeProfileId in amd64 AQ report fails closed": func(r *productionRecord, f fstest.MapFS) {
			ev := r.Platforms["linux/amd64"].Consumers[0].Evidence[0]
			var rep map[string]any
			_ = json.Unmarshal(f["qualification/evidence/"+ev.ReportSHA256+".json"].Data, &rep)
			refs := rep["run"].(map[string]any)["fixtureInputRefs"].([]any)
			refs[0].(map[string]any)["modeProfileId"] = "linux-arm64-network-none-r2"
			newSHA := storeSyntheticEvidence(f, encodeJSON(t, rep), ".json")
			updatePlatformSet(r, "linux/amd64", func(s *platformQualificationSet) {
				s.Consumers[0].Evidence[0].ReportSHA256 = newSHA
			})
		},
		"cross-arch modeProfileId in arm64 AQ report fails closed": func(r *productionRecord, f fstest.MapFS) {
			ev := r.Platforms["linux/arm64"].Consumers[0].Evidence[0]
			var rep map[string]any
			_ = json.Unmarshal(f["qualification/evidence/"+ev.ReportSHA256+".json"].Data, &rep)
			refs := rep["run"].(map[string]any)["fixtureInputRefs"].([]any)
			refs[0].(map[string]any)["modeProfileId"] = "linux-amd64-network-none-r2"
			newSHA := storeSyntheticEvidence(f, encodeJSON(t, rep), ".json")
			updatePlatformSet(r, "linux/arm64", func(s *platformQualificationSet) {
				s.Consumers[0].Evidence[0].ReportSHA256 = newSHA
			})
		},
		"omitted fixtureInputRefs in arm64 AQ report fails closed": func(r *productionRecord, f fstest.MapFS) {
			ev := r.Platforms["linux/arm64"].Consumers[0].Evidence[0]
			var rep map[string]any
			_ = json.Unmarshal(f["qualification/evidence/"+ev.ReportSHA256+".json"].Data, &rep)
			delete(rep["run"].(map[string]any), "fixtureInputRefs")
			newSHA := storeSyntheticEvidence(f, encodeJSON(t, rep), ".json")
			updatePlatformSet(r, "linux/arm64", func(s *platformQualificationSet) {
				s.Consumers[0].Evidence[0].ReportSHA256 = newSHA
			})
		},
		"cross-arch candidate assetName in amd64 manifest fails closed": func(r *productionRecord, f fstest.MapFS) {
			ev := r.Platforms["linux/amd64"].Consumers[0].Evidence[0]
			var m map[string]any
			_ = json.Unmarshal(f["qualification/evidence/"+ev.ManifestSHA256+".json"].Data, &m)
			m["candidate"].(map[string]any)["assetName"] = "CLIProxyAPI_8.1.12_linux_aarch64.tar.gz"
			newManifestSHA := storeSyntheticEvidence(f, encodeJSON(t, m), ".json")
			var rep map[string]any
			_ = json.Unmarshal(f["qualification/evidence/"+ev.ReportSHA256+".json"].Data, &rep)
			rep["manifestSha256"] = newManifestSHA
			newReportSHA := storeSyntheticEvidence(f, encodeJSON(t, rep), ".json")
			updatePlatformSet(r, "linux/amd64", func(s *platformQualificationSet) {
				s.Consumers[0].Evidence[0].ManifestSHA256 = newManifestSHA
				s.Consumers[0].Evidence[0].ReportSHA256 = newReportSHA
			})
		},
		"nil runtime in arm64 legacy transition report fails closed": func(r *productionRecord, f fstest.MapFS) {
			attachSyntheticLegacyTransitionForPlatform(t, f, r, "linux/arm64", 3, func(s *syntheticLegacyTransition) {
				s.report.Runtime = nil
			}, nil)
		},
		"wrong-arch platform in arm64 adoption resource verify trace fails closed": func(r *productionRecord, f fstest.MapFS) {
			attachSyntheticAdoptionResourceForPlatformAndClass(t, f, r, "linux/arm64", 2, bootstrap.AdoptNetworkExisting, func(s *syntheticAdoptionResource) {
				s.verify.Platform = "linux/amd64"
			}, nil)
		},
	}
	for name, mutate := range cases {
		t.Run(name, func(t *testing.T) {
			record, files := allAcceptedConsumerFixture(t)
			mutate(&record, files)
			writeSyntheticRecord(t, files, record)
			for _, target := range requiredQualificationPlatforms {
				if consumers, err := loadProductionQualificationForPlatform(files, target); err == nil || consumers != nil {
					t.Fatalf("tampered dual-arch record still loaded for %s", target)
				}
			}
		})
	}
}

func TestProductionLoaderRequiresIndependentLegacyTransitionBinding(t *testing.T) {
	legacy := consumerKey{bootstrap.AdoptExisting, bootstrap.AdoptLegacyManaged}
	network := consumerKey{bootstrap.AdoptExisting, bootstrap.AdoptNetworkExisting}
	_, files := acceptedConsumerFixture(t, 3)
	consumers, err := loadProductionQualification(files)
	if err != nil || !consumers[legacy].Qualification.StagingV8TransitionQualified || consumers[legacy].Qualification.ValidateForStrategy(legacy.Strategy, legacy.Class) != nil {
		t.Fatalf("positive synthetic legacy transition control: %v", err)
	}
	_, files = acceptedConsumerFixture(t, 2)
	consumers, err = loadProductionQualification(files)
	if err != nil || consumers[network].Qualification.StagingV8TransitionQualified || consumers[network].Qualification.ValidateForStrategy(network.Strategy, network.Class) != nil {
		t.Fatalf("network adoption must not require or gain a legacy transition: %v", err)
	}
	chain := func(mutate func(*syntheticLegacyTransition), corrupt func(fstest.MapFS, syntheticLegacyTransition)) func(*productionRecord, fstest.MapFS) {
		return func(record *productionRecord, files fstest.MapFS) {
			attachSyntheticLegacyTransition(t, files, record, 3, mutate, corrupt)
		}
	}
	corruptBytes := func(pick func(syntheticLegacyTransition) string) func(fstest.MapFS, syntheticLegacyTransition) {
		return func(files fstest.MapFS, s syntheticLegacyTransition) {
			files["qualification/evidence/"+pick(s)+".json"].Data = []byte("{}\n")
		}
	}
	deleteEntry := func(pick func(syntheticLegacyTransition) string) func(fstest.MapFS, syntheticLegacyTransition) {
		return func(files fstest.MapFS, s syntheticLegacyTransition) {
			delete(files, "qualification/evidence/"+pick(s)+".json")
		}
	}
	platform := currentTestPlatform(t)
	spec, _ := expectedPlatformSpec(platform)
	otherPlatform := "linux/arm64"
	if platform == "linux/arm64" {
		otherPlatform = "linux/amd64"
	}
	otherSpec, _ := expectedPlatformSpec(otherPlatform)
	for name, mutate := range map[string]func(*productionRecord, fstest.MapFS){
		"legacy accepted without transition binding": func(r *productionRecord, _ fstest.MapFS) {
			updatePlatformSet(r, platform, func(s *platformQualificationSet) { s.Consumers[3].LegacyTransition = nil })
		},
		"network STAGE evidence reused without binding": func(r *productionRecord, _ fstest.MapFS) {
			updatePlatformSet(r, platform, func(s *platformQualificationSet) { s.Consumers[3].LegacyTransition = nil })
		},
		"transition carried by network consumer": func(r *productionRecord, _ fstest.MapFS) {
			updatePlatformSet(r, platform, func(s *platformQualificationSet) { s.Consumers[2] = s.Consumers[3] })
		},
		"transition on pending legacy": func(r *productionRecord, _ fstest.MapFS) {
			updatePlatformSet(r, platform, func(s *platformQualificationSet) {
				s.Consumers[3].Status = "pending"
				s.Consumers[3].AcceptanceSHA256 = ""
			})
		},
		"consumer implementation drift": func(r *productionRecord, _ fstest.MapFS) {
			r.ImplementationSHA256 = strings.Repeat("a", 64)
		},
		"bootstrap semantic digest drift": func(r *productionRecord, _ fstest.MapFS) {
			r.ImplementationSHA256 = consumerImplementationDigest(cpa.SafeReadImplementationSHA256(), strings.Repeat("b", 64))
		},
		"safe-read semantic digest drift": func(r *productionRecord, _ fstest.MapFS) {
			r.ImplementationSHA256 = consumerImplementationDigest(strings.Repeat("b", 64), bootstrap.FreshStrategyImplementationSHA256())
		},
		"transition profile":                   chain(func(s *syntheticLegacyTransition) { s.binding.Profile = "CPA8-EXTERNAL-SAFETY-r1" }, nil),
		"transition case ref mismatch":         chain(func(s *syntheticLegacyTransition) { s.binding.CaseRef = "other-case" }, nil),
		"transition manifest digest malformed": chain(func(s *syntheticLegacyTransition) { s.binding.ManifestSHA256 = "not-a-digest" }, nil),
		"transition report digest malformed":   chain(func(s *syntheticLegacyTransition) { s.binding.ReportSHA256 = "not-a-digest" }, nil),
		"transition evidence digest malformed": chain(func(s *syntheticLegacyTransition) { s.binding.EvidenceSHA256 = "not-a-digest" }, nil),
		"transition implementation head malformed": chain(func(s *syntheticLegacyTransition) {
			s.binding.ImplementationHead = "not-a-head"
		}, nil),
		"transition below-v8 legacy version":             chain(func(s *syntheticLegacyTransition) { s.binding.LegacyVersion = "v7.0.12" }, nil),
		"transition unpinned legacy version":             chain(func(s *syntheticLegacyTransition) { s.binding.LegacyVersion = "v8.0.13" }, nil),
		"transition legacy archive":                      chain(func(s *syntheticLegacyTransition) { s.binding.LegacyArchiveSHA256 = strings.Repeat("a", 64) }, nil),
		"transition legacy binary":                       chain(func(s *syntheticLegacyTransition) { s.binding.LegacyBinarySHA256 = strings.Repeat("a", 64) }, nil),
		"transition source class":                        chain(func(s *syntheticLegacyTransition) { s.observation.SourceClass = string(bootstrap.AdoptNetworkExisting) }, nil),
		"transition observation case ref":                chain(func(s *syntheticLegacyTransition) { s.observation.CaseRef = "other-case" }, nil),
		"transition observation schema":                  chain(func(s *syntheticLegacyTransition) { s.observation.SchemaVersion = 2 }, nil),
		"transition observation platform missing":    chain(func(s *syntheticLegacyTransition) { s.observation.Platform = "" }, nil),
		"transition observation platform wrong arch": chain(func(s *syntheticLegacyTransition) { s.observation.Platform = otherPlatform }, nil),
		"transition observation below-v8 legacy version": chain(func(s *syntheticLegacyTransition) { s.observation.LegacyVersion = "v7.0.12" }, nil),
		"transition observation unpinned legacy version": chain(func(s *syntheticLegacyTransition) { s.observation.LegacyVersion = "v8.0.13" }, nil),
		"transition observation legacy archive":          chain(func(s *syntheticLegacyTransition) { s.observation.LegacyArchiveSHA256 = strings.Repeat("a", 64) }, nil),
		"transition observation legacy binary":           chain(func(s *syntheticLegacyTransition) { s.observation.LegacyBinarySHA256 = strings.Repeat("a", 64) }, nil),
		"transition artifact": chain(func(s *syntheticLegacyTransition) {
			s.observation.TargetArtifactID = "sha256:" + strings.Repeat("a", 64)
		}, nil),
		"transition archive": chain(func(s *syntheticLegacyTransition) { s.observation.TargetArchiveSHA256 = strings.Repeat("a", 64) }, nil),
		"transition binary":  chain(func(s *syntheticLegacyTransition) { s.observation.TargetBinarySHA256 = strings.Repeat("a", 64) }, nil),
		"transition consumer implementation": chain(func(s *syntheticLegacyTransition) {
			s.observation.ConsumerImplementationSHA256 = strings.Repeat("a", 64)
		}, nil),
		"transition source not preserved":   chain(func(s *syntheticLegacyTransition) { s.observation.SourcePreserved = false }, nil),
		"transition legacy read unverified": chain(func(s *syntheticLegacyTransition) { s.observation.LegacyReadVerified = false }, nil),
		"transition staging unverified":     chain(func(s *syntheticLegacyTransition) { s.observation.StagingV8Verified = false }, nil),
		"transition destination unverified": chain(func(s *syntheticLegacyTransition) { s.observation.DestinationVerified = false }, nil),
		"transition gateway not pending":    chain(func(s *syntheticLegacyTransition) { s.observation.GatewayPending = false }, nil),
		"manifest missing":                  chain(nil, deleteEntry(func(s syntheticLegacyTransition) string { return s.binding.ManifestSHA256 })),
		"manifest digest mismatch":          chain(nil, corruptBytes(func(s syntheticLegacyTransition) string { return s.binding.ManifestSHA256 })),
		"manifest schema":                   chain(func(s *syntheticLegacyTransition) { s.manifest.SchemaVersion = 2 }, nil),
		"manifest contract":                 chain(func(s *syntheticLegacyTransition) { s.manifest.ContractID = "other-contract" }, nil),
		"manifest revision missing":         chain(func(s *syntheticLegacyTransition) { s.manifest.Revision = "" }, nil),
		"manifest candidate archive":        chain(func(s *syntheticLegacyTransition) { s.manifest.Candidate.DeclaredSHA256 = strings.Repeat("a", 64) }, nil),
		"manifest candidate artifact": chain(func(s *syntheticLegacyTransition) {
			s.manifest.Candidate.ArtifactID = "sha256:" + strings.Repeat("a", 64)
		}, nil),
		"manifest candidate id omitted": chain(func(s *syntheticLegacyTransition) {
			s.manifest.Candidate.ID = ""
			s.report.ArtifactObservation.CandidateRef = ""
		}, nil),
		"manifest candidate id wrong arch": chain(func(s *syntheticLegacyTransition) {
			s.manifest.Candidate.ID = otherSpec.candidateID
			s.report.ArtifactObservation.CandidateRef = otherSpec.candidateID
		}, nil),
		"manifest candidate os omitted":        chain(func(s *syntheticLegacyTransition) { s.manifest.Candidate.OS = "" }, nil),
		"manifest candidate os wrong":          chain(func(s *syntheticLegacyTransition) { s.manifest.Candidate.OS = "darwin" }, nil),
		"manifest candidate arch omitted":      chain(func(s *syntheticLegacyTransition) { s.manifest.Candidate.Arch = "" }, nil),
		"manifest candidate arch wrong":        chain(func(s *syntheticLegacyTransition) { s.manifest.Candidate.Arch = otherSpec.goArch }, nil),
		"manifest candidate platform omitted":  chain(func(s *syntheticLegacyTransition) { s.manifest.Candidate.Platform = "" }, nil),
		"manifest candidate platform wrong":    chain(func(s *syntheticLegacyTransition) { s.manifest.Candidate.Platform = otherPlatform }, nil),
		"manifest candidate assetName omitted": chain(func(s *syntheticLegacyTransition) { s.manifest.Candidate.AssetName = "" }, nil),
		"manifest candidate assetName wrong":   chain(func(s *syntheticLegacyTransition) { s.manifest.Candidate.AssetName = otherSpec.assetName }, nil),
		"manifest profile missing": chain(func(s *syntheticLegacyTransition) { s.manifest.Profiles = nil }, nil),
		"manifest case missing":    chain(func(s *syntheticLegacyTransition) { s.manifest.Cases = nil }, nil),
		"manifest case profile mismatch": chain(func(s *syntheticLegacyTransition) {
			s.manifest.Cases[0].ProfileRefs = []string{"CPA8-EXTERNAL-SAFETY-r1"}
		}, nil),
		"manifest case proof scope missing": chain(func(s *syntheticLegacyTransition) { s.manifest.Cases[0].ProofScope = "" }, nil),
		"manifest below-v8 legacy version":  chain(func(s *syntheticLegacyTransition) { s.manifest.LegacySource.Version = "v7.0.12" }, nil),
		"manifest unpinned legacy version":  chain(func(s *syntheticLegacyTransition) { s.manifest.LegacySource.Version = "v8.0.13" }, nil),
		"manifest legacy archive":           chain(func(s *syntheticLegacyTransition) { s.manifest.LegacySource.ArchiveSHA256 = strings.Repeat("a", 64) }, nil),
		"manifest legacy binary":            chain(func(s *syntheticLegacyTransition) { s.manifest.LegacySource.BinarySHA256 = strings.Repeat("a", 64) }, nil),
		"report missing":                    chain(nil, deleteEntry(func(s syntheticLegacyTransition) string { return s.binding.ReportSHA256 })),
		"report digest mismatch":            chain(nil, corruptBytes(func(s syntheticLegacyTransition) string { return s.binding.ReportSHA256 })),
		"report manifest mismatch":          chain(func(s *syntheticLegacyTransition) { s.report.ManifestSHA256 = strings.Repeat("b", 64) }, nil),
		"report manifest revision":          chain(func(s *syntheticLegacyTransition) { s.report.ManifestRevision = "other-revision" }, nil),
		"report runner head mismatch":       chain(func(s *syntheticLegacyTransition) { s.report.Run.RunnerCommit = strings.Repeat("b", 40) }, nil),
		"report run id missing":             chain(func(s *syntheticLegacyTransition) { s.report.Run.ID = "" }, nil),
		"report runtime nil":              chain(func(s *syntheticLegacyTransition) { s.report.Runtime = nil }, nil),
		"report runtime empty":            chain(func(s *syntheticLegacyTransition) { s.report.Runtime = &evidenceRuntime{} }, nil),
		"report runtime missing platform": chain(func(s *syntheticLegacyTransition) { s.report.Runtime = &evidenceRuntime{Arch: spec.goArch} }, nil),
		"report runtime missing arch":     chain(func(s *syntheticLegacyTransition) { s.report.Runtime = &evidenceRuntime{Platform: platform} }, nil),
		"report runtime short platform":   chain(func(s *syntheticLegacyTransition) { s.report.Runtime = &evidenceRuntime{Platform: "linux", Arch: spec.goArch} }, nil),
		"report runtime alias arch":       chain(func(s *syntheticLegacyTransition) { s.report.Runtime = &evidenceRuntime{Platform: platform, Arch: "x64"} }, nil),
		"report runtime wrong arch":       chain(func(s *syntheticLegacyTransition) { s.report.Runtime = &evidenceRuntime{Platform: otherPlatform, Arch: otherSpec.goArch} }, nil),
		"report runtime mixed arch":       chain(func(s *syntheticLegacyTransition) { s.report.Runtime = &evidenceRuntime{Platform: platform, Arch: otherSpec.goArch} }, nil),
		"report case missing":               chain(func(s *syntheticLegacyTransition) { s.report.Results[0].CaseRef = "other-case" }, nil),
		"report execution state":            chain(func(s *syntheticLegacyTransition) { s.report.Results[0].ExecutionState = "running" }, nil),
		"report assertion outcome":          chain(func(s *syntheticLegacyTransition) { s.report.Results[0].AssertionOutcome = "fail" }, nil),
		"report capability":                 chain(func(s *syntheticLegacyTransition) { s.report.Results[0].Capability = "unknown" }, nil),
		"report evidence refs missing":      chain(func(s *syntheticLegacyTransition) { s.report.Results[0].EvidenceRefs = nil }, nil),
		"report evidence link missing":      chain(func(s *syntheticLegacyTransition) { s.report.Evidence = nil }, nil),
		"report artifact candidate":         chain(func(s *syntheticLegacyTransition) { s.report.ArtifactObservation.CandidateRef = "other" }, nil),
		"report provenance":                 chain(func(s *syntheticLegacyTransition) { s.report.ArtifactObservation.Provenance = "unverified" }, nil),
		"report artifact archive": chain(func(s *syntheticLegacyTransition) {
			s.report.ArtifactObservation.ObservedArchiveSHA256 = strings.Repeat("a", 64)
		}, nil),
		"report artifact binary": chain(func(s *syntheticLegacyTransition) {
			s.report.ArtifactObservation.ObservedBinarySHA256 = strings.Repeat("a", 64)
		}, nil),
		"observation missing":         chain(nil, deleteEntry(func(s syntheticLegacyTransition) string { return s.binding.EvidenceSHA256 })),
		"observation digest mismatch": chain(nil, corruptBytes(func(s syntheticLegacyTransition) string { return s.binding.EvidenceSHA256 })),
	} {
		t.Run(name, func(t *testing.T) {
			record, files := acceptedConsumerFixture(t, 3)
			if consumers, err := loadProductionQualification(files); err != nil || !consumers[legacy].Qualification.StagingV8TransitionQualified {
				t.Fatalf("positive synthetic control: %v", err)
			}
			mutate(&record, files)
			writeSyntheticRecord(t, files, record)
			if consumers, err := loadProductionQualification(files); err == nil || consumers != nil {
				t.Fatal("missing or mismatched legacy transition granted qualification")
			}
		})
	}
}

func TestProductionConsumerQualificationDoesNotCrossStrategiesOrSourceClasses(t *testing.T) {
	keys := []consumerKey{{bootstrap.NewManaged, ""}, {bootstrap.ConnectExternal, ""}, {bootstrap.AdoptExisting, bootstrap.AdoptNetworkExisting}, {bootstrap.AdoptExisting, bootstrap.AdoptLegacyManaged}}
	for i, key := range keys {
		t.Run(string(key.Strategy)+"/"+string(key.Class), func(t *testing.T) {
			record, files := acceptedConsumerFixture(t, i)
			consumers, err := loadProductionQualification(files)
			if err != nil {
				t.Fatal(err)
			}
			for _, other := range keys {
				consumer := consumers[other]
				accepted := consumer.Qualification.ValidateForStrategy(other.Strategy, other.Class) == nil
				if accepted != (other == key) {
					t.Fatalf("qualification crossed consumers: accepted %v from %v", other, key)
				}
				if other != key {
					service := &Service{options: Options{Qualification: qualified()}, production: true, consumers: consumers}
					result, err := service.Execute(context.Background(), operation(), Request{Strategy: other.Strategy, AdoptSourceClass: other.Class, BaseURL: "invalid-source"})
					var blocker *Blocker
					want := "adoption_source_qualification_required"
					if other.Strategy == bootstrap.NewManaged {
						want = "exact_v8_artifact_qualification_required"
					}
					if other.Strategy == bootstrap.ConnectExternal {
						want = "required_v8_profile_qualification_required"
					}
					if !errors.As(err, &blocker) || blocker.Code != want || result.Checkpoint.Strategy != "" {
						t.Fatalf("execution crossed consumers: %v from %v: %+v %v", other, key, result, err)
					}
				}
			}
			// An unchanged PASS report with acceptance withdrawn grants nothing.
			platform := currentTestPlatform(t)
			updatePlatformSet(&record, platform, func(s *platformQualificationSet) {
				s.Consumers[i].Status = "pending"
				s.Consumers[i].AcceptanceSHA256 = ""
				s.Consumers[i].LegacyTransition = nil
				s.Consumers[i].Applicability = nil
				s.Consumers[i].Limitations = []string{}
			})
			writeSyntheticRecord(t, files, record)
			consumers, err = loadProductionQualification(files)
			if err != nil || consumers[key].Qualification.ValidateForStrategy(key.Strategy, key.Class) == nil {
				t.Fatalf("AQ PASS restored withdrawn acceptance: %v", err)
			}
		})
	}
}

func TestLoadedArtifactUsesExistingExactRuntimeFence(t *testing.T) {
	platform := currentTestPlatform(t)
	record, files := acceptedConsumerFixture(t, 0)
	consumers, err := loadProductionQualification(files)
	if err != nil {
		t.Fatal(err)
	}
	artifactID := record.Platforms[platform].ArtifactID
	runtime, baseURL, protector, _ := managedDestinationFixture(t)
	runtime.status.ActiveGatewayArtifact.ArtifactID = artifactID
	service := &Service{options: Options{Runtime: runtime, Protector: protector, DestinationBaseURL: baseURL, InitialClientKey: installInitialClientKey()}, production: true, consumers: consumers}
	op := operation()
	request := Request{Strategy: bootstrap.NewManaged, ExpectedRuntimeIdentity: runtime.status.Identity, ExpectedRuntimeGeneration: runtime.status.Generation, ExpectedArtifactID: artifactID}
	staged, err := service.Execute(context.Background(), op, request)
	if err != nil || staged.Checkpoint.Stage != "staged" || len(runtime.stages) != 0 || len(runtime.starts) != 0 || !staged.GatewayPending {
		t.Fatalf("stage: %+v %v", staged, err)
	}
	op.Strategy = staged.Checkpoint
	request.AdoptionCiphertext = staged.AdoptionCiphertext
	committed, err := service.Execute(context.Background(), op, request)
	if err != nil || committed.Checkpoint.Stage != "committed" || len(runtime.stages) != 1 || len(runtime.starts) != 1 || !committed.GatewayPending || committed.Connection == nil {
		t.Fatalf("commit: %+v %v", committed, err)
	}
	runtime.status.ActiveGatewayArtifact.ArtifactID = model.RuntimeArtifactID("sha256:" + strings.Repeat("c", 64))
	before := op
	if result, err := service.Execute(context.Background(), op, request); err == nil || result.Checkpoint.Stage == "committed" || len(runtime.stages) != 1 || len(runtime.starts) != 1 || !reflect.DeepEqual(op, before) {
		t.Fatal("changed runtime artifact accepted")
	}
}

func TestPendingConsumerCannotClaimApplicabilityOrLimitations(t *testing.T) {
	platform := currentTestPlatform(t)
	for name, mutate := range map[string]func(*productionRecord){
		"applicability": func(r *productionRecord) {
			applicability, _ := requiredConsumerApplicability(consumerKey{bootstrap.NewManaged, bootstrap.AdoptSourceNone})
			updatePlatformSet(r, platform, func(s *platformQualificationSet) {
				s.Consumers[0].Applicability = &applicability
			})
		},
		"limitations": func(r *productionRecord) {
			updatePlatformSet(r, platform, func(s *platformQualificationSet) {
				s.Consumers[0].Limitations = requiredConsumerLimitations(consumerKey{bootstrap.NewManaged, bootstrap.AdoptSourceNone})
			})
		},
	} {
		t.Run(name, func(t *testing.T) {
			record, files := acceptedConsumerFixture(t, 0)
			// Exercise rejection of unauthorized properties on a deliberately
			// withdrawn/pending consumer, not the embedded accepted one.
			updatePlatformSet(&record, platform, func(s *platformQualificationSet) {
				s.Consumers[0].Status = "pending"
				s.Consumers[0].AcceptanceSHA256 = ""
				s.Consumers[0].Applicability = nil
				s.Consumers[0].Limitations = []string{}
			})
			writeSyntheticRecord(t, files, record)
			if consumers, err := loadProductionQualification(files); err != nil || consumers[consumerKey{bootstrap.NewManaged, ""}].Qualification.ArtifactQualified {
				t.Fatalf("withdrawn control: %v", err)
			}
			mutate(&record)
			writeSyntheticRecord(t, files, record)
			if consumers, err := loadProductionQualification(files); err == nil || consumers != nil {
				t.Fatal("pending consumer claimed accepted applicability")
			}
		})
	}
}

func TestAcceptedConsumerScopeCannotCrossModesOrTargets(t *testing.T) {
	scenarios := []struct {
		name    string
		fixture func(*testing.T, int) (productionRecord, fstest.MapFS)
		index   int
		request func(string) Request
		blocker string
	}{
		{
			name: "new_managed_cannot_connect_external", fixture: acceptedConsumerFixture, index: 0,
			request: func(source string) Request {
				return Request{Strategy: bootstrap.ConnectExternal, BaseURL: source, ManagementKey: "private-source"}
			},
			blocker: "required_v8_profile_qualification_required",
		},
		{
			name: "connect_external_cannot_adopt_network", fixture: acceptedConsumerFixture, index: 1,
			request: func(source string) Request {
				return Request{Strategy: bootstrap.AdoptExisting, AdoptSourceClass: bootstrap.AdoptNetworkExisting, BaseURL: source, ManagementKey: "private-source"}
			},
			blocker: "adoption_source_qualification_required",
		},
		{
			name: "connect_external_cannot_adopt_legacy", fixture: acceptedConsumerFixture, index: 1,
			request: func(source string) Request {
				return Request{Strategy: bootstrap.AdoptExisting, AdoptSourceClass: bootstrap.AdoptLegacyManaged, BaseURL: source, ManagementKey: "private-source"}
			},
			blocker: "adoption_source_qualification_required",
		},
		{
			name: "network_cannot_adopt_legacy", fixture: acceptedConsumerFixture, index: 2,
			request: func(source string) Request {
				return Request{Strategy: bootstrap.AdoptExisting, AdoptSourceClass: bootstrap.AdoptLegacyManaged, BaseURL: source, ManagementKey: "private-source"}
			},
			blocker: "adoption_source_qualification_required",
		},
		{
			name: "legacy_cannot_adopt_network", fixture: acceptedConsumerFixture, index: 3,
			request: func(source string) Request {
				return Request{Strategy: bootstrap.AdoptExisting, AdoptSourceClass: bootstrap.AdoptNetworkExisting, BaseURL: source, ManagementKey: "private-source"}
			},
			blocker: "adoption_source_qualification_required",
		},
	}
	platform := currentTestPlatform(t)
	for _, scenario := range scenarios {
		t.Run(scenario.name, func(t *testing.T) {
			record, files := scenario.fixture(t, scenario.index)
			consumers, err := loadProductionQualification(files)
			if err != nil {
				t.Fatalf("accepted fixture: %v", err)
			}
			artifactID := record.Platforms[platform].ArtifactID
			var sourceCalls atomic.Int32
			source := newScopeTestServer(t, &sourceCalls)
			runtime, target := newScopeRuntime(t, artifactID)
			protector, _ := security.NewProtector([]byte("test-only-applicability-key"))
			service := &Service{options: Options{Runtime: runtime, Protector: protector, DestinationBaseURL: target.URL}, production: true, consumers: consumers}
			request := scenario.request(source.URL)
			request.ExpectedRuntimeIdentity, request.ExpectedRuntimeGeneration, request.ExpectedArtifactID = runtime.status.Identity, runtime.status.Generation, artifactID
			assertScopeBlocked(t, service, request, &sourceCalls, runtime, scenario.blocker)
		})
	}
	// A matching mode with a mismatched target artifact must fail before the
	// source read, destination staging or Runtime mutation.
	t.Run("adoption_target_mismatch", func(t *testing.T) {
		record, files := resourceConsumerFixture(t, 2)
		consumers, err := loadProductionQualification(files)
		if err != nil {
			t.Fatalf("accepted fixture: %v", err)
		}
		artifactID := record.Platforms[platform].ArtifactID
		var sourceCalls atomic.Int32
		source := newScopeTestServer(t, &sourceCalls)
		runtime, target := newScopeRuntime(t, artifactID)
		protector, _ := security.NewProtector([]byte("test-only-applicability-key"))
		service := &Service{options: Options{Runtime: runtime, Protector: protector, DestinationBaseURL: target.URL}, production: true, consumers: consumers}
		request := Request{Strategy: bootstrap.AdoptExisting, AdoptSourceClass: bootstrap.AdoptNetworkExisting,
			BaseURL: source.URL, ManagementKey: "private-source",
			ExpectedRuntimeIdentity: runtime.status.Identity, ExpectedRuntimeGeneration: runtime.status.Generation,
			ExpectedArtifactID: model.RuntimeArtifactID("sha256:" + strings.Repeat("b", 64))}
		assertScopeBlocked(t, service, request, &sourceCalls, runtime, "managed_target_identity_mismatch")
	})
}

func TestPersistedAdoptionOperationRechecksApplicability(t *testing.T) {
	platform := currentTestPlatform(t)
	record, files := resourceConsumerFixture(t, 2)
	consumers, err := loadProductionQualification(files)
	if err != nil {
		t.Fatalf("accepted fixture: %v", err)
	}
	artifactID := record.Platforms[platform].ArtifactID
	var sourceCalls atomic.Int32
	source := newScopeTestServer(t, &sourceCalls)
	runtime, target := newScopeRuntime(t, artifactID)
	protector, _ := security.NewProtector([]byte("test-only-applicability-key"))
	options := Options{Runtime: runtime, Protector: protector, DestinationBaseURL: target.URL}
	request := Request{Strategy: bootstrap.AdoptExisting, AdoptSourceClass: bootstrap.AdoptNetworkExisting,
		BaseURL: source.URL, ManagementKey: "private-source",
		ExpectedRuntimeIdentity: runtime.status.Identity, ExpectedRuntimeGeneration: runtime.status.Generation,
		ExpectedArtifactID: artifactID}
	service := &Service{options: options, production: true, consumers: consumers}
	staged, err := service.Execute(t.Context(), operation(), request)
	if err != nil || staged.Checkpoint.Stage != "staged" || sourceCalls.Load() != 2 || len(runtime.stages) != 0 || len(runtime.starts) != 0 || !staged.GatewayPending {
		t.Fatalf("stage: %+v %v source=%d", staged, err, sourceCalls.Load())
	}
	op := operation()
	op.Strategy = staged.Checkpoint
	request.AdoptionCiphertext = staged.AdoptionCiphertext
	// A restart that no longer grants this consumer must re-check the persisted
	// operation instead of trusting its staged checkpoint.
	updatePlatformSet(&record, platform, func(s *platformQualificationSet) {
		consumer := &s.Consumers[2]
		consumer.Status = "pending"
		consumer.AcceptanceSHA256 = ""
		consumer.Applicability = nil
		consumer.Limitations = []string{}
		consumer.AdoptionEvidence = nil
	})
	writeSyntheticRecord(t, files, record)
	withdrawn, err := loadProductionQualification(files)
	if err != nil {
		t.Fatalf("withdrawn production record: %v", err)
	}
	restarted := &Service{options: options, production: true, consumers: withdrawn}
	result, err := restarted.Execute(t.Context(), op, request)
	var blocker *Blocker
	if !errors.As(err, &blocker) || blocker.Code != "adoption_source_qualification_required" || result.Checkpoint.Strategy != "" ||
		sourceCalls.Load() != 2 || len(runtime.stages) != 0 || len(runtime.starts) != 0 || !result.GatewayPending {
		t.Fatalf("persisted scope bypassed recheck: result=%+v err=%v source=%d", result, err, sourceCalls.Load())
	}
}

func newScopeTestServer(t *testing.T, calls *atomic.Int32) *httptest.Server {
	t.Helper()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/v8/management/config":
			_, _ = w.Write([]byte(`{"config-version":8,"server":{"port":8317},"oauth":{"auth-dir":"auth"},"access":{"api-keys":["source-client"]}}`))
		case "/v8/management/config.yaml":
			w.Header().Set("Content-Type", "application/yaml; charset=utf-8")
			_, _ = w.Write([]byte("config-version: 8\nserver:\n  port: 8317\noauth:\n  auth-dir: auth\naccess:\n  api-keys:\n    - source-client\n"))
		case "/v0/management/config":
			w.Header().Set("X-CPA-VERSION", "8.1.12")
			_, _ = w.Write([]byte(`{"tls":{"enable":false},"api-keys":["source-client"]}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	t.Cleanup(server.Close)
	return server
}

func newScopeRuntime(t *testing.T, artifact model.RuntimeArtifactID) (*adoptionRuntime, *httptest.Server) {
	t.Helper()
	runtime := &adoptionRuntime{managedRuntime: managedRuntime{status: model.RuntimeObservedStatus{
		Identity: "destination-runtime", Generation: 3, ProtocolVersion: "v1", State: model.RuntimeStateReady,
		Capabilities:          model.RuntimeCapabilities{model.RuntimeCapabilityStart, model.RuntimeCapabilityStageDestination},
		ActiveGatewayArtifact: &model.ActiveGatewayArtifact{Engine: "cpa", ArtifactID: artifact},
	}}}
	target := httptest.NewServer(http.HandlerFunc(runtime.target))
	t.Cleanup(target.Close)
	return runtime, target
}

func assertScopeBlocked(t *testing.T, service *Service, request Request, sourceCalls *atomic.Int32, runtime *adoptionRuntime, want string) {
	t.Helper()
	result, err := service.Execute(t.Context(), operation(), request)
	var blocker *Blocker
	if !errors.As(err, &blocker) || blocker.Code != want || result.Checkpoint.Strategy != "" ||
		sourceCalls.Load() != 0 || len(runtime.stages) != 0 || len(runtime.starts) != 0 {
		t.Fatalf("scope mismatch %s: result=%+v err=%v source=%d stage=%d start=%d", want, result, err, sourceCalls.Load(), len(runtime.stages), len(runtime.starts))
	}
}

func TestProductionLoaderRequiresExactApplicabilityForEveryConsumer(t *testing.T) {
	alternatives := map[string][]string{
		"target":               {applicabilityTargetExactV8Artifact, applicabilityTargetBoundedV8Read, applicabilityTargetManagerOwnedV8Destination},
		"sourceTransport":      {applicabilitySourceNone, applicabilitySourceV8Read, applicabilitySourceLegacyRead},
		"destinationTransport": {applicabilityDestinationExternal, applicabilityDestinationRuntimeV1},
		"config":               {applicabilityConfigV8, applicabilityConfigLegacyToV8},
		"mode":                 {applicabilityModeNewManaged, applicabilityModeExternal, applicabilityModeAdoptNetwork, applicabilityModeAdoptLegacy},
	}
	other := func(values []string, expected string) string {
		for _, value := range values {
			if value != expected {
				return value
			}
		}
		return expected + "-unexpected"
	}
	platform := currentTestPlatform(t)
	for index := range 4 {
		for field, values := range alternatives {
			t.Run(fmt.Sprintf("consumer-%d/%s", index, field), func(t *testing.T) {
				record, files := acceptedConsumerFixture(t, index)
				updatePlatformSet(&record, platform, func(s *platformQualificationSet) {
					consumer := &s.Consumers[index]
					switch field {
					case "target":
						consumer.Applicability.Target = other(values, consumer.Applicability.Target)
					case "sourceTransport":
						consumer.Applicability.SourceTransport = other(values, consumer.Applicability.SourceTransport)
					case "destinationTransport":
						consumer.Applicability.DestinationTransport = other(values, consumer.Applicability.DestinationTransport)
					case "config":
						consumer.Applicability.Config = other(values, consumer.Applicability.Config)
					case "mode":
						consumer.Applicability.Mode = other(values, consumer.Applicability.Mode)
					}
				})
				writeSyntheticRecord(t, files, record)
				if consumers, err := loadProductionQualification(files); err == nil || consumers != nil {
					t.Fatalf("consumer %d accepted a mismatched %s scope", index, field)
				}
			})
		}
		t.Run(fmt.Sprintf("consumer-%d/limitations", index), func(t *testing.T) {
			record, files := acceptedConsumerFixture(t, index)
			updatePlatformSet(&record, platform, func(s *platformQualificationSet) {
				s.Consumers[index].Limitations = append(s.Consumers[index].Limitations, "review-only-restriction")
			})
			writeSyntheticRecord(t, files, record)
			if consumers, err := loadProductionQualification(files); err == nil || consumers != nil {
				t.Fatalf("consumer %d accepted an unenforced limitation", index)
			}
		})
	}
}
