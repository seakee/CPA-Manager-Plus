package cpa

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
)

func TestFetchAPIKeys(t *testing.T) {
	expectedToken := "test-mgmt-key"
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v0/management/api-keys" {
			t.Errorf("unexpected path: %s", r.URL.Path)
			http.NotFound(w, r)
			return
		}
		auth := r.Header.Get("Authorization")
		if auth != "Bearer "+expectedToken {
			t.Errorf("unexpected auth header: %s", auth)
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"api-keys": []string{
				"  key-1  ",
				"",
				"key-2",
				"key-1",
				"   ",
				"key-3",
			},
		})
	}))
	defer server.Close()

	ctx := context.Background()
	keys, err := FetchAPIKeys(ctx, server.URL, expectedToken)
	if err != nil {
		t.Fatalf("FetchAPIKeys failed: %v", err)
	}

	expected := []string{"key-1", "key-2", "key-3"}
	if !reflect.DeepEqual(keys, expected) {
		t.Errorf("expected keys %v, got %v", expected, keys)
	}
}

func TestFetchModelsWithAPIKey(t *testing.T) {
	expectedToken := "client-key"
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/models" {
			t.Errorf("unexpected path: %s", r.URL.Path)
			http.NotFound(w, r)
			return
		}
		auth := r.Header.Get("Authorization")
		if auth != "Bearer "+expectedToken {
			t.Errorf("unexpected auth header: %s", auth)
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"object": "list",
			"data": []map[string]any{
				{"id": "gpt-b"},
				{"id": " gpt-a "},
				{"id": "gpt-a"},
				{"id": ""},
			},
		})
	}))
	defer server.Close()

	ctx := context.Background()
	models, err := FetchModels(ctx, server.URL, expectedToken)
	if err != nil {
		t.Fatalf("FetchModels failed: %v", err)
	}

	expected := []string{"gpt-a", "gpt-b"}
	if !reflect.DeepEqual(models, expected) {
		t.Errorf("expected models %v, got %v", expected, models)
	}
}

func TestFetchModelsAnonymous(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/models" {
			t.Errorf("unexpected path: %s", r.URL.Path)
			http.NotFound(w, r)
			return
		}
		if auth := r.Header.Get("Authorization"); auth != "" {
			t.Errorf("expected no authorization header, got: %s", auth)
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"object": "list",
			"data": []map[string]any{
				{"id": "anon-model-2"},
				{"id": "anon-model-1"},
			},
		})
	}))
	defer server.Close()

	ctx := context.Background()
	models, err := FetchModels(ctx, server.URL, "")
	if err != nil {
		t.Fatalf("FetchModels failed: %v", err)
	}

	expected := []string{"anon-model-1", "anon-model-2"}
	if !reflect.DeepEqual(models, expected) {
		t.Errorf("expected models %v, got %v", expected, models)
	}
}

func TestValidateUpstreamHost(t *testing.T) {
	allowed := []string{
		"http://127.0.0.1:8080",
		"https://127.0.0.1:8080",
		"http://localhost:8080",
		"https://example.com",
		"http://1.2.3.4",
	}
	for _, base := range allowed {
		if err := ValidateUpstreamHost(base); err != nil {
			t.Errorf("expected %q to be allowed, got %v", base, err)
		}
	}

	blocked := []string{
		"http://169.254.169.254",   // cloud metadata
		"http://169.254.0.1",
		"http://10.0.0.1",
		"http://172.16.0.1",
		"http://172.31.255.255",
		"http://192.168.1.1",
		"ftp://169.254.169.254",    // non-http scheme
		"http://[fe80::1]",         // IPv6 link-local
	}
	for _, base := range blocked {
		if err := ValidateUpstreamHost(base); err == nil {
			t.Errorf("expected %q to be blocked, got nil", base)
		}
	}
}

func TestFetchAPIKeysRejectsPrivateUpstream(t *testing.T) {
	// No httptest server: the address must be rejected before any network call.
	keys, err := FetchAPIKeys(context.Background(), "http://169.254.169.254", "test-key")
	if err == nil {
		t.Fatal("expected FetchAPIKeys to reject link-local metadata address")
	}
	if !strings.Contains(err.Error(), "not allowed") {
		t.Errorf("expected upstream-validation error, got: %v", err)
	}
	if keys != nil {
		t.Errorf("expected no keys, got %v", keys)
	}
}
