package freshstrategy

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io/fs"
	"path"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/domain/bootstrap"
	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/model"
)

func canonicalLegacyTransitionManifestForPlatform(t *testing.T, platform string) ([]byte, legacyTransitionManifest) {
	t.Helper()
	spec, ok := expectedPlatformSpec(platform)
	if !ok {
		t.Fatalf("unsupported CPA qualification platform %q", platform)
	}
	version, archiveSHA256, binarySHA256, candidateID := realCPA8PlatformProfile(t, platform)
	manifest := legacyTransitionManifest{
		SchemaVersion: 1,
		ContractID:    "cpamp-cpa-v8-qualification",
		Revision:      acceptedLegacyTransitionCaseRef,
		Candidate: evidenceCandidate{
			ID:             candidateID,
			OS:             spec.osName,
			Arch:           spec.goArch,
			Platform:       platform,
			AssetName:      spec.assetName,
			DeclaredSHA256: archiveSHA256,
			ArtifactID:     "sha256:" + binarySHA256,
		},
		Profiles: []evidenceProfile{{ID: acceptedLegacyTransitionProfile}},
		Cases: []evidenceCase{{
			ID:          acceptedLegacyTransitionCaseRef,
			ProfileRefs: []string{acceptedLegacyTransitionProfile},
			ProofScope:  "fresh-legacy-staging-transition",
		}},
		LegacySource: evidenceSource{
			Version:       version,
			ArchiveSHA256: archiveSHA256,
			BinarySHA256:  binarySHA256,
		},
	}
	return encodeJSON(t, manifest), manifest
}

// producerLegacyTransitionManifestForPlatform returns the canonical manifest
// for the current accepted legacy_managed v8 profile of platform, verifying
// exact byte identity whenever the content-addressed manifest is already
// checked into evidence/.
func producerLegacyTransitionManifestForPlatform(t *testing.T, platform string) (string, []byte, legacyTransitionManifest) {
	t.Helper()
	canonicalData, canonical := canonicalLegacyTransitionManifestForPlatform(t, platform)
	name := "qualification/evidence/" + sha256Hex(canonicalData) + ".json"
	if checkedIn, err := fs.ReadFile(productionEvidence, name); err == nil && !bytes.Equal(checkedIn, canonicalData) {
		t.Fatalf("checked-in transition manifest %s drifted from canonical bytes", name)
	}
	return name, canonicalData, canonical
}

// embeddedLegacyTransitionManifestForPlatform locates the checked-in,
// content-addressed case definition for the current accepted legacy_managed
// source profile of platform. Historical manifests for superseded source
// profiles remain preserved in evidence/ and are ignored here rather than
// deleted.
func embeddedLegacyTransitionManifestForPlatform(t *testing.T, platform string) (string, []byte, legacyTransitionManifest) {
	t.Helper()
	version, archiveSHA256, binarySHA256, _ := realCPA8PlatformProfile(t, platform)
	names, err := fs.Glob(productionEvidence, "qualification/evidence/*.json")
	if err != nil {
		t.Fatal(err)
	}
	wantSource := evidenceSource{
		Version:       version,
		ArchiveSHA256: archiveSHA256,
		BinarySHA256:  binarySHA256,
	}
	var foundName string
	var foundData []byte
	var found legacyTransitionManifest
	for _, name := range names {
		data, err := fs.ReadFile(productionEvidence, name)
		if err != nil {
			t.Fatal(err)
		}
		var manifest legacyTransitionManifest
		if json.Unmarshal(data, &manifest) != nil || manifest.Candidate.DeclaredSHA256 != archiveSHA256 ||
			manifest.LegacySource != wantSource {
			continue
		}
		for _, transitionCase := range manifest.Cases {
			if transitionCase.ID == acceptedLegacyTransitionCaseRef {
				if foundName != "" {
					t.Fatalf("multiple legacy transition manifests for %s", platform)
				}
				foundName, foundData, found = name, data, manifest
			}
		}
	}
	if foundName == "" {
		t.Fatalf("checked-in legacy transition manifest is missing for %s", platform)
	}
	return foundName, foundData, found
}

func TestCheckedInLegacyTransitionManifestBindsAcceptedSourceProfile(t *testing.T) {
	for _, platform := range requiredQualificationPlatforms {
		t.Run(platform, func(t *testing.T) {
			version, archiveSHA256, binarySHA256, _ := realCPA8PlatformProfile(t, platform)
			name, data, manifest := embeddedLegacyTransitionManifestForPlatform(t, platform)
			digest := sha256.Sum256(data)
			if path.Base(name) != hex.EncodeToString(digest[:])+".json" {
				t.Fatal("legacy transition manifest is not content-addressed")
			}
			if manifest.SchemaVersion != 1 || manifest.ContractID != "cpamp-cpa-v8-qualification" || manifest.Revision == "" {
				t.Fatalf("invalid transition manifest identity: %+v", manifest)
			}
			if !validGoCandidatePlatform(platform, manifest.Candidate.ID, manifest.Candidate.OS, manifest.Candidate.Arch, manifest.Candidate.Platform, manifest.Candidate.AssetName) ||
				manifest.Candidate.DeclaredSHA256 != archiveSHA256 ||
				manifest.Candidate.ArtifactID != "sha256:"+binarySHA256 {
				t.Fatalf("transition manifest target drifted: %+v", manifest.Candidate)
			}
			if manifest.LegacySource.Version != version ||
				manifest.LegacySource.ArchiveSHA256 != archiveSHA256 ||
				manifest.LegacySource.BinarySHA256 != binarySHA256 {
				t.Fatalf("transition manifest source profile drifted: %+v", manifest.LegacySource)
			}
			if len(manifest.Profiles) != 1 || manifest.Profiles[0].ID != acceptedLegacyTransitionProfile {
				t.Fatalf("transition manifest profile drifted: %+v", manifest.Profiles)
			}
			if len(manifest.Cases) != 1 || manifest.Cases[0].ID != acceptedLegacyTransitionCaseRef ||
				len(manifest.Cases[0].ProfileRefs) != 1 || manifest.Cases[0].ProfileRefs[0] != acceptedLegacyTransitionProfile ||
				manifest.Cases[0].ProofScope == "" {
				t.Fatalf("transition manifest case drifted: %+v", manifest.Cases)
			}
		})
	}
}

func TestGeneratedLegacyTransitionEvidenceSatisfiesProductionLoader(t *testing.T) {
	record, files := acceptedConsumerFixture(t, 3)
	head, tree := strings.Repeat("b", 40), strings.Repeat("c", 40)
	for _, platform := range requiredQualificationPlatforms {
		spec, ok := expectedPlatformSpec(platform)
		if !ok {
			t.Fatalf("unsupported platform %q", platform)
		}
		version, archiveSHA256, binarySHA256, _ := realCPA8PlatformProfile(t, platform)
		_, manifestData, manifest := producerLegacyTransitionManifestForPlatform(t, platform)
		if !validGoCandidatePlatform(platform, manifest.Candidate.ID, manifest.Candidate.OS, manifest.Candidate.Arch, manifest.Candidate.Platform, manifest.Candidate.AssetName) {
			t.Fatalf("%s generated transition manifest candidate drifted: %+v", platform, manifest.Candidate)
		}
		artifact := model.RuntimeArtifactID(manifest.Candidate.ArtifactID)
		observation, report, _ := legacyTransitionEvidencePayloadForPlatform(t, platform, manifestData, manifest, artifact, true, true, head, tree, head)
		var parsedReport evidenceReport
		if err := json.Unmarshal(report, &parsedReport); err != nil {
			t.Fatal(err)
		}
		wantRunID := "cpamp-fresh-legacy-transition-" + spec.goArch + "-" + head[:12]
		if parsedReport.Run.ID != wantRunID || !validReportRuntime(platform, parsedReport.Runtime) {
			t.Fatalf("%s generated transition report run/runtime drifted: run=%+v runtime=%+v", platform, parsedReport.Run, parsedReport.Runtime)
		}
		var parsedObs legacyTransitionBinding
		if err := json.Unmarshal(observation, &parsedObs); err != nil {
			t.Fatal(err)
		}
		if parsedObs.Platform != platform {
			t.Fatalf("%s generated transition observation platform = %q, want %q", platform, parsedObs.Platform, platform)
		}
		files["qualification/evidence/"+sha256Hex(manifestData)+".json"] = &fstest.MapFile{Data: manifestData}
		files["qualification/evidence/"+sha256Hex(report)+".json"] = &fstest.MapFile{Data: report}
		files["qualification/evidence/"+sha256Hex(observation)+".json"] = &fstest.MapFile{Data: observation}
		updatePlatformSet(&record, platform, func(set *platformQualificationSet) {
			set.Consumers[3].LegacyTransition = &legacyTransitionEvidence{
				Profile: acceptedLegacyTransitionProfile, CaseRef: acceptedLegacyTransitionCaseRef,
				ManifestSHA256: sha256Hex(manifestData), ReportSHA256: sha256Hex(report),
				ImplementationHead: head, EvidenceSHA256: sha256Hex(observation),
				LegacyVersion: version, LegacyArchiveSHA256: archiveSHA256,
				LegacyBinarySHA256: binarySHA256,
			}
		})
	}
	writeSyntheticRecord(t, files, record)
	for _, platform := range requiredQualificationPlatforms {
		consumers, err := loadProductionQualificationForPlatform(files, platform)
		if err != nil || !consumers[consumerKey{bootstrap.AdoptExisting, bootstrap.AdoptLegacyManaged}].Qualification.StagingV8TransitionQualified {
			t.Fatalf("%s generated transition evidence rejected by its own loader: %v", platform, err)
		}
	}
}
