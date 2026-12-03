package main

import (
	"context"
	"errors"
	"testing"

	"github.com/seakee/cpa-manager-plus/apps/runtime-supervisor/internal/artifact"
	"github.com/seakee/cpa-manager-plus/apps/runtime-supervisor/internal/privateconfig"
)

func TestPrivateRuntimePlatformSupportsDualArchLinuxOnly(t *testing.T) {
	for _, allowed := range [][2]string{{"linux", "amd64"}, {"linux", "arm64"}} {
		if !isSupportedPrivateRuntimePlatform(allowed[0], allowed[1]) {
			t.Fatalf("expected %s/%s private runtime platform to be supported", allowed[0], allowed[1])
		}
	}
	for _, denied := range [][2]string{{"linux", "386"}, {"linux", "riscv64"}, {"darwin", "amd64"}, {"darwin", "arm64"}, {"windows", "amd64"}} {
		if isSupportedPrivateRuntimePlatform(denied[0], denied[1]) {
			t.Fatalf("expected %s/%s private runtime platform to be rejected", denied[0], denied[1])
		}
	}
}

func TestPrivateRuntimeObservationBindsArchArtifactAndVersion(t *testing.T) {
	amd64Obs := &artifact.Observation{
		ArtifactID: artifact.ID(privateconfig.ArtifactAMD64),
		Version:    "8.1.12",
	}
	arm64Obs := &artifact.Observation{
		ArtifactID: artifact.ID(privateconfig.ArtifactARM64),
		Version:    "8.1.12",
	}
	if !isValidPrivateRuntimeObservation("amd64", amd64Obs) {
		t.Fatal("expected valid amd64 v8.1.12 observation to be accepted")
	}
	if !isValidPrivateRuntimeObservation("arm64", arm64Obs) {
		t.Fatal("expected valid arm64 v8.1.12 observation to be accepted")
	}
	if isValidPrivateRuntimeObservation("amd64", arm64Obs) {
		t.Fatal("cross-arch arm64 artifact was accepted on amd64")
	}
	if isValidPrivateRuntimeObservation("arm64", amd64Obs) {
		t.Fatal("cross-arch amd64 artifact was accepted on arm64")
	}
	if isValidPrivateRuntimeObservation("386", amd64Obs) {
		t.Fatal("unsupported arch accepted observation")
	}
	if isValidPrivateRuntimeObservation("amd64", nil) {
		t.Fatal("nil observation accepted")
	}
	oldVersionObs := &artifact.Observation{
		ArtifactID: artifact.ID(privateconfig.ArtifactAMD64),
		Version:    "8.0.55",
	}
	if isValidPrivateRuntimeObservation("amd64", oldVersionObs) {
		t.Fatal("retired v8.0.55 version accepted on private runtime")
	}
}

func TestNewPrivateRuntimeHandlerFailsClosedWithoutPrivateConfig(t *testing.T) {
	if _, err := newPrivateRuntimeHandler(context.Background(), config{}); !errors.Is(err, privateconfig.ErrStop) {
		t.Fatalf("expected ErrStop for unconfigured private runtime, got %v", err)
	}
}
