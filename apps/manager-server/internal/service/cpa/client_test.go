package cpa

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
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

func TestRequiresAllowRemote(t *testing.T) {
	tests := []struct {
		name string
		url  string
		want bool
	}{
		{name: "empty", url: "", want: false},
		{name: "invalid url", url: "http://[::1", want: false},
		{name: "ipv4 loopback", url: "http://127.0.0.1:8317", want: false},
		{name: "ipv4 loopback alternate", url: "http://127.0.0.2:8317", want: false},
		{name: "localhost", url: "http://localhost:8317", want: false},
		{name: "localhost mixed case with trailing dot", url: "http://LOCALHOST.:8317", want: false},
		{name: "ipv6 loopback", url: "http://[::1]:8317", want: false},
		{name: "ipv4 mapped ipv6 loopback", url: "http://[::ffff:127.0.0.1]:8317", want: false},
		{name: "docker service name", url: "http://cpa:8317", want: true},
		{name: "docker internal host", url: "http://host.docker.internal:8317", want: true},
		{name: "bridge ipv4", url: "http://172.18.0.2:8317", want: true},
		{name: "private class a ipv4", url: "http://10.0.0.5:8317", want: true},
		{name: "private lan ipv4", url: "http://192.168.1.10:8317", want: true},
		{name: "wildcard ipv4", url: "http://0.0.0.0:8317", want: true},
		{name: "wildcard ipv6", url: "http://[::]:8317", want: true},
		{name: "remote hostname", url: "https://cpa.example.com", want: true},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := RequiresAllowRemote(tt.url); got != tt.want {
				t.Fatalf("RequiresAllowRemote(%q) = %v, want %v", tt.url, got, tt.want)
			}
		})
	}
}
