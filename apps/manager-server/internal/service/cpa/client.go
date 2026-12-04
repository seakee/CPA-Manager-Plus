package cpa

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"time"
)

type UsageConfig struct {
	UsageStatisticsEnabled          bool `json:"usageStatisticsEnabled"`
	RedisUsageQueueRetentionSeconds int  `json:"redisUsageQueueRetentionSeconds"`
	RetentionSourceDefault          bool `json:"retentionSourceDefault"`
}

type ManagementConfig struct {
	UsageConfig
	ProxyURL string `json:"proxyUrl,omitempty"`
}

func ValidateManagementAPI(ctx context.Context, baseURL string, key string) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, NormalizeBaseURL(baseURL)+"/v0/management/config", nil)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+key)
	client := &http.Client{Timeout: 30 * time.Second}
	res, err := client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode >= 200 && res.StatusCode < 300 {
		return nil
	}
	return errors.New("management API validation failed: " + res.Status)
}

func FetchUsageConfig(ctx context.Context, baseURL string, key string) (UsageConfig, error) {
	cfg, err := FetchManagementConfig(ctx, baseURL, key)
	if err != nil {
		return UsageConfig{}, err
	}
	return cfg.UsageConfig, nil
}

func FetchManagementConfig(ctx context.Context, baseURL string, key string) (ManagementConfig, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, NormalizeBaseURL(baseURL)+"/v0/management/config", nil)
	if err != nil {
		return ManagementConfig{}, err
	}
	req.Header.Set("Authorization", "Bearer "+key)
	client := &http.Client{Timeout: 30 * time.Second}
	res, err := client.Do(req)
	if err != nil {
		return ManagementConfig{}, err
	}
	defer res.Body.Close()
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return ManagementConfig{}, errors.New("management API config request failed: " + res.Status)
	}

	var raw map[string]any
	if err := json.NewDecoder(res.Body).Decode(&raw); err != nil {
		return ManagementConfig{}, err
	}
	usageEnabled := readBoolField(raw, "usage-statistics-enabled", "usageStatisticsEnabled")
	retention, hasRetention := readIntField(raw, "redis-usage-queue-retention-seconds", "redisUsageQueueRetentionSeconds")
	if !hasRetention {
		retention = 60
	}
	return ManagementConfig{
		UsageConfig: UsageConfig{
			UsageStatisticsEnabled:          usageEnabled,
			RedisUsageQueueRetentionSeconds: retention,
			RetentionSourceDefault:          !hasRetention,
		},
		ProxyURL: readStringField(raw, "proxy-url", "proxyUrl", "proxy_url"),
	}, nil
}

func SetUsageStatisticsEnabled(ctx context.Context, baseURL string, key string, enabled bool) error {
	payload := map[string]bool{"value": enabled}
	data, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(
		ctx,
		http.MethodPut,
		NormalizeBaseURL(baseURL)+"/v0/management/usage-statistics-enabled",
		strings.NewReader(string(data)),
	)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+key)
	req.Header.Set("Content-Type", "application/json")
	client := &http.Client{Timeout: 30 * time.Second}
	res, err := client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode >= 200 && res.StatusCode < 300 {
		return nil
	}
	return errors.New("enable CPA usage statistics failed: " + res.Status)
}

func ValidateCollectorConfig(ctx context.Context, baseURL string, key string, pollIntervalMS int) error {
	usageCfg, err := FetchUsageConfig(ctx, baseURL, key)
	if err != nil {
		return err
	}
	retentionMS := usageCfg.RedisUsageQueueRetentionSeconds * 1000
	if retentionMS <= 0 {
		return errors.New("CPA redis-usage-queue-retention-seconds must be greater than 0")
	}
	if pollIntervalMS > retentionMS {
		return fmt.Errorf(
			"pollIntervalMs must be less than or equal to CPA redis-usage-queue-retention-seconds (%d seconds)",
			usageCfg.RedisUsageQueueRetentionSeconds,
		)
	}
	return nil
}

func NormalizeBaseURL(raw string) string {
	value := strings.TrimSpace(raw)
	if value == "" {
		return ""
	}
	if !strings.Contains(value, "://") {
		value = "http://" + value
	}
	value = strings.TrimRight(value, "/")
	value = strings.TrimSuffix(value, "/v0/management")
	value = strings.TrimSuffix(value, "/v0")
	return value
}

// RequiresAllowRemote reports whether Manager Server connects to a non-loopback
// CPA upstream, where disabling allow-remote would cut off management proxying.
func RequiresAllowRemote(rawURL string) bool {
	normalized := NormalizeBaseURL(rawURL)
	if normalized == "" {
		return false
	}
	target, err := url.Parse(normalized)
	if err != nil {
		return false
	}
	return RequiresAllowRemoteURL(target)
}

// RequiresAllowRemoteURL reports whether target points to a non-loopback host
// where disabling allow-remote would block Manager Server management requests.
func RequiresAllowRemoteURL(target *url.URL) bool {
	if target == nil {
		return false
	}
	host := strings.TrimSpace(target.Hostname())
	if host == "" {
		return false
	}
	if strings.EqualFold(strings.TrimRight(host, "."), "localhost") {
		return false
	}
	ipStr, _, _ := strings.Cut(host, "%")
	if ip := net.ParseIP(ipStr); ip != nil {
		return !ip.IsLoopback()
	}
	return true
}

func readBoolField(raw map[string]any, keys ...string) bool {
	for _, key := range keys {
		value, ok := raw[key]
		if !ok {
			continue
		}
		switch typed := value.(type) {
		case bool:
			return typed
		case string:
			normalized := strings.ToLower(strings.TrimSpace(typed))
			return normalized == "1" || normalized == "true" || normalized == "yes" || normalized == "on"
		}
	}
	return false
}

func readIntField(raw map[string]any, keys ...string) (int, bool) {
	for _, key := range keys {
		value, ok := raw[key]
		if !ok || value == nil {
			continue
		}
		switch typed := value.(type) {
		case float64:
			return int(typed), true
		case int:
			return typed, true
		case json.Number:
			parsed, err := strconv.Atoi(typed.String())
			return parsed, err == nil
		case string:
			parsed, err := strconv.Atoi(strings.TrimSpace(typed))
			return parsed, err == nil
		}
	}
	return 0, false
}

func readStringField(raw map[string]any, keys ...string) string {
	for _, key := range keys {
		value, ok := raw[key]
		if !ok || value == nil {
			continue
		}
		return strings.TrimSpace(fmt.Sprint(value))
	}
	return ""
}

func FetchAPIKeys(ctx context.Context, baseURL string, managementKey string) ([]string, error) {
	normalizedURL := NormalizeBaseURL(baseURL)
	if normalizedURL == "" {
		return nil, errors.New("CPA base URL cannot be empty")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, normalizedURL+"/v0/management/api-keys", nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+strings.TrimSpace(managementKey))
	client := &http.Client{Timeout: 30 * time.Second}
	res, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return nil, fmt.Errorf("management API api-keys request failed: %s", res.Status)
	}

	var payload struct {
		APIKeys []string `json:"api-keys"`
	}
	if err := json.NewDecoder(res.Body).Decode(&payload); err != nil {
		return nil, err
	}

	keys := make([]string, 0, len(payload.APIKeys))
	seen := make(map[string]struct{}, len(payload.APIKeys))
	for _, rawKey := range payload.APIKeys {
		trimmed := strings.TrimSpace(rawKey)
		if trimmed == "" {
			continue
		}
		if _, exists := seen[trimmed]; exists {
			continue
		}
		seen[trimmed] = struct{}{}
		keys = append(keys, trimmed)
	}
	return keys, nil
}

func FetchModels(ctx context.Context, baseURL string, apiKey string) ([]string, error) {
	normalizedURL := NormalizeBaseURL(baseURL)
	if normalizedURL == "" {
		return nil, errors.New("CPA base URL cannot be empty")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, normalizedURL+"/v1/models", nil)
	if err != nil {
		return nil, err
	}
	trimmedKey := strings.TrimSpace(apiKey)
	if trimmedKey != "" {
		req.Header.Set("Authorization", "Bearer "+trimmedKey)
	}
	client := &http.Client{Timeout: 30 * time.Second}
	res, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return nil, fmt.Errorf("runtime models request failed: %s", res.Status)
	}

	var payload struct {
		Data []struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	if err := json.NewDecoder(res.Body).Decode(&payload); err != nil {
		return nil, err
	}

	seen := make(map[string]struct{}, len(payload.Data))
	models := make([]string, 0, len(payload.Data))
	for _, item := range payload.Data {
		trimmedID := strings.TrimSpace(item.ID)
		if trimmedID == "" {
			continue
		}
		if _, exists := seen[trimmedID]; exists {
			continue
		}
		seen[trimmedID] = struct{}{}
		models = append(models, trimmedID)
	}
	sort.Strings(models)
	return models, nil
}
